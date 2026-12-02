import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, sumMoney } from "@/lib/money";
import { companyCurrency, iso } from "@/lib/vendor-bills";
import { SYSTEM_ACCOUNTS } from "@/lib/ledger-accounts";
import {
  BillForm,
  type DraftBill,
  type UnbilledReceipt,
} from "@/components/purchasing/BillForm";
import { PayablesTiles, billsCompanyName } from "@/components/purchasing/BillsHeader";
import { BillsTabs, BillsTitle, btnPlain } from "@/components/purchasing/bills-kit";
import { MoreMenu, NewBillSplit } from "@/components/purchasing/bills-ui";
import { BillIcon } from "@/components/purchasing/bill-icons";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconBill } from "@/components/qb/icons";

export const metadata = { title: "Enter Bill" };

type ReceiptWithLines = {
  id: string;
  receiptNo: string;
  receivedDate: Date;
  po: { poNumber: string; vendorId: string; vendor: { companyName: string } };
  lines: {
    id: string;
    quantity: unknown;
    unitCost: unknown;
    amount: unknown;
    poLine: {
      sku: string | null;
      description: string;
      productId: string | null;
      product: { unitOfMeasure: string } | null;
    };
  }[];
};

const RECEIPT_INCLUDE = {
  po: {
    select: {
      poNumber: true,
      vendorId: true,
      vendor: { select: { companyName: true } },
    },
  },
  lines: {
    include: {
      poLine: {
        select: {
          sku: true,
          description: true,
          productId: true,
          product: { select: { unitOfMeasure: true } },
        },
      },
    },
  },
} as const;

function toUnbilled(r: ReceiptWithLines): UnbilledReceipt {
  return {
    id: r.id,
    receiptNo: r.receiptNo,
    receivedDate: iso(r.receivedDate),
    poNumber: r.po.poNumber,
    vendorId: r.po.vendorId,
    vendorName: r.po.vendor.companyName,
    total: sumMoney(r.lines.map((l) => num(l.amount as never))),
    lines: r.lines.map((l) => ({
      id: l.id,
      sku: l.poLine.sku,
      productId: l.poLine.productId,
      description: l.poLine.description,
      quantity: num(l.quantity as never),
      unitOfMeasure: l.poLine.product?.unitOfMeasure ?? null,
      unitCost: num(l.unitCost as never),
      amount: num(l.amount as never),
    })),
  };
}

export default async function NewBillPage({
  searchParams,
}: {
  searchParams: Promise<{ receiptId?: string; vendor?: string; draft?: string }>;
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
  const can = (p: string) => user.permissions.includes(p as never);
  const canPay = can(PERM.PURCHASING_PAY_BILL);
  const canCheque = can(PERM.BANKING_WRITE_CHEQUE);
  const canCredit = can(PERM.PURCHASING_VENDOR_CREDIT);
  const canReceive = can(PERM.PURCHASING_RECEIVE);

  const [vendors, expenseAccounts, terms, taxCodes, receipts, banks, inventoryAccount, currency, company, draftRow] =
    await Promise.all([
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
          // Control accounts are posted by their own screens, and a bill
          // is never coded straight to a bank account.
          subType: { notIn: ["ACCOUNTS_RECEIVABLE", "ACCOUNTS_PAYABLE", "INVENTORY", "BANK"] },
        },
        select: { id: true, number: true, name: true, type: true },
        orderBy: { number: "asc" },
      }),
      prisma.terms.findMany({
        where: { isActive: true },
        select: { id: true, name: true, netDays: true },
        orderBy: { netDays: "asc" },
      }),
      prisma.taxCode.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, rate: true, purchaseAccountId: true },
        orderBy: { code: "asc" },
      }),
      prisma.receipt.findMany({
        where: { isBilled: false },
        orderBy: { receivedDate: "desc" },
        include: RECEIPT_INCLUDE,
      }),
      prisma.bankAccount.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.account.findUnique({
        where: { number: SYSTEM_ACCOUNTS.INVENTORY },
        select: { name: true },
      }),
      companyCurrency(),
      billsCompanyName(),
      params.draft
        ? prisma.bill.findUnique({
            where: { id: params.draft },
            include: {
              lines: { orderBy: { lineNo: "asc" } },
              attachments: {
                select: { id: true, fileName: true, sizeBytes: true },
                orderBy: { createdAt: "asc" },
              },
              receipt: { include: RECEIPT_INCLUDE },
            },
          })
        : Promise.resolve(null),
    ]);

  let draft: DraftBill | null = null;
  let draftProblem: string | null = null;
  if (params.draft) {
    if (!draftRow) draftProblem = "That draft no longer exists.";
    else if (draftRow.status !== "DRAFT") {
      redirect("/dashboard/bills/" + draftRow.id);
    } else {
      const productIds = draftRow.lines.map((l) => l.productId).filter((x): x is string => !!x);
      const products = productIds.length
        ? await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } })
        : [];
      const skuById = new Map(products.map((p) => [p.id, p.sku]));
      draft = {
        id: draftRow.id,
        vendorId: draftRow.vendorId,
        billNo: draftRow.billNo,
        billDate: iso(draftRow.billDate),
        dueDate: draftRow.dueDate ? iso(draftRow.dueDate) : null,
        termsId: draftRow.termsId,
        memo: draftRow.memo,
        notes: draftRow.notes,
        receiptId: draftRow.receiptId,
        receipt: draftRow.receipt ? toUnbilled(draftRow.receipt as ReceiptWithLines) : null,
        lines: draftRow.lines.map((l) => ({
          kind: l.kind,
          receiptLineId: l.receiptLineId,
          productId: l.productId,
          sku: l.productId ? (skuById.get(l.productId) ?? null) : null,
          accountId: l.accountId,
          description: l.description,
          quantity: num(l.quantity),
          unitOfMeasure: l.unitOfMeasure,
          unitCost: num(l.unitCost),
          taxCodeId: l.taxCodeId,
        })),
        attachments: draftRow.attachments,
      };
    }
  }

  const vendorId = draft?.vendorId ?? params.vendor ?? null;

  return (
    <div className="space-y-[14px]">
      <BillsTitle
        subtitle="Enter vendor bills, match POs/receipts, and make payments"
        company={company}
        actions={
          <>
            <NewBillSplit
              canEnter
              canCredit={canCredit}
              canReceive={canReceive}
              canPay={canPay}
              vendorId={vendorId}
            />
            {canPay ? (
              <Link href="/dashboard/bills?filter=unpaid" className={btnPlain}>
                <BillIcon name="card" size={18} />
                Pay Bills
              </Link>
            ) : null}
            <MoreMenu
              items={[
                { label: "Bill list", href: "/dashboard/bills", icon: "list" },
                {
                  label: "Vendor activity",
                  href: "/dashboard/bills/activity" + (vendorId ? "?vendor=" + vendorId : ""),
                  icon: "clock",
                },
                { label: "Vendor credits", href: "/dashboard/vendor-credits", icon: "refresh" },
                { label: "Purchase orders", href: "/dashboard/purchase-orders", icon: "cart" },
                { label: "Cheques", href: "/dashboard/cheques", icon: "printer", disabled: !canCheque },
              ]}
            />
          </>
        }
      />
      {draftProblem ? <QbBanner variant="warn">{draftProblem}</QbBanner> : null}
      <BillForm
        key={draft?.id ?? "new"}
        vendors={vendors.map((v) => ({
          id: v.id,
          vendorNo: v.vendorNo,
          companyName: v.companyName,
          termsId: v.termsId,
          address:
            [v.address1, [v.city, v.state].filter(Boolean).join(", "), v.postalCode]
              .filter(Boolean)
              .join(" ") || null,
          phone: v.phone,
          email: v.email,
        }))}
        expenseAccounts={[
          // Expense and cost accounts first: that is what a bill is usually coded to.
          ...expenseAccounts.filter((a) => a.type !== "ASSET"),
          ...expenseAccounts.filter((a) => a.type === "ASSET"),
        ].map((a) => ({ id: a.id, number: a.number, name: a.name }))}
        inventoryAccountLabel={inventoryAccount?.name ?? "Inventory"}
        terms={terms}
        taxCodes={taxCodes.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          rate: num(t.rate),
          recoverable: !!t.purchaseAccountId,
        }))}
        unbilledReceipts={receipts.map((r) => toUnbilled(r as ReceiptWithLines))}
        chequeBooks={banks}
        preselectedReceiptId={params.receiptId ?? null}
        preselectedVendorId={params.vendor ?? null}
        draft={draft}
        canPay={canPay}
        canCheque={canCheque}
        canCredit={canCredit}
        currency={currency}
        today={iso(new Date())}
        tiles={<PayablesTiles canPay={canPay} />}
        tabs={<BillsTabs active="enter" canEnter canPay={canPay} vendorId={vendorId} />}
      />
    </div>
  );
}
