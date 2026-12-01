"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2 } from "@/lib/money";
import { amountInWords } from "@/lib/amount-in-words";
import {
  refundableAmount,
  refundRefusals,
  refundLineDescription,
} from "@/lib/refund-rules";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  refundCreditSchema,
  type RefundCreditValues,
} from "@/lib/validation/refunds";

/**
 * Paying a customer back.
 *
 * `sales.refund_credit` has been granted to the accountant and the admin
 * since the first commit, `CreditMemo.refundedAt` and a `REFUNDED` status
 * have been in the schema the whole time, and nothing ever set either. A
 * credit could be applied to an invoice and nothing else — so a customer
 * with a credit balance and no further purchases coming had no way to get
 * their money back. The statements module made that visible by printing
 * the balance and promising a refund on request.
 *
 * WHAT THIS ACTION DOES AND DOES NOT DO
 * -------------------------------------
 * It raises a DRAFT cheque. It does not post anything, and it does not
 * mark the credit refunded. Printing the cheque is what posts it in this
 * system, so printing is also the moment the credit stops sitting on the
 * customer's account — see `printCheque`. Marking the memo REFUNDED here
 * would claim the customer had been paid while the cheque was still in a
 * drawer, and voiding the cheque puts the credit straight back.
 *
 * The refund is a cheque rather than a two-line journal entry on purpose.
 * A cheque takes a number from the chequebook, prints on cheque stock,
 * posts when printed, can be voided, and lands on the bank reconciliation
 * with a document behind it. A bare posting to the bank would be an
 * unlabelled amount on the worksheet.
 */

class RefundError extends Error {}

async function guard(): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(PERM.SALES_REFUND_CREDIT) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to refund a customer credit." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof RefundError) return { ok: false, error: err.message };
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

export async function refundCreditMemo(
  input: RefundCreditValues,
): Promise<
  ActionResult<{ chequeId: string; chequeNumber: number; amount: number }>
> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = refundCreditSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const paymentDate = parseFormDate(form.paymentDate);
  if (!paymentDate) return { ok: false, error: "Enter a valid cheque date." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      const memo = await tx.creditMemo.findUnique({
        where: { id: form.creditMemoId },
        select: {
          id: true,
          creditMemoNo: true,
          customerId: true,
          status: true,
          total: true,
          amountApplied: true,
          postedAt: true,
          voidedAt: true,
          refundedAt: true,
          customer: { select: { companyName: true, customerNo: true } },
        },
      });
      if (!memo) throw new RefundError("That credit memo no longer exists.");

      /*
       * Is a refund cheque already waiting? Checked inside the transaction
       * so two accountants clicking at once cannot each raise one — the
       * second reads the first's draft.
       */
      const pending = await tx.chequeLine.findFirst({
        where: {
          creditMemoId: memo.id,
          cheque: { status: "DRAFT" },
        },
        select: { cheque: { select: { chequeNumber: true } } },
      });

      const refusals = refundRefusals(
        {
          status: memo.status,
          total: num(memo.total),
          amountApplied: num(memo.amountApplied),
          postedAt: memo.postedAt,
          voidedAt: memo.voidedAt,
          refundedAt: memo.refundedAt,
        },
        {
          pendingChequeNumber: pending
            ? String(pending.cheque.chequeNumber)
            : null,
        },
      );
      if (refusals.length > 0) throw new RefundError(refusals.join(" "));

      const amount = refundableAmount({
        total: num(memo.total),
        amountApplied: num(memo.amountApplied),
      });

      const bank = await tx.bankAccount.findUnique({
        where: { id: form.bankAccountId },
        select: {
          id: true,
          name: true,
          currency: true,
          isActive: true,
          nextChequeNumber: true,
        },
      });
      if (!bank) throw new RefundError("That chequebook no longer exists.");
      if (!bank.isActive) {
        throw new RefundError(
          "Chequebook " + bank.name + " is no longer active.",
        );
      }

      /*
       * The same row lock the ordinary cheque path uses. Without it two
       * writers read the same "next" number and the unique index on
       * (bankAccountId, chequeNumber) rejects the second — after the user
       * has been told it worked.
       */
      const locked = await tx.$queryRaw<{ nextChequeNumber: number }[]>`
        SELECT "nextChequeNumber" FROM bank_accounts
        WHERE id = ${bank.id} FOR UPDATE
      `;
      const chequeNumber = locked[0]?.nextChequeNumber ?? 1;
      await tx.bankAccount.update({
        where: { id: bank.id },
        data: { nextChequeNumber: Math.max(chequeNumber + 1, bank.nextChequeNumber) },
      });

      const cheque = await tx.cheque.create({
        data: {
          chequeNumber,
          bankAccountId: bank.id,
          payeeType: "CUSTOMER",
          customerId: memo.customerId,
          payeeName: memo.customer.companyName,
          paymentDate,
          amount: round2(amount),
          amountInWords: amountInWords(round2(amount), {
            currency: bank.currency,
          }),
          memo:
            form.memo?.trim() ||
            "Refund of credit memo " + memo.creditMemoNo,
          status: "DRAFT",
          createdById: user.id,
          lines: {
            create: [
              {
                lineNo: 1,
                source: "CREDIT_REFUND",
                lineDate: paymentDate,
                description: refundLineDescription(memo.creditMemoNo),
                creditMemoId: memo.id,
                amount: round2(amount),
                tax: 0,
                total: round2(amount),
              },
            ],
          },
        },
        select: { id: true, chequeNumber: true },
      });

      /*
       * Logged as SENSITIVE. Money leaving the business to a customer, on
       * the authority of one person, against a credit that may be months
       * old — exactly what a reviewer wants to find without hunting.
       */
      await writeAuditLog({
        tx,
        user,
        action: "CREATE",
        entity: "Cheque",
        entityId: cheque.id,
        summary:
          "Raised refund cheque #" +
          cheque.chequeNumber +
          " for " +
          round2(amount).toFixed(2) +
          " to " +
          memo.customer.customerNo +
          " " +
          memo.customer.companyName +
          " against credit memo " +
          memo.creditMemoNo +
          " (draft — printing it posts the refund)",
        isSensitive: true,
      });

      return {
        chequeId: cheque.id,
        chequeNumber: cheque.chequeNumber,
        amount: round2(amount),
      };
    });

    revalidatePath("/dashboard/credit-memos");
    revalidatePath("/dashboard/cheques");
    revalidatePath("/dashboard/statements");
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}
