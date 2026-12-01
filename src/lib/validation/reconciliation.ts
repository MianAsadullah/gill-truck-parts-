/**
 * Zod schemas for bank reconciliation.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions.
 */

import { z } from "zod";

export const startReconciliationSchema = z.object({
  bankAccountId: z.string().min(1, "Pick the account being reconciled."),
  statementDate: z.string().min(8, "Enter the statement's closing date."),
  /**
   * Signed, and deliberately not forced positive: an overdrawn account is
   * a real thing, and refusing to enter it would mean the one month a
   * shop most needs to reconcile is the month it cannot.
   */
  statementBalance: z.number({
    invalid_type_error: "Enter the closing balance from the statement.",
  }),
});

export type StartReconciliationValues = z.infer<typeof startReconciliationSchema>;

export const setClearedSchema = z.object({
  reconciliationId: z.string().min(1),
  journalLineId: z.string().min(1),
  cleared: z.boolean(),
  /** The date the bank shows, which is rarely the date it was written. */
  clearedDate: z.string().nullable().default(null),
});

export type SetClearedValues = z.infer<typeof setClearedSchema>;

/**
 * A charge or credit the shop learns about FROM the statement.
 *
 * This is the one thing a reconciliation is allowed to post, because it
 * is not an adjustment to make the numbers agree — it is a transaction
 * that really happened and had never been recorded.
 */
export const statementAdjustmentKinds = ["FEE", "INTEREST"] as const;
export type StatementAdjustmentKind = (typeof statementAdjustmentKinds)[number];

export const statementAdjustmentSchema = z.object({
  reconciliationId: z.string().min(1),
  kind: z.enum(statementAdjustmentKinds),
  amount: z
    .number()
    .positive("Enter the amount as a positive figure; the kind sets the direction.")
    .max(1_000_000, "That is larger than this screen will accept."),
  date: z.string().min(8, "Enter the date the bank shows."),
  memo: z.string().trim().min(2, "Say what it was.").max(120),
});

export type StatementAdjustmentValues = z.infer<typeof statementAdjustmentSchema>;

export const completeReconciliationSchema = z.object({
  reconciliationId: z.string().min(1),
  notes: z.string().trim().max(500).nullable().default(null),
});

export const reopenReconciliationSchema = z.object({
  reconciliationId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(5, "Reopening a proved reconciliation needs a reason — it is logged.")
    .max(200),
});

export const discardReconciliationSchema = z.object({
  reconciliationId: z.string().min(1),
});

/**
 * Correcting the statement header on an OPEN reconciliation.
 *
 * A mistyped closing balance is the likeliest error on this screen, and
 * without this the only remedy would be discarding the reconciliation and
 * re-ticking three hundred lines. The figure stays editable only while
 * the reconciliation is open; once proved it is part of the chain.
 */
export const amendStatementSchema = z.object({
  reconciliationId: z.string().min(1),
  statementDate: z.string().min(8, "Enter the statement's closing date."),
  statementBalance: z.number({
    invalid_type_error: "Enter the closing balance from the statement.",
  }),
});

export type AmendStatementValues = z.infer<typeof amendStatementSchema>;
