/**
 * Zod schemas for the fixed asset register.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions. The depreciation arithmetic lives in
 * `src/lib/depreciation.ts`, which is pure and unit-tested.
 */

import { z } from "zod";

export const createAssetSchema = z.object({
  description: z.string().trim().min(3, "Describe the asset.").max(160),
  assetAccountId: z.string().min(1, "Choose the account its cost sits in."),
  accumAccountId: z.string().min(1, "Choose the accumulated depreciation account."),
  expenseAccountId: z.string().min(1, "Choose the depreciation expense account."),
  cost: z.number().positive("The cost must be more than zero."),
  salvageValue: z.number().min(0, "Salvage cannot be negative."),
  lifeMonths: z
    .number()
    .int("Useful life is a whole number of months.")
    .min(1, "Useful life must be at least one month.")
    .max(600, "Six hundred months is fifty years — check the figure."),
  inServiceDate: z.string().min(8, "Pick the date it was placed in service."),
  notes: z.string().trim().max(300).nullable().default(null),
});

export type CreateAssetValues = z.infer<typeof createAssetSchema>;

export const runDepreciationSchema = z.object({
  /** The month to depreciate THROUGH, as YYYY-MM-DD. */
  throughDate: z.string().min(8, "Pick the month to depreciate through."),
});

export type RunDepreciationValues = z.infer<typeof runDepreciationSchema>;

export const disposeAssetSchema = z.object({
  assetId: z.string().min(1),
  disposedOn: z.string().min(8, "Pick the date it left."),
  /** Zero for something scrapped. */
  proceeds: z.number().min(0, "Proceeds cannot be negative."),
  /** Where the money landed. Required only when there are proceeds. */
  bankAccountId: z.string().nullable().default(null),
  reason: z.string().trim().min(4, "Say what happened to it.").max(200),
});

export type DisposeAssetValues = z.infer<typeof disposeAssetSchema>;
