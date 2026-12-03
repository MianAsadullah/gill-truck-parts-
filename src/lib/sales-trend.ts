/**
 * Sales over time (REP): bucketing for the sales graph.
 *
 * Buckets are whole local days, or whole weeks (Monday start) once the range
 * is long enough that daily bars stop being readable. Every bucket in the
 * range is returned, including the empty ones — a gap on a day the shop was
 * closed is information, and a chart that silently skips it draws two
 * Mondays next to each other as if no weekend had happened.
 */

import { round2 } from "./money";

export type Grain = "day" | "week";

export interface TrendBucket {
  /** Local midnight at the start of the bucket. */
  start: Date;
  label: string;
  total: number;
  count: number;
}

export const MAX_DAILY_BUCKETS = 62;
export const MAX_RANGE_DAYS = 800;

const DAY = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Monday of the week containing `d`. */
export function weekStart(d: Date): Date {
  const day = DAY(d);
  const dow = (day.getDay() + 6) % 7; // Mon=0 … Sun=6
  return addDays(day, -dow);
}

/** Whole days from `from` to `to`, inclusive of both. Uses calendar dates, so a DST change does not lose a day. */
export function daysInclusive(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000) + 1;
}

export function chooseGrain(from: Date, to: Date): Grain {
  return daysInclusive(from, to) > MAX_DAILY_BUCKETS ? "week" : "day";
}

const key = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
const label = (d: Date) => String(d.getMonth() + 1) + "/" + String(d.getDate());

export function bucketSales(
  sales: { date: Date; amount: number }[],
  from: Date,
  to: Date,
  grain: Grain = chooseGrain(from, to),
): TrendBucket[] {
  const first = DAY(from);
  const last = DAY(to);
  if (last < first) return [];
  if (daysInclusive(first, last) > MAX_RANGE_DAYS) {
    throw new Error("Choose a range of " + MAX_RANGE_DAYS + " days or less.");
  }

  const startOf = (d: Date) => (grain === "week" ? weekStart(d) : DAY(d));
  const step = grain === "week" ? 7 : 1;

  const buckets: TrendBucket[] = [];
  const index = new Map<number, TrendBucket>();
  for (let cur = startOf(first); cur <= last; cur = addDays(cur, step)) {
    const b: TrendBucket = { start: cur, label: (grain === "week" ? "wk " : "") + label(cur), total: 0, count: 0 };
    buckets.push(b);
    index.set(key(cur), b);
  }

  for (const s of sales) {
    const d = DAY(s.date);
    if (d < first || d > last) continue;
    const b = index.get(key(startOf(d)));
    if (!b) continue;
    b.total = round2(b.total + s.amount);
    b.count += 1;
  }
  return buckets;
}

/** A round number at or above `max` for the top of the axis: 1, 2 or 5 times a power of ten. */
export function niceCeiling(max: number): number {
  if (!(max > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [1, 2, 5, 10]) {
    if (m * pow >= max) return m * pow;
  }
  return 10 * pow;
}
