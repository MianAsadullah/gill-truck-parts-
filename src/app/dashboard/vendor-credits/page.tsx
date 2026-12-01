import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, sumMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbPill, QbInput } from "@/components/qb/Ui";
import { IconVendors } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Supplier Credits" };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "open", label: "Unapplied" },
  { key: "applied", label: "Applied" },
  { key: "void", label: "Void" },
] as const;

export default async function VendorCreditsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.PURCHASING_VIEW)) {
    return (
      <QbWindow icon={<IconVendors />} title="Supplier Credits">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view supplier credits.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const filter = params.filter ?? "all";
  const q = (params.q ?? "").trim();

  const statusWhere: Prisma.VendorCreditWhereInput =
    filter === "draft" ? { status: "DRAFT" }
    : filter === "open" ? { status: "OPEN" }
    : filter === "applied" ? { status: "APPLIED" }
    : filter === "void" ? { status: "VOID" }
    : {};

  const credits = await prisma.vendorCredit.findMany({
    where: {
      ...statusWhere,
      ...(q ? {
        OR: [
          { creditNo: { contains: q, mode: "insensitive" } },
          { memo: { contains: q, mode: "insensitive" } },
          { vendor: { companyName: { contains: q, mode: "insensitive" } } },
        ],
      } : {}),
    },
    orderBy: [{ creditDate: "desc" }, { creditNo: "desc" }],
    take: 200,
    include: {
      vendor: { select: { companyName: true } },
      bill: { select: { billNo: true } },
      createdBy: { select: { employeeCode: true } },
      _count: { select: { lines: true } },
    },
  });

  const live = credits.filter((c) => c.status !== "VOID");
  const total = sumMoney(live.map((c) => c.total));
  const unapplied = sumMoney(live.map((c) => c.balanceRemaining));
  const canRaise = user.permissions.includes(PERM.PURCHASING_VENDOR_CREDIT);

  return (
    <QbWindow
      icon={<IconVendors />}
      title="Supplier Credits"
      subtitle={"— " + credits.length + " shown"}
      toolbar={canRaise ? (
        <Link href="/dashboard/vendor-credits/new">
          <QbButton size="sm" variant="onTitle">New Supplier Credit</QbButton>
        </Link>
      ) : null}
      bodyClassName="bg-white"
    >
      <form className="bg-qb-chrome border-b border-qb-line px-2 py-1 flex items-center gap-2 flex-wrap sticky top-0 z-20" method="get">
        <span className="qb-label">View</span>
        <div className="flex items-stretch">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={"/dashboard/vendor-credits?filter=" + f.key + (q ? "&q=" + encodeURIComponent(q) : "")}
              className={"qb-btn rounded-none border-r-0 last:border-r " + (filter === f.key ? "bg-qb-gridSelect border-qb-field font-bold" : "")}
            >
              {f.label}
            </Link>
          ))}
        </div>
        <input type="hidden" name="filter" value={filter} />
        <QbInput name="q" defaultValue={q} className="max-w-[330px]" placeholder="Number, supplier, or memo" aria-label="Search supplier credits" />
        <QbButton type="submit" size="sm">Find</QbButton>
        <span className="ml-auto text-qb-xs text-qb-inkMuted">
          Credited: <strong className="text-qb-ink font-qbMono">{formatMoney(total)}</strong>
          {" · "}unapplied: <strong className="text-qb-ink font-qbMono">{formatMoney(unapplied)}</strong>
        </span>
      </form>

      {credits.length === 0 ? (
        <QbEmpty>
          No supplier credits match this view.{" "}
          {canRaise ? <Link href="/dashboard/vendor-credits/new" className="text-qb-blue hover:underline">Raise one.</Link> : null}
        </QbEmpty>
      ) : (
        <table className="qb-grid min-w-[1600px]">
          <thead>
            <tr>
              <th style={{ width: 150 }}>No.</th>
              <th style={{ width: 130 }}>Date</th>
              <th>Supplier</th>
              <th style={{ width: 210 }}>Reason</th>
              <th style={{ width: 150 }}>Against</th>
              <th style={{ width: 70 }} className="text-center">Ln</th>
              <th style={{ width: 70 }}>By</th>
              <th style={{ width: 170 }}>Status</th>
              <th style={{ width: 160 }} className="text-right">Total</th>
              <th style={{ width: 170 }} className="text-right">Unapplied</th>
            </tr>
          </thead>
          <tbody>
            {credits.map((c) => (
              <tr key={c.id} className={cn(c.status === "VOID" && "text-qb-inkDisabled")}>
                <td>
                  <Link href={"/dashboard/vendor-credits/" + c.id} className="text-qb-blue hover:underline font-qbMono">
                    {c.creditNo}
                  </Link>
                </td>
                <td className="font-qbMono">
                  {c.creditDate.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit" })}
                </td>
                <td className="truncate" title={c.vendor.companyName}>{c.vendor.companyName}</td>
                <td className="text-qb-xs">{c.reason.replace(/_/g, " ")}</td>
                <td className="font-qbMono text-qb-xs">{c.bill?.billNo ?? "—"}</td>
                <td className="text-center text-qb-inkMuted">{c._count.lines}</td>
                <td>{c.createdBy.employeeCode}</td>
                <td><QbPill status={c.status} /></td>
                <td className={cn("qb-grid-num font-bold", c.status === "VOID" && "line-through")}>
                  {formatMoney(c.total)}
                </td>
                <td className="qb-grid-num">
                  {c.status === "VOID" ? "—" : formatMoney(c.balanceRemaining)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-qb-grid-header font-bold">
              <td colSpan={8} className="border border-qb-gridLine px-1 text-right">
                Total credited ({live.length})
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(total)}</td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">{formatMoney(unapplied)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </QbWindow>
  );
}
