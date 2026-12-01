import Link from "next/link";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { getBillsKpis } from "@/lib/vendor-bills";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";

/**
 * The top of the Vendor Bills & Payments workspace: title, the two actions
 * people come here for, four payables tiles and the tab strip.
 *
 * Shared by the enter-bill, pay-bills and bill-list views so moving between
 * them reads as changing tabs on one screen rather than changing screens.
 */

export type BillsTab = "enter" | "pay" | "list";

const TILE_TONES = {
  blue: { card: "bg-white border-qb-border", icon: "bg-blue-50 text-qb-blue" },
  amber: { card: "bg-white border-qb-border", icon: "bg-orange-50 text-orange-500" },
  red: { card: "bg-red-50 border-red-100", icon: "bg-red-100 text-qb-red" },
  green: { card: "bg-white border-qb-border", icon: "bg-green-50 text-qb-green" },
} as const;

function Tile({
  tone,
  icon,
  label,
  hint,
  count,
  amount,
  href,
}: {
  tone: keyof typeof TILE_TONES;
  icon: BillIconName;
  label: string;
  hint?: string;
  count: number;
  amount: number;
  href: string;
}) {
  const t = TILE_TONES[tone];
  return (
    <Link
      href={href}
      className={
        "flex items-center gap-4 rounded-qb-lg border px-5 py-3 shadow-qb-btn " +
        "transition hover:shadow-qb-window " +
        t.card
      }
    >
      <span
        className={"flex h-12 w-12 shrink-0 items-center justify-center rounded-qb-lg " + t.icon}
      >
        <BillIcon name={icon} size={26} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold text-qb-ink">
          {label}
          {hint ? <span className="font-normal"> {hint}</span> : null}
        </span>
        <span className="block text-[26px] font-bold leading-7 text-qb-ink">{count}</span>
        <span className="block text-[14px] tabular-nums text-qb-ink">
          ${formatMoney(amount)}
        </span>
      </span>
    </Link>
  );
}

function Tab({
  href,
  icon,
  active,
  children,
}: {
  href: string;
  icon: BillIconName;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        "flex h-[42px] items-center gap-2 rounded-t-qb border px-5 text-[15px] font-semibold " +
        (active
          ? "border-qb-blueDark bg-qb-blueDark text-white"
          : "border-qb-border border-b-transparent bg-white text-qb-ink hover:bg-qb-menuHover")
      }
    >
      <BillIcon name={icon} size={18} />
      {children}
    </Link>
  );
}

export async function BillsHeader({
  active,
  canEnter,
  canPay,
}: {
  active: BillsTab;
  canEnter: boolean;
  canPay: boolean;
}) {
  const [kpis, company] = await Promise.all([
    getBillsKpis(),
    prisma.companySettings.findUnique({
      where: { id: "default" },
      select: { legalName: true },
    }),
  ]);

  return (
    <div className="qb-no-print space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-9 text-qb-ink">
            Vendor Bills &amp; Payments
          </h1>
          <p className="text-[15px] text-qb-inkMuted">
            Enter vendor bills, match POs/receipts, and make payments
            <span className="mx-2 text-qb-field">|</span>
            {company?.legalName ?? "Gill Truck Parts"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEnter ? (
            <Link
              href="/dashboard/bills/new"
              className="flex h-[42px] items-center gap-2 rounded-qb bg-qb-blueDark px-5 text-[15px] font-semibold text-white shadow-qb-btn hover:bg-blue-800"
            >
              <BillIcon name="plus" size={18} />
              New Bill
            </Link>
          ) : null}
          {canPay ? (
            <Link
              href="/dashboard/bills?filter=unpaid"
              className="flex h-[42px] items-center gap-2 rounded-qb border border-qb-field bg-white px-5 text-[15px] font-semibold text-qb-ink shadow-qb-btn hover:bg-qb-menuHover"
            >
              <BillIcon name="card" size={18} />
              Pay Bills
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Tile
          tone="blue"
          icon="doc"
          label="Unpaid Bills"
          count={kpis.unpaid.count}
          amount={kpis.unpaid.amount}
          href="/dashboard/bills"
        />
        <Tile
          tone="amber"
          icon="calendar"
          label="Bills Due"
          hint="(Next 7 Days)"
          count={kpis.dueSoon.count}
          amount={kpis.dueSoon.amount}
          href={canPay ? "/dashboard/bills?filter=unpaid" : "/dashboard/bills"}
        />
        <Tile
          tone="red"
          icon="alert"
          label="Overdue Bills"
          count={kpis.overdue.count}
          amount={kpis.overdue.amount}
          href={canPay ? "/dashboard/bills?filter=unpaid" : "/dashboard/bills"}
        />
        <Tile
          tone="green"
          icon="refresh"
          label="Vendor Credits"
          count={kpis.credits.count}
          amount={kpis.credits.amount}
          href="/dashboard/vendor-credits"
        />
      </div>

      <div className="flex items-end gap-2 border-b border-qb-border">
        {canEnter ? (
          <Tab href="/dashboard/bills/new" icon="user" active={active === "enter"}>
            Enter Bill
          </Tab>
        ) : null}
        {canPay ? (
          <Tab href="/dashboard/bills?filter=unpaid" icon="card" active={active === "pay"}>
            Pay Bills
          </Tab>
        ) : null}
        <Tab href="/dashboard/bills" icon="list" active={active === "list"}>
          Bill List
        </Tab>
        <Tab href="/dashboard/vendors" icon="clock">
          Vendor Activity
        </Tab>
      </div>
    </div>
  );
}
