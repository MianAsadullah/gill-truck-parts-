/**
 * Quotes and sales orders (SO): the rules.
 *
 * Status and what it means for stock:
 *
 *   QUOTE      a price offered. Reserves nothing.
 *   OPEN       confirmed. Stocked lines are added to quantityCommitted.
 *   FULFILLED  converted to an invoice. The reservation is released, because
 *              the invoice itself now takes the units off the shelf.
 *   CANCELLED  reservation released.
 *
 * `reservationDeltas` is the single place that turns a status change into
 * changes to quantityCommitted, so confirm / cancel / convert / reopen cannot
 * drift apart and leave stock committed to an order that no longer wants it.
 *
 * Pure functions; no database.
 */

import { extend, round2, round4 } from "./money";

export type OrderStatus = "QUOTE" | "OPEN" | "FULFILLED" | "CANCELLED";
export type OrderAction = "confirm" | "cancel" | "convert" | "reopen";

const NEXT: Record<OrderAction, OrderStatus> = {
  confirm: "OPEN",
  cancel: "CANCELLED",
  convert: "FULFILLED",
  reopen: "OPEN",
};

export function statusAfter(action: OrderAction): OrderStatus {
  return NEXT[action];
}

/** Why `action` is not allowed on an order in this state; null when it is. */
export function actionRefusal(
  order: { status: OrderStatus; hasInvoice: boolean },
  action: OrderAction,
): string | null {
  const { status } = order;
  switch (action) {
    case "confirm":
      return status === "QUOTE" ? null : "Only a quote can be confirmed.";
    case "cancel":
      if (status === "CANCELLED") return "This order is already cancelled.";
      if (status === "FULFILLED") {
        return order.hasInvoice
          ? "This order has been invoiced. Void the invoice instead."
          : "This order is marked fulfilled. Reopen it before cancelling.";
      }
      return null;
    case "convert":
      if (status === "FULFILLED") return "This order has already been converted.";
      if (status === "CANCELLED") return "A cancelled order cannot be invoiced.";
      return null;
    case "reopen":
      // Only the recovery case: a conversion that claimed the order but never
      // produced an invoice. An invoiced order is never reopened.
      if (status !== "FULFILLED") return "Only a fulfilled order can be reopened.";
      return order.hasInvoice ? "This order has an invoice and cannot be reopened." : null;
  }
}

export interface OrderLineQty {
  productId: string;
  /** Only stocked parts are ever reserved. */
  isStocked: boolean;
  quantity: number;
}

const RESERVES = (s: OrderStatus) => s === "OPEN";

/**
 * Change to quantityCommitted per product when an order moves from `before`
 * to `after`. Positive reserves, negative releases. Products whose net change
 * is zero are omitted. Lines for the same part are summed.
 */
export function reservationDeltas(
  before: OrderStatus | null,
  after: OrderStatus,
  lines: OrderLineQty[],
): Map<string, number> {
  const was = before !== null && RESERVES(before);
  const is = RESERVES(after);
  const out = new Map<string, number>();
  if (was === is) return out;
  const sign = is ? 1 : -1;
  for (const l of lines) {
    if (!l.isStocked || l.quantity <= 0) continue;
    out.set(l.productId, round4((out.get(l.productId) ?? 0) + sign * l.quantity));
  }
  for (const [k, v] of out) if (v === 0) out.delete(k);
  return out;
}

/**
 * Net change to quantityCommitted when an order's lines are replaced while
 * its status stays the same: the old reservation out, the new one in.
 * Parts whose reserved quantity did not change are omitted.
 */
export function editDeltas(
  status: OrderStatus,
  oldLines: OrderLineQty[],
  newLines: OrderLineQty[],
): Map<string, number> {
  const out = new Map<string, number>();
  if (!RESERVES(status)) return out;
  for (const [id, d] of reservationDeltas(status, "CANCELLED", oldLines)) out.set(id, d);
  for (const [id, d] of reservationDeltas(null, status, newLines)) {
    out.set(id, round4((out.get(id) ?? 0) + d));
  }
  for (const [k, v] of out) if (v === 0) out.delete(k);
  return out;
}

/** Units free to promise: on hand, less what open orders already hold. */
export function availableToPromise(onHand: number, committed: number): number {
  return round4(onHand - committed);
}

/** Lines that would promise more than is free. Informational: an order may still be taken (back-order). */
export function shortages(
  lines: { sku: string; productId: string; isStocked: boolean; quantity: number }[],
  stock: Map<string, { onHand: number; committed: number }>,
): { sku: string; wanted: number; available: number }[] {
  const wanted = new Map<string, { sku: string; qty: number }>();
  for (const l of lines) {
    if (!l.isStocked) continue;
    const cur = wanted.get(l.productId);
    wanted.set(l.productId, { sku: l.sku, qty: round4((cur?.qty ?? 0) + l.quantity) });
  }
  const out: { sku: string; wanted: number; available: number }[] = [];
  for (const [id, w] of wanted) {
    const s = stock.get(id);
    const available = s ? availableToPromise(s.onHand, s.committed) : 0;
    if (w.qty > available) out.push({ sku: w.sku, wanted: w.qty, available });
  }
  return out;
}

export function orderSubtotal(lines: { quantity: number; rate: number }[]): number {
  let total = 0;
  for (const l of lines) total = round2(total + extend(l.quantity, l.rate));
  return total;
}

/** A quote past its expiry date. Orders do not expire. */
export function isExpired(order: { status: OrderStatus; expiresOn: Date | null }, now: Date): boolean {
  if (order.status !== "QUOTE" || !order.expiresOn) return false;
  const end = new Date(order.expiresOn.getFullYear(), order.expiresOn.getMonth(), order.expiresOn.getDate() + 1);
  return now.getTime() >= end.getTime();
}
