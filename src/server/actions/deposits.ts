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
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";

/**
 * Bank deposits (DEP).
 *
 * WHY THIS EXISTS AT ALL
 * ----------------------
 * Eleven customers pay by cheque on Tuesday; the bank statement shows one
 * line of 4,310.00 on Wednesday. If each payment posted straight to the
 * bank account, the ledger would carry eleven entries that can never be
 * matched against that one line, and the account would be unreconcilable
 * in exactly the way that takes a bookkeeper a day to unpick.
 *
 * So a payment lands in **1100 Undeposited Funds** — money taken but not
 * yet banked — and a deposit moves the batch across in a single posting:
 *
 *   DR  <bank>              the one line the statement will show
 *   CR  Undeposited Funds   clearing the payments that made it up
 *
 * A payment taken straight to a bank account (a card settlement, say)
 * skips this entirely and is never offered here.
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

class DepositError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DepositError";
  }
}

function describeError(err: unknown): string {
  if (err instanceof DepositError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "The deposit could not be saved.";
}

/* ════════════════════════════════════════════ record a deposit ═══ */

export async function recordDeposit(input: {
  accountId: string;
  depositDate: string;
  memo: string | null;
  paymentIds: string[];
}): Promise<ActionResult<{ depositNo: string; total: number; count: number }>> {
  const g = await guard(PERM.BANKING_RECORD_DEPOSIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const depositDate = parseFormDate(input.depositDate);
  if (!depositDate) return { ok: false, error: "Enter a valid deposit date." };
  if (!input.paymentIds?.length) {
    return { ok: false, error: "Choose at least one payment to bank." };
  }

  const bank = await prisma.account.findUnique({
    where: { id: input.accountId },
    select: { id: true, number: true, name: true, subType: true, isActive: true },
  });
  if (!bank) return { ok: false, error: "That bank account no longer exists." };
  if (bank.subType !== "BANK") {
    return { ok: false, error: "A deposit has to land in a bank account." };
  }
  if (!bank.isActive) return { ok: false, error: "That bank account is closed." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      // Lock the payments before reading them: two people batching the
      // same cheque would otherwise both bank it.
      await tx.$queryRaw`SELECT id FROM customer_payments WHERE id = ANY(${input.paymentIds}::text[]) FOR UPDATE`;

      const payments = await tx.customerPayment.findMany({
        where: { id: { in: input.paymentIds } },
        include: { customer: { select: { companyName: true } } },
      });

      if (payments.length !== input.paymentIds.length) {
        throw new DepositError("One of those payments no longer exists.");
      }

      const undeposited = await tx.account.findUniqueOrThrow({
        where: { number: SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS },
        select: { id: true },
      });

      for (const pmt of payments) {
        if (pmt.depositId) {
          throw new DepositError(
            "Payment " + pmt.paymentNo + " has already been banked.",
          );
        }
        // Only money sitting in Undeposited Funds can be deposited; a
        // payment taken straight to the bank is already there.
        if (pmt.depositAccountId !== undeposited.id) {
          throw new DepositError(
            "Payment " +
              pmt.paymentNo +
              " went straight to a bank account and is not awaiting deposit.",
          );
        }
      }

      const total = sumMoney(payments.map((p) => p.amount));
      if (total <= 0) throw new DepositError("A deposit must be for more than zero.");

      const depositNo = await nextDocumentNumber(tx, "DEPOSIT");

      const deposit = await tx.deposit.create({
        data: {
          depositNo,
          accountId: bank.id,
          depositDate,
          memo: input.memo,
          total,
          status: "POSTED",
          postedAt: new Date(),
          createdById: user.id,
        },
        select: { id: true, depositNo: true },
      });

      await tx.customerPayment.updateMany({
        where: { id: { in: input.paymentIds } },
        data: { depositId: deposit.id },
      });

      const entry = await postJournalEntry({
        tx,
        source: "DEPOSIT",
        entryDate: depositDate,
        memo:
          "Deposit " + deposit.depositNo + " — " + payments.length +
          " payment" + (payments.length === 1 ? "" : "s"),
        referenceType: "Deposit",
        referenceId: deposit.id,
        depositId: deposit.id,
        createdById: user.id,
        lines: [
          {
            accountNumber: bank.number,
            debit: total,
            memo: "Deposit " + deposit.depositNo,
          },
          {
            accountNumber: SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS,
            credit: total,
            memo: "Deposit " + deposit.depositNo,
          },
        ],
      });

      await writeAuditLog({
        tx,
        action: "POST",
        entity: "Deposit",
        entityId: deposit.id,
        user,
        summary:
          "Banked " + total.toFixed(2) + " on " + deposit.depositNo + " into " +
          bank.number + " " + bank.name + " (" + payments.length +
          " payment" + (payments.length === 1 ? "" : "s") + ", " + entry.entryNo + ")",
      });

      return { depositNo: deposit.depositNo, total, count: payments.length };
    });

    revalidatePath("/dashboard/deposits");
    revalidatePath("/dashboard/accounting/accounts");
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════════════════════ void ═══ */

/**
 * Void a deposit: the money goes back to Undeposited Funds and the
 * payments are released to be banked again. Used when a deposit slip was
 * keyed wrong or the bank rejected it.
 */
export async function voidDeposit(input: {
  depositId: string;
  reason: string;
}): Promise<ActionResult<{ depositNo: string }>> {
  const g = await guard(PERM.BANKING_RECORD_DEPOSIT);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  if (!input.reason || input.reason.trim().length < 4) {
    return { ok: false, error: "Give a reason for voiding this deposit." };
  }
  const reason = input.reason.trim();

  try {
    const depositNo = await prisma.$transaction(async (tx) => {
      /*
       * A deposit the bank has already credited cannot be voided — the
       * same reasoning as a cleared cheque. The money is in the account;
       * taking it back out of the ledger would make the account
       * permanently unreconcilable. Correct a banked deposit with a
       * further transaction, not by unpicking this one.
       */
      const clearedDeposit = await tx.reconciliationItem.findFirst({
        where: {
          journalLine: {
            entry: { depositId: input.depositId },
          },
        },
        select: {
          reconciliation: {
            select: { statementDate: true, bankAccount: { select: { name: true } } },
          },
        },
      });
      if (clearedDeposit) {
        throw new DepositError(
          "That deposit has already cleared " +
            clearedDeposit.reconciliation.bankAccount.name +
            " (statement to " +
            clearedDeposit.reconciliation.statementDate.toISOString().slice(0, 10) +
            "). A deposit the bank has credited cannot be voided.",
        );
      }

      const claimed = await tx.deposit.updateMany({
        where: { id: input.depositId, status: "POSTED" },
        data: {
          status: "VOID",
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: reason,
        },
      });
      if (claimed.count !== 1) {
        throw new DepositError("That deposit is already void.");
      }

      const deposit = await tx.deposit.findUniqueOrThrow({
        where: { id: input.depositId },
        include: { account: true },
      });

      // Release the payments back to Undeposited Funds.
      await tx.customerPayment.updateMany({
        where: { depositId: deposit.id },
        data: { depositId: null },
      });

      const original = await tx.journalEntry.findFirst({
        where: { depositId: deposit.id, isReversal: false },
        include: { lines: { include: { account: true } } },
      });
      if (original) {
        await postJournalEntry({
          tx,
          source: "DEPOSIT_VOID",
          memo: "Void of deposit " + deposit.depositNo + " — " + reason,
          referenceType: "Deposit",
          referenceId: deposit.id,
          depositId: deposit.id,
          createdById: user.id,
          isReversal: true,
          reversesId: original.id,
          lines: original.lines.map((l) => ({
            accountNumber: l.account.number,
            debit: num(l.credit),
            credit: num(l.debit),
            memo: "Void " + deposit.depositNo,
          })),
        });
      }

      await writeAuditLog({
        tx,
        action: "VOID",
        entity: "Deposit",
        entityId: deposit.id,
        user,
        isSensitive: true,
        summary:
          "Voided deposit " + deposit.depositNo + " of " +
          num(deposit.total).toFixed(2) + " — " + reason +
          " — the payments are awaiting deposit again",
      });

      return deposit.depositNo;
    });

    revalidatePath("/dashboard/deposits");
    return { ok: true, data: { depositNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}
