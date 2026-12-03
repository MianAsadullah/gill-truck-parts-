"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createFollowUp, changeFollowUp } from "@/server/actions/follow-ups";
import { QbButton, QbField, QbInput, QbSelect, QbBanner, QbFieldset, QbEmpty } from "@/components/qb/Ui";

export interface TaskRow {
  id: string;
  title: string;
  detail: string | null;
  href: string | null;
  due: string | null;
  overdueDays: number;
  assignedTo: string;
  createdBy: string;
  createdOn: string;
  done: { by: string; on: string; note: string | null } | null;
  canChange: boolean;
}

export function TaskBoard({
  tasks,
  users,
  currentUserId,
  prefill,
  showingDone,
}: {
  tasks: TaskRow[];
  users: { id: string; label: string }[];
  currentUserId: string;
  prefill: { title: string; href: string | null };
  showingDone: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = React.useState(prefill.title);
  const [detail, setDetail] = React.useState("");
  const [assignedToId, setAssignedToId] = React.useState(currentUserId);
  const [dueDate, setDueDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [rowError, setRowError] = React.useState<{ id: string; text: string } | null>(null);

  async function add() {
    setBusy(true); setError(null);
    const res = await createFollowUp({ title, detail, href: prefill.href, assignedToId, dueDate: dueDate || null });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setTitle(""); setDetail(""); setDueDate("");
    // Drop the prefill from the address so a refresh does not offer it again.
    router.replace("/dashboard/tasks");
    router.refresh();
  }

  async function change(id: string, action: "complete" | "reopen") {
    setBusy(true); setRowError(null);
    const res = await changeFollowUp(id, action);
    setBusy(false);
    if (!res.ok) { setRowError({ id, text: res.error }); return; }
    router.refresh();
  }

  return (
    <div className="p-3 grid gap-3 lg:grid-cols-[1fr_340px] items-start">
      <div className="min-w-0">
        {tasks.length === 0 ? (
          <QbEmpty>{showingDone ? "No completed tasks." : "No open follow-ups here."}</QbEmpty>
        ) : (
          <ul className="space-y-1">
            {tasks.map((t) => (
              <li key={t.id} className="bg-white border border-qb-border px-2 py-1.5">
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0 text-qb">
                    <div className="font-bold break-words">{t.title}</div>
                    {t.detail ? <div className="text-qb-xs whitespace-pre-wrap break-words">{t.detail}</div> : null}
                    <div className="text-qb-xs text-qb-inkMuted">
                      For {t.assignedTo} · raised by {t.createdBy} on {t.createdOn}
                      {t.due ? " · due " + t.due : ""}
                      {t.overdueDays > 0 ? <span className="text-qb-red font-bold"> · {t.overdueDays} day{t.overdueDays === 1 ? "" : "s"} overdue</span> : null}
                      {t.done ? " · done by " + t.done.by + " on " + t.done.on : ""}
                    </div>
                    {t.href ? <Link href={t.href} className="text-qb-xs text-qb-blue hover:underline">Open the record</Link> : null}
                    {rowError?.id === t.id ? <div className="text-qb-xs text-qb-red">{rowError.text}</div> : null}
                  </div>
                  {t.canChange ? (
                    <QbButton size="sm" disabled={busy} onClick={() => change(t.id, t.done ? "reopen" : "complete")}>
                      {t.done ? "Reopen" : "Mark done"}
                    </QbButton>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <QbFieldset legend="New follow-up">
        <QbField label="What" htmlFor="fu-title" required labelWidth={70}>
          <QbInput id="fu-title" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} />
        </QbField>
        <QbField label="Detail" htmlFor="fu-detail" labelWidth={70}>
          <textarea id="fu-detail" className="qb-input w-full min-h-[60px]" maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </QbField>
        <QbField label="Who" htmlFor="fu-who" labelWidth={70}>
          <QbSelect id="fu-who" value={assignedToId} onChange={(e) => setAssignedToId(e.target.value)}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </QbSelect>
        </QbField>
        <QbField label="Due" htmlFor="fu-due" labelWidth={70}>
          <QbInput id="fu-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </QbField>
        {prefill.href ? <p className="text-qb-xs text-qb-inkMuted">Will link to {prefill.href}</p> : null}
        {error ? <QbBanner variant="err">{error}</QbBanner> : null}
        <div className="flex justify-end pt-1">
          <QbButton variant="primary" disabled={busy} onClick={add}>{busy ? "Saving…" : "Assign"}</QbButton>
        </div>
      </QbFieldset>
    </div>
  );
}
