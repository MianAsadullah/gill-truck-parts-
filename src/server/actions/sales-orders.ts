"use server";

import { revalidatePath } from "next/cache";
import { prisma, type Tx } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { extend, num, round2, round4 } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { checkLinePrice, resolvePrice, type PriceLevelName } from "@/lib/pricing";
import {
  actionRefusal, editDeltas, orderSubtotal, reservationDeltas, statusAfter,
  type OrderAction, type OrderLineQty, type OrderStatus,
} from "@/lib/sales-order";
import { invoiceInputFromOrder } from "@/lib/sales-order-invoice";
import { createInvoice } from "@/server/actions/invoices";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";

/**
 * Quotes and sales orders (SO).
 *
 * An order never posts to the ledger and never moves stock. A confirmed
 * (OPEN) order raises quantityCommitted so the shelf count shows what is
 * already promised; reservationDeltas is the only thing that computes those
 * changes. The sale happens at conversion, through createInvoice.
 *
 * Prices below a part's minimum are refused here outright, for every role.
 * The override that permits one is recorded against an invoice line with a
 * manager's code; an order has nowhere to keep that, so a below-minimum deal
 * is written on the invoice screen, where the approval is captured.
 */

class OrderError extends Error {}

async function guard(): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(PERM.SALES_CREATE_INVOICE) };
  } catch (err) {
    if (err instanceof PermissionError) return { error: "You do not have permission to work with sales orders." };
    if (err instanceof AuthError) return { error: "Your session has expired. Please sign in again." };
    throw err;
  }
}

async function applyDeltas(tx: Tx, deltas: Map<string, number>) {
  // Stable order so two orders touching the same parts cannot deadlock.
  for (const id of [...deltas.keys()].sort()) {
    await tx.product.update({
      where: { id },
      data: { quantityCommitted: { increment: deltas.get(id) as number } },
    });
  }
}

const MAX_LINES = 100;

interface BuiltLine {
  productId: string; sku: string; description: string;
  itemType: "INVENTORY" | "NON_INVENTORY" | "SERVICE" | "OTHER_CHARGE";
  quantity: number; unitOfMeasure: string; rate: number; amount: number; isTaxable: boolean;
}

/**
 * Resolve typed lines into priced, checked order lines. Shared by create and
 * edit so an edit cannot get a price past the floor that a new order could not.
 */
async function buildLines(
  customer: { id: string; priceLevel: string; discountPct: Parameters<typeof num>[0] },
  rawLines: { sku: string; quantity: number; rate: number | null }[],
): Promise<{ built: BuiltLine[]; fieldErrors: Record<string, string> }> {
  const fieldErrors: Record<string, string> = {};
  const built: BuiltLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const sku = raw.sku.trim();
    const quantity = round4(Number(raw.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      fieldErrors["lines." + i + ".quantity"] = "Quantity must be greater than zero";
      continue;
    }
    const product = await prisma.product.findFirst({
      where: { OR: [{ sku: { equals: sku, mode: "insensitive" } }, { barcode: sku }] },
      select: {
        id: true, sku: true, description: true, type: true, unitOfMeasure: true, isTaxable: true,
        isActive: true, standardPrice: true, minimumPrice: true,
      },
    });
    if (!product) { fieldErrors["lines." + i + ".sku"] = "No part with SKU or barcode " + sku; continue; }
    if (!product.isActive) { fieldErrors["lines." + i + ".sku"] = product.sku + " is inactive"; continue; }

    const pricing = {
      id: product.id, sku: product.sku,
      standardPrice: num(product.standardPrice), minimumPrice: num(product.minimumPrice),
    };
    let rate: number;
    if (raw.rate === null || raw.rate === undefined || Number.isNaN(Number(raw.rate))) {
      const negotiated = await prisma.customerPrice.findUnique({
        where: { customerId_productId: { customerId: customer.id, productId: product.id } },
        select: { price: true },
      });
      rate = resolvePrice(
        pricing,
        { priceLevel: customer.priceLevel as PriceLevelName, discountPct: num(customer.discountPct) },
        negotiated ? num(negotiated.price) : null,
      ).price;
    } else {
      rate = round2(Number(raw.rate));
    }

    const check = checkLinePrice(pricing, rate, quantity);
    if (check.status === "invalid") { fieldErrors["lines." + i + ".rate"] = "Price must be zero or greater"; continue; }
    if (check.status === "below_minimum") {
      fieldErrors["lines." + i + ".rate"] =
        product.sku + " cannot be quoted below " + check.minimumPrice.toFixed(2) +
        ". A below-minimum price needs manager approval on the invoice screen.";
      continue;
    }

    built.push({
      productId: product.id, sku: product.sku, description: product.description, itemType: product.type,
      quantity, unitOfMeasure: product.unitOfMeasure, rate, amount: extend(quantity, rate), isTaxable: product.isTaxable,
    });
  }

  return { built, fieldErrors };

}


export async function createSalesOrder(input: {
  customerId: string;
  /** false = save as a quote; true = confirmed order that reserves stock. */
  confirm: boolean;
  expiresOn?: string | null;
  poNumber?: string | null;
  memo?: string | null;
  lines: { sku: string; quantity: number; rate: number | null }[];
}): Promise<ActionResult<{ id: string; orderNo: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const rawLines = (input.lines ?? []).filter((l) => (l.sku ?? "").trim() !== "");
  if (rawLines.length === 0) return { ok: false, error: "Add at least one line." };
  if (rawLines.length > MAX_LINES) return { ok: false, error: "An order can have at most " + MAX_LINES + " lines." };

  const expiresOn = input.expiresOn ? parseFormDate(input.expiresOn) : null;
  if (input.expiresOn && !expiresOn) return { ok: false, error: "Enter a valid expiry date." };

  const customer = await prisma.customer.findUnique({
    where: { id: input.customerId ?? "" },
    select: { id: true, companyName: true, isActive: true, priceLevel: true, discountPct: true },
  });
  if (!customer) return { ok: false, error: "Select a customer.", fieldErrors: { customerId: "Required" } };
  if (!customer.isActive) return { ok: false, error: customer.companyName + " is marked inactive." };

  const { built, fieldErrors } = await buildLines(customer, rawLines);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, error: Object.values(fieldErrors)[0], fieldErrors };
  }

  const status: OrderStatus = input.confirm ? "OPEN" : "QUOTE";
  try {
    const out = await prisma.$transaction(async (tx) => {
      const orderNo = await nextDocumentNumber(tx, "SALES_ORDER");
      const order = await tx.salesOrder.create({
        data: {
          orderNo,
          customerId: customer.id,
          status,
          expiresOn: status === "QUOTE" ? expiresOn : null,
          poNumber: input.poNumber?.trim() || null,
          memo: input.memo?.trim() || null,
          subtotal: orderSubtotal(built),
          createdById: user.id,
          createdByName: user.fullName,
          lines: { create: built.map((l, i) => ({ ...l, lineNo: i + 1 })) },
        },
        select: { id: true },
      });
      await applyDeltas(tx, reservationDeltas(null, status, toQty(built)));
      await writeAuditLog({
        tx, user, action: "CREATE", entity: "SalesOrder", entityId: order.id,
        summary: (status === "QUOTE" ? "Quote " : "Sales order ") + orderNo + " for " + customer.companyName +
          ", " + built.length + " line(s), " + orderSubtotal(built).toFixed(2),
      });
      return { id: order.id, orderNo };
    });
    revalidatePath("/dashboard/sales-orders");
    return { ok: true, data: out };
  } catch {
    return { ok: false, error: "The order could not be saved. Nothing was reserved." };
  }
}

function toQty(lines: { productId: string; itemType: string; quantity: number }[]): OrderLineQty[] {
  return lines.map((l) => ({ productId: l.productId, isStocked: l.itemType === "INVENTORY", quantity: l.quantity }));
}

/**
 * Edit a quote or an open order: replace its lines and details.
 *
 * The customer cannot be changed (prices were resolved for that customer;
 * a different one is a different order). For an OPEN order the old
 * reservation is released and the new one taken in the same transaction, so
 * committed stock always matches the lines as saved.
 */
export async function updateSalesOrder(
  id: string,
  input: {
    expiresOn?: string | null;
    poNumber?: string | null;
    memo?: string | null;
    lines: { sku: string; quantity: number; rate: number | null }[];
  },
): Promise<ActionResult<{ id: string; orderNo: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const rawLines = (input.lines ?? []).filter((l) => (l.sku ?? "").trim() !== "");
  if (rawLines.length === 0) return { ok: false, error: "Add at least one line." };
  if (rawLines.length > MAX_LINES) return { ok: false, error: "An order can have at most " + MAX_LINES + " lines." };
  const expiresOn = input.expiresOn ? parseFormDate(input.expiresOn) : null;
  if (input.expiresOn && !expiresOn) return { ok: false, error: "Enter a valid expiry date." };

  const head = await prisma.salesOrder.findUnique({
    where: { id },
    select: { customer: { select: { id: true, priceLevel: true, discountPct: true } } },
  });
  if (!head) return { ok: false, error: "That order no longer exists." };

  const { built, fieldErrors } = await buildLines(head.customer, rawLines);
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, error: Object.values(fieldErrors)[0], fieldErrors };
  }

  try {
    const out = await prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      const status = order.status as OrderStatus;
      if (status !== "QUOTE" && status !== "OPEN") {
        throw new OrderError("Only a quote or an open order can be edited.");
      }
      await applyDeltas(
        tx,
        editDeltas(status, toQty(order.lines.map((l) => ({ ...l, quantity: num(l.quantity) }))), toQty(built)),
      );

      await tx.salesOrderLine.deleteMany({ where: { orderId: id } });
      await tx.salesOrder.update({
        where: { id },
        data: {
          expiresOn: status === "QUOTE" ? expiresOn : null,
          poNumber: input.poNumber?.trim() || null,
          memo: input.memo?.trim() || null,
          subtotal: orderSubtotal(built),
          lines: { create: built.map((l, i) => ({ ...l, lineNo: i + 1 })) },
        },
      });
      await writeAuditLog({
        tx, user, action: "UPDATE", entity: "SalesOrder", entityId: id,
        summary: order.orderNo + " edited: " + order.lines.length + " -> " + built.length + " line(s), subtotal " +
          num(order.subtotal).toFixed(2) + " -> " + orderSubtotal(built).toFixed(2),
      });
      return { id, orderNo: order.orderNo };
    });
    revalidatePath("/dashboard/sales-orders");
    revalidatePath("/dashboard/sales-orders/" + id);
    return { ok: true, data: out };
  } catch (err) {
    if (err instanceof OrderError) return { ok: false, error: err.message };
    return { ok: false, error: "The order could not be saved. Nothing was changed." };
  }
}

/** Lock the order row and load it. Must be called inside a transaction. */
async function lockOrder(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${id} FOR UPDATE`;
  const order = await tx.salesOrder.findUnique({ where: { id }, include: { lines: { orderBy: { lineNo: "asc" } } } });
  if (!order) throw new OrderError("That order no longer exists.");
  return order;
}

async function transition(tx: Tx, id: string, action: OrderAction, user: AuthUser) {
  const order = await lockOrder(tx, id);
  const before = order.status as OrderStatus;
  const refusal = actionRefusal({ status: before, hasInvoice: !!order.invoiceId }, action);
  if (refusal) throw new OrderError(refusal);
  const after = statusAfter(action);
  await applyDeltas(
    tx,
    reservationDeltas(before, after, toQty(order.lines.map((l) => ({ ...l, quantity: num(l.quantity) })))),
  );
  await tx.salesOrder.update({ where: { id }, data: { status: after } });
  await writeAuditLog({
    tx, user, action: "UPDATE", entity: "SalesOrder", entityId: id,
    summary: order.orderNo + ": " + before + " -> " + after + " (" + action + ")",
  });
  return { order, before };
}

export async function changeSalesOrder(
  id: string,
  action: "confirm" | "cancel" | "reopen",
): Promise<ActionResult<{ status: string; invoiceId?: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;
  if (!["confirm", "cancel", "reopen"].includes(action)) return { ok: false, error: "Unknown action." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      if (action === "reopen") {
        // A conversion may have created the invoice and then failed to
        // record the link. Reopening would allow a second invoice for the
        // same order, so look for the first one and link it instead.
        const order = await lockOrder(tx, id);
        if (order.status === "FULFILLED" && !order.invoiceId) {
          const orphan = await tx.invoice.findFirst({
            where: {
              customerId: order.customerId,
              status: { not: "VOID" },
              memo: { startsWith: "From sales order " + order.orderNo },
              createdAt: { gte: order.createdAt },
            },
            select: { id: true, invoiceNo: true },
          });
          if (orphan) {
            await tx.salesOrder.update({ where: { id }, data: { invoiceId: orphan.id } });
            await writeAuditLog({
              tx, user, action: "UPDATE", entity: "SalesOrder", entityId: id,
              summary: order.orderNo + ": linked to existing invoice " + orphan.invoiceNo + " instead of reopening",
            });
            return { status: "FULFILLED", invoiceId: orphan.id };
          }
        }
      }
      await transition(tx, id, action, user);
      return { status: statusAfter(action) as string };
    });
    revalidatePath("/dashboard/sales-orders");
    revalidatePath("/dashboard/sales-orders/" + id);
    return { ok: true, data: out };
  } catch (err) {
    if (err instanceof OrderError) return { ok: false, error: err.message };
    return { ok: false, error: "The order could not be updated." };
  }
}

/**
 * Convert an order to an invoice.
 *
 * createInvoice runs its own transaction, so this cannot be one atomic step.
 * The order of operations is chosen so that the failure it can leave behind
 * is the harmless one:
 *
 *   1. claim the order (-> FULFILLED, reservation released) under a row lock,
 *      so two people clicking Convert cannot both proceed
 *   2. raise the invoice
 *   3a. success: record the invoice on the order
 *   3b. refused: put the order back exactly as it was
 *
 * If the process dies between 2 and 3a, the order reads FULFILLED with no
 * invoice linked. That is visible on the order, and "reopen" finds the
 * invoice and links it. The alternative ordering could leave two invoices
 * for one order, which nobody would notice until the customer did.
 */
export async function convertSalesOrder(
  id: string,
): Promise<ActionResult<{ invoiceId: string; invoiceNo: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  let claimed;
  try {
    claimed = await prisma.$transaction((tx) => transition(tx, id, "convert", user));
  } catch (err) {
    if (err instanceof OrderError) return { ok: false, error: err.message };
    return { ok: false, error: "The order could not be converted." };
  }
  const { order, before } = claimed;

  const restore = async () => {
    await prisma.$transaction(async (tx) => {
      const now = await lockOrder(tx, id);
      if (now.status !== "FULFILLED" || now.invoiceId) return;
      await applyDeltas(
        tx,
        reservationDeltas("FULFILLED", before, toQty(now.lines.map((l) => ({ ...l, quantity: num(l.quantity) })))),
      );
      await tx.salesOrder.update({ where: { id }, data: { status: before } });
      await writeAuditLog({
        tx, user, action: "UPDATE", entity: "SalesOrder", entityId: id,
        summary: now.orderNo + ": conversion refused, restored to " + before,
      });
    });
  };

  let result;
  try {
    const [customer, settings, products] = await Promise.all([
      prisma.customer.findUnique({ where: { id: order.customerId }, select: { termsId: true, taxCodeId: true } }),
      prisma.companySettings.findUnique({ where: { id: "default" }, select: { defaultTaxCodeId: true } }),
      prisma.product.findMany({
        where: { id: { in: order.lines.map((l) => l.productId) } },
        select: { id: true, coreCharge: true },
      }),
    ]);
    result = await createInvoice(
      invoiceInputFromOrder(
        {
          orderNo: order.orderNo,
          customerId: order.customerId,
          poNumber: order.poNumber,
          memo: order.memo,
          lines: order.lines.map((l) => ({
            productId: l.productId, sku: l.sku, description: l.description, itemType: l.itemType,
            quantity: num(l.quantity), unitOfMeasure: l.unitOfMeasure, rate: num(l.rate), isTaxable: l.isTaxable,
          })),
        },
        {
          today: new Date(),
          termsId: customer?.termsId ?? null,
          taxCodeId: customer?.taxCodeId ?? settings?.defaultTaxCodeId ?? null,
          repId: user.id,
          coreCharges: new Map(products.map((p) => [p.id, num(p.coreCharge)])),
        },
      ),
    );
  } catch {
    await restore().catch(() => undefined);
    return { ok: false, error: "The invoice could not be raised. The order is unchanged." };
  }

  if (!result.ok) {
    await restore().catch(() => undefined);
    return { ok: false, error: "Not converted: " + result.error };
  }

  try {
    await prisma.salesOrder.update({ where: { id }, data: { invoiceId: result.data.id } });
  } catch {
    // The invoice exists; the link did not save. "Reopen" on the order will
    // find and link it. Say so rather than report a clean success.
    return {
      ok: false,
      error:
        "Invoice " + result.data.invoiceNo + " was created, but could not be linked to the order. " +
        "Open the order and choose Reopen to link it. Do not convert again.",
    };
  }

  revalidatePath("/dashboard/sales-orders");
  revalidatePath("/dashboard/sales-orders/" + id);
  return { ok: true, data: { invoiceId: result.data.id, invoiceNo: result.data.invoiceNo } };
}
