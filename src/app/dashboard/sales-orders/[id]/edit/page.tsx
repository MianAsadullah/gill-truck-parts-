import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { isoDay } from "@/lib/sales-order-invoice";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { SalesOrderForm } from "@/components/sales/SalesOrderForm";

export const metadata = { title: "Edit Quote / Sales Order" };

/** Edit a quote or open order. The saved prices are shown so an edit keeps them unless changed. */
export default async function EditSalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const { id } = await params;
  if (!user.permissions.includes(PERM.SALES_CREATE_INVOICE)) redirect("/dashboard/sales-orders/" + id);

  const order = await prisma.salesOrder.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, customerNo: true, companyName: true } },
      lines: { orderBy: { lineNo: "asc" } },
    },
  });
  if (!order) notFound();

  if (order.status !== "QUOTE" && order.status !== "OPEN") {
    return (
      <QbWindow icon={<IconDoc />} title={"Edit " + order.orderNo}>
        <div className="p-3">
          <QbBanner variant="err" title="This order can no longer be edited">
            Only a quote or an open order can be changed. This one is {order.status.toLowerCase()}.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  return (
    <QbWindow icon={<IconDoc />} title={"Edit " + order.orderNo} subtitle={"— " + order.customer.companyName} bodyClassName="bg-qb-chrome">
      <SalesOrderForm
        initial={{
          id: order.id,
          orderNo: order.orderNo,
          isQuote: order.status === "QUOTE",
          customer: order.customer,
          expiresOn: order.expiresOn ? isoDay(order.expiresOn) : "",
          poNumber: order.poNumber ?? "",
          memo: order.memo ?? "",
          lines: order.lines.map((l) => ({ sku: l.sku, quantity: String(num(l.quantity)), rate: String(num(l.rate)) })),
        }}
      />
    </QbWindow>
  );
}
