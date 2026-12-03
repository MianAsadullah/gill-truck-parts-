/**
 * Sales graph bucketing. Pinned: empty days appear, range edges are
 * inclusive, weeks start Monday, and bucket totals always add up to the
 * in-range sales.
 */
import { bucketSales, chooseGrain, daysInclusive, weekStart, niceCeiling } from "../../src/lib/sales-trend";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);

eq(daysInclusive(d(2026, 12, 1), d(2026, 12, 1)), 1, "same day is one day");
eq(daysInclusive(d(2026, 12, 1), d(2026, 12, 31)), 31, "December");
eq(daysInclusive(d(2026, 3, 1), d(2026, 3, 31)), 31, "a month containing a DST change is still 31 days");
eq(chooseGrain(d(2026, 11, 1), d(2026, 12, 1)), "day", "a month is daily");
eq(chooseGrain(d(2026, 1, 1), d(2026, 12, 1)), "week", "a year is weekly");
eq(weekStart(d(2026, 12, 3)).getDate(), 30, "Thu 3 Dec 2026 -> Mon 30 Nov");
eq(weekStart(d(2026, 12, 6)).getDate(), 30, "Sunday belongs to the week that started Monday");
eq(weekStart(d(2026, 12, 7)).getDate(), 7, "Monday starts its own week");

{
  const b = bucketSales(
    [
      { date: d(2026, 12, 1, 0), amount: 10.1 },
      { date: d(2026, 12, 1, 23), amount: 20.2 },
      { date: d(2026, 12, 3, 9), amount: 5 },
      { date: d(2026, 11, 30, 23), amount: 999 },
      { date: d(2026, 12, 4, 0), amount: 999 },
    ],
    d(2026, 12, 1), d(2026, 12, 3),
  );
  eq(b.map((x) => [x.label, x.total, x.count]), [["12/1", 30.3, 2], ["12/2", 0, 0], ["12/3", 5, 1]], "daily: empty day kept, cents exact, out-of-range excluded on both sides");
}
eq(bucketSales([], d(2026, 12, 5), d(2026, 12, 1)), [], "reversed range is empty, not an error");
{
  let threw = false;
  try { bucketSales([], d(2020, 1, 1), d(2026, 1, 1)); } catch { threw = true; }
  eq(threw, true, "an absurd range is refused rather than building thousands of buckets");
}
{
  // weekly: range Tue 1 Sep .. Mon 30 Nov 2026
  const sales = [];
  let expected = 0;
  for (let i = 0; i < 91; i++) { const amt = 1 + (i % 7) * 0.37; sales.push({ date: d(2026, 9, 1 + i), amount: amt }); expected += amt; }
  const b = bucketSales(sales, d(2026, 9, 1), d(2026, 11, 30));
  eq(b[0].label, "wk 8/31", "first weekly bucket starts on the Monday on or before the range start");
  eq(b.every((x) => x.start.getDay() === 1), true, "every weekly bucket starts on a Monday");
  eq(b.reduce((a, x) => a + x.count, 0), 91, "every in-range sale lands in exactly one bucket");
  eq(Math.round(b.reduce((a, x) => a + x.total, 0) * 100), Math.round(expected * 100), "bucket totals add up to the sales");
  eq(b.length, 14, "14 weeks cover the range");
}

eq([niceCeiling(0), niceCeiling(0.4), niceCeiling(1), niceCeiling(137), niceCeiling(200), niceCeiling(4999), niceCeiling(5001)], [1, 0.5, 1, 200, 200, 5000, 10000], "axis tops are round and never below the data");

console.log(`sales-trend: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
