"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";

/**
 * The menu bar.
 *
 * QuickBooks' menu structure — File / Edit / View / Lists / Customers /
 * Vendors / Reports / Window / Help — in a modern bar: rail toggle on the
 * left, global search, notifications and the user chip on the right.
 *
 * The desktop behaviours that make it fast are kept:
 *   - click a top-level item to open it
 *   - once open, hovering a sibling switches to it without clicking
 *   - Esc closes; clicking anywhere else closes
 *   - items show their keyboard shortcut right-aligned
 */

export interface MenuItem {
  label: string;
  href?: string;
  shortcut?: string;
  disabled?: boolean;
  separator?: false;
}
interface Separator {
  separator: true;
}
export type MenuEntry = MenuItem | Separator;

export interface Menu {
  label: string;
  items: MenuEntry[];
}

export const APP_MENUS: Menu[] = [
  {
    label: "File",
    items: [
      { label: "New Invoice", href: "/dashboard/invoices/new", shortcut: "Ctrl+I" },
      { label: "New Purchase Order", href: "/dashboard/purchase-orders/new" },
      { separator: true },
      { label: "Print Forms...", href: "/dashboard/invoices", shortcut: "Ctrl+P" },
      { separator: true },
      { label: "Sign Out", href: "/logout" },
    ],
  },
  {
    label: "Edit",
    items: [
      { label: "Find Transactions...", href: "/dashboard/invoices", shortcut: "Ctrl+F" },
      { label: "Preferences...", href: "/dashboard/settings" },
    ],
  },
  {
    label: "View",
    items: [
      { label: "Home Page", href: "/dashboard" },
      { label: "Open Windows List", disabled: true },
    ],
  },
  {
    label: "Lists",
    items: [
      { label: "Item List", href: "/dashboard/items", shortcut: "Ctrl+L" },
      { label: "Chart of Accounts", href: "/dashboard/accounting/accounts", shortcut: "Ctrl+A" },
      { label: "Fixed Asset Register", href: "/dashboard/accounting/assets" },
      { label: "Customer Center", href: "/dashboard/customers" },
      { label: "Vendor Center", href: "/dashboard/vendors" },
      { separator: true },
      { label: "Terms List", href: "/dashboard/settings" },
      { label: "Sales Tax Codes", href: "/dashboard/settings" },
    ],
  },
  {
    label: "Customers",
    items: [
      { label: "Create Invoices", href: "/dashboard/invoices/new", shortcut: "Ctrl+I" },
      { label: "Receive Payments", href: "/dashboard/payments/new" },
      { label: "Customer Center", href: "/dashboard/customers" },
      { separator: true },
      { label: "Create Statements", href: "/dashboard/statements" },
      { label: "A/R Aging Summary", href: "/dashboard/accounting/ar-aging" },
    ],
  },
  {
    label: "Vendors",
    items: [
      { label: "Create Purchase Orders", href: "/dashboard/purchase-orders/new" },
      { label: "Receive Inventory", href: "/dashboard/purchase-orders?filter=receivable" },
      { label: "Enter Bills", href: "/dashboard/bills/new" },
      { label: "Pay Bills", href: "/dashboard/bills?filter=unpaid" },
      { separator: true },
      { label: "Write Cheque", href: "/dashboard/cheques/new" },
      { label: "Cheque Register", href: "/dashboard/cheques" },
      { label: "Reconcile Accounts", href: "/dashboard/accounting/reconcile" },
      { separator: true },
      { label: "A/P Aging Summary", href: "/dashboard/accounting/ap-aging" },
    ],
  },
  {
    label: "Reports",
    items: [
      { label: "Sales by Item Summary", href: "/dashboard/reports/sales-summary" },
      { label: "Inventory Valuation", href: "/dashboard/reports/inventory-valuation" },
      { label: "Sales Tax Liability", href: "/dashboard/reports/sales-tax" },
      { separator: true },
      { label: "Profit & Loss", href: "/dashboard/reports/profit-loss" },
      { label: "Balance Sheet", href: "/dashboard/reports/balance-sheet" },
      { separator: true },
      { label: "Trial Balance", href: "/dashboard/accounting/trial-balance" },
      { label: "General Ledger", href: "/dashboard/accounting/general-ledger" },
      { separator: true },
      { label: "Make General Journal Entries", href: "/dashboard/accounting/journal/new" },
      { label: "General Journal", href: "/dashboard/accounting/journal" },
      { separator: true },
      { label: "Close the Books", href: "/dashboard/accounting/close-books" },
      { separator: true },
      { label: "Audit Trail", href: "/dashboard/audit" },
    ],
  },
  { label: "Window", items: [{ label: "Close All", disabled: true }] },
  { label: "Help", items: [{ label: "Keyboard Shortcuts", disabled: true }] },
];

export function QbMenuBar({
  menus = APP_MENUS,
  onToggleRail,
  railCollapsed,
  userLabel,
  roleLabel,
  userInitials,
}: {
  menus?: Menu[];
  onToggleRail: () => void;
  railCollapsed: boolean;
  userLabel: string;
  roleLabel: string;
  userInitials: string;
}) {
  const [openIndex, setOpenIndex] = React.useState<number | null>(null);
  const [userOpen, setUserOpen] = React.useState(false);
  const barRef = React.useRef<HTMLDivElement>(null);
  const router = useRouter();

  React.useEffect(() => {
    if (openIndex === null && !userOpen) return;
    function onDocMouseDown(event: MouseEvent) {
      if (!barRef.current?.contains(event.target as Node)) {
        setOpenIndex(null);
        setUserOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenIndex(null);
        setUserOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openIndex, userOpen]);

  // Global accelerators, the way the desktop app does them.
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (typing && event.key.toLowerCase() !== "i") return;

      const map: Record<string, string> = {
        i: "/dashboard/invoices/new",
        l: "/dashboard/items",
        a: "/dashboard/accounting/accounts",
      };
      const href = map[event.key.toLowerCase()];
      if (href) {
        event.preventDefault();
        router.push(href);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [router]);

  return (
    <div
      ref={barRef}
      className="qb-menubar qb-chrome-nosel relative qb-no-print px-2 gap-0.5"
    >
      {/* Rail toggle */}
      <button
        type="button"
        onClick={onToggleRail}
        aria-label={railCollapsed ? "Expand navigation" : "Collapse navigation"}
        aria-expanded={!railCollapsed}
        className="w-[34px] h-[34px] shrink-0 rounded-qb flex items-center
                   justify-center text-qb-inkMuted hover:bg-qb-menuHover
                   hover:text-qb-blue transition-colors duration-qb mr-1"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>

      {menus.map((menu, index) => (
        <div key={menu.label} className="relative">
          <div
            className={cn(
              "qb-menubar-item",
              openIndex === index && "qb-menubar-item-open",
            )}
            onMouseDown={(e) => {
              e.preventDefault();
              setUserOpen(false);
              setOpenIndex(openIndex === index ? null : index);
            }}
            onMouseEnter={() => openIndex !== null && setOpenIndex(index)}
            role="button"
            tabIndex={0}
            aria-haspopup="menu"
            aria-expanded={openIndex === index}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setOpenIndex(openIndex === index ? null : index);
              }
            }}
          >
            {menu.label}
          </div>

          {openIndex === index ? (
            <div className="qb-dropdown left-0 top-full mt-1" role="menu">
              {menu.items.map((entry, i) =>
                "separator" in entry && entry.separator ? (
                  <div key={"sep-" + i} className="qb-dropdown-sep" role="separator" />
                ) : (
                  (() => {
                    const item = entry as MenuItem;
                    const content = (
                      <>
                        <span>{item.label}</span>
                        {item.shortcut ? (
                          <span className="text-qb-xs text-qb-inkDisabled font-qbMono">
                            {item.shortcut}
                          </span>
                        ) : null}
                      </>
                    );
                    if (item.disabled || !item.href) {
                      return (
                        <div
                          key={item.label}
                          className="qb-dropdown-item qb-dropdown-item-disabled"
                          role="menuitem"
                          aria-disabled="true"
                        >
                          {content}
                        </div>
                      );
                    }
                    return (
                      <Link
                        key={item.label}
                        href={item.href}
                        className="qb-dropdown-item"
                        role="menuitem"
                        onClick={() => setOpenIndex(null)}
                      >
                        {content}
                      </Link>
                    );
                  })()
                ),
              )}
            </div>
          ) : null}
        </div>
      ))}

      {/* Right-hand utilities */}
      <div className="ml-auto flex items-center gap-1 pr-1">
        <Link
          href="/dashboard/items"
          title="Search items"
          aria-label="Search items"
          className="w-[34px] h-[34px] rounded-qb flex items-center justify-center
                     text-qb-inkMuted hover:bg-qb-menuHover hover:text-qb-blue
                     transition-colors duration-qb"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m16.5 16.5 4 4" />
          </svg>
        </Link>

        <Link
          href="/dashboard/invoices?status=open"
          title="Open items needing attention"
          aria-label="Notifications"
          className="w-[34px] h-[34px] rounded-qb flex items-center justify-center
                     text-qb-inkMuted hover:bg-qb-menuHover hover:text-qb-blue
                     transition-colors duration-qb relative"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
            <path d="M10.5 21a2 2 0 0 0 3 0" />
          </svg>
          <span
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-qb-red
                       ring-2 ring-white"
            aria-hidden="true"
          />
        </Link>

        <div className="w-px h-6 bg-qb-line mx-1" aria-hidden="true" />

        {/* User chip */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setOpenIndex(null);
              setUserOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={userOpen}
            className={cn(
              "flex items-center gap-2 h-[38px] pl-1 pr-2 rounded-full",
              "transition-colors duration-qb",
              userOpen ? "bg-qb-menuHover" : "hover:bg-qb-menuHover",
            )}
          >
            <span
              className="w-[30px] h-[30px] rounded-full bg-qb-blue text-white
                         text-qb-xs font-bold flex items-center justify-center"
              aria-hidden="true"
            >
              {userInitials}
            </span>
            <span className="text-qb font-medium text-qb-ink hidden lg:inline max-w-[230px] truncate">
              {userLabel}
            </span>
            <svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="text-qb-inkMuted" aria-hidden="true">
              <path d="M1 1.5 6 6.5l5-5" />
            </svg>
          </button>

          {userOpen ? (
            <div className="qb-dropdown right-0 top-full mt-1" role="menu">
              <div className="px-4 py-2 border-b border-qb-line mb-1">
                <div className="text-qb font-semibold text-qb-ink">{userLabel}</div>
                <div className="text-qb-xs text-qb-inkMuted">{roleLabel}</div>
              </div>
              <Link
                href="/dashboard/settings"
                className="qb-dropdown-item"
                role="menuitem"
                onClick={() => setUserOpen(false)}
              >
                <span>Preferences</span>
              </Link>
              <Link
                href="/logout"
                className="qb-dropdown-item"
                role="menuitem"
                onClick={() => setUserOpen(false)}
              >
                <span>Sign Out</span>
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
