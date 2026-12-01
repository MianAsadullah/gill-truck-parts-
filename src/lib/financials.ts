import type { AccountType } from "@prisma/client";
import { round2, sumMoney } from "@/lib/money";

/**
 * The two statements the whole ledger exists to produce.
 *
 * Everything else in this system — the balance invariant at the posting
 * chokepoint, the closing date, the control-account refusal, the cached
 * balance check — is in service of these being true. Until now the system
 * could print a trial balance, which is the raw material, and nobody hands
 * a trial balance to a bank.
 *
 * THE BALANCE SHEET PROBLEM
 * -------------------------
 * A trial balance always balances: the chokepoint refuses any entry whose
 * debits and credits differ, so total debits equal total credits by
 * construction. A balance sheet does NOT follow from that, and the reason
 * is worth stating because getting it wrong is the classic way a balance
 * sheet comes out lopsided.
 *
 * Over every account, debits less credits is zero. Writing each class on
 * its natural side:
 *
 *     A + COGS + Exp + OtherExp − L − E − Inc − OtherInc = 0
 *
 * which rearranges to
 *
 *     A = L + E + (Inc + OtherInc − COGS − Exp − OtherExp)
 *     A = L + E + net income SINCE INCEPTION
 *
 * Income and expense accounts are nominal: they accumulate from the first
 * day the books were kept and nothing in this system ever closes them out
 * to retained earnings, because there is no year-end closing entry. So the
 * figure in 3900 Retained Earnings is only what was explicitly posted
 * there, and the balance sheet balances only if the cumulative result of
 * every nominal account is shown in equity as well.
 *
 * Presenting that as one opaque number would be useless, so it is split at
 * the fiscal year boundary — prior years' result, and the current year to
 * date. The two sum to the figure the identity requires, which is why
 * `fiscalYearStartMonth` on CompanySettings is load-bearing here. It has
 * been a stored, editable, audited setting that nothing read; this is its
 * first consumer.
 */

/* ── sides ─────────────────────────────────────────────────────────── */

const DEBIT_NORMAL: AccountType[] = [
  "ASSET",
  "COST_OF_GOODS_SOLD",
  "EXPENSE",
  "OTHER_EXPENSE",
];

export function isDebitNormalType(type: AccountType): boolean {
  return DEBIT_NORMAL.includes(type);
}

/** Classes that belong on the profit and loss rather than the balance sheet. */
const NOMINAL: AccountType[] = [
  "INCOME",
  "COST_OF_GOODS_SOLD",
  "EXPENSE",
  "OTHER_INCOME",
  "OTHER_EXPENSE",
];

export function isNominal(type: AccountType): boolean {
  return NOMINAL.includes(type);
}

/* ── inputs ────────────────────────────────────────────────────────── */

export interface AccountRef {
  id: string;
  number: string;
  name: string;
  type: AccountType;
}

/** Debit and credit totals for one account over some window. */
export interface LineSum {
  debit: number;
  credit: number;
}

/**
 * The account's movement on its own natural side.
 *
 * An expense of 100 comes back as +100; a credit note reducing it to 90
 * comes back as +90. A figure that has gone the wrong way — a contra
 * account, or income that is net negative after credits — comes back
 * negative, which is the honest answer and is what the statements show
 * rather than hiding it in the other column.
 */
export function naturalOf(type: AccountType, sum: LineSum | undefined): number {
  const s = sum ?? { debit: 0, credit: 0 };
  return isDebitNormalType(type)
    ? round2(s.debit - s.credit)
    : round2(s.credit - s.debit);
}

/* ── the fiscal year ───────────────────────────────────────────────── */

/**
 * The first day of the fiscal year that `asOf` falls in.
 *
 * `startMonth` is 1–12 as stored on CompanySettings. A fiscal year
 * starting in July means 15 March 2026 belongs to the year that began
 * 1 July 2025 — the case that makes a calendar-year assumption wrong by
 * twelve months rather than by a day.
 */
export function fiscalYearStart(asOf: Date, startMonth: number): Date {
  const m = Math.min(12, Math.max(1, Math.round(startMonth)));
  const year =
    asOf.getMonth() + 1 >= m ? asOf.getFullYear() : asOf.getFullYear() - 1;
  return new Date(year, m - 1, 1);
}

/* ── profit and loss ───────────────────────────────────────────────── */

export interface StatementLine {
  number: string;
  name: string;
  amount: number;
}

export interface StatementSection {
  label: string;
  lines: StatementLine[];
  total: number;
}

export interface ProfitAndLoss {
  income: StatementSection;
  costOfSales: StatementSection;
  grossProfit: number;
  /** Gross profit as a percentage of income, or null when income is nil. */
  grossMarginPct: number | null;
  expenses: StatementSection;
  operatingIncome: number;
  otherIncome: StatementSection;
  otherExpenses: StatementSection;
  netIncome: number;
}

function section(
  label: string,
  accounts: AccountRef[],
  sums: Map<string, LineSum>,
  types: AccountType[],
): StatementSection {
  const lines = accounts
    .filter((a) => types.includes(a.type))
    .map((a) => ({
      number: a.number,
      name: a.name,
      amount: naturalOf(a.type, sums.get(a.id)),
    }))
    // An account with no movement in the period is not a line on a
    // statement. It is on the chart of accounts, which is a different
    // document answering a different question.
    .filter((l) => Math.round(l.amount * 100) !== 0);
  return { label, lines, total: sumMoney(lines.map((l) => l.amount)) };
}

export function buildProfitAndLoss(
  accounts: AccountRef[],
  sums: Map<string, LineSum>,
): ProfitAndLoss {
  const income = section("Income", accounts, sums, ["INCOME"]);
  const costOfSales = section("Cost of Goods Sold", accounts, sums, ["COST_OF_GOODS_SOLD"]);
  const expenses = section("Expenses", accounts, sums, ["EXPENSE"]);
  const otherIncome = section("Other Income", accounts, sums, ["OTHER_INCOME"]);
  const otherExpenses = section("Other Expenses", accounts, sums, ["OTHER_EXPENSE"]);

  const grossProfit = round2(income.total - costOfSales.total);
  const operatingIncome = round2(grossProfit - expenses.total);
  const netIncome = round2(
    operatingIncome + otherIncome.total - otherExpenses.total,
  );

  return {
    income,
    costOfSales,
    grossProfit,
    grossMarginPct:
      Math.round(income.total * 100) === 0
        ? null
        : round2((grossProfit / income.total) * 100),
    expenses,
    operatingIncome,
    otherIncome,
    otherExpenses,
    netIncome,
  };
}

/**
 * Net income implied by a set of line sums, without building the whole
 * statement. This is the figure the balance sheet needs twice.
 */
export function netIncomeOf(
  accounts: AccountRef[],
  sums: Map<string, LineSum>,
): number {
  let total = 0;
  for (const a of accounts) {
    if (!isNominal(a.type)) continue;
    const natural = naturalOf(a.type, sums.get(a.id));
    // Income-ish adds, cost-ish subtracts.
    total =
      a.type === "INCOME" || a.type === "OTHER_INCOME"
        ? round2(total + natural)
        : round2(total - natural);
  }
  return round2(total);
}

/* ── balance sheet ─────────────────────────────────────────────────── */

export interface BalanceSheet {
  assets: StatementSection;
  liabilities: StatementSection;
  /** Posted equity accounts only — what is actually in 3xxx. */
  equityAccounts: StatementSection;
  /** Cumulative nominal result for every period before the fiscal year. */
  priorYearEarnings: number;
  /** Nominal result from the start of the fiscal year to the report date. */
  currentYearEarnings: number;
  /** equityAccounts.total + priorYearEarnings + currentYearEarnings */
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  /** assets.total − (liabilities + equity). Zero, or the books are wrong. */
  difference: number;
  balances: boolean;
}

/**
 * CONTRACT: the two windows must share the same ceiling.
 *
 * `priorYearEarnings` is derived as cumulative minus current year, so it
 * silently absorbs any inconsistency between them. If `asOfSums` reaches
 * further forward than `currentYearSums`, a FUTURE-dated entry lands in
 * "prior years" — which is how a 32.50 bank charge dated 2030 first
 * appeared as prior-year earnings on books with no prior year. Both callers
 * bound on the entry's date with the same `lte`.
 *
 * Filter on the ENTRY's date, never the line's: cutting a set of balanced
 * entries by entry leaves a balanced set, because both legs go or neither
 * does. Cutting by line breaks the identity for anything on the boundary.
 */
export function buildBalanceSheet(args: {
  accounts: AccountRef[];
  /** Every line whose ENTRY is dated on or before the report date. */
  asOfSums: Map<string, LineSum>;
  /** Lines from the first day of the fiscal year to the same report date. */
  currentYearSums: Map<string, LineSum>;
}): BalanceSheet {
  const { accounts, asOfSums, currentYearSums } = args;

  const assets = section("Assets", accounts, asOfSums, ["ASSET"]);
  const liabilities = section("Liabilities", accounts, asOfSums, ["LIABILITY"]);
  const equityAccounts = section("Equity", accounts, asOfSums, ["EQUITY"]);

  const cumulative = netIncomeOf(accounts, asOfSums);
  const currentYearEarnings = netIncomeOf(accounts, currentYearSums);
  /*
   * Derived by subtraction rather than queried separately. Two queries for
   * two windows that must sum exactly to a third is an invitation for the
   * three to disagree at a boundary — and a balance sheet that is out by
   * one day's postings is the hardest kind of wrong to see.
   */
  const priorYearEarnings = round2(cumulative - currentYearEarnings);

  const totalEquity = round2(
    equityAccounts.total + priorYearEarnings + currentYearEarnings,
  );
  const totalLiabilitiesAndEquity = round2(liabilities.total + totalEquity);
  const difference = round2(assets.total - totalLiabilitiesAndEquity);

  return {
    assets,
    liabilities,
    equityAccounts,
    priorYearEarnings,
    currentYearEarnings,
    totalEquity,
    totalLiabilitiesAndEquity,
    difference,
    // Compared in cents, like every other equality in this system.
    balances: Math.round(difference * 100) === 0,
  };
}

/* ── turning query rows into the maps above ────────────────────────── */

export function sumsByAccount(
  rows: { accountId: string; debit: number; credit: number }[],
): Map<string, LineSum> {
  const m = new Map<string, LineSum>();
  for (const r of rows) {
    const cur = m.get(r.accountId) ?? { debit: 0, credit: 0 };
    cur.debit = round2(cur.debit + r.debit);
    cur.credit = round2(cur.credit + r.credit);
    m.set(r.accountId, cur);
  }
  return m;
}
