/**
 * Arithmetic behind the operational reports (REP): days to pay, movers,
 * open-order roll-ups, price history, and CSV export.
 *
 * Pure functions. Each report page fetches rows and hands them here, so the
 * definitions ("what counts as a slow mover", "when was an invoice paid")
 * live in one tested place rather than in JSX.
 */

import { round2, round4 } from "./money";

/* ───────────────────────────────────────────────────────────── CSV */

/**
 * One CSV cell. Besides ordinary quoting, a value that a spreadsheet would
 * read as a formula (= + - @ or a leading tab/CR) is prefixed with an
 * apostrophe. Customer names and memos are typed by people; without this, a
 * customer called "=HYPERLINK(...)" becomes a live formula in whoever opens
 * the export. Plain negative numbers are left alone.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  const isNumber = typeof value === "number" || /^-?\d+(\.\d+)?$/.test(s);
  if (!isNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) lines.push(r.map(csvCell).join(","));
  return lines.join("\r\n") + "\r\n";
}

/* ────────────────────────────────────────────────────── days to pay */

export interface PaidInvoice {
  customerId: string;
  customer: string;
  invoiceDate: Date;
  /** The date of the payment that finished paying the invoice. */
  paidDate: Date;
  total: number;
}

export interface DaysToPayRow {
  customerId: string;
  customer: string;
  invoices: number;
  /** Simple mean of days from invoice to final payment. */
  averageDays: number;
  /** Mean weighted by invoice value: a late 20,000 counts more than a late 20. */
  weightedDays: number;
  slowestDays: number;
  totalPaid: number;
}

export function calendarDays(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

/** Per customer, slowest payers first. A payment dated before its invoice counts as 0 days. */
export function daysToPay(invoices: PaidInvoice[]): DaysToPayRow[] {
  const map = new Map<string, { customer: string; days: number[]; totals: number[] }>();
  for (const inv of invoices) {
    const d = Math.max(0, calendarDays(inv.invoiceDate, inv.paidDate));
    const row = map.get(inv.customerId) ?? { customer: inv.customer, days: [], totals: [] };
    row.days.push(d);
    row.totals.push(inv.total);
    map.set(inv.customerId, row);
  }
  const out: DaysToPayRow[] = [];
  for (const [customerId, r] of map) {
    const n = r.days.length;
    const totalPaid = round2(r.totals.reduce((a, b) => a + b, 0));
    const sumDays = r.days.reduce((a, b) => a + b, 0);
    const weighted = totalPaid > 0 ? r.days.reduce((a, d, i) => a + d * r.totals[i], 0) / totalPaid : sumDays / n;
    out.push({
      customerId,
      customer: r.customer,
      invoices: n,
      averageDays: Math.round((sumDays / n) * 10) / 10,
      weightedDays: Math.round(weighted * 10) / 10,
      slowestDays: Math.max(...r.days),
      totalPaid,
    });
  }
  return out.sort((a, b) => b.weightedDays - a.weightedDays || a.customer.localeCompare(b.customer));
}

/* ─────────────────────────────────────────────────────────── movers */

export interface SoldLine {
  productId: string;
  quantity: number;
  amount: number;
}

export interface StockedPart {
  productId: string;
  sku: string;
  description: string;
  onHand: number;
}

export interface MoverRow extends StockedPart {
  unitsSold: number;
  revenue: number;
  /** Days the stock on hand would last at this period's rate; null when nothing sold. */
  daysOfStock: number | null;
}

export function movers(
  parts: StockedPart[],
  sold: SoldLine[],
  periodDays: number,
): { top: MoverRow[]; slow: MoverRow[] } {
  const agg = new Map<string, { units: number; revenue: number }>();
  for (const l of sold) {
    const a = agg.get(l.productId) ?? { units: 0, revenue: 0 };
    a.units = round4(a.units + l.quantity);
    a.revenue = round2(a.revenue + l.amount);
    agg.set(l.productId, a);
  }
  const rows: MoverRow[] = parts.map((p) => {
    const a = agg.get(p.productId) ?? { units: 0, revenue: 0 };
    const perDay = periodDays > 0 ? a.units / periodDays : 0;
    return {
      ...p,
      unitsSold: a.units,
      revenue: a.revenue,
      daysOfStock: perDay > 0 && p.onHand > 0 ? Math.round(p.onHand / perDay) : perDay > 0 ? 0 : null,
    };
  });
  const top = rows
    .filter((r) => r.unitsSold > 0)
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold || a.sku.localeCompare(b.sku));
  // Slow = money sitting on the shelf: stock on hand, and either nothing sold
  // or more than a year's cover at the current rate. Parts with no stock are
  // not "slow"; there is nothing tied up in them.
  const slow = rows
    .filter((r) => r.onHand > 0 && (r.unitsSold <= 0 || (r.daysOfStock ?? 0) > 365))
    .sort((a, b) => a.unitsSold - b.unitsSold || b.onHand - a.onHand || a.sku.localeCompare(b.sku));
  return { top, slow };
}

/* ────────────────────────────────────────────────────── open orders */

export interface OpenOrderLine {
  key: string;
  label: string;
  quantity: number;
  amount: number;
  orderNo: string;
}

export interface OpenOrderGroup {
  key: string;
  label: string;
  orders: number;
  quantity: number;
  amount: number;
}

/** Roll order lines up by any key (customer or item), largest value first. */
export function rollUpOpenOrders(lines: OpenOrderLine[]): OpenOrderGroup[] {
  const map = new Map<string, OpenOrderGroup & { seen: Set<string> }>();
  for (const l of lines) {
    const g = map.get(l.key) ?? { key: l.key, label: l.label, orders: 0, quantity: 0, amount: 0, seen: new Set<string>() };
    if (!g.seen.has(l.orderNo)) { g.seen.add(l.orderNo); g.orders += 1; }
    g.quantity = round4(g.quantity + l.quantity);
    g.amount = round2(g.amount + l.amount);
    map.set(l.key, g);
  }
  return [...map.values()]
    .map(({ seen: _seen, ...g }) => g)
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
}

/* ──────────────────────────────────────────────────── price history */

export interface AuditChangeRow {
  createdAt: Date;
  userLabel: string | null;
  changes: unknown;
}

export interface PriceChange {
  date: Date;
  field: "standardPrice" | "minimumPrice" | "standardCost";
  from: number | null;
  to: number | null;
  by: string;
}

const PRICE_FIELDS = ["standardPrice", "minimumPrice", "standardCost"] as const;

const asNumber = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Price changes recorded in the audit log for one item, newest first.
 * `includeCost` must be false for a role without inventory.view_cost: cost
 * changes are then dropped here, before anything reaches the page.
 * A change whose numeric value did not move (412 -> "412.00") is noise from
 * formatting and is left out.
 */
export function priceHistory(rows: AuditChangeRow[], includeCost: boolean): PriceChange[] {
  const out: PriceChange[] = [];
  for (const row of rows) {
    if (!row.changes || typeof row.changes !== "object" || Array.isArray(row.changes)) continue;
    const changes = row.changes as Record<string, unknown>;
    for (const field of PRICE_FIELDS) {
      if (field === "standardCost" && !includeCost) continue;
      const c = changes[field];
      if (!c || typeof c !== "object") continue;
      const from = asNumber((c as { from?: unknown }).from);
      const to = asNumber((c as { to?: unknown }).to);
      if (from === to) continue;
      out.push({ date: row.createdAt, field, from, to, by: row.userLabel ?? "unknown" });
    }
  }
  return out.sort((a, b) => b.date.getTime() - a.date.getTime());
}
