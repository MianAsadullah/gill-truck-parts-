/**
 * The arithmetic of a bank reconciliation.
 *
 * Kept pure — no Prisma, no transaction — because the one number that
 * matters here is the DIFFERENCE, and a figure that can only be produced
 * by posting against a live database is a figure nobody can test.
 *
 * THE SHAPE OF THE PROBLEM
 * ------------------------
 * The ledger and the statement disagree for entirely legitimate reasons:
 * a cheque written on the 29th clears on the 4th, a deposit dropped on
 * Friday lands on Monday. So the question is never "do the two balances
 * match" — they almost never do. It is:
 *
 *     opening balance (last month, proved)
 *   + everything that has cleared since
 *   = what the bank should now say
 *
 * and if that does not equal what the bank DOES say, something is wrong:
 * a line entered twice, a transposed figure, a cheque that left the
 * building without being recorded.
 */

import { num, round2, type Numeric } from "@/lib/money";
import { looksTransposed, wrongSideAmount } from "@/lib/difference-hints";

/**
 * One journal line against the bank's GL account.
 *
 * A bank account is an asset, so a DEBIT is money arriving and a CREDIT
 * is money leaving. Keeping both columns rather than one signed figure
 * means the worksheet can show deposits and payments in the two columns
 * a bookkeeper expects, without re-deriving the sign.
 */
export interface BankLine {
  journalLineId: string;
  debit: Numeric;
  credit: Numeric;
  cleared: boolean;
}

export interface ReconcileTotals
 {
  /** Money in that has been ticked. */
  clearedDeposits: number;
  /** Money out that has been ticked, as a positive figure. */
  clearedPayments: number;
  clearedDepositCount: number;
  clearedPaymentCount: number;
  /** Net movement ticked: deposits less payments. */
  clearedAmount: number;
  /** What the bank should say: opening plus what cleared. */
  clearedBalance: number;
  /** Statement less cleared balance. Must be zero to finish. */
  difference: number;
  isBalanced: boolean;
  /** Still outstanding: entered in the ledger, not yet seen by the bank. */
  unclearedDeposits: number;
  unclearedPayments: number;
}

/**
 * Work out where a reconciliation stands.
 *
 * `statementBalance` is signed, so an overdrawn account reconciles like
 * any other.
 */
export function reconcileTotals(
  openingBalance: Numeric,
  lines: BankLine[],
  statementBalance: Numeric,
): ReconcileTotals {
  let clearedDeposits = 0;
  let clearedPayments = 0;
  let clearedDepositCount = 0;
  let clearedPaymentCount = 0;
  let unclearedDeposits = 0;
  let unclearedPayments = 0;

  for (const l of lines) {
    const inAmt = num(l.debit);
    const outAmt = num(l.credit);
    if (l.cleared) {
      if (inAmt !== 0) {
        clearedDeposits = round2(clearedDeposits + inAmt);
        clearedDepositCount += 1;
      }
      if (outAmt !== 0) {
        clearedPayments = round2(clearedPayments + outAmt);
        clearedPaymentCount += 1;
      }
    } else {
      unclearedDeposits = round2(unclearedDeposits + inAmt);
      unclearedPayments = round2(unclearedPayments + outAmt);
    }
  }

  const clearedAmount = round2(clearedDeposits - clearedPayments);
  const clearedBalance = round2(num(openingBalance) + clearedAmount);
  const difference = round2(num(statementBalance) - clearedBalance);

  return {
    clearedDeposits,
    clearedPayments,
    clearedDepositCount,
    clearedPaymentCount,
    clearedAmount,
    clearedBalance,
    difference,
    // Half a cent, matching every other tolerance in the system. A
    // reconciliation that is "close enough" is not reconciled.
    isBalanced: Math.abs(difference) < 0.005,
    unclearedDeposits,
    unclearedPayments,
  };
}

/**
 * What the ledger says the account holds, cleared or not.
 *
 * Printed beside the cleared balance so the gap between them is visible:
 * that gap IS the outstanding items, and a bookkeeper who can see it
 * reconciles faster than one who cannot.
 */
export function ledgerBalance(openingBalance: Numeric, lines: BankLine[]): number {
  let bal = num(openingBalance);
  for (const l of lines) bal = round2(bal + num(l.debit) - num(l.credit));
  return round2(bal);
}

/**
 * A plain-language hint at what a non-zero difference usually means.
 *
 * Not a diagnosis — it cannot be — but a bookkeeper staring at 90.00 is
 * well served by being asked whether a 45.00 line was ticked on the
 * wrong side, which is the single most common cause.
 */
export function differenceHint(difference: number): string | null {
  const d = round2(Math.abs(difference));
  if (d < 0.005) return null;

  const parts = ["Out by " + d.toFixed(2) + "."];

  // A difference of exactly twice a line's amount is what ticking that
  // line in the wrong column produces — by far the commonest cause.
  const half = wrongSideAmount(d);
  if (half !== null) {
    parts.push(
      "A line of " + half.toFixed(2) + " ticked on the wrong side would do exactly this.",
    );
  }

  if (looksTransposed(d)) {
    parts.push(
      "It also divides by 9, which is the signature of two transposed digits — 54 entered for 45.",
    );
  }

  return parts.join(" ");
}
