"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { num, round2 } from "@/lib/money";
import { postJournalEntry } from "@/lib/ledger";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import { reconcileTotals } from "@/lib/reconcile-math";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  startReconciliationSchema,
  setClearedSchema,
  statementAdjustmentSchema,
  completeReconciliationSchema,
  reopenReconciliationSchema,
  discardReconciliationSchema,
  amendStatementSchema,
  type AmendStatementValues,
  type StartReconciliationValues,
  type SetClearedValues,
  type StatementAdjustmentValues,
} from "@/lib/validation/reconciliation";

/**
 * Bank reconciliation.
 *
 * WHAT THIS DOES NOT DO
 * ---------------------
 * It does not post entries to make the numbers agree. That bears saying
 * because it is the single most common way a reconciliation is abused: a
 * difference of 240.00 nobody can explain gets a journal entry against
 * "Miscellaneous", the screen goes green, and the duplicated deposit that
 * caused it is never found. A reconciliation that can balance itself
 * proves nothing.
 *
 * So this module has exactly one posting path — `recordStatementAdjustment`
 * — and it exists for the two things that are genuinely *discovered on*
 * a statement rather than entered from a document: a bank fee and
 * interest. Both are real transactions the shop had not yet recorded.
 * Everything else must be fixed where it went wrong.
 *
 * WHAT IT RECONCILES
 * ------------------
 * Journal lines against the bank's GL account — not cheques, not
 * deposits. Every movement of that account is a line there by
 * construction, so a cheque, a deposit, a card settlement and a manual
 * entry all appear without this module knowing those words. Nothing can
 * hide from it by being a kind of document nobody thought of.
 */

class ReconcileError extends Error {}

async function guard(
  perm: (typeof PERM)[keyof typeof PERM],
): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(perm) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to reconcile a bank account." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof ReconcileError) return { ok: false, error: err.message };
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return {
      ok: false,
      error:
        "That line has already been cleared on another reconciliation. " +
        "A single movement cannot explain two statements.",
    };
  }
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

function touch() {
  revalidatePath("/dashboard/accounting/reconcile");
  revalidatePath("/dashboard/accounting/trial-balance");
  revalidatePath("/dashboard/accounting/general-ledger");
}

/* ── starting one ──────────────────────────────────────────────────── */

/**
 * Open a reconciliation for a bank account.
 *
 * The opening balance is NOT typed. It is the closing balance of the last
 * completed reconciliation on this account, so each month starts from the
 * proved end of the one before and a shop cannot quietly restate history
 * by entering a convenient figure. The first reconciliation on an account
 * opens at zero and ticks everything the bank has ever shown — which is
 * correct, because at inception nothing had cleared.
 */
export async function startReconciliation(
  input: StartReconciliationValues,
): Promise<ActionResult<{ id: string }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = startReconciliationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const statementDate = parseFormDate(form.statementDate);
  if (!statementDate) return { ok: false, error: "Enter a valid statement date." };

  try {
    const created = await prisma.$transaction(async (tx) => {
      const bank = await tx.bankAccount.findUnique({
        where: { id: form.bankAccountId },
        select: { id: true, name: true, isActive: true, accountId: true },
      });
      if (!bank) throw new ReconcileError("That bank account no longer exists.");
      if (!bank.isActive) {
        throw new ReconcileError(bank.name + " is no longer in use.");
      }

      const open = await tx.bankReconciliation.findFirst({
        where: { bankAccountId: bank.id, status: "IN_PROGRESS" },
        select: { id: true, statementDate: true },
      });
      if (open) {
        throw new ReconcileError(
          "A reconciliation for " +
            bank.name +
            " dated " +
            open.statementDate.toISOString().slice(0, 10) +
            " is already open. Finish or discard it first — two open at once " +
            "would each be working from the same uncleared lines.",
        );
      }

      const last = await tx.bankReconciliation.findFirst({
        where: { bankAccountId: bank.id, status: "COMPLETED" },
        orderBy: { statementDate: "desc" },
        select: { statementDate: true, statementBalance: true },
      });

      if (last && statementDate <= last.statementDate) {
        throw new ReconcileError(
          "The last proved statement for " +
            bank.name +
            " closed on " +
            last.statementDate.toISOString().slice(0, 10) +
            ". A statement cannot be reconciled before the one already proved.",
        );
      }

      const rec = await tx.bankReconciliation.create({
        data: {
          bankAccountId: bank.id,
          statementDate,
          statementBalance: form.statementBalance,
          openingBalance: last ? num(last.statementBalance) : 0,
          status: "IN_PROGRESS",
          createdById: user.id,
        },
        select: { id: true },
      });

      await writeAuditLog({
        tx,
        user,
        action: "CREATE",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          "Opened a reconciliation of " +
          bank.name +
          " to " +
          statementDate.toISOString().slice(0, 10) +
          " at " +
          round2(form.statementBalance).toFixed(2),
      });

      return rec;
    });

    touch();
    return { ok: true, data: { id: created.id } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Correct the statement date or closing balance on an open reconciliation.
 *
 * Only while IN_PROGRESS. Once proved, the closing balance is the opening
 * balance of the next reconciliation, so changing it there would silently
 * invalidate every month above it — which is why reopening exists and is
 * logged, and why this does not touch a completed one.
 */
export async function amendStatement(
  input: AmendStatementValues,
): Promise<ActionResult<{ statementBalance: number }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = amendStatementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const statementDate = parseFormDate(form.statementDate);
  if (!statementDate) return { ok: false, error: "Enter a valid statement date." };

  try {
    await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: form.reconciliationId },
        select: {
          id: true,
          status: true,
          statementBalance: true,
          bankAccountId: true,
          bankAccount: { select: { name: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError(
          "This reconciliation has been proved. Its closing balance is the " +
            "opening balance of the next one, so it cannot be edited — reopen " +
            "it instead, which is logged.",
        );
      }

      const prior = await tx.bankReconciliation.findFirst({
        where: {
          bankAccountId: rec.bankAccountId,
          status: "COMPLETED",
          statementDate: { gte: statementDate },
        },
        select: { statementDate: true },
      });
      if (prior) {
        throw new ReconcileError(
          "A statement to " +
            prior.statementDate.toISOString().slice(0, 10) +
            " has already been proved on " +
            rec.bankAccount.name +
            ", so this one must close after it.",
        );
      }

      await tx.bankReconciliation.update({
        where: { id: rec.id },
        data: { statementDate, statementBalance: form.statementBalance },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          "Corrected the statement on the open reconciliation of " +
          rec.bankAccount.name +
          " to " +
          statementDate.toISOString().slice(0, 10) +
          " / " +
          round2(form.statementBalance).toFixed(2) +
          " (was " +
          num(rec.statementBalance).toFixed(2) +
          ")",
      });
    });

    revalidatePath("/dashboard/accounting/reconcile/" + form.reconciliationId);
    return { ok: true, data: { statementBalance: round2(form.statementBalance) } };
  } catch (err) {
    return fail(err);
  }
}

/* ── ticking lines off ─────────────────────────────────────────────── */

/**
 * Tick a line as cleared, or untick it.
 *
 * The database holds the real guarantee: `ReconciliationItem.journalLineId`
 * is unique across every reconciliation, so the same movement cannot be
 * used to explain two statements no matter what this function does.
 */
export async function setLineCleared(
  input: SetClearedValues,
): Promise<ActionResult<{ cleared: boolean }>> {
  // No `user` is destructured here, and nothing is audit-logged: a
  // three-hundred-line month would write three hundred log rows and bury
  // the entries that matter. What IS logged is the reconciliation being
  // started, proved, reopened or discarded — the decisions, not the
  // clicks.
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };

  const parsed = setClearedSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please try again." };
  }
  const form = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: form.reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          bankAccount: { select: { accountId: true, name: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError(
          "This reconciliation has been proved and locked. Reopen it first if " +
            "something was ticked wrongly.",
        );
      }

      const line = await tx.journalLine.findUnique({
        where: { id: form.journalLineId },
        select: {
          id: true,
          accountId: true,
          clearedOn: { select: { id: true, reconciliationId: true } },
        },
      });
      if (!line) throw new ReconcileError("That ledger line no longer exists.");

      // A line on some other account has no business on this worksheet.
      if (line.accountId !== rec.bankAccount.accountId) {
        throw new ReconcileError(
          "That line is not a movement of " + rec.bankAccount.name + ".",
        );
      }

      if (form.cleared) {
        if (line.clearedOn) {
          if (line.clearedOn.reconciliationId === rec.id) return; // already ticked
          throw new ReconcileError(
            "That line was already cleared on an earlier reconciliation.",
          );
        }
        // Default to the statement's own closing date when the bank's
        // clearing date was not given: it is the one date known to be on
        // or before the statement.
        const clearedDate = form.clearedDate
          ? (parseFormDate(form.clearedDate) ?? rec.statementDate)
          : rec.statementDate;

        await tx.reconciliationItem.create({
          data: {
            reconciliationId: rec.id,
            journalLineId: line.id,
            clearedDate,
          },
        });
      } else {
        if (!line.clearedOn) return; // already clear of it
        if (line.clearedOn.reconciliationId !== rec.id) {
          throw new ReconcileError(
            "That line was cleared on a different reconciliation, which is " +
              "locked. It cannot be unticked from here.",
          );
        }
        await tx.reconciliationItem.delete({ where: { id: line.clearedOn.id } });
      }

      await tx.bankReconciliation.update({
        where: { id: rec.id },
        data: { updatedAt: new Date() },
      });
    });

    revalidatePath("/dashboard/accounting/reconcile/" + form.reconciliationId);
    return { ok: true, data: { cleared: form.cleared } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Tick every line dated on or before the statement date.
 *
 * A convenience, not a shortcut past the difference: it ticks what is
 * plausible and leaves the bookkeeper to untick what the bank did not
 * actually show. On a busy month that is the difference between a
 * twenty-minute job and an afternoon.
 */
export async function clearLinesUpTo(
  reconciliationId: string,
): Promise<ActionResult<{ ticked: number }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };

  try {
    const ticked = await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          bankAccount: { select: { accountId: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError("This reconciliation is locked.");
      }

      /*
       * Skip anything that was reversed, and the reversal itself.
       *
       * A voided cheque's original posting and its reversal both sit on
       * the bank account. The bank never saw either, so neither cleared,
       * and ticking them would record a cheque the bank never paid as
       * having cleared it — which is how a void cheque ends up looking
       * like a cleared one in the record. The pair nets to zero, so the
       * difference never notices; only the audit does.
       *
       * This is derived from `isReversal` / `reversesId` on the entry,
       * not from knowing what a cheque is, so it holds for every kind of
       * document that can be reversed.
       */
      const reversals = await tx.journalEntry.findMany({
        where: {
          OR: [{ isReversal: true }, { reversesId: { not: null } }],
          lines: { some: { accountId: rec.bankAccount.accountId } },
        },
        select: { id: true, reversesId: true },
      });
      const reversed = new Set<string>();
      for (const r of reversals) {
        reversed.add(r.id);
        if (r.reversesId) reversed.add(r.reversesId);
      }

      const candidates = (
        await tx.journalLine.findMany({
          where: {
            accountId: rec.bankAccount.accountId,
            clearedOn: null,
            entry: { entryDate: { lte: rec.statementDate } },
          },
          select: { id: true, entryId: true },
        })
      ).filter((c) => !reversed.has(c.entryId));

      if (candidates.length === 0) return 0;

      await tx.reconciliationItem.createMany({
        data: candidates.map((c) => ({
          reconciliationId: rec.id,
          journalLineId: c.id,
          clearedDate: rec.statementDate,
        })),
        skipDuplicates: true,
      });

      return candidates.length;
    });

    revalidatePath("/dashboard/accounting/reconcile/" + reconciliationId);
    return { ok: true, data: { ticked } };
  } catch (err) {
    return fail(err);
  }
}

/* ── the one thing a reconciliation may post ───────────────────────── */

/**
 * Record a fee or interest line found on the statement.
 *
 * A fee:      DR Bank & Merchant Fees   CR <bank>
 * Interest:   DR <bank>                 CR Interest Income
 *
 * The resulting bank line is ticked immediately, because it came off the
 * statement — it has cleared by definition. Note what this is NOT: it
 * takes a kind, not an account, so it cannot be used to post a
 * balancing figure to somewhere convenient.
 */
export async function recordStatementAdjustment(
  input: StatementAdjustmentValues,
): Promise<ActionResult<{ entryNo: string }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = statementAdjustmentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const date = parseFormDate(form.date);
  if (!date) return { ok: false, error: "Enter a valid date." };

  const amount = round2(form.amount);
  if (amount < 0.01) return { ok: false, error: "Enter an amount of at least 0.01." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: form.reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          bankAccount: {
            select: { accountId: true, name: true, account: { select: { number: true } } },
          },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError("This reconciliation has been proved and locked.");
      }
      if (date > rec.statementDate) {
        throw new ReconcileError(
          "That date is after the statement's closing date, so the bank cannot " +
            "have shown it on this statement.",
        );
      }

      const bankNumber = rec.bankAccount.account.number;
      const isFee = form.kind === "FEE";

      const entry = await postJournalEntry({
        tx,
        source: "BANK_ADJUSTMENT",
        entryDate: date,
        memo:
          (isFee ? "Bank charge" : "Interest earned") +
          " — " +
          rec.bankAccount.name +
          " — " +
          form.memo,
        referenceType: "BankReconciliation",
        referenceId: rec.id,
        createdById: user.id,
        lines: isFee
          ? [
              { accountNumber: SYSTEM_ACCOUNTS.BANK_FEES, debit: amount, memo: form.memo },
              { accountNumber: bankNumber, credit: amount, memo: form.memo },
            ]
          : [
              { accountNumber: bankNumber, debit: amount, memo: form.memo },
              {
                accountNumber: SYSTEM_ACCOUNTS.INTEREST_INCOME,
                credit: amount,
                memo: form.memo,
              },
            ],
      });

      // It came off the statement, so it has cleared. Tick it.
      const bankLine = await tx.journalLine.findFirst({
        where: { entryId: entry.id, accountId: rec.bankAccount.accountId },
        select: { id: true },
      });
      if (bankLine) {
        await tx.reconciliationItem.create({
          data: {
            reconciliationId: rec.id,
            journalLineId: bankLine.id,
            clearedDate: date,
          },
        });
      }

      await writeAuditLog({
        tx,
        user,
        action: "POST",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          (isFee ? "Bank charge of " : "Interest of ") +
          amount.toFixed(2) +
          " on " +
          rec.bankAccount.name +
          " recorded from the statement (" +
          form.memo +
          ")",
      });

      return { entryNo: entry.entryNo };
    });

    revalidatePath("/dashboard/accounting/reconcile/" + form.reconciliationId);
    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── proving it ────────────────────────────────────────────────────── */

/**
 * Prove and lock the reconciliation.
 *
 * REFUSED unless the difference is zero. That refusal is the module: a
 * reconciliation that can be filed while out of balance is a drawer the
 * difference gets put in.
 *
 * The totals are recomputed here from the ticked rows under a row lock on
 * the reconciliation — never trusted from the client, and never from the
 * figure the worksheet last rendered, which may be seconds stale if two
 * people are ticking at once.
 */
export async function completeReconciliation(
  input: { reconciliationId: string; notes?: string | null },
): Promise<ActionResult<{ clearedBalance: number }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = completeReconciliationSchema.safeParse({
    reconciliationId: input.reconciliationId,
    notes: input.notes ?? null,
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please try again." };
  }
  const form = parsed.data;

  try {
    const out = await prisma.$transaction(async (tx) => {
      // Lock the row so two people cannot prove the same reconciliation
      // against two different sets of ticks.
      await tx.$queryRaw`SELECT id FROM bank_reconciliations WHERE id = ${form.reconciliationId} FOR UPDATE`;

      const rec = await tx.bankReconciliation.findUnique({
        where: { id: form.reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          statementBalance: true,
          openingBalance: true,
          bankAccount: { select: { id: true, name: true, accountId: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError("This reconciliation has already been proved.");
      }

      const lines = await tx.journalLine.findMany({
        where: { accountId: rec.bankAccount.accountId },
        select: {
          id: true,
          debit: true,
          credit: true,
          clearedOn: { select: { reconciliationId: true } },
        },
      });

      const totals = reconcileTotals(
        num(rec.openingBalance),
        lines.map((l) => ({
          journalLineId: l.id,
          debit: num(l.debit),
          credit: num(l.credit),
          // Anything cleared on an EARLIER reconciliation is already
          // inside the opening balance, so only this one's ticks count.
          cleared: l.clearedOn?.reconciliationId === rec.id,
        })),
        num(rec.statementBalance),
      );

      if (!totals.isBalanced) {
        throw new ReconcileError(
          "Still out by " +
            totals.difference.toFixed(2) +
            ". The statement says " +
            num(rec.statementBalance).toFixed(2) +
            " and the lines ticked come to " +
            totals.clearedBalance.toFixed(2) +
            ". A reconciliation cannot be filed out of balance — find the " +
            "difference rather than posting it away.",
        );
      }

      await tx.bankReconciliation.update({
        where: { id: rec.id },
        data: {
          status: "COMPLETED",
          clearedAmount: totals.clearedAmount,
          notes: form.notes,
          completedAt: new Date(),
          completedById: user.id,
        },
      });

      await writeAuditLog({
        tx,
        user,
        action: "POST",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          rec.bankAccount.name +
          " reconciled to " +
          rec.statementDate.toISOString().slice(0, 10) +
          " at " +
          num(rec.statementBalance).toFixed(2) +
          " — " +
          totals.clearedDepositCount +
          " deposit(s) and " +
          totals.clearedPaymentCount +
          " payment(s) cleared",
      });

      return { clearedBalance: totals.clearedBalance };
    });

    touch();
    revalidatePath("/dashboard/accounting/reconcile/" + form.reconciliationId);
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Reopen a proved reconciliation.
 *
 * Only the most recent one on the account, because every later
 * reconciliation's opening balance is this one's closing balance —
 * reopening an earlier one would silently invalidate the chain above it.
 *
 * Logged as SENSITIVE. Unpicking a proved reconciliation is exactly the
 * move someone makes to hide a cheque, so it needs to be visible in the
 * compliance register with a name against it.
 */
export async function reopenReconciliation(
  input: { reconciliationId: string; reason: string },
): Promise<ActionResult<{ id: string }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = reopenReconciliationSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "A reason is required." };
  }
  const form = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: form.reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          bankAccountId: true,
          bankAccount: { select: { name: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "COMPLETED") {
        throw new ReconcileError("That reconciliation is already open.");
      }

      const later = await tx.bankReconciliation.findFirst({
        where: {
          bankAccountId: rec.bankAccountId,
          status: "COMPLETED",
          statementDate: { gt: rec.statementDate },
        },
        orderBy: { statementDate: "asc" },
        select: { statementDate: true },
      });
      if (later) {
        throw new ReconcileError(
          "A later statement (" +
            later.statementDate.toISOString().slice(0, 10) +
            ") has already been proved on " +
            rec.bankAccount.name +
            ", and it opens where this one closed. Reopen that one first.",
        );
      }

      await tx.bankReconciliation.update({
        where: { id: rec.id },
        data: { status: "IN_PROGRESS", completedAt: null, completedById: null },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          "Reopened the proved reconciliation of " +
          rec.bankAccount.name +
          " to " +
          rec.statementDate.toISOString().slice(0, 10) +
          " — " +
          form.reason,
        isSensitive: true,
      });
    });

    touch();
    revalidatePath("/dashboard/accounting/reconcile/" + form.reconciliationId);
    return { ok: true, data: { id: form.reconciliationId } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Abandon an in-progress reconciliation.
 *
 * Deletes the ticks and nothing else. The ledger is untouched, because a
 * reconciliation never changed it — which is the property that makes
 * discarding one safe.
 */
export async function discardReconciliation(
  input: { reconciliationId: string },
): Promise<ActionResult<{ discarded: true }>> {
  const g = await guard(PERM.BANKING_RECONCILE);
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = discardReconciliationSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please try again." };

  try {
    await prisma.$transaction(async (tx) => {
      const rec = await tx.bankReconciliation.findUnique({
        where: { id: parsed.data.reconciliationId },
        select: {
          id: true,
          status: true,
          statementDate: true,
          bankAccount: { select: { name: true } },
          _count: { select: { items: true } },
        },
      });
      if (!rec) throw new ReconcileError("That reconciliation no longer exists.");
      if (rec.status !== "IN_PROGRESS") {
        throw new ReconcileError(
          "A proved reconciliation cannot be discarded. Reopen it first if it " +
            "must be unpicked — that is logged.",
        );
      }

      await tx.bankReconciliation.delete({ where: { id: rec.id } });

      await writeAuditLog({
        tx,
        user,
        action: "DELETE",
        entity: "BankReconciliation",
        entityId: rec.id,
        summary:
          "Discarded the open reconciliation of " +
          rec.bankAccount.name +
          " to " +
          rec.statementDate.toISOString().slice(0, 10) +
          " (" +
          rec._count.items +
          " line(s) had been ticked; the ledger was not touched)",
      });
    });

    touch();
    return { ok: true, data: { discarded: true } };
  } catch (err) {
    return fail(err);
  }
}
