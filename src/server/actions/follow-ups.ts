"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { changeRefusal, safeInternalHref, validateFollowUp, type FollowUpStatus } from "@/lib/follow-up";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * Follow-up tasks (ALR). Any signed-in user can raise one and assign it to
 * an active colleague; closing one is limited by changeRefusal. Tasks are
 * in-app only: nothing is emailed or texted, because no delivery service has
 * been chosen yet.
 */

const EXPIRED = "Your session has expired. Please sign in again.";

export async function createFollowUp(input: {
  title: string;
  detail?: string | null;
  href?: string | null;
  assignedToId: string;
  dueDate?: string | null;
}): Promise<ActionResult<{ id: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: EXPIRED };

  const problem = validateFollowUp(input);
  if (problem) return { ok: false, error: problem };

  const assignee = await prisma.user.findUnique({
    where: { id: input.assignedToId },
    select: { id: true, fullName: true, isActive: true },
  });
  if (!assignee || !assignee.isActive) return { ok: false, error: "Choose an active user to assign this to." };

  const row = await prisma.followUp.create({
    data: {
      title: input.title.trim(),
      detail: input.detail?.trim() || null,
      // Dropped, not rejected, when it is not an in-app path: the task is
      // still worth having without its link.
      href: safeInternalHref(input.href),
      dueDate: input.dueDate ? new Date(input.dueDate + "T00:00:00.000Z") : null,
      assignedToId: assignee.id,
      assignedToName: assignee.fullName,
      createdById: user.id,
      createdByName: user.fullName,
    },
    select: { id: true },
  });
  await writeAuditLog({
    user,
    action: "CREATE",
    entity: "FollowUp",
    entityId: row.id,
    summary: user.fullName + " assigned a follow-up to " + assignee.fullName + ": " + input.title.trim(),
  });
  revalidatePath("/dashboard/tasks");
  return { ok: true, data: row };
}

export async function changeFollowUp(
  id: string,
  action: "complete" | "reopen",
  note?: string | null,
): Promise<ActionResult<{ status: FollowUpStatus }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: EXPIRED };
  if (action !== "complete" && action !== "reopen") return { ok: false, error: "Unknown action." };

  const task = await prisma.followUp.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, assignedToId: true, createdById: true },
  });
  if (!task) return { ok: false, error: "That task no longer exists." };

  const refusal = changeRefusal(
    { status: task.status as FollowUpStatus, assignedToId: task.assignedToId, createdById: task.createdById },
    { id: user.id, isManager: user.permissions.includes(PERM.AUDIT_VIEW) },
    action,
  );
  if (refusal) return { ok: false, error: refusal };

  const done = action === "complete";
  // The status in the where clause makes a double click a no-op rather than
  // a second "done" stamp over the first.
  const changed = await prisma.followUp.updateMany({
    where: { id, status: done ? "OPEN" : "DONE" },
    data: done
      ? { status: "DONE", doneAt: new Date(), doneById: user.id, doneByName: user.fullName, doneNote: note?.trim().slice(0, 500) || null }
      : { status: "OPEN", doneAt: null, doneById: null, doneByName: null, doneNote: null },
  });
  if (changed.count === 0) return { ok: false, error: "Someone else just changed this task. Refresh to see it." };

  await writeAuditLog({
    user,
    action: "UPDATE",
    entity: "FollowUp",
    entityId: id,
    summary: user.fullName + (done ? " completed" : " reopened") + " follow-up: " + task.title,
  });
  revalidatePath("/dashboard/tasks");
  return { ok: true, data: { status: done ? "DONE" : "OPEN" } };
}
