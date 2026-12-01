/**
 * The navigation tree behind the sidebar.
 *
 * Built on the server in dashboard/layout.tsx, already filtered by
 * permission, and handed to the client sidebar as plain data. A counter
 * terminal's HTML never contains a link to a screen it cannot open.
 */

export type NavIcon =
  | "dashboard"
  | "customers"
  | "vendors"
  | "inventory"
  | "sales"
  | "purchases"
  | "warranty"
  | "reports"
  | "accounting"
  | "settings";

export interface NavLink {
  label: string;
  href: string;
  /** Path prefix that lights this link up. Defaults to href without its query. */
  match?: string;
  /** Regular expression source, for links a prefix cannot describe. */
  pattern?: string;
  /** Only the exact path counts, so a hub page is not active on its children. */
  exact?: boolean;
}

export interface NavTopLink extends NavLink {
  kind: "link";
  icon: NavIcon;
}

export interface NavGroup {
  kind: "group";
  label: string;
  icon: NavIcon;
  children: NavLink[];
}

export type NavNode = NavTopLink | NavGroup;

/**
 * How strongly a link claims the current path: the length of what it
 * matched, or -1. The longest claim wins, which is how /invoices/new lights
 * up Create Invoice rather than Invoices.
 */
export function matchScore(link: NavLink, pathname: string): number {
  if (link.pattern) {
    const m = new RegExp(link.pattern).exec(pathname);
    if (m) return m[0].length + 1000;
  }
  const base = link.match ?? link.href.split("?")[0];
  if (link.exact) return pathname === base ? base.length : -1;
  if (pathname === base || pathname.startsWith(base + "/")) return base.length;
  return -1;
}

export function linkKey(link: NavLink): string {
  return link.label + "|" + link.href;
}
