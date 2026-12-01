"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2, formatMoney } from "@/lib/money";
import { nextDocumentNumber } from "@/lib/sequence";
import { postJournalEntry, LedgerError, SYSTEM_ACCOUNTS } from "@/lib/ledger";
import { isoDay } from "@/lib/period";
import {
  scheduleFor,
  periodsElapsed,
  periodKeyOf,
  disposalOf,
  depreciableBase,
  type AssetSpec,
} from "@/lib/depreciation";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  createAssetSchema,
  runDepreciationSchema,
  disposeAssetSchema,
  type CreateAssetValues,
  type RunDepreciationValues,
  type DisposeAssetValues,
} from "@/lib/validation/assets";

/**
 * The fixed asset register.
 *
 * The chart of accounts work added 1520 Accumulated Depreciation and 6600
 * Depreciation Expense, and the General Journal could post an entry between
 * them. Neither could say what the entry should BE — so the figure came out
 * of somebody's head or a spreadsheet, every month, forever. This is the
 * thing that computes it.
 *
 * ENTERING AN ASSET POSTS NOTHING
 * -------------------------------
 * Equipment is bought with a cheque coded to 1500, which is already a
 * posting. Entering the asset here records what that cheque bought so it
 * can be depreciated; posting an acquisition as well would put the cost on
 * the books twice.
 *
 * That makes the register a SUBLEDGER of 1500/1510 and 1520, in the same
 * relationship as invoices to A/R — and `npm run verify` reconciles it the
 * same way. The difference is that the asset accounts are NOT refused to
 * the General Journal: a shop legitimately buys equipment with a cheque
 * coded straight to 1500, and an asset bought but never entered in the
 * register is an omission to surface, not a posting to forbid.
 */

class AssetError extends Error {}

async function guard(
  perm: (typeof PERM)[keyof typeof PERM] = PERM.ACCOUNTING_POST_JOURNAL,
): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to maintain the fixed asset register." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof AssetError) return { ok: false, error: err.message };
  if (err instanceof LedgerError) return { ok: false, error: err.message };
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

function touch() {
  revalidatePath("/dashboard/accounting/assets");
  revalidatePath("/dashboard/accounting/trial-balance");
  revalidatePath("/dashboard/reports/balance-sheet");
  revalidatePath("/dashboard/reports/profit-loss");
}

import type { Prisma } from "@prisma/client";

type Numericish = Prisma.Decimal | number | string;

const specOf = (a: {
  cost: Numericish;
  salvageValue: Numericish;
  lifeMonths: number;
  inServiceOn: Date;
}): AssetSpec => ({
  cost: num(a.cost),
  salvage: num(a.salvageValue),
  lifeMonths: a.lifeMonths,
  inServiceOn: a.inServiceOn,
});

/* ── entering an asset ─────────────────────────────────────────────── */

export async function createFixedAsset(
  input: CreateAssetValues,
): Promise<ActionResult<{ id: string; assetNo: string; monthly: number }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = createAssetSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const inServiceOn = parseFormDate(form.inServiceDate);
  if (!inServiceOn) return { ok: false, error: "Enter a valid in-service date." };

  if (round2(form.salvageValue) >= round2(form.cost)) {
    return {
      ok: false,
      error:
        "Salvage value has to be less than cost, or there is nothing to " +
        "depreciate. An asset expected to hold its whole value does not " +
        "belong in the register.",
    };
  }

  try {
    const out = await prisma.$transaction(async (tx) => {
      const accounts = await tx.account.findMany({
        where: {
          id: { in: [form.assetAccountId, form.accumAccountId, form.expenseAccountId] },
        },
        select: { id: true, number: true, name: true, type: true, isActive: true },
      });
      const byId = new Map(accounts.map((a) => [a.id, a]));
      for (const id of [form.assetAccountId, form.accumAccountId, form.expenseAccountId]) {
        const a = byId.get(id);
        if (!a) throw new AssetError("One of the chosen accounts no longer exists.");
        if (!a.isActive) {
          throw new AssetError(
            "Account " + a.number + " " + a.name + " is not active.",
          );
        }
      }
      const assetAcc = byId.get(form.assetAccountId)!;
      const accumAcc = byId.get(form.accumAccountId)!;
      const expenseAcc = byId.get(form.expenseAccountId)!;

      /*
       * The three accounts have to be the right KIND of account, or the
       * monthly run posts a sensible-looking entry to the wrong places and
       * the balance sheet quietly stops meaning anything.
       */
      if (assetAcc.type !== "ASSET") {
        throw new AssetError(
          "The cost account has to be an asset account; " +
            assetAcc.number +
            " is " +
            assetAcc.type.toLowerCase().replace(/_/g, " ") +
            ".",
        );
      }
      if (accumAcc.type !== "ASSET") {
        throw new AssetError(
          "Accumulated depreciation is a contra-ASSET account — it reduces " +
            "the asset it belongs to rather than being a liability. " +
            accumAcc.number +
            " is " +
            accumAcc.type.toLowerCase().replace(/_/g, " ") +
            ".",
        );
      }
      if (accumAcc.id === assetAcc.id) {
        throw new AssetError(
          "The cost and the accumulated depreciation cannot be the same " +
            "account: they would net to nothing and the asset would vanish " +
            "off the balance sheet as it depreciated.",
        );
      }
      if (expenseAcc.type !== "EXPENSE" && expenseAcc.type !== "OTHER_EXPENSE") {
        throw new AssetError(
          "Depreciation is an expense; " +
            expenseAcc.number +
            " is " +
            expenseAcc.type.toLowerCase().replace(/_/g, " ") +
            ".",
        );
      }

      const assetNo = await nextDocumentNumber(tx, "FIXED_ASSET");
      const spec: AssetSpec = {
        cost: round2(form.cost),
        salvage: round2(form.salvageValue),
        lifeMonths: form.lifeMonths,
        inServiceOn,
      };
      const schedule = scheduleFor(spec);

      const asset = await tx.fixedAsset.create({
        data: {
          assetNo,
          description: form.description,
          assetAccountId: form.assetAccountId,
          accumAccountId: form.accumAccountId,
          expenseAccountId: form.expenseAccountId,
          cost: spec.cost,
          salvageValue: spec.salvage,
          lifeMonths: spec.lifeMonths,
          inServiceOn,
          notes: form.notes,
          createdById: user.id,
        },
        select: { id: true, assetNo: true },
      });

      await writeAuditLog({
        tx,
        user,
        action: "CREATE",
        entity: "FixedAsset",
        entityId: asset.id,
        summary:
          "Entered fixed asset " +
          asset.assetNo +
          " — " +
          form.description +
          " at " +
          spec.cost.toFixed(2) +
          " over " +
          spec.lifeMonths +
          " months from " +
          isoDay(inServiceOn) +
          " (register entry only; no acquisition posted)",
      });

      return {
        id: asset.id,
        assetNo: asset.assetNo,
        monthly: schedule[0]?.amount ?? 0,
      };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── the monthly run ───────────────────────────────────────────────── */

/**
 * Depreciate every active asset through the end of a month.
 *
 * One journal entry for the whole run, and one `DepreciationPosting` row
 * per asset per month. The rows are what make the run repeatable: the
 * unique index on (assetId, periodKey) means a month already charged
 * cannot be charged again, enforced by the database rather than by this
 * function remembering to look.
 *
 * Catches up rather than advancing one month. An asset entered three
 * months late is brought current in a single run, because a register whose
 * figures are only right if nobody ever missed a month is a register that
 * will be wrong.
 */
export async function runDepreciation(
  input: RunDepreciationValues,
): Promise<
  ActionResult<{
    entryNo: string | null;
    total: number;
    assets: number;
    months: number;
    skipped: string[];
  }>
> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = runDepreciationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const through = parseFormDate(parsed.data.throughDate);
  if (!through) return { ok: false, error: "Enter a valid date." };

  // Always the END of the chosen month: depreciation is a monthly charge,
  // and dating it mid-month invites someone to run it twice in one month.
  const monthEnd = new Date(through.getFullYear(), through.getMonth() + 1, 0);

  try {
    const out = await prisma.$transaction(async (tx) => {
      const assets = await tx.fixedAsset.findMany({
        where: { status: { in: ["ACTIVE"] } },
        orderBy: { assetNo: "asc" },
        include: {
          postings: { select: { periodKey: true } },
          assetAccount: { select: { number: true } },
          accumAccount: { select: { number: true } },
          expenseAccount: { select: { number: true } },
        },
      });

      interface Charge {
        assetId: string;
        assetNo: string;
        periodKey: string;
        amount: number;
        accumNumber: string;
        expenseNumber: string;
      }
      const charges: Charge[] = [];
      const skipped: string[] = [];

      for (const a of assets) {
        const spec = specOf(a);
        const elapsed = periodsElapsed(spec, monthEnd);
        if (elapsed === 0) {
          skipped.push(a.assetNo + " (not yet in service)");
          continue;
        }
        const schedule = scheduleFor(spec);
        const done = new Set(a.postings.map((p) => p.periodKey));
        let added = 0;
        for (let i = 0; i < elapsed; i += 1) {
          const period = schedule[i];
          if (!period || done.has(period.periodKey)) continue;
          if (Math.round(period.amount * 100) === 0) continue;
          charges.push({
            assetId: a.id,
            assetNo: a.assetNo,
            periodKey: period.periodKey,
            amount: period.amount,
            accumNumber: a.accumAccount.number,
            expenseNumber: a.expenseAccount.number,
          });
          added += 1;
        }
        if (added === 0) skipped.push(a.assetNo + " (already up to date)");
      }

      if (charges.length === 0) {
        throw new AssetError(
          "Nothing to depreciate through " +
            isoDay(monthEnd) +
            ". Every active asset is already charged to that month" +
            (skipped.length > 0 ? " — " + skipped.join(", ") : "") +
            ".",
        );
      }

      /*
       * The entry is aggregated by account pair, not one line per asset.
       * A shop with forty assets would otherwise produce an eighty-line
       * journal entry every month, which nobody reads — and the register
       * is where the per-asset detail belongs.
       */
      const byAccount = new Map<string, number>();
      for (const c of charges) {
        byAccount.set(
          c.expenseNumber + "|" + c.accumNumber,
          round2((byAccount.get(c.expenseNumber + "|" + c.accumNumber) ?? 0) + c.amount),
        );
      }

      const lines = [];
      for (const [pair, amount] of byAccount) {
        const [expenseNumber, accumNumber] = pair.split("|");
        lines.push({
          accountNumber: expenseNumber,
          debit: amount,
          memo: "Depreciation to " + isoDay(monthEnd),
        });
        lines.push({
          accountNumber: accumNumber,
          credit: amount,
          memo: "Depreciation to " + isoDay(monthEnd),
        });
      }

      const total = round2(charges.reduce((s, c) => s + c.amount, 0));
      const months = new Set(charges.map((c) => c.periodKey)).size;

      const entry = await postJournalEntry({
        tx,
        source: "DEPRECIATION",
        entryDate: monthEnd,
        memo:
          "Depreciation for " +
          periodKeyOf(monthEnd) +
          " — " +
          charges.length +
          " charge(s) across " +
          new Set(charges.map((c) => c.assetId)).size +
          " asset(s)",
        referenceType: "DepreciationRun",
        referenceId: periodKeyOf(monthEnd),
        createdById: user.id,
        lines,
      });

      for (const c of charges) {
        await tx.depreciationPosting.create({
          data: {
            assetId: c.assetId,
            periodKey: c.periodKey,
            amount: c.amount,
            entryDate: monthEnd,
            journalEntryId: entry.id,
            createdById: user.id,
          },
        });
      }

      // Roll the cached accumulated figure forward, and retire anything
      // that has nothing left.
      for (const a of assets) {
        const mine = charges.filter((c) => c.assetId === a.id);
        if (mine.length === 0) continue;
        const accumulated = round2(
          num(a.accumulated) + mine.reduce((s, c) => s + c.amount, 0),
        );
        const base = depreciableBase(specOf(a));
        await tx.fixedAsset.update({
          where: { id: a.id },
          data: {
            accumulated,
            status:
              Math.round(accumulated * 100) >= Math.round(base * 100)
                ? "FULLY_DEPRECIATED"
                : "ACTIVE",
          },
        });
      }

      await writeAuditLog({
        tx,
        user,
        action: "POST",
        entity: "DepreciationRun",
        entityId: entry.id,
        summary:
          "Depreciation run through " +
          isoDay(monthEnd) +
          ": " +
          formatMoney(total) +
          " across " +
          new Set(charges.map((c) => c.assetId)).size +
          " asset(s) and " +
          months +
          " month(s), posted " +
          entry.entryNo,
      });

      return { entryNo: entry.entryNo, total, assets: new Set(charges.map((c) => c.assetId)).size, months, skipped };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── disposal ──────────────────────────────────────────────────────── */

/**
 * Take an asset off the books.
 *
 * Not one entry about cash. Two balances that have sat on the books for
 * years come off — the cost and its accumulated depreciation — and
 * whatever is left against the proceeds is the gain or loss. Writing it as
 * "credit the asset, debit the bank" loses the accumulated depreciation
 * and overstates the loss by everything already expensed.
 */
export async function disposeFixedAsset(
  input: DisposeAssetValues,
): Promise<
  ActionResult<{ entryNo: string; bookValue: number; gainOrLoss: number }>
> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = disposeAssetSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const disposedOn = parseFormDate(form.disposedOn);
  if (!disposedOn) return { ok: false, error: "Enter a valid disposal date." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      const asset = await tx.fixedAsset.findUnique({
        where: { id: form.assetId },
        include: {
          assetAccount: { select: { number: true } },
          accumAccount: { select: { number: true } },
        },
      });
      if (!asset) throw new AssetError("That asset is no longer in the register.");
      if (asset.status === "DISPOSED") {
        throw new AssetError(
          asset.assetNo + " was already disposed of on " + isoDay(asset.disposedOn!) + ".",
        );
      }
      if (disposedOn < asset.inServiceOn) {
        throw new AssetError(
          "An asset cannot leave before it arrived: " +
            asset.assetNo +
            " was placed in service on " +
            isoDay(asset.inServiceOn) +
            ".",
        );
      }

      const proceeds = round2(form.proceeds);
      let bankNumber: string | null = null;
      if (Math.round(proceeds * 100) > 0) {
        if (!form.bankAccountId) {
          throw new AssetError("Say which chequebook the proceeds were banked into.");
        }
        const bank = await tx.bankAccount.findUnique({
          where: { id: form.bankAccountId },
          select: { isActive: true, name: true, account: { select: { number: true } } },
        });
        if (!bank) throw new AssetError("That chequebook no longer exists.");
        if (!bank.isActive) throw new AssetError("Chequebook " + bank.name + " is not active.");
        bankNumber = bank.account.number;
      }

      const result = disposalOf(
        { cost: num(asset.cost) },
        num(asset.accumulated),
        proceeds,
      );

      const lines = [
        // Remove the accumulated depreciation (a credit balance on an
        // asset account, so a debit clears it).
        ...(Math.round(result.accumulated * 100) !== 0
          ? [
              {
                accountNumber: asset.accumAccount.number,
                debit: result.accumulated,
                memo: "Disposal of " + asset.assetNo,
              },
            ]
          : []),
        // The proceeds, if any.
        ...(bankNumber
          ? [{ accountNumber: bankNumber, debit: proceeds, memo: "Proceeds from " + asset.assetNo }]
          : []),
        // Remove the cost.
        {
          accountNumber: asset.assetAccount.number,
          credit: result.cost,
          memo: "Disposal of " + asset.assetNo,
        },
      ];

      // Whatever is left over is the gain or the loss, and it goes to its
      // own account rather than being netted: a year with a 9,000 gain and
      // an 8,500 loss is not the same story as one with a 500 gain.
      if (result.gainOrLoss > 0) {
        lines.push({
          accountNumber: SYSTEM_ACCOUNTS.GAIN_ON_DISPOSAL,
          credit: round2(result.gainOrLoss),
          memo: "Gain on " + asset.assetNo,
        });
      } else if (result.gainOrLoss < 0) {
        lines.push({
          accountNumber: SYSTEM_ACCOUNTS.LOSS_ON_DISPOSAL,
          debit: round2(Math.abs(result.gainOrLoss)),
          memo: "Loss on " + asset.assetNo,
        });
      }

      const entry = await postJournalEntry({
        tx,
        source: "ASSET_DISPOSAL",
        entryDate: disposedOn,
        memo:
          "Disposal of " +
          asset.assetNo +
          " — " +
          asset.description +
          " — " +
          form.reason,
        referenceType: "FixedAsset",
        referenceId: asset.id,
        createdById: user.id,
        lines,
      });

      await tx.fixedAsset.update({
        where: { id: asset.id },
        data: {
          status: "DISPOSED",
          disposedOn,
          disposalProceeds: proceeds,
          disposalEntryId: entry.id,
        },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "FixedAsset",
        entityId: asset.id,
        summary:
          "Disposed of " +
          asset.assetNo +
          " on " +
          isoDay(disposedOn) +
          " for " +
          proceeds.toFixed(2) +
          " against a book value of " +
          result.bookValue.toFixed(2) +
          " — " +
          (result.gainOrLoss >= 0 ? "gain " : "loss ") +
          Math.abs(result.gainOrLoss).toFixed(2) +
          " — " +
          form.reason +
          " (posted " +
          entry.entryNo +
          ")",
        // An asset leaving the business on one person's say-so, with a
        // figure for what it fetched that nothing else can corroborate.
        isSensitive: true,
      });

      return {
        entryNo: entry.entryNo,
        bookValue: result.bookValue,
        gainOrLoss: result.gainOrLoss,
      };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}
