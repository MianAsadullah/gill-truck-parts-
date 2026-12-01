/**
 * The closing date, at its edges.
 *
 * This rule is almost entirely boundary conditions, and every one of them
 * is a day that is either wrongly shut or wrongly open. "Closed through
 * 31 March" must shut the 31st — off by one day and the last day of every
 * month stays quietly postable, which is exactly the day a back-dated
 * invoice would be aimed at.
 */
import {
  isDateClosed,
  firstOpenDate,
  isoDay,
  describeClosedPeriod,
  classifyCloseRequest,
  endOfMonth,
  endOfPreviousMonth,
} from "../../src/lib/period";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const ok = (c: boolean, label: string) => { if (c) pass++; else { fail++; console.log("FAIL " + label); } };

/** Local-time construction throughout, matching the helpers. */
const d = (y: number, m: number, day: number, h = 0, min = 0) =>
  new Date(y, m - 1, day, h, min);

const mar31 = d(2026, 3, 31);

/* ── the boundary itself ──────────────────────────────────────────── */
ok(isDateClosed(d(2026, 3, 30), mar31), "30 March is closed");
ok(isDateClosed(mar31, mar31), "31 March — the closing date ITSELF — is closed");
ok(!isDateClosed(d(2026, 4, 1), mar31), "1 April is open");
ok(isDateClosed(d(2026, 1, 1), mar31), "January is closed");
ok(!isDateClosed(d(2026, 12, 31), mar31), "December is open");

/* ── time of day must not decide it ───────────────────────────────── */
ok(
  isDateClosed(d(2026, 3, 31, 23, 59), mar31),
  "an entry late on the 31st is still closed",
);
ok(
  !isDateClosed(d(2026, 4, 1, 0, 1), mar31),
  "and one just after midnight on the 1st is still open",
);
ok(
  isDateClosed(d(2026, 3, 31, 0, 0), d(2026, 3, 31, 23, 59)),
  "a closing date carrying a time closes the whole of its day",
);

/* ── no closing date refuses nothing ──────────────────────────────── */
ok(!isDateClosed(d(1999, 1, 1), null), "with no closing date, nothing is closed");
ok(!isDateClosed(d(1999, 1, 1), undefined), "undefined behaves the same as null");
eq(firstOpenDate(null), null, "and there is no first open date to report");

/* ── the first open date ──────────────────────────────────────────── */
eq(isoDay(firstOpenDate(mar31)!), "2026-04-01", "the day after 31 March is 1 April");
eq(isoDay(firstOpenDate(d(2026, 2, 28))!), "2026-03-01", "28 Feb 2026 rolls to 1 March");
// 2028 is a leap year: 29 Feb exists, so closing through the 28th leaves it open.
ok(!isDateClosed(d(2028, 2, 29), d(2028, 2, 28)), "29 Feb 2028 is open if closed through the 28th");
eq(isoDay(firstOpenDate(d(2028, 2, 28))!), "2028-02-29", "and the first open date IS 29 February");
eq(isoDay(firstOpenDate(d(2028, 2, 29))!), "2028-03-01", "closing through 29 Feb rolls to 1 March");
eq(isoDay(firstOpenDate(d(2026, 12, 31))!), "2027-01-01", "and a year-end rolls the year");

/* ── month helpers ────────────────────────────────────────────────── */
eq(isoDay(endOfMonth(d(2026, 3, 15))), "2026-03-31", "end of March");
eq(isoDay(endOfMonth(d(2026, 2, 1))), "2026-02-28", "end of February 2026 — not a leap year");
eq(isoDay(endOfMonth(d(2028, 2, 1))), "2028-02-29", "end of February 2028 — a leap year");
eq(isoDay(endOfPreviousMonth(d(2026, 4, 12))), "2026-03-31", "the month just gone, from mid-April");
eq(isoDay(endOfPreviousMonth(d(2026, 1, 5))), "2025-12-31", "and from January, the previous year's end");

/* ── classifying a request ────────────────────────────────────────── */
{
  const today = d(2026, 4, 12);

  eq(
    classifyCloseRequest(mar31, null, today),
    { kind: "close", isFuture: false },
    "a first close is a close",
  );
  eq(
    classifyCloseRequest(d(2026, 4, 30), mar31, today),
    { kind: "close", isFuture: true },
    "closing through a FUTURE month is flagged as future",
  );
  eq(
    classifyCloseRequest(mar31, mar31, today),
    { kind: "no-change", isFuture: false },
    "the same date is no change",
  );
  eq(
    classifyCloseRequest(d(2026, 2, 28), mar31, today),
    { kind: "reopen", isFuture: false },
    "an earlier date is a REOPEN, not a close",
  );
  eq(
    classifyCloseRequest(today, mar31, today),
    { kind: "close", isFuture: false },
    "closing through today is not in the future",
  );
  eq(
    classifyCloseRequest(d(2026, 4, 13), mar31, today),
    { kind: "close", isFuture: true },
    "tomorrow is",
  );
  // Time of day must not make today look like the future.
  eq(
    classifyCloseRequest(d(2026, 4, 12, 23, 30), d(2026, 3, 31), d(2026, 4, 12, 1, 0)),
    { kind: "close", isFuture: false },
    "late today against early today is still not the future",
  );
}

/* ── the refusal message has to be actionable ─────────────────────── */
{
  const msg = describeClosedPeriod(d(2026, 3, 15), mar31, "Sandra Boyle");
  ok(msg.includes("2026-03-15"), "it names the date that was tried");
  ok(msg.includes("2026-03-31"), "and the date the books are closed through");
  ok(msg.includes("2026-04-01"), "and the earliest date that WILL post");
  ok(msg.includes("Sandra Boyle"), "and who closed it");
  ok(/reopen/i.test(msg), "and says reopening is the remedy");
  ok(/logged/i.test(msg), "and that reopening is logged");

  const anon = describeClosedPeriod(d(2026, 3, 15), mar31, null);
  ok(!anon.includes("closed by"), "with no name known, it does not invent one");
  ok(anon.includes("2026-04-01"), "but still gives the date to use");
}

console.log("\n==== " + pass + " passed, " + fail + " failed ====");
process.exit(fail ? 1 : 0);
