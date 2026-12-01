/**
 * Zod schemas for closing and reopening a period.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions.
 */

import { z } from "zod";

export const closeBooksSchema = z.object({
  /** Nothing may be posted on or before this date. */
  closedThrough: z.string().min(8, "Pick the date to close through."),
  reason: z.string().trim().max(200).nullable().default(null),
});

export type CloseBooksValues = z.infer<typeof closeBooksSchema>;

export const reopenBooksSchema = z.object({
  /**
   * The new, earlier closing date. Clearing the closing date entirely is
   * expressed by passing null, which reopens everything.
   */
  closedThrough: z.string().nullable().default(null),
  reason: z
    .string()
    .trim()
    .min(
      10,
      "Reopening a closed period needs a reason — returns and reconciliations " +
        "already signed off may depend on it.",
    )
    .max(200),
});

export type ReopenBooksValues = z.infer<typeof reopenBooksSchema>;
