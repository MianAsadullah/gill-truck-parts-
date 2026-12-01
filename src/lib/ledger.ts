import "server-only";

import type { AccountType, JournalSource } from "@prisma/client";
import type { Tx } from "@/lib/db";
import { SYSTEM_ACCOUNTS as _SYS, isDebitNormal } from "@/lib/ledger-accounts";
import type { JournalLineInput } from "@/lib/ledger-accounts";
import { num, round2, sumMoney } from "@/lib/money";
import { isDateClosed, describeClosedPeriod } from "@/lib/period";
import { isControlAccount } from "@/lib/journal-rules";
import { nextDocumentNumber } from "@/lib/sequence";

/**
 * General ledger (ACC).
 *
 * Every posting goes through `postJournalEntry`, which refuses to write an
 * unbalanced entry. That single check is what makes the trial balance a
 * tautology rather than something that needs reconciling.
 *
 * Account numbers the posting engine depends on. These are created by the
 * seed with isSystem = true, which blocks deletion.
 */
// Re-exported so server code can keep importing them from here.
export { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
export type { JournalLineInput } from "@/lib/ledger-accounts";
// Re-exported so server code can keep importing them from here.
export {
  isDebitNormal,
  AGING_BUCKETS,
  agingBucket,
  buildInvoiceJournalLines,
  buildReceiptJournalLines,
} from "@/lib/ledger-accounts";
export type { AgingBucketLabel } from "@/lib/ledger-accounts";

/**
 * Normal balance side. An asset with a debit balance and a liability with a
 * credit balance are both "positive"; this map is how we keep the stored
 * `balance` column meaningful without storing a sign convention per row.
 */




export interface PostEntryInput {
  tx: Tx;
  source: JournalSource;
  entryDate?: Date;
  memo?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  invoiceId?: string | null;
  billId?: string | null;
  creditMemoId?: string | null;
  vendorCreditId?: string | null;
  depositId?: string | null;
  createdById: string;
  lines: JournalLineInput[];
  isReversal?: boolean;
  reversesId?: string | null;
}

export class LedgerError extends Error {
  readonly statusCode = 500;
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

/**
 * Post a balanced double-entry journal entry and move account balances.
 *
 * Must be called inside a transaction (`tx`) so the entry, its lines and the
 * account balance updates commit together with whatever document triggered
 * them. A sale that debits A/R but fails to credit income is worse than a
 * sale that fails outright.
 */
export async function postJournalEntry(input: PostEntryInput): Promise<{
  id: string;
  entryNo: string;
}> {
  const { tx } = input;

  // Drop no-op lines; a 0/0 line is noise, not an error.
  const lines = input.lines
    .map((l) => ({
      ...l,
      debit: round2(num(l.debit)),
      credit: round2(num(l.credit)),
    }))
    .filter((l) => l.debit !== 0 || l.credit !== 0);

  if (lines.length === 0) {
    throw new LedgerError("Cannot post a journal entry with no lines.");
  }

  for (const [i, line] of lines.entries()) {
    if (line.debit < 0 || line.credit < 0) {
      throw new LedgerError(
        "Journal line " + (i + 1) + " has a negative amount; use the opposite side instead.",
      );
    }
    if (line.debit > 0 && line.credit > 0) {
      throw new LedgerError(
        "Journal line " + (i + 1) + " has both a debit and a credit.",
      );
    }
  }

  const totalDebit = sumMoney(lines.map((l) => l.debit));
  const totalCredit = sumMoney(lines.map((l) => l.credit));

  // The invariant. Compared in cents to avoid a float tie-breaker.
  if (Math.round(totalDebit * 100) !== Math.round(totalCredit * 100)) {
    throw new LedgerError(
      "Journal entry does not balance: debits " +
        totalDebit.toFixed(2) +
        " vs credits " +
        totalCredit.toFixed(2) +
        ".",
    );
  }

  /*
   * THE CLOSING DATE.
   *
   * Checked here, at the single routine every posting in the system goes
   * through, for the same reason the balance invariant is: one check
   * covers invoices, bills, cheques, credit memos, deposits, warranty
   * credits, supplier credits and stock adjustments, and no future module
   * can forget to ask. A control enforced in each screen is a control
   * that holds until someone adds a screen.
   */
  const entryDate = input.entryDate ?? new Date();
  const closure = await tx.periodClose.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { closedThrough: true, closedBy: { select: { fullName: true } } },
  });
  if (closure?.closedThrough && isDateClosed(entryDate, closure.closedThrough)) {
    throw new LedgerError(
      describeClosedPeriod(
        entryDate,
        closure.closedThrough,
        closure.closedBy?.fullName ?? null,
      ),
    );
  }

  /*
   * There is deliberately NO bypass flag on this check.
   *
   * One was written and then removed: the seed writes its opening entry
   * directly rather than through here, so nothing needed it, and a
   * documented bypass with no caller is an invitation. The only way into
   * a closed period is to reopen it, which is logged as sensitive.
   */

  // Resolve account numbers in one query.
  const numbers = [...new Set(lines.map((l) => l.accountNumber))];
  const accounts = await tx.account.findMany({
    where: { number: { in: numbers } },
    select: { id: true, number: true, name: true, type: true, subType: true },
  });

  const byNumber = new Map(accounts.map((a) => [a.number, a]));
  const missing = numbers.filter((n) => !byNumber.has(n));
  if (missing.length > 0) {
    throw new LedgerError(
      "Unknown GL account(s): " + missing.join(", ") + ". Check the chart of accounts.",
    );
  }

  /*
   * THE DERIVED CONTROL ACCOUNTS, for hand-written entries only.
   *
   * A/R, A/P, Inventory, the sales-tax accounts, Undeposited Funds and
   * Accrued Payroll do not hold opinions; their balances are the sum of a
   * subledger, and `npm run verify` recomputes each one and compares. A
   * manual line on any of them makes the control account disagree with the
   * subledger that is supposed to prove it — and the trial balance goes on
   * balancing the whole time, so nothing on screen looks wrong.
   *
   * Gated on source MANUAL because the document modules must post to these
   * accounts: that is how the subledger and the control account move
   * together. It is the posting with no document that cannot.
   *
   * Here rather than only in the journal action, for the same reason the
   * balance invariant and the closing date are here. The action keeps its
   * own copy of the refusal to name the offending LINE while the entry is
   * still on screen; this one is what holds when something posts a MANUAL
   * entry from somewhere nobody has written yet.
   */
  if (input.source === "MANUAL") {
    for (const line of lines) {
      const account = byNumber.get(line.accountNumber)!;
      if (isControlAccount(account)) {
        throw new LedgerError(
          account.number +
            " " +
            account.name +
            " cannot be posted to by a journal entry: its balance is proved " +
            "against a subledger, and a hand-written line would make the two " +
            "disagree. Use the document that keeps them in step — an invoice " +
            "or credit memo for A/R, a bill or supplier credit for A/P, a " +
            "receipt or quantity adjustment for Inventory.",
        );
      }
    }
  }

  const entryNo = await nextDocumentNumber(tx, "JOURNAL");

  const entry = await tx.journalEntry.create({
    data: {
      entryNo,
      entryDate,
      source: input.source,
      memo: input.memo ?? null,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      invoiceId: input.invoiceId ?? null,
      billId: input.billId ?? null,
      creditMemoId: input.creditMemoId ?? null,
      vendorCreditId: input.vendorCreditId ?? null,
      depositId: input.depositId ?? null,
      totalDebit,
      totalCredit,
      isReversal: input.isReversal ?? false,
      reversesId: input.reversesId ?? null,
      createdById: input.createdById,
      lines: {
        create: lines.map((l, i) => {
          const account = byNumber.get(l.accountNumber)!;
          return {
            lineNo: i + 1,
            accountId: account.id,
            debit: l.debit,
            credit: l.credit,
            memo: l.memo ?? null,
            customerId: l.customerId ?? null,
            vendorId: l.vendorId ?? null,
          };
        }),
      },
    },
    select: { id: true, entryNo: true },
  });

  // Move the running balances, respecting each account's normal side.
  for (const line of lines) {
    const account = byNumber.get(line.accountNumber)!;
    const signed = isDebitNormal(account.type)
      ? line.debit - line.credit
      : line.credit - line.debit;
    if (signed === 0) continue;
    await tx.account.update({
      where: { id: account.id },
      data: { balance: { increment: signed } },
    });
  }

  return entry;
}

/**
 * Build the GL lines for a posted invoice.
 *
 * Shape of the entry:
 *   DR  Accounts Receivable        invoice total
 *     CR  Parts Income                      taxable + non-taxable parts
 *     CR  Service Income                    labor and service lines
 *     CR  Sales Tax Payable                 tax collected
 *   DR  Cost of Goods Sold         cost of inventory parts sold
 *     CR  Inventory Asset                   same
 *
 * The COGS pair is omitted when the invoice is pure labor, which keeps a
 * service-only ticket from touching inventory accounts at all.
 */


/**
 * Build GL lines for receiving inventory against a PO.
 *   DR Inventory Asset / CR Accounts Payable
 */


/** Standard aging buckets, matching QuickBooks' A/R and A/P summaries. */

