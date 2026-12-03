import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import {
  lowStockAlerts, overdueInvoiceAlerts, overdueCoreAlerts, warrantyAlerts, sortAlerts,
  type Alert, type Severity,
} from "@/lib/alerts";
import { QbWindow, QbBanner, QbEmpty } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export const metadata = { title: "Alerts" };

const SEVERITY_STYLE: Record<Severity, string> = {
  HIGH: "bg-red-100 border-red-400 text-red-900",
  MEDIUM: "bg-amber-100 border-amber-400 text-amber-900",
  LOW: "bg-qb-chromeDark border-qb-border text-qb-inkMuted",
};

/**
 * What needs attention today.
 *
 * Each section is built only when the signed-in role may see the underlying
 * data, and only from non-cost columns, so the page is safe for counter
 * staff. Rules live in src/lib/alerts.ts; this page only fetches and renders.
 */
export default async function AlertsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const can = (p: (typeof PERM)[keyof typeof PERM]) => user.permissions.includes(p);
  const now = new Date();

  const [stockRows, invoiceRows, coreRows, claimRows] = await Promise.all([
    can(PERM.INVENTORY_VIEW)
      ? prisma.product.findMany({
          where: { isActive: true, type: "INVENTORY", reorderPoint: { gt: 0 } },
          take: 3000,
          select: {
            id: true, sku: true, description: true, quantityOnHand: true,
            quantityOnOrder: true, reorderPoint: true, reorderQuantity: true,
          },
        })
      : [],
    can(PERM.SALES_VIEW)
      ? prisma.invoice.findMany({
          where: { status: { in: ["OPEN", "PARTIALLY_PAID"] }, dueDate: { lt: now }, balanceDue: { gt: 0 } },
          orderBy: { dueDate: "asc" },
          take: 500,
          select: { id: true, invoiceNo: true, dueDate: true, balanceDue: true, customer: { select: { companyName: true } } },
        })
      : [],
    can(PERM.CORES_VIEW)
      ? prisma.coreDeposit.findMany({
          where: { status: "OUTSTANDING", dueBy: { lt: now } },
          orderBy: { dueBy: "asc" },
          take: 500,
          select: {
            id: true, dueBy: true, quantity: true, quantityReturned: true,
            customer: { select: { companyName: true } }, product: { select: { sku: true } },
          },
        })
      : [],
    can(PERM.WARRANTY_VIEW)
      ? prisma.warrantyClaim.findMany({
          where: { status: { in: ["OPEN", "APPROVED"] } },
          take: 500,
          select: { id: true, claimNo: true, status: true, claimDate: true, vendorCreditExpected: true, vendorCreditId: true },
        })
      : [],
  ]);

  const alerts: Alert[] = sortAlerts([
    ...lowStockAlerts(
      stockRows.map((p) => ({
        id: p.id, sku: p.sku, description: p.description,
        onHand: num(p.quantityOnHand), onOrder: num(p.quantityOnOrder),
        reorderPoint: num(p.reorderPoint), reorderQuantity: num(p.reorderQuantity),
      })),
    ),
    ...overdueInvoiceAlerts(
      invoiceRows.map((i) => ({
        id: i.id, invoiceNo: i.invoiceNo, customer: i.customer.companyName, dueDate: i.dueDate, balanceDue: num(i.balanceDue),
      })),
      now,
    ),
    ...overdueCoreAlerts(
      coreRows.map((c) => ({
        id: c.id, customer: c.customer.companyName, sku: c.product.sku, dueBy: c.dueBy,
        quantityOutstanding: num(c.quantity) - num(c.quantityReturned),
      })),
      now,
    ),
    ...warrantyAlerts(
      claimRows.map((w) => ({
        id: w.id, claimNo: w.claimNo, status: w.status as "OPEN" | "APPROVED", claimDate: w.claimDate,
        vendorCreditExpected: num(w.vendorCreditExpected), vendorCreditReceived: !!w.vendorCreditId,
      })),
      now,
    ),
  ]);

  const high = alerts.filter((a) => a.severity === "HIGH").length;

  return (
    <QbWindow icon={<IconDoc />} title="Alerts" subtitle={"— " + alerts.length + " open"} bodyClassName="bg-qb-chrome">
      <div className="p-3 space-y-2 max-w-[860px]">
        {alerts.length === 0 ? (
          <QbEmpty>Nothing needs attention right now.</QbEmpty>
        ) : (
          <>
            {high > 0 ? (
              <QbBanner variant="err" title={high + " urgent"}>Items marked HIGH have been outstanding longest or stop a sale.</QbBanner>
            ) : null}
            <ul className="space-y-1">
              {alerts.map((a, i) => (
                <li key={i} className="bg-white border border-qb-border px-2 py-1.5 flex gap-2 items-start">
                  <span className={cn("text-[10px] font-bold px-1.5 py-[1px] border rounded-sm mt-[2px]", SEVERITY_STYLE[a.severity])}>
                    {a.severity}
                  </span>
                  <div className="flex-1 text-qb">
                    <Link href={a.href} className="font-bold text-qb-blue hover:underline">{a.title}</Link>
                    <div className="text-qb-xs text-qb-inkMuted">{a.detail}</div>
                  </div>
                  <Link
                    href={"/dashboard/tasks?title=" + encodeURIComponent(a.title) + "&href=" + encodeURIComponent(a.href)}
                    className="qb-btn qb-btn-sm shrink-0"
                  >
                    Assign follow-up
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-qb-xs text-qb-inkMuted pt-2">
          Alerts appear here only. Use &ldquo;Assign follow-up&rdquo; to give one to a named person; sending
          alerts by email or text needs a delivery service to be chosen first.
        </p>
      </div>
    </QbWindow>
  );
}
