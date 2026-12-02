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
import { SYSTEM_ACCOUNTS, type JournalLineInput } from "@/lib/ledger-accounts";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  vendorCreditSchema,
  type VendorCreditValues,
} from "@/lib/validation/vendor-credits";

/**
 * Vendor credits (VCR).
 *
 * The payables mirror of a customer credit memo: it reduces Accounts
 * Payable without any money changing hands. Two shapes, and the
 * difference decides the posting:
 *
 *   returnsStock  parts going back to the supplier — DR A/P, CR Inventory
 *   otherwise     a billing correction or rebate   — DR A/P, CR <account>
 *
 * Getting that wrong is how a shop ends up with stock on the shelf that
 * the supplier has already taken back.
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

class VendorCreditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VendorCreditError";
  }
}

function describeError(err: unknown): string {
  if (err instanceof VendorCreditError) return err.message;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return "That credit already exists.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "The credit could not be saved.";
}

/* ══════════════════════════════════════════════ raise and post ═══ */

export async function saveVendorCredit(
  input: VendorCreditValues,
  options: { post: boolean },
): Promise<ActionResult<{ id: string; creditNo: string; total: number; posted: boolean }>> {
  const g = await guard(PERM.PURCHASING_VENDOR_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = vendorCreditSchema.safeParse(input);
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

  const vendor = await prisma.vendor.findUnique({
    where: { id: form.vendorId },
    select: { id: true, companyName: true },
  });
  if (!vendor) return { ok: false, error: "That supplier no longer exists." };

  const amounts = form.lines.map((l) => round2(l.quantity * l.unitCost));
  const total = sumMoney(amounts);
  if (total <= 0) return { ok: false, error: "A credit must be for more than zero." };

  try {
    const result = await prisma.$transaction(async (tx) => {
      const creditNo = await nextDocumentNumber(tx, "VENDOR_CREDIT");

      const credit = await tx.vendorCredit.create({
        data: {
          creditNo,
          vendorId: form.vendorId,
          billId: form.billId,
          creditDate,
          reason: form.reason,
          status: "DRAFT",
          memo: form.memo,
          subtotal: total,
          taxTotal: 0,
          total,
          amountApplied: 0,
          balanceRemaining: total,
          warrantyClaimId: form.warrantyClaimId,
          createdById: user.id,
          lines: {
            create: form.lines.map((l, i) => ({
              lineNo: i + 1,
              productId: l.returnsStock ? l.productId : null,
              accountId: l.returnsStock ? null : l.accountId,
              description: l.description,
              quantity: l.quantity,
              unitCost: l.unitCost,
              amount: amounts[i],
              returnsStock: l.returnsStock,
            })),
          },
        },
        select: { id: true, creditNo: true },
      });

      if (!options.post) {
        await writeAuditLog({
          tx,
          action: "CREATE",
          entity: "VendorCredit",
          entityId: credit.id,
          user,
          summary:
            "Raised supplier credit " + credit.creditNo + " from " +
            vendor.companyName + " — " + total.toFixed(2) + " (draft)",
        });
        return { credit, posted: false };
      }

      await postVendorCreditInTransaction({ tx, id: credit.id, user });
      return { credit, posted: true };
    });

    revalidatePath("/dashboard/vendor-credits");
    revalidatePath("/dashboard/bills");

    return {
      ok: true,
      data: {
        id: result.credit.id,
        creditNo: result.credit.creditNo,
        total,
        posted: result.posted,
      },
    };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

export async function postVendorCredit(
  id: string,
): Promise<ActionResult<{ creditNo: string }>> {
  const g = await guard(PERM.PURCHASING_VENDOR_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  try {
    const creditNo = await prisma.$transaction(async (tx) =>
      postVendorCreditInTransaction({ tx, id, user }),
    );
    revalidatePath("/dashboard/vendor-credits");
    return { ok: true, data: { creditNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

type Tx = Prisma.TransactionClient;

async function postVendorCreditInTransaction(args: {
  tx: Tx;
  id: string;
  user: AuthUser;
}): Promise<string> {
  const { tx, id, user } = args;

  const claimed = await tx.vendorCredit.updateMany({
    where: { id, status: "DRAFT" },
    data: { status: "OPEN", postedAt: new Date() },
  });
  if (claimed.count !== 1) {
    throw new VendorCreditError("That credit has already been posted.");
  }

  const credit = await tx.vendorCredit.findUniqueOrThrow({
    where: { id },
    include: {
      lines: { orderBy: { lineNo: "asc" }, include: { account: true, product: true } },
      vendor: { select: { id: true, companyName: true } },
    },
  });

  /* ── stock going back to the supplier comes off the shelf ─────────
   *
   * Relieved at its CARRYING cost (the weighted average), not at whatever
   * the supplier has agreed to credit. Those two numbers routinely differ
   * — a restocking fee, a price change since purchase — and crediting
   * inventory by the agreed figure leaves the valuation report and the
   * Inventory Asset account disagreeing by the difference. The gap is a
   * real gain or loss on the return, so it goes to cost of goods sold.
   */

  let carryingRelieved = 0;

  for (const line of credit.lines) {
    if (!line.returnsStock || !line.productId) continue;
    const qty = num(line.quantity);

    const before = await tx.product.findUniqueOrThrow({
      where: { id: line.productId },
      select: { averageCost: true, sku: true, quantityOnHand: true },
    });
    const carrying = round2(qty * num(before.averageCost));
    carryingRelieved = round2(carryingRelieved + carrying);

    const updated = await tx.product.update({
      where: { id: line.productId },
      data: { quantityOnHand: { decrement: qty } },
      select: { quantityOnHand: true },
    });
    await tx.inventoryMovement.create({
      data: {
        productId: line.productId,
        type: "RECEIPT_RETURN",
        quantity: -qty,
        // The movement records what actually left the shelf in value
        // terms, which is the carrying cost.
        unitCost: num(before.averageCost),
        balanceAfter: num(updated.quantityOnHand),
        referenceType: "VENDOR_CREDIT",
        referenceId: credit.id,
        referenceNumber: credit.creditNo,
        memo:
          "Returned to supplier on " + credit.creditNo +
          " (credited " + num(line.unitCost).toFixed(2) + "/ea, carried at " +
          num(before.averageCost).toFixed(2) + "/ea)",
        createdById: user.id,
      },
    });
  }

  /* ── DR Accounts Payable, CR wherever the value came from ───────── */

  const lines: JournalLineInput[] = [
    {
      accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE,
      debit: num(credit.total),
      memo: "Supplier credit " + credit.creditNo,
      vendorId: credit.vendorId,
    },
  ];

  const byAccount = new Map<string, number>();
  for (const line of credit.lines) {
    // Stock lines are handled together below, at carrying cost.
    if (line.returnsStock) continue;
    const account = line.account?.number;
    if (!account) {
      throw new VendorCreditError(
        'Line "' + line.description + '" has no account to credit.',
      );
    }
    byAccount.set(account, round2((byAccount.get(account) ?? 0) + num(line.amount)));
  }
  for (const [accountNumber, credited] of byAccount) {
    lines.push({
      accountNumber,
      credit: credited,
      memo: "Supplier credit " + credit.creditNo,
      vendorId: credit.vendorId,
    });
  }

  if (carryingRelieved > 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.INVENTORY,
      credit: carryingRelieved,
      memo: "Stock returned on " + credit.creditNo + " at carrying cost",
      vendorId: credit.vendorId,
    });

    // What the supplier allowed for those parts, against what they were
    // carried at. A shortfall is a loss on the return and belongs in cost
    // of goods sold; an excess is a gain and nets the same account down.
    const allowed = sumMoney(
      credit.lines.filter((l) => l.returnsStock).map((l) => num(l.amount)),
    );
    const variance = round2(carryingRelieved - allowed);
    if (variance !== 0) {
      lines.push(
        variance > 0
          ? {
              accountNumber: SYSTEM_ACCOUNTS.COGS_PARTS,
              debit: variance,
              memo:
                "Loss on return " + credit.creditNo +
                " — carried at " + carryingRelieved.toFixed(2) +
                ", credited " + allowed.toFixed(2),
              vendorId: credit.vendorId,
            }
          : {
              accountNumber: SYSTEM_ACCOUNTS.COGS_PARTS,
              credit: Math.abs(variance),
              memo:
                "Gain on return " + credit.creditNo +
                " — carried at " + carryingRelieved.toFixed(2) +
                ", credited " + allowed.toFixed(2),
              vendorId: credit.vendorId,
            },
      );
    }
  }

  const entry = await postJournalEntry({
    tx,
    source: "VENDOR_CREDIT",
    entryDate: credit.creditDate,
    memo: "Supplier credit " + credit.creditNo + " — " + credit.vendor.companyName,
    referenceType: "VendorCredit",
    referenceId: credit.id,
    vendorCreditId: credit.id,
    createdById: user.id,
    lines,
  });

  // The shop owes the supplier less.
  await tx.vendor.update({
    where: { id: credit.vendorId },
    data: { balance: { decrement: num(credit.total) } },
  });

  // When this is a warranty recovery, close the loop on the claim.
  if (credit.warrantyClaimId) {
    await tx.warrantyClaim.update({
      where: { id: credit.warrantyClaimId },
      data: { vendorCreditId: credit.id },
    });
  }

  await writeAuditLog({
    tx,
    action: "POST",
    entity: "VendorCredit",
    entityId: credit.id,
    user,
    summary:
      "Posted supplier credit " + credit.creditNo + " from " +
      credit.vendor.companyName + " — " + num(credit.total).toFixed(2) +
      " (" + credit.reason + ", " + entry.entryNo + ")",
  });

  return credit.creditNo;
}

/* ══════════════════════════════════════ apply against bills ═══ */

export async function applyVendorCredit(input: {
  vendorCreditId: string;
  applications: { billId: string; amount: number }[];
}): Promise<ActionResult<{ applied: number; billCount: number }>> {
  const g = await guard(PERM.PURCHASING_VENDOR_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const wanted = (input.applications ?? []).filter((a) => a.amount > 0);
  if (wanted.length === 0) {
    return { ok: false, error: "Enter an amount to apply to at least one bill." };
  }

  try {
    const applied = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM vendor_credits WHERE id = ${input.vendorCreditId} FOR UPDATE`;

      const credit = await tx.vendorCredit.findUniqueOrThrow({
        where: { id: input.vendorCreditId },
        include: { vendor: { select: { companyName: true } } },
      });
      if (credit.status === "VOID") throw new VendorCreditError("That credit is void.");
      if (credit.status === "DRAFT") {
        throw new VendorCreditError("Post the credit before applying it.");
      }

      const requested = sumMoney(wanted.map((a) => a.amount));
      if (requested > num(credit.balanceRemaining) + 0.005) {
        throw new VendorCreditError(
          "Only " + num(credit.balanceRemaining).toFixed(2) +
            " of this credit is left to apply.",
        );
      }

      const billIds = wanted.map((a) => a.billId);
      await tx.$queryRaw`SELECT id FROM bills WHERE id = ANY(${billIds}::text[]) FOR UPDATE`;

      const bills = await tx.bill.findMany({
        where: { id: { in: billIds } },
        select: {
          id: true, billNo: true, vendorId: true, total: true,
          amountPaid: true, balanceDue: true, status: true,
        },
      });
      const byId = new Map(bills.map((b) => [b.id, b]));

      for (const app of wanted) {
        const bill = byId.get(app.billId);
        if (!bill) throw new VendorCreditError("One of those bills no longer exists.");
        if (bill.vendorId !== credit.vendorId) {
          throw new VendorCreditError(
            "Bill " + bill.billNo + " belongs to a different supplier.",
          );
        }
        if (bill.status === "VOID") {
          throw new VendorCreditError("Bill " + bill.billNo + " is void.");
        }
        if (bill.status === "DRAFT") {
          throw new VendorCreditError("Bill " + bill.billNo + " is a draft. Post it before applying credit to it.");
        }
        if (app.amount > num(bill.balanceDue) + 0.005) {
          throw new VendorCreditError(
            "Cannot apply " + app.amount.toFixed(2) + " to bill " + bill.billNo +
              " — only " + num(bill.balanceDue).toFixed(2) + " is outstanding.",
          );
        }

        const newPaid = round2(num(bill.amountPaid) + app.amount);
        const newBalance = round2(num(bill.total) - newPaid);
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            amountPaid: newPaid,
            balanceDue: newBalance,
            status: newBalance <= 0.005 ? "PAID" : "PARTIALLY_PAID",
          },
        });

        await tx.vendorCreditApplication.upsert({
          where: {
            vendorCreditId_billId: { vendorCreditId: credit.id, billId: bill.id },
          },
          update: { amount: { increment: app.amount } },
          create: {
            vendorCreditId: credit.id,
            billId: bill.id,
            amount: app.amount,
            appliedById: user.id,
          },
        });
      }

      const newApplied = round2(num(credit.amountApplied) + requested);
      const newRemaining = round2(num(credit.total) - newApplied);
      await tx.vendorCredit.update({
        where: { id: credit.id },
        data: {
          amountApplied: newApplied,
          balanceRemaining: newRemaining,
          status: newRemaining <= 0.005 ? "APPLIED" : "OPEN",
        },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "VendorCredit",
        entityId: credit.id,
        user,
        summary:
          "Applied " + requested.toFixed(2) + " of supplier credit " +
          credit.creditNo + " (" + credit.vendor.companyName + ") across " +
          wanted.length + " bill(s)",
      });

      return requested;
    });

    revalidatePath("/dashboard/vendor-credits");
    revalidatePath("/dashboard/bills");
    return { ok: true, data: { applied, billCount: wanted.length } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════════════════════ void ═══ */

export async function voidVendorCredit(input: {
  vendorCreditId: string;
  reason: string;
}): Promise<ActionResult<{ creditNo: string }>> {
  const g = await guard(PERM.PURCHASING_VENDOR_CREDIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  if (!input.reason || input.reason.trim().length < 4) {
    return { ok: false, error: "Give a reason for voiding this credit." };
  }
  const reason = input.reason.trim();

  try {
    const creditNo = await prisma.$transaction(async (tx) => {
      const claimed = await tx.vendorCredit.updateMany({
        where: { id: input.vendorCreditId, status: { in: ["DRAFT", "OPEN"] } },
        data: {
          status: "VOID",
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: reason,
        },
      });
      if (claimed.count !== 1) {
        throw new VendorCreditError(
          "Only an unapplied credit can be voided. Reverse the applications first.",
        );
      }

      const credit = await tx.vendorCredit.findUniqueOrThrow({
        where: { id: input.vendorCreditId },
        include: { lines: true, vendor: { select: { companyName: true } } },
      });

      if (credit.postedAt) {
        // Stock comes back on the shelf.
        for (const line of credit.lines) {
          if (!line.returnsStock || !line.productId) continue;
          const qty = num(line.quantity);

          // Put it back at the cost it LEFT at, which the original
          // movement recorded. Using the line's agreed credit price here
          // would undo the quantity correctly and the value wrongly.
          const wentOut = await tx.inventoryMovement.findFirst({
            where: {
              referenceId: credit.id,
              referenceType: "VENDOR_CREDIT",
              productId: line.productId,
            },
            select: { unitCost: true },
          });
          const carriedAt = num(wentOut?.unitCost ?? line.unitCost);

          const updated = await tx.product.update({
            where: { id: line.productId },
            data: { quantityOnHand: { increment: qty } },
            select: { quantityOnHand: true },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: line.productId,
              type: "RECEIPT",
              quantity: qty,
              unitCost: carriedAt,
              balanceAfter: num(updated.quantityOnHand),
              referenceType: "VENDOR_CREDIT_VOID",
              referenceId: credit.id,
              referenceNumber: credit.creditNo,
              memo: "Void of " + credit.creditNo,
              createdById: user.id,
            },
          });
        }

        const original = await tx.journalEntry.findFirst({
          where: { vendorCreditId: credit.id, isReversal: false },
          include: { lines: { include: { account: true } } },
        });
        if (original) {
          await postJournalEntry({
            tx,
            source: "VENDOR_CREDIT_VOID",
            memo: "Void of supplier credit " + credit.creditNo + " — " + reason,
            referenceType: "VendorCredit",
            referenceId: credit.id,
            vendorCreditId: credit.id,
            createdById: user.id,
            isReversal: true,
            reversesId: original.id,
            lines: original.lines.map((l) => ({
              accountNumber: l.account.number,
              debit: num(l.credit),
              credit: num(l.debit),
              memo: "Void " + credit.creditNo,
              vendorId: l.vendorId,
            })),
          });
        }

        await tx.vendor.update({
          where: { id: credit.vendorId },
          data: { balance: { increment: num(credit.total) } },
        });

        if (credit.warrantyClaimId) {
          await tx.warrantyClaim.update({
            where: { id: credit.warrantyClaimId },
            data: { vendorCreditId: null },
          });
        }
      }

      await writeAuditLog({
        tx,
        action: "VOID",
        entity: "VendorCredit",
        entityId: credit.id,
        user,
        isSensitive: true,
        summary:
          "Voided supplier credit " + credit.creditNo + " from " +
          credit.vendor.companyName + " — " + num(credit.total).toFixed(2) +
          " — " + reason,
      });

      return credit.creditNo;
    });

    revalidatePath("/dashboard/vendor-credits");
    revalidatePath("/dashboard/bills");
    return { ok: true, data: { creditNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}
