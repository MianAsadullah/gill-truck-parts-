/**
 * Sales order rules. The property that matters most: across any legal path
 * through the statuses, stock committed by an order nets to exactly what an
 * OPEN order holds and to zero in every other state.
 */
import {
  actionRefusal, statusAfter, reservationDeltas, editDeltas, availableToPromise, shortages, orderSubtotal, isExpired,
  type OrderStatus, type OrderAction,
} from "../../src/lib/sales-order";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const obj = (m: Map<string, number>) => Object.fromEntries(m);

/* transitions */
const allowed = (status: OrderStatus, hasInvoice: boolean, a: OrderAction) => actionRefusal({ status, hasInvoice }, a) === null;
eq(allowed("QUOTE", false, "confirm"), true, "quote can be confirmed");
eq(allowed("OPEN", false, "confirm"), false, "open order cannot be confirmed again");
eq(allowed("QUOTE", false, "cancel"), true, "quote can be cancelled");
eq(allowed("OPEN", false, "cancel"), true, "order can be cancelled");
eq(allowed("CANCELLED", false, "cancel"), false, "no double cancel");
eq(actionRefusal({ status: "FULFILLED", hasInvoice: true }, "cancel"), "This order has been invoiced. Void the invoice instead.", "invoiced order points at the invoice");
eq(allowed("QUOTE", false, "convert"), true, "a quote can be invoiced directly");
eq(allowed("OPEN", false, "convert"), true, "an order can be invoiced");
eq(allowed("FULFILLED", true, "convert"), false, "no second invoice from one order");
eq(allowed("FULFILLED", false, "convert"), false, "not even when the first conversion was interrupted");
eq(allowed("CANCELLED", false, "convert"), false, "cancelled cannot be invoiced");
eq(allowed("FULFILLED", false, "reopen"), true, "interrupted conversion can be reopened");
eq(allowed("FULFILLED", true, "reopen"), false, "invoiced order cannot be reopened");
eq(allowed("OPEN", false, "reopen"), false, "reopen is only for fulfilled");
eq([statusAfter("confirm"), statusAfter("cancel"), statusAfter("convert"), statusAfter("reopen")], ["OPEN", "CANCELLED", "FULFILLED", "OPEN"], "resulting statuses");

/* reservations */
const lines = [
  { productId: "A", isStocked: true, quantity: 2 },
  { productId: "B", isStocked: true, quantity: 1.5 },
  { productId: "A", isStocked: true, quantity: 3 },
  { productId: "S", isStocked: false, quantity: 4 },
];
eq(obj(reservationDeltas(null, "QUOTE", lines)), {}, "a new quote reserves nothing");
eq(obj(reservationDeltas(null, "OPEN", lines)), { A: 5, B: 1.5 }, "a new order reserves; same part summed; non-stock ignored");
eq(obj(reservationDeltas("QUOTE", "OPEN", lines)), { A: 5, B: 1.5 }, "confirm reserves");
eq(obj(reservationDeltas("OPEN", "CANCELLED", lines)), { A: -5, B: -1.5 }, "cancel releases");
eq(obj(reservationDeltas("OPEN", "FULFILLED", lines)), { A: -5, B: -1.5 }, "convert releases");
eq(obj(reservationDeltas("QUOTE", "CANCELLED", lines)), {}, "cancelling a quote releases nothing");
eq(obj(reservationDeltas("QUOTE", "FULFILLED", lines)), {}, "converting a quote releases nothing");
eq(obj(reservationDeltas("FULFILLED", "OPEN", lines)), { A: 5, B: 1.5 }, "reopen reserves again");
eq(obj(reservationDeltas("OPEN", "OPEN", lines)), {}, "no change, no delta");

/* invariant over every legal path up to 5 steps */
{
  const actions: OrderAction[] = ["confirm", "cancel", "convert", "reopen"];
  let bad = 0, paths = 0;
  const walk = (status: OrderStatus, committed: number, depth: number) => {
    const expected = status === "OPEN" ? 5 : 0;
    if (committed !== expected) bad++;
    if (depth === 0) return;
    for (const a of actions) {
      // hasInvoice=false throughout: the path that keeps reopen reachable
      if (actionRefusal({ status, hasInvoice: false }, a)) continue;
      const next = statusAfter(a);
      const d = reservationDeltas(status, next, [{ productId: "A", isStocked: true, quantity: 5 }]).get("A") ?? 0;
      paths++;
      walk(next, committed + d, depth - 1);
    }
  };
  for (const start of ["QUOTE", "OPEN"] as OrderStatus[]) {
    const d0 = reservationDeltas(null, start, [{ productId: "A", isStocked: true, quantity: 5 }]).get("A") ?? 0;
    walk(start, d0, 5);
  }
  eq(bad, 0, "committed stock is 5 while OPEN and 0 otherwise, on every legal path");
  eq(paths > 20, true, "the walk actually explored paths (" + paths + ")");
}

/* editing */
{
  const L = (productId: string, quantity: number, isStocked = true) => ({ productId, isStocked, quantity });
  eq(obj(editDeltas("QUOTE", [L("A", 5)], [L("A", 9)])), {}, "editing a quote never touches reservations");
  eq(obj(editDeltas("OPEN", [L("A", 5), L("B", 2)], [L("A", 5), L("B", 2)])), {}, "unchanged lines: no change");
  eq(obj(editDeltas("OPEN", [L("A", 5)], [L("A", 8)])), { A: 3 }, "quantity raised: reserve the difference");
  eq(obj(editDeltas("OPEN", [L("A", 5)], [L("A", 1.5)])), { A: -3.5 }, "quantity lowered: release the difference");
  eq(obj(editDeltas("OPEN", [L("A", 5)], [L("B", 2)])), { A: -5, B: 2 }, "part swapped: release one, reserve the other");
  eq(obj(editDeltas("OPEN", [L("A", 2), L("A", 3)], [L("A", 5)])), {}, "two lines merged into one of the same total");
  eq(obj(editDeltas("OPEN", [L("A", 5)], [L("A", 5), L("S", 9, false)])), {}, "adding a non-stock line reserves nothing");
}

/* availability */
eq(availableToPromise(10, 4), 6, "on hand less committed");
eq(availableToPromise(0.3, 0.1), 0.2, "no float dust");
{
  const stock = new Map([["A", { onHand: 10, committed: 6 }], ["B", { onHand: 1, committed: 0 }]]);
  const s = shortages(
    [
      { sku: "A", productId: "A", isStocked: true, quantity: 3 },
      { sku: "A", productId: "A", isStocked: true, quantity: 2 },
      { sku: "B", productId: "B", isStocked: true, quantity: 1 },
      { sku: "LAB", productId: "L", isStocked: false, quantity: 99 },
      { sku: "X", productId: "X", isStocked: true, quantity: 1 },
    ],
    stock,
  );
  eq(s, [{ sku: "A", wanted: 5, available: 4 }, { sku: "X", wanted: 1, available: 0 }], "split lines are summed; exact fit is fine; unknown part has none");
}

/* totals */
eq(orderSubtotal([{ quantity: 3, rate: 19.99 }, { quantity: 2.5, rate: 0.1 }]), 60.22, "subtotal rounds per line like an invoice");
eq(orderSubtotal([]), 0, "empty");

/* expiry */
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);
eq(isExpired({ status: "QUOTE", expiresOn: d(2026, 12, 10) }, d(2026, 12, 10, 23)), false, "valid through its last day");
eq(isExpired({ status: "QUOTE", expiresOn: d(2026, 12, 10) }, d(2026, 12, 11, 0)), true, "expired the next day");
eq(isExpired({ status: "OPEN", expiresOn: d(2026, 1, 1) }, d(2026, 12, 11)), false, "a confirmed order does not expire");
eq(isExpired({ status: "QUOTE", expiresOn: null }, d(2026, 12, 11)), false, "no date, no expiry");

console.log(`sales-order: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
