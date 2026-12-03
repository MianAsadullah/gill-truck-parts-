import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { receiptCopyLabel } from "@/lib/receipt";
import { ReceiptPrintButton } from "../../../invoices/[id]/receipt/ReceiptPrintButton";

export const metadata = { title: "Print Return Receipt" };

/**
 * Return receipt: what came back, and what the customer was credited.
 *
 * Same 80mm layout, copy label and duplicate control as the sales receipt.
 * It prints through the browser, and "Save as PDF" is the digital copy. No
 * cost figure is selected: unitCost and costAmount on the lines are left out
 * of the query entirely.
 */
export default async function ReturnReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) redirect("/dashboard");

  const { id } = await params;
  const [memo, company, priorPrints] = await Promise.all([
    prisma.creditMemo.findUnique({
      where: { id },
      select: {
        id: true, creditMemoNo: true, creditDate: true, status: true, reason: true,
        subtotal: true, taxTotal: true, total: true, amountApplied: true, balanceRemaining: true, refundedAt: true,
        customer: { select: { companyName: true } },
        invoice: { select: { invoiceNo: true } },
        createdBy: { select: { employeeCode: true } },
        lines: {
          orderBy: { lineNo: "asc" },
          select: { id: true, sku: true, description: true, quantity: true, rate: true, amount: true },
        },
      },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
    prisma.auditLog.count({
      where: { action: "PRINT", entity: "CreditMemo", entityId: id, summary: { startsWith: "Return receipt" } },
    }),
  ]);
  if (!memo) notFound();

  const printable = memo.status !== "DRAFT" && memo.status !== "VOID";
  const label = receiptCopyLabel(priorPrints);
  const isDuplicate = priorPrints > 0;

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <div className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border px-3 py-2 flex items-center gap-2">
        {printable ? <ReceiptPrintButton invoiceId={memo.id} kind="return" /> : null}
        <a href={"/dashboard/credit-memos/" + memo.id} className="qb-btn">Back to Credit Memo</a>
        <span className="text-qb-xs text-qb-inkMuted ml-auto">
          {!printable
            ? "A " + memo.status.toLowerCase() + " credit memo has no receipt."
            : isDuplicate
              ? "Already printed " + priorPrints + "×. A further print needs manager authorization."
              : "First print. Use Save as PDF for a digital copy."}
        </span>
      </div>

      <div
        className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[3.15in] p-[0.15in] text-black"
        style={{ fontFamily: "'Courier New', monospace", fontSize: "11px", lineHeight: "14px" }}
      >
        <div className="text-center">
          <div className="font-bold text-[14px]">{company?.legalName ?? "Gill Truck Parts"}</div>
          {company?.address1 ? <div>{company.address1}</div> : null}
          <div>{company?.city ? company.city + ", " : ""}{company?.state ?? ""} {company?.postalCode ?? ""}</div>
          {company?.phone ? <div>{company.phone}</div> : null}
        </div>

        <div className="text-center font-bold border-y border-black my-2 py-[2px]">
          RETURN RECEIPT — {printable ? label : memo.status}
        </div>

        <div>Credit: {memo.creditMemoNo}</div>
        <div>Date: {memo.creditDate.toLocaleDateString("en-US")}</div>
        <div>Customer: {memo.customer.companyName}</div>
        {memo.invoice ? <div>Original invoice: {memo.invoice.invoiceNo}</div> : null}
        <div>Reason: {memo.reason.replace(/_/g, " ").toLowerCase()}</div>
        <div>Served by: {memo.createdBy.employeeCode}</div>

        <div className="border-t border-dashed border-black mt-2 pt-1">
          {memo.lines.map((l) => (
            <div key={l.id} className="pb-1">
              <div className="break-words">{l.sku ? l.sku + " " : ""}{l.description}</div>
              <div className="flex justify-between">
                <span>{formatQty(num(l.quantity))} x {formatMoney(l.rate)}</span>
                <span>-{formatMoney(l.amount)}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-dashed border-black pt-1">
          <div className="flex justify-between"><span>Subtotal</span><span>-{formatMoney(memo.subtotal)}</span></div>
          <div className="flex justify-between"><span>Tax</span><span>-{formatMoney(memo.taxTotal)}</span></div>
          <div className="flex justify-between font-bold text-[13px] border-t border-black mt-1 pt-1">
            <span>TOTAL CREDIT</span><span>{formatMoney(memo.total)}</span>
          </div>
          <div className="flex justify-between"><span>Applied to invoices</span><span>{formatMoney(memo.amountApplied)}</span></div>
          {memo.refundedAt ? (
            <div className="flex justify-between"><span>Refunded</span><span>{memo.refundedAt.toLocaleDateString("en-US")}</span></div>
          ) : (
            <div className="flex justify-between font-bold"><span>Credit on account</span><span>{formatMoney(memo.balanceRemaining)}</span></div>
          )}
        </div>

        <div className="text-center mt-3">Keep this receipt as proof of your return.</div>
        {isDuplicate && printable ? <div className="text-center font-bold mt-1">DUPLICATE — NOT VALID FOR A FURTHER REFUND</div> : null}
      </div>
    </div>
  );
}
