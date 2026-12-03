/**
 * Operational alerts (ALR): what needs attention today.
 *
 * Each rule takes plain rows and `now` and returns alerts, so the thresholds
 * are testable and there is exactly one definition of "overdue" or "low".
 * These are in-app alerts. Pushing them out as email or SMS needs a delivery
 * provider that has not been chosen yet; the rules here are what such a
 * sender would call, so choosing one later changes the delivery, not the logic.
 */

export type Severity = "HIGH" | "MEDIUM" | "LOW";
export type AlertKind = "LOW_STOCK" | "OVERDUE_INVOICE" | "OVERDUE_CORE" | "WARRANTY_FOLLOW_UP";

export interface Alert {
  kind: AlertKind;
  severity: Severity;
  title: string;
  detail: string;
  href: string;
  /** Days the condition has existed, when it has a start date. */
  ageDays: number | null;
}

const DAY_MS = 86_400_000;

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

const RANK: Record<Severity, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

/** Most urgent first; within a severity, the longest-standing first. */
export function sortAlerts(alerts: Alert[]): Alert[] {
  return [...alerts].sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || (b.ageDays ?? 0) - (a.ageDays ?? 0),
  );
}

/* ───────────────────────────────────────────────────────────── stock */

export interface StockRow {
  id: string;
  sku: string;
  description: string;
  onHand: number;
  onOrder: number;
  reorderPoint: number;
  reorderQuantity: number;
}

/**
 * A part with no reorder point set is never "low" — zero means "not
 * tracked", not "alert at zero". Stock already on order that lifts the part
 * back above its reorder point silences the alert, since ordering again
 * would double up.
 */
export function lowStockAlerts(rows: StockRow[]): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    if (r.reorderPoint <= 0) continue;
    if (r.onHand > r.reorderPoint) continue;
    const covered = r.onHand + r.onOrder > r.reorderPoint;
    if (covered) continue;
    const empty = r.onHand <= 0;
    out.push({
      kind: "LOW_STOCK",
      severity: empty ? "HIGH" : "MEDIUM",
      title: r.sku + (empty ? " is out of stock" : " is at or below its reorder point"),
      detail:
        r.description + " — " + r.onHand + " on hand, reorder point " + r.reorderPoint +
        (r.onOrder > 0 ? ", " + r.onOrder + " on order" : "") +
        (r.reorderQuantity > 0 ? ". Usual order: " + r.reorderQuantity + "." : "."),
      href: "/dashboard/items/" + r.id,
      ageDays: null,
    });
  }
  return out;
}

/* ──────────────────────────────────────────────────────── receivables */

export interface InvoiceRow {
  id: string;
  invoiceNo: string;
  customer: string;
  dueDate: Date | null;
  balanceDue: number;
}

export function overdueInvoiceAlerts(rows: InvoiceRow[], now: Date): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    if (!r.dueDate || r.balanceDue <= 0) continue;
    const days = daysBetween(r.dueDate, now);
    if (days < 1) continue;
    out.push({
      kind: "OVERDUE_INVOICE",
      severity: days > 60 ? "HIGH" : days > 30 ? "MEDIUM" : "LOW",
      title: r.invoiceNo + " is " + days + " day" + (days === 1 ? "" : "s") + " overdue",
      detail: r.customer + " owes " + r.balanceDue.toFixed(2) + ".",
      href: "/dashboard/invoices/" + r.id,
      ageDays: days,
    });
  }
  return out;
}

/* ─────────────────────────────────────────────────────────────── cores */

export interface CoreRow {
  id: string;
  customer: string;
  sku: string;
  dueBy: Date | null;
  quantityOutstanding: number;
}

/** Only cores past their return-by date; one still inside its window is not an alert. */
export function overdueCoreAlerts(rows: CoreRow[], now: Date): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    if (!r.dueBy || r.quantityOutstanding <= 0) continue;
    const days = daysBetween(r.dueBy, now);
    if (days < 1) continue;
    out.push({
      kind: "OVERDUE_CORE",
      severity: days > 30 ? "HIGH" : "MEDIUM",
      title: r.customer + " owes " + r.quantityOutstanding + " core" + (r.quantityOutstanding === 1 ? "" : "s") + " (" + r.sku + ")",
      detail: "Return was due " + days + " day" + (days === 1 ? "" : "s") + " ago.",
      href: "/dashboard/cores",
      ageDays: days,
    });
  }
  return out;
}

/* ──────────────────────────────────────────────────────────── warranty */

export interface ClaimRow {
  id: string;
  claimNo: string;
  status: "OPEN" | "APPROVED" | "DENIED" | "CLOSED";
  claimDate: Date;
  vendorCreditExpected: number;
  vendorCreditReceived: boolean;
}

export const CLAIM_OPEN_DAYS = 14;
export const SUPPLIER_CREDIT_DAYS = 30;

export function warrantyAlerts(rows: ClaimRow[], now: Date): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    const age = daysBetween(r.claimDate, now);
    if (r.status === "OPEN" && age >= CLAIM_OPEN_DAYS) {
      out.push({
        kind: "WARRANTY_FOLLOW_UP",
        severity: age >= CLAIM_OPEN_DAYS * 2 ? "HIGH" : "MEDIUM",
        title: r.claimNo + " has been awaiting a decision for " + age + " days",
        detail: "Approve or deny it so the customer is not left waiting.",
        href: "/dashboard/warranty/" + r.id,
        ageDays: age,
      });
    } else if (
      r.status === "APPROVED" && r.vendorCreditExpected > 0 && !r.vendorCreditReceived &&
      age >= SUPPLIER_CREDIT_DAYS
    ) {
      out.push({
        kind: "WARRANTY_FOLLOW_UP",
        severity: "MEDIUM",
        title: r.claimNo + ": supplier credit of " + r.vendorCreditExpected.toFixed(2) + " not received",
        detail: "Approved " + age + " days ago. Chase the supplier.",
        href: "/dashboard/warranty/" + r.id,
        ageDays: age,
      });
    }
  }
  return out;
}
