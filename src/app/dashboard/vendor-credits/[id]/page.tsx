import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { QbWindow, QbBanner, QbPill } from "@/components/qb/Ui";
import { IconVendors, IconLedger } from "@/components/qb/icons";
import { VendorCreditActions } from "@/components/purchasing/VendorCreditActions";
import { cn } from "@/lib/cn";

export const metadata = { title: "Supplier Credit" };

export default async function VendorCreditDetailPage({
  params,
}: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.PURCHASING_VIEW)) {
    return (
      <QbWindow icon={<IconVendors />} title="Supplier Credit">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view supplier credits.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const credit = await prisma.vendorCredit.findUnique({
    where: { id },
    include: {
      vendor: { select: { id: true, companyName: true } },
      bill: { select: { id: true, billNo: true } },
      createdBy: { select: { fullName: true, employeeCode: true } },
      voidedBy: { select: { fullName: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          product: { select: { sku: true } },
          account: { select: { number: true, name: true } },
        },
      },
      applications: { include: { bill: { select: { id: true, billNo: true, balanceDue: true } } } },
    },
  });
  if (!credit) notFound();

  const journal = user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)
    ? await prisma.journalEntry.findFirst({
        where: { vendorCreditId: credit.id, isReversal: false },
        include: {
          lines: { orderBy: { lineNo: "asc" }, include: { account: { select: { number: true, name: true } } } },
        },
      })
    : null;

  const openBills =
    credit.status === "OPEN" && num(credit.balanceRemaining) > 0
      ? await prisma.bill.findMany({
          where: { vendorId: credit.vendorId, status: { in: ["OPEN", "PARTIALLY_PAID"] }, balanceDue: { gt: 0 } },
          orderBy: { billDate: "asc" },
          select: { id: true, billNo: true, billDate: true, balanceDue: true },
        })
      : [];

  return (
    <QbWindow
      icon={<IconVendors />}
      title={"Supplier Credit " + credit.creditNo}
      subtitle={"— " + credit.vendor.companyName}
      toolbar={
        <VendorCreditActions
          vendorCreditId={credit.id}
          creditNo={credit.creditNo}
          status={credit.status}
          balanceRemaining={num(credit.balanceRemaining)}
          canManage={user.permissions.includes(PERM.PURCHASING_VENDOR_CREDIT)}
          openBills={openBills.map((b) => ({
            id: b.id, billNo: b.billNo,
            billDate: b.billDate.toISOString(), balanceDue: num(b.balanceDue),
          }))}
        />
      }
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {credit.status === "VOID" ? (
          <QbBanner variant="err" title={"Voided — " + (credit.voidReason ?? "")}>
            {credit.voidedBy ? "Voided by " + credit.voidedBy.fullName : null} — the
            posting was reversed and any returned stock came back on the shelf.
          </QbBanner>
        ) : credit.status === "DRAFT" ? (
          <QbBanner variant="warn" title="Draft — nothing has been posted">
            The shop still owes the full amount and no stock has moved.
          </QbBanner>
        ) : null}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 items-start">
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Supplier</span>
              <span className="qb-field-card-value">{credit.vendor.companyName}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Date</span>
              <span className="qb-field-card-value font-qbMono">
                {credit.creditDate.toLocaleDateString("en-US")}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Reason</span>
              <span className="qb-field-card-value">{credit.reason.replace(/_/g, " ")}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Against bill</span>
              <span className="qb-field-card-value font-qbMono">
                {credit.bill ? (
                  <Link href={"/dashboard/bills"} className="text-qb-blue hover:underline">
                    {credit.bill.billNo}
                  </Link>
                ) : "—"}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Status</span>
              <span className="qb-field-card-value"><QbPill status={credit.status} /></span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Credit total</span>
              <span className="qb-field-card-value font-qbMono font-bold">{formatMoney(credit.total)}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Applied</span>
              <span className="qb-field-card-value font-qbMono">{formatMoney(credit.amountApplied)}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Still available</span>
              <span className="qb-field-card-value font-qbMono font-bold">
                {formatMoney(credit.balanceRemaining)}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Raised by</span>
              <span className="qb-field-card-value">
                {credit.createdBy.fullName} ({credit.createdBy.employeeCode})
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Posted</span>
              <span className="qb-field-card-value font-qbMono">
                {credit.postedAt ? credit.postedAt.toLocaleDateString("en-US") : "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Warranty claim</span>
              <span className="qb-field-card-value font-qbMono">
                {credit.warrantyClaimId ? (
                  <Link href={"/dashboard/warranty/" + credit.warrantyClaimId} className="text-qb-blue hover:underline">
                    linked
                  </Link>
                ) : "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Memo</span>
              <span className="qb-field-card-value qb-cell-wrap">{credit.memo ?? "—"}</span>
            </div>
          </div>
        </div>

        <div>
          <div className="qb-card-heading mb-1">What is being credited</div>
          <table className="qb-grid min-w-[1180px]">
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th style={{ width: 140 }} className="text-center">Stock back</th>
                <th style={{ width: 300 }}>Part / account</th>
                <th>Description</th>
                <th style={{ width: 120 }} className="text-right">Qty</th>
                <th style={{ width: 150 }} className="text-right">Unit cost</th>
                <th style={{ width: 150 }} className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {credit.lines.map((l) => (
                <tr key={l.id} className={cn(!l.returnsStock && "bg-qb-warnBg/30")}>
                  <td className="text-qb-inkMuted">{l.lineNo}</td>
                  <td className="text-center text-qb-xs">
                    {l.returnsStock ? "yes" : <span className="text-qb-amber font-bold">no</span>}
                  </td>
                  <td className="font-qbMono text-qb-xs">
                    {l.product?.sku ?? (l.account ? l.account.number + " — " + l.account.name : "—")}
                  </td>
                  <td className="qb-cell-wrap">{l.description}</td>
                  <td className="qb-grid-num">{formatQty(l.quantity)}</td>
                  <td className="qb-grid-num">{formatMoney(l.unitCost)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(l.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="qb-total-row">
                <td colSpan={6} className="text-right font-bold">Credit total</td>
                <td className="qb-grid-num font-bold">{formatMoney(credit.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {credit.applications.length > 0 ? (
          <div>
            <div className="qb-card-heading mb-1">Applied to</div>
            <table className="qb-grid min-w-[820px]">
              <thead>
                <tr>
                  <th style={{ width: 200 }}>Bill</th>
                  <th style={{ width: 200 }} className="text-right">Applied</th>
                  <th style={{ width: 220 }} className="text-right">Still outstanding</th>
                  <th>&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {credit.applications.map((a) => (
                  <tr key={a.id}>
                    <td className="font-qbMono">{a.bill.billNo}</td>
                    <td className="qb-grid-num font-bold">{formatMoney(a.amount)}</td>
                    <td className="qb-grid-num">{formatMoney(a.bill.balanceDue)}</td>
                    <td className="text-qb-xs text-qb-inkMuted">
                      {a.appliedAt.toLocaleDateString("en-US")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {journal ? (
          <div>
            <div className="qb-card-heading mb-1 flex items-center gap-2">
              <IconLedger /> General ledger — {journal.entryNo}
            </div>
            <table className="qb-grid min-w-[900px]">
              <thead>
                <tr>
                  <th style={{ width: 320 }}>Account</th>
                  <th>Memo</th>
                  <th style={{ width: 170 }} className="text-right">Debit</th>
                  <th style={{ width: 170 }} className="text-right">Credit</th>
                </tr>
              </thead>
              <tbody>
                {journal.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="font-qbMono">{l.account.number} — {l.account.name}</td>
                    <td className="qb-cell-wrap text-qb-xs">{l.memo ?? ""}</td>
                    <td className="qb-grid-num">{num(l.debit) === 0 ? "" : formatMoney(l.debit)}</td>
                    <td className="qb-grid-num">{num(l.credit) === 0 ? "" : formatMoney(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="qb-balance-row">
                  <td colSpan={2} className="text-right font-bold">Posted</td>
                  <td className="qb-grid-num font-bold">{formatMoney(journal.totalDebit)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(journal.totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : null}

        <div className="text-qb-xs text-qb-inkMuted">
          <Link href="/dashboard/vendor-credits" className="text-qb-blue hover:underline">
            ← Back to supplier credits
          </Link>
        </div>
      </div>
    </QbWindow>
  );
}
