/**
 * The closing date, and what it refuses.
 *
 * WHY A CLOSING DATE EXISTS
 * -------------------------
 * Every other control in this system protects a figure while it is being
 * entered. This one protects figures that have already left the building.
 * Once the quarter's sales-tax return has been filed and the bank
 * statement proved, a back-dated invoice does not just change a report —
 * it makes a return that was correct when filed wrong, and a
 * reconciliation that was proved unprovable. Neither failure announces
 * itself; both surface months later, when someone else is looking.
 *
 * So: nothing may be posted ON or BEFORE the closing date.
 *
 * ON or before, not before. A closing date of 31 March means March is
 * shut, including the 31st — which is what "closed through March" means
 * to a bookkeeper, and getting it wrong by a day leaves the last day of
 * every month quietly open.
 *
 * Pure, with no Prisma import, so the boundary arithmetic can be tested
 * without a database. A rule that can only be exercised by posting to a
 * live ledger is a rule nobody tests at its edges, and the edges are the
 * whole of it.
 */

/** Local-day start, so a time-of-day never decides which side of a boundary a date falls. */
function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Is `entryDate` inside a closed period?
 *
 * `closedThrough` of null means the books have never been closed, and
 * nothing is refused.
 */
export function isDateClosed(
  entryDate: Date,
  closedThrough: Date | null | undefined,
): boolean {
  if (!closedThrough) return false;
  return dayStart(entryDate) <= dayStart(closedThrough);
}

/** The first date that may still be posted to. */
export function firstOpenDate(closedThrough: Date | null | undefined): Date | null {
  if (!closedThrough) return null;
  const d = new Date(
    closedThrough.getFullYear(),
    closedThrough.getMonth(),
    closedThrough.getDate(),
  );
  d.setDate(d.getDate() + 1);
  return d;
}

export function isoDay(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/**
 * The refusal, in words a counter clerk can act on.
 *
 * Names the date they tried, the date the books are closed through, and
 * the first date that would work — because "the period is closed" without
 * a date to use instead is a dead end, and the clerk's next move is to
 * ask someone who is not there.
 */
export function describeClosedPeriod(
  entryDate: Date,
  closedThrough: Date,
  closedBy?: string | null,
): string {
  const open = firstOpenDate(closedThrough);
  return (
    "The books are closed through " +
    isoDay(closedThrough) +
    (closedBy ? " (closed by " + closedBy + ")" : "") +
    ", so nothing can be posted dated " +
    isoDay(entryDate) +
    ". The earliest date that will post is " +
    (open ? isoDay(open) : "unknown") +
    ". If this really belongs in the closed period, an accountant has to " +
    "reopen it first — which is logged."
  );
}

/**
 * Is a proposed closing date sane?
 *
 * Two refusals, both learned from how this goes wrong in practice:
 *
 *  - A closing date in the FUTURE shuts periods nobody has worked yet.
 *    Typing 2027 for 2026 would stop the shop invoicing entirely, and the
 *    error would look like the software being broken rather than like a
 *    setting.
 *  - Moving the date BACKWARDS reopens a closed period. That is sometimes
 *    legitimate and must stay possible, but it is not a "close" and must
 *    not be done by the same unremarkable action — so it is reported
 *    here as a distinct outcome for the caller to handle deliberately.
 */
export function classifyCloseRequest(
  proposed: Date,
  current: Date | null | undefined,
  today = new Date(),
): { kind: "close" | "reopen" | "no-change"; isFuture: boolean } {
  const isFuture = dayStart(proposed) > dayStart(today);
  if (!current) return { kind: "close", isFuture };

  const p = dayStart(proposed);
  const c = dayStart(current);
  if (p === c) return { kind: "no-change", isFuture };
  return { kind: p > c ? "close" : "reopen", isFuture };
}

/** The last day of the month `d` falls in — what "close the month" means. */
export function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}

/** The last day of the month before the one `d` falls in. */
export function endOfPreviousMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 0);
}
