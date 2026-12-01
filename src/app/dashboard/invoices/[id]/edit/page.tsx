import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { peekDocumentNumber } from "@/lib/sequence";
import { num } from "@/lib/money";
import { InvoiceForm } from "@/components/invoices/InvoiceForm";
import { canEditInvoice } from "@/server/actions/invoice-edit";
import { QbWindow, QbBanner, QbButton } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";

export const metadata = { title: "Edit Invoice" };

/**
 * /dashboard/invoices/[id]/edit
 *
 * Editing reverses the original and raises a replacement — see
 * `editInvoice`. The reasons an invoice cannot be edited are checked
 * HERE, before the form opens, rather than after someone has retyped a
 * twelve-line ticket only to be told it was never possible.
 */
export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.SALES_EDIT_INVOICE)) {
    return (
      <QbWindow icon={<IconDoc />} title="Edit Invoice">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot edit a posted invoice. Voiding
            one and writing it again is a separate permission.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;

  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: {
      customer: true,
      lines: { orderBy: { lineNo: "asc" } },
    },
  });
  if (!invoice) notFound();

  const allowed = await canEditInvoice(id);
  if (!allowed.ok) {
    return (
      <QbWindow icon={<IconDoc />} title={"Edit " + invoice.invoiceNo}>
        <div className="p-3 space-y-3">
          <QbBanner variant="err" title="This invoice cannot be edited">
            {allowed.reason}
          </QbBanner>
          <div className="flex gap-2">
            <Link href={"/dashboard/invoices/" + invoice.id}>
              <QbButton variant="primary">Back to the invoice</QbButton>
            </Link>
            <Link href="/dashboard/invoices">
              <QbButton>Invoice list</QbButton>
            </Link>
          </div>
        </div>
      </QbWindow>
    );
  }

  const [terms, taxCodes, reps, settings, nextInvoiceNo] = await Promise.all([
    prisma.terms.findMany({
      select: { id: true, name: true, netDays: true },
      orderBy: { netDays: "asc" },
    }),
    prisma.taxCode.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, rate: true },
      orderBy: { code: "asc" },
    }),
    prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, employeeCode: true, fullName: true },
      orderBy: { employeeCode: "asc" },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
    peekDocumentNumber(prisma, "INVOICE"),
  ]);

  const canViewCost = user.permissions.includes(PERM.INVENTORY_VIEW_COST);

  // The lookup DTO carries the customer's own terms and tax code so the
  // form can default them the way it does for a fresh invoice.
  const customerTerms = invoice.customer.termsId
    ? (terms.find((t) => t.id === invoice.customer.termsId) ?? null)
    : null;
  const customerTaxCode = invoice.customer.taxCodeId
    ? (taxCodes
        .map((t) => ({ ...t, rate: num(t.rate) }))
        .find((t) => t.id === invoice.customer.taxCodeId) ?? null)
    : null;
  const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

  return (
    <InvoiceForm
      editing={{
        id: invoice.id,
        invoiceNo: invoice.invoiceNo,
        customer: {
          id: invoice.customer.id,
          customerNo: invoice.customer.customerNo,
          companyName: invoice.customer.companyName,
          contactName: invoice.customer.contactName,
          phone: invoice.customer.phone,
          billingAddress1: invoice.customer.billingAddress1,
          city: invoice.customer.city,
          state: invoice.customer.state,
          postalCode: invoice.customer.postalCode,
          priceLevel: invoice.customer.priceLevel,
          discountPct: num(invoice.customer.discountPct),
          creditLimit: num(invoice.customer.creditLimit),
          balance: num(invoice.customer.balance),
          taxExempt: invoice.customer.taxExempt,
          terms: customerTerms,
          taxCode: customerTaxCode,
          vehicles: [],
        },
        values: {
          id: invoice.id,
          customerId: invoice.customerId,
          vehicleId: invoice.vehicleId,
          licensePlate: invoice.licensePlate ?? "",
          invoiceDate: iso(invoice.invoiceDate) ?? "",
          serviceDate: iso(invoice.serviceDate),
          dueDate: iso(invoice.dueDate),
          termsId: invoice.termsId,
          repId: invoice.repId,
          taxCodeId: invoice.taxCodeId,
          poNumber: invoice.poNumber ?? "",
          memo: invoice.memo ?? "",
          customerMessage: invoice.customerMessage ?? "",
          postToLedger: true,
          lines: invoice.lines.map((l, i) => ({
            key: l.id,
            lineNo: i + 1,
            productId: l.productId,
            isManual: l.isManual,
            itemType: l.itemType,
            sku: l.sku,
            description: l.description,
            quantity: num(l.quantity),
            unitOfMeasure: l.unitOfMeasure,
            rate: num(l.rate),
            isTaxable: l.isTaxable,
            isCoreCharge: l.isCoreCharge,
            coreForProductId: l.coreForProductId,
            // Any override on the original has to be re-approved: the
            // replacement is a new document, and carrying an approval
            // across would let one signature authorise two prices.
            override: null,
          })),
        },
      }}
      nextInvoiceNo={nextInvoiceNo}
      terms={terms}
      taxCodes={taxCodes.map((t) => ({ ...t, rate: num(t.rate) }))}
      reps={reps}
      defaultTaxCodeId={settings?.defaultTaxCodeId ?? taxCodes[0]?.id ?? null}
      currentUser={{
        id: user.id,
        employeeCode: user.employeeCode,
        fullName: user.fullName,
        roleName: user.roleName,
      }}
      canViewCost={canViewCost}
      canSellBelowMin={user.permissions.includes(PERM.PRICING_SELL_BELOW_MIN)}
      canApproveOverride={user.permissions.includes(PERM.PRICING_APPROVE_OVERRIDE)}
      overridesEnabled={settings?.allowPriceOverride ?? true}
    />
  );
}
