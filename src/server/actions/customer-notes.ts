"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import type { ActionResult } from "@/lib/validation/invoice";

const MAX_NOTES = 4000;

/** Save the free-text notes kept against a customer. */
export async function saveCustomerNotes(
  customerId: string,
  notes: string,
): Promise<ActionResult<{ id: string }>> {
  let user;
  try {
    user = await requirePermission(PERM.SALES_CREATE_INVOICE);
  } catch (err) {
    if (err instanceof PermissionError) return { ok: false, error: "You do not have permission to edit customer notes." };
    if (err instanceof AuthError) return { ok: false, error: "Your session has expired. Please sign in again." };
    throw err;
  }

  const text = (notes ?? "").replace(/\r\n/g, "\n").trim();
  if (text.length > MAX_NOTES) {
    return { ok: false, error: "Notes are limited to " + MAX_NOTES + " characters (this is " + text.length + ")." };
  }

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, companyName: true, notes: true },
  });
  if (!customer) return { ok: false, error: "That customer no longer exists." };
  if ((customer.notes ?? "") === text) return { ok: true, data: { id: customer.id } };

  await prisma.customer.update({ where: { id: customer.id }, data: { notes: text || null } });
  await writeAuditLog({
    user,
    action: "UPDATE",
    entity: "Customer",
    entityId: customer.id,
    summary: "Notes " + (text ? "updated" : "cleared") + " for " + customer.companyName,
    changes: { notes: { before: customer.notes ?? null, after: text || null } },
  });
  revalidatePath("/dashboard/customers/" + customer.id + "/files");
  return { ok: true, data: { id: customer.id } };
}
