"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2 } from "@/lib/money";
import { postJournalEntry } from "@/lib/ledger";
import type { ActionResult } from "@/lib/validation/invoice";
import { createInvoice } from "@/server/actions/invoices";
import type { InvoiceFormValues } from "@/lib/validation/invoice";

/**
 * Editing a posted invoice (SAL).
 *
 * A posted invoice has already moved stock, hit the general ledger and
 * changed what a customer owes. It cannot simply be mutated in place:
 * doing so would leave journal entries describing a document that no
 * longer exists, and inventory movements for quantities nobody sold.
 *
 * So an edit is a REVERSE AND RE-POST, in one transaction:
 *
 *   1. put the old lines' stock back and log the reversal movements
 *   2. post a mirror-image journal entry against the original
 *   3. release anything the old version created — core deposits
 *   4. void the original and raise a replacement carrying the new values
 *
 * The replacement takes a NEW invoice number and points back at the one
 * it supersedes. Reusing the number would be tidier on screen and wrong
 * in the ledger: two different documents would share an identifier, and
 * the reversal pair would be impossible to read afterwards.
 *
 * WHAT IS REFUSED, AND WHY
 * ------------------------
 *   payments applied   the money has already been allocated against this
 *                      document; unapply it first and the edit is safe
 *   credits applied    same, from the other direction
 *   already void       nothing to edit
 *
 * Each of those could be unwound automatically. None of them should be:
 * silently reversing a customer's payment because somebody fixed a typo
 * is exactly the kind of helpfulness that loses money.
 */

async function guard(
  perm: (typeof PERM)[keyof typeof PERM],
): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to perform this action." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

export interface EditInvoiceResult {
  /** The replacement document. */
  id: string;
  invoiceNo: string;
  total: number;
  /** The one it supersedes. */
  supersededNo: string;
}

/**
 * Check an invoice can be edited at all, without changing anything.
 * Used by the edit screen so it can refuse up front rather than after
 * the clerk has retyped the whole ticket.
 */
export async function canEditInvoice(
  invoiceId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      status: true,
      invoiceNo: true,
      amountPaid: true,
      _count: { select: { payments: true, creditMemos: true } },
    },
  });
  if (!invoice) return { ok: false, reason: "That invoice no longer exists." };
  if (invoice.status === "VOID") {
    return { ok: false, reason: "Invoice " + invoice.invoiceNo + " is void." };
  }
  if (num(invoice.amountPaid) > 0 || invoice._count.payments > 0) {
    return {
      ok: false,
      reason:
        "Invoice " +
        invoice.invoiceNo +
        " has payments applied. Remove them first — an edit will not quietly " +
        "reverse a customer's payment.",
    };
  }
  if (invoice._count.creditMemos > 0) {
    return {
      ok: false,
      reason:
        "Invoice " +
        invoice.invoiceNo +
        " has credit memos against it. Void those first, or the credit and " +
        "the sale will describe different documents.",
    };
  }
  return { ok: true };
}

export async function editInvoice(
  invoiceId: string,
  input: InvoiceFormValues,
): Promise<ActionResult<EditInvoiceResult>> {
  const g = await guard(PERM.SALES_EDIT_INVOICE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const allowed = await canEditInvoice(invoiceId);
  if (!allowed.ok) return { ok: false, error: allowed.reason };

  /*
   * The replacement is raised FIRST, through the ordinary createInvoice
   * path. That matters: every rule about pricing floors, overrides, stock
   * and posting lives there, and an edit that bypassed them would be a
   * second way to write an invoice with different rules. If the new
   * version is rejected — below minimum, say — nothing has been touched
   * and the original is still intact.
   */
  const created = await createInvoice(input);
  if (!created.ok) return created;

  try {
    const out = await prisma.$transaction(async (tx) => {
      const original = await tx.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: {
          lines: true,
          customer: { select: { id: true, companyName: true } },
        },
      });

      // Re-assert under the lock: a payment could have landed between the
      // check above and here.
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
      const nowPaid = await tx.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: { amountPaid: true, status: true },
      });
      if (num(nowPaid.amountPaid) > 0) {
        throw new EditError(
          "A payment was applied to this invoice while it was being edited. " +
            "Nothing was changed.",
        );
      }
      if (nowPaid.status === "VOID") {
        throw new EditError("That invoice was voided while it was being edited.");
      }

      /* ── 1. put the old stock back ──────────────────────────────── */

      for (const line of original.lines) {
        if (line.itemType !== "INVENTORY" || !line.productId) continue;
        const qty = num(line.quantity);
        const updated = await tx.product.update({
          where: { id: line.productId },
          data: { quantityOnHand: { increment: qty } },
          select: { quantityOnHand: true },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: line.productId,
            type: "SALE_RETURN",
            quantity: qty,
            unitCost: num(line.unitCost),
            balanceAfter: num(updated.quantityOnHand),
            referenceType: "INVOICE_EDIT",
            referenceId: original.id,
            referenceNumber: original.invoiceNo,
            memo:
              "Superseded by " + created.data.invoiceNo + " — stock returned",
            createdById: user.id,
          },
        });
      }

      /* ── 2. reverse the posting ─────────────────────────────────── */

      const originalEntry = await tx.journalEntry.findFirst({
        where: { invoiceId: original.id, isReversal: false },
        include: { lines: { include: { account: true } } },
      });
      if (originalEntry) {
        await postJournalEntry({
          tx,
          source: "INVOICE_VOID",
          memo:
            "Invoice " + original.invoiceNo + " superseded by " +
            created.data.invoiceNo,
          referenceType: "INVOICE",
          referenceId: original.id,
          invoiceId: original.id,
          createdById: user.id,
          isReversal: true,
          reversesId: originalEntry.id,
          lines: originalEntry.lines.map((l) => ({
            accountNumber: l.account.number,
            debit: num(l.credit),
            credit: num(l.debit),
            memo: "Superseded " + original.invoiceNo,
            customerId: l.customerId,
            vendorId: l.vendorId,
          })),
        });
      }

      /* ── 3. release what the old version created ────────────────── */

      // Core deposits belonged to the old document. The replacement
      // raised its own; leaving these would have the customer owing the
      // same core twice.
      const staleCores = await tx.coreDeposit.findMany({
        where: { invoiceId: original.id },
        include: { product: { select: { sku: true } } },
      });
      for (const core of staleCores) {
        if (num(core.quantityReturned) > 0) {
          throw new EditError(
            "A core on " + core.product.sku + " has already been returned " +
              "against this invoice. Credit it back before editing.",
          );
        }
      }
      await tx.coreDeposit.deleteMany({ where: { invoiceId: original.id } });

      // The superseded invoice charged nobody anything either; the
      // replacement raised its own authority split.
      await tx.documentTaxLine.deleteMany({ where: { invoiceId: original.id } });

      /* ── 4. retire the original ─────────────────────────────────── */

      await tx.invoice.update({
        where: { id: original.id },
        data: {
          status: "VOID",
          voidedAt: new Date(),
          voidReason: "Superseded by " + created.data.invoiceNo,
          balanceDue: 0,
        },
      });

      await tx.customer.update({
        where: { id: original.customerId },
        data: { balance: { decrement: num(original.total) } },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "Invoice",
        entityId: original.id,
        user,
        isSensitive: true,
        summary:
          "Edited invoice " + original.invoiceNo + " for " +
          original.customer.companyName + ": superseded by " +
          created.data.invoiceNo + " — " +
          num(original.total).toFixed(2) + " becomes " +
          created.data.total.toFixed(2) +
          (staleCores.length > 0
            ? " (" + staleCores.length + " core deposit(s) re-raised)"
            : ""),
        changes: {
          before: { invoiceNo: original.invoiceNo, total: num(original.total) },
          after: { invoiceNo: created.data.invoiceNo, total: created.data.total },
        } as Prisma.InputJsonValue,
      });

      return {
        id: created.data.id,
        invoiceNo: created.data.invoiceNo,
        total: created.data.total,
        supersededNo: original.invoiceNo,
      };
    });

    revalidatePath("/dashboard/invoices");
    revalidatePath("/dashboard/cores");
    return { ok: true, data: out };
  } catch (err) {
    /*
     * The replacement is already posted at this point. Rather than leave
     * two live invoices for one sale, void the replacement so the
     * original stands — the customer's document is unchanged, which is
     * the safer of the two wrong states.
     */
    try {
      await prisma.$transaction(async (tx) => {
        const replacement = await tx.invoice.findUnique({
          where: { id: created.data.id },
          include: { lines: true },
        });
        if (!replacement || replacement.status === "VOID") return;

        for (const line of replacement.lines) {
          if (line.itemType !== "INVENTORY" || !line.productId) continue;
          const qty = num(line.quantity);
          const updated = await tx.product.update({
            where: { id: line.productId },
            data: { quantityOnHand: { increment: qty } },
            select: { quantityOnHand: true },
          });
          await tx.inventoryMovement.create({
            data: {
              productId: line.productId,
              type: "SALE_RETURN",
              quantity: qty,
              unitCost: num(line.unitCost),
              balanceAfter: num(updated.quantityOnHand),
              referenceType: "INVOICE_VOID",
              referenceId: replacement.id,
              referenceNumber: replacement.invoiceNo,
              memo: "Edit abandoned — replacement rolled back",
              createdById: user.id,
            },
          });
        }

        const entry = await tx.journalEntry.findFirst({
          where: { invoiceId: replacement.id, isReversal: false },
          include: { lines: { include: { account: true } } },
        });
        if (entry) {
          await postJournalEntry({
            tx,
            source: "INVOICE_VOID",
            memo: "Edit abandoned — " + replacement.invoiceNo + " rolled back",
            referenceType: "INVOICE",
            referenceId: replacement.id,
            invoiceId: replacement.id,
            createdById: user.id,
            isReversal: true,
            reversesId: entry.id,
            lines: entry.lines.map((l) => ({
              accountNumber: l.account.number,
              debit: num(l.credit),
              credit: num(l.debit),
              memo: "Rolled back",
              customerId: l.customerId,
              vendorId: l.vendorId,
            })),
          });
        }

        await tx.coreDeposit.deleteMany({ where: { invoiceId: replacement.id } });
        await tx.documentTaxLine.deleteMany({ where: { invoiceId: replacement.id } });
        await tx.invoice.update({
          where: { id: replacement.id },
          data: {
            status: "VOID",
            voidedAt: new Date(),
            voidReason: "Edit could not be completed",
            balanceDue: 0,
          },
        });
        await tx.customer.update({
          where: { id: replacement.customerId },
          data: { balance: { decrement: num(replacement.total) } },
        });
      });
    } catch {
      // Rolling back the rollback is not useful; the message below tells
      // the user exactly which documents to look at.
      return {
        ok: false,
        error:
          "The edit failed and the replacement " + created.data.invoiceNo +
          " could not be rolled back automatically. Both documents need " +
          "checking before anything else is done to this customer.",
      };
    }

    const reason =
      err instanceof EditError
        ? err.message
        : err instanceof Error
          ? err.message
          : "The edit could not be completed.";
    return {
      ok: false,
      error: reason + " The original invoice is unchanged.",
    };
  }
}
