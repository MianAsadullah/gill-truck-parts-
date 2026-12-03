import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { isExpired, type OrderStatus } from "@/lib/sales-order";
import { QbWindow, QbBanner, QbEmpty, QbButton } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Quotes & Sales Orders" };

const FILTERS = [
  { key: "active", label: "Pending" },
  { key: "QUOTE", label: "Quotes" },
  { key: "OPEN", label: "Open orders" },
  { key: "FULFILLED", label: "Fulfilled" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;

/** Quotes and sales orders: pending by default, since those are the ones holding stock or awaiting an answer. */
export default async function SalesOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconDoc />} title="Quotes & Sales Orders">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot view sales.</QbBanner>
        </div>
      </QbWindow>
    );
  }

  const requested = (await searchParams).status ?? "active";
  const filter = FILTERS.some((f) => f.key === requested) ? requested : "active";
  const orders = await prisma.salesOrder.findMany({
    where: filter === "active" ? { status: { in: ["QUOTE", "OPEN"] } } : { status: filter as OrderStatus },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      id: true, orderNo: true, status: true, orderDate: true, expiresOn: true, subtotal: true, invoiceId: true,
      createdByName: true, customer: { select: { companyName: true } }, _count: { select: { lines: true } },
    },
  });
  const now = new Date();

  return (
    <QbWindow
      icon={<IconDoc />}
      title="Quotes & Sales Orders"
      subtitle={"— " + orders.length + " shown"}
      toolbar={
        user.permissions.includes(PERM.SALES_CREATE_INVOICE) ? (
          <Link href="/dashboard/sales-orders/new"><QbButton size="sm" variant="primary">New Quote / Order</QbButton></Link>
        ) : undefined
      }
      bodyClassName="bg-white"
    >
      <div className="flex gap-1 p-2 border-b border-qb-border bg-qb-chrome">
        {FILTERS.map((f) => (
          <Link key={f.key} href={"/dashboard/sales-orders?status=" + f.key} className={cn("qb-btn qb-btn-sm", filter === f.key && "qb-btn-primary")}>
            {f.label}
          </Link>
        ))}
      </div>
      {orders.length === 0 ? (
        <div className="p-3"><QbEmpty>Nothing here.</QbEmpty></div>
      ) : (
        <table className="qb-table w-full">
          <thead>
            <tr>
              <th className="text-left">No.</th><th className="text-left">Date</th><th className="text-left">Customer</th>
              <th className="text-left">Status</th><th className="text-right">Lines</th><th className="text-right">Subtotal</th>
              <th className="text-left">By</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const status = o.status as OrderStatus;
              const note =
                status === "FULFILLED" && !o.invoiceId ? " — no invoice linked"
                  : isExpired({ status, expiresOn: o.expiresOn }, now) ? " — expired" : "";
              return (
                <tr key={o.id}>
                  <td className="font-qbMono"><Link href={"/dashboard/sales-orders/" + o.id} className="text-qb-blue hover:underline">{o.orderNo}</Link></td>
                  <td>{o.orderDate.toLocaleDateString("en-US")}</td>
                  <td>{o.customer.companyName}</td>
                  <td className={note ? "text-qb-red font-bold" : undefined}>{status}{note}</td>
                  <td className="text-right font-qbMono">{o._count.lines}</td>
                  <td className="text-right font-qbMono">{formatMoney(o.subtotal)}</td>
                  <td>{o.createdByName}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </QbWindow>
  );
}
