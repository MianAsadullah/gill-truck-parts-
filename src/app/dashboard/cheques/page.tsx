import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, num, sumMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbPill } from "@/components/qb/Ui";
import { IconCheque } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Cheque Register" };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "printed", label: "Printed" },
  { key: "void", label: "Void" },
] as const;

export default async function ChequesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.BANKING_VIEW_CHEQUE)) {
    return (
      <QbWindow icon={<IconCheque />} title="Cheque Register">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the cheque register.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const filter = params.filter ?? "all";
  const q = (params.q ?? "").trim();

  const statusWhere: Prisma.ChequeWhereInput =
    filter === "draft"
      ? { status: "DRAFT" }
      : filter === "printed"
        ? { status: "PRINTED" }
        : filter === "void"
          ? { status: "VOID" }
          : {};

  const cheques = await prisma.cheque.findMany({
    where: {
      ...statusWhere,
      ...(q
        ? {
            OR: [
              { payeeName: { contains: q, mode: "insensitive" } },
              { memo: { contains: q, mode: "insensitive" } },
              ...(Number.isFinite(Number(q)) && q !== ""
                ? [{ chequeNumber: Number(q) }]
                : []),
            ],
          }
        : {}),
    },
    orderBy: [{ paymentDate: "desc" }, { chequeNumber: "desc" }],
    take: 200,
    include: {
      bankAccount: { select: { name: true, currency: true } },
      createdBy: { select: { employeeCode: true } },
      _count: { select: { lines: true } },
    },
  });

  // Void cheques moved no money, so they must not count toward the total.
  const liveTotal = sumMoney(
    cheques.filter((c) => c.status !== "VOID").map((c) => c.amount),
  );

  const canWrite = user.permissions.includes(PERM.BANKING_WRITE_CHEQUE);

  return (
    <QbWindow
      icon={<IconCheque />}
      title="Cheque Register"
      subtitle={"— " + cheques.length + " shown"}
      toolbar={
        canWrite ? (
          <Link href="/dashboard/cheques/new">
            <QbButton size="sm" variant="onTitle">
              Write Cheque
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
                "/dashboard/cheques?filter=" +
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
        <input
          name="q"
          defaultValue={q}
          className="qb-input max-w-[330px]"
          placeholder="Cheque number, payee, or memo"
          aria-label="Search cheques"
        />
        <QbButton type="submit" size="sm">
          Find
        </QbButton>
        <span className="ml-auto text-qb-xs text-qb-inkMuted">
          Disbursed (excluding void): {formatMoney(liveTotal)}
        </span>
      </form>

      {cheques.length === 0 ? (
        <QbEmpty>
          No cheques match this view.{" "}
          {canWrite ? (
            <Link href="/dashboard/cheques/new" className="text-qb-blue hover:underline">
              Write one.
            </Link>
          ) : null}
        </QbEmpty>
      ) : (
        <table className="qb-grid min-w-[1560px]">
          <thead>
            <tr>
              <th style={{ width: 120 }}>No.</th>
              <th style={{ width: 130 }}>Date</th>
              <th>Payee</th>
              <th style={{ width: 150 }}>Type</th>
              <th style={{ width: 300 }}>Bank Account</th>
              <th style={{ width: 80 }} className="text-center" title="Stub lines">
                Ln
              </th>
              <th style={{ width: 70 }}>By</th>
              <th style={{ width: 150 }}>Status</th>
              <th style={{ width: 170 }} className="text-right">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {cheques.map((c) => (
              <tr key={c.id} className={cn(c.status === "VOID" && "text-qb-inkDisabled")}>
                <td>
                  <Link
                    href={"/dashboard/cheques/" + c.id}
                    className="text-qb-blue hover:underline font-qbMono"
                  >
                    {c.chequeNumber}
                  </Link>
                </td>
                <td className="font-qbMono">
                  {c.paymentDate.toLocaleDateString("en-US", {
                    month: "2-digit",
                    day: "2-digit",
                    year: "2-digit",
                  })}
                </td>
                <td className="truncate" title={c.payeeName}>
                  {c.payeeName}
                </td>
                <td className="text-qb-xs">
                  {c.payeeType === "VENDOR"
                    ? "Vendor"
                    : c.payeeType === "EMPLOYEE"
                      ? "Employee"
                      : "Other"}
                </td>
                <td className="truncate" title={c.bankAccount.name}>
                  {c.bankAccount.name}
                </td>
                <td className="text-center text-qb-inkMuted">{c._count.lines}</td>
                <td>{c.createdBy.employeeCode}</td>
                <td>
                  <QbPill status={c.status} />
                </td>
                <td
                  className={cn(
                    "qb-grid-num font-bold",
                    c.status === "VOID" && "line-through",
                  )}
                >
                  {formatMoney(c.amount)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-qb-grid-header font-bold">
              <td colSpan={8} className="border border-qb-gridLine px-1 text-right">
                Total disbursed ({cheques.filter((c) => c.status !== "VOID").length}{" "}
                cheque
                {cheques.filter((c) => c.status !== "VOID").length === 1 ? "" : "s"})
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">
                {formatMoney(liveTotal)}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </QbWindow>
  );
}
