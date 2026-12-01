import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, sumMoney } from "@/lib/money";
import { BillForm, type UnbilledReceipt } from "@/components/purchasing/BillForm";
import { BillsHeader } from "@/components/purchasing/BillsHeader";
import { QbWindow, QbBanner } from "@/components/qb/Ui";

import { IconBill } from "@/components/qb/icons";
export const metadata = { title: "Enter Bill" };

export default async function NewBillPage({
  searchParams,
}: {
  searchParams: Promise<{ receiptId?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.PURCHASING_ENTER_BILL)) {
    return (
      <QbWindow icon={<IconBill />} title="Enter Bills">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot enter bills.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;

  const [vendors, expenseAccounts, terms, receipts] = await Promise.all([
    prisma.vendor.findMany({
      where: { isActive: true },
      select: {
        id: true,
        vendorNo: true,
        companyName: true,
        termsId: true,
        address1: true,
        city: true,
        state: true,
        postalCode: true,
        phone: true,
        email: true,
      },
      orderBy: { companyName: "asc" },
    }),
    prisma.account.findMany({
      where: {
        isActive: true,
        type: { in: ["EXPENSE", "OTHER_EXPENSE", "COST_OF_GOODS_SOLD", "ASSET"] },
      },
      select: { id: true, number: true, name: true },
      orderBy: { number: "asc" },
    }),
    prisma.terms.findMany({
      where: { isActive: true },
      select: { id: true, name: true, netDays: true },
      orderBy: { netDays: "asc" },
    }),
    prisma.receipt.findMany({
      where: { isBilled: false },
      orderBy: { receivedDate: "desc" },
      include: {
        po: {
          select: {
            poNumber: true,
            vendorId: true,
            vendor: { select: { companyName: true } },
          },
        },
        lines: {
          include: { poLine: { select: { sku: true, description: true } } },
        },
      },
    }),
  ]);

  const unbilled: UnbilledReceipt[] = receipts.map((r) => ({
    id: r.id,
    receiptNo: r.receiptNo,
    receivedDate: r.receivedDate.toLocaleDateString("en-US"),
    poNumber: r.po.poNumber,
    vendorId: r.po.vendorId,
    vendorName: r.po.vendor.companyName,
    total: sumMoney(r.lines.map((l) => l.amount)),
    lines: r.lines.map((l) => ({
      sku: l.poLine.sku,
      description: l.poLine.description,
      quantity: num(l.quantity),
      unitCost: num(l.unitCost),
      amount: num(l.amount),
    })),
  }));

  return (
    <div className="space-y-4">
      <BillsHeader
        active="enter"
        canEnter
        canPay={user.permissions.includes(PERM.PURCHASING_PAY_BILL)}
      />
      <BillForm
        vendors={vendors.map((v) => ({
          id: v.id,
          vendorNo: v.vendorNo,
          companyName: v.companyName,
          termsId: v.termsId,
          address:
            [v.address1, [v.city, v.state].filter(Boolean).join(", "), v.postalCode]
              .filter(Boolean)
              .join("  ") || null,
          phone: v.phone,
          email: v.email,
        }))}
        expenseAccounts={expenseAccounts}
        terms={terms}
        unbilledReceipts={unbilled}
        preselectedReceiptId={params.receiptId ?? null}
        canPay={user.permissions.includes(PERM.PURCHASING_PAY_BILL)}
        canCheque={user.permissions.includes(PERM.BANKING_WRITE_CHEQUE)}
        canCredit={user.permissions.includes(PERM.PURCHASING_VENDOR_CREDIT)}
      />
    </div>
  );
}
