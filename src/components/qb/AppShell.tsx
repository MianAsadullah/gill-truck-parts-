import * as React from "react";
import { TopBar, type TopBarProps } from "./TopBar";
import { Sidebar } from "./Sidebar";
import type { NavNode } from "./nav";

/**
 * The application shell.
 *
 * Header across the full width, sidebar down the left beneath it, and the
 * document canvas in a light panel whose top-left corner is rounded into the
 * navy around it. Only the canvas scrolls, which is what keeps it feeling
 * like an application rather than a web page.
 */
export function AppShell({
  nav,
  topBar,
  children,
}: {
  nav: NavNode[];
  topBar: TopBarProps;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full w-full flex-col bg-[#0A1E40]">
      <TopBar {...topBar} />
      <div className="flex min-h-0 flex-1">
        <Sidebar nav={nav} />
        <main className="qb-canvas min-h-0 min-w-0 flex-1 overflow-auto rounded-tl-[14px] bg-[#F6F8FC] px-[19px] py-[14px]">
          {children}
        </main>
      </div>
    </div>
  );
}
