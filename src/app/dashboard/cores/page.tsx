import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, num, sumMoney, type Numeric } from "@/lib/money";
import { coreUnitsOutstanding } from "@/lib/credit-math";
import { QbWindow, QbBanner, QbEmpty, QbButton, QbPill, QbInput } from "@/components/qb/Ui";
import { IconLayers } from "@/components/qb/icons";
import { CoreRowActions } from "@/components/returns/CoreRowActions";
import { cn } from "@/lib/cn";

export const metadata = { title: "Core Deposits" };

const FILTERS = [
  { key: "outstanding", label: "Outstanding" },
  { key: "overdue", label: "Overdue" },
  { key: "returned", label: "Returned" },
  { key: "waived", label: "Written off" },
  { key: "all", label: "All" },
] as const;

/**
 * The core register.
 *
 * A core charge is a refundable deposit on a rebuildable unit, billed when
 * the part is sold and credited back when the old one comes in. Without a
 * register, answering "who owes us cores" means reading every invoice, so
 * shops simply stop asking — and the unreturned deposits quietly become the
 * shop's most profitable product line by accident.
 */
export default async function CoresPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.CORES_VIEW)) {
    return (
      <QbWindow icon={<IconLayers />} title="Core Deposits">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view core deposits.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const filter = params.filter ?? "outstanding";
  const q = (params.q ?? "").trim();
  const now = new Date();

  const statusWhere: Prisma.CoreDepositWhereInput =
    filter === "outstanding"
      ? { status: "OUTSTANDING" }
      : filter === "overdue"
        ? { status: "OUTSTANDING", dueBy: { lt: now } }
        : filter === "returned"
          ? { status: "RETURNED" }
          : filter === "waived"
            ? { status: "WAIVED" }
            : {};

  const deposits = await prisma.coreDeposit.findMany({
    where: {
      ...statusWhere,
      ...(q
        ? {
            OR: [
              { customer: { companyName: { contains: q, mode: "insensitive" } } },
              { product: { sku: { contains: q, mode: "insensitive" } } },
              { product: { description: { contains: q, mode: "insensitive" } } },
              { invoice: { invoiceNo: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: [{ status: "asc" }, { dueBy: "asc" }, { chargedAt: "asc" }],
    take: 300,
    include: {
      customer: { select: { id: true, companyName: true } },
      product: { select: { sku: true, description: true } },
      invoice: { select: { id: true, invoiceNo: true } },
    },
  });

  // What the shop is still holding against cores that have not come back.
  const outstandingValue = sumMoney(
    deposits
      .filter((d) => d.status === "OUTSTANDING")
      .map((d) => round2Outstanding(d)),
  );

  // The grid below is sized to fit a 1672px screen without horizontal
  // scrolling. The two actions on the right are the whole point of this
  // register; one whose buttons sit off the edge is one nobody keeps
  // current. "Charged" was dropped (the invoice link carries the date) and
  // returned/outstanding were merged into one cell to pay for the room.
  const canWaive = user.permissions.includes(PERM.CORES_WAIVE);
  const canCredit = user.permissions.includes(PERM.SALES_CREATE_CREDIT);

  return (
    <QbWindow
      icon={<IconLayers />}
      title="Core Deposits"
      subtitle={"— " + deposits.length + " shown"}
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
                "/dashboard/cores?filter=" + f.key + (q ? "&q=" + encodeURIComponent(q) : "")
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
          placeholder="Customer, SKU, or invoice"
          aria-label="Search core deposits"
        />
        <QbButton type="submit" size="sm">
          Find
        </QbButton>
        <span className="ml-auto text-qb-xs text-qb-inkMuted">
          Outstanding deposits held:{" "}
          <strong className="text-qb-ink font-qbMono">
            {formatMoney(outstandingValue)}
          </strong>
        </span>
      </form>

      {deposits.length === 0 ? (
        <QbEmpty>
          No core deposits match this view. Cores are raised automatically when
          a rebuildable part is invoiced.
        </QbEmpty>
      ) : (
        <table className="qb-grid min-w-[1360px]">
          <thead>
            <tr>
              <th style={{ width: 136 }}>Invoice</th>
              <th style={{ width: 122 }}>Due by</th>
              <th>Customer</th>
              <th style={{ width: 180 }}>Part</th>
              <th style={{ width: 140 }} className="text-right" title="Outstanding of charged">
                Out / Qty
              </th>
              <th style={{ width: 140 }} className="text-right">
                Deposit
              </th>
              <th style={{ width: 160 }}>Status</th>
              <th style={{ width: 230 }}>&nbsp;</th>
            </tr>
          </thead>
          <tbody>
            {deposits.map((d) => {
              const out = coreUnitsOutstanding(d);
              const overdue =
                d.status === "OUTSTANDING" && d.dueBy !== null && d.dueBy < now;
              return (
                <tr
                  key={d.id}
                  className={cn(d.status === "WAIVED" && "text-qb-inkDisabled")}
                >
                  <td>
                    <Link
                      href={"/dashboard/invoices/" + d.invoice.id}
                      className="text-qb-blue hover:underline font-qbMono"
                    >
                      {d.invoice.invoiceNo}
                    </Link>
                  </td>
                  <td
                    className={cn("font-qbMono", overdue && "text-qb-red font-bold")}
                    title={"Charged " + d.chargedAt.toLocaleDateString("en-US")}
                  >
                    {d.dueBy
                      ? d.dueBy.toLocaleDateString("en-US", {
                          month: "2-digit",
                          day: "2-digit",
                          year: "2-digit",
                        })
                      : ""}
                  </td>
                  <td className="truncate" title={d.customer.companyName}>
                    <Link
                      href={"/dashboard/cores?q=" + encodeURIComponent(d.customer.companyName)}
                      className="text-qb-blue hover:underline"
                    >
                      {d.customer.companyName}
                    </Link>
                  </td>
                  <td className="font-qbMono text-qb-xs" title={d.product.description}>
                    {d.product.sku}
                  </td>
                  <td className="qb-grid-num">
                    <span className="font-bold">{formatQty(out)}</span>
                    <span className="text-qb-inkMuted"> / {formatQty(d.quantity)}</span>
                  </td>
                  <td className="qb-grid-num">{formatMoney(d.totalCharge)}</td>
                  <td>
                    <QbPill status={d.status} />
                    {overdue ? (
                      <span className="text-qb-xs text-qb-red font-bold"> OVERDUE</span>
                    ) : null}
                  </td>
                  <td>
                    {d.status === "OUTSTANDING" ? (
                      <CoreRowActions
                        coreDepositId={d.id}
                        sku={d.product.sku}
                        customerName={d.customer.companyName}
                        totalCharge={num(d.totalCharge)}
                        canWaive={canWaive}
                        canCredit={canCredit}
                        returnHref={
                          "/dashboard/credit-memos/new?core=" +
                          d.id +
                          "&customer=" +
                          d.customerId
                        }
                      />
                    ) : d.status === "WAIVED" ? (
                      <span className="text-qb-xs text-qb-inkMuted qb-cell-wrap">
                        {d.waiveReason ?? "written off"}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-qb-grid-header font-bold">
              <td colSpan={5} className="border border-qb-gridLine px-1 text-right">
                Deposits still held on outstanding cores
              </td>
              <td className="border border-qb-gridLine px-1 qb-grid-num">
                {formatMoney(outstandingValue)}
              </td>
              <td className="border border-qb-gridLine" colSpan={2} />
            </tr>
          </tfoot>
        </table>
      )}
    </QbWindow>
  );
}

/** Deposit still held: the part of the charge not yet credited back. */
function round2Outstanding(d: {
  totalCharge: Numeric;
  amountCredited: Numeric;
}): number {
  return Math.round((num(d.totalCharge) - num(d.amountCredited)) * 100) / 100;
}
