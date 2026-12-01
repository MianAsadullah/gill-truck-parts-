/**
 * Money arithmetic.
 *
 * Every figure in this system goes through these functions, so a defect
 * here is a defect in every invoice, cheque and report at once. The cases
 * below are the ones binary floating point actually gets wrong — not
 * invented edge cases, but the values that appear on a parts counter:
 * a 1.005 round, 0.1 + 0.2, a quantity of 2.5, a rate of 19.99.
 */

import {
  num,
  round,
  round2,
  round4,
  extend,
  sumMoney,
  applyRate,
  formatMoney,
  formatAccounting,
  formatQty,
  formatPercent,
  parseMoneyInput,
  marginPct,
} from "../../src/lib/money";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* ══════════════════ num: anything the database hands back ═════════ */

eq(num(5), 5, "a number");
eq(num("5.25"), 5.25, "a numeric string");
eq(num(null), 0, "null is zero, not NaN");
eq(num(undefined), 0, "undefined is zero");
eq(num(""), 0, "an empty string is zero");
eq(num("not a number"), 0, "garbage is zero, never NaN");
// Prisma hands back Decimal objects, which stringify.
eq(num({ toString: () => "12.3456" }), 12.3456, "a Decimal-like object");

/* ══════════════════ round: half-up, through the float traps ═══════ */

// The classic: 1.005 is stored as 1.00499999999999989 and naive rounding
// gives 1.00. On an invoice that is a cent short, every time.
eq(round2(1.005), 1.01, "1.005 rounds UP, not down");
eq(round2(2.675), 2.68, "2.675 rounds up");
eq(round2(1.015), 1.02, "1.015 rounds up");
eq(round2(8.345), 8.35, "8.345 rounds up");

eq(round2(1.004), 1.0, "1.004 rounds down");
eq(round2(0.1 + 0.2), 0.3, "0.1 + 0.2 is 0.30");
eq(round2(1.0049999), 1.0, "just under the half rounds down");

// Negatives round away from zero by the same rule, so a credit of
// -1.005 and a charge of 1.005 are the same size.
eq(round2(-1.005), -1.01, "-1.005 rounds away from zero");
eq(round2(-2.675), -2.68, "-2.675 likewise");
ok(Math.abs(round2(-1.005)) === Math.abs(round2(1.005)), "a credit and a charge round the same size");

eq(round4(0.157303370786), 0.1573, "round4 for percentages");
eq(round(123.456789, 3), 123.457, "an arbitrary precision");
eq(round2(NaN), 0, "NaN is zero, not NaN");
eq(round2(Infinity), 0, "Infinity is zero");

/* ══════════════════ extend: quantity x rate ═══════════════════════ */

eq(extend(3, 150), 450, "3 x 150");
eq(extend(2.5, 19.99), 49.98, "a fractional quantity (2.5 x 19.99 = 49.975 -> 49.98)");
eq(extend(0, 100), 0, "zero quantity");
eq(extend(1, 0.1 + 0.2), 0.3, "a float-noisy rate");
eq(extend(7, 14.2857), 100, "7 x 14.2857 = 99.9999 -> 100.00");
eq(extend(-2, 50), -100, "a negative quantity (a return line)");
eq(extend(1000000, 0.01), 10000, "a large quantity at a small rate");

// 100 units at 19.99 must be exactly 1999.00, not 1998.9999999999998.
eq(extend(100, 19.99), 1999, "100 x 19.99 is exact");

/* ══════════════════ sumMoney: no drift down a column ══════════════ */

eq(sumMoney([0.1, 0.2]), 0.3, "0.1 + 0.2 sums to 0.30");
eq(sumMoney([]), 0, "an empty column is zero");
eq(sumMoney([null, undefined, 5]), 5, "nulls in a column are ignored");

// Ten rows of 0.07 is the kind of column that drifts if you just add.
eq(sumMoney(Array(10).fill(0.07)), 0.7, "ten rows of 0.07 sum to 0.70");
eq(sumMoney(Array(100).fill(0.01)), 1, "a hundred cents make a dollar");

// A long invoice: the total must equal the sum of what is printed.
const lines = [19.99, 145.5, 8.75, 1156.5, 0.07, 64.33];
const printed = lines.map((l) => round2(l));
eq(sumMoney(lines), sumMoney(printed), "the total matches the printed lines");

/* ══════════════════ applyRate: tax ════════════════════════════════ */

eq(applyRate(600, 0.0825), 49.5, "8.25% of 600.00");
eq(applyRate(1035, 0.0825), 85.39, "8.25% of 1035.00");
eq(applyRate(0, 0.0825), 0, "tax on nothing is nothing");
eq(applyRate(100, 0), 0, "a zero rate");

/* ══════════════════ parseMoneyInput: what people type ═════════════ */

eq(parseMoneyInput("150"), 150, "a plain number");
eq(parseMoneyInput("150.25"), 150.25, "with decimals");
eq(parseMoneyInput("$150.25"), 150.25, "with a currency symbol");
eq(parseMoneyInput("1,150.25"), 1150.25, "with a thousands separator");
eq(parseMoneyInput("  150.25  "), 150.25, "with whitespace");
eq(parseMoneyInput("-50"), -50, "negative");
eq(parseMoneyInput("(50)"), -50, "accounting-style parentheses");
eq(parseMoneyInput("$(1,050.00)"), -1050, "a currency symbol OUTSIDE accounting brackets");
eq(parseMoneyInput("($1,050.00)"), -1050, "and inside them");
eq(parseMoneyInput("( 1,050.00 )"), -1050, "with spaces inside the brackets");
eq(parseMoneyInput("£50"), 50, "a pound sign");
eq(parseMoneyInput("$"), null, "a lone currency symbol is null, not zero");
eq(parseMoneyInput(".5"), 0.5, "a leading decimal point");

eq(parseMoneyInput(""), null, "empty is null, NOT zero");
eq(parseMoneyInput("   "), null, "whitespace is null");
eq(parseMoneyInput("-"), null, "a lone minus is null");
eq(parseMoneyInput("."), null, "a lone dot is null");
eq(parseMoneyInput("abc"), null, "letters are null");
// Null rather than zero matters: a blank rate field must not silently
// become a free part.
ok(parseMoneyInput("") !== 0, "a blank field is not a zero price");

/* ══════════════════ formatting ════════════════════════════════════ */

eq(formatMoney(1234.5), "1,234.50", "two decimals and a separator");
eq(formatMoney(0), "0.00", "zero prints");
eq(formatMoney(0, { blankZero: true }), "", "or blanks when asked");
eq(formatMoney(-50), "-50.00", "negative with a minus");

eq(formatAccounting(-50), "(50.00)", "accounting style brackets negatives");
eq(formatAccounting(50), "50.00", "and leaves positives alone");

eq(formatQty(3), "3", "a whole quantity drops decimals");
eq(formatQty(2.5), "2.5", "a fractional one keeps them");
eq(formatQty(3.0), "3", "3.0000 is 3");

eq(formatPercent(0.0825, 3), "8.250%", "a tax rate");
eq(formatPercent(0.02, 0), "2%", "a discount");

/* ══════════════════ marginPct: the cost-firewalled figure ═════════ */

// Returns a FRACTION, not a percentage: every caller hands it straight
// to formatPercent, which multiplies by 100.
eq(marginPct(100, 60), 0.4, "40% margin comes back as 0.4");
eq(marginPct(100, 0), 1, "all margin is 1");
eq(marginPct(0, 0), null, "no revenue is null, not a divide by zero");
eq(marginPct(100, 120), -0.2, "selling under cost is negative margin");
eq(formatPercent(marginPct(100, 60)!, 1), "40.0%", "and renders as 40.0%");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
