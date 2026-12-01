/**
 * Zod schema for refunding a customer credit.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions. What makes a credit refundable at all lives in
 * `src/lib/refund-rules.ts`, which is pure and unit-tested.
 */

import { z } from "zod";

export const refundCreditSchema = z.object({
  creditMemoId: z.string().min(1),
  bankAccountId: z.string().min(1, "Choose which chequebook to draw the refund on."),
  paymentDate: z.string().min(8, "Pick the date for the cheque."),
  /**
   * Optional: defaults to naming the credit memo. There is deliberately no
   * amount field — a refund returns the unapplied part of the credit and
   * nothing else, so letting someone type a figure would only create ways
   * for the cheque and the credit to disagree.
   */
  memo: z.string().trim().max(200).nullable().default(null),
});

export type RefundCreditValues = z.infer<typeof refundCreditSchema>;
