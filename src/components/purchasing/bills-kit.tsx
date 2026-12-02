import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";

/**
 * Shared pieces of the Vendor Bills & Payments workspace: formatting, the
 * title row, the four tabs, the KPI tiles and status pills. No hooks here, so
 * server pages and client forms both use these directly. Interactive pieces
 * (menus, pagination, the date-range select) are in bills-ui.tsx.
 *
 * Sizes and colours follow the approved mockups at 1672px wide.
 */

/* ── formatting ────────────────────────────────────────────────────── */

export function money(n: number): string {
  return (n < 0 ? "-$" : "$") + formatMoney(Math.abs(n));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-09" -> "Nov 9, 2026" (or "Nov 09, 2026" with pad). */
export function niceDate(iso: string | null | undefined, pad = false): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  const day = pad ? d : String(Number(d));
  return MONTHS[Number(m) - 1] + " " + day + ", " + y;
}

export function todayISO(): string {
  const d = new Date();
  return (
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")
  );
}

/* ── buttons ───────────────────────────────────────────────────────── */

const BTN =
  "inline-flex h-[38px] items-center justify-center gap-2 rounded-[8px] px-4 text-[15px] font-semibold " +
  "transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap";
export const btnPrimary =
  BTN + " bg-[#1A56DB] text-white shadow-[0_1px_2px_rgba(16,24,40,0.15)] hover:bg-[#1747B8]";
export const btnPlain =
  BTN +
  " border border-[#CBD5E1] bg-white text-qb-ink shadow-[0_1px_2px_rgba(16,24,40,0.06)] hover:bg-[#F1F5FB]";

/* ── title row ─────────────────────────────────────────────────────── */

export function BillsTitle({
  subtitle,
  company,
  actions,
}: {
  subtitle: string;
  company: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="qb-no-print flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
      <div className="min-w-0">
        <h1 className="text-[29px] font-bold leading-[36px] tracking-[-0.01em] text-qb-ink">
          Vendor Bills &amp; Payments
        </h1>
        <p className="text-[15px] text-[#475569]">
          {subtitle}
          <span className="mx-3 text-[#94A3B8]">|</span>
          {company}
        </p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 pt-1 xl:shrink-0 xl:flex-nowrap">{actions}</div> : null}
    </div>
  );
}

/* ── tabs ──────────────────────────────────────────────────────────── */

export type BillsTabKey = "enter" | "pay" | "list" | "activity";

export function BillsTabs({
  active,
  canEnter,
  canPay,
  vendorId,
}: {
  active: BillsTabKey;
  canEnter: boolean;
  canPay: boolean;
  vendorId?: string | null;
}) {
  const tabs: { key: BillsTabKey; href: string; icon: BillIconName; label: string; show: boolean }[] = [
    { key: "enter", href: "/dashboard/bills/new", icon: "person", label: "Enter Bill", show: canEnter },
    { key: "pay", href: "/dashboard/bills?filter=unpaid", icon: "card", label: "Pay Bills", show: canPay },
    { key: "list", href: "/dashboard/bills", icon: "list", label: "Bill List", show: true },
    {
      key: "activity",
      href: "/dashboard/bills/activity" + (vendorId ? "?vendor=" + vendorId : ""),
      icon: "clock",
      label: "Vendor Activity",
      show: true,
    },
  ];
  return (
    <nav aria-label="Bills workspace" className="qb-no-print flex flex-wrap items-end gap-[7px] border-b border-[#D5DDE8]">
      {tabs
        .filter((t) => t.show)
        .map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={active === t.key ? "page" : undefined}
            className={cn(
              "-mb-px flex h-[41px] items-center gap-2.5 rounded-t-[9px] border px-[18px] text-[16px] font-semibold transition-colors",
              active === t.key
                ? "border-[#1A56DB] bg-[#1A56DB] text-white"
                : "border-[#D5DDE8] bg-[#FBFCFE] text-qb-ink hover:bg-[#F1F5FB]",
            )}
          >
            <BillIcon name={t.icon} size={20} />
            {t.label}
          </Link>
        ))}
    </nav>
  );
}

/* ── tiles ─────────────────────────────────────────────────────────── */

const TONES = {
  blue: { card: "bg-white border-[#E2E8F0]", icon: "bg-[#EAF1FF] text-[#2563EB]" },
  amber: { card: "bg-white border-[#E2E8F0]", icon: "bg-[#FFF3E6] text-[#F97316]" },
  red: { card: "bg-[#FFF1F1] border-[#FBD5D5]", icon: "bg-[#FFE1E1] text-[#DC2626]" },
  green: { card: "bg-white border-[#E2E8F0]", icon: "bg-[#E9F9EF] text-[#16A34A]" },
  greenSoft: { card: "bg-[#F0FBF4] border-[#CFEFDB]", icon: "bg-[#DDF5E6] text-[#16A34A]" },
  blueSoft: { card: "bg-[#F4F8FF] border-[#DCE7FB]", icon: "bg-[#E3EDFF] text-[#2563EB]" },
  purple: { card: "bg-[#FAF5FF] border-[#E9DDFB]", icon: "bg-[#F1E8FF] text-[#9333EA]" },
} as const;
export type TileTone = keyof typeof TONES;

/** Label, a big count, and the money under it. */
export function CountTile({
  tone,
  icon,
  label,
  hint,
  count,
  amount,
  href,
  big = false,
  round = false,
}: {
  tone: TileTone;
  icon: BillIconName;
  label: string;
  hint?: string;
  count: number;
  amount: number;
  href?: string;
  big?: boolean;
  /** Circular icon well, as on the Bill List tiles. */
  round?: boolean;
}) {
  const t = TONES[tone];
  const body = (
    <>
      <span
        className={cn(
          "flex shrink-0 items-center justify-center",
          round ? "rounded-full" : "rounded-[12px]",
          big ? "h-[62px] w-[62px]" : "h-[44px] w-[44px]",
          t.icon,
        )}
      >
        <BillIcon name={icon} size={big ? 32 : 24} />
      </span>
      <span className="min-w-0">
        <span
          className={cn(
            "block truncate font-semibold leading-5 tracking-[-0.005em] text-qb-ink",
            big ? "text-[15.5px]" : "text-[14.5px]",
          )}
        >
          {label}
          {hint ? <span className="text-[13px] font-normal"> {hint}</span> : null}
        </span>
        <span className={cn("block font-bold text-qb-ink", big ? "text-[30px] leading-tight" : "text-[25px] leading-[30px]")}>
          {count}
        </span>
        <span className={cn("block tabular-nums text-qb-ink", big ? "text-[17px]" : "text-[14px] leading-[18px]")}>
          {money(amount)}
        </span>
      </span>
    </>
  );
  const cls = cn(
    "flex items-center rounded-[12px] border shadow-[0_1px_3px_rgba(16,24,40,0.06)]",
    big ? "min-h-[104px] gap-4 px-5" : "min-h-[76px] gap-2.5 px-3.5 py-1.5",
    t.card,
    href && "transition-shadow hover:shadow-[0_4px_14px_-6px_rgba(16,24,40,0.25)]",
  );
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Label, a big money figure, and a line of context under it. */
export function AmountTile({
  tone,
  icon,
  label,
  amount,
  sub,
  amountClassName,
  labelClassName,
}: {
  tone: TileTone;
  icon: BillIconName;
  label: string;
  amount: string;
  sub?: React.ReactNode;
  amountClassName?: string;
  labelClassName?: string;
}) {
  const t = TONES[tone];
  return (
    <div
      className={cn(
        "flex min-h-[104px] items-center gap-2.5 rounded-[12px] border px-3 shadow-[0_1px_3px_rgba(16,24,40,0.06)]",
        t.card,
      )}
    >
      <span className={cn("flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[12px]", t.icon)}>
        <BillIcon name={icon} size={28} />
      </span>
      <span className="min-w-0">
        <span className={cn("block truncate text-[14.5px] font-semibold text-qb-ink", labelClassName)}>{label}</span>
        <span
          className={cn("block truncate text-[23px] font-bold leading-tight tracking-[-0.01em] tabular-nums text-qb-ink", amountClassName)}
        >
          {amount}
        </span>
        {sub ? <span className="block truncate text-[13px] text-[#475569]">{sub}</span> : null}
      </span>
    </div>
  );
}

/* ── pills ─────────────────────────────────────────────────────────── */

const PILL: Record<string, string> = {
  Draft: "bg-[#E5E7EB] text-[#374151]",
  Open: "bg-[#DBEAFE] text-[#1D4ED8]",
  "Partially Paid": "bg-[#EDE5FF] text-[#6D28D9]",
  Paid: "bg-[#DCFCE7] text-[#15803D]",
  Overdue: "bg-[#FEE2E2] text-[#DC2626]",
  Voided: "bg-[#E5E7EB] text-[#4B5563]",
  Void: "bg-[#E5E7EB] text-[#4B5563]",
  Cleared: "bg-[#DCFCE7] text-[#15803D]",
  Issued: "bg-[#FEF3C7] text-[#B45309]",
  Received: "bg-[#DBEAFE] text-[#1D4ED8]",
  Billed: "bg-[#E0F2FE] text-[#0369A1]",
  Applied: "bg-[#EDE5FF] text-[#6D28D9]",
  Closed: "bg-[#E5E7EB] text-[#4B5563]",
  Cancelled: "bg-[#E5E7EB] text-[#4B5563]",
  "Partially Received": "bg-[#E0F2FE] text-[#0369A1]",
};

export function StatusPill({ status, tone }: { status: string; tone?: "openRed" }) {
  const cls =
    tone === "openRed" && status === "Open"
      ? "bg-[#FFE4E6] text-[#E11D48]"
      : (PILL[status] ?? "bg-[#E5E7EB] text-[#374151]");
  return (
    <span
      className={cn(
        "inline-flex h-[24px] min-w-[86px] items-center justify-center whitespace-nowrap rounded-full px-3 text-[13.5px] font-medium",
        cls,
      )}
    >
      {status}
    </span>
  );
}

/* ── pagination ────────────────────────────────────────────────────── */

export function pageWindow(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pages - 1, page + 1);
  if (start > 2) out.push("…");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < pages - 1) out.push("…");
  out.push(pages);
  return out;
}

/* ── form controls ─────────────────────────────────────────────────── */

export const fieldLabel = "mb-1 block text-[14.5px] font-medium text-qb-ink";
export const control =
  "h-[36px] w-full rounded-[8px] border border-[#CBD5E1] bg-white px-3 text-[15px] text-qb-ink " +
  "focus:border-[#2563EB] focus:shadow-[0_0_0_3px_rgba(37,99,235,0.15)] focus:outline-none " +
  "disabled:bg-[#F1F5F9] disabled:text-qb-inkMuted";

/* ── date ranges ───────────────────────────────────────────────────── */

export type RangeKey = "all" | "thisMonth" | "lastMonth" | "last30" | "last90" | "last4m" | "thisYear";

export const RANGE_LABELS: Record<RangeKey, string> = {
  all: "All Dates",
  thisMonth: "This Month",
  lastMonth: "Last Month",
  last30: "Last 30 Days",
  last90: "Last 90 Days",
  last4m: "Last 4 Months",
  thisYear: "This Year",
};

function isoOf(d: Date): string {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

/**
 * `today` comes from the server (yyyy-mm-dd) so the server render and the
 * browser agree on what "this month" is, whatever the viewer's time zone.
 */
export function rangeBounds(key: RangeKey, today: string): { from: string | null; to: string | null } {
  const [ty, tm, td] = today.split("-").map(Number);
  const now = new Date(ty, tm - 1, td);
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (key) {
    case "thisMonth":
      return { from: isoOf(new Date(y, m, 1)), to: isoOf(new Date(y, m + 1, 0)) };
    case "lastMonth":
      return { from: isoOf(new Date(y, m - 1, 1)), to: isoOf(new Date(y, m, 0)) };
    case "last30":
      return { from: isoOf(new Date(y, m, now.getDate() - 29)), to: isoOf(now) };
    case "last90":
      return { from: isoOf(new Date(y, m, now.getDate() - 89)), to: isoOf(now) };
    case "last4m":
      return { from: isoOf(new Date(y, m - 3, 1)), to: isoOf(new Date(y, m + 1, 0)) };
    case "thisYear":
      return { from: isoOf(new Date(y, 0, 1)), to: isoOf(new Date(y, 11, 31)) };
    default:
      return { from: null, to: null };
  }
}

export function rangeText(key: RangeKey, today: string): string {
  const { from, to } = rangeBounds(key, today);
  if (!from || !to) return RANGE_LABELS[key];
  return niceDate(from) + " – " + niceDate(to);
}

