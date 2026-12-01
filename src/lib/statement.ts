import { round2, sumMoney } from "@/lib/money";
import { AGING_BUCKETS, agingBucket, type AgingBucketLabel } from "@/lib/ledger-accounts";

/**
 * Customer statements.
 *
 * The A/R aging report answers "who owes us". A statement answers the
 * other half — it is the document the customer receives, and in a shop
 * with fleet accounts on terms it is how the money actually arrives.
 *
 * WHERE THE FIGURES COME FROM, AND WHY IT MATTERS
 * ----------------------------------------------
 * The obvious source is `Invoice.balanceDue`, and it is wrong for anything
 * but today. That column is the CURRENT unpaid amount; it carries no
 * history. Asking it what a customer owed on 31 October gives what they
 * owe now for invoices raised by then, which is a different number and
 * looks plausible enough to send out.
 *
 * So the statement body is built by replaying the ledger: every journal
 * line on 1200 Accounts Receivable carrying this customer's id, in date
 * order. `JournalLine.customerId` exists for precisely this — its comment
 * in the schema says it "drives A/R and A/P aging without extra tables".
 * Two things follow for free. The opening balance at any date is exact,
 * because it is what the ledger said on that date. And the sum of every
 * customer's closing balance is the 1200 control account by construction,
 * which is the one thing a statement must never disagree with: a customer
 * reading a figure the books do not hold is how a shop loses an argument.
 *
 * The aged summary is the exception and is called out as one — see
 * `ageOpenItems` below.
 */

export type StatementLineKind =
  | "INVOICE"
  | "PAYMENT"
  | "CREDIT"
  | "OTHER";

/** One journal line on the A/R control account, for one customer. */
export interface ArLine {
  date: Date;
  debit: number;
  credit: number;
  /** The document that produced it, e.g. "INV-00042". */
  label: string;
  kind: StatementLineKind;
  memo: string | null;
}

export interface StatementRow {
  date: Date;
  label: string;
  kind: StatementLineKind;
  memo: string | null;
  /** Increases what is owed. */
  charge: number;
  /** Reduces it. */
  credit: number;
  /** What was owed immediately after this line. */
  runningBalance: number;
}

export interface Statement {
  opening: number;
  rows: StatementRow[];
  totalCharges: number;
  totalCredits: number;
  closing: number;
  /** True when nothing at all happened in the window. */
  quiet: boolean;
}

/**
 * What the customer owed immediately before `from`.
 *
 * Strictly before: a line dated on `from` belongs to the period being
 * reported, not to the balance brought forward. Getting this boundary
 * wrong double-counts the first day — and on a month-end statement the
 * first day is where the previous month's last invoice usually sits.
 */
export function openingBalance(lines: ArLine[], from: Date): number {
  return round2(
    lines
      .filter((l) => l.date.getTime() < from.getTime())
      .reduce((s, l) => s + l.debit - l.credit, 0),
  );
}

export function buildStatement(args: {
  lines: ArLine[];
  from: Date;
  to: Date;
}): Statement {
  const { lines, from, to } = args;

  const opening = openingBalance(lines, from);

  const inWindow = lines
    .filter(
      (l) =>
        l.date.getTime() >= from.getTime() && l.date.getTime() <= to.getTime(),
    )
    // Oldest first: a statement is read downwards, and a running balance
    // only means anything in order.
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  let running = opening;
  const rows: StatementRow[] = inWindow.map((l) => {
    const charge = round2(l.debit);
    const credit = round2(l.credit);
    running = round2(running + charge - credit);
    return {
      date: l.date,
      label: l.label,
      kind: l.kind,
      memo: l.memo,
      charge,
      credit,
      runningBalance: running,
    };
  });

  const totalCharges = sumMoney(rows.map((r) => r.charge));
  const totalCredits = sumMoney(rows.map((r) => r.credit));

  return {
    opening,
    rows,
    totalCharges,
    totalCredits,
    closing: round2(opening + totalCharges - totalCredits),
    quiet: rows.length === 0,
  };
}

/* ── the aged summary ──────────────────────────────────────────────── */

export interface OpenItem {
  label: string;
  dueDate: Date | null;
  outstanding: number;
}

export type AgedSummary = Record<AgingBucketLabel, number> & { total: number };

/**
 * Age what is still unpaid.
 *
 * THIS PART DOES NOT COME FROM THE LEDGER, and the difference is worth
 * being explicit about. Ageing needs to know which invoice a payment was
 * applied to, and that lives on the payment-application rows, not on the
 * A/R control account — the ledger records that 400.00 came in, not which
 * of three invoices it settled. Inventing an order here (oldest first,
 * say) would produce a statement that disagreed with the invoice records
 * the customer can also see.
 *
 * So the buckets are built from the invoices' own outstanding amounts,
 * which is what the A/R aging report already does. The consequence is that
 * they describe TODAY's unpaid position, not the statement date's, and the
 * screen says so when a statement is run to a past date rather than
 * quietly presenting one as the other.
 */
export function ageOpenItems(items: OpenItem[], asOf: Date): AgedSummary {
  const out = { total: 0 } as AgedSummary;
  for (const b of AGING_BUCKETS) out[b.label] = 0;

  for (const item of items) {
    const amount = round2(item.outstanding);
    if (Math.round(amount * 100) === 0) continue;
    const bucket = agingBucket(item.dueDate, asOf);
    out[bucket] = round2(out[bucket] + amount);
    out.total = round2(out.total + amount);
  }
  return out;
}

/** The buckets in report order, for rendering. */
export function agedRows(summary: AgedSummary): { label: AgingBucketLabel; amount: number }[] {
  return AGING_BUCKETS.map((b) => ({ label: b.label, amount: summary[b.label] }));
}

/* ── wording ───────────────────────────────────────────────────────── */

/**
 * What to print where a customer expects to be told what to do.
 *
 * A statement showing a credit balance must not say "please pay"; a
 * statement showing nothing owed must not demand anything at all. Shops
 * send these out in bulk and a wrongly worded one costs a phone call each
 * time.
 */
export function statementMessage(closing: number, overdue: number): string {
  const cents = Math.round(closing * 100);
  if (cents === 0) {
    return "Your account is clear. Nothing is due — thank you.";
  }
  if (cents < 0) {
    return (
      "Your account is in credit by " +
      Math.abs(closing).toFixed(2) +
      ". Nothing is due; the balance will be applied to your next invoice " +
      "or refunded on request."
    );
  }
  if (Math.round(overdue * 100) > 0) {
    return (
      "Of the " +
      closing.toFixed(2) +
      " outstanding, " +
      overdue.toFixed(2) +
      " is past its due date. Please settle the overdue amount at your " +
      "earliest convenience."
    );
  }
  return (
    "Balance of " +
    closing.toFixed(2) +
    " is outstanding and within terms. Nothing is past due."
  );
}

/** The portion of the aged summary that is past due. */
export function overdueOf(summary: AgedSummary): number {
  let total = 0;
  for (const b of AGING_BUCKETS) {
    // "Current" is the only bucket that is not past its due date.
    if (b.label === "Current") continue;
    total = round2(total + summary[b.label]);
  }
  return total;
}
