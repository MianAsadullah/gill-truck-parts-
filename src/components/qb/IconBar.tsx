"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { BRANDING } from "@/lib/branding";
import { IconBriefcase } from "@/components/qb/icons";

/**
 * The navigation rail.
 *
 * Deep navy, full height, with the product wordmark at the top and the
 * signed-in user at the bottom. The active route is a filled blue pill —
 * the one strong accent in the rail, so the eye finds "where am I" without
 * reading.
 *
 * Collapsing is controlled by AppShell (the toggle lives in the menu bar).
 * Collapsed, the rail keeps the icons and drops the labels; every item gets
 * a `title` so hovering still names it.
 */

export interface ShortcutItem {
  label: string;
  href: string;
  icon: IconName;
  permission?: string;
  badge?: number;
}

export interface ShortcutSection {
  title: string;
  items: ShortcutItem[];
}

export type IconName =
  | "home"
  | "createInvoice"
  | "invoice"
  | "customer"
  | "vendor"
  | "po"
  | "receive"
  | "bill"
  | "item"
  | "report"
  | "ledger"
  | "audit"
  | "settings"
  | "payment"
  | "cheque"
  | "credit"
  | "core"
  | "warranty"
  | "vendorCredit"
  | "deposit"
  | "reconcile";

/**
 * Inline 18px glyphs on a 24px grid, stroked rather than filled to match a
 * modern icon set. Deliberately not an icon library: the whole set is about
 * 2KB of path data, and shipping 1,500 icons to render thirteen is a poor
 * trade on a counter terminal.
 */
const ICONS: Record<IconName, React.ReactNode> = {
  vendorCredit: (
    <>
      <path d="M3 8h18v12H3z" />
      <path d="M6 8V5h12v3" />
      <path d="M8 14h8" />
    </>
  ),
  // Two columns with a tick: the statement beside the ledger, agreed.
  reconcile: (
    <>
      <path d="M4 5h7M4 9h7M4 13h5" />
      <path d="M14.5 14.5 17 17l4.5-5" />
      <path d="M4 19h7" />
    </>
  ),
  deposit: (
    <>
      <path d="M12 21V11m0 0 3.5 3.5M12 11l-3.5 3.5" />
      <path d="M4 7.5 12 3l8 4.5" />
      <path d="M4 7.5V9h16V7.5" />
    </>
  ),
  warranty: (
    <>
      <path d="M12 3l7.5 3v6c0 4.2-3 7.6-7.5 9-4.5-1.4-7.5-4.8-7.5-9V6z" />
      <path d="M9 12l2.2 2.2L15.5 10" />
    </>
  ),
  credit: (
    <>
      <path d="M5 3h9l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5M8 14h8" />
    </>
  ),
  core: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
    </>
  ),
  cheque: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 10h6M6 14h3" />
      <path d="M14 15c1-1.6 2-1.6 3 0s2 1.6 3 0" />
    </>
  ),
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  createInvoice: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8.5v7M8.5 12h7" />
    </>
  ),
  invoice: (
    <>
      <path d="M5 3h9l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5M8 13h8M8 17h5" />
    </>
  ),
  customer: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  vendor: (
    <>
      <path d="M3 8h18v12H3z" />
      <path d="M6 8V5h12v3M9 14h6" />
    </>
  ),
  po: (
    <>
      <path d="M5 3h14v18H5z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </>
  ),
  receive: (
    <>
      <path d="M12 3v10m0 0 4-4m-4 4-4-4" />
      <path d="M4 17v3h16v-3" />
    </>
  ),
  bill: (
    <>
      <path d="M4 3h16v18l-2.5-1.5L15 21l-3-1.5L9 21l-2.5-1.5L4 21z" />
      <path d="M8 8h8M8 12h8" />
    </>
  ),
  item: (
    <>
      <path d="M12 2.5 21 7v10l-9 4.5L3 17V7z" />
      <path d="M3 7l9 4.5L21 7M12 11.5V21" />
    </>
  ),
  report: (
    <>
      <path d="M4 20h16" />
      <path d="M7 20v-7M12 20V5M17 20v-10" />
    </>
  ),
  ledger: (
    <>
      <path d="M5 3h14v18H5z" />
      <path d="M5 8h14M10 8v13" />
    </>
  ),
  audit: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 21 21" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
    </>
  ),
  payment: (
    <>
      <path d="M2.5 6h19v12h-19z" />
      <path d="M2.5 10h19M6 14.5h4" />
    </>
  ),
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {ICONS[name]}
    </svg>
  );
}

/** The product mark: a rounded-square badge with a simple cube glyph. */
function BrandMark() {
  return (
    <span
      className="w-9 h-9 shrink-0 rounded-qb bg-qb-blue flex items-center
                 justify-center shadow-[0_2px_10px_-2px_rgba(37,99,235,0.8)]"
      aria-hidden="true"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2.5 21 7v10l-9 4.5L3 17V7z" />
        <path d="M3 7l9 4.5L21 7M12 11.5V21" />
      </svg>
    </span>
  );
}

export function QbIconBar({
  sections,
  userLabel,
  roleLabel,
  userInitials,
  collapsed,
}: {
  sections: ShortcutSection[];
  userLabel: string;
  roleLabel: string;
  userInitials: string;
  collapsed: boolean;
}) {
  const pathname = usePathname();

  return (
    <nav
      className={cn(
        // The rail itself does not scroll: the shortcut list does, so the
        // wordmark and the signed-in user stay pinned. With the larger type
        // the list can overflow 900px of height, and a user card that
        // scrolled out of view took the sign-out route with it.
        "qb-iconbar qb-chrome-nosel shrink-0 overflow-hidden",
        "qb-no-print transition-[width] duration-200",
        collapsed ? "w-[72px]" : "w-[248px]",
      )}
      aria-label="Main navigation"
    >
      {/* Wordmark */}
      <div
        className={cn(
          "h-[56px] shrink-0 flex items-center gap-3 border-b border-white/10",
          collapsed ? "justify-center px-0" : "px-4",
        )}
      >
        <BrandMark />
        {!collapsed ? (
          <span className="text-white font-semibold text-qb-lg truncate">
            {BRANDING.productName}
          </span>
        ) : null}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-3">
        {sections.map((section) => (
          <div key={section.title}>
            {!collapsed ? (
              <div className="qb-iconbar-section">{section.title}</div>
            ) : (
              <div className="h-px bg-white/10 mx-4 my-3" aria-hidden="true" />
            )}
            {section.items.map((item) => {
              // Exact match for the home route so it is not active
              // everywhere; prefix match for the rest so /invoices/new
              // still lights up Invoices.
              const active =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname.startsWith(item.href.split("?")[0]);
              return (
                <Link
                  key={item.href + item.label}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "qb-iconbar-item",
                    active && "qb-iconbar-item-active",
                    collapsed && "justify-center mx-2 px-0",
                  )}
                >
                  <Icon name={item.icon} />
                  {!collapsed ? (
                    <span className="truncate flex-1">{item.label}</span>
                  ) : null}
                  {item.badge ? (
                    <span
                      className={cn(
                        "bg-qb-red text-white text-qb-xs font-semibold leading-none",
                        "rounded-full min-w-[20px] h-[20px] px-1.5",
                        "inline-flex items-center justify-center",
                        collapsed &&
                          "absolute translate-x-3 -translate-y-3 min-w-[16px] h-[16px] px-1",
                      )}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </div>
        ))}
      </div>

      {/* Signed-in user */}
      <div className="shrink-0 p-3 border-t border-white/10">
        <div
          className={cn(
            "flex items-center gap-2.5 rounded-qb bg-white/[0.07] px-2.5 py-2.5",
            collapsed && "justify-center px-0 py-2",
          )}
          title={collapsed ? userLabel + " — " + roleLabel : undefined}
        >
          <span
            className="w-7 h-7 shrink-0 rounded-qb bg-white/10 text-white
                       flex items-center justify-center"
            aria-hidden="true"
          >
            <IconBriefcase size={16} />
          </span>
          {!collapsed ? (
            <>
              {/*
                Deliberately smaller than the navigation items. The mockup
                does the same: at nav size, "Manpreet Gill (MG)" does not fit
                the rail, and this card is reference information rather than
                something you read while navigating.
              */}
              <span className="min-w-0 flex-1">
                <span className="block text-white text-qb-xs font-semibold truncate">
                  {userLabel}
                </span>
                <span className="block text-white/45 text-qb-xs truncate">
                  {roleLabel}
                </span>
              </span>
            </>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
