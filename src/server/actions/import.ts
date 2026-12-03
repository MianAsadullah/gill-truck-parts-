"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/sequence";
import {
  parseCsv, toRecords, validateParts, validateCompanies, CsvError,
  type RowIssue,
} from "@/lib/import-csv";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * CSV import (MIG): preview, then import.
 *
 * Both calls take the raw file text and run the same validation, so the
 * preview cannot promise something the import then refuses. The import never
 * trusts a result computed in the browser: it re-validates from the text.
 *
 * It is an administrator's job (ADMIN_SETTINGS). Bulk-creating thousands of
 * parts or customers is a one-off migration step, not counter work, and there
 * is no per-row undo, so it sits behind the strictest ordinary grant.
 *
 * Duplicates are skipped and reported, never merged or overwritten. Merging
 * would let a re-run silently rewrite prices on parts people are selling.
 */

export type ImportKind = "parts" | "customers" | "vendors";

const MAX_BYTES = 2_000_000;
const MAX_ROWS = 20_000;
const SHOWN = 200;

export interface ImportSummary {
  kind: ImportKind;
  total: number;
  importable: number;
  duplicates: number;
  errors: number;
  /** First rows of each problem list, for display; the full log is the CSV. */
  errorRows: RowIssue[];
  duplicateRows: RowIssue[];
  fatal: string | null;
  /** Present only after a real import. */
  imported?: number;
}

async function guard() {
  try {
    return { user: await requirePermission(PERM.ADMIN_SETTINGS) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "Only an administrator can import data." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

async function analyse(kind: ImportKind, text: string) {
  if (text.length > MAX_BYTES) {
    throw new CsvError("The file is larger than 2 MB. Split it into smaller files.");
  }
  const { headers, records } = toRecords(parseCsv(text));
  if (records.length > MAX_ROWS) {
    throw new CsvError("The file has more than " + MAX_ROWS + " rows. Split it into smaller files.");
  }

  if (kind === "parts") {
    const [skus, barcodes] = await Promise.all([
      prisma.product.findMany({ select: { sku: true } }),
      prisma.product.findMany({ where: { barcode: { not: null } }, select: { barcode: true } }),
    ]);
    return {
      kind,
      total: records.length,
      result: validateParts(headers, records, {
        skus: new Set(skus.map((p) => p.sku)),
        barcodes: new Set(barcodes.map((p) => p.barcode as string)),
      }),
    } as const;
  }

  const names =
    kind === "customers"
      ? (await prisma.customer.findMany({ select: { companyName: true } })).map((c) => c.companyName)
      : (await prisma.vendor.findMany({ select: { companyName: true } })).map((v) => v.companyName);
  return {
    kind,
    total: records.length,
    result: validateCompanies(headers, records, new Set(names), kind === "customers" ? "customer" : "vendor"),
  } as const;
}

function summarize(a: Awaited<ReturnType<typeof analyse>>): ImportSummary {
  return {
    kind: a.kind,
    total: a.total,
    importable: a.result.valid.length,
    duplicates: a.result.duplicates.length,
    errors: a.result.errors.length,
    errorRows: a.result.errors.slice(0, SHOWN),
    duplicateRows: a.result.duplicates.slice(0, SHOWN),
    fatal: a.result.fatal,
  };
}

export async function previewImport(
  kind: ImportKind,
  text: string,
): Promise<ActionResult<ImportSummary>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error ?? "Not allowed." };
  try {
    return { ok: true, data: summarize(await analyse(kind, text)) };
  } catch (err) {
    if (err instanceof CsvError) return { ok: false, error: err.message };
    throw err;
  }
}

export async function runImport(
  kind: ImportKind,
  text: string,
): Promise<ActionResult<ImportSummary>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error ?? "Not allowed." };
  const { user } = g;

  let a;
  try {
    a = await analyse(kind, text);
  } catch (err) {
    if (err instanceof CsvError) return { ok: false, error: err.message };
    throw err;
  }
  if (a.result.fatal) return { ok: false, error: a.result.fatal };
  if (a.result.valid.length === 0) {
    return { ok: false, error: "There are no importable rows. Nothing was changed." };
  }

  try {
    // One transaction: a failure part-way leaves the database untouched
    // instead of half a price list.
    await prisma.$transaction(
      async (tx) => {
        if (a.kind === "parts") {
          const rows = (a.result as ReturnType<typeof validateParts>).valid;
          await tx.product.createMany({
            data: rows.map(({ data: d }) => ({
              sku: d.sku,
              type: "INVENTORY" as const,
              description: d.description,
              unitOfMeasure: d.unitOfMeasure,
              barcode: d.barcode,
              binLocation: d.binLocation,
              standardPrice: d.standardPrice,
              minimumPrice: d.minimumPrice,
              reorderPoint: d.reorderPoint,
              reorderQuantity: d.reorderQuantity,
              coreCharge: d.coreCharge,
              isTaxable: d.isTaxable,
            })),
          });
        } else {
          const rows = (a.result as ReturnType<typeof validateCompanies>).valid;
          // Numbers are reserved one at a time inside the transaction so
          // they stay gap-free and cannot collide with a live customer.
          for (const { data: d } of rows) {
            if (a.kind === "customers") {
              await tx.customer.create({
                data: {
                  customerNo: await nextDocumentNumber(tx, "CUSTOMER"),
                  companyName: d.companyName,
                  contactName: d.contactName,
                  email: d.email,
                  phone: d.phone,
                  billingAddress1: d.address1,
                  city: d.city,
                  state: d.state,
                  postalCode: d.postalCode,
                  creditLimit: d.creditLimit,
                  taxExempt: d.taxExempt,
                  notes: d.notes,
                },
              });
            } else {
              await tx.vendor.create({
                data: {
                  vendorNo: await nextDocumentNumber(tx, "VENDOR"),
                  companyName: d.companyName,
                  contactName: d.contactName,
                  email: d.email,
                  phone: d.phone,
                  address1: d.address1,
                  city: d.city,
                  state: d.state,
                  postalCode: d.postalCode,
                  notes: d.notes,
                },
              });
            }
          }
        }
        await writeAuditLog({
          tx,
          action: "CREATE",
          entity: "Import",
          summary:
            "Imported " + a.result.valid.length + " " + a.kind + " (" +
            a.result.duplicates.length + " duplicates skipped, " +
            a.result.errors.length + " rows rejected)",
          user,
        });
      },
      { timeout: 60_000 },
    );
  } catch {
    return { ok: false, error: "The import failed and nothing was saved. Try again, or split the file." };
  }

  revalidatePath("/dashboard/items");
  revalidatePath("/dashboard/customers");
  revalidatePath("/dashboard/vendors");
  return { ok: true, data: { ...summarize(a), imported: a.result.valid.length } };
}
