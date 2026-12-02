"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser, userCan } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { extend, num, round2, sumMoney } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { postJournalEntry, SYSTEM_ACCOUNTS } from "@/lib/ledger";
import type { JournalLineInput } from "@/lib/ledger-accounts";
import { defaultLocationId } from "@/lib/locations";
import type { ActionResult } from "@/lib/validation/invoice";
import {
  billFormSchema,
  payBillsSchema,
  parseFormDate,
  type BillFormValues,
  type PayBillsValues,
} from "@/lib/validation/purchasing";

/**
 * Bills and bill payments (PUR / ACC).
 *
 * HOW A/P AVOIDS DOUBLE-COUNTING
 * ------------------------------
 * Receiving inventory already posts DR Inventory Asset / CR Accounts
 * Payable: the liability exists the moment the parts are on the shelf,
 * whether or not the vendor's paperwork has caught up. So a bill posts only
 * what it adds on top of any receipt it settles:
 *
 *   RECEIPT lines  nothing. The receipt already booked them.
 *   ITEM lines     stock that arrived with the bill and no receipt:
 *                  DR Inventory, with on-hand and average cost updated
 *                  exactly as receiving does it.
 *   EXPENSE lines  DR the chosen account.
 *   Tax            recoverable (the code has a purchase account, e.g. HST)
 *                  DR that input-tax asset; otherwise it is part of the cost
 *                  and lands on the line's own account.
 *   ─────────────
 *   CR A/P         the bill total less the receipt value it settles.
 *
 * Tax on receipt lines must be recoverable. Non-recoverable tax is part of
 * the stock's cost, and stock already on the shelf cannot be re-costed
 * after the fact without the valuation drifting from the ledger.
 *
 * DRAFTS
 * ------
 * A draft is a bill that has been saved but not posted: no journal entry,
 * no stock movement, no vendor balance, a zero balance due, and its receipt
 * stays unbilled. Posting a draft runs exactly the same path as saving a
 * new bill, so there is one way a bill reaches the ledger.
 */

function fieldErrorsFrom(issues: { path: (string | number)[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.join(".");
    if (!out[path]) out[path] = issue.message;
  }
  return out;
}

async function guard(
  perm: (typeof PERM)[keyof typeof PERM],
): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to perform this action." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

/** A refusal written for the clerk, thrown inside a transaction. */
class BillError extends Error {}

function describe(err: unknown, fallback: string): string {
  if (err instanceof BillError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** Account subtypes an expense line must never touch: they are derived. */
const CONTROL_SUBTYPES = new Set(["ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "INVENTORY"]);

/** Pushes a debit, or a credit when the amount is negative. */
function pushDebit(lines: JournalLineInput[], accountNumber: string, amount: number, memo: string) {
  const a = round2(amount);
  if (a === 0) return;
  lines.push(a > 0 ? { accountNumber, debit: a, memo } : { accountNumber, credit: -a, memo });
}

/* ═════════════════════════════════════════════════ save / post a bill ═══ */

export interface SaveBillResult {
  id: string;
  billNo: string;
  total: number;
  status: "DRAFT" | "OPEN";
}

export async function saveBill(input: BillFormValues): Promise<ActionResult<SaveBillResult>> {
  const g = await guard(PERM.PURCHASING_ENTER_BILL);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = billFormSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the highlighted fields.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;
  const posting = form.mode === "post";

  const billDate = parseFormDate(form.billDate);
  if (!billDate) return { ok: false, error: "Enter a valid bill date." };

  const itemIds = [
    ...new Set(form.lines.filter((l) => l.kind === "ITEM" && l.productId).map((l) => l.productId!)),
  ];
  const accountIds = [
    ...new Set(
      form.lines.filter((l) => l.kind === "EXPENSE" && l.accountId).map((l) => l.accountId!),
    ),
  ];
  const taxIds = [...new Set(form.lines.map((l) => l.taxCodeId).filter((x): x is string => !!x))];

  const [vendor, terms, receipt, existing, products, accounts, taxCodes] = await Promise.all([
    prisma.vendor.findUnique({ where: { id: form.vendorId } }),
    form.termsId ? prisma.terms.findUnique({ where: { id: form.termsId } }) : null,
    form.receiptId
      ? prisma.receipt.findUnique({
          where: { id: form.receiptId },
          include: {
            po: { select: { poNumber: true, vendorId: true, locationId: true } },
            lines: {
              orderBy: { id: "asc" },
              include: {
                poLine: {
                  select: {
                    sku: true,
                    description: true,
                    productId: true,
                    product: { select: { unitOfMeasure: true } },
                  },
                },
              },
            },
          },
        })
      : null,
    form.id ? prisma.bill.findUnique({ where: { id: form.id } }) : null,
    itemIds.length
      ? prisma.product.findMany({
          where: { id: { in: itemIds } },
          select: { id: true, sku: true, type: true, unitOfMeasure: true, isActive: true },
        })
      : [],
    accountIds.length
      ? prisma.account.findMany({
          where: { id: { in: accountIds } },
          select: { id: true, number: true, name: true, subType: true, isActive: true },
        })
      : [],
    taxIds.length
      ? prisma.taxCode.findMany({
          where: { id: { in: taxIds } },
          include: { purchaseAccount: { select: { number: true, isActive: true } } },
        })
      : [],
  ]);

  if (!vendor) return { ok: false, error: "That vendor no longer exists." };
  if (form.id && !existing) return { ok: false, error: "That draft no longer exists." };
  if (existing && existing.status !== "DRAFT") {
    return { ok: false, error: "Bill " + existing.billNo + " has already been posted." };
  }
  if (form.receiptId && !receipt) {
    return { ok: false, error: "That item receipt no longer exists." };
  }
  if (receipt && receipt.isBilled) {
    return { ok: false, error: "That item receipt has already been billed." };
  }
  if (receipt && receipt.po.vendorId !== vendor.id) {
    return { ok: false, error: "That item receipt belongs to a different vendor." };
  }

  const duplicate = await prisma.bill.findFirst({
    where: {
      vendorId: vendor.id,
      billNo: form.billNo.trim(),
      ...(existing ? { id: { not: existing.id } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) {
    return {
      ok: false,
      error:
        "Invoice " + form.billNo + " has already been entered for " + vendor.companyName + ".",
      fieldErrors: { billNo: "Duplicate vendor invoice number" },
    };
  }

  const productById = new Map(products.map((p) => [p.id, p]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const taxById = new Map(taxCodes.map((t) => [t.id, t]));

  for (const id of itemIds) {
    const p = productById.get(id);
    if (!p) return { ok: false, error: "An item on this bill no longer exists." };
    if (p.type !== "INVENTORY") {
      return {
        ok: false,
        error:
          p.sku +
          " is not a stocked item. Code it as an expense line to the account it should hit.",
      };
    }
  }
  for (const id of accountIds) {
    const a = accountById.get(id);
    if (!a) return { ok: false, error: "An account on this bill no longer exists." };
    if (CONTROL_SUBTYPES.has(a.subType)) {
      return {
        ok: false,
        error:
          a.number +
          " " +
          a.name +
          " is a control account. Stock comes in as item lines; payables and receivables are never coded by hand.",
      };
    }
    if (!a.isActive) return { ok: false, error: a.number + " " + a.name + " is inactive." };
  }
  for (const t of taxCodes) {
    if (!t.isActive) return { ok: false, error: "Tax code " + t.code + " is inactive." };
    if (t.purchaseAccount && !t.purchaseAccount.isActive) {
      return {
        ok: false,
        error: "The input-tax account for " + t.code + " is inactive, so it cannot be claimed.",
      };
    }
  }

  /* ── build the lines ─────────────────────────────────────────────── */

  interface Built {
    kind: "RECEIPT" | "ITEM" | "EXPENSE";
    receiptLineId: string | null;
    productId: string | null;
    accountId: string | null;
    accountNumber: string | null;
    description: string;
    quantity: number;
    unitOfMeasure: string | null;
    unitCost: number;
    amount: number;
    taxCodeId: string | null;
    taxRate: number;
    taxAmount: number;
    recoverable: boolean;
    taxAccountNumber: string | null;
  }

  function taxFor(taxCodeId: string | null, amount: number) {
    if (!taxCodeId) {
      return { taxCodeId: null, taxRate: 0, taxAmount: 0, recoverable: false, taxAccountNumber: null };
    }
    const t = taxById.get(taxCodeId);
    if (!t) throw new BillError("A tax code on this bill no longer exists.");
    const rate = num(t.rate);
    return {
      taxCodeId,
      taxRate: rate,
      taxAmount: round2(amount * rate),
      recoverable: !!t.purchaseAccount,
      taxAccountNumber: t.purchaseAccount?.number ?? null,
    };
  }

  let built: Built[];
  try {
    const receiptTax = new Map(
      form.lines
        .filter((l) => l.kind === "RECEIPT" && l.receiptLineId)
        .map((l) => [l.receiptLineId as string, l.taxCodeId]),
    );

    const fromReceipt: Built[] = (receipt?.lines ?? []).map((l) => {
      const amount = round2(num(l.amount));
      const tax = taxFor(receiptTax.get(l.id) ?? null, amount);
      if (tax.taxAmount !== 0 && !tax.recoverable) {
        throw new BillError(
          "Tax on received stock (" +
            (l.poLine.sku ?? l.poLine.description) +
            ") must be a recoverable code such as HST. Non-recoverable tax is part of the stock's cost and has to be on the receipt.",
        );
      }
      return {
        kind: "RECEIPT",
        receiptLineId: l.id,
        productId: l.poLine.productId,
        accountId: null,
        accountNumber: null,
        description: (l.poLine.sku ? l.poLine.sku + " - " : "") + l.poLine.description,
        quantity: num(l.quantity),
        unitOfMeasure: l.poLine.product?.unitOfMeasure ?? null,
        unitCost: num(l.unitCost),
        amount,
        ...tax,
      };
    });

    const own: Built[] = form.lines
      .filter((l) => l.kind !== "RECEIPT")
      .filter((l) => l.kind === "ITEM" || l.description.trim() || l.unitCost !== 0)
      .map((l) => {
        const quantity = l.kind === "ITEM" ? l.quantity : l.quantity || 1;
        const amount = extend(quantity, l.unitCost);
        const product = l.productId ? productById.get(l.productId) : undefined;
        const account = l.accountId ? accountById.get(l.accountId) : undefined;
        return {
          kind: l.kind,
          receiptLineId: null,
          productId: l.kind === "ITEM" ? (l.productId ?? null) : null,
          accountId: l.kind === "EXPENSE" ? (l.accountId ?? null) : null,
          accountNumber: l.kind === "EXPENSE" ? (account?.number ?? null) : SYSTEM_ACCOUNTS.INVENTORY,
          description: l.description.trim() || product?.sku || "",
          quantity,
          unitOfMeasure: product?.unitOfMeasure ?? null,
          unitCost: l.unitCost,
          amount,
          ...taxFor(l.taxCodeId, amount),
        };
      });

    built = [...fromReceipt, ...own];
  } catch (err) {
    return { ok: false, error: describe(err, "The bill could not be read.") };
  }

  if (built.length === 0) {
    return { ok: false, error: "Add at least one line, or select an item receipt." };
  }

  const subtotal = sumMoney(built.map((l) => l.amount));
  const taxTotal = sumMoney(built.map((l) => l.taxAmount));
  const total = round2(subtotal + taxTotal);
  const receiptValue = sumMoney(built.filter((l) => l.kind === "RECEIPT").map((l) => l.amount));
  const postedAmount = round2(total - receiptValue);

  if (posting && postedAmount < 0) {
    return {
      ok: false,
      error: "This bill would reduce what is owed. Enter a supplier credit for the difference instead.",
    };
  }

  const netDays = terms?.netDays ?? 0;
  const dueDate =
    parseFormDate(form.dueDate) ??
    (netDays > 0 ? new Date(billDate.getTime() + netDays * 86_400_000) : billDate);

  const locationId =
    receipt?.po.locationId ?? existing?.locationId ?? (await defaultLocationId());

  try {
    const result = await prisma.$transaction(async (tx) => {
      const header = {
        billNo: form.billNo.trim(),
        vendorId: vendor.id,
        poId: receipt?.poId ?? null,
        receiptId: receipt?.id ?? null,
        billDate,
        dueDate,
        termsId: form.termsId ?? vendor.termsId,
        status: posting ? ("OPEN" as const) : ("DRAFT" as const),
        memo: form.memo,
        notes: form.notes,
        locationId,
        subtotal,
        taxTotal,
        total,
        amountPaid: 0,
        // A draft owes nothing yet. Every total that sums balances is then
        // right even where it forgets to exclude drafts.
        balanceDue: posting ? total : 0,
        postedAt: posting ? new Date() : null,
      };
      const lineRows = built.map((l, i) => ({
        lineNo: i + 1,
        kind: l.kind,
        receiptLineId: l.receiptLineId,
        productId: l.productId,
        accountId: l.accountId,
        description: l.description,
        quantity: l.quantity,
        unitOfMeasure: l.unitOfMeasure,
        unitCost: l.unitCost,
        amount: l.amount,
        taxCodeId: l.taxCodeId,
        taxRate: l.taxRate,
        taxAmount: l.taxAmount,
        taxRecoverable: l.recoverable,
      }));

      let bill: { id: string; billNo: string };
      if (existing) {
        await tx.$queryRaw`SELECT id FROM bills WHERE id = ${existing.id} FOR UPDATE`;
        const fresh = await tx.bill.findUniqueOrThrow({
          where: { id: existing.id },
          select: { status: true },
        });
        if (fresh.status !== "DRAFT") throw new BillError("This bill has already been posted.");
        await tx.billLine.deleteMany({ where: { billId: existing.id } });
        bill = await tx.bill.update({
          where: { id: existing.id },
          data: { ...header, lines: { create: lineRows } },
          select: { id: true, billNo: true },
        });
      } else {
        bill = await tx.bill.create({
          data: { ...header, createdById: user.id, lines: { create: lineRows } },
          select: { id: true, billNo: true },
        });
      }

      if (posting) {
        if (receipt) {
          await tx.$queryRaw`SELECT id FROM receipts WHERE id = ${receipt.id} FOR UPDATE`;
          const r = await tx.receipt.findUniqueOrThrow({
            where: { id: receipt.id },
            select: { isBilled: true },
          });
          if (r.isBilled) throw new BillError("That item receipt has just been billed by someone else.");
          await tx.receipt.update({ where: { id: receipt.id }, data: { isBilled: true } });
        }

        // ── stock that arrived with the bill ─────────────────────────
        for (const l of built.filter((x) => x.kind === "ITEM" && x.productId)) {
          const landed = round2(l.amount + (l.recoverable ? 0 : l.taxAmount));
          const unitCost = l.quantity !== 0 ? landed / l.quantity : l.unitCost;
          const current = await tx.product.findUniqueOrThrow({
            where: { id: l.productId as string },
            select: { quantityOnHand: true, averageCost: true },
          });
          const oldQty = num(current.quantityOnHand);
          const oldAvg = num(current.averageCost);
          const newQty = oldQty + l.quantity;
          // Same rule as receiving: with nothing (or less) on hand, the old
          // average describes stock we do not have.
          const newAvg =
            oldQty <= 0 || newQty <= 0
              ? unitCost
              : Math.round(((oldQty * oldAvg + landed) / newQty) * 10000) / 10000;
          const updated = await tx.product.update({
            where: { id: l.productId as string },
            data: {
              quantityOnHand: { increment: l.quantity },
              averageCost: newAvg,
              lastCost: unitCost,
            },
            select: { quantityOnHand: true },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: l.productId as string,
              type: "RECEIPT",
              quantity: l.quantity,
              unitCost,
              balanceAfter: num(updated.quantityOnHand),
              referenceType: "BILL",
              referenceId: bill.id,
              referenceNumber: bill.billNo,
              memo:
                "Received on bill " +
                bill.billNo +
                " from " +
                vendor.companyName +
                " (avg cost " +
                oldAvg.toFixed(4) +
                " -> " +
                newAvg.toFixed(4) +
                ")",
              createdById: user.id,
            },
          });
        }

        // ── the ledger ───────────────────────────────────────────────
        if (postedAmount !== 0) {
          const jl: JournalLineInput[] = [];
          for (const l of built) {
            if (l.kind === "RECEIPT") continue;
            const cost = l.amount + (l.recoverable ? 0 : l.taxAmount);
            pushDebit(jl, l.accountNumber as string, cost, l.description || "Bill " + bill.billNo);
          }
          const recoverable = new Map<string, number>();
          for (const l of built) {
            if (!l.recoverable || l.taxAmount === 0 || !l.taxAccountNumber) continue;
            recoverable.set(
              l.taxAccountNumber,
              round2((recoverable.get(l.taxAccountNumber) ?? 0) + l.taxAmount),
            );
          }
          for (const [accountNumber, amount] of recoverable) {
            pushDebit(jl, accountNumber, amount, "Input tax on bill " + bill.billNo);
          }
          jl.push({
            accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE,
            credit: postedAmount,
            memo: "Bill " + bill.billNo,
            vendorId: vendor.id,
          });

          await postJournalEntry({
            tx,
            source: "BILL",
            entryDate: billDate,
            memo: "Bill " + bill.billNo + " - " + vendor.companyName,
            referenceType: "BILL",
            referenceId: bill.id,
            billId: bill.id,
            createdById: user.id,
            lines: jl,
          });

          await tx.vendor.update({
            where: { id: vendor.id },
            data: { balance: { increment: postedAmount } },
          });
        }
      }

      await writeAuditLog({
        tx,
        user,
        action: posting ? (existing ? "POST" : "CREATE") : existing ? "UPDATE" : "CREATE",
        entity: "Bill",
        entityId: bill.id,
        summary:
          user.fullName +
          (posting ? (existing ? " posted draft bill " : " entered bill ") : " saved draft bill ") +
          bill.billNo +
          " from " +
          vendor.companyName +
          " for " +
          total.toFixed(2) +
          (taxTotal !== 0 ? " incl. tax " + taxTotal.toFixed(2) : "") +
          (receipt ? " against item receipt " + receipt.receiptNo : ""),
        changes: {
          billNo: bill.billNo,
          total,
          taxTotal,
          posted: posting ? postedAmount : 0,
          receiptNo: receipt?.receiptNo ?? null,
        },
      });

      return { id: bill.id, billNo: bill.billNo, total, status: header.status };
    });

    revalidatePath("/dashboard/bills");
    revalidatePath("/dashboard/purchase-orders");
    revalidatePath("/dashboard/items");
    return { ok: true, data: result };
  } catch (err) {
    console.error("[saveBill]", err);
    return { ok: false, error: describe(err, "The bill could not be saved.") };
  }
}

/** Kept for callers written before drafts existed. Always posts. */
export async function createBill(
  input: BillFormValues,
): Promise<ActionResult<SaveBillResult>> {
  return saveBill({ ...input, mode: "post" });
}

/* ═════════════════════════════════════════════════════ delete a draft ═══ */

export async function deleteBillDraft(input: { id: string }): Promise<ActionResult<{ billNo: string }>> {
  const g = await guard(PERM.PURCHASING_ENTER_BILL);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  try {
    const billNo = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bills WHERE id = ${input.id} FOR UPDATE`;
      const bill = await tx.bill.findUnique({
        where: { id: input.id },
        include: { vendor: { select: { companyName: true } } },
      });
      if (!bill) throw new BillError("That draft no longer exists.");
      if (bill.status !== "DRAFT") {
        throw new BillError("Only a draft can be deleted. A posted bill is voided, never deleted.");
      }
      await tx.bill.delete({ where: { id: bill.id } });
      await writeAuditLog({
        tx,
        user,
        action: "DELETE",
        entity: "Bill",
        entityId: bill.id,
        summary:
          user.fullName + " deleted draft bill " + bill.billNo + " from " + bill.vendor.companyName,
      });
      return bill.billNo;
    });
    revalidatePath("/dashboard/bills");
    return { ok: true, data: { billNo } };
  } catch (err) {
    return { ok: false, error: describe(err, "The draft could not be deleted.") };
  }
}

/* ═══════════════════════════════════════════════════════════ pay bills ═══ */

export interface SettleBillsResult {
  /** First payment document number, or null when only credits were used. */
  paymentNo: string | null;
  /** Money that left the bank. */
  amount: number;
  /** Supplier credit set against the bills. */
  creditApplied: number;
  billCount: number;
  /** Credit applied per bill, so a cheque can be written for the rest. */
  credited: { billId: string; amount: number }[];
}

/**
 * Settle bills: supplier credits first (oldest credit, earliest-due bill),
 * then money for whatever is left, unless only credits were asked for.
 *
 * One transaction. Either the credits and the payment both happen or
 * neither does, so a failed payment never leaves credits half-applied.
 */
export async function settleBills(input: PayBillsValues): Promise<ActionResult<SettleBillsResult>> {
  const g = await guard(PERM.PURCHASING_PAY_BILL);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = payBillsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  const usingCredits = form.creditsOnly || form.creditCap > 0;
  if (usingCredits && !userCan(user, PERM.PURCHASING_VENDOR_CREDIT)) {
    return { ok: false, error: "Your role cannot apply supplier credits." };
  }
  if (form.creditsOnly && form.creditCap <= 0) {
    return { ok: false, error: "Choose how much supplier credit to apply." };
  }

  const paymentDate = parseFormDate(form.paymentDate);
  if (!paymentDate) return { ok: false, error: "Enter a valid payment date." };

  const wanted = form.payments.filter((p) => p.amount > 0);
  if (wanted.length === 0) {
    return { ok: false, error: "Enter an amount to pay on at least one bill." };
  }

  const [bankAccount, chequeBook] = await Promise.all([
    form.creditsOnly ? null : prisma.account.findUnique({ where: { id: form.bankAccountId } }),
    form.chequeBookId
      ? prisma.bankAccount.findUnique({ where: { id: form.chequeBookId } })
      : null,
  ]);
  if (!form.creditsOnly && !bankAccount) {
    return { ok: false, error: "That bank account no longer exists." };
  }
  if (chequeBook && bankAccount && chequeBook.accountId !== bankAccount.id) {
    return { ok: false, error: "That chequebook does not draw on the selected account." };
  }

  const fallbackLocation = await defaultLocationId();

  try {
    const result = await prisma.$transaction(async (tx) => {
      const billIds = wanted.map((w) => w.billId);
      await tx.$queryRaw`SELECT id FROM bills WHERE id = ANY(${billIds}::text[]) FOR UPDATE`;
      const bills = await tx.bill.findMany({
        where: { id: { in: billIds } },
        include: { vendor: { select: { id: true, companyName: true } } },
      });
      const billMap = new Map(bills.map((b) => [b.id, b]));

      for (const w of wanted) {
        const bill = billMap.get(w.billId);
        if (!bill) throw new BillError("One of the selected bills no longer exists.");
        if (bill.status === "VOID") throw new BillError("Bill " + bill.billNo + " is void.");
        if (bill.status === "DRAFT") {
          throw new BillError("Bill " + bill.billNo + " is a draft. Post it before paying it.");
        }
        if (w.amount > num(bill.balanceDue) + 0.005) {
          throw new BillError(
            "Cannot pay " +
              w.amount.toFixed(2) +
              " on bill " +
              bill.billNo +
              ": only " +
              num(bill.balanceDue).toFixed(2) +
              " is outstanding.",
          );
        }
      }

      // Working state per bill.
      const state = new Map(
        bills.map((b) => [
          b.id,
          { paid: num(b.amountPaid), balance: num(b.balanceDue), total: num(b.total) },
        ]),
      );
      const remaining = new Map(wanted.map((w) => [w.billId, round2(w.amount)]));
      const credited = new Map<string, number>();

      /* ── 1. supplier credits ───────────────────────────────────── */
      let creditApplied = 0;
      if (usingCredits) {
        const vendorIds = [...new Set(bills.map((b) => b.vendorId))];
        await tx.$queryRaw`SELECT id FROM vendor_credits WHERE "vendorId" = ANY(${vendorIds}::text[]) AND status = 'OPEN' FOR UPDATE`;
        const credits = await tx.vendorCredit.findMany({
          where: { vendorId: { in: vendorIds }, status: "OPEN", balanceRemaining: { gt: 0 } },
          orderBy: [{ creditDate: "asc" }, { creditNo: "asc" }],
          include: { vendor: { select: { companyName: true } } },
        });
        let capLeft = round2(form.creditCap);
        const used = new Map<string, number>();

        const order = [...wanted].sort((a, b) => {
          const da = billMap.get(a.billId)!.dueDate?.getTime() ?? 0;
          const db = billMap.get(b.billId)!.dueDate?.getTime() ?? 0;
          return da - db;
        });

        for (const w of order) {
          const bill = billMap.get(w.billId)!;
          for (const c of credits) {
            if (capLeft <= 0) break;
            let need = remaining.get(w.billId) ?? 0;
            if (need <= 0) break;
            if (c.vendorId !== bill.vendorId) continue;
            const available = round2(num(c.balanceRemaining) - (used.get(c.id) ?? 0));
            if (available <= 0) continue;
            const take = round2(Math.min(need, available, capLeft));
            if (take <= 0) continue;

            await tx.vendorCreditApplication.upsert({
              where: { vendorCreditId_billId: { vendorCreditId: c.id, billId: bill.id } },
              update: { amount: { increment: take } },
              create: { vendorCreditId: c.id, billId: bill.id, amount: take, appliedById: user.id },
            });
            used.set(c.id, round2((used.get(c.id) ?? 0) + take));
            need = round2(need - take);
            remaining.set(w.billId, need);
            credited.set(bill.id, round2((credited.get(bill.id) ?? 0) + take));
            capLeft = round2(capLeft - take);
            creditApplied = round2(creditApplied + take);
            const s = state.get(bill.id)!;
            s.paid = round2(s.paid + take);
            s.balance = round2(s.total - s.paid);
          }
        }

        for (const c of credits) {
          const take = used.get(c.id) ?? 0;
          if (take <= 0) continue;
          const newApplied = round2(num(c.amountApplied) + take);
          const newRemaining = round2(num(c.total) - newApplied);
          await tx.vendorCredit.update({
            where: { id: c.id },
            data: {
              amountApplied: newApplied,
              balanceRemaining: newRemaining,
              status: newRemaining <= 0.005 ? "APPLIED" : "OPEN",
            },
          });
          await writeAuditLog({
            tx,
            user,
            action: "UPDATE",
            entity: "VendorCredit",
            entityId: c.id,
            summary:
              "Applied " +
              take.toFixed(2) +
              " of supplier credit " +
              c.creditNo +
              " (" +
              c.vendor.companyName +
              ") from Pay Bills",
          });
        }
        if (form.creditsOnly && creditApplied === 0) {
          throw new BillError("There is no supplier credit to apply to these bills.");
        }
      }

      /* ── 2. money ──────────────────────────────────────────────── */
      let firstPaymentNo: string | null = null;
      let cashTotal = 0;
      const cashApps = form.creditsOnly
        ? []
        : wanted
            .map((w) => ({ billId: w.billId, amount: remaining.get(w.billId) ?? 0 }))
            .filter((a) => a.amount > 0.005);

      if (cashApps.length > 0) {
        const byVendor = new Map<
          string,
          { vendorId: string; name: string; total: number; apps: typeof cashApps }
        >();
        for (const app of cashApps) {
          const bill = billMap.get(app.billId)!;
          const entry = byVendor.get(bill.vendorId) ?? {
            vendorId: bill.vendorId,
            name: bill.vendor.companyName,
            total: 0,
            apps: [],
          };
          entry.total = round2(entry.total + app.amount);
          entry.apps.push(app);
          byVendor.set(bill.vendorId, entry);
        }

        // A handwritten cheque pays one payee.
        const chequeNo =
          form.method === "CHECK" && form.referenceNo && /^\d+$/.test(form.referenceNo.trim())
            ? parseInt(form.referenceNo.trim(), 10)
            : null;
        if (chequeNo !== null && byVendor.size > 1) {
          throw new BillError(
            "One cheque pays one vendor. Select bills from a single vendor, or use Print Cheque to write one per vendor.",
          );
        }
        if (chequeNo !== null && chequeBook) {
          await tx.$queryRaw`SELECT id FROM bank_accounts WHERE id = ${chequeBook.id} FOR UPDATE`;
          const clash = await tx.cheque.findFirst({
            where: { bankAccountId: chequeBook.id, chequeNumber: chequeNo },
            select: { id: true },
          });
          if (clash) {
            throw new BillError(
              "Cheque " + chequeNo + " has already been written from " + chequeBook.name + ".",
            );
          }
          const book = await tx.bankAccount.findUniqueOrThrow({
            where: { id: chequeBook.id },
            select: { nextChequeNumber: true },
          });
          if (chequeNo >= book.nextChequeNumber) {
            // Used up: a printed cheque must never reuse a handwritten number.
            await tx.bankAccount.update({
              where: { id: chequeBook.id },
              data: { nextChequeNumber: chequeNo + 1 },
            });
          }
        }

        for (const group of byVendor.values()) {
          const paymentNo = await nextDocumentNumber(tx, "BILL_PAYMENT");
          if (!firstPaymentNo) firstPaymentNo = paymentNo;
          const firstBill = billMap.get(group.apps[0].billId)!;

          const payment = await tx.billPayment.create({
            data: {
              paymentNo,
              vendorId: group.vendorId,
              paymentDate,
              method: form.method,
              referenceNo: form.referenceNo,
              amount: group.total,
              bankAccountId: bankAccount!.id,
              memo: form.memo,
              locationId: firstBill.locationId ?? fallbackLocation,
              createdById: user.id,
              applications: {
                create: group.apps.map((a) => ({ billId: a.billId, amount: a.amount })),
              },
            },
            select: { id: true },
          });

          for (const app of group.apps) {
            const s = state.get(app.billId)!;
            s.paid = round2(s.paid + app.amount);
            s.balance = round2(s.total - s.paid);
          }

          await tx.vendor.update({
            where: { id: group.vendorId },
            data: { balance: { decrement: group.total } },
          });

          // DR Accounts Payable / CR the account the money left from.
          await postJournalEntry({
            tx,
            source: "BILL_PAYMENT",
            entryDate: paymentDate,
            memo: "Bill payment " + paymentNo + " - " + group.name,
            referenceType: "BILL_PAYMENT",
            referenceId: payment.id,
            createdById: user.id,
            lines: [
              {
                accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE,
                debit: group.total,
                memo: paymentNo,
                vendorId: group.vendorId,
              },
              { accountNumber: bankAccount!.number, credit: group.total, memo: paymentNo },
            ],
          });

          await writeAuditLog({
            tx,
            user,
            action: "PAYMENT",
            entity: "BillPayment",
            entityId: payment.id,
            summary:
              user.fullName +
              " paid " +
              group.total.toFixed(2) +
              " to " +
              group.name +
              " (" +
              paymentNo +
              ", " +
              form.method +
              (form.referenceNo ? " " + form.referenceNo : "") +
              ") from " +
              bankAccount!.number +
              " " +
              bankAccount!.name,
            changes: { paymentNo, amount: group.total, bills: group.apps.length },
          });
          cashTotal = round2(cashTotal + group.total);
        }
      }

      /* ── 3. bill balances ──────────────────────────────────────── */
      for (const [billId, s] of state) {
        const bill = billMap.get(billId)!;
        if (Math.abs(s.paid - num(bill.amountPaid)) < 0.005) continue;
        await tx.bill.update({
          where: { id: billId },
          data: {
            amountPaid: s.paid,
            balanceDue: s.balance,
            status: s.balance <= 0.005 ? "PAID" : "PARTIALLY_PAID",
          },
        });
      }

      return {
        paymentNo: firstPaymentNo,
        amount: cashTotal,
        creditApplied,
        billCount: wanted.length,
        credited: [...credited].map(([billId, amount]) => ({ billId, amount })),
      };
    });

    revalidatePath("/dashboard/bills");
    revalidatePath("/dashboard/vendor-credits");
    revalidatePath("/dashboard/accounting/ap-aging");
    revalidatePath("/dashboard");
    return { ok: true, data: result };
  } catch (err) {
    console.error("[settleBills]", err);
    return { ok: false, error: describe(err, "The payment could not be posted.") };
  }
}

/** The original Pay Bills action: money only, no credits. */
export async function payBills(
  input: PayBillsValues,
): Promise<ActionResult<{ paymentNo: string; amount: number; billCount: number }>> {
  const res = await settleBills({ ...input, creditCap: 0, creditsOnly: false });
  if (!res.ok) return res;
  return {
    ok: true,
    data: { paymentNo: res.data.paymentNo ?? "", amount: res.data.amount, billCount: res.data.billCount },
  };
}

/* ═════════════════════════════════════════ vendor payment settings ═══ */

export async function updateVendorPaymentSettings(input: {
  vendorId: string;
  creditLimit: number | null;
  preferredPaymentMethod: "CHECK" | "ACH" | "CREDIT_CARD" | "CASH" | "OTHER" | null;
  termsId: string | null;
}): Promise<ActionResult<{ vendorId: string }>> {
  const g = await guard(PERM.PURCHASING_PAY_BILL);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  if (input.creditLimit !== null && (!Number.isFinite(input.creditLimit) || input.creditLimit < 0)) {
    return { ok: false, error: "A credit limit is zero or more. Leave it blank for no limit." };
  }
  const methods = ["CHECK", "ACH", "CREDIT_CARD", "CASH", "OTHER"];
  if (input.preferredPaymentMethod && !methods.includes(input.preferredPaymentMethod)) {
    return { ok: false, error: "Choose a payment method from the list." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.vendor.findUnique({
        where: { id: input.vendorId },
        include: { terms: { select: { name: true } } },
      });
      if (!before) throw new BillError("That vendor no longer exists.");
      if (input.termsId) {
        const t = await tx.terms.findUnique({ where: { id: input.termsId }, select: { id: true } });
        if (!t) throw new BillError("Those payment terms no longer exist.");
      }
      await tx.vendor.update({
        where: { id: input.vendorId },
        data: {
          creditLimit: input.creditLimit === null ? null : round2(input.creditLimit),
          preferredPaymentMethod: input.preferredPaymentMethod,
          termsId: input.termsId,
        },
      });
      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "Vendor",
        entityId: input.vendorId,
        summary:
          user.fullName +
          " changed payment settings for " +
          before.companyName +
          " (credit limit " +
          (before.creditLimit === null ? "none" : num(before.creditLimit).toFixed(2)) +
          " -> " +
          (input.creditLimit === null ? "none" : input.creditLimit.toFixed(2)) +
          ")",
      });
    });
    revalidatePath("/dashboard/bills/activity");
    return { ok: true, data: { vendorId: input.vendorId } };
  } catch (err) {
    return { ok: false, error: describe(err, "The vendor could not be updated.") };
  }
}

/* ═════════════════════════════════════════════════════════════ export ═══ */

/**
 * Records that someone exported payables data. The file is built in the
 * browser from rows the screen already holds; what the server owns is the
 * permission and the audit trail.
 */
export async function recordPayablesExport(input: {
  what: string;
  rows: number;
}): Promise<ActionResult<{ ok: true }>> {
  const g = await guard(PERM.REPORTS_EXPORT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;
  await writeAuditLog({
    user,
    action: "EXPORT",
    entity: "Bill",
    summary: user.fullName + " exported " + input.rows + " rows of " + input.what.slice(0, 80),
  });
  return { ok: true, data: { ok: true } };
}
