"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2, sumMoney } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { postJournalEntry } from "@/lib/ledger";
import {
  buildCreditMemoJournalLines,
  computeCreditTotals,
  creditLineAmount,
  coreUnitsOutstanding,
  CreditMemoError,
} from "@/lib/credit-math";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import { resolveTaxSplit } from "@/lib/tax-split";
import {
  creditMemoFormSchema,
  applyCreditSchema,
  voidCreditSchema,
  waiveCoreSchema,
  type CreditMemoFormValues,
  type ApplyCreditValues,
  type VoidCreditValues,
  type WaiveCoreValues,
} from "@/lib/validation/credits";

/**
 * Credit memos, returns and core deposits (RTN).
 *
 * WHY A CREDIT IS A DOCUMENT, NOT A NEGATIVE INVOICE
 * --------------------------------------------------
 * A negative invoice would be simpler and wrong in three ways: it would
 * break the invoice numbering sequence's meaning, it would let one document
 * both charge and credit, and it would make "what did we take back this
 * month" unanswerable without inspecting signs. A separate document keeps
 * A/R reconcilable — every reduction is either a payment or a credit memo,
 * and both have their own register.
 *
 * WHAT RESTOCK MEANS
 * ------------------
 * `restock` is per line, not per memo, because a returned part and a
 * scrapped warranty failure routinely appear on the same credit. Only a
 * restocked line puts stock back and reverses COGS; a scrapped line credits
 * the customer and leaves the cost expensed, which is the right answer and
 * the one a blind reversal of the invoice would get wrong.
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

function describeError(err: unknown): string {
  if (err instanceof CreditMemoError) return err.message;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return "That record already exists.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "The credit could not be saved. Nothing was posted.";
}

/* ══════════════════════════════════════════ create / post a credit ═══ */

export interface SaveCreditResult {
  creditMemoId: string;
  creditMemoNo: string;
  total: number;
  posted: boolean;
}

/**
 * Raise a credit memo, and post it when `post` is set.
 *
 * A draft moves nothing: no stock, no GL, no change to what the customer
 * owes. Posting is the irreversible step and needs `sales.approve_credit`,
 * so the counter can write a return up but not forgive a debt on its own.
 */
export async function saveCreditMemo(
  input: CreditMemoFormValues,
  options: { post: boolean },
): Promise<ActionResult<SaveCreditResult>> {
  const g = await guard(
    options.post ? PERM.SALES_APPROVE_CREDIT : PERM.SALES_CREATE_CREDIT,
  );
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = creditMemoFormSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  const creditDate = parseFormDate(form.creditDate);
  if (!creditDate) return { ok: false, error: "Enter a valid credit date." };

  const customer = await prisma.customer.findUnique({
    where: { id: form.customerId },
    select: { id: true, companyName: true },
  });
  if (!customer) return { ok: false, error: "That customer no longer exists." };

  const totals = computeCreditTotals(
    form.lines.map((l) => ({
      itemType: l.itemType,
      quantity: l.quantity,
      rate: l.rate,
      isTaxable: l.isTaxable,
      restock: l.restock,
      unitCost: l.unitCost,
      isCoreReturn: Boolean(l.coreDepositId),
    })),
    form.taxRate,
  );

  if (totals.total <= 0) {
    return { ok: false, error: "A credit memo must be for more than zero." };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Core lines are validated under a lock before anything is written:
      // two returns of the same core would otherwise both find it
      // outstanding and both credit it.
      const coreIds = form.lines
        .map((l) => l.coreDepositId)
        .filter((id): id is string => Boolean(id));

      if (coreIds.length > 0) {
        await tx.$queryRaw`SELECT id FROM core_deposits WHERE id = ANY(${coreIds}::text[]) FOR UPDATE`;

        const deposits = await tx.coreDeposit.findMany({
          where: { id: { in: coreIds } },
          include: { product: { select: { sku: true } } },
        });
        const byId = new Map(deposits.map((d) => [d.id, d]));

        for (const line of form.lines) {
          if (!line.coreDepositId) continue;
          const dep = byId.get(line.coreDepositId);
          if (!dep) throw new CreditMemoError("A core deposit on this credit no longer exists.");
          if (dep.customerId !== form.customerId) {
            throw new CreditMemoError(
              "Core deposit for " + dep.product.sku + " belongs to a different customer.",
            );
          }
          const outstanding = coreUnitsOutstanding(dep);
          if (line.quantity > outstanding + 0.0005) {
            throw new CreditMemoError(
              "Only " +
                outstanding +
                " core(s) of " +
                dep.product.sku +
                " are still outstanding; this credit returns " +
                line.quantity +
                ".",
            );
          }
        }
      }

      const creditMemoNo = await nextDocumentNumber(tx, "CREDIT_MEMO");

      const memo = await tx.creditMemo.create({
        data: {
          creditMemoNo,
          customerId: form.customerId,
          invoiceId: form.invoiceId,
          creditDate,
          reason: form.reason,
          status: "DRAFT",
          memo: form.memo,
          subtotal: totals.subtotal,
          taxCodeId: form.taxCodeId,
          taxRate: form.taxRate,
          taxTotal: totals.taxTotal,
          total: totals.total,
          amountApplied: 0,
          balanceRemaining: totals.total,
          costTotal: totals.costTotal,
          createdById: user.id,
          lines: {
            create: form.lines.map((l, i) => ({
              lineNo: i + 1,
              productId: l.productId,
              isManual: l.isManual,
              itemType: l.itemType,
              sku: l.sku,
              description: l.description,
              quantity: l.quantity,
              unitOfMeasure: l.unitOfMeasure,
              rate: l.rate,
              amount: creditLineAmount({
                itemType: l.itemType,
                quantity: l.quantity,
                rate: l.rate,
              }),
              isTaxable: l.isTaxable,
              restock: l.restock,
              unitCost: l.unitCost,
              costAmount:
                l.itemType === "INVENTORY" && l.restock
                  ? round2(l.quantity * l.unitCost)
                  : 0,
              originalInvoiceLineId: l.originalInvoiceLineId,
              coreDepositId: l.coreDepositId,
            })),
          },
        },
        select: { id: true, creditMemoNo: true },
      });

      if (!options.post) {
        await writeAuditLog({
          tx,
          action: "CREATE",
          entity: "CreditMemo",
          entityId: memo.id,
          user,
          summary:
            "Raised credit memo " +
            memo.creditMemoNo +
            " for " +
            customer.companyName +
            " — " +
            totals.total.toFixed(2) +
            " (draft, not posted)",
        });
        return { memo, posted: false };
      }

      await postCreditMemoInTransaction({ tx, creditMemoId: memo.id, user });
      return { memo, posted: true };
    });

    revalidatePath("/dashboard/credit-memos");
    revalidatePath("/dashboard/cores");
    revalidatePath("/dashboard/customers");

    return {
      ok: true,
      data: {
        creditMemoId: result.memo.id,
        creditMemoNo: result.memo.creditMemoNo,
        total: totals.total,
        posted: result.posted,
      },
    };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

export async function postCreditMemo(
  creditMemoId: string,
): Promise<ActionResult<{ creditMemoNo: string; total: number }>> {
  const g = await guard(PERM.SALES_APPROVE_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const existing = await prisma.creditMemo.findUnique({
    where: { id: creditMemoId },
    select: { creditMemoNo: true, total: true, status: true },
  });
  if (!existing) return { ok: false, error: "That credit memo no longer exists." };
  if (existing.status !== "DRAFT") {
    return { ok: false, error: "That credit memo has already been posted." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await postCreditMemoInTransaction({ tx, creditMemoId, user });
    });

    revalidatePath("/dashboard/credit-memos");
    revalidatePath("/dashboard/cores");

    return {
      ok: true,
      data: { creditMemoNo: existing.creditMemoNo, total: num(existing.total) },
    };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

type Tx = Prisma.TransactionClient;

/**
 * The posting. One code path whether it runs as part of "save and post" or
 * on a draft later, so the two routes cannot drift apart.
 */
async function postCreditMemoInTransaction(args: {
  tx: Tx;
  creditMemoId: string;
  user: AuthUser;
}): Promise<void> {
  const { tx, creditMemoId, user } = args;

  // Single-post guard: a double-submitted form posts once.
  const claimed = await tx.creditMemo.updateMany({
    where: { id: creditMemoId, status: "DRAFT" },
    data: { status: "OPEN", postedAt: new Date() },
  });
  if (claimed.count !== 1) {
    throw new CreditMemoError("That credit memo was already posted by another request.");
  }

  const memo = await tx.creditMemo.findUniqueOrThrow({
    where: { id: creditMemoId },
    include: {
      lines: { orderBy: { lineNo: "asc" } },
      customer: { select: { id: true, companyName: true } },
    },
  });

  /* ── you cannot give back more than you sold ─────────────────────── */
  //
  // Without this, crediting the same invoice twice is accepted and A/R goes
  // negative — the customer ends up owed money the shop never took. The
  // check runs under a lock on the invoice so two credits raised at once
  // cannot each find room for themselves.
  if (memo.invoiceId) {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${memo.invoiceId} FOR UPDATE`;

    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: memo.invoiceId },
      select: { invoiceNo: true, total: true },
    });

    const prior = await tx.creditMemo.aggregate({
      where: {
        invoiceId: memo.invoiceId,
        status: { notIn: ["VOID", "DRAFT"] },
        id: { not: memo.id },
      },
      _sum: { total: true },
    });

    const alreadyCredited = num(prior._sum.total);
    const wouldBe = round2(alreadyCredited + num(memo.total));

    if (wouldBe > num(invoice.total) + 0.005) {
      throw new CreditMemoError(
        "Invoice " +
          invoice.invoiceNo +
          " was " +
          num(invoice.total).toFixed(2) +
          " and " +
          alreadyCredited.toFixed(2) +
          " has already been credited against it. This credit of " +
          num(memo.total).toFixed(2) +
          " would give back more than was sold.",
      );
    }
  }

  /* ── stock back on the shelf, for restocked lines only ───────────── */

  for (const line of memo.lines) {
    if (line.itemType !== "INVENTORY" || !line.restock || !line.productId) continue;
    const qty = num(line.quantity);
    const updated = await tx.product.update({
      where: { id: line.productId },
      data: { quantityOnHand: { increment: qty } },
      select: { quantityOnHand: true },
    });
    await tx.inventoryMovement.create({
      data: {
        productId: line.productId,
        type: "SALE_RETURN",
        quantity: qty,
        unitCost: num(line.unitCost),
        balanceAfter: num(updated.quantityOnHand),
        referenceType: "CREDIT_MEMO",
        referenceId: memo.id,
        referenceNumber: memo.creditMemoNo,
        memo: "Return on " + memo.creditMemoNo,
        createdById: user.id,
      },
    });
  }

  /* ── core deposits, under the lock taken earlier ─────────────────── */

  const coreLines = memo.lines.filter((l) => l.coreDepositId);
  if (coreLines.length > 0) {
    const ids = coreLines.map((l) => l.coreDepositId!);
    await tx.$queryRaw`SELECT id FROM core_deposits WHERE id = ANY(${ids}::text[]) FOR UPDATE`;

    const deposits = await tx.coreDeposit.findMany({ where: { id: { in: ids } } });
    const byId = new Map(deposits.map((d) => [d.id, d]));

    for (const line of coreLines) {
      const dep = byId.get(line.coreDepositId!);
      if (!dep) throw new CreditMemoError("A core deposit on this credit no longer exists.");

      const qty = num(line.quantity);
      const outstanding = coreUnitsOutstanding(dep);
      if (qty > outstanding + 0.0005) {
        throw new CreditMemoError(
          "Only " + outstanding + " core(s) are still outstanding on that deposit.",
        );
      }

      const newReturned = round2(num(dep.quantityReturned) + qty);
      await tx.coreDeposit.update({
        where: { id: dep.id },
        data: {
          quantityReturned: newReturned,
          amountCredited: round2(num(dep.amountCredited) + num(line.amount)),
          status: newReturned >= num(dep.quantity) - 0.0005 ? "RETURNED" : "OUTSTANDING",
        },
      });
    }
  }

  /* ── the posting ─────────────────────────────────────────────────── */

  const totals = computeCreditTotals(
    memo.lines.map((l) => ({
      itemType: l.itemType,
      quantity: num(l.quantity),
      rate: num(l.rate),
      isTaxable: l.isTaxable,
      restock: l.restock,
      unitCost: num(l.unitCost),
      isCoreReturn: Boolean(l.coreDepositId),
    })),
    num(memo.taxRate),
  );

  /*
   * Reverse the same authorities the sale charged. The components come
   * from the code the credit carries, so a credit raised against an old
   * invoice splits by today's components — acceptable, because the
   * authorities themselves rarely change, and the alternative (reading
   * the original invoice's snapshot) breaks for a goodwill credit that
   * has no invoice behind it.
   */
  const taxSplit = await resolveTaxSplit(
    tx,
    memo.taxCodeId,
    totals.taxableBase,
    num(memo.taxTotal),
  );
  const creditTaxSplit = taxSplit.allocations;

  if (creditTaxSplit.length > 0 && num(memo.taxTotal) !== 0) {
    await tx.documentTaxLine.createMany({
      data: creditTaxSplit.map((t, i) => ({
        creditMemoId: memo.id,
        name: t.name,
        authority: t.authority,
        rate: t.rate,
        // Stored as what was given back, so a return reads as a negative
        // on the sales-tax return rather than as another charge.
        taxableBase: -t.taxableBase,
        amount: -t.amount,
        accountId: taxSplit.accountIds[i] ?? null,
      })),
    });
  }

  const entry = await postJournalEntry({
    tx,
    source: "CREDIT_MEMO",
    entryDate: memo.creditDate,
    memo: "Credit memo " + memo.creditMemoNo + " — " + memo.customer.companyName,
    referenceType: "CreditMemo",
    referenceId: memo.id,
    creditMemoId: memo.id,
    createdById: user.id,
    lines: buildCreditMemoJournalLines({
      customerId: memo.customerId,
      creditMemoNo: memo.creditMemoNo,
      total: num(memo.total),
      partsCredit: totals.partsCredit,
      serviceCredit: totals.serviceCredit,
      otherCredit: totals.otherCredit,
      coreCredit: totals.coreCredit,
      taxTotal: num(memo.taxTotal),
      taxSplit: creditTaxSplit.map((t, i) => ({
        accountNumber: taxSplit.accountNumbers[i] ?? null,
        amount: t.amount,
      })),
      costRestocked: totals.costTotal,
    }),
  });

  // The customer owes less.
  await tx.customer.update({
    where: { id: memo.customerId },
    data: { balance: { decrement: num(memo.total) } },
  });

  const scrapped = memo.lines.filter(
    (l) => l.itemType === "INVENTORY" && !l.restock,
  ).length;

  await writeAuditLog({
    tx,
    action: "POST",
    entity: "CreditMemo",
    entityId: memo.id,
    user,
    summary:
      "Posted credit memo " +
      memo.creditMemoNo +
      " for " +
      memo.customer.companyName +
      " — " +
      num(memo.total).toFixed(2) +
      " (" +
      memo.reason +
      (scrapped > 0 ? ", " + scrapped + " line(s) scrapped not restocked" : "") +
      ", " +
      entry.entryNo +
      ")",
  });
}

/* ═════════════════════════════════════════ apply a credit to invoices ═══ */

/**
 * Apply an open credit against one or more invoices.
 *
 * No GL entry: both the credit and the invoice already sit in A/R, so
 * applying one to the other moves nothing between accounts. What it does is
 * settle the subledger, which is why the invoice balance and the credit's
 * remaining balance are updated under a lock in one transaction.
 */
export async function applyCredit(
  input: ApplyCreditValues,
): Promise<ActionResult<{ applied: number; invoiceCount: number }>> {
  const g = await guard(PERM.SALES_APPROVE_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = applyCreditSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const { creditMemoId, applications } = parsed.data;
  const wanted = applications.filter((a) => a.amount > 0);
  if (wanted.length === 0) {
    return { ok: false, error: "Enter an amount to apply to at least one invoice." };
  }

  try {
    const applied = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM credit_memos WHERE id = ${creditMemoId} FOR UPDATE`;

      const memo = await tx.creditMemo.findUniqueOrThrow({
        where: { id: creditMemoId },
        include: { customer: { select: { companyName: true } } },
      });
      if (memo.status === "VOID") throw new CreditMemoError("That credit is void.");
      if (memo.status === "DRAFT") {
        throw new CreditMemoError("Post the credit memo before applying it.");
      }

      const requested = sumMoney(wanted.map((a) => a.amount));
      if (requested > num(memo.balanceRemaining) + 0.005) {
        throw new CreditMemoError(
          "Only " +
            num(memo.balanceRemaining).toFixed(2) +
            " of this credit is left to apply; " +
            requested.toFixed(2) +
            " was requested.",
        );
      }

      const invoiceIds = wanted.map((a) => a.invoiceId);
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ANY(${invoiceIds}::text[]) FOR UPDATE`;

      const invoices = await tx.invoice.findMany({
        where: { id: { in: invoiceIds } },
        select: {
          id: true,
          invoiceNo: true,
          customerId: true,
          total: true,
          amountPaid: true,
          balanceDue: true,
          status: true,
        },
      });
      const byId = new Map(invoices.map((i) => [i.id, i]));

      for (const app of wanted) {
        const inv = byId.get(app.invoiceId);
        if (!inv) throw new CreditMemoError("One of those invoices no longer exists.");
        if (inv.customerId !== memo.customerId) {
          throw new CreditMemoError(
            "Invoice " + inv.invoiceNo + " belongs to a different customer.",
          );
        }
        if (inv.status === "VOID") {
          throw new CreditMemoError("Invoice " + inv.invoiceNo + " is void.");
        }
        if (app.amount > num(inv.balanceDue) + 0.005) {
          throw new CreditMemoError(
            "Cannot apply " +
              app.amount.toFixed(2) +
              " to invoice " +
              inv.invoiceNo +
              " — only " +
              num(inv.balanceDue).toFixed(2) +
              " is outstanding.",
          );
        }

        const newPaid = round2(num(inv.amountPaid) + app.amount);
        const newBalance = round2(num(inv.total) - newPaid);
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            amountPaid: newPaid,
            balanceDue: newBalance,
            status: newBalance <= 0.005 ? "PAID" : "PARTIALLY_PAID",
          },
        });

        await tx.creditApplication.upsert({
          where: {
            creditMemoId_invoiceId: { creditMemoId, invoiceId: inv.id },
          },
          update: { amount: { increment: app.amount } },
          create: {
            creditMemoId,
            invoiceId: inv.id,
            amount: app.amount,
            appliedById: user.id,
          },
        });
      }

      const newApplied = round2(num(memo.amountApplied) + requested);
      const newRemaining = round2(num(memo.total) - newApplied);
      await tx.creditMemo.update({
        where: { id: creditMemoId },
        data: {
          amountApplied: newApplied,
          balanceRemaining: newRemaining,
          status: newRemaining <= 0.005 ? "APPLIED" : "OPEN",
        },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "CreditMemo",
        entityId: creditMemoId,
        user,
        summary:
          "Applied " +
          requested.toFixed(2) +
          " of credit " +
          memo.creditMemoNo +
          " (" +
          memo.customer.companyName +
          ") across " +
          wanted.length +
          " invoice(s)",
      });

      return requested;
    });

    revalidatePath("/dashboard/credit-memos");
    revalidatePath("/dashboard/invoices");

    return { ok: true, data: { applied, invoiceCount: wanted.length } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═════════════════════════════════════════════════════════ void ═══ */

export async function voidCreditMemo(
  input: VoidCreditValues,
): Promise<ActionResult<{ creditMemoNo: string }>> {
  const g = await guard(PERM.SALES_APPROVE_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = voidCreditSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const { creditMemoId, reason } = parsed.data;

  try {
    const creditMemoNo = await prisma.$transaction(async (tx) => {
      const claimed = await tx.creditMemo.updateMany({
        where: { id: creditMemoId, status: { in: ["DRAFT", "OPEN"] } },
        data: {
          status: "VOID",
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: reason,
        },
      });
      if (claimed.count !== 1) {
        throw new CreditMemoError(
          "Only an unapplied credit can be voided. Reverse the applications first.",
        );
      }

      const memo = await tx.creditMemo.findUniqueOrThrow({
        where: { id: creditMemoId },
        include: { lines: true, customer: { select: { companyName: true } } },
      });

      // A draft never posted, so there is nothing to undo.
      if (memo.postedAt) {
        // Take the restocked parts back off the shelf.
        for (const line of memo.lines) {
          if (line.itemType !== "INVENTORY" || !line.restock || !line.productId) continue;
          const qty = num(line.quantity);
          const updated = await tx.product.update({
            where: { id: line.productId },
            data: { quantityOnHand: { decrement: qty } },
            select: { quantityOnHand: true },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: line.productId,
              type: "SALE",
              quantity: -qty,
              unitCost: num(line.unitCost),
              balanceAfter: num(updated.quantityOnHand),
              referenceType: "CREDIT_MEMO_VOID",
              referenceId: memo.id,
              referenceNumber: memo.creditMemoNo,
              memo: "Void of " + memo.creditMemoNo,
              createdById: user.id,
            },
          });
        }

        // Put the cores back out.
        for (const line of memo.lines) {
          if (!line.coreDepositId) continue;
          const dep = await tx.coreDeposit.findUniqueOrThrow({
            where: { id: line.coreDepositId },
          });
          await tx.coreDeposit.update({
            where: { id: dep.id },
            data: {
              quantityReturned: round2(
                Math.max(0, num(dep.quantityReturned) - num(line.quantity)),
              ),
              amountCredited: round2(
                Math.max(0, num(dep.amountCredited) - num(line.amount)),
              ),
              status: "OUTSTANDING",
            },
          });
        }

        const original = await tx.journalEntry.findFirst({
          where: { creditMemoId: memo.id, isReversal: false },
          include: { lines: { include: { account: true } } },
        });
        if (original) {
          await postJournalEntry({
            tx,
            source: "CREDIT_MEMO_VOID",
            memo: "Void of credit memo " + memo.creditMemoNo + " — " + reason,
            referenceType: "CreditMemo",
            referenceId: memo.id,
            creditMemoId: memo.id,
            createdById: user.id,
            isReversal: true,
            reversesId: original.id,
            lines: original.lines.map((l) => ({
              accountNumber: l.account.number,
              debit: num(l.credit),
              credit: num(l.debit),
              memo: "Void " + memo.creditMemoNo,
              customerId: l.customerId,
              vendorId: l.vendorId,
            })),
          });
        }

        await tx.customer.update({
          where: { id: memo.customerId },
          data: { balance: { increment: num(memo.total) } },
        });

        // A voided document charged nobody anything. Its tax snapshot has
        // to go with it, or the sales-tax return still shows the
        // authorities owed (or owed back) for a document that no longer
        // exists. The GL keeps its reversal pair for audit; this table is
        // the working set the return is filed from.
        await tx.documentTaxLine.deleteMany({ where: { creditMemoId: memo.id } });
      }

      await writeAuditLog({
        tx,
        action: "VOID",
        entity: "CreditMemo",
        entityId: memo.id,
        user,
        isSensitive: true,
        summary:
          "Voided credit memo " +
          memo.creditMemoNo +
          " for " +
          memo.customer.companyName +
          " — " +
          num(memo.total).toFixed(2) +
          " — " +
          reason,
      });

      return memo.creditMemoNo;
    });

    revalidatePath("/dashboard/credit-memos");
    revalidatePath("/dashboard/cores");

    return { ok: true, data: { creditMemoNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ══════════════════════════════════════════════════ waive a core ═══ */

/**
 * Write off a core the customer is never going to bring back.
 *
 * No GL entry: the core charge was billed as income when the part was sold
 * and stays earned. Waiving only closes the register row so the outstanding
 * list reflects reality — which is the whole point of having the list.
 */
export async function waiveCoreDeposit(
  input: WaiveCoreValues,
): Promise<ActionResult<{ sku: string; amount: number }>> {
  const g = await guard(PERM.CORES_WAIVE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = waiveCoreSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const { coreDepositId, reason } = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const claimed = await tx.coreDeposit.updateMany({
        where: { id: coreDepositId, status: "OUTSTANDING" },
        data: {
          status: "WAIVED",
          waivedAt: new Date(),
          waivedById: user.id,
          waiveReason: reason,
        },
      });
      if (claimed.count !== 1) {
        throw new CreditMemoError("That core deposit is not outstanding.");
      }

      const dep = await tx.coreDeposit.findUniqueOrThrow({
        where: { id: coreDepositId },
        include: {
          product: { select: { sku: true } },
          customer: { select: { companyName: true } },
        },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "CoreDeposit",
        entityId: dep.id,
        user,
        isSensitive: true,
        summary:
          "Wrote off core deposit for " +
          dep.product.sku +
          " (" +
          dep.customer.companyName +
          ") — " +
          num(dep.totalCharge).toFixed(2) +
          " retained — " +
          reason,
      });

      return { sku: dep.product.sku, amount: num(dep.totalCharge) };
    });

    revalidatePath("/dashboard/cores");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}
