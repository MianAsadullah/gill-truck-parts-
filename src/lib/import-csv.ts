/**
 * Data import (MIG): CSV parsing and row validation.
 *
 * Moving a shop onto this system means loading its parts list, customers
 * and suppliers from spreadsheets. The rule for all of it: a bad row is
 * reported, never "fixed" and never allowed to damage the rows around it.
 *
 *  - Rows are validated against the file AND against what is already in the
 *    database (duplicate SKU, barcode, company name), so a re-uploaded file
 *    cannot create a second copy of everything.
 *  - Every problem carries its spreadsheet row number, so the error log can
 *    be handed back to whoever prepared the file.
 *  - Nothing here touches the database; the caller supplies what already
 *    exists. That keeps it testable, and keeps "preview" and "import" using
 *    exactly the same checks.
 *
 * Opening stock and legacy transactions are deliberately NOT imported here.
 * Stock has to arrive through receipts or an adjustment so it is valued and
 * journalled; a CSV that just sets quantityOnHand would put units on the
 * shelf with nothing on the books to match them.
 */

/* ───────────────────────────────────────────────────────── CSV parsing */

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvError";
  }
}

/** RFC 4180: quoted fields, doubled quotes, embedded commas and newlines, CRLF or LF, optional BOM. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (c === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else {
      field += c;
      i++;
    }
  }
  if (inQuotes) throw new CsvError("The file ends inside a quoted field. Check for a missing closing quote.");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop rows that are entirely blank (a trailing newline, spacer lines).
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** "Standard Price" / "standard_price" / "STANDARDPRICE" -> "standardprice". */
export function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface CsvRecord {
  /** 1-based spreadsheet row number (the header is row 1). */
  row: number;
  values: Record<string, string>;
}

export function toRecords(rows: string[][]): { headers: string[]; records: CsvRecord[] } {
  if (rows.length === 0) throw new CsvError("The file is empty.");
  const headers = rows[0].map(normalizeHeader);
  const records = rows.slice(1).map((r, idx) => {
    const values: Record<string, string> = {};
    headers.forEach((h, c) => {
      if (h) values[h] = (r[c] ?? "").trim();
    });
    return { row: idx + 2, values };
  });
  return { headers, records };
}

/* ──────────────────────────────────────────────────────── field helpers */

/** "$1,234.50" / "1234.5" / "(12.00)" -> number, or null when it is not an amount. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (s === "") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$,\s]/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

export function parseBool(raw: string, fallback: boolean): boolean | null {
  const s = raw.trim().toLowerCase();
  if (s === "") return fallback;
  if (["y", "yes", "true", "1", "x"].includes(s)) return true;
  if (["n", "no", "false", "0"].includes(s)) return false;
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ─────────────────────────────────────────────────────────── results */

export interface RowIssue {
  row: number;
  field: string;
  message: string;
}

export interface ValidationResult<T> {
  valid: { row: number; data: T }[];
  errors: RowIssue[];
  /** Rows skipped because the thing already exists, in the file or the database. */
  duplicates: RowIssue[];
}

function missingColumns(headers: string[], required: string[]): string | null {
  const missing = required.filter((r) => !headers.includes(r));
  return missing.length ? "Missing required column(s): " + missing.join(", ") + "." : null;
}

/* ─────────────────────────────────────────────────────────────── parts */

export interface PartImport {
  sku: string;
  description: string;
  standardPrice: number;
  minimumPrice: number;
  barcode: string | null;
  binLocation: string | null;
  unitOfMeasure: string;
  reorderPoint: number;
  reorderQuantity: number;
  coreCharge: number;
  isTaxable: boolean;
}

export const PART_COLUMNS = {
  required: ["sku", "description", "standardprice"],
  optional: ["minimumprice", "barcode", "binlocation", "unit", "reorderpoint", "reorderquantity", "corecharge", "taxable"],
};

export function validateParts(
  headers: string[],
  records: CsvRecord[],
  existing: { skus: Set<string>; barcodes: Set<string> },
): ValidationResult<PartImport> & { fatal: string | null } {
  const fatal = missingColumns(headers, PART_COLUMNS.required);
  const out: ValidationResult<PartImport> & { fatal: string | null } = {
    valid: [], errors: [], duplicates: [], fatal,
  };
  if (fatal) return out;

  const skuSeen = new Map<string, number>();
  const barcodeSeen = new Map<string, number>();
  const existingSkus = new Set([...existing.skus].map((s) => s.toLowerCase()));

  for (const { row, values: v } of records) {
    const problems: RowIssue[] = [];
    const bad = (field: string, message: string) => problems.push({ row, field, message });

    const sku = v.sku ?? "";
    if (!sku) bad("sku", "SKU is required.");
    else if (sku.length > 60) bad("sku", "SKU is longer than 60 characters.");

    const description = v.description ?? "";
    if (!description) bad("description", "Description is required.");

    const standardPrice = parseAmount(v.standardprice ?? "");
    if (standardPrice === null) bad("standardPrice", "Standard price must be a number.");
    else if (standardPrice < 0) bad("standardPrice", "Standard price cannot be negative.");

    // A blank minimum defaults to the standard price: the safe reading, since
    // it means "never sell below list" until someone sets a real floor.
    let minimumPrice = standardPrice ?? 0;
    if ((v.minimumprice ?? "") !== "") {
      const m = parseAmount(v.minimumprice);
      if (m === null || m < 0) bad("minimumPrice", "Minimum price must be a non-negative number.");
      else {
        minimumPrice = m;
        if (standardPrice !== null && m > standardPrice) {
          bad("minimumPrice", "Minimum price is higher than the standard price.");
        }
      }
    }

    const num = (key: string, label: string) => {
      if ((v[key] ?? "") === "") return 0;
      const n = parseAmount(v[key]);
      if (n === null || n < 0) {
        bad(label, label + " must be a non-negative number.");
        return 0;
      }
      return n;
    };
    const reorderPoint = num("reorderpoint", "reorderPoint");
    const reorderQuantity = num("reorderquantity", "reorderQuantity");
    const coreCharge = num("corecharge", "coreCharge");

    const taxable = parseBool(v.taxable ?? "", true);
    if (taxable === null) bad("taxable", "Taxable must be yes or no.");

    const barcode = (v.barcode ?? "") || null;

    if (problems.length) {
      out.errors.push(...problems);
      continue;
    }

    const skuKey = sku.toLowerCase();
    if (existingSkus.has(skuKey)) {
      out.duplicates.push({ row, field: "sku", message: sku + " already exists in the system." });
      continue;
    }
    if (skuSeen.has(skuKey)) {
      out.duplicates.push({ row, field: "sku", message: sku + " repeats row " + skuSeen.get(skuKey) + " of this file." });
      continue;
    }
    if (barcode) {
      if (existing.barcodes.has(barcode)) {
        out.errors.push({ row, field: "barcode", message: "Barcode " + barcode + " is already assigned to another part." });
        continue;
      }
      if (barcodeSeen.has(barcode)) {
        out.errors.push({ row, field: "barcode", message: "Barcode " + barcode + " repeats row " + barcodeSeen.get(barcode) + " of this file." });
        continue;
      }
      barcodeSeen.set(barcode, row);
    }
    skuSeen.set(skuKey, row);

    out.valid.push({
      row,
      data: {
        sku, description, standardPrice: standardPrice!, minimumPrice, barcode,
        binLocation: (v.binlocation ?? "") || null,
        unitOfMeasure: (v.unit ?? "") || "EA",
        reorderPoint, reorderQuantity, coreCharge,
        isTaxable: taxable as boolean,
      },
    });
  }
  return out;
}

/* ──────────────────────────────────── customers and vendors (companies) */

export interface CompanyImport {
  companyName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  notes: string | null;
  /** Customers only. */
  creditLimit: number;
  taxExempt: boolean;
}

export const COMPANY_COLUMNS = {
  required: ["companyname"],
  optional: ["contactname", "email", "phone", "address", "city", "state", "postalcode", "notes", "creditlimit", "taxexempt"],
};

export function validateCompanies(
  headers: string[],
  records: CsvRecord[],
  existingNames: Set<string>,
  kind: "customer" | "vendor",
): ValidationResult<CompanyImport> & { fatal: string | null } {
  const fatal = missingColumns(headers, COMPANY_COLUMNS.required);
  const out: ValidationResult<CompanyImport> & { fatal: string | null } = {
    valid: [], errors: [], duplicates: [], fatal,
  };
  if (fatal) return out;

  const existing = new Set([...existingNames].map((n) => n.trim().toLowerCase()));
  const seen = new Map<string, number>();

  for (const { row, values: v } of records) {
    const problems: RowIssue[] = [];
    const bad = (field: string, message: string) => problems.push({ row, field, message });

    const companyName = v.companyname ?? "";
    if (!companyName) bad("companyName", "Company name is required.");

    const email = (v.email ?? "") || null;
    if (email && !EMAIL.test(email)) bad("email", "Email address is not valid.");

    let creditLimit = 0;
    if (kind === "customer" && (v.creditlimit ?? "") !== "") {
      const n = parseAmount(v.creditlimit);
      if (n === null || n < 0) bad("creditLimit", "Credit limit must be a non-negative number.");
      else creditLimit = n;
    }
    const taxExempt = kind === "customer" ? parseBool(v.taxexempt ?? "", false) : false;
    if (taxExempt === null) bad("taxExempt", "Tax exempt must be yes or no.");

    if (problems.length) {
      out.errors.push(...problems);
      continue;
    }

    const key = companyName.toLowerCase();
    if (existing.has(key)) {
      out.duplicates.push({ row, field: "companyName", message: companyName + " already exists in the system." });
      continue;
    }
    if (seen.has(key)) {
      out.duplicates.push({ row, field: "companyName", message: companyName + " repeats row " + seen.get(key) + " of this file." });
      continue;
    }
    seen.set(key, row);

    out.valid.push({
      row,
      data: {
        companyName,
        contactName: (v.contactname ?? "") || null,
        email,
        phone: (v.phone ?? "") || null,
        address1: (v.address ?? "") || null,
        city: (v.city ?? "") || null,
        state: (v.state ?? "") || null,
        postalCode: (v.postalcode ?? "") || null,
        notes: (v.notes ?? "") || null,
        creditLimit,
        taxExempt: taxExempt as boolean,
      },
    });
  }
  return out;
}

/** The error log as CSV, ready to hand back to whoever prepared the file. */
export function issuesToCsv(issues: (RowIssue & { kind?: string })[]): string {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const lines = ["row,field,problem"];
  for (const i of issues) lines.push([String(i.row), esc(i.field), esc(i.message)].join(","));
  return lines.join("\r\n") + "\r\n";
}
