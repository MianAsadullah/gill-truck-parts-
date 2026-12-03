/**
 * Follow-up tasks (ALR): the rules.
 *
 * A task is a note that a named person should chase something. It is not an
 * approval and moves no money, so the rules are light — but two matter:
 *
 *  - the link a task carries must stay inside this application. A task is
 *    created from a URL parameter on the Alerts page; without this check,
 *    "/dashboard/tasks?href=https://evil.example" would put an outside link
 *    behind a button a colleague trusts.
 *  - only the assignee, the person who raised it, or a manager can close a
 *    task, so one cannot be quietly ticked off by somebody uninvolved.
 */

export type FollowUpStatus = "OPEN" | "DONE";

export const TITLE_MAX = 140;
export const DETAIL_MAX = 1000;

/** The href if it is a plain in-app dashboard path, otherwise null. */
export function safeInternalHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const h = href.trim();
  if (h.length > 300) return null;
  // One leading slash, never "//host" or "/\host", no scheme, no control characters.
  // No "%" anywhere: record ids never need encoding, and allowing it would
  // let "%2e%2e" stand in for "..".
  if (!/^\/dashboard(\/[A-Za-z0-9._~\-\[\]]+)*\/?(\?[A-Za-z0-9._~\-=&+]*)?$/.test(h)) return null;
  if (h.split("?")[0].split("/").some((seg) => seg === "." || seg === "..")) return null;
  return h;
}

export function validateFollowUp(input: {
  title: string;
  detail?: string | null;
  assignedToId: string;
  dueDate?: string | null;
}): string | null {
  const title = (input.title ?? "").trim();
  if (!title) return "Say what needs following up.";
  if (title.length > TITLE_MAX) return "Keep the title under " + TITLE_MAX + " characters.";
  if ((input.detail ?? "").length > DETAIL_MAX) return "Keep the detail under " + DETAIL_MAX + " characters.";
  if (!input.assignedToId) return "Choose who should follow this up.";
  if (input.dueDate) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.dueDate);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    if (!d || d.getMonth() !== Number(m![2]) - 1 || d.getDate() !== Number(m![3])) return "Enter a valid due date.";
  }
  return null;
}

/** Why this user may not close or reopen the task; null when they may. */
export function changeRefusal(
  task: { status: FollowUpStatus; assignedToId: string; createdById: string },
  user: { id: string; isManager: boolean },
  action: "complete" | "reopen",
): string | null {
  if (action === "complete" && task.status === "DONE") return "This task is already done.";
  if (action === "reopen" && task.status === "OPEN") return "This task is already open.";
  if (user.id === task.assignedToId || user.id === task.createdById || user.isManager) return null;
  return "Only the person it is assigned to, the person who raised it, or a manager can change this task.";
}

/** Whole days overdue (0 when not overdue, not due, or done). Due today is not overdue. */
export function daysOverdue(task: { status: FollowUpStatus; dueDate: Date | null }, now: Date): number {
  if (task.status !== "OPEN" || !task.dueDate) return 0;
  // dueDate is a calendar date stored at UTC midnight; compare calendar days.
  const due = Date.UTC(task.dueDate.getUTCFullYear(), task.dueDate.getUTCMonth(), task.dueDate.getUTCDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - due) / 86_400_000));
}

/** Open tasks: overdue first (most overdue on top), then by due date, undated last. */
export function sortOpen<T extends { status: FollowUpStatus; dueDate: Date | null; createdAt: Date }>(tasks: T[], now: Date): T[] {
  return [...tasks].sort((a, b) => {
    const oa = daysOverdue(a, now), ob = daysOverdue(b, now);
    if (oa !== ob) return ob - oa;
    if (a.dueDate && b.dueDate) return a.dueDate.getTime() - b.dueDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime();
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}
