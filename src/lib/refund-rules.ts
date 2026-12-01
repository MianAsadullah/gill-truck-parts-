import { round2 } from "@/lib/money";

/**
 * Refunding a credit memo.
 *
 * `sales.refund_credit` was granted to the accountant and the admin from
 * the start, `CreditMemo.refundedAt` and a `REFUNDED` status have been in
 * the schema the whole time, and nothing ever set either. A credit could be
 * applied against an invoice and nothing else — so a customer with a credit
 * balance and no further purchases coming had no way to get their money
 * back, which the statements module made visible by printing exactly that
 * balance and promising a refund on request.
 *
 * WHY A REFUND IS A CHEQUE AND NOT A POSTING
 * ------------------------------------------
 * The refund debits 1200 Accounts Receivable and credits the bank, which
 * could be done with a journal entry in two lines. It is a cheque instead,
 * for the same reason every other disbursement is: a cheque gets a number
 * from the chequebook sequence, prints on cheque stock, posts when printed,
 * can be voided, and appears on the bank reconciliation with a document
 * behind it. A bare posting to the bank would be an unlabelled amount on
 * the worksheet, which is the thing the general journal warns about.
 *
 * It is a `CREDIT_REFUND` line, the third of the three cheque line sources
 * that settle an existing document rather than recording a new cost.
 */

export interface RefundableMemo {
  status: string;
  total: number;
  amountApplied: number;
  refundedAt: Date | null;
  voidedAt: Date | null;
  postedAt: Date | null;
}

/**
 * What is left to pay back: the credit, less whatever has already been
 * applied against invoices.
 *
 * Floored at zero. An over-applied memo is a bug elsewhere, and refunding a
 * negative amount would turn a cheque into a deposit.
 */
export function refundableAmount(m: {
  total: number;
  amountApplied: number;
}): number {
  return Math.max(0, round2(m.total - m.amountApplied));
}

export interface RefundFacts {
  /** A draft refund cheque already raised for this memo, if any. */
  pendingChequeNumber: string | null;
}

/** Why this credit cannot be refunded, or an empty list. */
export function refundRefusals(
  m: RefundableMemo,
  facts: RefundFacts = { pendingChequeNumber: null },
): string[] {
  const out: string[] = [];

  if (m.voidedAt || m.status === "VOID") {
    out.push("This credit memo was voided, so there is nothing to pay back.");
    return out;
  }

  if (!m.postedAt || m.status === "DRAFT") {
    out.push(
      "This credit is still a draft. Post it first — until it is posted the " +
        "customer has not been credited, so there is nothing to refund.",
    );
    return out;
  }

  if (m.status === "REFUNDED" || m.refundedAt) {
    out.push("This credit has already been refunded.");
    return out;
  }

  const refundable = refundableAmount(m);
  if (Math.round(refundable * 100) <= 0) {
    out.push(
      "The whole credit of " +
        m.total.toFixed(2) +
        " has been applied against invoices, so there is nothing left to pay " +
        "back. A refund returns the unapplied part only.",
    );
  }

  if (facts.pendingChequeNumber) {
    out.push(
      "A refund cheque for this credit is already waiting to be printed (" +
        facts.pendingChequeNumber +
        "). Print or void that one rather than raising a second.",
    );
  }

  return out;
}

/**
 * The description that goes on the cheque stub, and therefore on the
 * printed cheque the customer holds.
 *
 * Names the credit memo, because "Refund" alone on a cheque stub tells a
 * customer with three open credits nothing about which one they have been
 * paid for.
 */
export function refundLineDescription(creditMemoNo: string): string {
  return "Refund of credit memo " + creditMemoNo;
}
