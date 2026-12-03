import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { priceHistory } from "@/lib/report-math";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconBox } from "@/components/qb/icons";

export const metadata = { title: "Price History" };

const LABEL = { standardPrice: "Standard price", minimumPrice: "Minimum price", standardCost: "Standard cost" } as const;

/**
 * Price history for one item (PRC), read from the audit trail: every change
 * to the standard price and the minimum price, with its effective date and
 * who made it. Cost changes appear only for a role holding
 * inventory.view_cost; for anyone else they are removed in priceHistory()
 * before the page is built.
 *
 * It shows changes made through the item form. A part's first price (set
 * when it was created or imported) is its starting point, shown as "current"
 * when nothing has changed since.
 */
export default async function PriceHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.INVENTORY_VIEW)) {
    return (
      <QbWindow icon={<IconBox />} title="Price History">
        <div className="p-3"><QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot view inventory.</QbBanner></div>
      </QbWindow>
    );
  }
  const canViewCost = user.permissions.includes(PERM.INVENTORY_VIEW_COST);

  const { id } = await params;
  const [product, logs] = await Promise.all([
    prisma.product.findUnique({
      where: { id },
      select: { id: true, sku: true, description: true, standardPrice: true, minimumPrice: true, createdAt: true },
    }),
    prisma.auditLog.findMany({
      where: { entity: "Product", entityId: id, action: "UPDATE" },
      orderBy: { createdAt: "desc" },
      take: 1000,
      select: { createdAt: true, userLabel: true, changes: true },
    }),
  ]);
  if (!product) notFound();

  const changes = priceHistory(logs, canViewCost);

  return (
    <QbWindow
      icon={<IconBox />}
      title="Price History"
      subtitle={"— " + product.sku + " " + product.description}
      toolbar={<Link href={"/dashboard/items/" + product.id} className="qb-btn qb-btn-on-title qb-btn-sm">Back to item</Link>}
      bodyClassName="bg-white"
    >
      <div className="p-3 space-y-3 max-w-[760px]">
        <div className="grid grid-cols-3 gap-3 text-qb">
          <div>Current standard price<div className="font-qbMono text-[18px]">{formatMoney(product.standardPrice)}</div></div>
          <div>Current minimum price<div className="font-qbMono text-[18px]">{formatMoney(product.minimumPrice)}</div></div>
          <div>On file since<div className="font-qbMono text-[18px]">{product.createdAt.toLocaleDateString("en-US")}</div></div>
        </div>

        {changes.length === 0 ? (
          <QbEmpty>No price changes have been recorded for this item since it was created.</QbEmpty>
        ) : (
          <table className="qb-table w-full">
            <thead>
              <tr><th className="text-left">Effective</th><th className="text-left">Price</th><th className="text-right">From</th><th className="text-right">To</th><th className="text-right">Change</th><th className="text-left">Changed by</th></tr>
            </thead>
            <tbody>
              {changes.map((c, i) => {
                const delta = c.from !== null && c.to !== null ? c.to - c.from : null;
                const pct = delta !== null && c.from ? (delta / c.from) * 100 : null;
                return (
                  <tr key={i}>
                    <td>{c.date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</td>
                    <td>{LABEL[c.field]}</td>
                    <td className="text-right font-qbMono">{c.from === null ? "—" : formatMoney(c.from)}</td>
                    <td className="text-right font-qbMono">{c.to === null ? "—" : formatMoney(c.to)}</td>
                    <td className="text-right font-qbMono">
                      {delta === null ? "—" : (delta > 0 ? "+" : "") + formatMoney(delta) + (pct !== null ? " (" + (pct > 0 ? "+" : "") + pct.toFixed(1) + "%)" : "")}
                    </td>
                    <td>{c.by}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="text-qb-xs text-qb-inkMuted">
          A change takes effect from the moment it is saved. Invoices already issued keep the price they were issued at.
        </p>
      </div>
    </QbWindow>
  );
}
