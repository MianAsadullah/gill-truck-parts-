/**
 * Straight-line depreciation.
 *
 * Most of this file is the rounding trap. Monthly depreciation almost never
 * divides into whole cents, so a schedule built by repeating one figure
 * overshoots — and depreciating an asset by more than it cost leaves a
 * credit balance on an asset account while the trial balance goes on
 * balancing. The total is the fact; the instalments are derived from it.
 */
import {
  depreciableBase,
  monthlyAmount,
  scheduleFor,
  periodsElapsed,
  periodKeyOf,
  periodStart,
  periodEnd,
  depreciationDue,
  bookValue,
  isFullyDepreciated,
  disposalOf,
} from "../../src/lib/depreciation";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };
const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);

/* ── the depreciable base ─────────────────────────────────────────── */
eq(depreciableBase({ cost: 10000, salvage: 0 }), 10000, "no salvage, all of it");
eq(depreciableBase({ cost: 10000, salvage: 1000 }), 9000, "salvage comes off");
eq(depreciableBase({ cost: 1000, salvage: 1000 }), 0, "salvage equal to cost leaves nothing");
eq(depreciableBase({ cost: 1000, salvage: 1500 }), 0,
  "salvage above cost is floored at nil, not negative");

/* ── THE ROUNDING TRAP ────────────────────────────────────────────── */
/*
 * 10,000 over 36 months is 277.777… a month. Thirty-six months of 277.78
 * is 10,000.08 — the asset depreciated by more than it cost.
 */
{
  const spec = { cost: 10000, salvage: 0, lifeMonths: 36, inServiceOn: d(2026, 1, 15) };
  eq(monthlyAmount(spec), 277.78, "the regular monthly figure rounds to 277.78");
  const s = scheduleFor(spec);
  eq(s.length, 36, "thirty-six periods");
  eq(s[0].amount, 277.78, "the first month is the regular figure");
  eq(s[34].amount, 277.78, "so is the thirty-fifth");
  eq(s[35].amount, 277.7, "but the LAST month trues up to 277.70");
  eq(s[35].accumulated, 10000,
    "so the total is exactly 10,000.00 — not the 10,000.08 that repeating would give");
  eq(s[35].bookValue, 0, "and the asset ends at nil book value");
  /* The naive total, for contrast. */
  ok(Math.abs(277.78 * 36 - 10000) > 0.005,
    "repeating the monthly figure would overshoot, which is what this guards against");
}

/* A base that divides cleanly needs no true-up. */
{
  const s = scheduleFor({ cost: 1200, salvage: 0, lifeMonths: 12, inServiceOn: d(2026, 1, 1) });
  eq(s.every((p) => p.amount === 100), true, "1,200 over 12 months is 100.00 every month");
  eq(s[11].accumulated, 1200, "and totals exactly");
}

/* Salvage participates in the true-up too. */
{
  const s = scheduleFor({ cost: 5000, salvage: 500, lifeMonths: 7, inServiceOn: d(2026, 3, 1) });
  eq(s[s.length - 1].accumulated, 4500, "4,500 of base is fully depreciated");
  eq(s[s.length - 1].bookValue, 500, "leaving exactly the salvage value");
  const total = s.reduce((a, p) => Math.round(a * 100 + p.amount * 100) / 100, 0);
  eq(total, 4500, "and the instalments sum to the base to the cent");
}

/* A one-cent asset over three months: the pathological case. */
{
  const s = scheduleFor({ cost: 0.01, salvage: 0, lifeMonths: 3, inServiceOn: d(2026, 1, 1) });
  eq(s.map((p) => p.amount), [0, 0, 0.01],
    "a single cent cannot be split three ways, so it all lands in the final month");
  eq(s[2].accumulated, 0.01, "and the total is still exactly one cent");
}

/* Degenerate specs produce no schedule rather than dividing by zero. */
eq(scheduleFor({ cost: 1000, salvage: 0, lifeMonths: 0, inServiceOn: d(2026, 1, 1) }), [],
  "a zero life has no schedule");
eq(scheduleFor({ cost: 0, salvage: 0, lifeMonths: 12, inServiceOn: d(2026, 1, 1) }), [],
  "nor does a zero-cost asset");
eq(monthlyAmount({ cost: 1000, salvage: 0, lifeMonths: 0, inServiceOn: d(2026, 1, 1) }), 0,
  "and the monthly figure is nil rather than Infinity");

/* Accumulated never exceeds the base, period by period. */
{
  const spec = { cost: 999.99, salvage: 0, lifeMonths: 7, inServiceOn: d(2026, 1, 1) };
  const s = scheduleFor(spec);
  ok(s.every((p) => p.accumulated <= 999.99 + 0.0001),
    "no period ever accumulates past the base");
  ok(s.every((p) => p.bookValue >= -0.0001), "and book value never goes negative");
  eq(s[6].accumulated, 999.99, "the last period lands exactly on it");
}

/* ── periods and the in-service convention ───────────────────────── */
{
  const spec = { cost: 3600, salvage: 0, lifeMonths: 36, inServiceOn: d(2026, 3, 20) };
  eq(periodsElapsed(spec, d(2026, 3, 31)), 1,
    "an asset bought on 20 March depreciates for the WHOLE of March — a full month in service");
  eq(periodsElapsed(spec, d(2026, 3, 20)), 1, "the day it arrives is already period 1");
  eq(periodsElapsed(spec, d(2026, 4, 1)), 2, "April is period 2");
  eq(periodsElapsed(spec, d(2026, 2, 28)), 0, "the month before it arrived is period 0");
  eq(periodsElapsed(spec, d(2029, 2, 28)), 36, "three years later, all 36");
  eq(periodsElapsed(spec, d(2035, 1, 1)), 36, "and nine years later still 36, not 106");
}
eq(periodKeyOf(d(2026, 3, 31)), "2026-03", "the period key is the month");
eq(periodKeyOf(d(2026, 12, 1)), "2026-12", "zero-padded, and December is 12");
{
  const spec = { inServiceOn: d(2026, 11, 20) };
  eq(periodKeyOf(periodEnd(spec, 1)), "2026-11", "period 1 ends in the in-service month");
  eq(periodKeyOf(periodEnd(spec, 3)), "2027-01", "period 3 rolls into the next year");
  eq(periodEnd(spec, 1).getDate(), 30, "and it ends on the last day of November");
  eq(periodEnd({ inServiceOn: d(2028, 2, 10) }, 1).getDate(), 29,
    "February in a leap year ends on the 29th");
  eq(periodStart(spec, 1).getDate(), 1, "a period starts on the first");
}

/* ── what is due, including catch-up ─────────────────────────────── */
{
  const spec = { cost: 3600, salvage: 0, lifeMonths: 36, inServiceOn: d(2026, 1, 1) };
  eq(depreciationDue(spec, 0, d(2026, 1, 31)), 100, "one month in, 100 is due");
  eq(depreciationDue(spec, 100, d(2026, 1, 31)), 0, "once posted, nothing more for that month");
  /* Three months missed: the run catches up rather than taking three months
   * to come right. */
  eq(depreciationDue(spec, 0, d(2026, 3, 31)), 300,
    "an asset entered three months late is caught up in one posting");
  eq(depreciationDue(spec, 100, d(2026, 3, 31)), 200, "net of what was already posted");
  eq(depreciationDue(spec, 0, d(2025, 12, 31)), 0, "nothing is due before it was in service");
  eq(depreciationDue(spec, 3600, d(2030, 1, 1)), 0, "a fully depreciated asset owes nothing");
  eq(depreciationDue(spec, 0, d(2030, 1, 1)), 3600, "and never more than the base");
  eq(depreciationDue(spec, 4000, d(2030, 1, 1)), 0,
    "over-posted is floored at nil, not refunded as a credit");
}
/* The catch-up respects the final period's true-up. */
{
  const spec = { cost: 10000, salvage: 0, lifeMonths: 36, inServiceOn: d(2026, 1, 1) };
  eq(depreciationDue(spec, 0, d(2028, 12, 31)), 10000,
    "catching up the whole life gives exactly the base, true-up included");
}

/* ── book value and completion ───────────────────────────────────── */
eq(bookValue({ cost: 10000 }, 2500), 7500, "cost less accumulated");
eq(bookValue({ cost: 10000 }, 10000), 0, "fully depreciated is nil");
ok(isFullyDepreciated({ cost: 1000, salvage: 100, lifeMonths: 9, inServiceOn: d(2026, 1, 1) }, 900),
  "accumulating the base means fully depreciated");
ok(!isFullyDepreciated({ cost: 1000, salvage: 100, lifeMonths: 9, inServiceOn: d(2026, 1, 1) }, 899.99),
  "a cent short is not");

/* ── disposal ─────────────────────────────────────────────────────── */
/*
 * The mistake this replaces: "credit the asset, debit the bank" loses the
 * accumulated depreciation and overstates the loss by everything already
 * expensed.
 */
{
  const r = disposalOf({ cost: 10000 }, 7500, 3000);
  eq(r.bookValue, 2500, "book value is cost less accumulated");
  eq(r.gainOrLoss, 500, "selling for 3,000 against a 2,500 book value is a 500 gain");
  eq(r.cost, 10000, "the full cost comes off the asset account");
  eq(r.accumulated, 7500, "and the accumulated depreciation comes off too");
}
{
  const r = disposalOf({ cost: 10000 }, 7500, 1000);
  eq(r.gainOrLoss, -1500, "selling for 1,000 is a 1,500 loss");
}
{
  const r = disposalOf({ cost: 10000 }, 10000, 0);
  eq(r.bookValue, 0, "a fully depreciated asset has no book value");
  eq(r.gainOrLoss, 0, "so scrapping it for nothing is neither a gain nor a loss");
}
{
  const r = disposalOf({ cost: 10000 }, 10000, 250);
  eq(r.gainOrLoss, 250, "and any scrap proceeds are pure gain");
}
{
  const r = disposalOf({ cost: 0.03 }, 0.01, 0.01);
  eq(r.gainOrLoss, -0.01, "cents behave");
}

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail > 0) process.exit(1);
