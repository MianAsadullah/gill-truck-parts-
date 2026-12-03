/**
 * Order -> invoice input. Checked against the real invoice schema, so a
 * conversion can never build something the invoice form could not have sent.
 */
import { invoiceInputFromOrder, isoDay } from "../../src/lib/sales-order-invoice";
import { invoiceFormSchema } from "../../src/lib/validation/invoice";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

const order = {
  orderNo: "SO-00007", customerId: "c1", poNumber: "PO-9", memo: "Deliver Friday",
  lines: [
    { productId: "p1", sku: "TURBO-1", description: "Turbo", itemType: "INVENTORY" as const, quantity: 2, unitOfMeasure: "EA", rate: 900, isTaxable: true },
    { productId: "p2", sku: "FIL-2", description: "Filter", itemType: "INVENTORY" as const, quantity: 6, unitOfMeasure: "EA", rate: 12.5, isTaxable: true },
  ],
};
const opts = { today: new Date(2026, 11, 3, 23, 30), termsId: "t1", taxCodeId: "x1", repId: "u1", coreCharges: new Map([["p1", 150], ["p2", 0]]) };
const out = invoiceInputFromOrder(order, opts);

eq(isoDay(new Date(2026, 0, 5)), "2026-01-05", "zero-padded local date");
eq(out.invoiceDate, "2026-12-03", "dated today in local time, even late at night");
eq(out.lines.map((l) => l.lineNo), [1, 2, 3], "line numbers are sequential with the core line included");
eq(out.lines.map((l) => l.sku), ["TURBO-1", null, "FIL-2"], "core line sits directly under its part");
eq(
  { q: out.lines[1].quantity, r: out.lines[1].rate, t: out.lines[1].isTaxable, c: out.lines[1].isCoreCharge, f: out.lines[1].coreForProductId, m: out.lines[1].isManual, i: out.lines[1].itemType },
  { q: 2, r: 150, t: false, c: true, f: "p1", m: true, i: "OTHER_CHARGE" },
  "core deposit: same quantity, current charge, untaxed, tied to the part",
);
eq(out.lines.filter((l) => l.isCoreCharge).length, 1, "no core line for a part without a core charge");
eq(out.lines.every((l) => l.override === null), true, "a conversion never carries a price override");
eq(out.postToLedger, true, "posts like any counter invoice");
eq(out.memo, "From sales order SO-00007 — Deliver Friday", "memo records where it came from");
eq([out.termsId, out.taxCodeId, out.repId, out.poNumber, out.customerId], ["t1", "x1", "u1", "PO-9", "c1"], "header carried across");

const parsed = invoiceFormSchema.safeParse(out);
eq(parsed.success, true, "passes the real invoice schema" + (parsed.success ? "" : " " + JSON.stringify(parsed.error.issues)));

{
  const long = invoiceInputFromOrder({ ...order, memo: "x".repeat(600) }, opts);
  eq((long.memo ?? "").length, 500, "memo is cut to the invoice limit");
  eq(invoiceFormSchema.safeParse(long).success, true, "and still validates");
  const bare = invoiceInputFromOrder({ ...order, memo: null, poNumber: null }, { ...opts, coreCharges: new Map() });
  eq(bare.memo, "From sales order SO-00007", "no memo, no dangling dash");
  eq(bare.lines.length, 2, "no cores at all");
  eq(invoiceFormSchema.safeParse(bare).success, true, "bare order validates");
}

console.log(`sales-order-invoice: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
