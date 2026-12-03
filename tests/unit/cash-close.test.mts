/**
 * End-of-day cash close arithmetic.
 *
 * The cases that matter at a drawer: cents that floating point mishandles
 * (twenty dimes), a short drawer being reported as negative, tenders with
 * no activity still appearing, and a day that cannot be closed twice.
 */

import {
  summarizeTenders,
  expectedCash,
  cashVariance,
  countedFromDenominations,
  dayBounds,
  closeRefusals,
  cardSettlementVariance,
  TENDER_ORDER,
} from "../../src/lib/cash-close";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

/* tenders */
{
  const t = summarizeTenders([
    { method: "CASH", amount: 10.1 },
    { method: "CASH", amount: 20.2 },
    { method: "CREDIT_CARD", amount: 99.99 },
  ]);
  eq(t.map((x) => x.method), TENDER_ORDER, "every tender listed in a stable order");
  eq(t[0], { method: "CASH", count: 2, total: 30.3 }, "0.1 + 0.2 style cents add exactly");
  eq(t.find((x) => x.method === "CHECK"), { method: "CHECK", count: 0, total: 0 }, "idle tender is zero, not missing");
  eq(t.find((x) => x.method === "CREDIT_CARD")?.total, 99.99, "card total");
}
eq(summarizeTenders([]).every((x) => x.total === 0 && x.count === 0), true, "no payments = all zero");

/* expected cash */
eq(expectedCash({ openingFloat: 200, cashReceived: 1234.56, paidOut: 34.5 }), 1400.06, "float + received - paid out");
eq(expectedCash({ openingFloat: 0, cashReceived: 0, paidOut: 0 }), 0, "empty day");

/* variance */
eq(cashVariance(1400.06, 1400.06), { amount: 0, status: "BALANCED" }, "balanced");
eq(cashVariance(1400.06, 1395.06), { amount: -5, status: "SHORT" }, "short is negative");
eq(cashVariance(100, 100.01), { amount: 0.01, status: "OVER" }, "one cent over is still over");
eq(cashVariance(0.3, 0.1 + 0.2), { amount: 0, status: "BALANCED" }, "float noise does not create a variance");

/* denominations */
eq(countedFromDenominations({ "20": 3, "5": 2, "1": 4 }), 74, "bills");
eq(countedFromDenominations({ "0.1": 20 }), 2, "twenty dimes is exactly 2.00");
eq(countedFromDenominations({ "100": 1, "0.25": 3, "0.05": 1 }), 100.8, "mixed bills and coins");
eq(countedFromDenominations({}), 0, "empty count");
{
  let threw = false;
  try { countedFromDenominations({ "20": -1 }); } catch { threw = true; }
  eq(threw, true, "negative count is refused");
  threw = false;
  try { countedFromDenominations({ "20": Number.NaN }); } catch { threw = true; }
  eq(threw, true, "NaN count is refused");
}

/* day bounds are half-open and exactly one day */
{
  const { start, end } = dayBounds(new Date(2026, 11, 3, 15, 30));
  eq([start.getHours(), start.getMinutes()], [0, 0], "start is local midnight");
  eq(end.getDate(), 4, "end is the next local midnight");
  eq(new Date(2026, 11, 3, 23, 59, 59) < end, true, "last second of the day is inside");
  eq(new Date(2026, 11, 4, 0, 0, 0) < end, false, "next midnight is outside (half-open)");
  eq(dayBounds(new Date(2026, 11, 31, 10)).end.getFullYear(), 2027, "rolls over the year");
}

/* refusals */
eq(closeRefusals({ alreadyClosed: false, openingFloat: 100, paidOut: 0, counted: 500, isFuture: false }), [], "clean close");
eq(closeRefusals({ alreadyClosed: true, openingFloat: 100, paidOut: 0, counted: 500, isFuture: false }), ["That day has already been closed."], "no double close");
eq(closeRefusals({ alreadyClosed: false, openingFloat: 0, paidOut: 0, counted: 0, isFuture: true }), ["A day cannot be closed before it has happened."], "no future close");
eq(closeRefusals({ alreadyClosed: false, openingFloat: -1, paidOut: -2, counted: -3, isFuture: false }).length, 3, "all negative inputs reported together");

/* card settlement */
eq(cardSettlementVariance(540.25, 540.25), { amount: 0, status: "BALANCED" }, "terminal batch matches recorded card payments");
eq(cardSettlementVariance(540.25, 500.25), { amount: -40, status: "SHORT" }, "terminal settled less than recorded");
eq(cardSettlementVariance(540.25, 600), { amount: 59.75, status: "OVER" }, "a card was run but not recorded");
eq(cardSettlementVariance(0, 0), { amount: 0, status: "BALANCED" }, "no card sales");
eq(closeRefusals({ alreadyClosed: false, openingFloat: 0, paidOut: 0, counted: 0, isFuture: false, cardSettled: -1 }), ["The card batch total must be zero or more."], "negative batch total refused");
eq(closeRefusals({ alreadyClosed: false, openingFloat: 0, paidOut: 0, counted: 0, isFuture: false, cardSettled: null }), [], "batch total is optional");
eq(closeRefusals({ alreadyClosed: false, openingFloat: 0, paidOut: 0, counted: 0, isFuture: false, cardSettled: Number.NaN }).length, 1, "NaN batch total refused");

console.log(`cash-close: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
