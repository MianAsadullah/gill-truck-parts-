import { z } from "zod";
import { cardDetailErrors, containsCardNumber, CARD_NUMBER_REFUSAL } from "../card-payment";

/**
 * Customer payment validation (SAL).
 *
 * Separate from the server action because a `"use server"` module may only
 * export async functions.
 */

export const receivePaymentSchema = z
  .object({
    customerId: z.string().min(1, "Select a customer"),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date"),
    method: z.enum(["CASH", "CHECK", "CREDIT_CARD", "ACH", "STORE_CREDIT", "OTHER"]),
    referenceNo: z.string().trim().max(40).nullable(),
    depositAccountId: z.string().min(1, "Choose the account to deposit into"),
    memo: z.string().trim().max(500).nullable(),
    /**
     * What is printed on the terminal's approval slip. Required for a
     * CREDIT_CARD payment and must be null for every other method.
     */
    card: z
      .object({
        brand: z.string().trim().max(20),
        last4: z.string().trim().max(19),
        authCode: z.string().trim().max(19),
        terminalRef: z.string().trim().max(60).nullable(),
      })
      .nullable(),
    amount: z
      .number({ invalid_type_error: "Amount must be a number" })
      .finite()
      .positive("Enter the amount received"),
    applications: z.array(
      z.object({
        invoiceId: z.string().min(1),
        amount: z.number().finite().min(0),
      }),
    ),
  })
  .superRefine((form, ctx) => {
    // A full card number must not be stored anywhere on a payment.
    for (const field of ["referenceNo", "memo"] as const) {
      if (containsCardNumber(form[field])) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: CARD_NUMBER_REFUSAL });
      }
    }
    if (form.method === "CREDIT_CARD") {
      if (!form.card) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["card"],
          message: "Enter the card type, last 4 digits and approval code from the terminal slip.",
        });
      } else {
        for (const [field, message] of Object.entries(cardDetailErrors(form.card))) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["card", field], message });
        }
      }
    } else if (form.card) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["card"], message: "Card details belong only on a card payment." });
    }

    const applied = form.applications.reduce((s, a) => s + a.amount, 0);
    if (applied > form.amount + 0.005) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["applications"],
        message:
          "You have applied " +
          applied.toFixed(2) +
          " but only received " +
          form.amount.toFixed(2) +
          ".",
      });
    }
  });

export type ReceivePaymentValues = z.infer<typeof receivePaymentSchema>;
