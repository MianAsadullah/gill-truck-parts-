/**
 * Zod schemas for a manual journal entry.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions.
 *
 * Shape rules that are arithmetic rather than field-level — does it
 * balance, does it touch two different accounts, is a line negative — live
 * in `src/lib/journal-rules.ts` so the form and the action can apply the
 * same ones, and so they can be unit-tested without a database.
 */

import { z } from "zod";

export const journalLineSchema = z.object({
  key: z.string(),
  accountId: z.string().min(1, "Pick an account for every line with an amount."),
  debit: z.number().nonnegative("A debit cannot be negative."),
  credit: z.number().nonnegative("A credit cannot be negative."),
  memo: z.string().trim().max(200).nullable().default(null),
});

export type JournalLineValues = z.infer<typeof journalLineSchema>;

export const manualJournalSchema = z.object({
  entryDate: z.string().min(8, "Pick the date the entry is to be posted on."),
  /**
   * Required, unlike most memos in this system. A manual entry is the one
   * posting with no document behind it, so the memo is the only record of
   * why it exists — and the person reading it in eleven months will be an
   * auditor or an accountant who was not here.
   */
  memo: z
    .string()
    .trim()
    .min(
      5,
      "Describe what this entry is for. It is the only explanation the " +
        "general ledger will ever carry for it.",
    )
    .max(300),
  reference: z.string().trim().max(60).nullable().default(null),
  lines: z.array(journalLineSchema).min(2, "An entry needs at least two lines."),
});

export type ManualJournalValues = z.infer<typeof manualJournalSchema>;

export const reverseJournalSchema = z.object({
  entryId: z.string().min(1),
  entryDate: z.string().min(8, "Pick the date to post the reversal on."),
  reason: z
    .string()
    .trim()
    .min(5, "Say why the entry is being reversed.")
    .max(300),
});

export type ReverseJournalValues = z.infer<typeof reverseJournalSchema>;
