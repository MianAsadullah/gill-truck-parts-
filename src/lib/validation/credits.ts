/**
 * Zod schemas for credit memos, core returns and warranty claims.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions. The same schemas run in the browser through the
 * resolver and again on the server before anything posts.
 */

import { z } from "zod";

export const creditReasons = [
  "RETURN",
  "CORE_RETURN",
  "WARRANTY",
  "PRICE_ADJUSTMENT",
  "BILLING_ERROR",
  "GOODWILL",
  "OTHER",
] as const;

export const creditItemTypes = [
  "INVENTORY",
  "NON_INVENTORY",
  "SERVICE",
  "OTHER_CHARGE",
] as const;

export const creditLineSchema = z.object({
  productId: z.string().nullable().default(null),
  isManual: z.boolean().default(false),
  itemType: z.enum(creditItemTypes),
  sku: z.string().nullable().default(null),
  description: z
    .string()
    .trim()
    .min(1, "Describe what is being credited.")
    .max(200, "Keep a line under 200 characters."),
  quantity: z.number().finite("Enter a quantity."),
  unitOfMeasure: z.string().default("EA"),
  rate: z.number().finite("Enter a rate."),
  isTaxable: z.boolean().default(true),
  /**
   * Whether the part goes back on the shelf. The default is true because
   * most returns are saleable, but a warranty failure is usually scrapped
   * and must not reverse cost of goods sold.
   */
  restock: z.boolean().default(true),
  unitCost: z.number().finite().default(0),
  originalInvoiceLineId: z.string().nullable().default(null),
  coreDepositId: z.string().nullable().default(null),
});

export type CreditLineValues = z.infer<typeof creditLineSchema>;

export const creditMemoFormSchema = z
  .object({
    customerId: z.string().min(1, "Choose the customer being credited."),
    invoiceId: z.string().nullable().default(null),
    creditDate: z.string().min(1, "Enter the credit date."),
    reason: z.enum(creditReasons),
    memo: z.string().trim().max(300).nullable().default(null),
    taxCodeId: z.string().nullable().default(null),
    taxRate: z.number().min(0).max(1).default(0),
    lines: z.array(creditLineSchema).min(1, "Add at least one line to credit."),
  })
  .superRefine((v, ctx) => {
    let total = 0;

    v.lines.forEach((line, i) => {
      total += line.quantity * line.rate;

      // A credit is entered in positive numbers and subtracts on posting.
      // Allowing negatives here would let one memo both credit and charge,
      // which no customer-facing document should ever do.
      if (line.quantity <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "quantity"],
          message: "Enter a positive quantity. A credit subtracts on its own.",
        });
      }
      if (line.rate < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "rate"],
          message: "Enter a positive rate. A credit subtracts on its own.",
        });
      }

      // Only a stocked part can be restocked; flagging a service line for
      // restock would reverse cost that was never capitalised.
      if (line.restock && line.itemType !== "INVENTORY") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "restock"],
          message: "Only a stocked part can be put back on the shelf.",
        });
      }
      if (line.itemType === "INVENTORY" && !line.productId && !line.isManual) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "productId"],
          message: "Choose the part being returned.",
        });
      }
    });

    if (Math.round(total * 100) <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lines"],
        message: "A credit memo must be for more than zero.",
      });
    }
  });

export type CreditMemoFormValues = z.infer<typeof creditMemoFormSchema>;

/* ── applying a credit ─────────────────────────────────────────────── */

export const applyCreditSchema = z.object({
  creditMemoId: z.string().min(1),
  applications: z
    .array(
      z.object({
        invoiceId: z.string().min(1),
        amount: z.number().finite().nonnegative(),
      }),
    )
    .min(1, "Choose at least one invoice to apply this credit to."),
});

export type ApplyCreditValues = z.infer<typeof applyCreditSchema>;

export const voidCreditSchema = z.object({
  creditMemoId: z.string().min(1),
  reason: z.string().trim().min(4, "Give a reason for voiding this credit.").max(200),
});

export type VoidCreditValues = z.infer<typeof voidCreditSchema>;

/* ── cores ─────────────────────────────────────────────────────────── */

export const waiveCoreSchema = z.object({
  coreDepositId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(4, "Say why this core is being written off.")
    .max(200),
});

export type WaiveCoreValues = z.infer<typeof waiveCoreSchema>;

/* ── warranty ──────────────────────────────────────────────────────── */

export const warrantyResolutions = [
  "PENDING",
  "CREDIT",
  "REPLACEMENT",
  "REPAIR",
  "DENIED",
] as const;

export const warrantyClaimSchema = z.object({
  invoiceLineId: z.string().min(1, "Choose the line that failed."),
  serialNumber: z.string().trim().max(60).nullable().default(null),
  failureDate: z.string().nullable().default(null),
  metersAtFailure: z.string().trim().max(40).nullable().default(null),
  complaint: z
    .string()
    .trim()
    .min(5, "Describe the failure — a vendor will ask.")
    .max(1000),
  diagnosis: z.string().trim().max(1000).nullable().default(null),
  vendorId: z.string().nullable().default(null),
  vendorClaimRef: z.string().trim().max(60).nullable().default(null),
  vendorCreditExpected: z.number().finite().nonnegative().default(0),
});

export type WarrantyClaimValues = z.infer<typeof warrantyClaimSchema>;

export const warrantyDecisionSchema = z
  .object({
    claimId: z.string().min(1),
    approve: z.boolean(),
    resolution: z.enum(warrantyResolutions),
    denyReason: z.string().trim().max(300).nullable().default(null),
    /** Whether the failed part comes back into saleable stock. Rarely true. */
    restock: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.approve && !v.denyReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["denyReason"],
        message: "Tell the customer why the claim was denied.",
      });
    }
    if (v.approve && v.resolution === "DENIED") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolution"],
        message: "An approved claim needs a resolution other than Denied.",
      });
    }
    if (!v.approve && v.resolution !== "DENIED") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolution"],
        message: "A denied claim's resolution is Denied.",
      });
    }
  });

export type WarrantyDecisionValues = z.infer<typeof warrantyDecisionSchema>;
