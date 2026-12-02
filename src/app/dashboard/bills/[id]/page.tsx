import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, round2 } from "@/lib/money";
import { companyCurrency, iso, paymentMethodLabel } from "@/lib/vendor-bills";
import { billsCompanyName } from "@/components/purchasing/BillsHeader";
import {
  BillsTabs,
  BillsTitle,
  StatusPill,
  btnPlain,
  btnPrimary,
  money,
  niceDate,
} from "@/components/purchasing/bills-kit";
import { BillIcon } from "@/components/purchasing/bill-icons";
import { QbBanner, QbWindow } from "@/components/qb/Ui";
import { IconBill } from "@/components/qb/icons";

export const metadata = { title: "Bill" };

function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/** A posted bill, read-only. Drafts open in the editor instead. */
export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.PURCHASING_VIEW)) {
    return (
      <QbWindow icon={<IconBill />} title="Bill">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view payables.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const bill = await prisma.bill.findUnique({
    where: { id },
    include: {
      vendor: { select: { id: true, companyName: true, vendorNo: true } },
      po: { select: { id: true, poNumber: true } },
      receipt: { select: { receiptNo: true } },
      terms: { select: { name: true } },
      location: { select: { name: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          account: { select: { number: true, name: true } },
          taxCode: { select: { code: true, name: true } },
        },
      },
      payments: {
        include: {
          billPayment: {
            select: { paymentNo: true, paymentDate: true, method: true, referenceNo: true },
          },
        },
      },
      vendorCreditApplications: {
        include: { vendorCredit: { select: { id: true, creditNo: true } } },
      },
      attachments: {
        select: { id: true, fileName: true, sizeBytes: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!bill) notFound();
  if (bill.status === "DRAFT") redirect("/dashboard/bills/new?draft=" + bill.id);

  const can = (p: string) => user.permissions.includes(p as never);
  const canPay = can(PERM.PURCHASING_PAY_BILL);
  const canEnter = can(PERM.PURCHASING_ENTER_BILL);
  const [company, currency] = await Promise.all([billsCompanyName(), companyCurrency()]);

  const productIds = bill.lines.map((l) => l.productId).filter((x): x is string => !!x);
  const products = productIds.length
    ? await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } })
    : [];
  const skuById = new Map(products.map((p) => [p.id, p.sku]));

  const today = iso(new Date());
  const dueIso = bill.dueDate ? iso(bill.dueDate) : null;
  const balance = num(bill.balanceDue);
  const status =
    bill.status === "VOID"
      ? "Voided"
      : bill.status === "PAID"
        ? "Paid"
        : balance > 0 && dueIso && dueIso < today
          ? "Overdue"
          : bill.status === "PARTIALLY_PAID"
            ? "Partially Paid"
            : "Open";

  const taxGroups = new Map<string, number>();
  for (const l of bill.lines) {
    const amt = num(l.taxAmount);
    if (!l.taxCode || amt === 0) continue;
    const label = l.taxCode.name + " (" + +(num(l.taxRate) * 100).toFixed(3) + "%)";
    taxGroups.set(label, round2((taxGroups.get(label) ?? 0) + amt));
  }

  const settlements = [
    ...bill.payments.map((p) => ({
      key: "p" + p.id,
      date: iso(p.billPayment.paymentDate),
      ref: p.billPayment.paymentNo,
      how:
        paymentMethodLabel(p.billPayment.method) +
        (p.billPayment.referenceNo ? " #" + p.billPayment.referenceNo : ""),
      amount: num(p.amount),
    })),
    ...bill.vendorCreditApplications.map((a) => ({
      key: "c" + a.id,
      date: iso(a.appliedAt),
      ref: a.vendorCredit.creditNo,
      how: "Supplier credit",
      amount: num(a.amount),
    })),
  ].sort((a, b) => (a.date < b.date ? -1 : 1));

  const th = "px-3 py-[10px] text-left text-[14.5px] font-semibold text-qb-ink";
  const td = "px-3 py-[8px] text-[14.5px] text-qb-ink";
  const open = bill.status === "OPEN" || bill.status === "PARTIALLY_PAID";

  return (
    <div className="space-y-[14px]">
      <BillsTitle
        subtitle="Enter vendor bills, match POs/receipts, and make payments"
        company={company}
        actions={
          <>
            {open && canPay ? (
              <Link href={"/dashboard/bills?filter=unpaid&bills=" + bill.id} className={btnPrimary}>
                <BillIcon name="card" size={18} />
                Pay Bill
              </Link>
            ) : null}
            <Link href={"/dashboard/bills/activity?vendor=" + bill.vendorId} className={btnPlain}>
              <BillIcon name="clock" size={18} />
              Vendor Activity
            </Link>
          </>
        }
      />
      <div>
        <BillsTabs active="list" canEnter={canEnter} canPay={canPay} vendorId={bill.vendorId} />
        <section className="rounded-b-[12px] rounded-tr-[12px] border border-t-0 border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
          <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-4">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-[24px] font-bold text-qb-ink">Bill {bill.billNo}</h2>
                <StatusPill status={status} />
              </div>
              <p className="mt-0.5 text-[15px] text-[#475569]">
                <Link href={"/dashboard/bills/activity?vendor=" + bill.vendorId} className="font-semibold text-[#1D4ED8] hover:underline">
                  {bill.vendor.companyName}
                </Link>{" "}
                · Vendor ID {bill.vendor.vendorNo}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-x-8 gap-y-1 text-[14.5px] sm:grid-cols-4">
              <div><dt className="text-[#475569]">Bill Date</dt><dd className="font-semibold text-qb-ink">{niceDate(iso(bill.billDate))}</dd></div>
              <div><dt className="text-[#475569]">Due Date</dt><dd className={"font-semibold " + (status === "Overdue" ? "text-[#DC2626]" : "text-qb-ink")}>{niceDate(dueIso)}</dd></div>
              <div><dt className="text-[#475569]">Terms</dt><dd className="font-semibold text-qb-ink">{bill.terms?.name ?? "—"}</dd></div>
              <div><dt className="text-[#475569]">Location</dt><dd className="font-semibold text-qb-ink">{bill.location?.name ?? "—"}</dd></div>
              <div><dt className="text-[#475569]">PO</dt><dd className="font-semibold text-qb-ink">{bill.po ? <Link href={"/dashboard/purchase-orders/" + bill.po.id} className="text-[#1D4ED8] hover:underline">{bill.po.poNumber}</Link> : "—"}</dd></div>
              <div><dt className="text-[#475569]">Receipt</dt><dd className="font-semibold text-qb-ink">{bill.receipt?.receiptNo ?? "—"}</dd></div>
              <div className="col-span-2"><dt className="text-[#475569]">Memo</dt><dd className="text-qb-ink">{bill.memo ?? "—"}</dd></div>
            </dl>
          </div>

          <div className="px-5 py-4">
            <div className="overflow-x-auto rounded-[10px] border border-[#E2E8F0]">
              <table className="w-full min-w-[820px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <th className={th + " w-[44px]"}>#</th>
                    <th className={th}>Item / Expense</th>
                    <th className={th}>Description</th>
                    <th className={th + " text-right"}>Qty</th>
                    <th className={th}>U/M</th>
                    <th className={th + " text-right"}>Cost</th>
                    <th className={th + " text-right"}>Amount</th>
                    <th className={th}>Tax</th>
                    <th className={th}>Acct.</th>
                  </tr>
                </thead>
                <tbody>
                  {bill.lines.map((l, i) => (
                    <tr key={l.id} className="border-b border-[#EEF2F6] last:border-b-0">
                      <td className={td}>{i + 1}</td>
                      <td className={td + " font-semibold text-[#1D4ED8]"}>
                        <span className="inline-flex items-center gap-2">
                          <BillIcon name={l.kind === "EXPENSE" ? "tag" : "box"} size={17} className="text-[#334155]" />
                          {l.kind === "EXPENSE"
                            ? (l.account?.name.split(/[\s&/-]+/)[0] ?? "EXPENSE").toUpperCase()
                            : l.productId
                              ? (skuById.get(l.productId) ?? "ITEM")
                              : "ITEM"}
                        </span>
                      </td>
                      <td className={td}>{l.description}</td>
                      <td className={td + " text-right tabular-nums"}>{+num(l.quantity).toFixed(4)}</td>
                      <td className={td}>{l.unitOfMeasure ?? "Each"}</td>
                      <td className={td + " text-right tabular-nums"}>{money(num(l.unitCost))}</td>
                      <td className={td + " text-right tabular-nums"}>{money(num(l.amount))}</td>
                      <td className={td}>{l.taxCode?.code ?? "—"}</td>
                      <td className={td}>{l.kind === "EXPENSE" ? (l.account ? l.account.number + " · " + l.account.name : "—") : "Inventory"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_260px]">
              <div>
                <h3 className="mb-1.5 text-[14.5px] font-medium text-qb-ink">Notes</h3>
                <p className="min-h-[60px] whitespace-pre-wrap rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[14.5px] text-qb-ink">
                  {bill.notes ?? "—"}
                </p>
              </div>
              <div>
                <h3 className="mb-1.5 flex items-center gap-1.5 text-[14.5px] font-medium text-qb-ink">
                  <BillIcon name="clip" size={16} />
                  Attachments ({bill.attachments.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {bill.attachments.length === 0 ? <span className="text-[14px] text-qb-inkMuted">None</span> : null}
                  {bill.attachments.map((a) => (
                    <span key={a.id} className="inline-flex h-[38px] items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-[14px]">
                      <BillIcon name="file" size={17} className="text-[#334155]" />
                      <a href={"/api/bills/attachments/" + a.id} target="_blank" rel="noreferrer" className="hover:underline">{a.fileName}</a>
                      <span className="text-[12.5px] text-qb-inkMuted">{fileSize(a.sizeBytes)}</span>
                      <a href={"/api/bills/attachments/" + a.id + "?download=1"} aria-label={"Download " + a.fileName} className="text-[#334155] hover:text-[#1D4ED8]">
                        <BillIcon name="download" size={16} />
                      </a>
                    </span>
                  ))}
                </div>
              </div>
              <dl className="text-[15px] text-qb-ink">
                <div className="flex justify-between py-[3px]"><dt>Sub-Total</dt><dd className="tabular-nums">{money(num(bill.subtotal))}</dd></div>
                {[...taxGroups.entries()].map(([label, amt]) => (
                  <div key={label} className="flex justify-between py-[3px]"><dt>{label}</dt><dd className="tabular-nums">{money(amt)}</dd></div>
                ))}
                <div className="mt-1.5 flex items-baseline justify-between border-t border-[#E2E8F0] pt-2">
                  <dt className="text-[17px] font-bold">Total ({currency})</dt>
                  <dd className="text-[22px] font-bold tabular-nums">{money(num(bill.total))}</dd>
                </div>
                <div className="flex justify-between py-[3px]"><dt>Paid</dt><dd className="tabular-nums">{money(num(bill.amountPaid))}</dd></div>
                <div className="flex justify-between py-[3px] font-bold"><dt>Balance</dt><dd className="tabular-nums">{money(bill.status === "VOID" ? 0 : balance)}</dd></div>
              </dl>
            </div>
          </div>

          <div className="border-t border-[#EEF2F6] px-5 py-4">
            <h3 className="mb-2 text-[18px] font-bold text-qb-ink">Payments &amp; Credits</h3>
            {settlements.length === 0 ? (
              <p className="text-[14.5px] text-qb-inkMuted">Nothing has been paid on this bill yet.</p>
            ) : (
              <table className="w-full max-w-[760px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <th className={th}>Date</th>
                    <th className={th}>Ref. No.</th>
                    <th className={th}>How</th>
                    <th className={th + " text-right"}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((s) => (
                    <tr key={s.key} className="border-b border-[#EEF2F6] last:border-b-0">
                      <td className={td}>{niceDate(s.date)}</td>
                      <td className={td + " font-medium text-[#1D4ED8]"}>{s.ref}</td>
                      <td className={td}>{s.how}</td>
                      <td className={td + " text-right tabular-nums"}>{money(s.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
