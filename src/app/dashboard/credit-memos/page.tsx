import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, sumMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbPill, QbInput } from "@/components/qb/Ui";
import { IconReceive } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Credit Memos" };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Awaiting approval" },
  { key: "open", label: "Unapplied" },
  { key: "applied", label: "Applied" },
  { key: "void", label: "Void" },
] as const;

export default async function CreditMemosPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconReceive />} title="Credit Memos">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view credit memos.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const filter = params.filter ?? "all";
  const q = (params.q ?? "").trim();

  const statusWhere: Prisma.CreditMemoWhereInput =
    filter === "draft"
      ? { status: "DRAFT" }
      : filter === "open"
        ? { status: "OPEN" }
        : filter === "applied"
          ? { status: { in: ["APPLIED", "REFUNDED"] } }
          : filter === "void"
            ? { status: "VOID" }
            : {};

  const memos = await prisma.creditMemo.findMany({
    where: {
      ...statusWhere,
      ...(q
        ? {
            OR: [
              { creditMemoNo: { contains: q, mode: "insensitive" } },
              { memo: { contains: q, mode: "insensitive" } },
              { customer: { companyName: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: [{ creditDate: "desc" }, { creditMemoNo: "desc" }],
    take: 200,
    include: {
      customer: { select: { companyName: true } },
      invoice: { select: { invoiceNo: true } },
      createdBy: { select: { employeeCode: true } },
      _count: { select: { lines: true } },
    },
  });

  // Void credits moved nothing, so they must not count toward the total.
  const live = memos.filter((m) => m.status !== "VOID");
  const creditedTotal = sumMoney(live.map((m) => m.total));
  const unapplied = sumMoney(live.map((m) => m.balanceRemaining));

  const canCreate = user.permissions.includes(PERM.SALES_CREATE_CREDIT);

  return (
    <QbWindow
      icon={<IconReceive />}
      title="Credit Memos"
      subtitle={"— " + memos.length + " shown"}
      toolbar={
        canCreate ? (
          <Link href="/dashboard/credit-memos/new">
            <QbButton size="sm" variant="onTitle">
              New Credit Memo
            </QbButton>
          </Link>
        ) : null
      }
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
              href={
                "/dashboard/credit-memos?filter=" +
                f.key +
                (q ? "&q=" + encodeURIComponent(q) : "")
              }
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
          placeholder="Number, customer, or memo"
          aria-label="Search credit memos"
        />
        <QbButton type="submit" size="sm">
          Find
        </QbButton>
        <span className="ml-auto text-qb-xs text-qb-inkMuted">
          Credited: <strong className="text-qb-ink font-qbMono">{formatMoney(creditedTotal)}</strong>
          {" · "}still unapplied:{" "}
          <strong className="text-qb-ink font-qbMono">{formatMoney(unapplied)}</strong>
        </span>
      </form>

      {memos.length === 0 ? (
        <QbEmpty>
          No credit memos match this view.{" "}
          {canCreate ? (
            <Link href="/dashboard/credit-memos/new" className="text-qb-blue hover:underline">
              Raise one.
            </Link>
          ) : null}
        </QbEmpty>
      ) : (
        <table className="qb-grid min-w-[1700px]">
          <thead>
            <tr>
              <th style={{ width: 150 }}>No.</th>
              <th style={{ width: 130 }}>Date</th>
              <th>Customer</th>
              <th style={{ width: 180 }}>Reason</th>
              <th style={{ width: 150 }}>Against</th>
              <th style={{ width: 70 }} className="text-center" title="Lines">
                Ln
              </th>
              <th style={{ width: 70 }}>By</th>
              <th style={{ width: 180 }}>Status</th>
              <th style={{ width: 160 }} className="text-right">
                Total
              </th>
              <th style={{ width: 170 }} className="text-right">
                Unapplied
              </th>
            </tr>
          </thead>
          <tbody>
            {memos.map((m) => (
              <tr key={m.id} className={cn(m.status === "VOID" && "text-qb-inkDisabled")}>
                <td>
                  <Link
                    href={"/dashboard/credit-memos/" + m.id}
                    className="text-qb-blue hover:underline font-qbMono"
                  >
                    {m.creditMemoNo}
                  </Link>
                </td>
                <td className="font-qbMono">
                  {m.creditDate.toLocaleDateString("en-US", {
                    month: "2-digit",
                    day: "2-digit",
                    year: "2-digit",
                  })}
                </td>
                <td className="truncate" title={m.customer.companyName}>
                  {m.customer.companyName}
                </td>
                <td className="text-qb-xs">{m.reason.replace(/_/g, " ")}</td>
                <td className="font-qbMono text-qb-xs">{m.invoice?.invoiceNo ?? "—"}</td>
                <td className="text-center text-qb-inkMuted">{m._count.lines}</td>
                <td>{m.createdBy.employeeCode}</td>
                <td>
                  <QbPill status={m.status} />
                </td>
                <td
                  className={cn(
                    "qb-grid-num font-bold",
                    m.status === "VOID" && "line-through",
                  )}
                >
                  {formatMoney(m.total)}
                </td>
                <td className="qb-grid-num">
                  {m.status === "VOID" ? "—" : formatMoney(m.balanceRemaining)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-qb-grid-header font-bold">
              <td colSpan={8} className="border border-qb-gridLine px-1 text-right">
                Total credited ({live.length} credit{live.length === 1 ? "" : "s"})
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">
                {formatMoney(creditedTotal)}
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">
                {formatMoney(unapplied)}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </QbWindow>
  );
}
