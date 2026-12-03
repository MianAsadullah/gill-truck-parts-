"use server";

import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * Authorize and record a report export.
 *
 * The rows are already on the page the user is looking at, so this does not
 * protect the data; it enforces that taking a copy away needs
 * reports.export, and leaves a line in the audit trail saying who took what.
 */
export async function logReportExport(
  report: string,
  rowCount: number,
): Promise<ActionResult<{ ok: true }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  if (!user.permissions.includes(PERM.REPORTS_EXPORT)) {
    return { ok: false, error: "Your role cannot export reports." };
  }
  const name = String(report ?? "").replace(/[^\w .&/-]/g, "").slice(0, 80) || "report";
  const rows = Number.isFinite(rowCount) ? Math.max(0, Math.trunc(rowCount)) : 0;
  await writeAuditLog({
    user,
    action: "EXPORT",
    entity: "Report",
    summary: user.fullName + " exported " + name + " (" + rows + " rows)",
  });
  return { ok: true, data: { ok: true } };
}
