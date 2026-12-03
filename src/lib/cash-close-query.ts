import "server-only";

import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { dayBounds, summarizeTenders, type Tender, type TenderTotal } from "@/lib/cash-close";

/**
 * Database side of the cash close: what the system says was taken on a day.
 *
 * "A day" is the server's local calendar day. That is a known simplification:
 * a payment taken at 11pm Atlantic time on a server running in UTC falls on
 * the next day. If the host is not set to the shop's time zone (TZ), the
 * totals will be right for the wrong 24 hours, so deployment should set TZ.
 */

/** "YYYY-MM-DD" -> its parts, or null if it is not a real calendar date. */
export function parseDayKey(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(y, m - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
    return null;
  }
  return { y, m, d };
}

export async function tendersForDay(dayKey: string): Promise<TenderTotal[] | null> {
  const parts = parseDayKey(dayKey);
  if (!parts) return null;
  const { start, end } = dayBounds(new Date(parts.y, parts.m - 1, parts.d));

  const payments = await prisma.customerPayment.findMany({
    where: { paymentDate: { gte: start, lt: end } },
    select: { method: true, amount: true },
  });

  return summarizeTenders(
    payments.map((p) => ({ method: p.method as Tender, amount: num(p.amount) })),
  );
}
