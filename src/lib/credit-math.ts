/**
 * Credit-memo arithmetic and GL construction.
 *
 * Pure, like `cheque-math.ts`, so the browser can compute a running total
 * with the same code the server posts with, and so the posting can be
 * tested without a database.
 *
 * A credit memo is the mirror of an invoice, but not a blind mirror: a
 * returned part may or may not go back on the shelf, and only a restocked
 * line reverses cost of goods sold. Scrapping a warranty failure credits
 * the customer while the cost stays expensed, which is the economically
 * correct answer and the one a blind reversal would get wrong.
 */

import { num, round2, sumMoney, type Numeric } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import type { JournalLineInput } from "@/lib/ledger-accounts";

export type CreditItemType = "INVENTORY" | "NON_INVENTORY" | "SERVICE" | "OTHER_CHARGE";

export interface CreditLineCalcInput {
  itemType: CreditItemType;
  quantity: Numeric;
  rate: Numeric;
  isTaxable?: boolean;
  /** Does this line put stock back? Only meaningful for INVENTORY. */
  restock?: boolean;
  unitCost?: Numeric;
  /** Set when the line credits a core deposit rather than a part. */
  isCoreReturn?: boolean;
}

export interface CreditTotals {
  subtotal: number;
  taxableBase: number;
  taxTotal: number;
  total: number;
  /** COGS reversed — restocked inventory lines only. */
  costTotal: number;
  partsCredit: number;
  serviceCredit: number;
  otherCredit: number;
  coreCredit: number;
}

export function creditLineAmount(line: CreditLineCalcInput): number {
  return round2(num(line.quantity) * num(line.rate));
}

/**
 * Totals for a credit memo.
 *
 * Revenue is split the same way the invoice splits it so the reversal lands
 * in the accounts the sale credited, rather than piling every return into
 * one "returns" bucket that makes per-category margin meaningless.
 */
export function computeCreditTotals(
  lines: CreditLineCalcInput[],
  taxRate: Numeric,
): CreditTotals {
  const amounts = lines.map(creditLineAmount);
  const subtotal = sumMoney(amounts);

  const taxableBase = sumMoney(
    lines.map((l, i) => (l.isTaxable === false ? 0 : amounts[i])),
  );
  const taxTotal = round2(taxableBase * num(taxRate));

  // Only a line that actually goes back on the shelf reverses COGS.
  const costTotal = sumMoney(
    lines.map((l) =>
      l.itemType === "INVENTORY" && l.restock !== false
        ? round2(num(l.quantity) * num(l.unitCost))
        : 0,
    ),
  );

  const bucket = (pred: (l: CreditLineCalcInput) => boolean) =>
    sumMoney(lines.map((l, i) => (pred(l) ? amounts[i] : 0)));

  return {
    subtotal,
    taxableBase,
    taxTotal,
    total: round2(subtotal + taxTotal),
    costTotal,
    partsCredit: bucket(
      (l) => (l.itemType === "INVENTORY" || l.itemType === "NON_INVENTORY") && !l.isCoreReturn,
    ),
    serviceCredit: bucket((l) => l.itemType === "SERVICE"),
    coreCredit: bucket((l) => Boolean(l.isCoreReturn)),
    otherCredit: bucket((l) => l.itemType === "OTHER_CHARGE" && !l.isCoreReturn),
  };
}

export class CreditMemoError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "CreditMemoError";
  }
}

/**
 * The posting. Exactly the invoice entry with the sides swapped, except
 * that COGS only reverses for restocked lines.
 *
 *   DR  revenue accounts        what is being given back
 *   DR  sales tax payable       the tax on it
 *   CR  accounts receivable     the customer owes that much less
 *   DR  inventory / CR COGS     only for stock actually returned
 */
export function buildCreditMemoJournalLines(args: {
  customerId: string;
  creditMemoNo: string;
  total: number;
  partsCredit: number;
  serviceCredit: number;
  otherCredit: number;
  coreCredit: number;
  taxTotal: number;
  /**
   * Per-authority split of the tax being given back. A return has to
   * reverse the same authorities the sale charged — crediting the lump
   * to 2200 while the sale credited three separate accounts leaves each
   * authority's liability permanently wrong.
   */
  taxSplit?: { accountNumber: string | null; amount: number }[];
  costRestocked: number;
}): JournalLineInput[] {
  const memo = "Credit memo " + args.creditMemoNo;
  const lines: JournalLineInput[] = [];

  const debit = (accountNumber: string, value: number) => {
    if (round2(value) === 0) return;
    lines.push({
      accountNumber,
      debit: round2(value),
      memo,
      customerId: args.customerId,
    });
  };

  debit(SYSTEM_ACCOUNTS.PARTS_INCOME, args.partsCredit);
  debit(SYSTEM_ACCOUNTS.SERVICE_INCOME, args.serviceCredit);
  debit(SYSTEM_ACCOUNTS.FREIGHT_INCOME, args.otherCredit);
  debit(SYSTEM_ACCOUNTS.CORE_CHARGE_INCOME, args.coreCredit);
  if (args.taxSplit && args.taxSplit.length > 0) {
    const byAccount = new Map<string, number>();
    for (const part of args.taxSplit) {
      const acct = part.accountNumber ?? SYSTEM_ACCOUNTS.SALES_TAX_PAYABLE;
      byAccount.set(acct, round2((byAccount.get(acct) ?? 0) + part.amount));
    }
    for (const [accountNumber, amount] of byAccount) debit(accountNumber, amount);
  } else {
    debit(SYSTEM_ACCOUNTS.SALES_TAX_PAYABLE, args.taxTotal);
  }

  lines.push({
    accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE,
    credit: round2(args.total),
    memo,
    customerId: args.customerId,
  });

  if (round2(args.costRestocked) > 0) {
    lines.push(
      {
        accountNumber: SYSTEM_ACCOUNTS.INVENTORY,
        debit: round2(args.costRestocked),
        memo,
      },
      {
        accountNumber: SYSTEM_ACCOUNTS.COGS_PARTS,
        credit: round2(args.costRestocked),
        memo,
      },
    );
  }

  const dr = sumMoney(lines.map((l) => l.debit ?? 0));
  const cr = sumMoney(lines.map((l) => l.credit ?? 0));
  if (round2(dr - cr) !== 0) {
    throw new CreditMemoError(
      "Credit memo posting does not balance: debits " +
        dr.toFixed(2) +
        " against credits " +
        cr.toFixed(2) +
        ".",
    );
  }

  return lines;
}

/**
 * How much of a core deposit is still outstanding, in units.
 *
 * Kept here rather than inlined so the picker, the register and the posting
 * all agree on what "outstanding" means.
 */
export function coreUnitsOutstanding(deposit: {
  quantity: Numeric;
  quantityReturned: Numeric;
  status: string;
}): number {
  if (deposit.status !== "OUTSTANDING") return 0;
  return round2(num(deposit.quantity) - num(deposit.quantityReturned));
}
