/**
 * Zod schemas for the cheque writer.
 *
 * Lives outside the `"use server"` file because a server-action module may
 * only export async functions — exporting a schema from one is a build error.
 * The same schemas run in the browser through the resolver and again on the
 * server before anything posts.
 */

import { z } from "zod";

export const chequePayeeTypes = ["VENDOR", "EMPLOYEE", "OTHER"] as const;
export const chequeLineSources = ["BILL", "PAYROLL", "EXPENSE", "MANUAL"] as const;

export const chequeLineSchema = z.object({
  source: z.enum(chequeLineSources),
  lineDate: z.string().min(1, "Each stub line needs a date."),
  description: z
    .string()
    .trim()
    .min(1, "Describe what this line pays for.")
    .max(200, "Keep a stub line under 200 characters."),
  amount: z.number().finite("Enter a valid amount."),
  tax: z.number().finite("Enter a valid tax amount.").default(0),
  billId: z.string().nullable().default(null),
  payrollId: z.string().nullable().default(null),
  /** GL account id for EXPENSE/MANUAL lines. */
  accountId: z.string().nullable().default(null),
});

export type ChequeLineValues = z.infer<typeof chequeLineSchema>;

export const chequeFormSchema = z
  .object({
    bankAccountId: z.string().min(1, "Choose the bank account to draw on."),
    /**
     * Blank means "use the chequebook's next number", which is allocated
     * under a row lock at post time. A typed number is honoured but must not
     * collide — the database has a unique index behind this.
     */
    chequeNumber: z
      .number()
      .int("A cheque number is a whole number.")
      .positive("A cheque number is positive.")
      .nullable()
      .default(null),

    payeeType: z.enum(chequePayeeTypes),
    vendorId: z.string().nullable().default(null),
    employeeId: z.string().nullable().default(null),
    otherPayeeName: z.string().trim().max(120).nullable().default(null),

    paymentDate: z.string().min(1, "Enter the payment date."),
    memo: z.string().trim().max(200).nullable().default(null),

    amountInWords: z.string().trim().max(300).nullable().default(null),
    amountInWordsManual: z.boolean().default(false),

    templateId: z.string().nullable().default(null),

    lines: z.array(chequeLineSchema).min(1, "Add at least one payment detail line."),

    /** Set once the user has seen and dismissed a duplicate warning. */
    duplicateAcknowledged: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    // The payee must actually be identified, in the way its type implies.
    if (v.payeeType === "VENDOR" && !v.vendorId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["vendorId"],
        message: "Choose the vendor this cheque pays.",
      });
    }
    if (v.payeeType === "EMPLOYEE" && !v.employeeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["employeeId"],
        message: "Choose the employee this cheque pays.",
      });
    }
    if (v.payeeType === "OTHER" && !v.otherPayeeName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["otherPayeeName"],
        message: "Enter who the cheque is payable to.",
      });
    }

    // Manual override of the words line must not be left empty, or the
    // cheque prints with a blank PAY line.
    if (v.amountInWordsManual && !v.amountInWords?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amountInWords"],
        message: "Enter the amount in words, or untick Edit manually.",
      });
    }

    let runningTotal = 0;

    v.lines.forEach((line, i) => {
      runningTotal += line.amount + line.tax;

      if (line.amount < 0 || line.tax < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "amount"],
          message: "A stub line cannot be negative. Use a vendor credit instead.",
        });
      }

      // Each source must carry the reference its posting needs.
      if (line.source === "BILL" && !line.billId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "billId"],
          message: "This line lost its link to a bill. Remove and re-add it.",
        });
      }
      if (line.source === "PAYROLL" && !line.payrollId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "payrollId"],
          message: "This line lost its link to a payroll entry. Remove and re-add it.",
        });
      }
      if ((line.source === "EXPENSE" || line.source === "MANUAL") && !line.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "accountId"],
          message: "Choose the account this line is charged to.",
        });
      }
    });

    if (Math.round(runningTotal * 100) <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lines"],
        message: "A cheque must be for more than zero.",
      });
    }

    // Paying a vendor's bills from a cheque made out to someone else would
    // settle the wrong account; the mismatch is caught again server-side
    // against the bills themselves, but catching it here explains it better.
    if (v.payeeType !== "VENDOR" && v.lines.some((l) => l.source === "BILL")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payeeType"],
        message: "Vendor bills can only be paid by a Vendor Payment cheque.",
      });
    }
    if (v.payeeType !== "EMPLOYEE" && v.lines.some((l) => l.source === "PAYROLL")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payeeType"],
        message: "Payroll can only be paid by an Employee Payment cheque.",
      });
    }
  });

export type ChequeFormValues = z.infer<typeof chequeFormSchema>;

export const voidChequeSchema = z.object({
  chequeId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(4, "Give a reason for voiding this cheque.")
    .max(200),
});

export type VoidChequeValues = z.infer<typeof voidChequeSchema>;

/* ═══════════════════════════════════════════ cheque stock & alignment ═══ */

export const chequeLayouts = ["CHEQUE_STUB", "CHEQUE_ONLY"] as const;
export const chequePositions = ["TOP", "MIDDLE", "BOTTOM"] as const;

/**
 * How far the printed block may be nudged, in millimetres.
 *
 * Bounded deliberately. Alignment is a correction for a printer's feed, not
 * a layout tool: a few millimetres either way covers every real misfeed,
 * while an unbounded value silently pushes the cheque off the sheet and
 * wastes a run of numbered stock — and a cheque number, once printed, is
 * spent whether or not anything legible came out.
 */
export const OFFSET_LIMIT_MM = 25;

const offsetMm = z
  .number()
  .finite("Enter a number of millimetres.")
  .min(-OFFSET_LIMIT_MM, "Offsets are limited to ±" + OFFSET_LIMIT_MM + "mm.")
  .max(OFFSET_LIMIT_MM, "Offsets are limited to ±" + OFFSET_LIMIT_MM + "mm.")
  // Printer feed is not meaningfully adjustable below a tenth of a
  // millimetre, and storing more decimals invites false precision.
  .refine(
    (v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9,
    "Use at most one decimal place (0.1mm steps).",
  );

export const chequeTemplateSchema = z.object({
  id: z.string().min(1),
  name: z
    .string()
    .trim()
    .min(2, "Give the stock a name.")
    .max(80, "Keep the name under 80 characters."),
  layout: z.enum(chequeLayouts),
  position: z.enum(chequePositions),
  offsetXmm: offsetMm,
  offsetYmm: offsetMm,
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export type ChequeTemplateValues = z.infer<typeof chequeTemplateSchema>;
