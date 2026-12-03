/**
 * End-of-day cash close (POS).
 *
 * The counter takes payments all day in four or five tenders. Closing the day
 * means three things: total what the system says was taken per tender, count
 * the physical cash in the drawer, and record the difference. This file is
 * the arithmetic for that, kept free of the database so it can be tested.
 *
 * Two deliberate scoping choices:
 *
 *  - Only CASH has a physical count. Card and ACH totals are reported for the
 *    manager to compare against the processor settlement, but they cannot be
 *    "counted" at the drawer, so they never contribute to the variance.
 *
 *  - Expected cash is opening float + cash received. Cash paid out of the
 *    drawer (a petty-cash purchase, a cash refund) is not yet a transaction
 *    in this system, so it is captured as an explicit `paidOut` figure rather
 *    than guessed at.
 */

import { round2 } from "./money";

export type Tender = "CASH" | "CHECK" | "CREDIT_CARD" | "ACH" | "STORE_CREDIT" | "OTHER";

export const TENDER_ORDER: Tender[] = [
  "CASH",
  "CHECK",
  "CREDIT_CARD",
  "ACH",
  "STORE_CREDIT",
  "OTHER",
];

export interface TenderPayment {
  method: Tender;
  amount: number;
}

export interface TenderTotal {
  method: Tender;
  count: number;
  total: number;
}

/** Totals per tender, in a stable order, including tenders with no activity. */
export function summarizeTenders(payments: TenderPayment[]): TenderTotal[] {
  const map = new Map<Tender, TenderTotal>();
  for (const t of TENDER_ORDER) map.set(t, { method: t, count: 0, total: 0 });
  for (const p of payments) {
    const row = map.get(p.method);
    if (!row) continue;
    row.count += 1;
    row.total = round2(row.total + p.amount);
  }
  return TENDER_ORDER.map((t) => map.get(t)!);
}

/** Cash expected in the drawer at close. */
export function expectedCash(input: {
  openingFloat: number;
  cashReceived: number;
  paidOut: number;
}): number {
  return round2(input.openingFloat + input.cashReceived - input.paidOut);
}

export type VarianceStatus = "BALANCED" | "OVER" | "SHORT";

export interface Variance {
  /** counted - expected: negative means the drawer is short. */
  amount: number;
  status: VarianceStatus;
}

export function cashVariance(expected: number, counted: number): Variance {
  const amount = round2(counted - expected);
  if (amount === 0) return { amount: 0, status: "BALANCED" };
  return { amount, status: amount > 0 ? "OVER" : "SHORT" };
}

/**
 * Card settlement: the batch total on the terminal's end-of-day report
 * against the card payments recorded here. Same sign convention as cash:
 * negative means the terminal settled LESS than the system recorded (a sale
 * was recorded but the card never went through, or was voided on the
 * terminal). Positive means a card was run and never recorded.
 */
export function cardSettlementVariance(recordedCardTotal: number, terminalBatchTotal: number): Variance {
  return cashVariance(recordedCardTotal, terminalBatchTotal);
}

/** Face values, in dollars, offered on the count sheet. */
export const DENOMINATIONS = [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05] as const;

/**
 * Value of a count by denomination. Works in whole cents so that twenty
 * dimes is exactly 2.00 and not 2.0000000000000004.
 */
export function countedFromDenominations(counts: Record<string, number>): number {
  let cents = 0;
  for (const [face, qty] of Object.entries(counts)) {
    const faceCents = Math.round(Number(face) * 100);
    const n = Math.trunc(Number(qty));
    if (!Number.isFinite(faceCents) || !Number.isFinite(n) || n < 0) {
      throw new Error("Counts must be whole, non-negative numbers.");
    }
    cents += faceCents * n;
  }
  return cents / 100;
}

/** The local calendar day containing `date`, as a half-open [start, end). */
export function dayBounds(date: Date): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return { start, end };
}

/** Reasons a close cannot be recorded; empty means it can. */
export function closeRefusals(input: {
  alreadyClosed: boolean;
  openingFloat: number;
  paidOut: number;
  counted: number;
  isFuture: boolean;
  /** Terminal batch total, when one was entered. */
  cardSettled?: number | null;
}): string[] {
  const out: string[] = [];
  if (input.isFuture) out.push("A day cannot be closed before it has happened.");
  if (input.alreadyClosed) out.push("That day has already been closed.");
  if (input.openingFloat < 0) out.push("The opening float cannot be negative.");
  if (input.paidOut < 0) out.push("Cash paid out cannot be negative.");
  if (input.counted < 0) out.push("The counted cash cannot be negative.");
  if (input.cardSettled != null && (!Number.isFinite(input.cardSettled) || input.cardSettled < 0)) {
    out.push("The card batch total must be zero or more.");
  }
  return out;
}
