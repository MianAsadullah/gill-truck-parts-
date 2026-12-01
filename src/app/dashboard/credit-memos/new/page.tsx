import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { coreUnitsOutstanding } from "@/lib/credit-math";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconReceive } from "@/components/qb/icons";
import { CreditMemoForm } from "@/components/returns/CreditMemoForm";

export const metadata = { title: "Credit Memo" };

/**
 * The return screen.
 *
 * Can be reached three ways, and each pre-fills differently:
 *   ?invoice=<id>  — credit a specific sale; lines are pulled from it
 *   ?core=<id>     — a core came back; the deposit line is pre-filled
 *   bare           — a goodwill or price-adjustment credit, typed by hand
 *
 * Pre-filling from the original invoice is the part that earns its keep:
 * typed-from-scratch returns are how a part gets credited at a price it was
 * never sold for.
 */
export default async function NewCreditMemoPage({
  searchParams,
}: {
  searchParams: Promise<{ invoice?: string; core?: string; customer?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.SALES_CREATE_CREDIT)) {
    return (
      <QbWindow icon={<IconReceive />} title="Credit Memo">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot raise credit memos.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;

  const [customers, taxCodes, sourceInvoice, sourceCore] = await Promise.all([
    prisma.customer.findMany({
      where: { isActive: true },
      orderBy: { companyName: "asc" },
      select: { id: true, customerNo: true, companyName: true },
    }),
    prisma.taxCode.findMany({
      where: { isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, rate: true },
    }),
    params.invoice
      ? prisma.invoice.findUnique({
          where: { id: params.invoice },
          include: {
            customer: { select: { id: true, companyName: true } },
            taxCode: { select: { id: true, rate: true } },
            lines: { orderBy: { lineNo: "asc" } },
          },
        })
      : null,
    params.core
      ? prisma.coreDeposit.findUnique({
          where: { id: params.core },
          include: {
            product: { select: { id: true, sku: true, description: true } },
            customer: { select: { id: true, companyName: true } },
            invoice: { select: { id: true, invoiceNo: true } },
          },
        })
      : null,
  ]);

  // Cores still outstanding for whichever customer is in play, so a return
  // can pick them up without leaving the screen.
  const customerId =
    sourceCore?.customerId ?? sourceInvoice?.customerId ?? params.customer ?? null;

  const openCores = customerId
    ? await prisma.coreDeposit.findMany({
        where: { customerId, status: "OUTSTANDING" },
        orderBy: { chargedAt: "asc" },
        include: {
          product: { select: { id: true, sku: true, description: true } },
          invoice: { select: { invoiceNo: true } },
        },
      })
    : [];

  // Invoices this customer has, for the "credit against a sale" picker.
  const recentInvoices = customerId
    ? await prisma.invoice.findMany({
        where: { customerId, status: { not: "VOID" } },
        orderBy: { invoiceDate: "desc" },
        take: 50,
        select: {
          id: true,
          invoiceNo: true,
          invoiceDate: true,
          total: true,
          balanceDue: true,
        },
      })
    : [];

  const canSeeCost = user.permissions.includes(PERM.INVENTORY_VIEW_COST);

  return (
    <CreditMemoForm
      canPost={user.permissions.includes(PERM.SALES_APPROVE_CREDIT)}
      canSeeCost={canSeeCost}
      customers={customers}
      taxCodes={taxCodes.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        rate: num(t.rate),
      }))}
      presetCustomerId={customerId}
      recentInvoices={recentInvoices.map((i) => ({
        id: i.id,
        invoiceNo: i.invoiceNo,
        invoiceDate: i.invoiceDate.toISOString(),
        total: num(i.total),
        balanceDue: num(i.balanceDue),
      }))}
      sourceInvoice={
        sourceInvoice
          ? {
              id: sourceInvoice.id,
              invoiceNo: sourceInvoice.invoiceNo,
              customerId: sourceInvoice.customerId,
              customerName: sourceInvoice.customer.companyName,
              taxCodeId: sourceInvoice.taxCodeId,
              taxRate: num(sourceInvoice.taxRate),
              lines: sourceInvoice.lines.map((l) => ({
                id: l.id,
                lineNo: l.lineNo,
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
                // Cost is the firewalled column: a counter raising a return
                // must not learn margin from this screen either.
                unitCost: canSeeCost ? num(l.unitCost) : 0,
              })),
            }
          : null
      }
      openCores={openCores.map((c) => ({
        id: c.id,
        productId: c.productId,
        sku: c.product.sku,
        description: c.product.description,
        invoiceNo: c.invoice.invoiceNo,
        unitCharge: num(c.unitCharge),
        unitsOutstanding: coreUnitsOutstanding(c),
      }))}
      presetCoreId={sourceCore?.id ?? null}
    />
  );
}
