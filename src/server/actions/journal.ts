"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { postJournalEntry, LedgerError } from "@/lib/ledger";
import { round2, formatMoney } from "@/lib/money";
import {
  controlRuleFor,
  describeRefusal,
  validateJournalShape,
  journalTotals,
  type JournalLineLike,
} from "@/lib/journal-rules";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  manualJournalSchema,
  reverseJournalSchema,
  type ManualJournalValues,
  type ReverseJournalValues,
} from "@/lib/validation/journal";

/**
 * The General Journal — the one posting in this system with no document
 * behind it.
 *
 * Everything else here describes something that happened: an invoice was
 * raised, parts arrived, a cheque was printed. A manual entry describes
 * nothing; it simply asserts. That is what makes it necessary — monthly
 * depreciation, an accrual, a correction an accountant has to make — and
 * what makes it the only posting capable of contradicting the rest of the
 * books rather than recording them.
 *
 * WHAT THIS MODULE DOES NOT HAVE TO ENFORCE
 * -----------------------------------------
 * Two of the three rules that matter are already enforced underneath it.
 * `postJournalEntry` refuses an entry whose debits and credits differ, and
 * refuses any posting dated on or before the closing date. Neither is
 * re-implemented here. A control re-checked at the screen is a control with
 * two definitions, and the screen's copy is the one that drifts.
 *
 * WHAT IT DOES ENFORCE
 * --------------------
 * Which accounts a hand-written entry may touch — see
 * `src/lib/journal-rules.ts`. The derived control accounts (A/R, A/P,
 * Inventory, the sales-tax accounts, Undeposited Funds, Accrued Payroll)
 * are refused, because their balances are proved against subledgers and a
 * manual line makes the two disagree while the trial balance goes on
 * balancing. The refusal names the door to use instead.
 *
 * And that a posted entry is never edited or deleted, only reversed. The
 * ledger is append-only; correcting history by rewriting it is how a set of
 * books stops being evidence of anything.
 */

class JournalError extends Error {}

async function guard(): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(PERM.ACCOUNTING_POST_JOURNAL) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to post a journal entry." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof JournalError) return { ok: false, error: err.message };
  // The balance invariant and the closing date both arrive as these, and
  // both already carry a message written for whoever is reading the screen.
  if (err instanceof LedgerError) return { ok: false, error: err.message };
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was posted." };
}

function touch() {
  revalidatePath("/dashboard/accounting/journal");
  revalidatePath("/dashboard/accounting/general-ledger");
  revalidatePath("/dashboard/accounting/trial-balance");
  revalidatePath("/dashboard/accounting/accounts");
}

/* ── posting ───────────────────────────────────────────────────────── */

export async function postManualEntry(
  input: ManualJournalValues,
): Promise<ActionResult<{ entryNo: string; id: string; total: number }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = manualJournalSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const entryDate = parseFormDate(form.entryDate);
  if (!entryDate) return { ok: false, error: "Enter a valid date." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      /*
       * Resolve the accounts first. The form sends ids; everything below
       * needs the number (which is what the ledger posts against) and the
       * subType (which is what decides whether this account may be touched
       * by hand at all).
       */
      const ids = Array.from(
        new Set(
          form.lines
            .filter((l) => round2(l.debit) !== 0 || round2(l.credit) !== 0)
            .map((l) => l.accountId)
            .filter(Boolean),
        ),
      );
      const accounts = await tx.account.findMany({
        where: { id: { in: ids } },
        select: { id: true, number: true, name: true, subType: true, isActive: true },
      });
      const byId = new Map(accounts.map((a) => [a.id, a]));

      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new JournalError(
          "One of the accounts on this entry no longer exists. Reload the screen.",
        );
      }

      const inactive = accounts.filter((a) => !a.isActive);
      if (inactive.length > 0) {
        throw new JournalError(
          "Account " +
            inactive[0].number +
            " " +
            inactive[0].name +
            " is no longer active, so nothing can be posted to it.",
        );
      }

      /*
       * THE CONTROL-ACCOUNT REFUSAL.
       *
       * Checked against every line before anything is written, and named
       * one account at a time: told "you cannot post to a control account"
       * nobody knows which line to fix.
       */
      for (const [i, line] of form.lines.entries()) {
        if (round2(line.debit) === 0 && round2(line.credit) === 0) continue;
        const account = byId.get(line.accountId);
        if (!account) continue;
        const rule = controlRuleFor(account);
        if (rule) {
          throw new JournalError(
            "Line " + (i + 1) + ": " + describeRefusal(account, rule),
          );
        }
      }

      // Shape rules, re-applied server-side against the real account
      // numbers rather than trusting whatever the form decided.
      const shaped: (JournalLineLike & { memo: string | null })[] = form.lines.map((l) => ({
        accountNumber: byId.get(l.accountId)?.number ?? null,
        debit: round2(l.debit),
        credit: round2(l.credit),
        memo: l.memo,
      }));

      const problems = validateJournalShape(shaped);
      if (problems.length > 0) throw new JournalError(problems.join(" "));

      const totals = journalTotals(shaped);

      const entry = await postJournalEntry({
        tx,
        source: "MANUAL",
        entryDate,
        memo: form.memo,
        referenceType: form.reference ? "ManualReference" : null,
        referenceId: form.reference ?? null,
        createdById: user.id,
        lines: shaped
          .filter((l) => l.debit !== 0 || l.credit !== 0)
          .map((l) => ({
            accountNumber: l.accountNumber!,
            debit: l.debit || undefined,
            credit: l.credit || undefined,
            memo: l.memo,
          })),
      });

      /*
       * Logged as SENSITIVE. Not because it is suspect, but because it is
       * the one posting with no document to go back to: whoever reviews
       * the books later cannot pull an invoice or a cheque to see what it
       * was for, only this row and the memo. That is exactly what the
       * compliance register is for.
       */
      await writeAuditLog({
        tx,
        user,
        action: "POST",
        entity: "JournalEntry",
        entityId: entry.id,
        summary:
          "Posted manual journal entry " +
          entry.entryNo +
          " dated " +
          form.entryDate +
          " for " +
          formatMoney(totals.debit) +
          " across " +
          totals.lineCount +
          " line(s) — " +
          form.memo,
        isSensitive: true,
      });

      return { entryNo: entry.entryNo, id: entry.id, total: totals.debit };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── reversing ─────────────────────────────────────────────────────── */

/**
 * Reverse a manual entry by posting its mirror image.
 *
 * Not an edit and not a delete. The original stays exactly as posted and a
 * second entry undoes it, so the ledger says what was done and what was
 * then undone — which is the only version of events an auditor can check.
 *
 * The reversal is dated independently of the original on purpose. An entry
 * made in a month that has since closed can only be reversed in an open
 * one, and `postJournalEntry` will refuse any other date anyway.
 */
export async function reverseManualEntry(
  input: ReverseJournalValues,
): Promise<ActionResult<{ entryNo: string; reversesNo: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = reverseJournalSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const entryDate = parseFormDate(form.entryDate);
  if (!entryDate) return { ok: false, error: "Enter a valid date." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      const original = await tx.journalEntry.findUnique({
        where: { id: form.entryId },
        select: {
          id: true,
          entryNo: true,
          source: true,
          memo: true,
          isReversal: true,
          lines: {
            select: {
              debit: true,
              credit: true,
              memo: true,
              account: { select: { number: true, name: true, isActive: true } },
            },
          },
        },
      });
      if (!original) throw new JournalError("That entry no longer exists.");

      /*
       * Only manual entries. A cheque's posting is reversed by voiding the
       * cheque, which also frees the cheque number and releases the bill it
       * paid; undoing the GL half on its own would leave the document
       * claiming to be paid.
       */
      if (original.source !== "MANUAL") {
        throw new JournalError(
          "Entry " +
            original.entryNo +
            " was posted by the " +
            original.source.toLowerCase().replace(/_/g, " ") +
            " module, not by hand. Reverse it by voiding the document that " +
            "created it, so the document and the ledger stay in step.",
        );
      }
      if (original.isReversal) {
        throw new JournalError(
          "Entry " +
            original.entryNo +
            " is itself a reversal. Reversing a reversal re-posts the " +
            "original — post a fresh entry instead, so the ledger reads as " +
            "what you meant rather than as a double negative.",
        );
      }

      const already = await tx.journalEntry.findFirst({
        where: { reversesId: original.id },
        select: { entryNo: true },
      });
      if (already) {
        throw new JournalError(
          "Entry " +
            original.entryNo +
            " was already reversed by " +
            already.entryNo +
            ".",
        );
      }

      const dead = original.lines.find((l) => !l.account.isActive);
      if (dead) {
        throw new JournalError(
          "Account " +
            dead.account.number +
            " " +
            dead.account.name +
            " has since been deactivated, so the reversal cannot post to it. " +
            "Reactivate it first.",
        );
      }

      const entry = await postJournalEntry({
        tx,
        source: "MANUAL",
        entryDate,
        memo:
          "Reversal of " + original.entryNo + " — " + form.reason,
        referenceType: "JournalEntry",
        referenceId: original.id,
        createdById: user.id,
        isReversal: true,
        reversesId: original.id,
        // The mirror: every debit becomes a credit and vice versa. Because
        // the original balanced, so does this.
        lines: original.lines.map((l) => ({
          accountNumber: l.account.number,
          debit: round2(Number(l.credit)) || undefined,
          credit: round2(Number(l.debit)) || undefined,
          memo: l.memo,
        })),
      });

      await writeAuditLog({
        tx,
        user,
        action: "POST",
        entity: "JournalEntry",
        entityId: entry.id,
        summary:
          "Reversed manual journal entry " +
          original.entryNo +
          " with " +
          entry.entryNo +
          " dated " +
          form.entryDate +
          " — " +
          form.reason,
        isSensitive: true,
      });

      return { entryNo: entry.entryNo, reversesNo: original.entryNo };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}
