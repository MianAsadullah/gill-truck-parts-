"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { BRANDING } from "@/lib/branding";

/**
 * The header across the top of every screen: product wordmark, the company
 * whose books are open, global search, alerts, help and the signed-in user.
 *
 * Ctrl+K jumps to search from anywhere. The old desktop accelerators still
 * work: Ctrl+I new invoice, Ctrl+L item list, Ctrl+A chart of accounts.
 */

export interface TopBarNotification {
  key: string;
  label: string;
  detail: string;
  href: string;
}

export interface TopBarSearchScope {
  label: string;
  /** Ends in "?q=" or "&q="; the query is appended. */
  href: string;
}

export interface TopBarPage {
  label: string;
  href: string;
  section: string | null;
}

export interface TopBarProps {
  companyName: string;
  userFullName: string;
  roleLabel: string;
  canSettings: boolean;
  notifications: TopBarNotification[];
  searchScopes: TopBarSearchScope[];
  pages: TopBarPage[];
}

type Panel = "company" | "alerts" | "help" | "user" | null;

const SHORTCUTS: [string, string][] = [
  ["Ctrl + K", "Search"],
  ["Ctrl + I", "New invoice"],
  ["Ctrl + L", "Item list"],
  ["Ctrl + A", "Chart of accounts"],
];

function Glyph({ children, size = 24 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function Caret() {
  return (
    <svg
      width="14"
      height="8"
      viewBox="0 0 12 8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 1.5 6 6.5l5-5" />
    </svg>
  );
}

interface Result {
  key: string;
  href: string;
  title: React.ReactNode;
  hint: string;
}

export function TopBar({
  companyName,
  userFullName,
  roleLabel,
  canSettings,
  notifications,
  searchScopes,
  pages,
}: TopBarProps) {
  const router = useRouter();
  const barRef = React.useRef<HTMLElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [panel, setPanel] = React.useState<Panel>(null);
  const [query, setQuery] = React.useState("");
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);

  const firstName = userFullName.trim().split(/\s+/)[0] || userFullName;
  const initial = (firstName[0] ?? "?").toUpperCase();
  const brandRest = BRANDING.productName.replace(BRANDING.productShort, "").trim();

  // Close any open panel on an outside click or Esc.
  React.useEffect(() => {
    if (panel === null && !searchOpen) return;
    function onDown(event: MouseEvent) {
      if (!barRef.current?.contains(event.target as Node)) {
        setPanel(null);
        setSearchOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPanel(null);
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [panel, searchOpen]);

  // Global accelerators.
  React.useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setPanel(null);
        searchRef.current?.focus();
        searchRef.current?.select();
        setSearchOpen(true);
        return;
      }
      if (!event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (typing && key !== "i") return;
      const map: Record<string, string> = {
        i: "/dashboard/invoices/new",
        l: "/dashboard/items",
        a: "/dashboard/accounting/accounts",
      };
      const href = map[key];
      if (href) {
        event.preventDefault();
        router.push(href);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router]);

  const q = query.trim();
  const results: Result[] = React.useMemo(() => {
    if (!q) return [];
    const lower = q.toLowerCase();
    const pageHits = pages
      .filter((p) => p.label.toLowerCase().includes(lower))
      .slice(0, 5)
      .map((p) => ({
        key: "p-" + p.href + p.label,
        href: p.href,
        title: p.label,
        hint: p.section ?? "Page",
      }));
    const scoped = searchScopes.map((s) => ({
      key: "s-" + s.label,
      href: s.href + encodeURIComponent(q),
      title: (
        <>
          Search {s.label.toLowerCase()} for <span className="font-semibold">&ldquo;{q}&rdquo;</span>
        </>
      ),
      hint: s.label,
    }));
    return [...pageHits, ...scoped];
  }, [q, pages, searchScopes]);

  React.useEffect(() => setHighlight(0), [q]);

  function go(href: string) {
    setSearchOpen(false);
    setQuery("");
    searchRef.current?.blur();
    router.push(href);
  }

  function onSearchKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(results.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (event.key === "Enter") {
      const hit = results[highlight] ?? results[0];
      if (hit) {
        event.preventDefault();
        go(hit.href);
      }
    } else if (event.key === "Escape") {
      setSearchOpen(false);
      searchRef.current?.blur();
    }
  }

  function togglePanel(next: Exclude<Panel, null>) {
    setSearchOpen(false);
    setPanel((p) => (p === next ? null : next));
  }

  const iconButton =
    "relative flex h-10 w-10 items-center justify-center rounded-full text-white " +
    "transition-colors duration-150 hover:bg-white/10";

  return (
    <header
      ref={barRef}
      className="qb-no-print relative z-40 flex h-[57px] shrink-0 select-none items-center text-white"
      style={{
        background:
          "linear-gradient(90deg, #02275E 0%, #023A87 18%, #02439D 30%, #074DAC 42%, #0A4FB0 58%, #01439A 78%, #03357C 90%, #012E69 100%)",
      }}
    >
      {/* Wordmark */}
      <Link
        href="/dashboard"
        className="flex w-[193px] shrink-0 items-baseline gap-3 pl-6"
        aria-label={BRANDING.productName + " home"}
      >
        <span className="text-[28px] font-bold leading-none tracking-[-0.01em]">
          {BRANDING.productShort}
        </span>
        {brandRest ? (
          <span className="text-[20px] font-medium leading-none text-[#96B3ED]">
            {brandRest}
          </span>
        ) : null}
      </Link>
      <span className="h-[30px] w-px shrink-0 bg-white/30" aria-hidden="true" />

      {/* Company */}
      <div className="relative ml-[30px] shrink-0">
        <button
          type="button"
          onClick={() => togglePanel("company")}
          aria-haspopup="menu"
          aria-expanded={panel === "company"}
          className="flex items-center rounded-[10px] py-1 pr-2 hover:bg-white/[0.06]"
        >
          <span className="flex h-[38px] w-[38px] items-center justify-center rounded-[9px] bg-gradient-to-b from-[#0A67FF] to-[#005CF0] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.35)]">
            <Glyph size={22}>
              <path d="M2.5 6.5h11v9h-11z" />
              <path d="M13.5 9.5h4l3 3.2v2.8h-7" />
              <circle cx="6.5" cy="17" r="1.6" />
              <circle cx="16.5" cy="17" r="1.6" />
            </Glyph>
          </span>
          <span className="ml-[13px] max-w-[220px] truncate text-[17px] font-semibold">
            {companyName}
          </span>
          <span className="ml-[18px]">
            <Caret />
          </span>
        </button>
        {panel === "company" ? (
          <div className="qb-dropdown left-0 top-full mt-2" role="menu">
            <div className="mb-1 border-b border-qb-line px-4 py-2">
              <div className="text-qb-xs text-qb-inkMuted">Company file</div>
              <div className="text-qb font-semibold text-qb-ink">{companyName}</div>
            </div>
            {canSettings ? (
              <Link
                href="/dashboard/settings"
                className="qb-dropdown-item"
                role="menuitem"
                onClick={() => setPanel(null)}
              >
                <span>Company settings</span>
              </Link>
            ) : (
              <div className="px-4 py-2 text-qb-xs text-qb-inkMuted">
                One company on this system.
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Search */}
      <div className="min-w-[24px] flex-1" />
      <div className="relative w-[564px] min-w-[240px] shrink">
        <div className="flex h-[37px] items-center rounded-[8px] bg-white pl-3 pr-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.15)]">
          <span className="text-[#5B6478]">
            <Glyph size={19}>
              <circle cx="11" cy="11" r="6.5" />
              <path d="m16 16 4.5 4.5" />
            </Glyph>
          </span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => {
              setPanel(null);
              setSearchOpen(true);
            }}
            onKeyDown={onSearchKey}
            placeholder="Search customers, invoices, items, POs, reports..."
            aria-label="Search"
            role="combobox"
            aria-expanded={searchOpen && results.length > 0}
            aria-controls="global-search-results"
            autoComplete="off"
            className="ml-[11px] h-full min-w-0 flex-1 bg-transparent text-[15px] text-qb-ink placeholder:text-[#5B6478] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd className="ml-2 hidden h-[26px] shrink-0 items-center rounded-[6px] border border-[#C9D1DE] bg-[#F7F9FC] px-2.5 font-qb text-[14px] font-normal text-[#3B4456] md:flex">
            Ctrl + K
          </kbd>
        </div>
        {searchOpen && q ? (
          <div
            id="global-search-results"
            role="listbox"
            className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-qb-lg border border-qb-line bg-white py-1.5 shadow-qb-dropdown"
          >
            {results.length === 0 ? (
              <div className="px-4 py-3 text-qb text-qb-inkMuted">Nothing to search here.</div>
            ) : (
              results.map((r, i) => (
                <button
                  key={r.key}
                  type="button"
                  role="option"
                  aria-selected={i === highlight}
                  onMouseEnter={() => setHighlight(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    go(r.href);
                  }}
                  className={cn(
                    "mx-1.5 flex w-[calc(100%-12px)] items-center justify-between gap-4 rounded-qb px-3 py-2 text-left text-[15px] text-qb-ink",
                    i === highlight && "bg-qb-menuHover text-qb-blue",
                  )}
                >
                  <span className="min-w-0 truncate">{r.title}</span>
                  <span className="shrink-0 text-qb-xs text-qb-inkMuted">{r.hint}</span>
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>
      <div className="w-[min(125px,7.5vw)] shrink-0" />

      {/* Alerts, help, user */}
      <div className="flex shrink-0 items-center gap-6 pr-[22px]">
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePanel("alerts")}
            aria-label={
              notifications.length
                ? notifications.length + " notification" + (notifications.length === 1 ? "" : "s")
                : "Notifications"
            }
            aria-haspopup="menu"
            aria-expanded={panel === "alerts"}
            className={iconButton}
          >
            <Glyph size={26}>
              <path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 7.5-2.5 8.5h17c0-1-2.5-2-2.5-8.5" />
              <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
            </Glyph>
            {notifications.length > 0 ? (
              <span className="absolute right-[3px] top-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#E5243B] px-1 text-[11px] font-bold leading-none text-white">
                {notifications.length}
              </span>
            ) : null}
          </button>
          {panel === "alerts" ? (
            <div className="qb-dropdown right-0 top-full mt-2 w-[320px]" role="menu">
              <div className="mb-1 border-b border-qb-line px-4 py-2 text-qb font-semibold text-qb-ink">
                Needs attention
              </div>
              {notifications.length === 0 ? (
                <div className="px-4 py-3 text-qb text-qb-inkMuted">You&rsquo;re all caught up.</div>
              ) : (
                notifications.map((n) => (
                  <Link
                    key={n.key}
                    href={n.href}
                    role="menuitem"
                    onClick={() => setPanel(null)}
                    className="mx-1.5 block rounded-qb px-3 py-2 hover:bg-qb-menuHover"
                  >
                    <span className="block text-qb font-medium text-qb-ink">{n.label}</span>
                    <span className="block text-qb-xs text-qb-inkMuted">{n.detail}</span>
                  </Link>
                ))
              )}
            </div>
          ) : null}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => togglePanel("help")}
            aria-label="Help"
            aria-haspopup="menu"
            aria-expanded={panel === "help"}
            className={iconButton}
          >
            <Glyph size={25}>
              <circle cx="12" cy="12" r="9.5" />
              <path d="M9.4 9.3a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.3-2.6 4" />
              <path d="M12 17.4v.1" />
            </Glyph>
          </button>
          {panel === "help" ? (
            <div className="qb-dropdown right-0 top-full mt-2 w-[280px]" role="menu">
              <div className="mb-1 border-b border-qb-line px-4 py-2 text-qb font-semibold text-qb-ink">
                Keyboard shortcuts
              </div>
              {SHORTCUTS.map(([keys, what]) => (
                <div key={keys} className="flex items-center justify-between px-4 py-1.5 text-qb text-qb-ink">
                  <span>{what}</span>
                  <kbd className="rounded-[6px] border border-qb-border bg-qb-chromeAlt px-2 py-0.5 font-qb text-qb-xs text-qb-inkMuted">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => togglePanel("user")}
            aria-haspopup="menu"
            aria-expanded={panel === "user"}
            className="flex items-center rounded-full py-[3px] pl-[3px] pr-1 hover:bg-white/[0.08]"
          >
            <span
              className="flex h-[35px] w-[35px] items-center justify-center rounded-full bg-[#64A0EC] text-[17px] font-medium text-white"
              aria-hidden="true"
            >
              {initial}
            </span>
            <span className="ml-4 max-w-[160px] truncate text-[17px] font-medium">{firstName}</span>
            <span className="ml-[17px]">
              <Caret />
            </span>
          </button>
          {panel === "user" ? (
            <div className="qb-dropdown right-0 top-full mt-2" role="menu">
              <div className="mb-1 border-b border-qb-line px-4 py-2">
                <div className="text-qb font-semibold text-qb-ink">{userFullName}</div>
                <div className="text-qb-xs text-qb-inkMuted">{roleLabel}</div>
              </div>
              {canSettings ? (
                <Link
                  href="/dashboard/settings"
                  className="qb-dropdown-item"
                  role="menuitem"
                  onClick={() => setPanel(null)}
                >
                  <span>Preferences</span>
                </Link>
              ) : null}
              <Link
                href="/logout"
                className="qb-dropdown-item"
                role="menuitem"
                onClick={() => setPanel(null)}
              >
                <span>Sign Out</span>
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
