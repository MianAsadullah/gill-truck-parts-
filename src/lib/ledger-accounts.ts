/**
 * Account numbers and the journal-line shape.
 *
 * Split out of `ledger.ts` (which is `server-only`, because posting needs a
 * transaction) so that code running in the browser — the cheque preview, the
 * invoice totals — can name an account without dragging the posting engine
 * into the client bundle. Same reasoning as `sequence-config.ts`.
 *
 * `ledger.ts` re-exports everything here, so existing server imports are
 * unaffected and there is still one place to look up an account number.
 */

/** Accounts the posting engine depends on existing. */
export const SYSTEM_ACCOUNTS = {
  CHECKING: "1000",
  /**
   * Money taken but not yet banked. A payment lands here, and a deposit
   * moves the batch to the bank in one line — which is the only way a
   * statement line of 4,310.00 can ever be matched against the eleven
   * cheques that made it up.
   */
  UNDEPOSITED_FUNDS: "1100",
  ACCOUNTS_RECEIVABLE: "1200",
  INVENTORY: "1300",
  ACCOUNTS_PAYABLE: "2000",
  SALES_TAX_PAYABLE: "2200",
  ACCRUED_PAYROLL: "2300",
  PARTS_INCOME: "4000",
  SERVICE_INCOME: "4100",
  FREIGHT_INCOME: "4200",
  /**
   * Refundable deposit on a rebuildable unit. Billed as income and debited
   * back when the old core returns, so a returned core nets to zero and an
   * unreturned one stays earned. The stricter alternative is a liability
   * account, which is more conservative but overstates what the shop owes
   * for the many cores that never come back.
   */
  CORE_CHARGE_INCOME: "4300",
  COGS_PARTS: "5000",
  INVENTORY_SHRINKAGE: "5900",
  PRICE_CONCESSIONS: "4900",
  WAGES_EXPENSE: "6000",
  /** Bank fees found on a statement during a reconciliation. */
  BANK_FEES: "6900",
  /** Interest the bank credits, likewise found on the statement. */
  INTEREST_INCOME: "4950",
  /**
   * Selling an asset for more or less than its book value.
   *
   * Two accounts rather than one signed account, because a year with a
   * 9,000 gain and an 8,500 loss is not the same story as a year with a
   * 500 gain, and a single netted line cannot tell them apart.
   */
  GAIN_ON_DISPOSAL: "4960",
  LOSS_ON_DISPOSAL: "6950",
} as const;

export interface JournalLineInput {
  /** Account number, e.g. "1200". Resolved to an id during posting. */
  accountNumber: string;
  debit?: number;
  credit?: number;
  memo?: string | null;
  customerId?: string | null;
  vendorId?: string | null;
}

/* ══════════════════════════ pure helpers ═══════════════════════════
 *
 * These need no transaction, so they live here rather than behind the
 * `server-only` guard in `ledger.ts`. That is not a convenience for the
 * tests: a posting that cannot be constructed without a database cannot
 * be unit-tested at all, and the shape of an entry is exactly the thing
 * worth testing in isolation.
 */

import type { AccountType } from "@prisma/client";
import { round2 } from "@/lib/money";

const DEBIT_NORMAL: AccountType[] = [
  "ASSET",
  "EXPENSE",
  "COST_OF_GOODS_SOLD",
  "OTHER_EXPENSE",
];

export function isDebitNormal(type: AccountType): boolean {
  return DEBIT_NORMAL.includes(type);
}

export const AGING_BUCKETS = [
  { label: "Current", min: -Infinity, max: 0 },
  { label: "1 - 30", min: 1, max: 30 },
  { label: "31 - 60", min: 31, max: 60 },
  { label: "61 - 90", min: 61, max: 90 },
  { label: "> 90", min: 91, max: Infinity },
] as const;

export type AgingBucketLabel = (typeof AGING_BUCKETS)[number]["label"];

export function agingBucket(dueDate: Date | null, asOf = new Date()): AgingBucketLabel {
  if (!dueDate) return "Current";
  const days = Math.floor(
    (asOf.getTime() - dueDate.getTime()) / 86_400_000,
  );
  for (const bucket of AGING_BUCKETS) {
    if (days >= bucket.min && days <= bucket.max) return bucket.label;
  }
  return "Current";
}

export function buildInvoiceJournalLines(args: {
  customerId: string;
  invoiceNo: string;
  total: number;
  partsRevenue: number;
  serviceRevenue: number;
  otherRevenue: number;
  /** Refundable core deposits — their own income account, not freight. */
  coreRevenue?: number;
  taxTotal: number;
  /**
   * Per-authority split of `taxTotal`. When present it REPLACES the
   * single credit to 2200: each authority's liability is separable
   * because each return is filed and paid separately. A component with
   * no account of its own still falls back to 2200.
   */
  taxSplit?: { accountNumber: string | null; amount: number; memo?: string }[];
  costOfGoodsSold: number;
}): JournalLineInput[] {
  const memo = "Invoice " + args.invoiceNo;
  const lines: JournalLineInput[] = [
    {
      accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_RECEIVABLE,
      debit: round2(args.total),
      memo,
      customerId: args.customerId,
    },
  ];

  if (args.partsRevenue !== 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.PARTS_INCOME,
      credit: round2(args.partsRevenue),
      memo,
      customerId: args.customerId,
    });
  }
  if (args.serviceRevenue !== 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.SERVICE_INCOME,
      credit: round2(args.serviceRevenue),
      memo,
      customerId: args.customerId,
    });
  }
  if (args.otherRevenue !== 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.FREIGHT_INCOME,
      credit: round2(args.otherRevenue),
      memo,
      customerId: args.customerId,
    });
  }
  if (args.coreRevenue && args.coreRevenue !== 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.CORE_CHARGE_INCOME,
      credit: round2(args.coreRevenue),
      memo,
      customerId: args.customerId,
    });
  }
  if (args.taxSplit && args.taxSplit.length > 0) {
    // Aggregate by account: two districts sharing a liability account
    // should read as one line, not two identical ones.
    const byAccount = new Map<string, number>();
    for (const part of args.taxSplit) {
      const acct = part.accountNumber ?? SYSTEM_ACCOUNTS.SALES_TAX_PAYABLE;
      byAccount.set(acct, round2((byAccount.get(acct) ?? 0) + part.amount));
    }
    for (const [accountNumber, amount] of byAccount) {
      if (amount === 0) continue;
      lines.push({
        accountNumber,
        credit: amount,
        memo,
        customerId: args.customerId,
      });
    }
  } else if (args.taxTotal !== 0) {
    lines.push({
      accountNumber: SYSTEM_ACCOUNTS.SALES_TAX_PAYABLE,
      credit: round2(args.taxTotal),
      memo,
      customerId: args.customerId,
    });
  }
  if (args.costOfGoodsSold > 0) {
    lines.push(
      {
        accountNumber: SYSTEM_ACCOUNTS.COGS_PARTS,
        debit: round2(args.costOfGoodsSold),
        memo,
      },
      {
        accountNumber: SYSTEM_ACCOUNTS.INVENTORY,
        credit: round2(args.costOfGoodsSold),
        memo,
      },
    );
  }

  return lines;
}

export function buildReceiptJournalLines(args: {
  vendorId: string;
  receiptNo: string;
  inventoryValue: number;
}): JournalLineInput[] {
  const memo = "Receipt " + args.receiptNo;
  return [
    {
      accountNumber: SYSTEM_ACCOUNTS.INVENTORY,
      debit: round2(args.inventoryValue),
      memo,
    },
    {
      accountNumber: SYSTEM_ACCOUNTS.ACCOUNTS_PAYABLE,
      credit: round2(args.inventoryValue),
      memo,
      vendorId: args.vendorId,
    },
  ];
}
