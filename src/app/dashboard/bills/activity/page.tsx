import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import {
  companyCurrency,
  iso,
  loadVendorActivity,
  paymentMethodLabel,
  type ActivityType,
} from "@/lib/vendor-bills";
import { listLocations } from "@/lib/locations";
import { billsCompanyName } from "@/components/purchasing/BillsHeader";
import { VendorActivity } from "@/components/purchasing/VendorActivity";
import { QbBanner, QbWindow } from "@/components/qb/Ui";
import { IconBill } from "@/components/qb/icons";

export const metadata = { title: "Vendor Activity" };

const TYPES: ActivityType[] = ["Bill", "Payment", "Credit", "Receipt", "Purchase Order"];

/** Vendor Activity, the fourth tab of Vendor Bills & Payments. */
export default async function VendorActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ vendor?: string; type?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.PURCHASING_VIEW)) {
    return (
      <QbWindow icon={<IconBill />} title="Vendor Activity">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view payables.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const can = (p: string) => user.permissions.includes(p as never);

  let vendorId = params.vendor ?? null;
  if (!vendorId) {
    // Nothing chosen: open on whoever we dealt with most recently.
    const latest = await prisma.bill.findFirst({
      where: { status: { not: "DRAFT" } },
      orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
      select: { vendorId: true },
    });
    vendorId = latest?.vendorId ?? null;
  }

  const [data, vendors, locations, terms, company, currency] = await Promise.all([
    vendorId ? loadVendorActivity(vendorId) : Promise.resolve(null),
    prisma.vendor.findMany({
      select: { id: true, companyName: true, isActive: true },
      orderBy: [{ isActive: "desc" }, { companyName: "asc" }],
    }),
    listLocations(),
    prisma.terms.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { netDays: "asc" },
    }),
    billsCompanyName(),
    companyCurrency(),
  ]);

  const preferred = data?.vendor.preferredPaymentMethod ?? null;
  const preferredLabel = preferred
    ? paymentMethodLabel(preferred)
    : data?.usualPaymentMethod
      ? paymentMethodLabel(data.usualPaymentMethod)
      : "Not set";
  // When nothing is set we show what has actually been used, and say so.
  const preferredHint = !preferred && data?.usualPaymentMethod ? "Not set; this is how they are usually paid" : undefined;
  const initialType = TYPES.find((t) => t === params.type) ?? "";

  return (
    <VendorActivity
      key={(data?.vendor.id ?? "none") + "|" + initialType}
      data={data}
      vendors={vendors.map((v) => ({ id: v.id, name: v.companyName + (v.isActive ? "" : " (inactive)") }))}
      locations={locations.map((l) => ({ id: l.id, name: l.name }))}
      terms={terms}
      company={company}
      currency={currency}
      preferredLabel={preferredLabel}
      preferredHint={preferredHint}
      initialType={initialType}
      canEnter={can(PERM.PURCHASING_ENTER_BILL)}
      canPay={can(PERM.PURCHASING_PAY_BILL)}
      canCredit={can(PERM.PURCHASING_VENDOR_CREDIT)}
      canExport={can(PERM.REPORTS_EXPORT)}
      today={iso(new Date())}
    />
  );
}
