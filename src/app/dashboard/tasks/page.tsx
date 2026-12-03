import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { changeRefusal, daysOverdue, safeInternalHref, sortOpen, TITLE_MAX, type FollowUpStatus } from "@/lib/follow-up";
import { QbWindow } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { TaskBoard } from "@/components/tasks/TaskBoard";
import { cn } from "@/lib/cn";

export const metadata = { title: "Follow-ups" };

const VIEWS = [
  { key: "mine", label: "Assigned to me" },
  { key: "raised", label: "Raised by me" },
  { key: "all", label: "All open" },
  { key: "done", label: "Done" },
] as const;

/**
 * Follow-up tasks. The Alerts page links here with ?title=…&href=… to start
 * a task about a specific record; both values are untrusted (anyone can
 * craft that link), so the title is length-limited and rendered as text and
 * the href must pass safeInternalHref.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; title?: string; href?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const params = await searchParams;
  const view = VIEWS.find((v) => v.key === params.view)?.key ?? "mine";
  const isManager = user.permissions.includes(PERM.AUDIT_VIEW);
  const now = new Date();

  const where =
    view === "mine" ? { status: "OPEN" as const, assignedToId: user.id }
      : view === "raised" ? { status: "OPEN" as const, createdById: user.id }
        : view === "done" ? { status: "DONE" as const }
          : { status: "OPEN" as const };

  const [rows, users, myOpen] = await Promise.all([
    prisma.followUp.findMany({
      where,
      orderBy: view === "done" ? { doneAt: "desc" } : { createdAt: "asc" },
      take: view === "done" ? 100 : 500,
    }),
    prisma.user.findMany({
      where: { isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, employeeCode: true },
    }),
    prisma.followUp.count({ where: { status: "OPEN", assignedToId: user.id } }),
  ]);

  const ordered = view === "done" ? rows : sortOpen(rows.map((r) => ({ ...r, status: r.status as FollowUpStatus })), now);

  return (
    <QbWindow icon={<IconDoc />} title="Follow-ups" subtitle={"— " + myOpen + " open for you"} bodyClassName="bg-qb-chrome">
      <div className="flex gap-1 p-2 border-b border-qb-border bg-qb-chrome">
        {VIEWS.map((v) => (
          <Link key={v.key} href={"/dashboard/tasks?view=" + v.key} className={cn("qb-btn qb-btn-sm", view === v.key && "qb-btn-primary")}>{v.label}</Link>
        ))}
        <Link href="/dashboard/alerts" className="qb-btn qb-btn-sm ml-auto">Alerts</Link>
      </div>
      <TaskBoard
        showingDone={view === "done"}
        currentUserId={user.id}
        users={users.map((u) => ({ id: u.id, label: u.fullName + " (" + u.employeeCode + ")" }))}
        prefill={{ title: (params.title ?? "").slice(0, TITLE_MAX), href: safeInternalHref(params.href) }}
        tasks={ordered.map((t) => {
          const status = t.status as FollowUpStatus;
          return {
            id: t.id,
            title: t.title,
            detail: t.detail,
            href: safeInternalHref(t.href),
            due: t.dueDate ? t.dueDate.toLocaleDateString("en-US", { timeZone: "UTC" }) : null,
            overdueDays: daysOverdue({ status, dueDate: t.dueDate }, now),
            assignedTo: t.assignedToName,
            createdBy: t.createdByName,
            createdOn: t.createdAt.toLocaleDateString("en-US"),
            done: status === "DONE" && t.doneAt
              ? { by: t.doneByName ?? "unknown", on: t.doneAt.toLocaleDateString("en-US"), note: t.doneNote }
              : null,
            canChange: changeRefusal(
              { status, assignedToId: t.assignedToId, createdById: t.createdById },
              { id: user.id, isManager },
              status === "DONE" ? "reopen" : "complete",
            ) === null,
          };
        })}
      />
    </QbWindow>
  );
}
