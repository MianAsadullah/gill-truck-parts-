"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { BillIcon, type BillIconName } from "@/components/purchasing/bill-icons";
import { control, pageWindow, rangeText, RANGE_LABELS, type RangeKey } from "@/components/purchasing/bills-kit";

/** Interactive pieces of the bills workspace: menus, pagination, date ranges, CSV. */

/* ── menus ─────────────────────────────────────────────────────────── */

export interface MenuItem {
  label: string;
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  icon?: BillIconName;
}

export function Menu({
  items,
  align = "right",
  children,
  className,
  label,
}: {
  items: MenuItem[];
  align?: "left" | "right";
  children: React.ReactNode;
  className?: string;
  label: string;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={className}
      >
        {children}
      </button>
      {open ? (
        <div
          role="menu"
          className={cn(
            "absolute top-full z-50 mt-1.5 min-w-[210px] rounded-[10px] border border-qb-line bg-white py-1.5 shadow-qb-dropdown",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) =>
            item.href && !item.disabled ? (
              <Link
                key={item.label}
                href={item.href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className={cn(
                  "mx-1.5 flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[14.5px] hover:bg-qb-menuHover",
                  item.danger ? "text-qb-red" : "text-qb-ink",
                )}
              >
                {item.icon ? <BillIcon name={item.icon} size={16} /> : null}
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect?.();
                }}
                className={cn(
                  "mx-1.5 flex w-[calc(100%-12px)] items-center gap-2.5 rounded-[7px] px-3 py-2 text-left text-[14.5px] hover:bg-qb-menuHover disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent",
                  item.danger ? "text-qb-red" : "text-qb-ink",
                )}
              >
                {item.icon ? <BillIcon name={item.icon} size={16} /> : null}
                {item.label}
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Blue "New Bill" with its dropdown half, as in the mockup. */
export function NewBillSplit({
  canEnter,
  canCredit,
  canReceive,
  canPay,
  vendorId,
}: {
  canEnter: boolean;
  canCredit: boolean;
  canReceive: boolean;
  canPay: boolean;
  vendorId?: string | null;
}) {
  if (!canEnter) return null;
  const q = vendorId ? "?vendor=" + vendorId : "";
  return (
    <div className="inline-flex rounded-[8px] shadow-[0_1px_2px_rgba(16,24,40,0.15)]">
      <Link
        href={"/dashboard/bills/new" + q}
        className="inline-flex h-[40px] items-center gap-2 rounded-l-[8px] bg-[#1A56DB] pl-4 pr-5 text-[15px] font-semibold text-white hover:bg-[#1747B8]"
      >
        <BillIcon name="plus" size={18} />
        New Bill
      </Link>
      <Menu
        label="More ways to start"
        className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-r-[8px] border-l border-white/25 bg-[#1A56DB] text-white hover:bg-[#1747B8]"
        items={[
          { label: "New bill", href: "/dashboard/bills/new" + q, icon: "doc" },
          { label: "New vendor credit", href: "/dashboard/vendor-credits/new" + q, icon: "refresh", disabled: !canCredit },
          { label: "Receive inventory", href: "/dashboard/purchase-orders?filter=receivable", icon: "box", disabled: !canReceive },
          { label: "Pay bills", href: "/dashboard/bills?filter=unpaid" + (vendorId ? "&vendor=" + vendorId : ""), icon: "card", disabled: !canPay },
        ]}
      >
        <BillIcon name="chevronDown" size={18} />
      </Menu>
    </div>
  );
}

export function MoreMenu({ items }: { items: MenuItem[] }) {
  return (
    <Menu
      label="More actions"
      items={items}
      className="inline-flex h-[40px] w-[44px] items-center justify-center rounded-[8px] border border-[#CBD5E1] bg-white text-qb-ink shadow-[0_1px_2px_rgba(16,24,40,0.06)] hover:bg-[#F1F5FB]"
    >
      <BillIcon name="dots" size={22} />
    </Menu>
  );
}

/* ── pagination ────────────────────────────────────────────────────── */

export function Pager({
  page,
  pages,
  onPage,
  windowed = true,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
  windowed?: boolean;
}) {
  const nums = windowed ? pageWindow(page, Math.max(1, pages)) : Array.from({ length: Math.max(1, pages) }, (_, i) => i + 1);
  const cell =
    "inline-flex h-[36px] min-w-[36px] items-center justify-center rounded-[7px] border px-2 text-[15px] transition-colors";
  return (
    <div className="flex items-center gap-1.5" aria-label="Pages">
      <button
        type="button"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        className={cn(cell, "border-[#D5DDE8] bg-white text-qb-ink hover:bg-[#F1F5FB] disabled:opacity-40")}
      >
        <BillIcon name="chevronLeft" size={17} />
      </button>
      {nums.map((n, i) =>
        n === "…" ? (
          <span key={"e" + i} className="px-1 text-qb-inkMuted">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            aria-current={n === page ? "page" : undefined}
            onClick={() => onPage(n)}
            className={cn(
              cell,
              n === page
                ? "border-[#1A56DB] bg-[#1A56DB] font-semibold text-white"
                : "border-[#D5DDE8] bg-white text-qb-ink hover:bg-[#F1F5FB]",
            )}
          >
            {n}
          </button>
        ),
      )}
      <button
        type="button"
        aria-label="Next page"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        className={cn(cell, "border-[#D5DDE8] bg-white text-qb-ink hover:bg-[#F1F5FB] disabled:opacity-40")}
      >
        <BillIcon name="chevronRight" size={17} />
      </button>
    </div>
  );
}

/** A select that reads like the mockup's date-range control. */
export function DateRangeSelect({
  value,
  onChange,
  options,
  className,
  ariaLabel,
  today,
}: {
  value: RangeKey;
  onChange: (v: RangeKey) => void;
  options: RangeKey[];
  className?: string;
  ariaLabel: string;
  today: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <BillIcon
        name="calendar"
        size={18}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#475569]"
      />
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value as RangeKey)}
        className={cn(control, "pl-10")}
      >
        {options.map((k) => (
          <option key={k} value={k}>
            {k === "all" ? RANGE_LABELS[k] : rangeText(k, today)}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ── CSV ───────────────────────────────────────────────────────────── */

export function downloadCsv(fileName: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const text = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
