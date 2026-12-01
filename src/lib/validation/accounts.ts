/**
 * Zod schemas for the chart of accounts.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions. The rules that need to know an account's history
 * — what may be renumbered, what may be deactivated — live in
 * `src/lib/coa-rules.ts`, which is pure and unit-tested.
 */

import { z } from "zod";

const ACCOUNT_TYPES = [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "INCOME",
  "COST_OF_GOODS_SOLD",
  "EXPENSE",
  "OTHER_INCOME",
  "OTHER_EXPENSE",
] as const;

const SUB_TYPES = [
  "BANK",
  "ACCOUNTS_RECEIVABLE",
  "INVENTORY",
  "OTHER_CURRENT_ASSET",
  "FIXED_ASSET",
  "ACCOUNTS_PAYABLE",
  "CREDIT_CARD",
  "OTHER_CURRENT_LIABILITY",
  "LONG_TERM_LIABILITY",
  "SALES_TAX_PAYABLE",
  "EQUITY",
  "RETAINED_EARNINGS",
  "SALES_INCOME",
  "SERVICE_INCOME",
  "COGS",
  "OPERATING_EXPENSE",
  "OTHER",
] as const;

export const createAccountSchema = z.object({
  number: z
    .string()
    .trim()
    .regex(/^[0-9]{4}$/, "An account number is four digits, like 6600."),
  name: z.string().trim().min(3, "Give the account a name.").max(80),
  type: z.enum(ACCOUNT_TYPES),
  subType: z.enum(SUB_TYPES),
  description: z.string().trim().max(200).nullable().default(null),
  /** Optional parent, for a subaccount. */
  parentId: z.string().nullable().default(null),
});

export type CreateAccountValues = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z.object({
  id: z.string().min(1),
  number: z
    .string()
    .trim()
    .regex(/^[0-9]{4}$/, "An account number is four digits, like 6600."),
  name: z.string().trim().min(3, "Give the account a name.").max(80),
  type: z.enum(ACCOUNT_TYPES),
  subType: z.enum(SUB_TYPES),
  description: z.string().trim().max(200).nullable().default(null),
});

export type UpdateAccountValues = z.infer<typeof updateAccountSchema>;

export const setAccountActiveSchema = z.object({
  id: z.string().min(1),
  isActive: z.boolean(),
});

export type SetAccountActiveValues = z.infer<typeof setAccountActiveSchema>;

export const deleteAccountSchema = z.object({
  id: z.string().min(1),
  /** Typed back by the user, so a click cannot delete the wrong row. */
  confirmNumber: z.string().trim().min(1, "Type the account number to confirm."),
});

export type DeleteAccountValues = z.infer<typeof deleteAccountSchema>;
