"use client";

import * as React from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/money";
import type { VendorPanelData, VendorTransaction } from "@/lib/vendor-bills";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";

/**
 * Vendor Details: the right-hand column of the bill screen.
 *
 * It answers what a clerk checks before keying a bill: is this the right
 * supplier, what do we already owe them, is there a credit to use first, and
 * have we already entered this invoice number.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return MONTHS[Number(m) - 1] + " " + d + ", " + y;
}

function signed(amount: number): string {
  return (amount < 0 ? "-$" : "$") + formatMoney(Math.abs(amount));
}

function Section({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <section className="border-t border-qb-line">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-2 whitespace-nowrap text-[17px] font-bold text-qb-ink"
        >
          <BillIcon
            name="chevronDown"
            size={16}
            className={"transition-transform " + (open ? "" : "-rotate-90")}
          />
          {title}
        </button>
        {open ? right : null}
      </div>
      {open ? children : null}
    </section>
  );
}

function RelatedRow({
  icon,
  label,
  count,
  href,
}: {
  icon: BillIconName;
  label: string;
  count: number;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 px-4 py-[9px] text-[15px] text-qb-ink hover:bg-qb-menuHover"
    >
      <BillIcon name={icon} size={18} className="text-qb-blue" />
      <span className="flex-1">
        {label} ({count})
      </span>
      <BillIcon name="chevronRight" size={16} className="text-qb-inkMuted" />
    </Link>
  );
}

type Filter = "All" | VendorTransaction["type"];

export function VendorPanel({
  data,
  loading,
  canPay,
}: {
  data: VendorPanelData | null;
  loading: boolean;
  canPay: boolean;
}) {
  const [filter, setFilter] = React.useState<Filter>("All");
  const [collapsed, setCollapsed] = React.useState(false);

  const heading = (
    <div className="flex items-center justify-between px-4 py-3">
      <h2 className="text-[19px] font-bold text-qb-ink">Vendor Details</h2>
      <button
        type="button"
        aria-label={collapsed ? "Show vendor details" : "Hide vendor details"}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((c) => !c)}
        className="flex h-8 w-8 items-center justify-center rounded-[6px] text-qb-ink hover:bg-qb-menuHover"
      >
        <BillIcon name={collapsed ? "chevronDown" : "chevronUp"} size={18} />
      </button>
    </div>
  );

  if (collapsed) {
    return <aside className="rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">{heading}</aside>;
  }

  if (!data) {
    return (
      <aside className="rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
        {heading}
        <p className="border-t border-qb-line px-4 py-6 text-[15px] text-qb-inkMuted">
          {loading
            ? "Loading vendor…"
            : "Select a vendor to see what you owe them, their credits and recent activity."}
        </p>
      </aside>
    );
  }

  const rows = data.transactions.filter((t) => filter === "All" || t.type === filter).slice(0, 6);

  return (
    <aside
      className={
        "rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)] transition-opacity " +
        (loading ? "opacity-60" : "")
      }
      aria-busy={loading}
    >
      {heading}

      <div className="space-y-3 px-4 pb-4">
        <div className="flex items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-qb-lg bg-blue-50 text-qb-blue">
            <BillIcon name="user" size={28} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[18px] font-bold text-qb-ink">{data.companyName}</div>
            <div className="flex items-center justify-between gap-2 text-[14px] text-qb-inkMuted">
              <span>Vendor ID: {data.vendorNo}</span>
              <span
                className={
                  "rounded-full px-3 py-[2px] text-[13px] font-semibold " +
                  (data.isActive ? "bg-qb-okBg text-qb-greenDark" : "bg-qb-chromeDark text-qb-inkMuted")
                }
              >
                {data.isActive ? "Active" : "Inactive"}
              </span>
            </div>
          </div>
        </div>

        <ul className="space-y-1 text-[15px] text-qb-ink">
          {data.phone ? (
            <li className="flex items-center gap-3">
              <BillIcon name="phone" size={16} className="text-qb-inkMuted" />
              {data.phone}
            </li>
          ) : null}
          {data.email ? (
            <li className="flex items-center gap-3">
              <BillIcon name="mail" size={16} className="text-qb-inkMuted" />
              <a href={"mailto:" + data.email} className="truncate hover:underline">
                {data.email}
              </a>
            </li>
          ) : null}
          {data.address ? (
            <li className="flex items-center gap-3">
              <BillIcon name="pin" size={16} className="shrink-0 text-qb-inkMuted" />
              {data.address}
            </li>
          ) : null}
        </ul>

        <div className="grid grid-cols-3 divide-x divide-qb-line rounded-qb border border-qb-line bg-qb-chromeAlt py-2 text-center">
          <div>
            <div className="text-[13px] text-qb-inkMuted">YTD Purchases</div>
            <div className="text-[17px] font-bold tabular-nums text-qb-ink">
              ${formatMoney(data.ytdPurchases)}
            </div>
          </div>
          <div>
            <div className="text-[13px] text-qb-inkMuted">Open Balance</div>
            <div className="text-[17px] font-bold tabular-nums text-qb-red">
              ${formatMoney(data.openBalance)}
            </div>
          </div>
          <div>
            <div className="text-[13px] text-qb-inkMuted">Credit</div>
            <div className="text-[17px] font-bold tabular-nums text-qb-green">
              ${formatMoney(data.creditAvailable)}
            </div>
          </div>
        </div>
      </div>

      <Section
        title="Transaction History"
        right={
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            aria-label="Filter transaction history"
            className="h-8 w-[136px] rounded-qb border border-qb-field bg-white px-2 text-[13px] text-qb-ink"
          >
            <option value="All">All Transactions</option>
            <option value="Bill">Bills</option>
            <option value="Payment">Payments</option>
            <option value="Credit">Credits</option>
          </select>
        }
      >
        {rows.length === 0 ? (
          <p className="px-4 pb-3 text-[14px] text-qb-inkMuted">Nothing recorded yet.</p>
        ) : (
          <table className="w-full table-fixed text-[12.5px]">
            <thead>
              <tr className="border-y border-qb-line bg-qb-chromeAlt text-left font-semibold text-qb-ink">
                <th className="w-[84px] py-2 pl-3 pr-1">Date</th>
                <th className="w-[62px] px-1 py-2">Type</th>
                <th className="px-1 py-2">Ref No.</th>
                <th className="w-[76px] px-1 py-2 text-right">Amount</th>
                <th className="w-[82px] py-2 pl-1 pr-3 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.key} className="border-b border-qb-line last:border-b-0">
                  <td className="whitespace-nowrap py-[7px] pl-3 pr-1">{shortDate(t.date)}</td>
                  <td className="truncate px-1 py-[7px]">{t.type}</td>
                  <td className="truncate px-1 py-[7px]">
                    {t.href ? (
                      <Link href={t.href} className="font-medium text-qb-blue hover:underline">
                        {t.refNo}
                      </Link>
                    ) : (
                      <span className="font-medium text-qb-blue">{t.refNo}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-1 py-[7px] text-right tabular-nums">{signed(t.amount)}</td>
                  <td className="whitespace-nowrap py-[7px] pl-1 pr-3 text-right tabular-nums">
                    {signed(t.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="px-4 py-3 text-right">
          <Link
            href={"/dashboard/bills/activity?vendor=" + data.id}
            className="inline-flex items-center gap-2 text-[14px] font-semibold text-qb-blue hover:underline"
          >
            View Full Vendor Activity
            <BillIcon name="arrowRight" size={16} />
          </Link>
        </div>
      </Section>

      <Section title="Related Documents">
        <div className="pb-2">
          <RelatedRow
            icon="cart"
            label="Purchase Orders"
            count={data.related.purchaseOrders}
            href={"/dashboard/purchase-orders?vendor=" + data.id}
          />
          <RelatedRow
            icon="doc"
            label="Receipts / Receive Inventory"
            count={data.related.receipts}
            href={"/dashboard/bills/activity?vendor=" + data.id + "&type=Receipt"}
          />
          <RelatedRow
            icon="list"
            label="Open Bills"
            count={data.related.openBills}
            href={
              canPay
                ? "/dashboard/bills?filter=unpaid&vendor=" + data.id
                : "/dashboard/bills/activity?vendor=" + data.id + "&type=Bill"
            }
          />
          <RelatedRow
            icon="refresh"
            label="Vendor Credits"
            count={data.related.vendorCredits}
            href={"/dashboard/bills/activity?vendor=" + data.id + "&type=Credit"}
          />
        </div>
      </Section>
    </aside>
  );
}
