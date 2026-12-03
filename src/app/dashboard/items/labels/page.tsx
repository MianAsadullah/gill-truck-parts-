import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { code128Svg, isCode128Printable } from "@/lib/code128";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconBox } from "@/components/qb/icons";
import { PrintTrigger } from "../../invoices/[id]/print/PrintTrigger";

export const metadata = { title: "Print Labels" };

/**
 * Part and shelf labels (BAR).
 *
 * Two label kinds, chosen with ?kind=:
 *   part  - one label per part: barcode, SKU, description, selling price
 *   shelf - one label per distinct bin location, barcoded with the bin code
 *
 * The sheet is laid out at Avery 5160 geometry (3 across, 2-5/8" x 1") so it
 * works on ordinary laser label stock, and prints through the browser so a
 * thermal label printer works through its normal driver too. That is also why
 * there is no hardware integration here: the printer model is still an open
 * decision, and the browser print path is the one that works for all of them.
 *
 * Like the item list, this page selects no cost columns for anybody. A label
 * is a physical object that ends up on a shelf in view of customers.
 */
export default async function LabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; q?: string; copies?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.INVENTORY_VIEW)) {
    return (
      <QbWindow icon={<IconBox />} title="Print Labels">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view inventory.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const kind = params.kind === "shelf" ? "shelf" : "part";
  const q = (params.q ?? "").trim();
  const copies = Math.min(Math.max(parseInt(params.copies ?? "1", 10) || 1, 1), 20);

  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      type: kind === "shelf" ? undefined : { in: ["INVENTORY", "NON_INVENTORY"] },
      ...(kind === "shelf" ? { binLocation: { not: null } } : {}),
      ...(q
        ? {
            OR: [
              { sku: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
              { binLocation: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: kind === "shelf" ? { binLocation: "asc" } : { sku: "asc" },
    take: 300,
    select: {
      id: true,
      sku: true,
      description: true,
      barcode: true,
      binLocation: true,
      standardPrice: true,
    },
  });

  type Label = { key: string; code: string; line1: string; line2: string; price: string | null };
  const labels: Label[] = [];

  if (kind === "part") {
    for (const p of products) {
      labels.push({
        key: p.id,
        code: p.barcode || p.sku,
        line1: p.sku,
        line2: p.description,
        price: formatMoney(p.standardPrice),
      });
    }
  } else {
    const seen = new Set<string>();
    for (const p of products) {
      const bin = (p.binLocation ?? "").trim();
      if (!bin || seen.has(bin.toLowerCase())) continue;
      seen.add(bin.toLowerCase());
      labels.push({ key: bin, code: bin, line1: bin, line2: "Shelf / bin", price: null });
    }
  }

  const unprintable = labels.filter((l) => !isCode128Printable(l.code));
  const printable = labels.filter((l) => isCode128Printable(l.code));
  const sheet = printable.flatMap((l) =>
    Array.from({ length: copies }, (_, i) => ({ ...l, key: `${l.key}-${i}` })),
  );

  return (
    <div className="bg-[#808080] min-h-full overflow-auto">
      <PrintTrigger />

      <div
        className="qb-no-print sticky top-0 z-10 bg-qb-chrome border-b border-qb-border
                   px-3 py-2 flex flex-wrap items-center gap-2"
      >
        <form className="flex flex-wrap items-center gap-2" method="get">
          <select name="kind" defaultValue={kind} className="qb-input">
            <option value="part">Part labels</option>
            <option value="shelf">Shelf / bin labels</option>
          </select>
          <input
            name="q"
            defaultValue={q}
            placeholder="Filter by SKU, description or bin"
            className="qb-input w-[240px]"
          />
          <label className="text-qb-xs flex items-center gap-1">
            Copies
            <input
              name="copies"
              type="number"
              min={1}
              max={20}
              defaultValue={copies}
              className="qb-input w-[56px]"
            />
          </label>
          <button type="submit" className="qb-btn">Show</button>
        </form>
        <button type="button" className="qb-btn" data-print-button="true">
          Print labels ({sheet.length})
        </button>
        <Link href="/dashboard/items" className="qb-btn">Back to Item List</Link>
      </div>

      {unprintable.length > 0 ? (
        <div className="qb-no-print p-3">
          <QbBanner variant="warn" title="Some labels were left out">
            {unprintable.length} item(s) have a barcode or SKU with characters a Code 128
            barcode cannot carry, so no label was made for them rather than printing one
            that scans as something else: {unprintable.slice(0, 5).map((l) => l.line1).join(", ")}
            {unprintable.length > 5 ? "…" : ""}
          </QbBanner>
        </div>
      ) : null}

      {sheet.length === 0 ? (
        <div className="p-3">
          <QbEmpty>No labels match. Adjust the filter above.</QbEmpty>
        </div>
      ) : (
        <div
          className="qb-print-sheet bg-white mx-auto my-4 shadow-qb-window w-[8.5in] p-[0.5in]
                     grid grid-cols-3 content-start"
          style={{ fontFamily: "Tahoma, Verdana, sans-serif", gridAutoRows: "1in" }}
        >
          {sheet.map((l) => (
            <div
              key={l.key}
              className="px-[0.1in] py-[0.05in] overflow-hidden flex flex-col justify-between
                         border border-dashed border-qb-border print:border-transparent"
              style={{ breakInside: "avoid" }}
            >
              <div className="flex justify-between gap-1 leading-tight">
                <span className="text-[10px] font-bold truncate">{l.line1}</span>
                {l.price ? <span className="text-[10px] font-bold">{l.price}</span> : null}
              </div>
              <div className="text-[8px] truncate leading-tight">{l.line2}</div>
              <div
                className="h-[0.42in] [&>svg]:h-full [&>svg]:w-full"
                // Generated by code128Svg from printable ASCII only; the
                // aria-label text is stripped of markup characters there.
                dangerouslySetInnerHTML={{
                  __html: code128Svg(l.code, { moduleWidth: 1, height: 40, quietZone: 6 }),
                }}
              />
              <div className="text-[8px] text-center font-qbMono leading-tight">{l.code}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
