/**
 * Follow-up task rules. The security-relevant one is the link check: a task
 * must never carry a link that leaves the application.
 */
import { safeInternalHref, validateFollowUp, changeRefusal, daysOverdue, sortOpen } from "../../src/lib/follow-up";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};

/* links */
for (const ok of ["/dashboard", "/dashboard/invoices/cmabc123", "/dashboard/cores", "/dashboard/items/abc/price-history", "/dashboard/reports/movers?days=90", "/dashboard/sales-orders/x1?slip=1"]) {
  eq(safeInternalHref(ok), ok, "allowed: " + ok);
}
for (const bad of [
  "https://evil.example/dashboard", "//evil.example/dashboard", "/\\evil.example", "javascript:alert(1)", "/login", "dashboard/invoices",
  "/dashboard/../../etc", "/dashboard/x#frag", "/dashboard/x y", "/dashboard/x\nSet-Cookie: a=b", "/dashboardevil", "/dashboard//evil.example",
  "/dashboard/x?next=https://evil.example", "/dashboard/%2e%2e/x", "/dashboard/./x", "/dashboard/..", "/dashboard/" + "a".repeat(400), "", null, undefined,
]) {
  eq(safeInternalHref(bad as string), null, "refused: " + JSON.stringify(String(bad).slice(0, 40)));
}
eq(safeInternalHref("  /dashboard/cores  "), "/dashboard/cores", "surrounding spaces are trimmed");

/* validation */
const base = { title: "Chase INV-1", assignedToId: "u1" };
eq(validateFollowUp(base), null, "minimal task is valid");
eq(validateFollowUp({ ...base, title: "   " }), "Say what needs following up.", "blank title");
eq(validateFollowUp({ ...base, title: "x".repeat(141) }) !== null, true, "title too long");
eq(validateFollowUp({ ...base, title: "x".repeat(140) }), null, "title at the limit");
eq(validateFollowUp({ ...base, assignedToId: "" }), "Choose who should follow this up.", "no assignee");
eq(validateFollowUp({ ...base, dueDate: "2026-12-31" }), null, "real date");
eq(validateFollowUp({ ...base, dueDate: "2026-02-30" }), "Enter a valid due date.", "30 February");
eq(validateFollowUp({ ...base, dueDate: "31/12/2026" }), "Enter a valid due date.", "wrong format");
eq(validateFollowUp({ ...base, detail: "d".repeat(1001) }) !== null, true, "detail too long");

/* who may change */
const task = { status: "OPEN" as const, assignedToId: "ann", createdById: "bob" };
eq(changeRefusal(task, { id: "ann", isManager: false }, "complete"), null, "assignee can complete");
eq(changeRefusal(task, { id: "bob", isManager: false }, "complete"), null, "creator can complete");
eq(changeRefusal(task, { id: "mgr", isManager: true }, "complete"), null, "manager can complete");
eq(changeRefusal(task, { id: "eve", isManager: false }, "complete") !== null, true, "an uninvolved user cannot");
eq(changeRefusal({ ...task, status: "DONE" }, { id: "ann", isManager: false }, "complete"), "This task is already done.", "no double complete");
eq(changeRefusal(task, { id: "ann", isManager: false }, "reopen"), "This task is already open.", "cannot reopen an open task");
eq(changeRefusal({ ...task, status: "DONE" }, { id: "eve", isManager: false }, "reopen") !== null, true, "uninvolved user cannot reopen");

/* overdue */
const due = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const now = new Date(2026, 11, 10, 9, 0);
eq(daysOverdue({ status: "OPEN", dueDate: due(2026, 12, 10) }, now), 0, "due today is not overdue");
eq(daysOverdue({ status: "OPEN", dueDate: due(2026, 12, 9) }, now), 1, "due yesterday is 1 day overdue");
eq(daysOverdue({ status: "OPEN", dueDate: due(2026, 12, 9) }, new Date(2026, 11, 10, 0, 5)), 1, "just after midnight still counts the calendar day");
eq(daysOverdue({ status: "OPEN", dueDate: due(2026, 12, 20) }, now), 0, "future");
eq(daysOverdue({ status: "DONE", dueDate: due(2026, 1, 1) }, now), 0, "a done task is never overdue");
eq(daysOverdue({ status: "OPEN", dueDate: null }, now), 0, "no due date");

/* ordering */
{
  const t = (id: string, d: Date | null, created: number) => ({ id, status: "OPEN" as const, dueDate: d, createdAt: new Date(2026, 10, created) });
  const sorted = sortOpen([t("none-old", null, 1), t("future", due(2026, 12, 20), 2), t("late1", due(2026, 12, 9), 3), t("late5", due(2026, 12, 5), 4), t("soon", due(2026, 12, 11), 5), t("none-new", null, 6)], now);
  eq(sorted.map((x) => x.id), ["late5", "late1", "soon", "future", "none-old", "none-new"], "most overdue, then soonest due, then undated oldest first");
}

console.log(`follow-up: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
