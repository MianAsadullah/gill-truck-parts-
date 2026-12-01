/**
 * The arithmetic of a bank reconciliation.
 *
 * The property that matters is narrow and absolute: the difference is
 * zero exactly when the opening balance plus everything ticked equals
 * what the bank says. Everything else on the worksheet is presentation.
 * If this is wrong, a reconciliation can be filed that proves nothing —
 * which is worse than not reconciling at all, because it carries the
 * authority of having been done.
 */
import {
  reconcileTotals,
  ledgerBalance,
  differenceHint,
  type BankLine,
} from "../../src/lib/reconcile-math";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

const line = (
  id: string,
  debit: number,
  credit: number,
  cleared: boolean,
): BankLine => ({ journalLineId: id, debit, credit, cleared });

/* ── the ordinary month ───────────────────────────────────────────── */
{
  // Opened at 10,000. Two deposits in, three cheques out; one cheque of
  // 300.00 written on the 29th has not reached the bank.
  const lines = [
    line("d1", 4310, 0, true),
    line("d2", 1200, 0, true),
    line("c1", 0, 2500, true),
    line("c2", 0, 1750, true),
    line("c3", 0, 300, false), // still outstanding
  ];
  const t = reconcileTotals(10000, lines, 11260);

  eq(t.clearedDeposits, 5510, "cleared deposits add up");
  eq(t.clearedPayments, 4250, "cleared payments add up, as a positive figure");
  eq(t.clearedDepositCount, 2, "two deposits ticked");
  eq(t.clearedPaymentCount, 2, "two payments ticked");
  eq(t.clearedAmount, 1260, "net movement ticked");
  eq(t.clearedBalance, 11260, "opening plus cleared is what the bank should say");
  eq(t.difference, 0, "and it does — no difference");
  ok(t.isBalanced, "so the reconciliation balances");
  eq(t.unclearedPayments, 300, "the outstanding cheque is reported, not hidden");
  eq(
    ledgerBalance(10000, lines),
    10960,
    "the ledger says 300.00 less than the bank, which is the outstanding cheque",
  );
}

/* ── the whole point: an unbalanced one must NOT balance ──────────── */
{
  const lines = [line("d1", 1000, 0, true), line("c1", 0, 400, true)];
  const t = reconcileTotals(0, lines, 650);
  eq(t.clearedBalance, 600, "ticked lines come to 600.00");
  eq(t.difference, 50, "the statement says 650.00, so it is out by 50.00");
  ok(!t.isBalanced, "and the reconciliation does NOT balance");
}

/* ── tolerance is half a cent, not "close enough" ─────────────────── */
{
  const t = reconcileTotals(0, [line("d1", 100, 0, true)], 100.01);
  ok(!t.isBalanced, "a single cent out is still out");
  eq(t.difference, 0.01, "and the cent is reported exactly");

  const exact = reconcileTotals(0, [line("d1", 100, 0, true)], 100);
  ok(exact.isBalanced, "while an exact match balances");
}

/* ── unticked lines must not count toward the statement ───────────── */
{
  const lines = [line("d1", 5000, 0, false), line("c1", 0, 900, false)];
  const t = reconcileTotals(2000, lines, 2000);
  eq(t.clearedAmount, 0, "nothing ticked means nothing cleared");
  eq(t.clearedBalance, 2000, "so the cleared balance is just the opening balance");
  ok(t.isBalanced, "which matches a statement that shows no movement");
  eq(t.unclearedDeposits, 5000, "both lines are reported as outstanding");
  eq(t.unclearedPayments, 900, "on their own sides");
}

/* ── an overdrawn account reconciles like any other ───────────────── */
{
  // Opened at 500 overdrawn, a 2,000 cheque cleared, a 1,000 deposit did.
  const t = reconcileTotals(-500, [line("c1", 0, 2000, true), line("d1", 1000, 0, true)], -1500);
  eq(t.clearedBalance, -1500, "the cleared balance goes negative");
  ok(t.isBalanced, "and reconciles against a negative statement balance");
}

/* ── a void cheque and its reversal net to zero ───────────────────── */
{
  // This is the real treatment of a void pair: ticking both takes them off
  // the outstanding list without moving the difference by a penny.
  const base = reconcileTotals(1000, [line("d1", 500, 0, true)], 1500);
  ok(base.isBalanced, "balanced before the pair is ticked");

  const withPair = reconcileTotals(
    1000,
    [line("d1", 500, 0, true), line("v", 0, 250, true), line("vr", 250, 0, true)],
    1500,
  );
  ok(withPair.isBalanced, "still balanced after ticking a void cheque AND its reversal");
  eq(withPair.clearedAmount, 500, "because the pair contributes exactly nothing");
  eq(withPair.clearedDepositCount, 2, "though both lines are counted as ticked");
  eq(withPair.clearedPaymentCount, 1, "one on each side");
}

/* ── ticking only ONE of the pair must break it ───────────────────── */
{
  const half = reconcileTotals(
    1000,
    [line("d1", 500, 0, true), line("v", 0, 250, true), line("vr", 250, 0, false)],
    1500,
  );
  ok(!half.isBalanced, "ticking one side of a void pair leaves it out of balance");
  eq(half.difference, 250, "by exactly the cheque's amount");
}

/* ── a line carrying both columns (should not happen, must not break) ─ */
{
  // No posting routine writes both, but a reconciliation must not silently
  // mis-state a row if one ever existed.
  const t = reconcileTotals(0, [line("odd", 300, 100, true)], 200);
  eq(t.clearedDeposits, 300, "the debit side is counted");
  eq(t.clearedPayments, 100, "and so is the credit side");
  ok(t.isBalanced, "netting to the 200.00 the statement shows");
}

/* ── empty worksheet ──────────────────────────────────────────────── */
{
  const t = reconcileTotals(742.18, [], 742.18);
  ok(t.isBalanced, "an account with no movement reconciles at its opening balance");
  eq(t.clearedAmount, 0, "with nothing cleared");
  eq(ledgerBalance(742.18, []), 742.18, "and the ledger agrees");
}

/* ── rounding: many small lines must not drift ────────────────────── */
{
  // Thirty-three lines of 0.01 is 0.33, not 0.33000000000000007.
  const lines = Array.from({ length: 33 }, (_, i) => line("p" + i, 0.01, 0, true));
  const t = reconcileTotals(0, lines, 0.33);
  eq(t.clearedDeposits, 0.33, "thirty-three cents sum exactly");
  ok(t.isBalanced, "and reconcile against 0.33");
}

{
  const lines = [line("a", 0.1, 0, true), line("b", 0.2, 0, true)];
  const t = reconcileTotals(0, lines, 0.3);
  eq(t.clearedDeposits, 0.3, "0.1 + 0.2 is 0.3 here, not 0.30000000000000004");
  ok(t.isBalanced, "so the classic float trap does not fail a reconciliation");
}

/* ── the difference hint ──────────────────────────────────────────── */
{
  eq(differenceHint(0), null, "a balanced reconciliation gets no hint");
  eq(differenceHint(0.004), null, "nor does one inside tolerance");

  const h = differenceHint(90);
  ok(h !== null && h.includes("45.00"), "a 90.00 difference suggests a 45.00 line on the wrong side");
  ok(h !== null && h.includes("divides by 9"), "and notes that 90 divides by 9 — transposed digits");

  const h2 = differenceHint(-90);
  eq(h2, h, "the hint reads the same whichever way round the difference is");

  const h3 = differenceHint(50);
  ok(h3 !== null && h3.includes("25.00"), "a 50.00 difference suggests a 25.00 line");
  ok(h3 !== null && !h3.includes("divides by 9"), "but 50 does not divide by 9, so that hint is withheld");

  const h4 = differenceHint(0.01);
  ok(h4 !== null && h4.includes("0.01"), "a one-cent difference is still reported");

  /* An ODD-cent difference has no wrong-side explanation at all.
   *
   * A line ticked on the wrong side moves the reconciliation by TWICE its
   * own amount, so the difference it causes is always an even number of
   * cents. For an odd difference the suggestion is not just unhelpful, it
   * is false, and it sends whoever is reconciling hunting for a line that
   * cannot exist. The assertion above passes either way — "Out by 0.01."
   * contains "0.01" — which is why this went unnoticed until the same
   * helper was needed by the general journal. */
  ok(
    h4 !== null && !h4.includes("wrong side"),
    "a one-cent difference suggests NO wrong-side line — it would need half a cent",
  );
  const h5 = differenceHint(0.07);
  ok(h5 !== null && !h5.includes("wrong side"), "nor does seven cents");
  const h6 = differenceHint(123.45);
  ok(h6 !== null && !h6.includes("wrong side"),
    "nor does an odd-cent difference of any size");

  const h7 = differenceHint(0.02);
  ok(h7 !== null && h7.includes("0.01"), "two cents DOES suggest a one-cent line");
  const h8 = differenceHint(246.9);
  ok(h8 !== null && h8.includes("123.45"), "and doubling an amount names it exactly");
}

console.log("\n==== " + pass + " passed, " + fail + " failed ====");
process.exit(fail ? 1 : 0);
