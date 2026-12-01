"use client";

import * as React from "react";
import { QbMenuBar } from "./MenuBar";
import { QbIconBar, type ShortcutSection } from "./IconBar";
import { QbStatusBar } from "./StatusBar";

/**
 * The application shell.
 *
 * Navigation rail down the full height on the left, menu bar across the
 * content area, document canvas in the middle, status bar at the bottom.
 * Only the canvas scrolls, which is what keeps it feeling like an
 * application rather than a web page.
 *
 * The rail's collapsed state lives here rather than inside the rail,
 * because the toggle that drives it sits in the menu bar. It persists to
 * localStorage so a clerk's preference survives a reload.
 */

const STORAGE_KEY = "gtp.rail.collapsed";

export interface AppShellProps {
  sections: ShortcutSection[];
  userLabel: string;
  roleLabel: string;
  userInitials: string;
  companyName: string;
  children: React.ReactNode;
}

export function AppShell({
  sections,
  userLabel,
  roleLabel,
  userInitials,
  companyName,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  // Render expanded on the server, then adopt the stored preference. Reading
  // localStorage during render would be a hydration mismatch.
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      /* private browsing — stay expanded */
    }
  }, []);

  const toggle = React.useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const isCollapsed = mounted && collapsed;

  return (
    <div className="h-full w-full flex bg-qb-chrome">
      <QbIconBar
        sections={sections}
        userLabel={userLabel}
        roleLabel={roleLabel}
        userInitials={userInitials}
        collapsed={isCollapsed}
      />

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <QbMenuBar
          onToggleRail={toggle}
          railCollapsed={isCollapsed}
          userLabel={userLabel}
          roleLabel={roleLabel}
          userInitials={userInitials}
        />

        <main className="flex-1 min-h-0 overflow-auto p-4">{children}</main>

        <QbStatusBar
          companyName={companyName}
          userLabel={userLabel}
          roleLabel={roleLabel}
        />
      </div>
    </div>
  );
}
