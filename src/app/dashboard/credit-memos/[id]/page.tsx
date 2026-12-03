import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { isoDay } from "@/lib/period";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { QbWindow, QbBanner, QbPill } from "@/components/qb/Ui";
import {
  IconReceive,
  IconUser,
  IconCalendar,
  IconDoc,
  IconLedger,
  IconTile,
} from "@/components/qb/icons";
import { CreditMemoActions } from "@/components/returns/CreditMemoActions";
import { cn } from "@/lib/cn";

export const metadata = { title: "Credit Memo" };

export default async function CreditMemoDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconReceive />} title="Credit Memo">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view credit memos.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const canSeeCost = user.permissions.includes(PERM.INVENTORY_VIEW_COST);

  /*
   * What the refund panel needs: which chequebooks exist, and whether a
   * refund cheque has already been raised for this credit and is still
   * waiting to be printed. The second stops a second cheque being raised
   * for the same credit from a stale screen — the action checks it again
   * inside its transaction, because two accountants can click at once.
   */
  const [chequebooks, pendingRefundLine] = await Promise.all([
    user.permissions.includes(PERM.SALES_REFUND_CREDIT)
      ? prisma.bankAccount.findMany({
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            account: { select: { number: true, name: true } },
          },
        })
      : Promise.resolve([]),
    prisma.chequeLine.findFirst({
      where: { creditMemoId: id, cheque: { status: "DRAFT" } },
      select: { cheque: { select: { id: true, chequeNumber: true } } },
    }),
  ]);
  const pendingRefund = pendingRefundLine
    ? {
        id: pendingRefundLine.cheque.id,
        chequeNumber: pendingRefundLine.cheque.chequeNumber,
      }
    : null;

  const memo = await prisma.creditMemo.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, companyName: true, balance: true } },
      invoice: { select: { id: true, invoiceNo: true } },
      createdBy: { select: { fullName: true, employeeCode: true } },
      voidedBy: { select: { fullName: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          product: { select: { sku: true } },
          coreDeposit: { select: { id: true, product: { select: { sku: true } } } },
        },
      },
      applications: {
        include: { invoice: { select: { id: true, invoiceNo: true, balanceDue: true } } },
      },
    },
  });
  if (!memo) notFound();

  const journal =
    user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)
      ? await prisma.journalEntry.findFirst({
          where: { creditMemoId: memo.id, isReversal: false },
          include: {
            lines: {
              orderBy: { lineNo: "asc" },
              include: { account: { select: { number: true, name: true } } },
            },
          },
        })
      : null;

  // Invoices this credit could still be applied to.
  const openInvoices =
    memo.status === "OPEN" && num(memo.balanceRemaining) > 0
      ? await prisma.invoice.findMany({
          where: {
            customerId: memo.customerId,
            status: { in: ["OPEN", "PARTIALLY_PAID"] },
            balanceDue: { gt: 0 },
          },
          orderBy: { invoiceDate: "asc" },
          select: { id: true, invoiceNo: true, invoiceDate: true, balanceDue: true },
        })
      : [];

  const scrapped = memo.lines.filter((l) => l.itemType === "INVENTORY" && !l.restock);

  return (
    <QbWindow
      icon={<IconReceive />}
      title={"Credit Memo " + memo.creditMemoNo}
      subtitle={"— " + memo.customer.companyName}
      toolbar={
        <CreditMemoActions
          creditMemoId={memo.id}
          creditMemoNo={memo.creditMemoNo}
          status={memo.status}
          balanceRemaining={num(memo.balanceRemaining)}
          canApprove={user.permissions.includes(PERM.SALES_APPROVE_CREDIT)}
          openInvoices={openInvoices.map((i) => ({
            id: i.id,
            invoiceNo: i.invoiceNo,
            invoiceDate: i.invoiceDate.toISOString(),
            balanceDue: num(i.balanceDue),
          }))}
          canRefund={user.permissions.includes(PERM.SALES_REFUND_CREDIT)}
          chequebooks={chequebooks.map((b) => ({
            id: b.id,
            name: b.name,
            glLabel: b.account.number + " " + b.account.name,
          }))}
          today={isoDay(new Date())}
          pendingRefund={pendingRefund}
        />
      }
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {memo.status !== "DRAFT" && memo.status !== "VOID" ? (
          <div className="text-qb">
            <Link href={"/dashboard/credit-memos/" + memo.id + "/receipt"} target="_blank" className="text-qb-blue hover:underline">
              Print return receipt…
            </Link>
          </div>
        ) : null}
        {memo.status === "VOID" ? (
          <QbBanner variant="err" title={"Voided — " + (memo.voidReason ?? "")}>
            {memo.voidedBy
              ? "Voided by " +
                memo.voidedBy.fullName +
                " on " +
                memo.voidedAt?.toLocaleString("en-US") +
                ". The posting was reversed and any restocked parts came back off the shelf."
              : null}
          </QbBanner>
        ) : memo.status === "DRAFT" ? (
          <QbBanner variant="warn" title="Draft — nothing has been posted">
            The customer still owes the full amount and no stock has moved.
            Approving this credit is what posts it.
          </QbBanner>
        ) : null}

        {scrapped.length > 0 && memo.status !== "DRAFT" ? (
          <QbBanner variant="warn" title={scrapped.length + " line(s) were scrapped, not restocked"}>
            {scrapped.map((l) => l.description).join("; ")} — the customer was
            credited but the cost stays expensed, because the part did not go
            back on the shelf.
          </QbBanner>
        ) : null}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 items-start">
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconUser /> Customer</span>
              <span className="qb-field-card-value">{memo.customer.companyName}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconCalendar /> Date</span>
              <span className="qb-field-card-value font-qbMono">
                {memo.creditDate.toLocaleDateString("en-US")}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Reason</span>
              <span className="qb-field-card-value">{memo.reason.replace(/_/g, " ")}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconDoc /> Against</span>
              <span className="qb-field-card-value font-qbMono">
                {memo.invoice ? (
                  <Link href={"/dashboard/invoices/" + memo.invoice.id} className="text-qb-blue hover:underline">
                    {memo.invoice.invoiceNo}
                  </Link>
                ) : "—"}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Status</span>
              <span className="qb-field-card-value"><QbPill status={memo.status} /></span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Credit total</span>
              <span className="qb-field-card-value font-qbMono font-bold">
                {formatMoney(memo.total)}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Applied</span>
              <span className="qb-field-card-value font-qbMono">
                {formatMoney(memo.amountApplied)}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Still available</span>
              <span className="qb-field-card-value font-qbMono font-bold">
                {formatMoney(memo.balanceRemaining)}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Raised by</span>
              <span className="qb-field-card-value">
                {memo.createdBy.fullName} ({memo.createdBy.employeeCode})
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Posted</span>
              <span className="qb-field-card-value font-qbMono">
                {memo.postedAt ? memo.postedAt.toLocaleDateString("en-US") : "—"}
              </span>
            </div>
            {canSeeCost ? (
              <div className="qb-field-card-row">
                <span className="qb-field-card-label">Cost restocked</span>
                <span className="qb-field-card-value font-qbMono">
                  {formatMoney(memo.costTotal)}
                </span>
              </div>
            ) : null}
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Memo</span>
              <span className="qb-field-card-value qb-cell-wrap">{memo.memo ?? "—"}</span>
            </div>
          </div>
        </div>

        <div>
          <div className="qb-card-heading mb-1">What was credited</div>
          <table className="qb-grid min-w-[1320px]">
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th style={{ width: 170 }}>Item</th>
                <th>Description</th>
                <th style={{ width: 120 }} className="text-right">Qty</th>
                <th style={{ width: 140 }} className="text-right">Rate</th>
                <th style={{ width: 150 }} className="text-right">Amount</th>
                <th style={{ width: 150 }} className="text-center">Restocked</th>
                {canSeeCost ? <th style={{ width: 150 }} className="text-right">Cost back</th> : null}
              </tr>
            </thead>
            <tbody>
              {memo.lines.map((l) => (
                <tr key={l.id} className={cn(l.coreDepositId && "bg-qb-okBg/40")}>
                  <td className="text-qb-inkMuted">{l.lineNo}</td>
                  <td className="font-qbMono text-qb-xs">
                    {l.coreDeposit ? "CORE " + l.coreDeposit.product.sku : (l.product?.sku ?? "—")}
                  </td>
                  <td className="qb-cell-wrap">{l.description}</td>
                  <td className="qb-grid-num">{formatQty(l.quantity)}</td>
                  <td className="qb-grid-num">{formatMoney(l.rate)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(l.amount)}</td>
                  <td className="text-center text-qb-xs">
                    {l.itemType !== "INVENTORY" ? (
                      <span className="text-qb-inkMuted">n/a</span>
                    ) : l.restock ? (
                      "yes"
                    ) : (
                      <span className="text-qb-amber font-bold">scrapped</span>
                    )}
                  </td>
                  {canSeeCost ? (
                    <td className="qb-grid-num text-qb-inkMuted">
                      {l.itemType === "INVENTORY" && l.restock ? formatMoney(l.costAmount) : "—"}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={canSeeCost ? 7 : 6} className="text-right">Subtotal</td>
                <td className="qb-grid-num">{formatMoney(memo.subtotal)}</td>
              </tr>
              <tr>
                <td colSpan={canSeeCost ? 7 : 6} className="text-right">Sales tax</td>
                <td className="qb-grid-num">{formatMoney(memo.taxTotal)}</td>
              </tr>
              <tr className="qb-total-row">
                <td colSpan={canSeeCost ? 7 : 6} className="text-right font-bold">Credit total</td>
                <td className="qb-grid-num font-bold">{formatMoney(memo.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {memo.applications.length > 0 ? (
          <div>
            <div className="qb-card-heading mb-1">Applied to</div>
            <table className="qb-grid min-w-[820px]">
              <thead>
                <tr>
                  <th style={{ width: 200 }}>Invoice</th>
                  <th style={{ width: 200 }} className="text-right">Applied</th>
                  <th style={{ width: 220 }} className="text-right">Still outstanding</th>
                  <th>&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {memo.applications.map((a) => (
                  <tr key={a.id}>
                    <td className="font-qbMono">
                      <Link href={"/dashboard/invoices/" + a.invoice.id} className="text-qb-blue hover:underline">
                        {a.invoice.invoiceNo}
                      </Link>
                    </td>
                    <td className="qb-grid-num font-bold">{formatMoney(a.amount)}</td>
                    <td className="qb-grid-num">{formatMoney(a.invoice.balanceDue)}</td>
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
          <Link href="/dashboard/credit-memos" className="text-qb-blue hover:underline">
            ← Back to the credit register
          </Link>
        </div>
      </div>
    </QbWindow>
  );
}
