/**
 * The two statements, and the identity that makes one of them honest.
 *
 * A trial balance always balances — the posting chokepoint refuses any
 * entry whose debits and credits differ, so it balances by construction.
 * A balance sheet does not follow from that. Income and expense accounts
 * are nominal, they accumulate from the first day the books were kept, and
 * nothing in this system closes them out to retained earnings. So
 * assets = liabilities + equity holds ONLY when equity carries the
 * cumulative result of every nominal account.
 *
 * Most of this file is that identity, pushed at from the angles that break
 * it: a loss, a period with no activity, a contra account, a fiscal year
 * that is not the calendar year, and the float traps.
 */
import {
  isDebitNormalType,
  isNominal,
  naturalOf,
  fiscalYearStart,
  buildProfitAndLoss,
  netIncomeOf,
  buildBalanceSheet,
  sumsByAccount,
  type AccountRef,
} from "../../src/lib/financials";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* ── sides and classes ────────────────────────────────────────────── */
ok(isDebitNormalType("ASSET"), "assets are debit-normal");
ok(isDebitNormalType("COST_OF_GOODS_SOLD"), "COGS is debit-normal");
ok(isDebitNormalType("EXPENSE"), "expenses are debit-normal");
ok(isDebitNormalType("OTHER_EXPENSE"), "other expenses too");
ok(!isDebitNormalType("LIABILITY"), "liabilities are credit-normal");
ok(!isDebitNormalType("EQUITY"), "equity is credit-normal");
ok(!isDebitNormalType("INCOME"), "income is credit-normal");
ok(!isDebitNormalType("OTHER_INCOME"), "other income too");

ok(isNominal("INCOME") && isNominal("EXPENSE") && isNominal("COST_OF_GOODS_SOLD"),
  "income, expense and COGS are nominal — they belong on the P&L");
ok(isNominal("OTHER_INCOME") && isNominal("OTHER_EXPENSE"), "and so do the 'other' classes");
ok(!isNominal("ASSET") && !isNominal("LIABILITY") && !isNominal("EQUITY"),
  "assets, liabilities and equity are real — they belong on the balance sheet");

/* ── natural balance ──────────────────────────────────────────────── */
eq(naturalOf("EXPENSE", { debit: 100, credit: 0 }), 100, "an expense of 100 reads as 100");
eq(naturalOf("EXPENSE", { debit: 100, credit: 10 }), 90, "less a 10 credit note, 90");
eq(naturalOf("INCOME", { debit: 0, credit: 500 }), 500, "income of 500 reads as 500");
eq(naturalOf("INCOME", { debit: 50, credit: 500 }), 450, "less 50 of credits, 450");
eq(naturalOf("ASSET", undefined), 0, "an account with no lines is nil, not undefined");
/* A contra account goes negative on its own side, and that is the honest
 * answer — 1520 Accumulated Depreciation is an asset sitting in credit. */
eq(naturalOf("ASSET", { debit: 0, credit: 416.67 }), -416.67,
  "a contra-asset comes back NEGATIVE rather than being hidden in the other column");
eq(naturalOf("LIABILITY", { debit: 165, credit: 0 }), -165,
  "an overpaid supplier is a negative liability, not a positive asset");
/* The float trap, as everywhere else in this system. */
eq(naturalOf("EXPENSE", { debit: 0.1 + 0.2, credit: 0 }), 0.3,
  "0.1 + 0.2 is 0.30, not 0.30000000000000004");

/* ── the fiscal year ──────────────────────────────────────────────── */
const iso = (d: Date) =>
  d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
  String(d.getDate()).padStart(2, "0");

eq(iso(fiscalYearStart(new Date(2026, 10, 30), 1)), "2026-01-01",
  "a calendar year starting in January");
eq(iso(fiscalYearStart(new Date(2026, 0, 1), 1)), "2026-01-01",
  "the first day of the year is in that year");
eq(iso(fiscalYearStart(new Date(2026, 11, 31), 1)), "2026-01-01",
  "and the last day too");
/* The case that is wrong by twelve months rather than by a day. */
eq(iso(fiscalYearStart(new Date(2026, 2, 15), 7)), "2025-07-01",
  "with a July year start, 15 March 2026 belongs to the year that began July 2025");
eq(iso(fiscalYearStart(new Date(2026, 6, 1), 7)), "2026-07-01",
  "and 1 July 2026 begins the new one");
eq(iso(fiscalYearStart(new Date(2026, 5, 30), 7)), "2025-07-01",
  "30 June is still the old year — the boundary is exact");
eq(iso(fiscalYearStart(new Date(2026, 3, 10), 4)), "2026-04-01", "an April year start");
eq(iso(fiscalYearStart(new Date(2026, 2, 31), 4)), "2025-04-01", "the day before it");
/* Out-of-range months are clamped rather than producing a nonsense date. */
eq(iso(fiscalYearStart(new Date(2026, 5, 15), 0)), "2026-01-01", "month 0 clamps to January");
eq(iso(fiscalYearStart(new Date(2026, 5, 15), 13)), "2025-12-01", "month 13 clamps to December");

/* ── a worked profit and loss ─────────────────────────────────────── */
const ACC: AccountRef[] = [
  { id: "a1", number: "1000", name: "Operating Checking", type: "ASSET" },
  { id: "a2", number: "1200", name: "Accounts Receivable", type: "ASSET" },
  { id: "a3", number: "1300", name: "Inventory Asset", type: "ASSET" },
  { id: "l1", number: "2000", name: "Accounts Payable", type: "LIABILITY" },
  { id: "l2", number: "2200", name: "Sales Tax Payable", type: "LIABILITY" },
  { id: "e1", number: "3000", name: "Owner's Capital", type: "EQUITY" },
  { id: "e2", number: "3900", name: "Retained Earnings", type: "EQUITY" },
  { id: "i1", number: "4000", name: "Parts Sales", type: "INCOME" },
  { id: "i2", number: "4100", name: "Service & Labor", type: "INCOME" },
  { id: "i3", number: "4950", name: "Interest Income", type: "OTHER_INCOME" },
  { id: "c1", number: "5000", name: "COGS - Parts", type: "COST_OF_GOODS_SOLD" },
  { id: "x1", number: "6000", name: "Wages", type: "EXPENSE" },
  { id: "x2", number: "6100", name: "Rent", type: "EXPENSE" },
  { id: "x3", number: "6950", name: "Loss on Disposal", type: "OTHER_EXPENSE" },
];

const S = (pairs: [string, number, number][]) =>
  sumsByAccount(pairs.map(([accountId, debit, credit]) => ({ accountId, debit, credit })));

{
  const pl = buildProfitAndLoss(
    ACC,
    S([
      ["i1", 0, 10000],
      ["i2", 0, 2500],
      ["c1", 6000, 0],
      ["x1", 3000, 0],
      ["x2", 1200, 0],
      ["i3", 0, 75],
      ["x3", 300, 0],
    ]),
  );
  eq(pl.income.total, 12500, "income totals 12,500");
  eq(pl.costOfSales.total, 6000, "cost of sales 6,000");
  eq(pl.grossProfit, 6500, "gross profit 6,500");
  eq(pl.grossMarginPct, 52, "a 52% gross margin");
  eq(pl.expenses.total, 4200, "expenses 4,200");
  eq(pl.operatingIncome, 2300, "operating income 2,300");
  eq(pl.otherIncome.total, 75, "other income 75");
  eq(pl.otherExpenses.total, 300, "other expenses 300");
  eq(pl.netIncome, 2075, "net income 2,075");
  eq(pl.income.lines.length, 2, "two income lines");
  /* Balance-sheet accounts must not appear on a P&L however much they moved. */
  ok(!pl.income.lines.some((l) => l.number === "1200"),
    "A/R does not appear on the profit and loss");
  ok(!pl.expenses.lines.some((l) => l.number === "1300"),
    "nor does inventory");
}

/* An account with no movement is not a line. The chart of accounts answers
 * "what accounts exist"; a statement answers "what happened". */
{
  const pl = buildProfitAndLoss(ACC, S([["i1", 0, 100], ["c1", 40, 0]]));
  eq(pl.income.lines.length, 1, "only the account that moved appears");
  eq(pl.expenses.lines.length, 0, "an untouched section has no lines");
  eq(pl.expenses.total, 0, "and totals nil");
}

/* A loss, and the margin when there is no income at all. */
{
  const pl = buildProfitAndLoss(ACC, S([["x1", 500, 0]]));
  eq(pl.netIncome, -500, "expenses with no income is a loss");
  eq(pl.grossMarginPct, null, "and the gross margin is undefined, not Infinity or NaN");
}
{
  const pl = buildProfitAndLoss(ACC, S([["i1", 0, 100], ["c1", 150, 0]]));
  eq(pl.grossProfit, -50, "selling below cost is a negative gross profit");
  eq(pl.grossMarginPct, -50, "and a negative margin");
}
eq(buildProfitAndLoss(ACC, S([])).netIncome, 0, "an empty period nets to nil");

/* ── net income, standalone ───────────────────────────────────────── */
eq(netIncomeOf(ACC, S([["i1", 0, 1000], ["c1", 400, 0], ["x1", 100, 0]])), 500,
  "net income adds income and subtracts cost");
eq(netIncomeOf(ACC, S([["a1", 0, 5000], ["l1", 0, 5000]])), 0,
  "balance-sheet movement does not touch net income");
eq(netIncomeOf(ACC, S([["i3", 0, 10], ["x3", 4, 0]])), 6,
  "the 'other' classes count too");

/* ── THE IDENTITY: assets = liabilities + equity ──────────────────── */

/*
 * A complete, balanced set of books built by hand. Every figure below is a
 * real double entry, so total debits equal total credits — and the balance
 * sheet must come out level without anything being nudged.
 *
 *   owner puts in 20,000 cash            DR 1000 / CR 3000
 *   buys stock on account 8,000          DR 1300 / CR 2000
 *   sells stock costing 5,000 for 9,000  DR 1200 9,000 / CR 4000 9,000
 *                                        DR 5000 5,000 / CR 1300 5,000
 *   pays wages 1,500                     DR 6000 / CR 1000
 */
{
  const asOf = S([
    ["a1", 20000, 1500],
    ["e1", 0, 20000],
    ["a3", 8000, 5000],
    ["l1", 0, 8000],
    ["a2", 9000, 0],
    ["i1", 0, 9000],
    ["c1", 5000, 0],
    ["x1", 1500, 0],
  ]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: asOf, currentYearSums: asOf });

  eq(bs.assets.total, 30500, "assets: 18,500 cash + 9,000 A/R + 3,000 stock");
  eq(bs.liabilities.total, 8000, "liabilities: 8,000 owed to the supplier");
  eq(bs.equityAccounts.total, 20000, "posted equity: the owner's 20,000");
  eq(bs.currentYearEarnings, 2500, "this year's result: 9,000 − 5,000 − 1,500");
  eq(bs.priorYearEarnings, 0, "nothing from prior years");
  eq(bs.totalEquity, 22500, "total equity 22,500");
  eq(bs.totalLiabilitiesAndEquity, 30500, "liabilities and equity 30,500");
  eq(bs.difference, 0, "and the difference is nil");
  ok(bs.balances, "the balance sheet BALANCES — which is the whole point");

  /* Drop the earnings and it does not. This is the assertion that proves
   * the previous one is not passing by accident. */
  const naive = round2Local(bs.assets.total - (bs.liabilities.total + bs.equityAccounts.total));
  ok(Math.abs(naive) > 0.005,
    "equity WITHOUT the nominal result is out by 2,500 — the mistake this guards against");
}
function round2Local(n: number) { return Math.round(n * 100) / 100; }

/* Prior years split out from the current year, and summing back exactly. */
{
  const asOf = S([
    ["a1", 50000, 0],
    ["e1", 0, 30000],
    ["i1", 0, 40000],
    ["c1", 15000, 0],
    ["x1", 5000, 0],
  ]);
  /* Only part of that income and cost falls in the current fiscal year. */
  const currentYear = S([
    ["i1", 0, 12000],
    ["c1", 4000, 0],
    ["x1", 1000, 0],
  ]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: asOf, currentYearSums: currentYear });
  eq(bs.currentYearEarnings, 7000, "the current year made 7,000");
  eq(bs.priorYearEarnings, 13000, "prior years made 13,000");
  eq(round2Local(bs.priorYearEarnings + bs.currentYearEarnings), 20000,
    "and the two sum to the cumulative result exactly — derived by subtraction, not re-queried");
  eq(bs.totalEquity, 50000, "equity 30,000 + 20,000");
  ok(bs.balances, "and it still balances once the year is split");
}

/* A loss-making year still balances. */
{
  const asOf = S([
    ["a1", 10000, 3000],
    ["e1", 0, 10000],
    ["x1", 3000, 0],
  ]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: asOf, currentYearSums: asOf });
  eq(bs.assets.total, 7000, "7,000 of cash left");
  eq(bs.currentYearEarnings, -3000, "a 3,000 loss");
  eq(bs.totalEquity, 7000, "equity reduced by the loss");
  ok(bs.balances, "a loss-making balance sheet balances");
}

/* Empty books balance. A new company's first balance sheet is all zeros
 * and must not report itself as broken. */
{
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: S([]), currentYearSums: S([]) });
  eq(bs.assets.total, 0, "no assets");
  eq(bs.difference, 0, "nothing is out");
  ok(bs.balances, "empty books balance");
  eq(bs.assets.lines.length, 0, "and the statement has no lines at all");
}

/* A contra-asset on the balance sheet: accumulated depreciation reduces
 * assets rather than appearing as a liability. */
{
  const withContra: AccountRef[] = [
    ...ACC,
    { id: "a4", number: "1500", name: "Shop Equipment", type: "ASSET" },
    { id: "a5", number: "1520", name: "Accumulated Depreciation", type: "ASSET" },
    { id: "x4", number: "6600", name: "Depreciation Expense", type: "EXPENSE" },
  ];
  const asOf = S([
    ["a1", 10000, 0],
    ["e1", 0, 10000],
    ["a4", 5000, 0],
    ["a1", 0, 5000],
    ["x4", 416.67, 0],
    ["a5", 0, 416.67],
  ]);
  const bs = buildBalanceSheet({ accounts: withContra, asOfSums: asOf, currentYearSums: asOf });
  const contra = bs.assets.lines.find((l) => l.number === "1520");
  eq(contra?.amount, -416.67, "accumulated depreciation sits in assets as a negative");
  eq(bs.assets.total, 9583.33, "so total assets are net of it");
  eq(bs.currentYearEarnings, -416.67, "and the depreciation is this year's loss");
  ok(bs.balances, "a depreciated balance sheet balances");
}

/* Cents, not floats. Three thirds of a penny must not break the identity. */
{
  const asOf = S([
    ["a1", 100.01, 0],
    ["e1", 0, 100.01],
    ["i1", 0, 0.03],
    ["a2", 0.01, 0],
    ["a2", 0.01, 0],
    ["a2", 0.01, 0],
  ]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: asOf, currentYearSums: asOf });
  ok(bs.balances, "a balance sheet built from single cents still balances");
}

/* ── the window contract, and what breaks it ──────────────────────── */
/*
 * `priorYearEarnings` is cumulative minus current year, so it absorbs any
 * inconsistency between the two windows the caller passes. The first run of
 * the integrity checks caught exactly this: a bank charge dated 2030 was
 * inside the cumulative window and outside the fiscal year, so 32.50
 * surfaced as "prior year earnings" on books with no prior year. Small,
 * plausible, and wrong — the worst combination.
 *
 * These two cases pin the behaviour so the contract in the doc comment
 * stays true rather than aspirational.
 */
{
  /* Consistent windows: all activity is in the current year, so prior is nil. */
  const sums = S([["a1", 1000, 0], ["e1", 0, 1000], ["i1", 0, 500], ["a2", 500, 0]]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: sums, currentYearSums: sums });
  eq(bs.priorYearEarnings, 0, "identical windows mean no prior-year earnings");
  eq(bs.currentYearEarnings, 500, "and the whole result is this year's");
  ok(bs.balances, "and it balances");
}
{
  /*
   * Inconsistent windows: the cumulative set reaches a future-dated entry
   * the fiscal-year set excludes. The difference is reported as prior-year
   * earnings, which is misleading — and the identity still holds, which is
   * why nothing else would have flagged it.
   */
  const cumulative = S([
    ["a1", 1000, 0], ["e1", 0, 1000],
    ["i1", 0, 500], ["a2", 500, 0],
    ["x1", 32.5, 0], ["a1", 0, 32.5],
  ]);
  const yearOnly = S([["a1", 1000, 0], ["e1", 0, 1000], ["i1", 0, 500], ["a2", 500, 0]]);
  const bs = buildBalanceSheet({ accounts: ACC, asOfSums: cumulative, currentYearSums: yearOnly });
  eq(bs.priorYearEarnings, -32.5,
    "a window mismatch shows up as phantom prior-year earnings, not as an error");
  ok(bs.balances,
    "and the balance sheet still BALANCES — which is why only the integrity check caught it");
}

/* ── sumsByAccount ────────────────────────────────────────────────── */
{
  const m = sumsByAccount([
    { accountId: "x", debit: 10, credit: 0 },
    { accountId: "x", debit: 0, credit: 4 },
    { accountId: "y", debit: 1, credit: 0 },
  ]);
  eq(m.get("x"), { debit: 10, credit: 4 }, "lines for one account accumulate");
  eq(m.get("y"), { debit: 1, credit: 0 }, "and separate accounts stay separate");
  eq(m.get("z"), undefined, "an account with no lines is absent, not zeroed");
  eq(m.size, 2, "two accounts seen");
}
{
  const m = sumsByAccount(
    Array.from({ length: 10 }, () => ({ accountId: "f", debit: 0.1, credit: 0 })),
  );
  eq(m.get("f")!.debit, 1, "ten lots of 0.10 is 1.00, not 0.9999999999999999");
}

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
