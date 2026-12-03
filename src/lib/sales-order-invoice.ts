/**
 * Turning a sales order into the input createInvoice expects.
 *
 * The order is converted by building exactly what the invoice form would
 * have submitted for the same lines and handing it to createInvoice — the one
 * place that knows the rules for price floors, tax, stock and posting. There
 * is no second way to write an invoice here.
 *
 * The one thing the invoice form adds by itself is the core deposit line
 * under a rebuildable part. This reproduces that, from the part's CURRENT
 * core charge, because a conversion that dropped the core would have the
 * shop paying for every unit it forgot to charge a deposit on.
 */

import type { InvoiceFormValues, InvoiceLineValues } from "./validation/invoice";

export interface OrderForInvoice {
  orderNo: string;
  customerId: string;
  poNumber: string | null;
  memo: string | null;
  lines: {
    productId: string;
    sku: string;
    description: string;
    itemType: "INVENTORY" | "NON_INVENTORY" | "SERVICE" | "OTHER_CHARGE";
    quantity: number;
    unitOfMeasure: string;
    rate: number;
    isTaxable: boolean;
  }[];
}

export function isoDay(d: Date): string {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function invoiceInputFromOrder(
  order: OrderForInvoice,
  opts: {
    today: Date;
    termsId: string | null;
    taxCodeId: string | null;
    repId: string | null;
    /** Current core charge per product id; absent or 0 means no core. */
    coreCharges: Map<string, number>;
  },
): InvoiceFormValues {
  const lines: InvoiceLineValues[] = [];
  let lineNo = 0;
  const push = (l: Omit<InvoiceLineValues, "key" | "lineNo" | "override">) => {
    lineNo += 1;
    lines.push({ ...l, key: "so-" + lineNo, lineNo, override: null });
  };

  for (const l of order.lines) {
    push({
      productId: l.productId,
      isManual: false,
      itemType: l.itemType,
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitOfMeasure: l.unitOfMeasure,
      rate: l.rate,
      isTaxable: l.isTaxable,
      isCoreCharge: false,
      coreForProductId: null,
    });
    const core = opts.coreCharges.get(l.productId) ?? 0;
    if (core > 0) {
      push({
        productId: null,
        isManual: true,
        itemType: "OTHER_CHARGE",
        sku: null,
        description: "Core deposit — " + l.sku,
        quantity: l.quantity,
        unitOfMeasure: "EA",
        rate: core,
        isTaxable: false,
        isCoreCharge: true,
        coreForProductId: l.productId,
      });
    }
  }

  const memo = ["From sales order " + order.orderNo, order.memo].filter(Boolean).join(" — ").slice(0, 500);

  return {
    id: null,
    customerId: order.customerId,
    vehicleId: null,
    licensePlate: null,
    invoiceDate: isoDay(opts.today),
    serviceDate: "",
    dueDate: "",
    termsId: opts.termsId,
    repId: opts.repId,
    taxCodeId: opts.taxCodeId,
    poNumber: order.poNumber,
    memo,
    customerMessage: null,
    lines,
    postToLedger: true,
  };
}
