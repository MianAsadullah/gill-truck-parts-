import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { receiptCopyLabel } from "@/lib/receipt";
import { ReceiptPrintButton } from "./ReceiptPrintButton";

export const metadata = { title: "Print Receipt" };

/**
 * Counter receipt: narrow, itemized, one column.
 *
 * Sized for an 80mm roll (the common thermal receipt width) but laid out as
 * ordinary HTML, so it prints through whatever printer driver the counter
 * has, or saves as a PDF as the digital copy. No printer SDK is involved;
 * that is deliberate while the receipt printer model is still undecided.
 *
 * The copy label (ORIGINAL / DUPLICATE COPY n) comes from the audit log, and
 * the Print button goes through logReceiptPrint, which is what enforces the
 * manager gate on duplicates. As on the printed invoice, no cost or margin
 * appears here for any role.
 */
export default async function ReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) redirect("/dashboard");

  const { id } = await params;
  const [invoice, company, priorPrints] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id },
      include: {
        customer: { select: { companyName: true, customerNo: true } },
        rep: { select: { employeeCode: true } },
        lines: { orderBy: { lineNo: "asc" } },
      },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
    prisma.auditLog.count({
      where: { action: "PRINT", entity: "Invoice", entityId: id, summary: { startsWith: "Receipt" } },
    }),
  ]);
  if (!invoice) notFound();

  const label = receiptCopyLabel(priorPrints);
  const isDuplicate = priorPrints > 0;

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <div className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border px-3 py-2 flex items-center gap-2">
        <ReceiptPrintButton invoiceId={invoice.id} />
        <a href={"/dashboard/invoices/" + invoice.id} className="qb-btn">Back to Invoice</a>
        <span className="text-qb-xs text-qb-inkMuted ml-auto">
          {isDuplicate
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
          <div>
            {company?.city ? company.city + ", " : ""}
            {company?.state ?? ""} {company?.postalCode ?? ""}
          </div>
          {company?.phone ? <div>{company.phone}</div> : null}
        </div>

        <div className={"text-center font-bold border-y border-black my-2 py-[2px] " + (isDuplicate ? "tracking-widest" : "")}>
          {label}
        </div>

        <div>Receipt: {invoice.invoiceNo}</div>
        <div>Date: {invoice.invoiceDate.toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" })}</div>
        <div>Customer: {invoice.customer.companyName}</div>
        {invoice.rep ? <div>Served by: {invoice.rep.employeeCode}</div> : null}

        <div className="border-t border-dashed border-black mt-2 pt-1">
          {invoice.lines.map((l) => (
            <div key={l.id} className="pb-1">
              <div className="break-words">{l.sku ? l.sku + " " : ""}{l.description}</div>
              <div className="flex justify-between">
                <span>{formatQty(num(l.quantity))} x {formatMoney(l.rate)}</span>
                <span>{formatMoney(l.amount)}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-dashed border-black pt-1">
          <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(invoice.subtotal)}</span></div>
          {num(invoice.discountTotal) > 0 ? (
            <div className="flex justify-between"><span>Discount</span><span>-{formatMoney(invoice.discountTotal)}</span></div>
          ) : null}
          <div className="flex justify-between"><span>Tax</span><span>{formatMoney(invoice.taxTotal)}</span></div>
          <div className="flex justify-between font-bold text-[13px] border-t border-black mt-1 pt-1">
            <span>TOTAL</span><span>{formatMoney(invoice.total)}</span>
          </div>
          <div className="flex justify-between"><span>Paid</span><span>{formatMoney(invoice.amountPaid)}</span></div>
          <div className="flex justify-between font-bold"><span>Balance due</span><span>{formatMoney(invoice.balanceDue)}</span></div>
        </div>

        <div className="text-center mt-3">Thank you for your business.</div>
        {isDuplicate ? (
          <div className="text-center font-bold mt-1">NOT VALID FOR RETURN OR REFUND</div>
        ) : null}
      </div>
    </div>
  );
}
