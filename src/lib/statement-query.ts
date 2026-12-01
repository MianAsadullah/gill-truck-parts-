import "server-only";

import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import {
  buildStatement,
  ageOpenItems,
  overdueOf,
  statementMessage,
  type ArLine,
  type OpenItem,
  type Statement,
  type AgedSummary,
  type StatementLineKind,
} from "@/lib/statement";

/**
 * Loading what a statement is built from.
 *
 * Three screens need the same thing — the index, one customer's statement,
 * and the bulk print run — so the loading lives here once rather than
 * three times. The arithmetic is in `src/lib/statement.ts`, which is pure
 * and unit-tested; this file only fetches.
 *
 * The source is the A/R control account's own journal lines, filtered by
 * the customer they were posted for. See the long note in `statement.ts`
 * for why not `Invoice.balanceDue`: that column holds the CURRENT unpaid
 * amount and no history, so it cannot answer what was owed on a date,
 * while looking entirely willing to try.
 */

/** How a journal source reads on a customer's statement. */
function kindOf(source: string): StatementLineKind {
  if (source === "INVOICE" || source === "INVOICE_VOID") return "INVOICE";
  if (source === "CUSTOMER_PAYMENT") return "PAYMENT";
  if (source === "CREDIT_MEMO" || source === "CREDIT_MEMO_VOID") return "CREDIT";
  return "OTHER";
}

export interface CustomerStatement {
  customerId: string;
  customerName: string;
  accountNo: string | null;
  statement: Statement;
  aged: AgedSummary;
  overdue: number;
  message: string;
  /** All-time ledger balance, regardless of the window. */
  ledgerBalance: number;
}

/**
 * Every A/R line, grouped by customer, with the document that produced it.
 *
 * One query for the lines and three small ones to resolve document
 * numbers, rather than a join per line. The document number is what the
 * customer recognises; an entry number means nothing to them.
 */
async function loadArLines(
  customerIds?: string[],
): Promise<Map<string, ArLine[]>> {
  const arAccount = await prisma.account.findUnique({
    where: { number: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE },
    select: { id: true },
  });
  if (!arAccount) return new Map();

  const lines = await prisma.journalLine.findMany({
    where: {
      accountId: arAccount.id,
      customerId: customerIds ? { in: customerIds } : { not: null },
    },
    select: {
      debit: true,
      credit: true,
      memo: true,
      customerId: true,
      entry: {
        select: {
          entryNo: true,
          entryDate: true,
          source: true,
          referenceType: true,
          referenceId: true,
          invoice: { select: { invoiceNo: true } },
          creditMemo: { select: { creditMemoNo: true } },
        },
      },
    },
  });

  // Payments have no relation from JournalEntry, only referenceType and
  // referenceId, so their numbers are resolved in one extra lookup.
  const paymentIds = lines
    .map((l) =>
      l.entry.referenceType === "CUSTOMER_PAYMENT" ? l.entry.referenceId : null,
    )
    .filter((x): x is string => Boolean(x));
  const payments = paymentIds.length
    ? await prisma.customerPayment.findMany({
        where: { id: { in: Array.from(new Set(paymentIds)) } },
        select: { id: true, paymentNo: true, referenceNo: true, method: true },
      })
    : [];
  const payById = new Map(payments.map((p) => [p.id, p]));

  const out = new Map<string, ArLine[]>();
  for (const l of lines) {
    if (!l.customerId) continue;
    const e = l.entry;
    const pay =
      e.referenceType === "CUSTOMER_PAYMENT" && e.referenceId
        ? payById.get(e.referenceId)
        : undefined;

    const label =
      e.invoice?.invoiceNo ??
      e.creditMemo?.creditMemoNo ??
      pay?.paymentNo ??
      e.entryNo;

    // A cheque number is what a customer looks for when reconciling their
    // own records against ours, so it goes in the memo when there is one.
    const memo =
      pay?.referenceNo && pay.method === "CHECK"
        ? "Cheque " + pay.referenceNo
        : l.memo;

    const arr = out.get(l.customerId) ?? [];
    arr.push({
      date: e.entryDate,
      debit: num(l.debit),
      credit: num(l.credit),
      label,
      kind: kindOf(e.source),
      memo,
    });
    out.set(l.customerId, arr);
  }
  return out;
}

/** What is still unpaid, per customer, for the aged summary. */
async function loadOpenItems(
  customerIds?: string[],
  upTo?: Date,
): Promise<Map<string, OpenItem[]>> {
  const invoices = await prisma.invoice.findMany({
    where: {
      status: { in: ["OPEN", "PARTIALLY_PAID"] },
      ...(customerIds ? { customerId: { in: customerIds } } : {}),
      ...(upTo ? { invoiceDate: { lte: upTo } } : {}),
    },
    select: {
      customerId: true,
      invoiceNo: true,
      dueDate: true,
      balanceDue: true,
    },
  });
  const out = new Map<string, OpenItem[]>();
  for (const i of invoices) {
    const arr = out.get(i.customerId) ?? [];
    arr.push({
      label: i.invoiceNo,
      dueDate: i.dueDate,
      outstanding: num(i.balanceDue),
    });
    out.set(i.customerId, arr);
  }
  return out;
}

export async function loadStatements(args: {
  from: Date;
  to: Date;
  customerIds?: string[];
  /** Drop customers with no activity AND no balance. */
  onlyWithActivityOrBalance?: boolean;
}): Promise<CustomerStatement[]> {
  const { from, to, customerIds } = args;

  const [customers, linesByCustomer, openByCustomer] = await Promise.all([
    prisma.customer.findMany({
      where: customerIds ? { id: { in: customerIds } } : {},
      orderBy: { companyName: "asc" },
      select: { id: true, companyName: true, customerNo: true },
    }),
    loadArLines(customerIds),
    loadOpenItems(customerIds, to),
  ]);

  const out: CustomerStatement[] = [];
  for (const c of customers) {
    const lines = linesByCustomer.get(c.id) ?? [];
    const statement = buildStatement({ lines, from, to });
    const aged = ageOpenItems(openByCustomer.get(c.id) ?? [], to);
    const overdue = overdueOf(aged);
    const ledgerBalance = lines.reduce(
      (s, l) => s + l.debit - l.credit,
      0,
    );

    if (
      args.onlyWithActivityOrBalance &&
      statement.quiet &&
      Math.round(statement.closing * 100) === 0
    ) {
      continue;
    }

    out.push({
      customerId: c.id,
      customerName: c.companyName,
      accountNo: c.customerNo,
      statement,
      aged,
      overdue,
      message: statementMessage(statement.closing, overdue),
      ledgerBalance: Math.round(ledgerBalance * 100) / 100,
    });
  }
  return out;
}

/**
 * The A/R control account balance, for the index to prove itself against.
 *
 * A statement run whose customer balances do not add up to 1200 is the one
 * failure that must never be sent out, so the screen shows both figures
 * and says which it is.
 */
export async function arControlBalance(): Promise<number> {
  const a = await prisma.account.findUnique({
    where: { number: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE },
    select: { balance: true },
  });
  return a ? num(a.balance) : 0;
}
