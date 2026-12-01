/**
 * Credit-memo arithmetic.
 *
 * The case worth protecting: a scrapped warranty return credits the
 * customer but must NOT reverse cost of goods sold, because the part is in
 * a skip, not on the shelf. A blind mirror of the invoice gets that wrong
 * and quietly overstates inventory.
 */
import {
  computeCreditTotals,
  buildCreditMemoJournalLines,
  creditLineAmount,
  coreUnitsOutstanding,
  CreditMemoError,
} from "../../src/lib/credit-math";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/* ── line amounts ──────────────────────────────────────────────────── */
eq(creditLineAmount({ itemType: "INVENTORY", quantity: 3, rate: 150 }), 450, "3 x 150");
eq(creditLineAmount({ itemType: "INVENTORY", quantity: 1, rate: 0.1 + 0.2 }), 0.3, "float safe");

/* ── restock drives COGS reversal ──────────────────────────────────── */
const restocked = computeCreditTotals(
  [{ itemType: "INVENTORY", quantity: 2, rate: 100, unitCost: 60, restock: true }],
  0,
);
eq(restocked.costTotal, 120, "restocked line reverses COGS");

const scrapped = computeCreditTotals(
  [{ itemType: "INVENTORY", quantity: 2, rate: 100, unitCost: 60, restock: false }],
  0,
);
eq(scrapped.costTotal, 0, "scrapped line reverses NO COGS");
eq(scrapped.subtotal, 200, "scrapped line still credits the customer");

/* ── revenue is split the way the invoice split it ─────────────────── */
const mixed = computeCreditTotals(
  [
    { itemType: "INVENTORY", quantity: 1, rate: 200, unitCost: 120, restock: true },
    { itemType: "SERVICE", quantity: 2, rate: 95 },
    { itemType: "OTHER_CHARGE", quantity: 1, rate: 40 },
    { itemType: "OTHER_CHARGE", quantity: 1, rate: 75, isCoreReturn: true },
  ],
  0.0825,
);
eq(mixed.partsCredit, 200, "parts bucket");
eq(mixed.serviceCredit, 190, "service bucket");
eq(mixed.otherCredit, 40, "other bucket excludes the core");
eq(mixed.coreCredit, 75, "core bucket");
eq(mixed.subtotal, 505, "subtotal");
eq(mixed.taxTotal, 41.66, "tax at 8.25%");
eq(mixed.total, 546.66, "total");
eq(mixed.costTotal, 120, "cost reversed for the restocked part only");

/* ── non-taxable lines stay out of the tax base ────────────────────── */
const exempt = computeCreditTotals(
  [
    { itemType: "INVENTORY", quantity: 1, rate: 100, isTaxable: true },
    { itemType: "SERVICE", quantity: 1, rate: 100, isTaxable: false },
  ],
  0.1,
);
eq(exempt.taxableBase, 100, "only taxable lines are taxed");
eq(exempt.taxTotal, 10, "tax on the taxable base");
eq(exempt.total, 210, "total includes both lines");

/* ── the posting balances, and lands in the right accounts ─────────── */
const lines = buildCreditMemoJournalLines({
  customerId: "c1",
  creditMemoNo: "CM-00001",
  total: mixed.total,
  partsCredit: mixed.partsCredit,
  serviceCredit: mixed.serviceCredit,
  otherCredit: mixed.otherCredit,
  coreCredit: mixed.coreCredit,
  taxTotal: mixed.taxTotal,
  costRestocked: mixed.costTotal,
});
const dr = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
const cr = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
ok(Math.abs(dr - cr) < 0.005, "entry balances (" + dr.toFixed(2) + " / " + cr.toFixed(2) + ")");

const by = (n: string) => lines.filter((l) => l.accountNumber === n);
eq(by("1200")[0]?.credit, 546.66, "A/R credited by the total");
eq(by("4000")[0]?.debit, 200, "4000 Parts Sales debited");
eq(by("4100")[0]?.debit, 190, "4100 Service debited");
eq(by("4200")[0]?.debit, 40, "4200 Freight debited");
eq(by("4300")[0]?.debit, 75, "4300 Core Charge Income debited, NOT freight");
eq(by("2200")[0]?.debit, 41.66, "2200 Sales Tax Payable debited");
eq(by("1300")[0]?.debit, 120, "1300 Inventory debited");
eq(by("5000")[0]?.credit, 120, "5000 COGS credited");

/* ── a scrapped-only credit touches no inventory account ───────────── */
const scrapLines = buildCreditMemoJournalLines({
  customerId: "c1", creditMemoNo: "CM-2", total: 200,
  partsCredit: 200, serviceCredit: 0, otherCredit: 0, coreCredit: 0,
  taxTotal: 0, costRestocked: 0,
});
ok(scrapLines.every((l) => l.accountNumber !== "1300"), "scrapped credit never touches inventory");
ok(scrapLines.every((l) => l.accountNumber !== "5000"), "scrapped credit never touches COGS");

/* ── an unbalanced call is refused rather than posted ──────────────── */
try {
  buildCreditMemoJournalLines({
    customerId: "c1", creditMemoNo: "CM-3",
    total: 999, // deliberately wrong against the buckets
    partsCredit: 100, serviceCredit: 0, otherCredit: 0, coreCredit: 0,
    taxTotal: 0, costRestocked: 0,
  });
  fail++; console.log("FAIL unbalanced posting was accepted");
} catch (e) {
  ok(e instanceof CreditMemoError, "an unbalanced posting is refused");
}

/* ── core outstanding ──────────────────────────────────────────────── */
eq(coreUnitsOutstanding({ quantity: 4, quantityReturned: 1, status: "OUTSTANDING" }), 3, "3 cores still out");
eq(coreUnitsOutstanding({ quantity: 4, quantityReturned: 4, status: "RETURNED" }), 0, "returned deposit owes nothing");
eq(coreUnitsOutstanding({ quantity: 4, quantityReturned: 0, status: "WAIVED" }), 0, "waived deposit owes nothing");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
