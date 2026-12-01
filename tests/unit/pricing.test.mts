/**
 * The price floor.
 *
 * This is the rule the whole system was specified around: a part may not
 * be sold below its minimum price unless an authorised manager approves
 * it, and the approval is recorded. The e2e suite proves that holds
 * through the browser; these tests prove the gate itself holds for the
 * cases a browser test cannot reach cheaply — every combination of role
 * ceiling, override grant and the company-wide switch.
 *
 * `assertLinePricing` is the only server-side gate. If it lets something
 * through, it is sold.
 */

import {
  resolvePrice,
  checkLinePrice,
  assertLinePricing,
  PricingViolationError,
  PRICE_LEVEL_DISCOUNT,
  type PricingProduct,
  type OverrideGrant,
} from "../../src/lib/pricing";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/** Assert the gate REFUSES, and return the message it refused with. */
function refuses(fn: () => unknown, label: string): string {
  try {
    fn();
    fail++; console.log("FAIL " + label + " — it was ALLOWED");
    return "";
  } catch (e) {
    if (e instanceof PricingViolationError) { pass++; return e.message; }
    fail++; console.log("FAIL " + label + " — wrong error: " + String(e));
    return "";
  }
}
function allows(fn: () => unknown, label: string) {
  try { fn(); pass++; }
  catch (e) { fail++; console.log("FAIL " + label + " — it was REFUSED: " + String(e)); }
}

/** A brake drum: list 214.50, floor 178.00. */
const drum: PricingProduct = {
  id: "p1", sku: "BRK-4707", standardPrice: 214.5, minimumPrice: 178,
};

const grant = (over: Partial<OverrideGrant> = {}): OverrideGrant => ({
  approvedById: "u-mgr",
  approverRole: "MANAGER",
  maxDiscountPct: 0.25,
  reason: "Price match - competitor quote",
  ...over,
});

const base = {
  lineNo: 1,
  product: drum,
  quantity: 1,
  callerMaySellBelowMin: false,
  callerMaxDiscountPct: 0,
  overridesEnabled: true,
};

/* ══════════════════ resolvePrice: the clamp ════════════════════════ */

eq(resolvePrice(drum, null).price, 214.5, "no customer pays list");

eq(
  resolvePrice(drum, { priceLevel: "FLEET", discountPct: 0 }).price,
  Math.round(214.5 * (1 - PRICE_LEVEL_DISCOUNT.FLEET) * 100) / 100,
  "a fleet customer gets the level discount",
);

// The clamp is the point: a generous level must never pre-fill a price
// that is already below the floor, or every such sale needs an override
// nobody intended to ask for.
const deep = resolvePrice(
  { ...drum, minimumPrice: 205 },
  { priceLevel: "DEALER", discountPct: 0.5 },
);
ok(deep.price >= 205, "a deep discount is clamped UP to the floor (" + deep.price + ")");

/* ══════════════════ checkLinePrice: the three verdicts ═════════════ */

eq(checkLinePrice(drum, 214.5, 1).status, "ok", "at list: ok");
eq(checkLinePrice(drum, 178, 1).status, "ok", "exactly at the floor: ok");
eq(checkLinePrice(drum, 177.99, 1).status, "below_minimum", "a cent under: below_minimum");
eq(checkLinePrice(drum, -1, 1).status, "invalid", "a negative rate: invalid");

const at150 = checkLinePrice(drum, 150, 4);
// Measured against the FLOOR, not list — and stored to 4 decimal places,
// which is the precision a percentage is worth carrying.
ok(
  Math.abs(at150.discountPct - (178 - 150) / 178) < 0.00005,
  "discount is measured against the FLOOR, not list (" + at150.discountPct.toFixed(4) + ")",
);
ok(
  at150.discountPct === 0.1573,
  "and rounded to 4dp rather than carrying float noise",
);
ok(
  Math.abs(at150.concessionAmount - (178 - 150) * 4) < 0.005,
  "the concession is per unit x quantity (" + at150.concessionAmount + ")",
);

/* ══════════════════ the gate: at or above the floor ════════════════ */

allows(() => assertLinePricing({ ...base, rate: 214.5 }), "list price sells");
allows(() => assertLinePricing({ ...base, rate: 178 }), "exactly the floor sells");

/* ══════════════════ the gate: below the floor ══════════════════════ */

refuses(
  () => assertLinePricing({ ...base, rate: 150 }),
  "a counter user below the floor with NO override",
);

refuses(
  () => assertLinePricing({ ...base, rate: -5 }),
  "a negative rate, override or not",
);

// A manager at their own terminal needs no second signature...
allows(
  () => assertLinePricing({
    ...base, rate: 150, callerMaySellBelowMin: true, callerMaxDiscountPct: 0.25,
  }),
  "a manager selling 15.7% under their own 25% ceiling",
);

// ...but is still bound by it. This is the case that matters: it stops a
// shift manager signing off a giveaway, which is the shape most internal
// fraud takes.
const tooDeep = refuses(
  () => assertLinePricing({
    ...base, rate: 60, callerMaySellBelowMin: true, callerMaxDiscountPct: 0.25,
  }),
  "a manager 66% under their own 25% ceiling",
);
ok(/may not discount more than 25%/.test(tooDeep), "and is told the ceiling: " + tooDeep.slice(0, 60));

/* ══════════════════ the gate: with an override ═════════════════════ */

allows(
  () => assertLinePricing({ ...base, rate: 150, override: grant() }),
  "a counter sale below the floor WITH a manager's grant",
);

const overCeiling = refuses(
  () => assertLinePricing({ ...base, rate: 60, override: grant({ maxDiscountPct: 0.25 }) }),
  "a grant that exceeds the APPROVER's ceiling",
);
ok(
  /MANAGER\) may not authorize more than 25%/.test(overCeiling),
  "and names the approving role: " + overCeiling.slice(0, 70),
);

// An override with no reason is not an override: the audit row would say
// nothing, which defeats the point of recording it.
refuses(
  () => assertLinePricing({ ...base, rate: 150, override: grant({ reason: "" }) }),
  "a grant with no reason",
);
refuses(
  () => assertLinePricing({ ...base, rate: 150, override: grant({ reason: "x" }) }),
  "a grant with a token reason",
);

// An admin ceiling of 1 means "any discount", and must still work.
allows(
  () => assertLinePricing({
    ...base, rate: 1, override: grant({ approverRole: "ADMIN", maxDiscountPct: 1 }),
  }),
  "an admin grant authorises any discount",
);

/* ══════════════════ the company-wide hard switch ═══════════════════ */

// With the switch off NOTHING gets through — not a manager at their own
// terminal, not a valid grant, not an admin.
const switchedOff = refuses(
  () => assertLinePricing({ ...base, rate: 150, overridesEnabled: false }),
  "switch off: a plain below-floor sale",
);
ok(/disabled company-wide/.test(switchedOff), "and says why: " + switchedOff.slice(0, 50));

refuses(
  () => assertLinePricing({
    ...base, rate: 150, overridesEnabled: false, override: grant(),
  }),
  "switch off: even WITH a manager's grant",
);

refuses(
  () => assertLinePricing({
    ...base, rate: 150, overridesEnabled: false,
    callerMaySellBelowMin: true, callerMaxDiscountPct: 1,
  }),
  "switch off: even for a caller who may normally sell below minimum",
);

refuses(
  () => assertLinePricing({
    ...base, rate: 1, overridesEnabled: false,
    override: grant({ approverRole: "ADMIN", maxDiscountPct: 1 }),
  }),
  "switch off: even with an ADMIN grant",
);

// And the switch does not block an ordinary sale.
allows(
  () => assertLinePricing({ ...base, rate: 214.5, overridesEnabled: false }),
  "switch off: a sale at list is unaffected",
);

/* ══════════════════ a line with no product ═════════════════════════ */

// Labor and manual lines have no floor to breach.
allows(
  () => assertLinePricing({ ...base, product: null, rate: 145 }),
  "a manual labor line has no floor",
);
allows(
  () => assertLinePricing({ ...base, product: null, rate: 0 }),
  "and may even be zero (a no-charge line)",
);
refuses(
  () => assertLinePricing({ ...base, product: null, rate: -1 }),
  "but still not negative",
);

/* ══════════════════ boundary arithmetic ════════════════════════════ */

// Exactly on the ceiling must pass, not fail by a floating-point hair.
const exactlyAtCeiling = 178 * (1 - 0.25);
allows(
  () => assertLinePricing({
    ...base, rate: exactlyAtCeiling,
    callerMaySellBelowMin: true, callerMaxDiscountPct: 0.25,
  }),
  "exactly 25% under a 25% ceiling is allowed (" + exactlyAtCeiling.toFixed(2) + ")",
);

refuses(
  () => assertLinePricing({
    ...base, rate: exactlyAtCeiling - 0.01,
    callerMaySellBelowMin: true, callerMaxDiscountPct: 0.25,
  }),
  "a cent past the ceiling is refused",
);

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
