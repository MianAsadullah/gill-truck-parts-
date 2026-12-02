import { z } from "zod";

/**
 * Purchasing validation (PUR).
 *
 * Same discipline as validation/invoice.ts: no `z.coerce` and no `.default()`,
 * so `z.input` and `z.output` are identical and React Hook Form needs no
 * casts. Dates are "YYYY-MM-DD" strings; the server action converts them.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date (YYYY-MM-DD)");

const isoDateOrEmpty = z.union([isoDate, z.literal(""), z.null()]);

export function parseFormDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ──────────────────────────────────────────────────── purchase order ───── */

export const purchaseOrderLineSchema = z
  .object({
    key: z.string(),
    lineNo: z.number().int().positive(),

    /** Null for a non-stock / expense line typed free-form. */
    productId: z.string().nullable(),
    sku: z.string().max(40).nullable(),
    description: z
      .string()
      .trim()
      .min(1, "Description is required")
      .max(300, "Description is too long"),
    /** The vendor's own part number, printed on the PO they receive. */
    vendorPartNo: z.string().trim().max(60).nullable(),

    quantityOrdered: z
      .number({ invalid_type_error: "Qty must be a number" })
      .finite("Qty must be a number")
      .positive("Qty must be greater than zero")
      .max(1_000_000, "Qty is unreasonably large"),

    unitCost: z
      .number({ invalid_type_error: "Cost must be a number" })
      .finite("Cost must be a number")
      .min(0, "Cost cannot be negative")
      .max(1_000_000, "Cost is unreasonably large"),
  })
  .superRefine((line, ctx) => {
    if (!line.productId && !line.description.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["description"],
        message: "Select an item or type a description.",
      });
    }
  });

export type PurchaseOrderLineValues = z.infer<typeof purchaseOrderLineSchema>;

export const purchaseOrderFormSchema = z.object({
  id: z.string().nullable(),
  vendorId: z.string().min(1, "Select a vendor"),
  orderDate: isoDate,
  expectedDate: isoDateOrEmpty,
  shipVia: z.string().trim().max(60).nullable(),
  memo: z.string().trim().max(500).nullable(),
  freight: z
    .number({ invalid_type_error: "Freight must be a number" })
    .finite()
    .min(0, "Freight cannot be negative"),
  lines: z.array(purchaseOrderLineSchema).min(1, "Add at least one line"),
  /** false saves a draft that cannot yet be received against. */
  submit: z.boolean(),
});

export type PurchaseOrderFormValues = z.infer<typeof purchaseOrderFormSchema>;

/* ────────────────────────────────────────────────────────── receiving ───── */

export const receiptLineSchema = z.object({
  poLineId: z.string().min(1),
  /** How many are being received on this trip. Zero means "not this time". */
  quantity: z
    .number({ invalid_type_error: "Qty must be a number" })
    .finite("Qty must be a number")
    .min(0, "Qty cannot be negative")
    .max(1_000_000, "Qty is unreasonably large"),
  /**
   * Actual landed unit cost, which routinely differs from the PO cost —
   * price increases, substitutions, a surcharge. This is the number that
   * feeds weighted-average cost, so it is captured per receipt rather than
   * assumed from the order.
   */
  unitCost: z
    .number({ invalid_type_error: "Cost must be a number" })
    .finite("Cost must be a number")
    .min(0, "Cost cannot be negative"),
});

export type ReceiptLineValues = z.infer<typeof receiptLineSchema>;

export const receiveFormSchema = z
  .object({
    poId: z.string().min(1),
    receivedDate: isoDate,
    vendorPackingSlip: z.string().trim().max(60).nullable(),
    memo: z.string().trim().max(500).nullable(),
    lines: z.array(receiptLineSchema).min(1),
    /** Close the PO even if some quantity is still outstanding. */
    closeShort: z.boolean(),
  })
  .superRefine((form, ctx) => {
    if (!form.lines.some((l) => l.quantity > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lines"],
        message: "Enter a quantity on at least one line.",
      });
    }
  });

export type ReceiveFormValues = z.infer<typeof receiveFormSchema>;

/* ──────────────────────────────────────────────────────────── bills ───── */

export const billLineKinds = ["RECEIPT", "ITEM", "EXPENSE"] as const;

export const billLineSchema = z.object({
  key: z.string().optional(),
  /**
   * RECEIPT lines are copied from the chosen item receipt (only their tax
   * code is taken from the form; quantities and costs come from the
   * receipt). ITEM lines bring stock in on the bill itself. EXPENSE lines
   * are coded to an account.
   */
  kind: z.enum(billLineKinds),
  receiptLineId: z.string().nullable().default(null),
  productId: z.string().nullable().default(null),
  accountId: z.string().nullable().default(null),
  description: z.string().trim().max(300),
  quantity: z.number().finite("Enter a valid quantity."),
  unitCost: z.number().finite("Enter a valid cost."),
  taxCodeId: z.string().nullable().default(null),
});

export type BillLineValues = z.infer<typeof billLineSchema>;

export const billFormSchema = z
  .object({
    /** Set when re-saving or posting an existing draft. */
    id: z.string().nullable().default(null),
    /** "draft" saves without posting anything; "post" books it. */
    mode: z.enum(["draft", "post"]).default("post"),
    vendorId: z.string().min(1, "Select a vendor"),
    billNo: z.string().trim().min(1, "Enter the vendor's invoice number").max(60),
    billDate: isoDate,
    dueDate: isoDateOrEmpty,
    termsId: z.string().nullable(),
    memo: z.string().trim().max(500).nullable(),
    notes: z.string().trim().max(2000).nullable().default(null),
    /**
     * When set, this bill settles an existing item receipt. The receipt
     * already posted its value to Inventory and A/P, so only what the bill
     * adds on top (expense lines, stock lines, tax) is posted.
     */
    receiptId: z.string().nullable(),
    lines: z.array(billLineSchema).max(300, "A bill can have at most 300 lines."),
  })
  .superRefine((form, ctx) => {
    const ownLines = form.lines.filter((l) => l.kind !== "RECEIPT");
    if (!form.receiptId && ownLines.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lines"],
        message: "Add at least one line, or select an item receipt.",
      });
    }
    for (const [i, line] of form.lines.entries()) {
      if (line.kind === "EXPENSE" && !line.accountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "accountId"],
          message: "Choose an expense account.",
        });
      }
      if (line.kind === "ITEM" && !line.productId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "productId"],
          message: "Choose the item being received.",
        });
      }
      if (line.kind === "ITEM" && line.quantity <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["lines", i, "quantity"],
          message: "Stock received on a bill needs a quantity above zero.",
        });
      }
    }
  });

export type BillFormValues = z.infer<typeof billFormSchema>;

export const payBillsSchema = z
  .object({
    paymentDate: isoDate,
    bankAccountId: z.string().min(1, "Choose the account to pay from"),
    method: z.enum(["CHECK", "ACH", "CREDIT_CARD", "CASH", "OTHER"]),
    /**
     * The chequebook a CHECK payment is written from. When the reference is
     * that chequebook's next number, the number is used up so a printed
     * cheque can never be issued with it again.
     */
    chequeBookId: z.string().nullable().default(null),
    /**
     * Supplier credits to set against the selected bills before any money
     * moves, oldest first, up to this amount. Zero applies none.
     */
    creditCap: z.number().finite().min(0).default(0),
    /** True when only credits settle the bills and no payment is made. */
    creditsOnly: z.boolean().default(false),
    referenceNo: z.string().trim().max(40).nullable(),
    memo: z.string().trim().max(500).nullable(),
    payments: z
      .array(
        z.object({
          billId: z.string().min(1),
          amount: z.number().finite().min(0),
        }),
      )
      .min(1),
  })
  .superRefine((form, ctx) => {
    if (!form.payments.some((p) => p.amount > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payments"],
        message: "Enter an amount to pay on at least one bill.",
      });
    }
  });

export type PayBillsValues = z.infer<typeof payBillsSchema>;
