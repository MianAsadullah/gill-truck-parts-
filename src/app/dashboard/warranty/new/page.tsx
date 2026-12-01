import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconSettings } from "@/components/qb/icons";
import { WarrantyClaimForm } from "@/components/returns/WarrantyClaimForm";

export const metadata = { title: "Raise a Warranty Claim" };

/**
 * A claim is raised against the invoice line that sold the part — never
 * against a bare SKU. That link is what proves the shop sold it, dates the
 * warranty period, and gives the supplier the paperwork they will ask for.
 */
export default async function NewWarrantyClaimPage({
  searchParams,
}: {
  searchParams: Promise<{ invoice?: string; line?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.WARRANTY_CREATE)) {
    return (
      <QbWindow icon={<IconSettings />} title="Warranty Claim">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot raise warranty claims.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;

  const [vendors, invoice] = await Promise.all([
    prisma.vendor.findMany({
      where: { isActive: true },
      orderBy: { companyName: "asc" },
      select: { id: true, companyName: true },
    }),
    params.invoice
      ? prisma.invoice.findUnique({
          where: { id: params.invoice },
          include: {
            customer: { select: { companyName: true } },
            lines: {
              where: { productId: { not: null }, isCoreCharge: false },
              orderBy: { lineNo: "asc" },
              include: {
                product: { select: { sku: true, description: true, preferredVendorId: true } },
                // A line already claimed must not be claimable twice.
              },
            },
          },
        })
      : null,
  ]);

  // Recent invoices to pick from when none was supplied.
  const recent = invoice
    ? []
    : await prisma.invoice.findMany({
        where: { status: { not: "VOID" } },
        orderBy: { invoiceDate: "desc" },
        take: 40,
        select: {
          id: true,
          invoiceNo: true,
          invoiceDate: true,
          total: true,
          customer: { select: { companyName: true } },
        },
      });

  const claimedLineIds = invoice
    ? (
        await prisma.warrantyClaim.findMany({
          where: {
            invoiceLineId: { in: invoice.lines.map((l) => l.id) },
            status: { not: "DENIED" },
          },
          select: { invoiceLineId: true, claimNo: true },
        })
      ).reduce<Record<string, string>>((acc, c) => {
        acc[c.invoiceLineId] = c.claimNo;
        return acc;
      }, {})
    : {};

  return (
    <WarrantyClaimForm
      vendors={vendors}
      presetLineId={params.line ?? null}
      invoice={
        invoice
          ? {
              id: invoice.id,
              invoiceNo: invoice.invoiceNo,
              invoiceDate: invoice.invoiceDate.toISOString(),
              customerName: invoice.customer.companyName,
              lines: invoice.lines.map((l) => ({
                id: l.id,
                lineNo: l.lineNo,
                sku: l.sku ?? l.product?.sku ?? "",
                description: l.description,
                quantity: num(l.quantity),
                rate: num(l.rate),
                preferredVendorId: l.product?.preferredVendorId ?? null,
                alreadyClaimed: claimedLineIds[l.id] ?? null,
              })),
            }
          : null
      }
      recentInvoices={recent.map((i) => ({
        id: i.id,
        invoiceNo: i.invoiceNo,
        invoiceDate: i.invoiceDate.toISOString(),
        customerName: i.customer.companyName,
        total: num(i.total),
      }))}
    />
  );
}
