"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { receiptCopyLabel, receiptRefusal, type InvoiceStatusName } from "@/lib/receipt";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * Record that a receipt is about to be printed.
 *
 * The browser's print dialog cannot be observed, so "printed" here means
 * "authorized and logged, then the dialog was opened". The log is written
 * before the dialog, which errs toward counting a print that was cancelled:
 * for a duplicate-control, an over-count is the safe direction.
 *
 * The count of earlier prints comes from the audit log itself, so there is
 * no second table to keep in step with it.
 */
export async function logReceiptPrint(
  invoiceId: string,
): Promise<ActionResult<{ label: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return { ok: false, error: "You do not have permission to print receipts." };
  }

  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, invoiceNo: true, status: true },
  });
  if (!invoice) return { ok: false, error: "That invoice no longer exists." };

  const priorPrints = await prisma.auditLog.count({
    where: {
      action: "PRINT",
      entity: "Invoice",
      entityId: invoice.id,
      summary: { startsWith: "Receipt" },
    },
  });

  const refusal = receiptRefusal({
    status: invoice.status as InvoiceStatusName,
    priorPrints,
    mayReprint: user.permissions.includes(PERM.SALES_REPRINT_RECEIPT),
  });
  if (refusal) return { ok: false, error: refusal };

  const label = receiptCopyLabel(priorPrints);
  await writeAuditLog({
    action: "PRINT",
    entity: "Invoice",
    entityId: invoice.id,
    summary: "Receipt " + invoice.invoiceNo + " — " + label,
    isSensitive: priorPrints > 0,
    user,
  });

  revalidatePath("/dashboard/invoices/" + invoice.id + "/receipt");
  return { ok: true, data: { label } };
}

/**
 * The same control for a return receipt (the customer's proof that goods
 * came back and a credit was given). A duplicate of this one is as usable for
 * a false claim as a duplicate sales receipt, so the rules are identical.
 */
export async function logReturnReceiptPrint(
  creditMemoId: string,
): Promise<ActionResult<{ label: string }>> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Your session has expired. Please sign in again." };
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return { ok: false, error: "You do not have permission to print receipts." };
  }

  const memo = await prisma.creditMemo.findUnique({
    where: { id: creditMemoId },
    select: { id: true, creditMemoNo: true, status: true },
  });
  if (!memo) return { ok: false, error: "That credit memo no longer exists." };

  const priorPrints = await prisma.auditLog.count({
    where: { action: "PRINT", entity: "CreditMemo", entityId: memo.id, summary: { startsWith: "Return receipt" } },
  });

  const status: InvoiceStatusName = memo.status === "DRAFT" ? "DRAFT" : memo.status === "VOID" ? "VOID" : "OPEN";
  const refusal = receiptRefusal({
    status,
    priorPrints,
    mayReprint: user.permissions.includes(PERM.SALES_REPRINT_RECEIPT),
  });
  if (refusal) {
    return {
      ok: false,
      error: refusal.replace("Finalize the invoice first", "Post the credit memo first").replace(/invoice/g, "credit memo"),
    };
  }

  const label = receiptCopyLabel(priorPrints);
  await writeAuditLog({
    action: "PRINT",
    entity: "CreditMemo",
    entityId: memo.id,
    summary: "Return receipt " + memo.creditMemoNo + " — " + label,
    isSensitive: priorPrints > 0,
    user,
  });

  revalidatePath("/dashboard/credit-memos/" + memo.id + "/receipt");
  return { ok: true, data: { label } };
}
