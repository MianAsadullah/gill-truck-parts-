/**
 * Receipt copies (POS receipts).
 *
 * A receipt is proof of purchase at the counter, which is exactly why a
 * second copy is a control point: a duplicate can be used to claim a refund
 * twice. So the first print is the ORIGINAL, every later print is stamped
 * DUPLICATE with its sequence number, and a later print needs a manager's
 * permission and is written to the audit log.
 */

export type InvoiceStatusName = "DRAFT" | "OPEN" | "PARTIALLY_PAID" | "PAID" | "VOID";

/** What the paper says. `priorPrints` is how many receipts were printed before this one. */
export function receiptCopyLabel(priorPrints: number): string {
  if (!Number.isInteger(priorPrints) || priorPrints < 0) {
    throw new Error("priorPrints must be a non-negative integer.");
  }
  return priorPrints === 0 ? "ORIGINAL" : "DUPLICATE COPY " + priorPrints;
}

/** Why this print is refused, or null when it may go ahead. */
export function receiptRefusal(input: {
  status: InvoiceStatusName;
  priorPrints: number;
  mayReprint: boolean;
}): string | null {
  if (input.status === "DRAFT") {
    return "A draft has no receipt. Finalize the invoice first.";
  }
  if (input.status === "VOID") {
    return "A voided invoice cannot be given a receipt.";
  }
  if (input.priorPrints > 0 && !input.mayReprint) {
    return "A receipt has already been printed for this invoice. A manager must authorize a duplicate.";
  }
  return null;
}

/** Fits `text` to a fixed-width thermal line, ellipsizing instead of wrapping. */
export function fitLine(text: string, width: number): string {
  if (width < 4) throw new Error("width too small");
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= width ? t : t.slice(0, width - 1) + "…";
}

/** Left text and right text on one fixed-width line, e.g. "Subtotal      12.50". */
export function twoColumn(left: string, right: string, width: number): string {
  const r = right.trim();
  const maxLeft = Math.max(1, width - r.length - 1);
  const l = fitLine(left, maxLeft);
  return l + " ".repeat(Math.max(1, width - l.length - r.length)) + r;
}
