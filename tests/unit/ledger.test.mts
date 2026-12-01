/**
 * Ledger helpers.
 *
 * `postJournalEntry` needs a transaction, so it is covered by the e2e
 * suites and by `npm run verify`. What is testable here without a
 * database is the part that decides how every balance and every aging
 * report reads: which side an account is normal on, how the invoice
 * posting is built, and where an overdue invoice falls.
 *
 * The aging buckets are worth pinning down precisely because an
 * off-by-one puts a 30-day invoice in the 31-60 column, which is the
 * number a credit controller acts on.
 */

import {
  isDebitNormal as isDebitNormalImpl,
  agingBucket as agingBucketImpl,
  AGING_BUCKETS as BUCKETS,
  buildInvoiceJournalLines as buildInvoice,
  buildReceiptJournalLines as buildReceipt,
  SYSTEM_ACCOUNTS,
} from "../../src/lib/ledger-accounts";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* ══════════════════ normal balance sides ══════════════════════════ */

eq(isDebitNormalImpl("ASSET"), true, "assets are debit-normal");
eq(isDebitNormalImpl("EXPENSE"), true, "expenses are debit-normal");
eq(isDebitNormalImpl("COST_OF_GOODS_SOLD"), true, "COGS is debit-normal");
eq(isDebitNormalImpl("OTHER_EXPENSE"), true, "other expenses too");
eq(isDebitNormalImpl("LIABILITY"), false, "liabilities are credit-normal");
eq(isDebitNormalImpl("EQUITY"), false, "equity is credit-normal");
eq(isDebitNormalImpl("INCOME"), false, "income is credit-normal");
eq(isDebitNormalImpl("OTHER_INCOME"), false, "other income too");

/* ══════════════════ aging buckets: the boundaries ═════════════════ */

const asOf = new Date("2026-06-30T12:00:00Z");
const daysBefore = (n: number) =>
  new Date(asOf.getTime() - n * 86_400_000);

eq(agingBucketImpl(null, asOf), "Current", "no due date is Current");
eq(agingBucketImpl(daysBefore(-10), asOf), "Current", "not due yet is Current");
eq(agingBucketImpl(daysBefore(0), asOf), "Current", "due today is Current");

// The boundaries. A one-day slip here moves money between columns on
// the report a credit controller works from.
eq(agingBucketImpl(daysBefore(1), asOf), "1 - 30", "1 day over");
eq(agingBucketImpl(daysBefore(30), asOf), "1 - 30", "30 days over is still 1-30");
eq(agingBucketImpl(daysBefore(31), asOf), "31 - 60", "31 days over tips into 31-60");
eq(agingBucketImpl(daysBefore(60), asOf), "31 - 60", "60 days over is still 31-60");
eq(agingBucketImpl(daysBefore(61), asOf), "61 - 90", "61 tips again");
eq(agingBucketImpl(daysBefore(90), asOf), "61 - 90", "90 is still 61-90");
eq(agingBucketImpl(daysBefore(91), asOf), "> 90", "91 is over 90");
eq(agingBucketImpl(daysBefore(400), asOf), "> 90", "a year over is over 90");

// Every bucket must be reachable, or one of them is dead code hiding a
// column of money that never appears on the report.
const reached = new Set(
  [-5, 0, 1, 15, 30, 31, 45, 60, 61, 75, 90, 91, 200].map((d) =>
    agingBucketImpl(daysBefore(d), asOf),
  ),
);
eq(reached.size, BUCKETS.length, "every aging bucket is reachable");

/* ══════════════════ the invoice posting ═══════════════════════════ */

const inv = buildInvoice({
  customerId: "c1",
  invoiceNo: "INV-01001",
  total: 1084.5,
  partsRevenue: 600,
  serviceRevenue: 435,
  otherRevenue: 0,
  taxTotal: 49.5,
  costOfGoodsSold: 582.18,
});

const dr = inv.reduce((s, l) => s + (l.debit ?? 0), 0);
const cr = inv.reduce((s, l) => s + (l.credit ?? 0), 0);
ok(Math.abs(dr - cr) < 0.005, "an invoice entry balances (" + dr.toFixed(2) + " / " + cr.toFixed(2) + ")");

const by = (n: string) => inv.filter((l) => l.accountNumber === n);
eq(by(SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE)[0]?.debit, 1084.5, "A/R is debited the full total");
eq(by(SYSTEM_ACCOUNTS.PARTS_INCOME)[0]?.credit, 600, "parts revenue credited");
eq(by(SYSTEM_ACCOUNTS.SERVICE_INCOME)[0]?.credit, 435, "service revenue credited");
eq(by(SYSTEM_ACCOUNTS.SALES_TAX_PAYABLE)[0]?.credit, 49.5, "sales tax credited");
eq(by(SYSTEM_ACCOUNTS.COGS_PARTS)[0]?.debit, 582.18, "COGS debited");
eq(by(SYSTEM_ACCOUNTS.INVENTORY)[0]?.credit, 582.18, "inventory credited by the same");

// A labor-only ticket touches no inventory at all — the rule the whole
// manual-line feature exists to honour.
const laborOnly = buildInvoice({
  customerId: "c1", invoiceNo: "INV-2", total: 435,
  partsRevenue: 0, serviceRevenue: 435, otherRevenue: 0,
  taxTotal: 0, costOfGoodsSold: 0,
});
ok(
  laborOnly.every((l) => l.accountNumber !== SYSTEM_ACCOUNTS.INVENTORY),
  "a labor-only invoice never touches inventory",
);
ok(
  laborOnly.every((l) => l.accountNumber !== SYSTEM_ACCOUNTS.COGS_PARTS),
  "nor cost of goods sold",
);

// A core deposit goes to its own income account, not freight.
const withCore = buildInvoice({
  customerId: "c1", invoiceNo: "INV-3", total: 1856.5,
  partsRevenue: 1156.5, serviceRevenue: 0, otherRevenue: 350,
  coreRevenue: 350, taxTotal: 0, costOfGoodsSold: 0,
});
eq(
  withCore.filter((l) => l.accountNumber === SYSTEM_ACCOUNTS.CORE_CHARGE_INCOME)[0]?.credit,
  350,
  "a core deposit credits 4300, not freight",
);

// Zero buckets must not produce zero-value lines cluttering the entry.
ok(
  inv.every((l) => (l.debit ?? 0) !== 0 || (l.credit ?? 0) !== 0),
  "no zero-value lines are emitted",
);

/* ══════════════════ the receipt posting ═══════════════════════════ */

const rec = buildReceipt({
  vendorId: "v1",
  receiptNo: "RCT-00001",
  inventoryValue: 900,
});
const rdr = rec.reduce((s, l) => s + (l.debit ?? 0), 0);
const rcr = rec.reduce((s, l) => s + (l.credit ?? 0), 0);
ok(Math.abs(rdr - rcr) < 0.005, "a receipt entry balances");
eq(
  rec.filter((l) => l.accountNumber === SYSTEM_ACCOUNTS.INVENTORY)[0]?.debit,
  900,
  "receiving debits inventory",
);
eq(
  rec.filter((l) => l.accountNumber === SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE)[0]?.credit,
  900,
  "and credits accounts payable",
);

/* ══════════════════ the account map itself ════════════════════════ */

// Two accounts sharing a number would silently merge two different
// things in the ledger.
const numbers = Object.values(SYSTEM_ACCOUNTS);
eq(new Set(numbers).size, numbers.length, "no two system accounts share a number");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
