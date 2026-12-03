/**
 * Report arithmetic. Each definition a manager would argue about is pinned:
 * what "slow" means, how a big late invoice weighs, and that a cost change
 * cannot reach a role that may not see cost.
 */
import {
  csvCell, toCsv, calendarDays, daysToPay, movers, rollUpOpenOrders, priceHistory,
} from "../../src/lib/report-math";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);

/* csv */
eq(csvCell("plain"), "plain", "plain text");
eq(csvCell('a "quoted", value'), '"a ""quoted"", value"', "quotes and commas");
eq(csvCell("line1\nline2"), '"line1\nline2"', "newline quoted");
eq(csvCell(null), "", "null is empty");
eq(csvCell(-12.5), "-12.5", "a negative number stays a number");
eq(csvCell("-12.50"), "-12.50", "a numeric string stays as is");
eq(csvCell("=SUM(A1:A9)"), "'=SUM(A1:A9)", "formula is neutralised");
eq(csvCell("+1 555 0100"), "'+1 555 0100", "leading plus is neutralised");
eq(csvCell("@cmd"), "'@cmd", "leading at-sign is neutralised");
eq(csvCell("-Acme Ltd"), "'-Acme Ltd", "leading minus on text is neutralised");
eq(csvCell('=1+1,"x"'), '"\'=1+1,""x"""', "neutralised then quoted");
eq(toCsv(["a", "b"], [[1, "x,y"], [null, "=z"]]), 'a,b\r\n1,"x,y"\r\n,\'=z\r\n', "rows joined with CRLF");

/* days to pay */
eq(calendarDays(d(2026, 3, 1, 23), d(2026, 3, 2, 1)), 1, "two hours across midnight is one calendar day");
eq(calendarDays(d(2026, 3, 1), d(2026, 3, 31)), 30, "DST month still counts whole days");
{
  const rows = daysToPay([
    { customerId: "a", customer: "Acme", invoiceDate: d(2026, 1, 1), paidDate: d(2026, 1, 11), total: 100 },
    { customerId: "a", customer: "Acme", invoiceDate: d(2026, 1, 1), paidDate: d(2026, 3, 2), total: 900 },
    { customerId: "b", customer: "Beta", invoiceDate: d(2026, 1, 5), paidDate: d(2026, 1, 5), total: 50 },
    { customerId: "c", customer: "Cee", invoiceDate: d(2026, 1, 10), paidDate: d(2026, 1, 8), total: 70 },
  ]);
  eq(rows.map((r) => r.customer), ["Acme", "Beta", "Cee"], "slowest first, ties by name");
  eq(rows[0], { customerId: "a", customer: "Acme", invoices: 2, averageDays: 35, weightedDays: 55, slowestDays: 60, totalPaid: 1000 }, "simple mean 35, value-weighted 55");
  eq(rows[1].averageDays, 0, "paid the same day is 0");
  eq(rows[2].averageDays, 0, "a payment dated before the invoice is 0, not negative");
}
eq(daysToPay([]), [], "no invoices");
eq(daysToPay([{ customerId: "z", customer: "Zero", invoiceDate: d(2026, 1, 1), paidDate: d(2026, 1, 5), total: 0 }])[0].weightedDays, 4, "zero-value invoices fall back to the simple mean");

/* movers */
{
  const parts = [
    { productId: "fast", sku: "FAST", description: "", onHand: 10 },
    { productId: "slow", sku: "SLOW", description: "", onHand: 400 },
    { productId: "dead", sku: "DEAD", description: "", onHand: 7 },
    { productId: "gone", sku: "GONE", description: "", onHand: 0 },
    { productId: "sold-out", sku: "OUT", description: "", onHand: 0 },
  ];
  const sold = [
    { productId: "fast", quantity: 20, amount: 2000 }, { productId: "fast", quantity: 10, amount: 1000 },
    { productId: "slow", quantity: 3, amount: 30 },
    { productId: "sold-out", quantity: 5, amount: 9000 },
  ];
  const { top, slow } = movers(parts, sold, 30);
  eq(top.map((r) => r.sku), ["OUT", "FAST", "SLOW"], "top movers by revenue");
  eq(top[1], { productId: "fast", sku: "FAST", description: "", onHand: 10, unitsSold: 30, revenue: 3000, daysOfStock: 10 }, "10 on hand at 1 a day is 10 days");
  eq(top[0].daysOfStock, 0, "selling but none on hand: 0 days of stock");
  eq(slow.map((r) => r.sku), ["DEAD", "SLOW"], "slow = stock with no sales, or over a year of cover; no stock is not slow");
  eq(slow[1].daysOfStock, 4000, "400 on hand at 0.1 a day");
  eq(movers(parts, [], 30).top, [], "nothing sold, no top movers");
  eq(movers(parts, [], 30).slow.map((r) => r.sku), ["SLOW", "FAST", "DEAD"], "with no sales, everything in stock is slow, biggest holding first");
  eq(movers(parts, sold, 0).top[0].daysOfStock, null, "a zero-day period cannot give a rate");
}

/* open orders */
{
  const g = rollUpOpenOrders([
    { key: "c1", label: "Acme", quantity: 2, amount: 20.1, orderNo: "SO-1" },
    { key: "c1", label: "Acme", quantity: 1, amount: 10.2, orderNo: "SO-1" },
    { key: "c1", label: "Acme", quantity: 4, amount: 5, orderNo: "SO-2" },
    { key: "c2", label: "Beta", quantity: 1, amount: 500, orderNo: "SO-3" },
  ]);
  eq(g, [
    { key: "c2", label: "Beta", orders: 1, quantity: 1, amount: 500 },
    { key: "c1", label: "Acme", orders: 2, quantity: 7, amount: 35.3 },
  ], "largest value first; an order with two lines counts once; cents exact");
}

/* price history */
{
  const rows = [
    { createdAt: d(2026, 5, 1), userLabel: "Ann (AN)", changes: { standardPrice: { from: "412.0000", to: 389 }, description: { from: "a", to: "b" } } },
    { createdAt: d(2026, 6, 1), userLabel: null, changes: { minimumPrice: { from: 300, to: "320" }, standardCost: { from: 200, to: 210 } } },
    { createdAt: d(2026, 7, 1), userLabel: "Bob", changes: { standardPrice: { from: 389, to: "389.00" } } },
    { createdAt: d(2026, 8, 1), userLabel: "Bob", changes: null },
    { createdAt: d(2026, 9, 1), userLabel: "Bob", changes: ["not", "an", "object"] },
  ];
  const noCost = priceHistory(rows, false);
  eq(noCost.map((p) => [p.field, p.from, p.to, p.by]), [["minimumPrice", 300, 320, "unknown"], ["standardPrice", 412, 389, "Ann (AN)"]], "newest first; non-price fields, no-op changes and malformed rows dropped");
  eq(noCost.some((p) => p.field === "standardCost"), false, "cost changes never reach a role without cost access");
  eq(priceHistory(rows, true).filter((p) => p.field === "standardCost").length, 1, "cost change shown to a role with cost access");
}

console.log(`report-math: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
