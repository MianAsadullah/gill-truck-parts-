import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconVendors } from "@/components/qb/icons";
import { VendorCreditForm } from "@/components/purchasing/VendorCreditForm";

export const metadata = { title: "Supplier Credit" };

export default async function NewVendorCreditPage({
  searchParams,
}: {
  searchParams: Promise<{ vendor?: string; claim?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.PURCHASING_VENDOR_CREDIT)) {
    return (
      <QbWindow icon={<IconVendors />} title="Supplier Credit">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot raise supplier credits.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;

  const claim = params.claim
    ? await prisma.warrantyClaim.findUnique({
        where: { id: params.claim },
        include: {
          product: { select: { id: true, sku: true, description: true } },
          vendor: { select: { id: true, companyName: true } },
        },
      })
    : null;

  const vendorId = claim?.vendorId ?? params.vendor ?? null;

  const [vendors, accounts, openBills, products] = await Promise.all([
    prisma.vendor.findMany({
      where: { isActive: true },
      orderBy: { companyName: "asc" },
      select: { id: true, companyName: true },
    }),
    // Same exclusions as the cheque writer: a credit may not hit an
    // account a subledger controls.
    prisma.account.findMany({
      where: {
        isActive: true,
        type: { in: ["EXPENSE", "OTHER_EXPENSE", "COST_OF_GOODS_SOLD", "ASSET", "LIABILITY"] },
        subType: { notIn: ["BANK", "ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "INVENTORY"] },
        number: { notIn: [SYSTEM_ACCOUNTS.ACCRUED_PAYROLL, SYSTEM_ACCOUNTS.UNDEPOSITED_FUNDS] },
      },
      orderBy: { number: "asc" },
      select: { id: true, number: true, name: true },
    }),
    vendorId
      ? prisma.bill.findMany({
          where: { vendorId, status: { in: ["OPEN", "PARTIALLY_PAID"] }, balanceDue: { gt: 0 } },
          orderBy: { billDate: "asc" },
          select: { id: true, billNo: true, billDate: true, balanceDue: true },
        })
      : [],
    prisma.product.findMany({
      where: { isActive: true, type: "INVENTORY" },
      orderBy: { sku: "asc" },
      take: 500,
      select: { id: true, sku: true, description: true, averageCost: true },
    }),
  ]);

  return (
    <VendorCreditForm
      vendors={vendors}
      accounts={accounts}
      products={products.map((p) => ({
        id: p.id,
        sku: p.sku,
        description: p.description,
        averageCost: num(p.averageCost),
      }))}
      openBills={openBills.map((b) => ({
        id: b.id,
        billNo: b.billNo,
        billDate: b.billDate.toISOString(),
        balanceDue: num(b.balanceDue),
      }))}
      presetVendorId={vendorId}
      warrantyClaim={
        claim
          ? {
              id: claim.id,
              claimNo: claim.claimNo,
              sku: claim.product.sku,
              description: claim.product.description,
              productId: claim.product.id,
              expected: num(claim.vendorCreditExpected),
              vendorName: claim.vendor?.companyName ?? null,
            }
          : null
      }
    />
  );
}
