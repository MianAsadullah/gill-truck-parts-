/**
 * Receipt copy rules. The point being protected: a second paper receipt is
 * a second refund claim, so duplicates are labelled, numbered and gated.
 */
import { receiptCopyLabel, receiptRefusal, fitLine, twoColumn } from "../../src/lib/receipt";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

eq(receiptCopyLabel(0), "ORIGINAL", "first print is the original");
eq(receiptCopyLabel(1), "DUPLICATE COPY 1", "second print is duplicate 1");
eq(receiptCopyLabel(4), "DUPLICATE COPY 4", "numbering continues");
for (const bad of [-1, 1.5, Number.NaN]) {
  let threw = false;
  try { receiptCopyLabel(bad); } catch { threw = true; }
  eq(threw, true, `rejects priorPrints=${bad}`);
}

eq(receiptRefusal({ status: "PAID", priorPrints: 0, mayReprint: false }), null, "counter may print the first receipt");
eq(receiptRefusal({ status: "OPEN", priorPrints: 0, mayReprint: false }), null, "unpaid invoice may have a first receipt");
eq(receiptRefusal({ status: "PAID", priorPrints: 1, mayReprint: false })?.includes("manager"), true, "counter cannot reprint");
eq(receiptRefusal({ status: "PAID", priorPrints: 1, mayReprint: true }), null, "manager can reprint");
eq(receiptRefusal({ status: "DRAFT", priorPrints: 0, mayReprint: true })?.includes("draft"), true, "no receipt for a draft, even for a manager");
eq(receiptRefusal({ status: "VOID", priorPrints: 0, mayReprint: true })?.includes("voided"), true, "no receipt for a void, even for a manager");

eq(fitLine("Short", 10), "Short", "short text unchanged");
eq(fitLine("A very long part description", 10), "A very lo…", "long text is ellipsized to width");
eq(fitLine("  a   b  ", 10), "a b", "whitespace is collapsed");
eq(fitLine("A very long part description", 10).length, 10, "ellipsized line is exactly width");

eq(twoColumn("Subtotal", "12.50", 20), "Subtotal       12.50", "right column is right-aligned");
eq(twoColumn("Subtotal", "12.50", 20).length, 20, "two-column line is exactly width");
eq(twoColumn("A very long description here", "99.99", 20).length, 20, "long left text is trimmed, not wrapped");
eq(twoColumn("A very long description here", "99.99", 20).endsWith("99.99"), true, "amount is never cut off");

console.log(`receipt: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
