import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatPercent, formatQty, num, sumMoney } from "@/lib/money";
import { bucketSales, chooseGrain, daysInclusive, niceCeiling, MAX_RANGE_DAYS } from "@/lib/sales-trend";
import { isoDay } from "@/lib/sales-order-invoice";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbInput } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";

export const metadata = { title: "Sales Trend & Price Overrides" };

function parseDay(v: string | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Sales Trend & Price Overrides (REP).
 *
 * Two things an owner asks together: how much are we selling, and how much
 * of it went out below the floor. The graph is sales before tax by invoice
 * date, voids and drafts excluded; credit memos are not netted off, so this
 * is gross sales, as the note under the chart says.
 *
 * The override section is managers-only (pricing.approve_override). It shows
 * prices and concessions against the MINIMUM price, never cost, so nothing
 * here opens a path to margin for a role that may not see it.
 */
export default async function SalesTrendPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.REPORTS_VIEW_SALES)) {
    return (
      <QbWindow icon={<IconReport />} title="Sales Trend">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">Your role ({user.roleName}) cannot run sales reports.</QbBanner>
        </div>
      </QbWindow>
    );
  }
  const showOverrides = user.permissions.includes(PERM.PRICING_APPROVE_OVERRIDE);

  const params = await searchParams;
  const today = new Date();
  const to = parseDay(params.to) ?? new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const from = parseDay(params.from) ?? new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29);
  const rangeError =
    to < from ? "The start date is after the end date."
      : daysInclusive(from, to) > MAX_RANGE_DAYS ? "Choose a range of " + MAX_RANGE_DAYS + " days or less."
        : null;

  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
  const [invoices, overrides] = rangeError
    ? [[], []]
    : await Promise.all([
        prisma.invoice.findMany({
          where: { status: { notIn: ["VOID", "DRAFT"] }, invoiceDate: { gte: from, lt: end } },
          select: { invoiceDate: true, subtotal: true, discountTotal: true },
        }),
        showOverrides
          ? prisma.priceOverride.findMany({
              where: { createdAt: { gte: from, lt: end } },
              orderBy: { createdAt: "desc" },
              take: 500,
              select: {
                id: true, createdAt: true, sku: true, minimumPrice: true, approvedPrice: true, quantity: true,
                concessionAmount: true, discountPct: true, reason: true,
                invoice: { select: { id: true, invoiceNo: true } },
                requestedBy: { select: { employeeCode: true } },
                approvedBy: { select: { employeeCode: true } },
              },
            })
          : [],
      ]);

  const grain = chooseGrain(from, to);
  const buckets = rangeError
    ? []
    : bucketSales(invoices.map((i) => ({ date: i.invoiceDate, amount: num(i.subtotal) })), from, to, grain);
  const total = sumMoney(buckets.map((b) => b.total));
  const count = buckets.reduce((a, b) => a + b.count, 0);
  const discounts = sumMoney(invoices.map((i) => i.discountTotal));
  const conceded = sumMoney(overrides.map((o) => o.concessionAmount));

  // Chart geometry (SVG user units).
  const W = 820, H = 240, L = 56, R = 8, T = 10, B = 26;
  const top = niceCeiling(Math.max(0, ...buckets.map((b) => b.total)));
  const slot = buckets.length ? (W - L - R) / buckets.length : 0;
  const barW = Math.max(1, Math.min(18, slot * 0.7));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 12));

  return (
    <QbWindow
      icon={<IconReport />}
      title="Sales Trend & Price Overrides"
      subtitle={"— " + from.toLocaleDateString("en-US") + " to " + to.toLocaleDateString("en-US")}
      bodyClassName="bg-white"
    >
      <form method="get" className="qb-no-print flex flex-wrap items-end gap-2 p-2 border-b border-qb-border bg-qb-chrome">
        <label className="text-qb-xs flex flex-col">From<QbInput type="date" name="from" defaultValue={isoDay(from)} /></label>
        <label className="text-qb-xs flex flex-col">To<QbInput type="date" name="to" defaultValue={isoDay(to)} /></label>
        <QbButton type="submit" size="sm" variant="primary">Run</QbButton>
        <Link href="/dashboard/reports" className="qb-btn qb-btn-sm">All reports</Link>
      </form>

      <div className="p-3 space-y-4 max-w-[900px]">
        {rangeError ? <QbBanner variant="err" title="Check the dates">{rangeError}</QbBanner> : null}

        <div className="grid grid-cols-4 gap-3 text-qb">
          <div>Sales before tax<div className="font-qbMono text-[18px]">{formatMoney(total)}</div></div>
          <div>Invoices<div className="font-qbMono text-[18px]">{count}</div></div>
          <div>Average invoice<div className="font-qbMono text-[18px]">{formatMoney(count ? total / count : 0)}</div></div>
          <div>Discounts given<div className="font-qbMono text-[18px]">{formatMoney(discounts)}</div></div>
        </div>

        {buckets.length === 0 || total === 0 ? (
          <QbEmpty>No sales in this period.</QbEmpty>
        ) : (
          <figure>
            <svg viewBox={"0 0 " + W + " " + H} className="w-full h-auto" role="img"
              aria-label={"Sales before tax per " + grain + ", " + formatMoney(total) + " in total"}>
              {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                <g key={f}>
                  <line x1={L} x2={W - R} y1={y(top * f)} y2={y(top * f)} stroke="#E8EDF4" strokeWidth={1} />
                  <text x={L - 6} y={y(top * f) + 3} textAnchor="end" fontSize={10} fill="#555">
                    {formatMoney(top * f).replace(/\.00$/, "")}
                  </text>
                </g>
              ))}
              {buckets.map((b, i) => {
                const cx = L + slot * i + slot / 2;
                const h = Math.max(b.total > 0 ? 1 : 0, y(0) - y(b.total));
                return (
                  <g key={i}>
                    <title>{b.label + ": " + formatMoney(b.total) + " from " + b.count + " invoice" + (b.count === 1 ? "" : "s")}</title>
                    {/* full-height hit area so thin and empty bars are still hoverable */}
                    <rect x={L + slot * i} y={T} width={slot} height={H - T - B} fill="transparent" />
                    <rect x={cx - barW / 2} y={y(0) - h} width={barW} height={h} rx={Math.min(3, barW / 2)} fill="#2563EB" />
                    {i % labelEvery === 0 ? (
                      <text x={cx} y={H - 9} textAnchor="middle" fontSize={10} fill="#555">{b.label}</text>
                    ) : null}
                  </g>
                );
              })}
              <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#888" strokeWidth={1} />
            </svg>
            <figcaption className="text-qb-xs text-qb-inkMuted">
              Sales before tax by invoice date, per {grain}. Voided and draft invoices are left out. Credit memos are not
              subtracted, so this is gross sales. Hover a bar for its figure, or use the table below.
            </figcaption>
          </figure>
        )}

        {buckets.length > 0 && total > 0 ? (
          <details>
            <summary className="text-qb cursor-pointer">Show the figures as a table</summary>
            <table className="qb-table w-full mt-1">
              <thead><tr><th className="text-left">{grain === "week" ? "Week starting" : "Day"}</th><th className="text-right">Invoices</th><th className="text-right">Sales before tax</th></tr></thead>
              <tbody>
                {buckets.map((b, i) => (
                  <tr key={i}>
                    <td>{b.start.toLocaleDateString("en-US")}</td>
                    <td className="text-right font-qbMono">{b.count}</td>
                    <td className="text-right font-qbMono">{formatMoney(b.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}

        {showOverrides ? (
          <section>
            <h2 className="text-qb font-bold border-b border-qb-border pb-1 mb-1">
              Sales below minimum price — {overrides.length} approved, {formatMoney(conceded)} conceded
            </h2>
            {overrides.length === 0 ? (
              <QbEmpty>No below-minimum sales were approved in this period.</QbEmpty>
            ) : (
              <table className="qb-table w-full">
                <thead>
                  <tr>
                    <th className="text-left">Date</th><th className="text-left">Invoice</th><th className="text-left">SKU</th>
                    <th className="text-right">Minimum</th><th className="text-right">Sold at</th><th className="text-right">Qty</th>
                    <th className="text-right">Below</th><th className="text-right">Conceded</th>
                    <th className="text-left">Asked</th><th className="text-left">Approved</th><th className="text-left">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {overrides.map((o) => (
                    <tr key={o.id}>
                      <td>{o.createdAt.toLocaleDateString("en-US")}</td>
                      <td className="font-qbMono">
                        {o.invoice ? <Link href={"/dashboard/invoices/" + o.invoice.id} className="text-qb-blue hover:underline">{o.invoice.invoiceNo}</Link> : "—"}
                      </td>
                      <td className="font-qbMono">{o.sku}</td>
                      <td className="text-right font-qbMono">{formatMoney(o.minimumPrice)}</td>
                      <td className="text-right font-qbMono">{formatMoney(o.approvedPrice)}</td>
                      <td className="text-right font-qbMono">{formatQty(num(o.quantity))}</td>
                      <td className="text-right font-qbMono">{formatPercent(num(o.discountPct))}</td>
                      <td className="text-right font-qbMono">{formatMoney(o.concessionAmount)}</td>
                      <td>{o.requestedBy.employeeCode}</td>
                      <td>{o.approvedBy.employeeCode}</td>
                      <td>{o.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {overrides.length === 500 ? <p className="text-qb-xs pt-1">Showing the latest 500. Narrow the dates to see earlier ones.</p> : null}
          </section>
        ) : null}
      </div>
    </QbWindow>
  );
}
