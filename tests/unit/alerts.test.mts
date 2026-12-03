/**
 * Alert rules. Thresholds are the product here, so each boundary is pinned:
 * the exact day an invoice becomes overdue, and when stock on order silences
 * a low-stock alert.
 */
import {
  lowStockAlerts, overdueInvoiceAlerts, overdueCoreAlerts, warrantyAlerts, sortAlerts, daysBetween,
  type Alert,
} from "../../src/lib/alerts";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

const now = new Date(2026, 11, 10, 12, 0);
const daysAgo = (n: number) => new Date(2026, 11, 10 - n, 12, 0);
const stock = (over: Partial<Parameters<typeof lowStockAlerts>[0][number]>) => ({
  id: "p", sku: "S", description: "Part", onHand: 5, onOrder: 0, reorderPoint: 10, reorderQuantity: 20, ...over,
});

eq(daysBetween(daysAgo(3), now), 3, "whole days");
eq(daysBetween(now, daysAgo(3)), -3, "negative for the future");

/* stock */
eq(lowStockAlerts([stock({ reorderPoint: 0, onHand: 0 })]), [], "no reorder point = not tracked, never alerts");
eq(lowStockAlerts([stock({ onHand: 11 })]), [], "above reorder point is fine");
eq(lowStockAlerts([stock({ onHand: 10 })]).length, 1, "exactly at the reorder point alerts");
eq(lowStockAlerts([stock({ onHand: 10 })])[0].severity, "MEDIUM", "at reorder point is MEDIUM");
eq(lowStockAlerts([stock({ onHand: 0 })])[0].severity, "HIGH", "out of stock is HIGH");
eq(lowStockAlerts([stock({ onHand: -2 })])[0].severity, "HIGH", "negative stock is HIGH");
eq(lowStockAlerts([stock({ onHand: 4, onOrder: 10 })]), [], "enough on order silences the alert");
eq(lowStockAlerts([stock({ onHand: 4, onOrder: 6 })]).length, 1, "on order that only reaches the reorder point does not silence it");
eq(lowStockAlerts([stock({ onHand: 4, onOrder: 7 })]).length, 0, "one more unit on order does");

/* invoices */
const inv = (dueDaysAgo: number | null, bal = 100) => ({
  id: "i", invoiceNo: "INV-1", customer: "Acme", dueDate: dueDaysAgo === null ? null : daysAgo(dueDaysAgo), balanceDue: bal,
});
eq(overdueInvoiceAlerts([inv(0)], now), [], "due today is not overdue");
eq(overdueInvoiceAlerts([inv(1)], now)[0].title, "INV-1 is 1 day overdue", "one day overdue, singular");
eq(overdueInvoiceAlerts([inv(1)], now)[0].severity, "LOW", "1 day is LOW");
eq(overdueInvoiceAlerts([inv(30)], now)[0].severity, "LOW", "30 days is still LOW");
eq(overdueInvoiceAlerts([inv(31)], now)[0].severity, "MEDIUM", "31 days is MEDIUM");
eq(overdueInvoiceAlerts([inv(60)], now)[0].severity, "MEDIUM", "60 days is still MEDIUM");
eq(overdueInvoiceAlerts([inv(61)], now)[0].severity, "HIGH", "61 days is HIGH");
eq(overdueInvoiceAlerts([inv(null)], now), [], "no due date cannot be overdue");
eq(overdueInvoiceAlerts([inv(50, 0)], now), [], "paid up is not overdue");

/* cores */
const core = (dueDaysAgo: number | null, qty = 1) => ({
  id: "c", customer: "Acme", sku: "TURBO", dueBy: dueDaysAgo === null ? null : daysAgo(dueDaysAgo), quantityOutstanding: qty,
});
eq(overdueCoreAlerts([core(-5)], now), [], "still inside the return window");
eq(overdueCoreAlerts([core(null)], now), [], "no deadline, no alert");
eq(overdueCoreAlerts([core(10, 0)], now), [], "nothing outstanding");
eq(overdueCoreAlerts([core(10)], now)[0].severity, "MEDIUM", "recently late is MEDIUM");
eq(overdueCoreAlerts([core(31)], now)[0].severity, "HIGH", "a month late is HIGH");
eq(overdueCoreAlerts([core(3, 2)], now)[0].title, "Acme owes 2 cores (TURBO)", "plural");

/* warranty */
const claim = (status: "OPEN" | "APPROVED" | "DENIED" | "CLOSED", ageDays: number, exp = 0, got = false) => ({
  id: "w", claimNo: "WC-1", status, claimDate: daysAgo(ageDays), vendorCreditExpected: exp, vendorCreditReceived: got,
});
eq(warrantyAlerts([claim("OPEN", 13)], now), [], "open under 14 days: no alert");
eq(warrantyAlerts([claim("OPEN", 14)], now)[0].severity, "MEDIUM", "open 14 days: MEDIUM");
eq(warrantyAlerts([claim("OPEN", 28)], now)[0].severity, "HIGH", "open 28 days: HIGH");
eq(warrantyAlerts([claim("APPROVED", 40, 250)], now).length, 1, "approved, supplier credit outstanding after 30 days");
eq(warrantyAlerts([claim("APPROVED", 40, 250, true)], now), [], "credit received: no alert");
eq(warrantyAlerts([claim("APPROVED", 40, 0)], now), [], "nothing expected from the supplier: no alert");
eq(warrantyAlerts([claim("APPROVED", 29, 250)], now), [], "approved under 30 days: no alert");
eq(warrantyAlerts([claim("DENIED", 90, 250), claim("CLOSED", 90, 250)], now), [], "denied/closed claims are done");

/* ordering */
{
  const mk = (severity: Alert["severity"], ageDays: number | null): Alert => ({
    kind: "LOW_STOCK", severity, title: severity + ageDays, detail: "", href: "", ageDays,
  });
  eq(sortAlerts([mk("LOW", 90), mk("HIGH", 1), mk("MEDIUM", 5), mk("HIGH", 20), mk("HIGH", null)]).map((a) => a.title),
    ["HIGH20", "HIGH1", "HIGHnull", "MEDIUM5", "LOW90"], "severity first, then longest-standing");
}

console.log(`alerts: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
