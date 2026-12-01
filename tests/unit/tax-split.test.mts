/**
 * Splitting tax across jurisdictions.
 *
 * The property that matters: the parts must sum to the tax actually
 * charged, for EVERY base — not for the examples someone thought of.
 * A cent of drift is a cent remitted to an authority that the customer
 * was never charged, and it compounds across a quarter.
 */
import { splitTax, fallbackComponent, componentsAgree } from "../../src/lib/tax-split";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/** Fresno: 6.00% state + 0.25% county + 2.00% district = 8.25%. */
const fresno = [
  { name: "California State", authority: "CDTFA", rate: 0.06 },
  { name: "Fresno County", authority: "Fresno County", rate: 0.0025 },
  { name: "Fresno District", authority: "Fresno District", rate: 0.02 },
];

const sum = (a: { amount: number }[]) =>
  Math.round(a.reduce((s, x) => s + x.amount, 0) * 100) / 100;

/* ── the headline case ────────────────────────────────────────────── */
const a = splitTax(1035, 85.39, fresno);
eq(sum(a), 85.39, "the parts sum to the tax charged");
eq(a.length, 3, "one allocation per authority");
eq(a[0].authority, "CDTFA", "the state is first");
ok(a[0].amount > a[2].amount, "the state gets the largest slice");
ok(a[1].amount < a[2].amount, "the county the smallest");

/* ── the property, over a wide range of bases ─────────────────────── */
// This is the test that matters. Any base, any rounding: the parts must
// reconstruct the whole.
let drifted = 0;
let worstBase = 0;
for (let cents = 1; cents <= 500000; cents += 7) {
  const base = cents / 100;
  const total = Math.round(base * 0.0825 * 100) / 100;
  const parts = splitTax(base, total, fresno);
  if (sum(parts) !== total) { drifted++; if (!worstBase) worstBase = base; }
}
ok(
  drifted === 0,
  "the split never drifts across ~71,000 bases (" + drifted + " drifted, first at " + worstBase + ")",
);

/* ── awkward values ───────────────────────────────────────────────── */
eq(sum(splitTax(0.01, 0, fresno)), 0, "a cent of base with no tax");
eq(sum(splitTax(100, 8.25, fresno)), 8.25, "a round hundred");
eq(sum(splitTax(0.07, 0.01, fresno)), 0.01, "one cent of tax across three authorities");

// One cent cannot be divided three ways; it must go somewhere, and to
// the authority owed most.
const onePenny = splitTax(0.07, 0.01, fresno);
eq(onePenny.filter((x) => x.amount > 0).length, 1, "a single cent lands on exactly one authority");
eq(onePenny[0].amount, 0.01, "and it is the state, which is owed most");

/* ── a credit memo passes a negative total ────────────────────────── */
const credit = splitTax(1035, -85.39, fresno);
eq(sum(credit), -85.39, "a negative total splits to a negative sum");
ok(credit.every((x) => x.amount <= 0), "every component is a credit, none a charge");

/* ── a single-component code behaves identically ──────────────────── */
const flat = splitTax(1035, 85.39, [
  { name: "CA-FRESNO", authority: "CDTFA", rate: 0.0825 },
]);
eq(flat.length, 1, "one component");
eq(flat[0].amount, 85.39, "takes the whole amount");

/* ── no components at all ─────────────────────────────────────────── */
eq(splitTax(1035, 85.39, []), [], "no components yields no allocations");

/* ── rates that sum to zero ───────────────────────────────────────── */
const zeroRates = splitTax(100, 5, [
  { name: "A", authority: "A", rate: 0 },
  { name: "B", authority: "B", rate: 0 },
]);
eq(sum(zeroRates), 5, "tax charged is never silently dropped");

/* ── the fallback for an unconfigured code ────────────────────────── */
const fb = fallbackComponent({ code: "CA-FRESNO", name: "Fresno", rate: 0.0825, agency: "CDTFA" });
eq(fb.rate, 0.0825, "the fallback carries the code's own rate");
eq(fb.authority, "CDTFA", "and its agency");
eq(
  fallbackComponent({ code: "X", name: "Nowhere", rate: 0.05, agency: null }).authority,
  "Nowhere",
  "falling back to the name when there is no agency",
);

/* ── the consistency check ────────────────────────────────────────── */
ok(componentsAgree(0.0825, fresno).agrees, "components summing to the stated rate agree");
ok(!componentsAgree(0.09, fresno).agrees, "and a mismatch is caught");
eq(componentsAgree(0.09, fresno).summed, 0.0825, "reporting what they actually sum to");

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
