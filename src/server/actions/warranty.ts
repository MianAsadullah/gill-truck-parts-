"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2 } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { postJournalEntry } from "@/lib/ledger";
import { buildCreditMemoJournalLines, computeCreditTotals } from "@/lib/credit-math";
import { resolveTaxSplit } from "@/lib/tax-split";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  warrantyClaimSchema,
  warrantyDecisionSchema,
  type WarrantyClaimValues,
  type WarrantyDecisionValues,
} from "@/lib/validation/credits";

/**
 * Warranty claims (RTN).
 *
 * A claim has two sides that settle independently, and conflating them is
 * the usual mistake:
 *
 *   the customer side — a credit memo, issued as soon as the claim is
 *                       approved, because the customer should not wait on
 *                       the supplier's paperwork
 *   the supplier side — what the shop expects to recover, tracked as an
 *                       expectation until a vendor credit actually arrives
 *
 * Booking the expected recovery as income on approval would let a shop
 * recognise money a supplier has not agreed to pay. So nothing is posted
 * for the vendor side here: `vendorCreditExpected` is a number to chase,
 * and the recovery posts when the credit is real.
 *
 * A warranty part is scrapped by default. It failed; it does not go back on
 * the shelf, and its cost stays expensed — which is what makes warranty
 * cost visible in gross margin instead of hiding in inventory.
 */

function fieldErrorsFrom(issues: { path: (string | number)[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = issue.path.join(".");
    if (!out[path]) out[path] = issue.message;
  }
  return out;
}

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

class WarrantyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WarrantyError";
  }
}

function describeError(err: unknown): string {
  if (err instanceof WarrantyError) return err.message;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return "That claim already exists.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "The claim could not be saved.";
}

/* ══════════════════════════════════════════════════ raise a claim ═══ */

export async function createWarrantyClaim(
  input: WarrantyClaimValues,
): Promise<ActionResult<{ claimId: string; claimNo: string }>> {
  const g = await guard(PERM.WARRANTY_CREATE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = warrantyClaimSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  const line = await prisma.invoiceLine.findUnique({
    where: { id: form.invoiceLineId },
    include: {
      invoice: {
        select: { id: true, invoiceNo: true, customerId: true, status: true },
      },
      product: { select: { id: true, sku: true, description: true, preferredVendorId: true } },
    },
  });
  if (!line) return { ok: false, error: "That invoice line no longer exists." };
  if (!line.productId || !line.product) {
    return {
      ok: false,
      error: "A warranty claim needs a catalogued part. Labor lines cannot be claimed.",
    };
  }
  // Narrowed above; bind them so the transaction body does not re-check.
  const productId = line.productId;
  const product = line.product;
  if (line.invoice.status === "VOID") {
    return { ok: false, error: "That invoice is void." };
  }

  // One live claim per sold line. A second claim on the same line is how a
  // part gets credited twice under warranty.
  const existing = await prisma.warrantyClaim.findFirst({
    where: { invoiceLineId: form.invoiceLineId, status: { not: "DENIED" } },
    select: { claimNo: true, status: true },
  });
  if (existing) {
    return {
      ok: false,
      error:
        "Claim " +
        existing.claimNo +
        " is already open against that line (" +
        existing.status +
        ").",
    };
  }

  const failureDate = form.failureDate ? parseFormDate(form.failureDate) : null;

  try {
    const claim = await prisma.$transaction(async (tx) => {
      const claimNo = await nextDocumentNumber(tx, "WARRANTY");

      const created = await tx.warrantyClaim.create({
        data: {
          claimNo,
          customerId: line.invoice.customerId,
          invoiceId: line.invoice.id,
          invoiceLineId: line.id,
          productId,
          serialNumber: form.serialNumber,
          failureDate,
          metersAtFailure: form.metersAtFailure,
          complaint: form.complaint,
          diagnosis: form.diagnosis,
          status: "OPEN",
          resolution: "PENDING",
          // Default the supplier to whoever the part is bought from; the
          // person raising the claim at the counter rarely knows, and a
          // blank vendor is a claim nobody chases.
          vendorId: form.vendorId ?? product.preferredVendorId ?? null,
          vendorClaimRef: form.vendorClaimRef,
          vendorCreditExpected: form.vendorCreditExpected,
          createdById: user.id,
        },
        select: { id: true, claimNo: true },
      });

      await writeAuditLog({
        tx,
        action: "CREATE",
        entity: "WarrantyClaim",
        entityId: created.id,
        user,
        summary:
          "Raised warranty claim " +
          created.claimNo +
          " on " +
          product.sku +
          " from " +
          line.invoice.invoiceNo +
          " — " +
          form.complaint.slice(0, 80),
      });

      return created;
    });

    revalidatePath("/dashboard/warranty");
    return { ok: true, data: { claimId: claim.id, claimNo: claim.claimNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═══════════════════════════════════════════════ approve or deny ═══ */

export interface WarrantyDecisionResult {
  claimNo: string;
  approved: boolean;
  creditMemoNo: string | null;
  creditTotal: number;
}

/**
 * Settle a claim.
 *
 * Approving with resolution CREDIT raises and posts a credit memo in the
 * same transaction, so the customer's account and the claim can never
 * disagree about whether they were credited. The credited part is scrapped
 * unless someone explicitly says it is saleable.
 */
export async function decideWarrantyClaim(
  input: WarrantyDecisionValues,
): Promise<ActionResult<WarrantyDecisionResult>> {
  const g = await guard(PERM.WARRANTY_APPROVE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = warrantyDecisionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Please correct the form.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      // Single-decision guard: a double-submitted form decides once.
      const claimed = await tx.warrantyClaim.updateMany({
        where: { id: form.claimId, status: "OPEN" },
        data: {
          status: form.approve ? "APPROVED" : "DENIED",
          resolution: form.resolution,
          approvedById: user.id,
          approvedAt: new Date(),
          denyReason: form.approve ? null : form.denyReason,
          closedAt: form.approve ? null : new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new WarrantyError("That claim has already been decided.");
      }

      const claim = await tx.warrantyClaim.findUniqueOrThrow({
        where: { id: form.claimId },
        include: {
          customer: { select: { id: true, companyName: true } },
          product: { select: { id: true, sku: true, description: true } },
          invoice: { select: { id: true, invoiceNo: true, taxCodeId: true, taxRate: true } },
        },
      });

      if (!form.approve || form.resolution !== "CREDIT") {
        await writeAuditLog({
          tx,
          action: "UPDATE",
          entity: "WarrantyClaim",
          entityId: claim.id,
          user,
          isSensitive: !form.approve,
          summary:
            (form.approve ? "Approved" : "Denied") +
            " warranty claim " +
            claim.claimNo +
            " on " +
            claim.product.sku +
            " (" +
            claim.customer.companyName +
            ") — " +
            (form.approve ? form.resolution : (form.denyReason ?? "")),
        });
        return {
          claimNo: claim.claimNo,
          approved: form.approve,
          creditMemoNo: null,
          creditTotal: 0,
        };
      }

      /* ── approved for credit: raise and post one ─────────────────── */

      const soldLine = await tx.invoiceLine.findUniqueOrThrow({
        where: { id: claim.invoiceLineId },
      });

      // Guard the same way an ordinary return is guarded: the sale cannot
      // be given back more than once.
      const prior = await tx.creditMemo.aggregate({
        where: {
          invoiceId: claim.invoiceId,
          status: { notIn: ["VOID", "DRAFT"] },
        },
        _sum: { total: true },
      });
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id: claim.invoiceId },
        select: { total: true, invoiceNo: true },
      });

      const restock = form.restock;
      const lineInput = [
        {
          itemType: "INVENTORY" as const,
          quantity: num(soldLine.quantity),
          rate: num(soldLine.rate),
          isTaxable: soldLine.isTaxable,
          restock,
          unitCost: num(soldLine.unitCost),
          isCoreReturn: false,
        },
      ];
      const totals = computeCreditTotals(lineInput, num(claim.invoice.taxRate));

      /*
       * A warranty credit reverses tax exactly as an ordinary credit
       * does, through the SAME resolver. Building the credit here but
       * splitting the tax only in credits.ts was a real defect: this
       * path debited the catch-all 2200 account while the sale it
       * reversed had credited the state, county and district
       * separately, so every authority's liability stayed overstated
       * and only the quarterly return would have shown it.
       */
      const taxSplit = await resolveTaxSplit(
        tx,
        claim.invoice.taxCodeId,
        totals.taxableBase,
        totals.taxTotal,
      );

      if (round2(num(prior._sum.total) + totals.total) > num(invoice.total) + 0.005) {
        throw new WarrantyError(
          "Invoice " +
            invoice.invoiceNo +
            " has already been credited " +
            num(prior._sum.total).toFixed(2) +
            " of " +
            num(invoice.total).toFixed(2) +
            ". This claim would give back more than was sold.",
        );
      }

      const creditMemoNo = await nextDocumentNumber(tx, "CREDIT_MEMO");

      const memo = await tx.creditMemo.create({
        data: {
          creditMemoNo,
          customerId: claim.customerId,
          invoiceId: claim.invoiceId,
          creditDate: new Date(),
          reason: "WARRANTY",
          status: "OPEN",
          postedAt: new Date(),
          memo:
            "Warranty claim " +
            claim.claimNo +
            " — " +
            claim.product.sku +
            (restock ? "" : " (part scrapped)"),
          subtotal: totals.subtotal,
          taxCodeId: claim.invoice.taxCodeId,
          taxRate: num(claim.invoice.taxRate),
          taxTotal: totals.taxTotal,
          total: totals.total,
          amountApplied: 0,
          balanceRemaining: totals.total,
          costTotal: totals.costTotal,
          createdById: user.id,
          lines: {
            create: [
              {
                lineNo: 1,
                productId: soldLine.productId,
                isManual: false,
                itemType: "INVENTORY",
                sku: soldLine.sku,
                description:
                  "Warranty — " + (soldLine.description || claim.product.description),
                quantity: num(soldLine.quantity),
                unitOfMeasure: soldLine.unitOfMeasure,
                rate: num(soldLine.rate),
                amount: round2(num(soldLine.quantity) * num(soldLine.rate)),
                isTaxable: soldLine.isTaxable,
                restock,
                unitCost: num(soldLine.unitCost),
                costAmount: restock ? totals.costTotal : 0,
                originalInvoiceLineId: soldLine.id,
              },
            ],
          },
        },
        select: { id: true, creditMemoNo: true },
      });

      if (taxSplit.allocations.length > 0 && totals.taxTotal !== 0) {
        await tx.documentTaxLine.createMany({
          data: taxSplit.allocations.map((t, i) => ({
            creditMemoId: memo.id,
            name: t.name,
            authority: t.authority,
            rate: t.rate,
            // Negative: given back, not charged again.
            taxableBase: -t.taxableBase,
            amount: -t.amount,
            accountId: taxSplit.accountIds[i] ?? null,
          })),
        });
      }

      // A failed part normally does NOT come back into saleable stock.
      if (restock && soldLine.productId) {
        const updated = await tx.product.update({
          where: { id: soldLine.productId },
          data: { quantityOnHand: { increment: num(soldLine.quantity) } },
          select: { quantityOnHand: true },
        });
        await tx.inventoryMovement.create({
          data: {
            productId: soldLine.productId,
            type: "SALE_RETURN",
            quantity: num(soldLine.quantity),
            unitCost: num(soldLine.unitCost),
            balanceAfter: num(updated.quantityOnHand),
            referenceType: "CREDIT_MEMO",
            referenceId: memo.id,
            referenceNumber: memo.creditMemoNo,
            memo: "Warranty return on " + memo.creditMemoNo,
            createdById: user.id,
          },
        });
      }

      const entry = await postJournalEntry({
        tx,
        source: "CREDIT_MEMO",
        memo:
          "Warranty credit " + memo.creditMemoNo + " — " + claim.customer.companyName,
        referenceType: "CreditMemo",
        referenceId: memo.id,
        creditMemoId: memo.id,
        createdById: user.id,
        lines: buildCreditMemoJournalLines({
          customerId: claim.customerId,
          creditMemoNo: memo.creditMemoNo,
          total: totals.total,
          partsCredit: totals.partsCredit,
          serviceCredit: totals.serviceCredit,
          otherCredit: totals.otherCredit,
          coreCredit: totals.coreCredit,
          taxTotal: totals.taxTotal,
          taxSplit: taxSplit.allocations.map((t, i) => ({
            accountNumber: taxSplit.accountNumbers[i] ?? null,
            amount: t.amount,
          })),
          costRestocked: totals.costTotal,
        }),
      });

      await tx.customer.update({
        where: { id: claim.customerId },
        data: { balance: { decrement: totals.total } },
      });

      await tx.warrantyClaim.update({
        where: { id: claim.id },
        data: { creditMemoId: memo.id, closedAt: new Date(), status: "CLOSED" },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "WarrantyClaim",
        entityId: claim.id,
        user,
        summary:
          "Approved warranty claim " +
          claim.claimNo +
          " on " +
          claim.product.sku +
          " (" +
          claim.customer.companyName +
          ") — credited " +
          totals.total.toFixed(2) +
          " on " +
          memo.creditMemoNo +
          (restock ? " (part restocked)" : " (part scrapped, cost stays expensed)") +
          ", " +
          entry.entryNo,
      });

      return {
        claimNo: claim.claimNo,
        approved: true,
        creditMemoNo: memo.creditMemoNo,
        creditTotal: totals.total,
      };
    });

    revalidatePath("/dashboard/warranty");
    revalidatePath("/dashboard/credit-memos");

    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

/* ═════════════════════════════════════════ supplier recovery note ═══ */

/**
 * Record what the supplier has agreed to, or settle the expectation.
 *
 * Deliberately records rather than posts. A supplier's promise is not
 * money; the recovery hits the books when an actual vendor credit arrives
 * against their account.
 */
export async function updateWarrantyVendorClaim(input: {
  claimId: string;
  vendorId: string | null;
  vendorClaimRef: string | null;
  vendorCreditExpected: number;
}): Promise<ActionResult<{ claimNo: string }>> {
  const g = await guard(PERM.WARRANTY_APPROVE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  if (!Number.isFinite(input.vendorCreditExpected) || input.vendorCreditExpected < 0) {
    return { ok: false, error: "Enter a valid expected recovery." };
  }

  try {
    const claimNo = await prisma.$transaction(async (tx) => {
      const before = await tx.warrantyClaim.findUniqueOrThrow({
        where: { id: input.claimId },
        select: {
          claimNo: true,
          vendorId: true,
          vendorClaimRef: true,
          vendorCreditExpected: true,
        },
      });

      await tx.warrantyClaim.update({
        where: { id: input.claimId },
        data: {
          vendorId: input.vendorId,
          vendorClaimRef: input.vendorClaimRef,
          vendorCreditExpected: round2(input.vendorCreditExpected),
        },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "WarrantyClaim",
        entityId: input.claimId,
        user,
        summary:
          "Updated supplier claim on " +
          before.claimNo +
          ": ref " +
          (input.vendorClaimRef ?? "—") +
          ", expecting " +
          round2(input.vendorCreditExpected).toFixed(2) +
          " (was " +
          num(before.vendorCreditExpected).toFixed(2) +
          ")",
      });

      return before.claimNo;
    });

    revalidatePath("/dashboard/warranty");
    return { ok: true, data: { claimNo } };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}
