import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num, sumMoney } from "@/lib/money";
import { rollUpOpenOrders } from "@/lib/report-math";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";
import { ExportCsvButton } from "@/components/reports/ExportCsvButton";
import { cn } from "@/lib/cn";

export const metadata = { title: "Pending Sales & Open Orders" };

/**
 * Pending Sales & Open Orders (REP): what has been quoted or promised but
 * not yet invoiced, rolled up by customer or by item. Quotes are pending
 * sales; open orders are the ones holding stock. Selling prices only.
 */
export default async function OpenOrdersReport({
  searchParams,
}: {
  searchParams: Promise<{ by?: string; include?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.REPORTS_VIEW_SALES)) {
    return (
      <QbWindow icon={<IconReport />} title="Pending Sales & Open Orders">
        <div className="p-3"><QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot run sales reports.</QbBanner></div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const by = params.by === "item" ? "item" : "customer";
  const include = params.include === "orders" ? "orders" : params.include === "quotes" ? "quotes" : "all";
  const statuses = include === "orders" ? (["OPEN"] as const) : include === "quotes" ? (["QUOTE"] as const) : (["QUOTE", "OPEN"] as const);

  const orders = await prisma.salesOrder.findMany({
    where: { status: { in: [...statuses] } },
    orderBy: { orderDate: "asc" },
    take: 2000,
    select: {
      id: true, orderNo: true, status: true, orderDate: true, subtotal: true,
      customer: { select: { id: true, companyName: true } },
      lines: { select: { productId: true, sku: true, description: true, quantity: true, amount: true } },
    },
  });

  const groups = rollUpOpenOrders(
    orders.flatMap((o) =>
      o.lines.map((l) => ({
        key: by === "item" ? l.productId : o.customer.id,
        label: by === "item" ? l.sku + " — " + l.description : o.customer.companyName,
        quantity: num(l.quantity),
        amount: num(l.amount),
        orderNo: o.orderNo,
      })),
    ),
  );
  const total = sumMoney(groups.map((g) => g.amount));
  const link = (b: string, i: string) => "/dashboard/reports/open-orders?by=" + b + "&include=" + i;

  return (
    <QbWindow icon={<IconReport />} title="Pending Sales & Open Orders" subtitle={"— " + orders.length + " document(s), " + formatMoney(total)} bodyClassName="bg-white">
      <div className="qb-no-print flex flex-wrap items-center gap-1 p-2 border-b border-qb-border bg-qb-chrome">
        <span className="text-qb-xs pr-1">Group by</span>
        <Link href={link("customer", include)} className={cn("qb-btn qb-btn-sm", by === "customer" && "qb-btn-primary")}>Customer</Link>
        <Link href={link("item", include)} className={cn("qb-btn qb-btn-sm", by === "item" && "qb-btn-primary")}>Item</Link>
        <span className="text-qb-xs pl-3 pr-1">Show</span>
        <Link href={link(by, "all")} className={cn("qb-btn qb-btn-sm", include === "all" && "qb-btn-primary")}>Quotes and orders</Link>
        <Link href={link(by, "quotes")} className={cn("qb-btn qb-btn-sm", include === "quotes" && "qb-btn-primary")}>Quotes only</Link>
        <Link href={link(by, "orders")} className={cn("qb-btn qb-btn-sm", include === "orders" && "qb-btn-primary")}>Open orders only</Link>
        <span className="ml-auto flex items-center gap-2">
          {user.permissions.includes(PERM.REPORTS_EXPORT) ? (
            <ExportCsvButton
              report={"Open orders by " + by}
              fileName={"open-orders-by-" + by + ".csv"}
              headers={[by === "item" ? "Item" : "Customer", "Documents", "Quantity", "Value before tax"]}
              rows={groups.map((g) => [g.label, g.orders, g.quantity, g.amount])}
            />
          ) : null}
          <Link href="/dashboard/reports" className="qb-btn qb-btn-sm">All reports</Link>
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="p-3"><QbEmpty>Nothing is pending.</QbEmpty></div>
      ) : (
        <table className="qb-table w-full">
          <thead>
            <tr>
              <th className="text-left">{by === "item" ? "Item" : "Customer"}</th>
              <th className="text-right">Documents</th><th className="text-right">Quantity</th><th className="text-right">Value before tax</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.key}>
                <td>{g.label}</td>
                <td className="text-right font-qbMono">{g.orders}</td>
                <td className="text-right font-qbMono">{formatQty(g.quantity)}</td>
                <td className="text-right font-qbMono">{formatMoney(g.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold"><td colSpan={3} className="text-right">Total</td><td className="text-right font-qbMono">{formatMoney(total)}</td></tr>
          </tfoot>
        </table>
      )}

      {orders.length > 0 ? (
        <div className="p-2">
          <div className="text-qb font-bold pb-1">Documents</div>
          <table className="qb-table w-full">
            <thead><tr><th className="text-left">No.</th><th className="text-left">Type</th><th className="text-left">Date</th><th className="text-left">Customer</th><th className="text-right">Value</th></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="font-qbMono"><Link href={"/dashboard/sales-orders/" + o.id} className="text-qb-blue hover:underline">{o.orderNo}</Link></td>
                  <td>{o.status === "QUOTE" ? "Quote" : "Order"}</td>
                  <td>{o.orderDate.toLocaleDateString("en-US")}</td>
                  <td>{o.customer.companyName}</td>
                  <td className="text-right font-qbMono">{formatMoney(o.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {orders.length === 2000 ? <p className="text-qb-xs pt-1">Showing the oldest 2,000 documents.</p> : null}
        </div>
      ) : null}
    </QbWindow>
  );
}
