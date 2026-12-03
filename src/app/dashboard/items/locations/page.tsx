import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatQty, num } from "@/lib/money";
import { locationBreakdown } from "@/lib/stock-locations";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconBox } from "@/components/qb/icons";
import { TransferForm } from "@/components/items/TransferForm";

export const metadata = { title: "Stock by Location" };

/**
 * Stock by Location (WHS).
 *
 * Shows each part's total split across locations, the transfer form, and the
 * recent transfer history. Quantities only: no cost column is selected, so
 * the page is safe for any role that may view inventory.
 *
 * The list is limited to parts that match the search or that hold stock away
 * from the default location; listing every part with "all at Main" would be
 * the Item List again with extra columns.
 */
export default async function StockByLocationPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.INVENTORY_VIEW)) {
    return (
      <QbWindow icon={<IconBox />} title="Stock by Location">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view inventory.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const q = ((await searchParams).q ?? "").trim();

  const [locations, products, transfers] = await Promise.all([
    prisma.location.findMany({
      where: { isActive: true },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: { id: true, code: true, name: true, isDefault: true },
    }),
    prisma.product.findMany({
      where: {
        type: "INVENTORY",
        isActive: true,
        ...(q
          ? {
              OR: [
                { sku: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
                { barcode: { equals: q } },
              ],
            }
          : { stockLevels: { some: {} } }),
      },
      orderBy: { sku: "asc" },
      take: 200,
      select: {
        id: true, sku: true, description: true, binLocation: true, quantityOnHand: true,
        stockLevels: { select: { locationId: true, quantity: true, bin: true } },
      },
    }),
    prisma.stockTransfer.findMany({
      // With a search, this is that part's transfer history; without one,
      // the latest movements across the warehouse.
      where: q
        ? {
            product: {
              OR: [
                { sku: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
                { barcode: { equals: q } },
              ],
            },
          }
        : undefined,
      orderBy: { createdAt: "desc" },
      take: q ? 200 : 25,
      select: {
        id: true, transferNo: true, quantity: true, memo: true, createdAt: true, createdByName: true,
        product: { select: { sku: true } },
        fromLocation: { select: { name: true } },
        toLocation: { select: { name: true } },
      },
    }),
  ]);

  const hasDefault = locations.some((l) => l.isDefault);
  const isAdmin = user.permissions.includes(PERM.ADMIN_SETTINGS);
  const allLocations = isAdmin
    ? await prisma.location.findMany({
        orderBy: [{ isDefault: "desc" }, { isActive: "desc" }, { name: "asc" }],
        select: { id: true, code: true, name: true, isDefault: true, isActive: true },
      })
    : undefined;

  return (
    <QbWindow
      icon={<IconBox />}
      title="Stock by Location"
      subtitle={"— " + locations.length + " location" + (locations.length === 1 ? "" : "s")}
      toolbar={<Link href="/dashboard/items" className="qb-btn qb-btn-on-title qb-btn-sm">Item List</Link>}
      bodyClassName="bg-qb-chrome"
    >
      <div className="p-3 grid gap-3 lg:grid-cols-[1fr_340px] items-start">
        <div className="space-y-3 min-w-0">
          {!hasDefault ? (
            <QbBanner variant="err" title="No default location">
              One active location must be marked as the default before stock can be split by location.
            </QbBanner>
          ) : null}

          <form method="get" className="flex gap-2">
            <input name="q" defaultValue={q} placeholder="Find a part by SKU, description or barcode" className="qb-input flex-1" />
            <button type="submit" className="qb-btn">Search</button>
          </form>

          {products.length === 0 || !hasDefault ? (
            <QbEmpty>
              {q ? "No stocked part matches." : "No stock is held away from the default location. Search for a part to see or move it."}
            </QbEmpty>
          ) : (
            <div className="bg-white border border-qb-border overflow-x-auto">
              <table className="qb-table w-full">
                <thead>
                  <tr>
                    <th className="text-left">SKU</th>
                    <th className="text-left">Description</th>
                    {locations.map((l) => (
                      <th key={l.id} className="text-right">{l.name}{l.isDefault ? " *" : ""}</th>
                    ))}
                    <th className="text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => {
                    const rows = locationBreakdown(
                      num(p.quantityOnHand),
                      p.stockLevels.map((s) => ({ locationId: s.locationId, quantity: num(s.quantity) })),
                      locations,
                    );
                    return (
                      <tr key={p.id}>
                        <td className="font-qbMono">
                          <Link href={"/dashboard/items/locations?q=" + encodeURIComponent(p.sku)} className="text-qb-blue hover:underline">{p.sku}</Link>
                        </td>
                        <td>{p.description}</td>
                        {locations.map((l) => {
                          const r = rows.find((x) => x.locationId === l.id);
                          const qty = r?.quantity ?? 0;
                          const bin = l.isDefault ? p.binLocation : p.stockLevels.find((s) => s.locationId === l.id)?.bin;
                          return (
                            <td key={l.id} className={"text-right font-qbMono" + (qty < 0 ? " text-qb-red font-bold" : "")}>
                              {formatQty(qty)}
                              {bin && qty !== 0 ? <span className="text-qb-xs text-qb-inkMuted"> ({bin})</span> : null}
                            </td>
                          );
                        })}
                        <td className="text-right font-qbMono font-bold">{formatQty(num(p.quantityOnHand))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-qb-xs text-qb-inkMuted">
            * Default location. Sales and receipts move the default location. A negative figure there
            means stock was sold that sits at another location: transfer it across to correct the picture.
          </p>

          <div className="bg-white border border-qb-border">
            <div className="px-2 py-1 font-bold text-qb border-b border-qb-border">{q ? "Transfer history for matching parts" : "Recent transfers"}</div>
            {transfers.length === 0 ? (
              <div className="p-2"><QbEmpty>No transfers yet.</QbEmpty></div>
            ) : (
              <table className="qb-table w-full">
                <thead>
                  <tr>
                    <th className="text-left">No.</th><th className="text-left">Date</th><th className="text-left">SKU</th>
                    <th className="text-right">Qty</th><th className="text-left">From</th><th className="text-left">To</th>
                    <th className="text-left">By</th><th className="text-left">Memo</th>
                  </tr>
                </thead>
                <tbody>
                  {transfers.map((t) => (
                    <tr key={t.id}>
                      <td className="font-qbMono">{t.transferNo}</td>
                      <td>{t.createdAt.toLocaleDateString("en-US")}</td>
                      <td className="font-qbMono">{t.product.sku}</td>
                      <td className="text-right font-qbMono">{formatQty(num(t.quantity))}</td>
                      <td>{t.fromLocation.name}</td>
                      <td>{t.toLocation.name}</td>
                      <td>{t.createdByName}</td>
                      <td>{t.memo ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <TransferForm
          locations={locations.map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault }))}
          canTransfer={user.permissions.includes(PERM.INVENTORY_ADJUST)}
          canAddLocation={isAdmin}
          allLocations={allLocations}
          initialSku={q}
        />
      </div>
    </QbWindow>
  );
}
