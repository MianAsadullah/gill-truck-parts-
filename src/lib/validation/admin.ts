/**
 * Zod schemas for the Preferences screen.
 *
 * Outside the `"use server"` module because a server-action file may only
 * export async functions.
 */

import { z } from "zod";

export const companySettingsSchema = z.object({
  legalName: z.string().trim().min(2, "The company needs a name.").max(120),
  address1: z.string().trim().max(120).nullable().default(null),
  city: z.string().trim().max(80).nullable().default(null),
  state: z.string().trim().max(40).nullable().default(null),
  postalCode: z.string().trim().max(20).nullable().default(null),
  phone: z.string().trim().max(40).nullable().default(null),
  email: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .default(null)
    .refine(
      (v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
      "That does not look like an email address.",
    ),
  taxId: z.string().trim().max(40).nullable().default(null),
  fiscalYearStartMonth: z
    .number()
    .int()
    .min(1, "Pick a month.")
    .max(12, "Pick a month."),
  /**
   * The hard switch. With this off no below-minimum sale is possible at
   * all, manager code or not — which is why turning it off is treated as
   * a sensitive change rather than an ordinary preference.
   */
  allowPriceOverride: z.boolean(),
  defaultTaxCodeId: z.string().nullable().default(null),
  /** Shown beside money on bills and payables, e.g. "Total (CAD)". */
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as CAD or USD.")
    .default("USD"),
});

export type CompanySettingsValues = z.infer<typeof companySettingsSchema>;

/* ── users ─────────────────────────────────────────────────────────── */

export const roleCodes = [
  "ADMIN",
  "ACCOUNTANT",
  "MANAGER",
  "PURCHASING",
  "COUNTER_SALES",
  "VIEWER",
] as const;

/**
 * Password rules.
 *
 * Length over character classes: a 10-character passphrase beats
 * "Pa$$w0rd" and people actually remember it. The seed's demo password is
 * deliberately shorter than this, which is why it can only be set by the
 * seed and not through this form.
 */
const password = z
  .string()
  .min(10, "Use at least 10 characters — length beats punctuation.")
  .max(200);

/** A manager's override code is typed at a counter, in front of a customer. */
const overrideCode = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/, "An override code is 4 to 8 digits.");

export const createUserSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(2, "Initials are needed — they print on invoices.")
    .max(8, "Keep it short; it prints in the Rep column.")
    .regex(/^[A-Za-z0-9]+$/, "Letters and digits only."),
  email: z.string().trim().min(2, "A sign-in name is required.").max(120),
  fullName: z.string().trim().min(2, "Enter the person's name.").max(120),
  roleCode: z.enum(roleCodes),
  password,
  overrideCode: overrideCode.nullable().default(null),
});

export type CreateUserValues = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  userId: z.string().min(1),
  fullName: z.string().trim().min(2, "Enter the person's name.").max(120),
  employeeCode: z
    .string()
    .trim()
    .min(2)
    .max(8)
    .regex(/^[A-Za-z0-9]+$/, "Letters and digits only."),
  roleCode: z.enum(roleCodes),
  isActive: z.boolean(),
});

export type UpdateUserValues = z.infer<typeof updateUserSchema>;

export const resetCredentialsSchema = z
  .object({
    userId: z.string().min(1),
    /** Blank leaves the password alone. */
    password: z.union([password, z.literal("")]).default(""),
    /** Blank leaves the code alone; "clear" removes it. */
    overrideCode: z.union([overrideCode, z.literal(""), z.literal("clear")]).default(""),
  })
  .refine(
    (v) => v.password !== "" || v.overrideCode !== "",
    "Nothing to change — set a password, an override code, or both.",
  );

export type ResetCredentialsValues = z.infer<typeof resetCredentialsSchema>;

/* ── terms and tax codes ───────────────────────────────────────────── */

export const termsSchema = z
  .object({
    id: z.string().nullable().default(null),
    name: z.string().trim().min(2, "Name the terms.").max(60),
    netDays: z.number().int().min(0, "Cannot be negative.").max(365),
    discountPct: z.number().min(0).max(1, "Enter a fraction, e.g. 0.02 for 2%."),
    discountDays: z.number().int().min(0).max(365),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    // An early-payment discount you can only claim after the bill is due
    // is not a discount; it is a trap for whoever reads the terms.
    if (v.discountPct > 0 && v.discountDays > v.netDays) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountDays"],
        message:
          "The discount window cannot run past the due date — " +
          v.discountDays + " days against net " + v.netDays + ".",
      });
    }
    if (v.discountPct > 0 && v.discountDays === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountDays"],
        message: "A discount needs a window to claim it in.",
      });
    }
  });

export type TermsValues = z.infer<typeof termsSchema>;

export const taxCodeSchema = z.object({
  id: z.string().nullable().default(null),
  code: z
    .string()
    .trim()
    .min(2, "Give the code a short name.")
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, "Letters, digits and hyphens only."),
  name: z.string().trim().min(2, "Name the jurisdiction.").max(80),
  rate: z
    .number()
    .min(0, "Cannot be negative.")
    // A sales-tax rate above 25% is almost always a decimal-point slip —
    // 8.25 typed where 0.0825 was meant, which would overcharge every
    // customer by a hundredfold until someone noticed.
    .max(0.25, "Enter a fraction: 0.0825 for 8.25%. Rates above 25% are rejected."),
  isActive: z.boolean().default(true),
});

export type TaxCodeValues = z.infer<typeof taxCodeSchema>;

/* ── tax jurisdictions ─────────────────────────────────────────────── */

export const taxComponentSchema = z.object({
  id: z.string().nullable().default(null),
  taxCodeId: z.string().min(1),
  name: z.string().trim().min(2, "Name the jurisdiction slice.").max(60),
  authority: z
    .string()
    .trim()
    .min(2, "Who is the return filed with?")
    .max(60),
  rate: z
    .number()
    .min(0, "Cannot be negative.")
    .max(0.25, "Enter a fraction: 0.06 for 6%."),
  accountId: z.string().nullable().default(null),
  sortOrder: z.number().int().min(0).max(99).default(0),
  isActive: z.boolean().default(true),
});

export type TaxComponentValues = z.infer<typeof taxComponentSchema>;

export const deleteTaxComponentSchema = z.object({
  id: z.string().min(1),
});
