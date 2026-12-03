"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round4 } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import {
  levelsAfterTransfer, locationBreakdown, quantityAt, transferRefusals,
} from "@/lib/stock-locations";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * Stock transfers and locations (WHS).
 *
 * A transfer changes WHERE stock is, never how much there is, so it writes no
 * journal entry and leaves quantityOnHand alone. History is two TRANSFER rows
 * in the inventory ledger — one out, one in — sharing the transfer's number.
 *
 * Moving stock is an INVENTORY_ADJUST action: the same people who may change
 * a count may change where it is said to be. Creating a location is an
 * administrator's, since it changes the shape of every stock screen.
 */

class TransferError extends Error {}

async function guard(perm: (typeof PERM)[keyof typeof PERM], denied: string) {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) return { error: denied };
    if (err instanceof AuthError) return { error: "Your session has expired. Please sign in again." };
    throw err;
  }
}

export async function transferStock(input: {
  /** SKU as typed or scanned. */
  sku: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: number;
  /** Bin at the destination; ignored when the destination is the default location. */
  toBin?: string | null;
  memo?: string | null;
}): Promise<ActionResult<{ transferNo: string; sku: string }>> {
  const g = await guard(PERM.INVENTORY_ADJUST, "You do not have permission to transfer stock.");
  if ("error" in g) return { ok: false, error: g.error ?? "Not allowed." };
  const { user } = g;

  const sku = (input.sku ?? "").trim();
  if (!sku) return { ok: false, error: "Enter a SKU.", fieldErrors: { sku: "Required" } };
  const quantity = round4(Number(input.quantity));

  try {
    const out = await prisma.$transaction(async (tx) => {
      const found = await tx.product.findFirst({
        where: { OR: [{ sku: { equals: sku, mode: "insensitive" } }, { barcode: sku }] },
        select: { id: true },
      });
      if (!found) throw new TransferError("No part with SKU or barcode " + sku + ".");

      // Lock the part: two transfers of the same part must not both read the
      // same "available" figure and each move the last unit.
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${found.id} FOR UPDATE`;

      const [product, locations, levels] = await Promise.all([
        tx.product.findUniqueOrThrow({
          where: { id: found.id },
          select: { id: true, sku: true, type: true, quantityOnHand: true, averageCost: true },
        }),
        tx.location.findMany({ select: { id: true, name: true, isDefault: true, isActive: true } }),
        tx.stockLevel.findMany({ where: { productId: found.id }, select: { locationId: true, quantity: true } }),
      ]);

      const from = locations.find((l) => l.id === input.fromLocationId);
      const to = locations.find((l) => l.id === input.toLocationId);
      const def = locations.find((l) => l.isDefault);
      if (!from || !to) throw new TransferError("One of those locations no longer exists.");
      if (!def) throw new TransferError("No default location is set. Ask an administrator to set one.");

      const levelRows = levels.map((l) => ({ locationId: l.locationId, quantity: num(l.quantity) }));
      const onHand = num(product.quantityOnHand);
      const breakdown = locationBreakdown(onHand, levelRows, locations);

      const refusals = transferRefusals({
        fromId: from.id,
        toId: to.id,
        quantity,
        availableAtFrom: quantityAt(breakdown, from.id),
        fromActive: from.isActive,
        toActive: to.isActive,
        isStockItem: product.type === "INVENTORY",
      });
      if (refusals.length) throw new TransferError(refusals[0]);

      for (const row of levelsAfterTransfer(levelRows, def.id, from.id, to.id, quantity)) {
        const where = { productId_locationId: { productId: product.id, locationId: row.locationId } };
        if (row.quantity === 0) {
          await tx.stockLevel.deleteMany({ where: { productId: product.id, locationId: row.locationId } });
        } else {
          const bin = row.locationId === to.id ? input.toBin?.trim() || undefined : undefined;
          await tx.stockLevel.upsert({
            where,
            update: { quantity: row.quantity, ...(bin ? { bin } : {}) },
            create: { productId: product.id, locationId: row.locationId, quantity: row.quantity, bin: bin ?? null },
          });
        }
      }

      const transferNo = await nextDocumentNumber(tx, "STOCK_TRANSFER");
      const memo = input.memo?.trim() || null;
      const transfer = await tx.stockTransfer.create({
        data: {
          transferNo,
          productId: product.id,
          fromLocationId: from.id,
          toLocationId: to.id,
          quantity,
          memo,
          createdById: user.id,
          createdByName: user.fullName,
        },
        select: { id: true },
      });

      const base = {
        productId: product.id,
        type: "TRANSFER" as const,
        unitCost: num(product.averageCost),
        balanceAfter: onHand, // the total does not change
        referenceType: "TRANSFER",
        referenceId: transfer.id,
        referenceNumber: transferNo,
        createdById: user.id,
      };
      await tx.inventoryMovement.create({
        data: { ...base, quantity: -quantity, memo: "Out of " + from.name + " to " + to.name + (memo ? " — " + memo : "") },
      });
      await tx.inventoryMovement.create({
        data: { ...base, quantity, memo: "Into " + to.name + " from " + from.name + (memo ? " — " + memo : "") },
      });

      await writeAuditLog({
        tx,
        action: "UPDATE",
        entity: "StockTransfer",
        entityId: transfer.id,
        summary: transferNo + ": moved " + quantity + " x " + product.sku + " from " + from.name + " to " + to.name,
        user,
      });

      return { transferNo, sku: product.sku };
    });

    revalidatePath("/dashboard/items/locations");
    return { ok: true, data: out };
  } catch (err) {
    if (err instanceof TransferError) return { ok: false, error: err.message };
    return { ok: false, error: "The transfer could not be saved. Nothing was moved." };
  }
}

export async function createLocation(input: {
  code: string;
  name: string;
}): Promise<ActionResult<{ id: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS, "Only an administrator can add a location.");
  if ("error" in g) return { ok: false, error: g.error ?? "Not allowed." };

  const code = (input.code ?? "").trim().toUpperCase();
  const name = (input.name ?? "").trim();
  if (!/^[A-Z0-9-]{2,12}$/.test(code)) {
    return { ok: false, error: "Code must be 2 to 12 letters, digits or dashes.", fieldErrors: { code: "Invalid" } };
  }
  if (!name) return { ok: false, error: "Enter a name.", fieldErrors: { name: "Required" } };

  const clash = await prisma.location.findUnique({ where: { code }, select: { id: true } });
  if (clash) return { ok: false, error: "Location code " + code + " is already in use.", fieldErrors: { code: "In use" } };

  const row = await prisma.location.create({ data: { code, name }, select: { id: true } });
  await writeAuditLog({
    action: "CREATE",
    entity: "Location",
    entityId: row.id,
    summary: "Added location " + code + " — " + name,
    user: g.user,
  });
  revalidatePath("/dashboard/items/locations");
  return { ok: true, data: row };
}

/**
 * Rename a location, or take it out of use.
 *
 * A location is never deleted: transfers and bills point at it. It can be
 * made inactive, but not while it is the default (sales and receipts land
 * there) and not while stock is still recorded at it (the units would vanish
 * from every screen without having moved).
 */
export async function updateLocation(
  id: string,
  input: { name: string; isActive: boolean },
): Promise<ActionResult<{ id: string }>> {
  const g = await guard(PERM.ADMIN_SETTINGS, "Only an administrator can change a location.");
  if ("error" in g) return { ok: false, error: g.error ?? "Not allowed." };

  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "Enter a name." };

  const loc = await prisma.location.findUnique({
    where: { id },
    select: { id: true, code: true, name: true, isDefault: true, isActive: true, _count: { select: { stockLevels: true } } },
  });
  if (!loc) return { ok: false, error: "That location no longer exists." };

  if (!input.isActive && loc.isActive) {
    if (loc.isDefault) return { ok: false, error: "The default location cannot be made inactive." };
    if (loc._count.stockLevels > 0) {
      return {
        ok: false,
        error: loc._count.stockLevels + " part(s) still have stock at " + loc.name + ". Transfer it out first.",
      };
    }
  }

  await prisma.location.update({ where: { id }, data: { name, isActive: input.isActive } });
  await writeAuditLog({
    action: "UPDATE",
    entity: "Location",
    entityId: id,
    summary:
      "Location " + loc.code + ": " +
      ([
        name !== loc.name ? "renamed " + loc.name + " -> " + name : null,
        input.isActive !== loc.isActive ? (input.isActive ? "reactivated" : "made inactive") : null,
      ].filter(Boolean).join(", ") || "saved unchanged"),
    user: g.user,
  });
  revalidatePath("/dashboard/items/locations");
  return { ok: true, data: { id } };
}
