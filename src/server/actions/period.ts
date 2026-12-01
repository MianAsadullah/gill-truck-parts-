"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError, type AuthUser } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import {
  isDateClosed,
  classifyCloseRequest,
  isoDay,
  firstOpenDate,
} from "@/lib/period";
import type { ActionResult } from "@/lib/validation/invoice";
import { parseFormDate } from "@/lib/validation/purchasing";
import {
  closeBooksSchema,
  reopenBooksSchema,
  type CloseBooksValues,
  type ReopenBooksValues,
} from "@/lib/validation/period";

/**
 * Closing and reopening a period.
 *
 * The closing date itself is enforced in `postJournalEntry`, not here —
 * one check at the routine every posting goes through, so no screen can
 * forget to ask. This module only moves the date, and records who moved
 * it and why.
 *
 * TWO DIRECTIONS, DELIBERATELY NOT ONE ACTION
 * -------------------------------------------
 * Moving the date forward closes a period: routine, done monthly.
 * Moving it back reopens one, which can invalidate a sales-tax return
 * already filed and a bank reconciliation already proved. They are the
 * same database write and completely different acts, so they are separate
 * actions with separate requirements: closing takes an optional note,
 * reopening demands a reason and is logged as sensitive.
 */

class PeriodError extends Error {}

async function guard(): Promise<{ user: AuthUser } | { error: string }> {
  try {
    return { user: await requirePermission(PERM.ACCOUNTING_CLOSE_PERIOD) };
  } catch (err) {
    if (err instanceof PermissionError) {
      return { error: "You do not have permission to close or reopen a period." };
    }
    if (err instanceof AuthError) {
      return { error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }
}

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof PeriodError) return { ok: false, error: err.message };
  console.error(err);
  return { ok: false, error: "Something went wrong. Nothing was changed." };
}

function touch() {
  revalidatePath("/dashboard/accounting/close-books");
  revalidatePath("/dashboard/accounting/trial-balance");
  revalidatePath("/dashboard/settings");
}

/** The closing date in force, or null if the books have never been closed. */
export async function currentClosingDate(): Promise<Date | null> {
  const row = await prisma.periodClose.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { closedThrough: true },
  });
  return row?.closedThrough ?? null;
}

/* ── closing ───────────────────────────────────────────────────────── */

/**
 * Close the books through a date.
 *
 * Refused if it would move the date backwards — that is reopening, and it
 * goes through `reopenBooks` where a reason is required. Refused if the
 * date is in the future, because a closing date ahead of today shuts
 * periods nobody has worked yet and would stop the shop invoicing, in a
 * way that reads as the software being broken rather than as a setting.
 */
export async function closeBooks(
  input: CloseBooksValues,
): Promise<ActionResult<{ closedThrough: string; firstOpen: string }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = closeBooksSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please correct the form." };
  }
  const form = parsed.data;

  const closedThrough = parseFormDate(form.closedThrough);
  if (!closedThrough) return { ok: false, error: "Enter a valid date." };

  try {
    const out = await prisma.$transaction(async (tx) => {
      const existing = await tx.periodClose.findFirst({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { closedThrough: true },
      });
      const current = existing?.closedThrough ?? null;

      const verdict = classifyCloseRequest(closedThrough, current);

      if (verdict.isFuture) {
        throw new PeriodError(
          "A closing date cannot be in the future — " +
            isoDay(closedThrough) +
            " has not happened yet, and closing through it would stop every " +
            "invoice, bill and cheque until it passes.",
        );
      }
      if (verdict.kind === "no-change") {
        throw new PeriodError(
          "The books are already closed through " + isoDay(closedThrough) + ".",
        );
      }
      if (verdict.kind === "reopen") {
        throw new PeriodError(
          "That would move the closing date back from " +
            isoDay(current!) +
            " to " +
            isoDay(closedThrough) +
            ", reopening a period that is already closed. Use Reopen for " +
            "that — it needs a reason, because a filed return or a proved " +
            "reconciliation may depend on the period staying shut.",
        );
      }

      await tx.periodClose.create({
        data: {
          closedThrough,
          previousThrough: current,
          isReopen: false,
          reason: form.reason,
          closedById: user.id,
        },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "PeriodClose",
        entityId: null,
        summary:
          "Closed the books through " +
          isoDay(closedThrough) +
          (current ? " (was " + isoDay(current) + ")" : " (first close)") +
          (form.reason ? " — " + form.reason : ""),
      });

      const open = firstOpenDate(closedThrough);
      return {
        closedThrough: isoDay(closedThrough),
        firstOpen: open ? isoDay(open) : "",
      };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}

/* ── reopening ─────────────────────────────────────────────────────── */

/**
 * Move the closing date back, or clear it entirely.
 *
 * Logged as SENSITIVE. A filed sales-tax return and a proved bank
 * reconciliation both rest on the period staying shut, and whoever has to
 * work out later why a quarter's figures moved needs to find this in the
 * compliance register with a name and a reason against it.
 */
export async function reopenBooks(
  input: ReopenBooksValues,
): Promise<ActionResult<{ closedThrough: string | null }>> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const { user } = g;

  const parsed = reopenBooksSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "A reason is required." };
  }
  const form = parsed.data;

  const target = form.closedThrough ? parseFormDate(form.closedThrough) : null;
  if (form.closedThrough && !target) {
    return { ok: false, error: "Enter a valid date, or clear it to reopen everything." };
  }

  try {
    const out = await prisma.$transaction(async (tx) => {
      const existing = await tx.periodClose.findFirst({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { closedThrough: true },
      });
      const current = existing?.closedThrough ?? null;
      if (!current) {
        throw new PeriodError(
          "Every period is already open, so there is nothing to reopen.",
        );
      }

      if (target && !isDateClosed(target, current)) {
        throw new PeriodError(
          "That date is not earlier than the current closing date of " +
            isoDay(current) +
            ", so it would not reopen anything. Use Close to move the date forward.",
        );
      }

      await tx.periodClose.create({
        data: {
          // null means nothing is refused. The latest row still wins; it
          // just wins with "no closing date".
          closedThrough: target,
          previousThrough: current,
          isReopen: true,
          reason: form.reason,
          closedById: user.id,
        },
      });

      await writeAuditLog({
        tx,
        user,
        action: "UPDATE",
        entity: "PeriodClose",
        entityId: null,
        summary:
          "REOPENED a closed period: the closing date moved back from " +
          isoDay(current) +
          " to " +
          (target ? isoDay(target) : "none — everything is open again") +
          " — " +
          form.reason,
        isSensitive: true,
      });

      return { closedThrough: target ? isoDay(target) : null };
    });

    touch();
    return { ok: true, data: out };
  } catch (err) {
    return fail(err);
  }
}
