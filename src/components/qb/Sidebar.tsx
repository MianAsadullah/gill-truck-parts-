"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { linkKey, matchScore, type NavIcon, type NavNode } from "@/components/qb/nav";

/**
 * The sidebar.
 *
 * Deep navy, 203px, top-level destinations with groups that open in place.
 * The group holding the current page opens itself and shows a solid blue
 * header; the page itself is a brighter blue pill inside the group. Every
 * measurement here was taken from the approved mockup at 1672px wide.
 */

const ICONS: Record<NavIcon, React.ReactNode> = {
  dashboard: (
    <>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9v11h13V9" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  customers: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
      <path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4" />
      <path d="M18 14.3c2.1.7 3.5 2.7 3.5 5.7" />
    </>
  ),
  vendors: (
    <>
      <rect x="3" y="12" width="18" height="8" rx="1.5" />
      <path d="M6 12V8h12v4" />
      <path d="M9 8V4.5h6V8" />
      <path d="M7 15.5h2M11 15.5h2M15 15.5h2" />
    </>
  ),
  inventory: (
    <>
      <path d="M12 2.8 20.5 7.5v9L12 21.2 3.5 16.5v-9z" />
      <path d="m3.5 7.5 8.5 4.7 8.5-4.7M12 12.2v9" />
    </>
  ),
  sales: (
    <>
      <path d="M2.5 3.5h2.2l2.4 11.2h11.2l2-8H5.6" />
      <circle cx="9" cy="19" r="1.4" />
      <circle cx="17" cy="19" r="1.4" />
    </>
  ),
  purchases: (
    <>
      <path d="M2.5 3.5h2.2l2.4 11.2h11.2l2-8H5.6" />
      <path d="M6.6 10.7h12.2" />
      <circle cx="9" cy="19" r="1.4" />
      <circle cx="17" cy="19" r="1.4" />
    </>
  ),
  warranty: (
    <>
      <path d="M12 3 19.5 6v5.5c0 4.6-3.1 8-7.5 9.5-4.4-1.5-7.5-4.9-7.5-9.5V6z" />
      <path d="m8.7 12 2.3 2.3 4.4-4.6" />
    </>
  ),
  reports: (
    <>
      <path d="M3.5 20.5h17" />
      <path d="M6 20.5V13M10 20.5V8M14 20.5V11M18 20.5V5" />
    </>
  ),
  accounting: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2" />
      <path d="M4 9h16M9.5 9v11.5" />
      <path d="M8 6.3h8M13 13h4M13 16.5h4" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
    </>
  ),
};

function Icon({ name }: { name: NavIcon }) {
  return (
    <svg
      width="20"
      height="20"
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

function Chevron({ up }: { up: boolean }) {
  return (
    <svg
      width="12"
      height="8"
      viewBox="0 0 12 8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("shrink-0 transition-transform duration-150", up && "rotate-180")}
    >
      <path d="M1 1.5 6 6.5l5-5" />
    </svg>
  );
}

const ROW =
  "flex w-full h-[41px] shrink-0 items-center pl-[11px] pr-[11px] text-[14.5px] tracking-[-0.01em] text-white " +
  "transition-colors duration-150";
const ROW_ACTIVE = "bg-gradient-to-b from-[#0B57BE] to-[#004BAE] font-semibold";
const ROW_IDLE = "font-medium hover:bg-white/[0.07]";

export function Sidebar({ nav }: { nav: NavNode[] }) {
  const pathname = usePathname();

  // The single link that owns the current page.
  const activeKey = React.useMemo(() => {
    let best = -1;
    let key: string | null = null;
    for (const node of nav) {
      const links = node.kind === "group" ? node.children : [node];
      for (const link of links) {
        const score = matchScore(link, pathname);
        if (score > best) {
          best = score;
          key = linkKey(link);
        }
      }
    }
    return key;
  }, [nav, pathname]);

  const activeGroup = React.useMemo(() => {
    for (const node of nav) {
      if (node.kind === "group" && node.children.some((c) => linkKey(c) === activeKey)) {
        return node.label;
      }
    }
    return null;
  }, [nav, activeKey]);

  const [open, setOpen] = React.useState<string[]>(activeGroup ? [activeGroup] : []);

  // Arriving on a page opens the group it lives in.
  React.useEffect(() => {
    if (activeGroup) {
      setOpen((prev) => (prev.includes(activeGroup) ? prev : [...prev, activeGroup]));
    }
  }, [activeGroup]);

  function toggle(label: string) {
    setOpen((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label],
    );
  }

  return (
    <nav
      aria-label="Main navigation"
      className="qb-no-print flex w-[203px] shrink-0 select-none flex-col bg-[#0A1E40]"
    >
      <div className="qb-sidebar-scroll flex min-h-0 flex-1 flex-col gap-[5px] overflow-y-auto overflow-x-hidden pb-4 pl-3 pr-[6px] pt-[15px]">
        {nav.map((node) => {
          if (node.kind === "link") {
            const active = linkKey(node) === activeKey;
            return (
              <Link
                key={linkKey(node)}
                href={node.href}
                title={node.label}
                aria-current={active ? "page" : undefined}
                className={cn(ROW, "rounded-[8px]", active ? ROW_ACTIVE : ROW_IDLE)}
              >
                <Icon name={node.icon} />
                <span className="ml-[18px] truncate">{node.label}</span>
              </Link>
            );
          }

          const isOpen = open.includes(node.label);
          const groupActive = activeGroup === node.label;
          const panelId = "nav-group-" + node.label.replace(/[^a-z]+/gi, "-").toLowerCase();

          return (
            <div key={node.label} className={cn("shrink-0", isOpen && "mb-[5px]")}>
              <button
                type="button"
                onClick={() => toggle(node.label)}
                title={node.label}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className={cn(
                  ROW,
                  isOpen ? "rounded-t-[8px]" : "rounded-[8px]",
                  groupActive ? ROW_ACTIVE : ROW_IDLE,
                )}
              >
                <Icon name={node.icon} />
                <span className="ml-[18px] flex-1 truncate text-left">{node.label}</span>
                <Chevron up={isOpen} />
              </button>

              {isOpen ? (
                <div
                  id={panelId}
                  className="relative flex flex-col gap-px rounded-b-[8px] bg-[#152B50] py-[5px] pl-2 pr-[5px]"
                >
                  <span
                    aria-hidden="true"
                    className="absolute bottom-[5px] left-[18px] top-[5px] w-px bg-white/[0.07]"
                  />
                  {node.children.map((child) => {
                    const active = linkKey(child) === activeKey;
                    return (
                      <Link
                        key={linkKey(child)}
                        href={child.href}
                        title={child.label}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex h-9 items-center rounded-[7px] pl-[22px] pr-1 text-[13px] tracking-[-0.01em]",
                          "transition-colors duration-150",
                          active
                            ? "bg-gradient-to-b from-[#1867D0] to-[#0D58C3] font-medium text-white shadow-[0_2px_8px_-3px_rgba(0,0,0,0.5)]"
                            : "text-white/90 hover:bg-white/[0.06] hover:text-white",
                        )}
                      >
                        <span className="truncate">{child.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
