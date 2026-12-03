import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM, ROLE_LABELS } from "@/lib/permissions";
import { AppShell } from "@/components/qb/AppShell";
import type { NavLink, NavNode } from "@/components/qb/nav";
import type { TopBarNotification, TopBarPage, TopBarSearchScope } from "@/components/qb/TopBar";
import { prisma } from "@/lib/db";

/**
 * The application shell: header across the top, sidebar down the left,
 * document area in the middle. The whole thing is fixed to the viewport and
 * only the document area scrolls, which is what makes it feel like a desktop
 * app rather than a web page.
 *
 * Navigation is filtered by permission here, server-side. A counter
 * terminal's HTML never contains a link to the inventory valuation report.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const can = (perm: string) => user.permissions.includes(perm as never);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [company, overdueInvoices, overdueBills, receivablePos] = await Promise.all([
    prisma.companySettings.findUnique({ where: { id: "default" } }),
    can(PERM.SALES_VIEW)
      ? prisma.invoice.count({
          where: {
            status: { in: ["OPEN", "PARTIALLY_PAID"] },
            dueDate: { lt: today },
            balanceDue: { gt: 0 },
          },
        })
      : Promise.resolve(0),
    can(PERM.PURCHASING_VIEW)
      ? prisma.bill.count({
          where: {
            status: { in: ["OPEN", "PARTIALLY_PAID"] },
            dueDate: { lt: today },
            balanceDue: { gt: 0 },
          },
        })
      : Promise.resolve(0),
    can(PERM.PURCHASING_RECEIVE)
      ? prisma.purchaseOrder.count({
          where: { status: { in: ["OPEN", "PARTIALLY_RECEIVED"] } },
        })
      : Promise.resolve(0),
  ]);

  /** Keeps only the links this user may open. */
  const only = (...links: (NavLink | false)[]) => links.filter((l): l is NavLink => l !== false);

  const groups: [string, NavNode["icon"], NavLink[]][] = [
    [
      "Inventory",
      "inventory",
      only(
        can(PERM.INVENTORY_VIEW) && { label: "Item List", href: "/dashboard/items" },
        can(PERM.INVENTORY_VIEW) && { label: "Stock by Location", href: "/dashboard/items/locations" },
        can(PERM.INVENTORY_EDIT) && { label: "New Item", href: "/dashboard/items/new" },
        can(PERM.INVENTORY_ADJUST) && { label: "Adjust Quantity", href: "/dashboard/items/adjust" },
      ),
    ],
    [
      "Sales",
      "sales",
      only(
        can(PERM.SALES_CREATE_INVOICE) && {
          label: "Create Invoice",
          href: "/dashboard/invoices/new",
        },
        can(PERM.SALES_VIEW) && { label: "Invoices", href: "/dashboard/invoices" },
        can(PERM.SALES_VIEW) && { label: "Quotes & Orders", href: "/dashboard/sales-orders" },
        can(PERM.SALES_RECEIVE_PAYMENT) && {
          label: "Receive Payments",
          href: "/dashboard/payments/new",
          match: "/dashboard/payments/new",
        },
        can(PERM.SALES_RECEIVE_PAYMENT) && {
          label: "Close the Day",
          href: "/dashboard/payments/close-day",
        },
        can(PERM.SALES_VIEW) && { label: "Credit Memos", href: "/dashboard/credit-memos" },
        can(PERM.SALES_VIEW) && { label: "Customer Statements", href: "/dashboard/statements" },
        can(PERM.BANKING_RECORD_DEPOSIT) && {
          label: "Record Deposits",
          href: "/dashboard/deposits",
        },
      ),
    ],
    [
      "Purchases",
      "purchases",
      only(
        (can(PERM.PURCHASING_ENTER_BILL) || can(PERM.PURCHASING_PAY_BILL)) && {
          label: "Vendor Bills & Payments",
          href: can(PERM.PURCHASING_ENTER_BILL)
            ? "/dashboard/bills/new"
            : "/dashboard/bills?filter=unpaid",
          match: "/dashboard/bills",
        },
        can(PERM.PURCHASING_VIEW) && {
          label: "Purchase Orders",
          href: "/dashboard/purchase-orders",
        },
        can(PERM.PURCHASING_RECEIVE) && {
          label: "Receive Inventory",
          href: "/dashboard/purchase-orders?filter=receivable",
          pattern: "^/dashboard/purchase-orders/[^/]+/receive",
        },
        can(PERM.PURCHASING_VIEW) && {
          label: "Vendor Credits",
          href: "/dashboard/vendor-credits",
        },
      ),
    ],
    [
      "Core & Warranty",
      "warranty",
      only(
        can(PERM.CORES_VIEW) && { label: "Core Deposits", href: "/dashboard/cores" },
        can(PERM.WARRANTY_VIEW) && { label: "Warranty Claims", href: "/dashboard/warranty" },
      ),
    ],
    [
      "Reports",
      "reports",
      only(
        can(PERM.REPORTS_VIEW_SALES) && {
          label: "Report Center",
          href: "/dashboard/reports",
          exact: true,
        },
        can(PERM.REPORTS_VIEW_PROFIT) && {
          label: "Profit & Loss",
          href: "/dashboard/reports/profit-loss",
        },
        can(PERM.ACCOUNTING_VIEW_GL) && {
          label: "Balance Sheet",
          href: "/dashboard/reports/balance-sheet",
        },
        can(PERM.REPORTS_VIEW_SALES) && {
          label: "Sales by Item",
          href: "/dashboard/reports/sales-summary",
        },
        can(PERM.REPORTS_VIEW_SALES) && {
          label: "Sales Tax Liability",
          href: "/dashboard/reports/sales-tax",
        },
        can(PERM.REPORTS_VIEW_INVENTORY_VALUATION) && {
          label: "Inventory Valuation",
          href: "/dashboard/reports/inventory-valuation",
        },
        can(PERM.SALES_VIEW) && { label: "A/R Aging", href: "/dashboard/accounting/ar-aging" },
        can(PERM.PURCHASING_ENTER_BILL) && {
          label: "A/P Aging",
          href: "/dashboard/accounting/ap-aging",
        },
        can(PERM.AUDIT_VIEW) && { label: "Audit Trail", href: "/dashboard/audit" },
      ),
    ],
    [
      "Accounting",
      "accounting",
      only(
        can(PERM.ACCOUNTING_VIEW_GL) && {
          label: "Chart of Accounts",
          href: "/dashboard/accounting/accounts",
        },
        can(PERM.ACCOUNTING_VIEW_GL) && {
          label: "General Ledger",
          href: "/dashboard/accounting/general-ledger",
        },
        can(PERM.ACCOUNTING_VIEW_GL) && {
          label: "Trial Balance",
          href: "/dashboard/accounting/trial-balance",
        },
        can(PERM.ACCOUNTING_POST_JOURNAL) && {
          label: "Journal Entries",
          href: "/dashboard/accounting/journal",
        },
        can(PERM.BANKING_VIEW_CHEQUE) && { label: "Cheques", href: "/dashboard/cheques" },
        can(PERM.BANKING_RECONCILE) && {
          label: "Reconcile",
          href: "/dashboard/accounting/reconcile",
        },
        can(PERM.ACCOUNTING_VIEW_GL) && {
          label: "Fixed Assets",
          href: "/dashboard/accounting/assets",
        },
        can(PERM.ACCOUNTING_CLOSE_PERIOD) && {
          label: "Close Books",
          href: "/dashboard/accounting/close-books",
        },
      ),
    ],
  ];

  const nav: NavNode[] = [
    { kind: "link", label: "Dashboard", href: "/dashboard", icon: "dashboard", exact: true },
    { kind: "link", label: "Alerts", href: "/dashboard/alerts", icon: "reports" },
    { kind: "link", label: "Follow-ups", href: "/dashboard/tasks", icon: "reports" },
    ...(can(PERM.SALES_VIEW)
      ? [{ kind: "link", label: "Customers", href: "/dashboard/customers", icon: "customers" } as const]
      : []),
    ...(can(PERM.PURCHASING_VIEW)
      ? [{ kind: "link", label: "Vendors", href: "/dashboard/vendors", icon: "vendors" } as const]
      : []),
    ...groups
      .filter(([, , children]) => children.length > 0)
      .map(([label, icon, children]) => ({ kind: "group" as const, label, icon, children })),
    ...(can(PERM.ADMIN_SETTINGS)
      ? [{ kind: "link", label: "Settings", href: "/dashboard/settings", icon: "settings" } as const]
      : []),
  ];

  const plural = (n: number, one: string, many: string) => n + " " + (n === 1 ? one : many);

  const notifications: TopBarNotification[] = [
    ...(overdueInvoices > 0
      ? [
          {
            key: "invoices",
            label: plural(overdueInvoices, "overdue invoice", "overdue invoices"),
            detail: "Customers past their terms",
            href: "/dashboard/accounting/ar-aging",
          },
        ]
      : []),
    ...(overdueBills > 0
      ? [
          {
            key: "bills",
            label: plural(overdueBills, "overdue bill", "overdue bills"),
            detail: "Vendor bills past their due date",
            href: can(PERM.PURCHASING_PAY_BILL)
              ? "/dashboard/bills?filter=unpaid"
              : "/dashboard/bills",
          },
        ]
      : []),
    ...(receivablePos > 0
      ? [
          {
            key: "receive",
            label: plural(receivablePos, "purchase order to receive", "purchase orders to receive"),
            detail: "Open or partly received",
            href: "/dashboard/purchase-orders?filter=receivable",
          },
        ]
      : []),
  ];

  const searchScopes: TopBarSearchScope[] = [
    ...(can(PERM.SALES_VIEW)
      ? [
          { label: "Customers", href: "/dashboard/customers?q=" },
          { label: "Invoices", href: "/dashboard/invoices?q=" },
        ]
      : []),
    ...(can(PERM.INVENTORY_VIEW) ? [{ label: "Items", href: "/dashboard/items?q=" }] : []),
    ...(can(PERM.PURCHASING_VIEW)
      ? [
          { label: "Purchase Orders", href: "/dashboard/purchase-orders?q=" },
          { label: "Vendors", href: "/dashboard/vendors?q=" },
        ]
      : []),
  ];

  const pages: TopBarPage[] = nav.flatMap((node): TopBarPage[] =>
    node.kind === "group"
      ? node.children.map((c) => ({ label: c.label, href: c.href, section: node.label }))
      : [{ label: node.label, href: node.href, section: null }],
  );

  return (
    <AppShell
      nav={nav}
      topBar={{
        companyName: company?.legalName ?? "Gill Truck Parts",
        userFullName: user.fullName,
        roleLabel: ROLE_LABELS[user.roleCode] ?? user.roleName,
        canSettings: can(PERM.ADMIN_SETTINGS),
        notifications,
        searchScopes,
        pages,
      }}
    >
      {children}
    </AppShell>
  );
}
