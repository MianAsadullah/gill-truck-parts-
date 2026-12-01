/**
 * Zod schemas for supplier credits.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions — exporting a schema or a constant from one is a
 * build error, not a style preference.
 */

import { z } from "zod";

export const vendorCreditReasons = [
  "RETURN_TO_VENDOR",
  "WARRANTY_RECOVERY",
  "OVERBILLED",
  "SHORT_SHIPPED",
  "REBATE",
  "OTHER",
] as const;

const lineSchema = z
  .object({
    productId: z.string().nullable().default(null),
    accountId: z.string().nullable().default(null),
    description: z.string().trim().min(1, "Describe the line.").max(200),
    quantity: z.number().finite().positive("Enter a positive quantity."),
    unitCost: z.number().finite().nonnegative("Enter a positive cost."),
    returnsStock: z.boolean().default(true),
  })
  .superRefine((l, ctx) => {
    if (l.returnsStock && !l.productId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["productId"],
        message: "Choose the part going back to the supplier.",
      });
    }
    if (!l.returnsStock && !l.accountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["accountId"],
        message: "Choose the account this credit reverses.",
      });
    }
  });

export const vendorCreditSchema = z.object({
  vendorId: z.string().min(1, "Choose the supplier."),
  billId: z.string().nullable().default(null),
  creditDate: z.string().min(1, "Enter the credit date."),
  reason: z.enum(vendorCreditReasons),
  memo: z.string().trim().max(300).nullable().default(null),
  warrantyClaimId: z.string().nullable().default(null),
  lines: z.array(lineSchema).min(1, "Add at least one line."),
});

export type VendorCreditValues = z.infer<typeof vendorCreditSchema>;
