/**
 * Splitting sales tax across jurisdictions.
 *
 * A single rate answers "how much tax did we charge". It cannot answer
 * "how much do we owe California and how much do we owe Fresno County",
 * which is the only question that matters when the return is due,
 * because each authority is filed with and paid separately.
 *
 * THE ROUNDING PROBLEM, AND WHY IT IS SOLVED HERE
 * -----------------------------------------------
 * Rounding each component on its own does not reliably add up to the tax
 * on the invoice. At 8.25% on 1,035.00 the total is 85.39, but
 * 6.00% + 0.25% + 2.00% rounded separately gives 62.10 + 2.59 + 20.70 =
 * 85.39 one time and 85.40 the next, depending on the base. A cent of
 * drift is a cent the customer was not charged being remitted to an
 * authority — small, and wrong in a way that compounds across a quarter.
 *
 * So the components are allocated by LARGEST REMAINDER: each gets its
 * floor, and the leftover cents go to the components with the biggest
 * fractional parts, largest rate first as a tiebreak. The parts always
 * sum to the whole, and the authority owed most carries the rounding.
 */

import type { Prisma } from "@prisma/client";
import { num, round2, type Numeric } from "@/lib/money";

export interface TaxComponentInput {
  name: string;
  authority: string;
  rate: Numeric;
  accountId?: string | null;
}

export interface TaxAllocation {
  name: string;
  authority: string;
  rate: number;
  taxableBase: number;
  amount: number;
  accountId: string | null;
}

/**
 * Split `totalTax` across `components` so the parts sum to it exactly.
 *
 * `totalTax` is passed in rather than recomputed because the invoice has
 * already decided it — recomputing risks the split disagreeing with the
 * number on the document, which is the whole failure being avoided.
 */
export function splitTax(
  taxableBase: Numeric,
  totalTax: Numeric,
  components: TaxComponentInput[],
): TaxAllocation[] {
  const base = round2(num(taxableBase));
  const total = round2(num(totalTax));

  if (components.length === 0) return [];

  // Integer cents throughout: allocating in floats reintroduces exactly
  // the drift this function exists to remove.
  const totalCents = Math.round(total * 100);

  const summedRate = components.reduce((s, c) => s + num(c.rate), 0);
  if (summedRate <= 0) {
    // No usable rates. Put everything on the first component rather than
    // silently dropping tax that was charged.
    return components.map((c, i) => ({
      name: c.name,
      authority: c.authority,
      rate: num(c.rate),
      taxableBase: base,
      amount: i === 0 ? total : 0,
      accountId: c.accountId ?? null,
    }));
  }

  const exact = components.map((c) => (totalCents * num(c.rate)) / summedRate);
  const floors = exact.map((v) => Math.floor(v));
  let allocated = floors.reduce((s, v) => s + v, 0);
  let leftover = totalCents - allocated;

  // Largest fractional remainder first; ties go to the larger rate, so
  // the authority owed most carries the odd cent.
  const order = components
    .map((c, i) => ({ i, frac: exact[i] - floors[i], rate: num(c.rate) }))
    .sort((a, b) => (b.frac - a.frac) || (b.rate - a.rate) || (a.i - b.i));

  const cents = [...floors];
  let k = 0;
  while (leftover > 0 && order.length > 0) {
    cents[order[k % order.length].i] += 1;
    leftover -= 1;
    k += 1;
  }
  // A negative leftover means the floors over-allocated, which cannot
  // happen with Math.floor — but a credit memo passes a negative total,
  // so handle the mirror case rather than leaving a silent gap.
  while (leftover < 0 && order.length > 0) {
    cents[order[k % order.length].i] -= 1;
    leftover += 1;
    k += 1;
  }

  return components.map((c, i) => ({
    name: c.name,
    authority: c.authority,
    rate: num(c.rate),
    taxableBase: base,
    amount: cents[i] / 100,
    accountId: c.accountId ?? null,
  }));
}

/**
 * The components to use for a code that has none configured.
 *
 * Every existing tax code is a single flat rate, and must keep working
 * untouched. Treating it as a one-component group means the split, the
 * posting and the return all take one path instead of two.
 */
export function fallbackComponent(
  code: { code: string; name: string; rate: Numeric; agency?: string | null },
): TaxComponentInput {
  return {
    name: code.name,
    authority: code.agency ?? code.name,
    rate: num(code.rate),
    accountId: null,
  };
}

/** Does the components' summed rate match the code's own rate? */
export function componentsAgree(
  codeRate: Numeric,
  components: { rate: Numeric }[],
): { agrees: boolean; summed: number; stated: number } {
  const summed = round2(components.reduce((s, c) => s + num(c.rate), 0) * 1e6) / 1e6;
  const stated = round2(num(codeRate) * 1e6) / 1e6;
  return { agrees: Math.abs(summed - stated) < 1e-6, summed, stated };
}

/* ── resolving a code's components ────────────────────────────────── */

/** A tax code with its jurisdictions already loaded. */
export interface LoadedTaxCode {
  code: string;
  name: string;
  rate: Numeric;
  agency?: string | null;
  components: {
    name: string;
    authority: string;
    rate: Numeric;
    accountId: string | null;
    account?: { number: string } | null;
  }[];
}

/** A jurisdiction plus the account number its share posts to. */
export type ResolvedComponent = TaxComponentInput & { accountNumber: string | null };

/**
 * The jurisdictions to charge for a loaded code.
 *
 * THE single definition, used by the invoice path (which already has the
 * code in hand), by `resolveTaxSplit` (which loads it), and so by every
 * credit path. Three copies of this is how the warranty credit came to
 * post to a different account than the sale it reversed.
 */
export function componentsOf(code: LoadedTaxCode): ResolvedComponent[] {
  if (code.components.length > 0) {
    return code.components.map((c) => ({
      name: c.name,
      authority: c.authority,
      rate: num(c.rate),
      accountId: c.accountId,
      accountNumber: c.account?.number ?? null,
    }));
  }
  return [{ ...fallbackComponent(code), accountNumber: null }];
}

/**
 * The shape the posting helpers want: an allocation plus the account
 * number each slice credits.
 */
export interface ResolvedTaxSplit {
  allocations: TaxAllocation[];
  /** Parallel to `allocations`. */
  accountNumbers: (string | null)[];
  accountIds: (string | null)[];
}

/**
 * Look up a tax code's jurisdictions and split an amount across them.
 *
 * Shared by every path that posts tax — an invoice, an ordinary credit
 * memo, a warranty credit. Duplicating it was how the warranty path came
 * to debit the lump 2200 account while the sale it reversed had credited
 * three separate ones, leaving every authority's liability wrong in a way
 * only the quarterly return would reveal.
 *
 * `db` is a Prisma client or a transaction client — the latter in every
 * posting path, because the split must be written in the same
 * transaction as the entry it belongs to.
 */
export async function resolveTaxSplit(
  db: Prisma.TransactionClient,
  taxCodeId: string | null,
  taxableBase: Numeric,
  taxTotal: Numeric,
): Promise<ResolvedTaxSplit> {
  const empty: ResolvedTaxSplit = { allocations: [], accountNumbers: [], accountIds: [] };
  if (!taxCodeId || num(taxTotal) === 0) return empty;

  const code = await db.taxCode.findUnique({
    where: { id: taxCodeId },
    include: {
      components: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        include: { account: { select: { number: true } } },
      },
    },
  });

  if (!code) return empty;

  const components = componentsOf(code);

  return {
    allocations: splitTax(taxableBase, taxTotal, components),
    accountNumbers: components.map((c) => c.accountNumber),
    accountIds: components.map((c) => c.accountId ?? null),
  };
}
