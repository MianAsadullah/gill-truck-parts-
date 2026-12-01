/**
 * Cheque arithmetic and GL line construction.
 *
 * Deliberately free of Prisma and of `server-only` so it can be exercised
 * directly by a test and reused by the preview component, which runs in the
 * browser. Anything that needs a transaction lives in the server action.
 */

import { num, round2, sumMoney, type Numeric } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import type { JournalLineInput } from "@/lib/ledger-accounts";

/** GL accounts this module depends on existing, beyond the shared set. */
export const CHEQUE_ACCOUNTS = {
  /**
   * Accrued net pay owed to employees ("2300 Accrued Payroll"). A payroll
   * run credits it; the cheque that pays the employee debits it back down.
   * Aliased from the shared map rather than redeclared, so there is one
   * place where an account number is decided.
   */
  PAYROLL_LIABILITIES: SYSTEM_ACCOUNTS.ACCRUED_PAYROLL,
  /** Where a payroll accrual books the expense. */
  WAGES_EXPENSE: SYSTEM_ACCOUNTS.WAGES_EXPENSE,
} as const;

export type ChequeLineSourceKind =
  | "BILL"
  | "PAYROLL"
  | "CREDIT_REFUND"
  | "EXPENSE"
  | "MANUAL";

export interface ChequeLineCalcInput {
  source: ChequeLineSourceKind;
  amount: number | string | null | undefined;
  tax?: number | string | null | undefined;
  /** Expense/manual lines post here; ignored for BILL and PAYROLL. */
  accountNumber?: string | null;
  description?: string;
}

export interface ChequeTotals {
  subtotal: number;
  taxTotal: number;
  total: number;
}

/**
 * A stub line's own total. Kept separate from the sum so the grid and the
 * posting agree line by line rather than only in aggregate — if they ever
 * drift, the per-line figure is the one a vendor will query.
 */
export function chequeLineTotal(line: ChequeLineCalcInput): number {
  return round2(num(line.amount) + num(line.tax));
}

export function computeChequeTotals(lines: ChequeLineCalcInput[]): ChequeTotals {
  const subtotal = sumMoney(lines.map((l) => num(l.amount)));
  const taxTotal = sumMoney(lines.map((l) => num(l.tax)));
  return { subtotal, taxTotal, total: round2(subtotal + taxTotal) };
}

export class ChequeBalanceError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ChequeBalanceError";
  }
}

export interface BuildChequeLinesArgs {
  /** GL account number of the bank the cheque is drawn on. */
  bankAccountNumber: string;
  lines: ChequeLineCalcInput[];
  /** Printed on each journal line so the GL reads without a join. */
  memo?: string | null;
  vendorId?: string | null;
  /**
   * Set for a customer refund. Stamped onto the A/R debit — and ONLY onto
   * that line — so the refund appears on the customer's statement. An A/R
   * line with no customer against it is money the control account holds
   * that no statement will ever show, and the integrity checks refuse it.
   */
  customerId?: string | null;
}

/**
 * Turn stub lines into a balanced double-entry posting.
 *
 *   CR  bank                      total of the cheque
 *   DR  Accounts Payable          per BILL line     (settles an existing payable)
 *   DR  Payroll Liabilities       per PAYROLL line  (settles accrued net pay)
 *   DR  the named expense account per EXPENSE/MANUAL line
 *
 * On tax: a BILL line's tax is already inside the payable the bill created,
 * so the whole line total hits A/P. For a direct expense line there is no
 * prior document, and US sales tax paid on a purchase is not recoverable, so
 * tax is booked to the same expense account as the amount it sits on. A
 * jurisdiction with recoverable input tax (Canadian ITCs, EU VAT) would split
 * that tax to a receivable instead — one branch, right here, and nothing else
 * in the module changes.
 */
export function buildChequeJournalLines(
  args: BuildChequeLinesArgs,
): JournalLineInput[] {
  const { bankAccountNumber, lines, memo, vendorId, customerId } = args;

  if (lines.length === 0) {
    throw new ChequeBalanceError("A cheque needs at least one stub line.");
  }

  const totals = computeChequeTotals(lines);
  if (totals.total <= 0) {
    throw new ChequeBalanceError("A cheque must be for more than zero.");
  }

  // Debits, aggregated by account so the entry reads as a summary rather
  // than repeating "Accounts Payable" once per bill.
  const debits = new Map<string, number>();
  const addDebit = (accountNumber: string, value: number) => {
    if (value === 0) return;
    debits.set(accountNumber, round2((debits.get(accountNumber) ?? 0) + value));
  };

  /*
   * Which accounts were debited on a customer's behalf.
   *
   * Debits are aggregated by account so the entry reads as a summary, which
   * means the party has to be remembered separately — otherwise the A/R
   * line comes out with the cheque's vendorId (null for a refund) and the
   * customer attribution is silently lost.
   */
  const customerAccounts = new Set<string>();

  for (const line of lines) {
    const lineTotal = chequeLineTotal(line);

    switch (line.source) {
      case "BILL":
        addDebit(SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE, lineTotal);
        break;
      case "PAYROLL":
        addDebit(CHEQUE_ACCOUNTS.PAYROLL_LIABILITIES, lineTotal);
        break;
      case "CREDIT_REFUND":
        if (!customerId) {
          throw new ChequeBalanceError(
            "A credit refund has to say which customer it is for: the " +
              "posting debits Accounts Receivable, and an A/R line with no " +
              "customer against it would never reach a statement.",
          );
        }
        addDebit(SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE, lineTotal);
        customerAccounts.add(SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE);
        break;
      case "EXPENSE":
      case "MANUAL": {
        const account = line.accountNumber?.trim();
        if (!account) {
          throw new ChequeBalanceError(
            'Choose an expense account for the line "' +
              (line.description ?? "untitled") +
              '".',
          );
        }
        addDebit(account, lineTotal);
        break;
      }
    }
  }

  const out: JournalLineInput[] = [];
  for (const [accountNumber, debit] of debits) {
    const forCustomer = customerAccounts.has(accountNumber);
    out.push({
      accountNumber,
      debit,
      memo: memo ?? null,
      // One party per line, never both: a refund's A/R line belongs to the
      // customer, everything else to the vendor (if any).
      vendorId: forCustomer ? null : (vendorId ?? null),
      customerId: forCustomer ? customerId ?? null : null,
    });
  }

  out.push({
    accountNumber: bankAccountNumber,
    credit: totals.total,
    memo: memo ?? null,
    vendorId: vendorId ?? null,
  });

  // The ledger refuses an unbalanced entry, but failing here names the cheque
  // rather than surfacing as a generic posting error three frames down.
  const dr = sumMoney(out.map((l) => l.debit ?? 0));
  const cr = sumMoney(out.map((l) => l.credit ?? 0));
  if (round2(dr - cr) !== 0) {
    throw new ChequeBalanceError(
      "Cheque posting does not balance: debits " +
        dr.toFixed(2) +
        " against credits " +
        cr.toFixed(2) +
        ".",
    );
  }

  return out;
}

/**
 * Lines that reverse a posted cheque, for voiding. Swapping debit and credit
 * rather than negating keeps every amount positive, which is what a readable
 * ledger and most auditors want.
 */
export function reverseJournalLines(
  lines: JournalLineInput[],
): JournalLineInput[] {
  return lines.map((l) => ({
    ...l,
    debit: l.credit ?? 0,
    credit: l.debit ?? 0,
  }));
}

/**
 * Two cheques that look like the same payment made twice.
 *
 * Catching this is a judgement call, not an invariant: paying one vendor the
 * same retainer twice in a month is legitimate. So this reports a suspicion
 * for the user to confirm and never blocks on its own.
 */
export interface DuplicateCandidate {
  id: string;
  chequeNumber: number;
  payeeName: string;
  /** Accepts a Prisma Decimal as well as a plain number. */
  amount: Numeric;
  paymentDate: Date;
  status: string;
}

export function describeDuplicateRisk(
  candidates: DuplicateCandidate[],
): string | null {
  const live = candidates.filter((c) => c.status !== "VOID");
  if (live.length === 0) return null;

  const first = live[0];
  return (
    "Cheque #" +
    first.chequeNumber +
    " already paid " +
    first.payeeName +
    " " +
    num(first.amount).toFixed(2) +
    " on " +
    first.paymentDate.toLocaleDateString("en-US") +
    (live.length > 1 ? " (and " + (live.length - 1) + " more like it)" : "") +
    ". Confirm this is a separate payment before printing."
  );
}
