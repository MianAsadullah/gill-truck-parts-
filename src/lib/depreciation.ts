import { round2 } from "@/lib/money";

/**
 * Straight-line depreciation, and the rounding trap in the middle of it.
 *
 * A fixed asset register exists so that the monthly depreciation entry is
 * computed from something rather than remembered by someone. The General
 * Journal can post the entry; nothing until now could say what the entry
 * should be.
 *
 * THE TRAP
 * --------
 * Monthly depreciation is (cost − salvage) / life, and that almost never
 * divides into whole cents. A 10,000.00 asset over 36 months is 277.777…
 * a month. Post 277.78 thirty-six times and the asset has depreciated
 * 10,000.08 — eight cents more than it ever cost, leaving a credit balance
 * on an asset account and a trial balance that still balances perfectly.
 *
 * So the schedule is built in integer cents and the FINAL period takes the
 * remainder: thirty-five months of 277.78 and a last month of 277.70. The
 * same largest-remainder discipline the sales-tax split uses, for the same
 * reason — the total is the fact, and the instalments are derived from it.
 *
 * THE CONVENTION
 * --------------
 * A full month in the month the asset was placed in service. An asset
 * bought on 20 March depreciates for the whole of March. This is the usual
 * small-business convention and the simplest to explain to whoever asks
 * why the first month looks like all the others; the alternatives
 * (mid-month, actual days) are defensible and would be a different
 * function, not a flag on this one.
 */

export interface AssetSpec {
  cost: number;
  /** What it is expected to be worth at the end of its life. */
  salvage: number;
  /** Months of useful life. */
  lifeMonths: number;
  inServiceOn: Date;
}

/** What there is to depreciate: cost less what will be left. */
export function depreciableBase(spec: Pick<AssetSpec, "cost" | "salvage">): number {
  return Math.max(0, round2(spec.cost - spec.salvage));
}

/** Integer cents, which is what the schedule is actually built from. */
const cents = (v: number) => Math.round(v * 100);
const fromCents = (c: number) => c / 100;

export interface SchedulePeriod {
  /** 1-based. Period 1 is the month the asset was placed in service. */
  period: number;
  /** YYYY-MM, which is also the idempotency key for posting. */
  periodKey: string;
  amount: number;
  /** Accumulated depreciation at the end of this period. */
  accumulated: number;
  /** Cost less accumulated — what the balance sheet would carry. */
  bookValue: number;
}

/** The month key for a date: the unit depreciation is posted in. */
export function periodKeyOf(d: Date): string {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

/** The first day of the month `n` months after the in-service month. */
export function periodStart(spec: Pick<AssetSpec, "inServiceOn">, period: number): Date {
  const base = spec.inServiceOn;
  return new Date(base.getFullYear(), base.getMonth() + (period - 1), 1);
}

/** The last day of that month — what a posting is dated. */
export function periodEnd(spec: Pick<AssetSpec, "inServiceOn">, period: number): Date {
  const start = periodStart(spec, period);
  return new Date(start.getFullYear(), start.getMonth() + 1, 0);
}

/**
 * The whole schedule, from the first month to the last.
 *
 * Built once and in full rather than computed per month, because the last
 * period's figure depends on every one before it. A function that answers
 * "what is this month's depreciation" without knowing the position in the
 * schedule cannot get the final month right.
 */
export function scheduleFor(spec: AssetSpec): SchedulePeriod[] {
  const baseCents = cents(depreciableBase(spec));
  const life = Math.max(0, Math.floor(spec.lifeMonths));
  if (life === 0 || baseCents === 0) return [];

  const perMonth = Math.round(baseCents / life);
  const out: SchedulePeriod[] = [];
  let accumulated = 0;

  for (let period = 1; period <= life; period += 1) {
    // The last period takes whatever is left, so the total is exactly the
    // depreciable base and never a cent more.
    const amount =
      period === life ? baseCents - accumulated : Math.min(perMonth, baseCents - accumulated);
    accumulated += amount;
    const end = periodEnd(spec, period);
    out.push({
      period,
      periodKey: periodKeyOf(end),
      amount: fromCents(amount),
      accumulated: fromCents(accumulated),
      bookValue: round2(spec.cost - fromCents(accumulated)),
    });
  }
  return out;
}

/** The regular monthly figure, before the final period's true-up. */
export function monthlyAmount(spec: AssetSpec): number {
  const baseCents = cents(depreciableBase(spec));
  const life = Math.max(0, Math.floor(spec.lifeMonths));
  if (life === 0 || baseCents === 0) return 0;
  return fromCents(Math.round(baseCents / life));
}

/**
 * How many periods of this asset's life have been reached by `asOf`.
 *
 * Counts the in-service month as period 1 and caps at the asset's life, so
 * an asset eight years into a five-year life returns sixty, not ninety-six.
 */
export function periodsElapsed(spec: AssetSpec, asOf: Date): number {
  const months =
    (asOf.getFullYear() - spec.inServiceOn.getFullYear()) * 12 +
    (asOf.getMonth() - spec.inServiceOn.getMonth()) +
    1;
  return Math.max(0, Math.min(Math.floor(spec.lifeMonths), months));
}

/**
 * What is owed in depreciation up to and including `asOf`, given what has
 * already been posted.
 *
 * This is the figure the monthly run uses. Returning the *catch-up* rather
 * than one month's worth is deliberate: an asset entered three months late
 * should not take three months to come right, and a register whose figures
 * depend on nobody having missed a month is a register that will be wrong.
 */
export function depreciationDue(
  spec: AssetSpec,
  alreadyPosted: number,
  asOf: Date,
): number {
  const periods = periodsElapsed(spec, asOf);
  if (periods === 0) return 0;
  const schedule = scheduleFor(spec);
  const target = schedule[periods - 1]?.accumulated ?? 0;
  return Math.max(0, round2(target - alreadyPosted));
}

/** Cost less accumulated depreciation. */
export function bookValue(
  spec: Pick<AssetSpec, "cost">,
  accumulated: number,
): number {
  return round2(spec.cost - accumulated);
}

/** True once there is nothing left to depreciate. */
export function isFullyDepreciated(spec: AssetSpec, accumulated: number): boolean {
  return cents(accumulated) >= cents(depreciableBase(spec));
}

/* ── disposal ──────────────────────────────────────────────────────── */

export interface DisposalResult {
  /** Cost removed from the asset account. */
  cost: number;
  /** Accumulated depreciation removed. */
  accumulated: number;
  bookValue: number;
  proceeds: number;
  /** Positive is a gain, negative a loss. */
  gainOrLoss: number;
}

/**
 * What a disposal posts.
 *
 * Selling an asset is not one entry about cash; it is the removal of two
 * balances that have been sitting on the books for years, and whatever is
 * left over is the gain or loss. Writing it as "credit the asset, debit the
 * bank" loses the accumulated depreciation and overstates the loss by
 * exactly the amount already expensed.
 */
export function disposalOf(
  spec: Pick<AssetSpec, "cost">,
  accumulated: number,
  proceeds: number,
): DisposalResult {
  const book = bookValue(spec, accumulated);
  return {
    cost: round2(spec.cost),
    accumulated: round2(accumulated),
    bookValue: book,
    proceeds: round2(proceeds),
    gainOrLoss: round2(proceeds - book),
  };
}
