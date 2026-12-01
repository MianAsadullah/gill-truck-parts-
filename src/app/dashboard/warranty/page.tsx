import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, num, sumMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbPill, QbInput } from "@/components/qb/Ui";
import { IconSettings } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Warranty Claims" };

const FILTERS = [
  { key: "open", label: "Open" },
  { key: "recoverable", label: "Awaiting supplier" },
  { key: "closed", label: "Closed" },
  { key: "denied", label: "Denied" },
  { key: "all", label: "All" },
] as const;

/**
 * The warranty register.
 *
 * Two columns matter and they are deliberately adjacent: what was credited
 * to the customer, and what is expected back from the supplier. The gap
 * between them is what warranty actually costs the shop, and a register
 * that shows only one of the two hides it.
 */
export default async function WarrantyPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.WARRANTY_VIEW)) {
    return (
      <QbWindow icon={<IconSettings />} title="Warranty Claims">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view warranty claims.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const filter = params.filter ?? "open";
  const q = (params.q ?? "").trim();

  const statusWhere: Prisma.WarrantyClaimWhereInput =
    filter === "open"
      ? { status: { in: ["OPEN", "APPROVED"] } }
      : filter === "recoverable"
        ? { vendorCreditExpected: { gt: 0 }, vendorCreditId: null, status: { not: "DENIED" } }
        : filter === "closed"
          ? { status: "CLOSED" }
          : filter === "denied"
            ? { status: "DENIED" }
            : {};

  const claims = await prisma.warrantyClaim.findMany({
    where: {
      ...statusWhere,
      ...(q
        ? {
            OR: [
              { claimNo: { contains: q, mode: "insensitive" } },
              { complaint: { contains: q, mode: "insensitive" } },
              { serialNumber: { contains: q, mode: "insensitive" } },
              { customer: { companyName: { contains: q, mode: "insensitive" } } },
              { product: { sku: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: [{ status: "asc" }, { claimDate: "desc" }],
    take: 200,
    include: {
      customer: { select: { companyName: true } },
      product: { select: { sku: true } },
      invoice: { select: { id: true, invoiceNo: true } },
      vendor: { select: { companyName: true } },
      creditMemo: { select: { id: true, creditMemoNo: true, total: true } },
    },
  });

  const credited = sumMoney(claims.map((c) => c.creditMemo?.total ?? 0));
  const expected = sumMoney(
    claims.filter((c) => c.status !== "DENIED").map((c) => c.vendorCreditExpected),
  );

  return (
    <QbWindow
      icon={<IconSettings />}
      title="Warranty Claims"
      subtitle={"— " + claims.length + " shown"}
      bodyClassName="bg-white"
    >
      <form
        className="bg-qb-chrome border-b border-qb-line px-2 py-1 flex items-center gap-2 flex-wrap sticky top-0 z-20"
        method="get"
      >
        <span className="qb-label">View</span>
        <div className="flex items-stretch">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={"/dashboard/warranty?filter=" + f.key + (q ? "&q=" + encodeURIComponent(q) : "")}
              className={
                "qb-btn rounded-none border-r-0 last:border-r " +
                (filter === f.key ? "bg-qb-gridSelect border-qb-field font-bold" : "")
              }
            >
              {f.label}
            </Link>
          ))}
        </div>
        <input type="hidden" name="filter" value={filter} />
        <QbInput
          name="q"
          defaultValue={q}
          className="max-w-[330px]"
          placeholder="Claim, part, serial, customer"
          aria-label="Search warranty claims"
        />
        <QbButton type="submit" size="sm">Find</QbButton>
        <span className="ml-auto text-qb-xs text-qb-inkMuted">
          Credited out: <strong className="text-qb-ink font-qbMono">{formatMoney(credited)}</strong>
          {" · "}expected back:{" "}
          <strong className="text-qb-ink font-qbMono">{formatMoney(expected)}</strong>
        </span>
      </form>

      {claims.length === 0 ? (
        <QbEmpty>
          No warranty claims match this view. A claim is raised from the
          invoice line that sold the part.
        </QbEmpty>
      ) : (
        <table className="qb-grid min-w-[1400px]">
          <thead>
            <tr>
              <th style={{ width: 132 }}>Claim</th>
              <th style={{ width: 118 }}>Raised</th>
              <th>Customer</th>
              <th style={{ width: 170 }}>Part</th>
              <th style={{ width: 140 }}>Invoice</th>
              <th style={{ width: 164 }}>Status</th>
              <th style={{ width: 150 }} className="text-right">Credited</th>
              <th style={{ width: 180 }}>Supplier</th>
              <th style={{ width: 160 }} className="text-right">Expected back</th>
            </tr>
          </thead>
          <tbody>
            {claims.map((c) => (
              <tr key={c.id} className={cn(c.status === "DENIED" && "text-qb-inkDisabled")}>
                <td>
                  <Link href={"/dashboard/warranty/" + c.id} className="text-qb-blue hover:underline font-qbMono">
                    {c.claimNo}
                  </Link>
                </td>
                <td className="font-qbMono">
                  {c.claimDate.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit" })}
                </td>
                <td className="truncate" title={c.customer.companyName}>{c.customer.companyName}</td>
                <td className="font-qbMono text-qb-xs">{c.product.sku}</td>
                <td className="font-qbMono text-qb-xs">
                  <Link href={"/dashboard/invoices/" + c.invoice.id} className="text-qb-blue hover:underline">
                    {c.invoice.invoiceNo}
                  </Link>
                </td>
                <td><QbPill status={c.status} /></td>
                <td className="qb-grid-num">
                  {c.creditMemo ? formatMoney(c.creditMemo.total) : "—"}
                </td>
                <td className="truncate text-qb-xs" title={c.vendor?.companyName ?? ""}>
                  {c.vendor?.companyName ?? "—"}
                </td>
                <td className="qb-grid-num">
                  {num(c.vendorCreditExpected) > 0 ? formatMoney(c.vendorCreditExpected) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-qb-grid-header font-bold">
              <td colSpan={6} className="border border-qb-gridLine px-1 text-right">
                Credited to customers / expected from suppliers
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(credited)}</td>
              <td className="border border-qb-gridLine" />
              <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(expected)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </QbWindow>
  );
}
