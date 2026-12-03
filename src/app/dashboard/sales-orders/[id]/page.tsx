import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { actionRefusal, isExpired, shortages, type OrderStatus } from "@/lib/sales-order";
import { QbBanner } from "@/components/qb/Ui";
import { SalesOrderActions } from "@/components/sales/SalesOrderActions";
import { PrintTrigger } from "../../invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Sales Order" };

/**
 * One quote or order, laid out as the printable document (the toolbar and
 * banners drop out on paper). No cost or margin is selected for any role:
 * this is the copy handed to the customer.
 */
export default async function SalesOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ slip?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) redirect("/dashboard");

  const { id } = await params;
  // ?slip=1 prints the same order as a delivery slip: what was sent, no
  // prices, and somewhere for the receiver to sign.
  const slip = (await searchParams).slip === "1";
  const [order, company] = await Promise.all([
    prisma.salesOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { companyName: true, customerNo: true, contactName: true, phone: true, billingAddress1: true, city: true, state: true, postalCode: true } },
        lines: { orderBy: { lineNo: "asc" } },
      },
    }),
    prisma.companySettings.findUnique({ where: { id: "default" } }),
  ]);
  if (!order) notFound();

  const status = order.status as OrderStatus;
  const state = { status, hasInvoice: !!order.invoiceId };
  const mayAct = user.permissions.includes(PERM.SALES_CREATE_INVOICE);
  const can = {
    confirm: mayAct && !actionRefusal(state, "confirm"),
    cancel: mayAct && !actionRefusal(state, "cancel"),
    convert: mayAct && !actionRefusal(state, "convert"),
    reopen: mayAct && !actionRefusal(state, "reopen"),
  };

  const [invoice, stock] = await Promise.all([
    order.invoiceId
      ? prisma.invoice.findUnique({ where: { id: order.invoiceId }, select: { id: true, invoiceNo: true } })
      : null,
    status === "QUOTE" || status === "OPEN"
      ? prisma.product.findMany({
          where: { id: { in: order.lines.map((l) => l.productId) } },
          select: { id: true, quantityOnHand: true, quantityCommitted: true },
        })
      : [],
  ]);

  // For an OPEN order its own reservation is already inside "committed", so
  // add it back before asking whether there is enough for THIS order.
  const own = new Map<string, number>();
  if (status === "OPEN") {
    for (const l of order.lines) {
      if (l.itemType === "INVENTORY") own.set(l.productId, (own.get(l.productId) ?? 0) + num(l.quantity));
    }
  }
  const short = shortages(
    order.lines.map((l) => ({ sku: l.sku, productId: l.productId, isStocked: l.itemType === "INVENTORY", quantity: num(l.quantity) })),
    new Map(stock.map((p) => [p.id, { onHand: num(p.quantityOnHand), committed: num(p.quantityCommitted) - (own.get(p.id) ?? 0) }])),
  );

  const title = slip ? "DELIVERY SLIP" : status === "QUOTE" ? "QUOTE" : "SALES ORDER";
  const expired = isExpired({ status, expiresOn: order.expiresOn }, new Date());

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <PrintTrigger />
      <div className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border px-3 py-2 flex flex-wrap items-center gap-2">
        <SalesOrderActions id={order.id} can={can} />
        <button type="button" className="qb-btn" data-print-button="true">Print / Save as PDF</button>
        {slip ? (
          <Link href={"/dashboard/sales-orders/" + order.id} className="qb-btn">Show order</Link>
        ) : status !== "QUOTE" && status !== "CANCELLED" ? (
          <Link href={"/dashboard/sales-orders/" + order.id + "?slip=1"} className="qb-btn">Delivery slip</Link>
        ) : null}
        {!slip && mayAct && (status === "QUOTE" || status === "OPEN") ? (
          <Link href={"/dashboard/sales-orders/" + order.id + "/edit"} className="qb-btn">Edit</Link>
        ) : null}
        <Link href="/dashboard/sales-orders" className="qb-btn">All orders</Link>
        <span className="text-qb-xs text-qb-inkMuted ml-auto">Status: {status}</span>
      </div>

      <div className="qb-no-print px-3 pt-3 space-y-2 max-w-[8.5in] mx-auto">
        {invoice ? (
          <QbBanner variant="ok" title="Invoiced">
            This order became invoice{" "}
            <Link href={"/dashboard/invoices/" + invoice.id} className="text-qb-blue hover:underline">{invoice.invoiceNo}</Link>.
          </QbBanner>
        ) : null}
        {status === "FULFILLED" && !invoice ? (
          <QbBanner variant="err" title="Marked fulfilled, but no invoice is linked">
            A conversion was interrupted. Choose &ldquo;Reopen / find invoice&rdquo;: if the invoice was created it will be
            linked, otherwise the order reopens. Do not raise a separate invoice by hand first.
          </QbBanner>
        ) : null}
        {expired ? <QbBanner variant="warn" title="This quote has expired">Check prices before confirming it.</QbBanner> : null}
        {short.length > 0 ? (
          <QbBanner variant="warn" title="Not enough free stock">
            {short.map((s) => s.sku + ": wants " + formatQty(s.wanted) + ", " + formatQty(Math.max(0, s.available)) + " free").join("; ")}.
            The order can still be kept as a back-order.
          </QbBanner>
        ) : null}
      </div>

      <div className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[8.5in] min-h-[6in] p-[0.6in] text-qb-ink" style={{ fontFamily: "Tahoma, Verdana, sans-serif" }}>
        <div className="flex justify-between items-start border-b-2 border-qb-ink pb-3">
          <div>
            <div className="text-[22px] font-bold leading-tight">{company?.legalName ?? "Gill Truck Parts"}</div>
            <div className="text-qb-md leading-[16px] pt-1">
              {company?.address1 ? <div>{company.address1}</div> : null}
              <div>{company?.city ? company.city + ", " : ""}{company?.state ?? ""} {company?.postalCode ?? ""}</div>
              {company?.phone ? <div>Phone: {company.phone}</div> : null}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[26px] font-bold tracking-wide">{title}</div>
            <div className="text-qb-md font-qbMono">{order.orderNo}</div>
            <div className="text-qb-md">Date: {order.orderDate.toLocaleDateString("en-US")}</div>
            {status === "QUOTE" && order.expiresOn ? <div className="text-qb-md">Valid until: {order.expiresOn.toLocaleDateString("en-US")}</div> : null}
            {order.poNumber ? <div className="text-qb-md">Your PO: {order.poNumber}</div> : null}
          </div>
        </div>

        {status === "CANCELLED" ? <div className="text-center text-[30px] font-bold text-qb-red py-3 tracking-[0.2em]">CANCELLED</div> : null}

        <div className="pt-4 text-qb-md leading-[16px]">
          <div className="text-qb font-bold uppercase tracking-wide border-b border-qb-line pb-[2px] mb-1 w-1/2">For</div>
          <div className="font-bold">{order.customer.companyName}</div>
          {order.customer.contactName ? <div>{order.customer.contactName}</div> : null}
          {order.customer.billingAddress1 ? <div>{order.customer.billingAddress1}</div> : null}
          <div>{order.customer.city ? order.customer.city + ", " : ""}{order.customer.state ?? ""} {order.customer.postalCode ?? ""}</div>
          <div className="pt-1 text-qb">Account: <span className="font-qbMono">{order.customer.customerNo}</span></div>
        </div>

        <table className="w-full text-qb-md mt-4 border-collapse">
          <thead>
            <tr className="border-b-2 border-qb-ink text-left">
              <th className="py-1">Item</th><th className="py-1">Description</th>
              <th className="py-1 text-right">Qty</th>
              {slip ? <th className="py-1 text-right">Received</th> : (
                <><th className="py-1 text-right">Price</th><th className="py-1 text-right">Amount</th></>
              )}
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.id} className="border-b border-qb-line">
                <td className="py-1 font-qbMono">{l.sku}</td>
                <td className="py-1">{l.description}</td>
                <td className="py-1 text-right font-qbMono">{formatQty(num(l.quantity))} {l.unitOfMeasure}</td>
                {slip ? <td className="py-1 text-right">______</td> : (
                  <>
                    <td className="py-1 text-right font-qbMono">{formatMoney(l.rate)}</td>
                    <td className="py-1 text-right font-qbMono">{formatMoney(l.amount)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
          {slip ? null : (
            <tfoot>
              <tr>
                <td colSpan={4} className="pt-2 text-right font-bold">Subtotal</td>
                <td className="pt-2 text-right font-qbMono font-bold">{formatMoney(order.subtotal)}</td>
              </tr>
            </tfoot>
          )}
        </table>

        {slip ? (
          <div className="grid grid-cols-2 gap-8 pt-10 text-qb-md">
            <div className="border-t border-qb-ink pt-1">Received by (name and signature)</div>
            <div className="border-t border-qb-ink pt-1">Date</div>
          </div>
        ) : null}
        <p className={"text-qb pt-4" + (slip ? " hidden" : "")}>
          Tax and any refundable core deposits are added on the invoice.
          {status === "QUOTE" ? " Prices are held until the date above and stock is not reserved until the quote is confirmed." : ""}
        </p>
        {order.memo ? <p className="text-qb pt-2">{order.memo}</p> : null}
      </div>
    </div>
  );
}
