import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num } from "@/lib/money";
import { movers } from "@/lib/report-math";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";
import { ExportCsvButton } from "@/components/reports/ExportCsvButton";
import { cn } from "@/lib/cn";

export const metadata = { title: "Top & Slow Movers" };

const PERIODS = [30, 90, 180, 365] as const;
const SHOWN = 50;

/**
 * Top & Slow Movers (REP).
 *
 * Top: stocked parts by sales value in the period. Slow: parts with stock on
 * the shelf that sold nothing, or hold more than a year of cover at the
 * period's rate. Units and selling value only — no cost column is selected,
 * so the page is safe for any role with sales reports.
 */
export default async function MoversReport({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.REPORTS_VIEW_SALES)) {
    return (
      <QbWindow icon={<IconReport />} title="Top & Slow Movers">
        <div className="p-3"><QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot run sales reports.</QbBanner></div>
      </QbWindow>
    );
  }

  const requested = Number((await searchParams).days);
  const days = (PERIODS as readonly number[]).includes(requested) ? requested : 90;
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - days);

  const [parts, sold] = await Promise.all([
    prisma.product.findMany({
      where: { type: "INVENTORY", isActive: true },
      select: { id: true, sku: true, description: true, quantityOnHand: true },
    }),
    prisma.invoiceLine.groupBy({
      by: ["productId"],
      where: {
        productId: { not: null },
        itemType: "INVENTORY",
        invoice: { status: { notIn: ["VOID", "DRAFT"] }, invoiceDate: { gte: since } },
      },
      _sum: { quantity: true, amount: true },
    }),
  ]);

  const { top, slow } = movers(
    parts.map((p) => ({ productId: p.id, sku: p.sku, description: p.description, onHand: num(p.quantityOnHand) })),
    sold.flatMap((s) => (s.productId ? [{ productId: s.productId, quantity: num(s._sum.quantity), amount: num(s._sum.amount) }] : [])),
    days,
  );
  const canExport = user.permissions.includes(PERM.REPORTS_EXPORT);
  const cover = (d: number | null) => (d === null ? "—" : d > 999 ? "999+" : String(d));

  return (
    <QbWindow icon={<IconReport />} title="Top & Slow Movers" subtitle={"— last " + days + " days"} bodyClassName="bg-white">
      <div className="qb-no-print flex flex-wrap items-center gap-1 p-2 border-b border-qb-border bg-qb-chrome">
        <span className="text-qb-xs pr-1">Period</span>
        {PERIODS.map((p) => (
          <Link key={p} href={"/dashboard/reports/movers?days=" + p} className={cn("qb-btn qb-btn-sm", days === p && "qb-btn-primary")}>{p} days</Link>
        ))}
        <Link href="/dashboard/reports" className="qb-btn qb-btn-sm ml-auto">All reports</Link>
      </div>

      <div className="p-2 grid gap-4 lg:grid-cols-2 items-start">
        <section>
          <div className="flex items-center gap-2 pb-1">
            <h2 className="text-qb font-bold">Top movers ({top.length} parts sold)</h2>
            {canExport ? (
              <ExportCsvButton report={"Top movers " + days + "d"} fileName={"top-movers-" + days + "d.csv"}
                headers={["SKU", "Description", "Units sold", "Sales value", "On hand", "Days of stock"]}
                rows={top.map((r) => [r.sku, r.description, r.unitsSold, r.revenue, r.onHand, r.daysOfStock])} />
            ) : null}
          </div>
          {top.length === 0 ? <QbEmpty>No stocked parts were sold in this period.</QbEmpty> : (
            <table className="qb-table w-full">
              <thead><tr><th className="text-left">SKU</th><th className="text-left">Description</th><th className="text-right">Units</th><th className="text-right">Sales</th><th className="text-right">On hand</th><th className="text-right">Days of stock</th></tr></thead>
              <tbody>
                {top.slice(0, SHOWN).map((r) => (
                  <tr key={r.productId}>
                    <td className="font-qbMono"><Link href={"/dashboard/items/" + r.productId} className="text-qb-blue hover:underline">{r.sku}</Link></td>
                    <td>{r.description}</td>
                    <td className="text-right font-qbMono">{formatQty(r.unitsSold)}</td>
                    <td className="text-right font-qbMono">{formatMoney(r.revenue)}</td>
                    <td className="text-right font-qbMono">{formatQty(r.onHand)}</td>
                    <td className={cn("text-right font-qbMono", r.daysOfStock !== null && r.daysOfStock < 14 && "text-qb-red font-bold")}>{cover(r.daysOfStock)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {top.length > SHOWN ? <p className="text-qb-xs pt-1">Showing the top {SHOWN}. Export for all {top.length}.</p> : null}
        </section>

        <section>
          <div className="flex items-center gap-2 pb-1">
            <h2 className="text-qb font-bold">Slow movers ({slow.length} parts)</h2>
            {canExport ? (
              <ExportCsvButton report={"Slow movers " + days + "d"} fileName={"slow-movers-" + days + "d.csv"}
                headers={["SKU", "Description", "On hand", "Units sold", "Days of stock"]}
                rows={slow.map((r) => [r.sku, r.description, r.onHand, r.unitsSold, r.daysOfStock])} />
            ) : null}
          </div>
          {slow.length === 0 ? <QbEmpty>Nothing in stock is slow-moving in this period.</QbEmpty> : (
            <table className="qb-table w-full">
              <thead><tr><th className="text-left">SKU</th><th className="text-left">Description</th><th className="text-right">On hand</th><th className="text-right">Units sold</th><th className="text-right">Days of stock</th></tr></thead>
              <tbody>
                {slow.slice(0, SHOWN).map((r) => (
                  <tr key={r.productId}>
                    <td className="font-qbMono"><Link href={"/dashboard/items/" + r.productId} className="text-qb-blue hover:underline">{r.sku}</Link></td>
                    <td>{r.description}</td>
                    <td className="text-right font-qbMono">{formatQty(r.onHand)}</td>
                    <td className="text-right font-qbMono">{formatQty(r.unitsSold)}</td>
                    <td className="text-right font-qbMono">{r.unitsSold > 0 ? cover(r.daysOfStock) : "no sales"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {slow.length > SHOWN ? <p className="text-qb-xs pt-1">Showing {SHOWN}. Export for all {slow.length}.</p> : null}
        </section>
      </div>
      <p className="px-2 pb-2 text-qb-xs text-qb-inkMuted">
        &ldquo;Days of stock&rdquo; is how long the quantity on hand lasts at this period&rsquo;s selling rate; under 14 days is shown in red.
        Slow means stock on hand with no sales in the period, or more than a year of cover. Returns are not subtracted.
      </p>
    </QbWindow>
  );
}
