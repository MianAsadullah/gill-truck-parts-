import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, num } from "@/lib/money";
import { QbWindow, QbBanner, QbPill } from "@/components/qb/Ui";
import { IconSettings, IconUser, IconCalendar, IconDoc, IconVendors } from "@/components/qb/icons";
import { WarrantyDecision } from "@/components/returns/WarrantyDecision";

export const metadata = { title: "Warranty Claim" };

export default async function WarrantyClaimPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.WARRANTY_VIEW)) {
    return (
      <QbWindow icon={<IconSettings />} title="Warranty Claim">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view warranty claims.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const claim = await prisma.warrantyClaim.findUnique({
    where: { id },
    include: {
      customer: { select: { id: true, companyName: true } },
      product: { select: { sku: true, description: true } },
      invoice: { select: { id: true, invoiceNo: true, invoiceDate: true } },
      vendor: { select: { id: true, companyName: true } },
      creditMemo: { select: { id: true, creditMemoNo: true, total: true, status: true } },
      createdBy: { select: { fullName: true, employeeCode: true } },
      approvedBy: { select: { fullName: true } },
    },
  });
  if (!claim) notFound();

  const soldLine = await prisma.invoiceLine.findUnique({
    where: { id: claim.invoiceLineId },
    select: { quantity: true, rate: true, amount: true, description: true },
  });

  const vendors = await prisma.vendor.findMany({
    where: { isActive: true },
    orderBy: { companyName: "asc" },
    select: { id: true, companyName: true },
  });

  const exposure = num(soldLine?.amount ?? 0) - num(claim.vendorCreditExpected);

  return (
    <QbWindow
      icon={<IconSettings />}
      title={"Warranty Claim " + claim.claimNo}
      subtitle={"— " + claim.product.sku + " · " + claim.customer.companyName}
      toolbar={
        <WarrantyDecision
          claimId={claim.id}
          claimNo={claim.claimNo}
          status={claim.status}
          soldAmount={num(soldLine?.amount ?? 0)}
          canDecide={user.permissions.includes(PERM.WARRANTY_APPROVE)}
          vendors={vendors}
          vendorId={claim.vendorId}
          vendorClaimRef={claim.vendorClaimRef}
          vendorCreditExpected={num(claim.vendorCreditExpected)}
        />
      }
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {claim.status === "DENIED" ? (
          <QbBanner variant="err" title={"Denied — " + (claim.denyReason ?? "")}>
            {claim.approvedBy ? "Decided by " + claim.approvedBy.fullName : null}
          </QbBanner>
        ) : claim.status === "OPEN" ? (
          <QbBanner variant="warn" title="Open — awaiting a decision">
            Nothing has been credited. Approving for credit raises the
            customer&apos;s credit memo and posts it in one step.
          </QbBanner>
        ) : claim.creditMemo ? (
          <QbBanner variant="ok" title={"Credited on " + claim.creditMemo.creditMemoNo}>
            {formatMoney(claim.creditMemo.total)} credited to{" "}
            {claim.customer.companyName}.
          </QbBanner>
        ) : null}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 items-start">
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconUser /> Customer</span>
              <span className="qb-field-card-value">{claim.customer.companyName}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconDoc /> Sold on</span>
              <span className="qb-field-card-value font-qbMono">
                <Link href={"/dashboard/invoices/" + claim.invoice.id} className="text-qb-blue hover:underline">
                  {claim.invoice.invoiceNo}
                </Link>
                {" · "}
                {claim.invoice.invoiceDate.toLocaleDateString("en-US")}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Part</span>
              <span className="qb-field-card-value font-qbMono">{claim.product.sku}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Sold for</span>
              <span className="qb-field-card-value font-qbMono font-bold">
                {formatMoney(soldLine?.amount ?? 0)}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Status</span>
              <span className="qb-field-card-value"><QbPill status={claim.status} /></span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Resolution</span>
              <span className="qb-field-card-value">{claim.resolution}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconCalendar /> Failed on</span>
              <span className="qb-field-card-value font-qbMono">
                {claim.failureDate ? claim.failureDate.toLocaleDateString("en-US") : "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Serial / meters</span>
              <span className="qb-field-card-value font-qbMono text-qb-xs">
                {[claim.serialNumber, claim.metersAtFailure].filter(Boolean).join(" · ") || "—"}
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label"><IconVendors /> Supplier</span>
              <span className="qb-field-card-value">{claim.vendor?.companyName ?? "—"}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Their ref</span>
              <span className="qb-field-card-value font-qbMono">
                {claim.vendorClaimRef ?? "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Expected back</span>
              <span className="qb-field-card-value font-qbMono">
                {formatMoney(claim.vendorCreditExpected)}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Shop&apos;s exposure</span>
              <span className="qb-field-card-value font-qbMono font-bold">
                {formatMoney(exposure)}
              </span>
            </div>
          </div>
        </div>

        <div className="qb-field-card">
          <div className="qb-field-card-row border-b-0">
            <span className="qb-card-heading">What happened</span>
          </div>
          <div className="px-3 pb-3 space-y-2">
            <div>
              <div className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">Complaint</div>
              <div className="text-qb-md">{claim.complaint}</div>
            </div>
            {claim.diagnosis ? (
              <div>
                <div className="text-qb-xs uppercase tracking-wide text-qb-inkMuted">Diagnosis</div>
                <div className="text-qb-md">{claim.diagnosis}</div>
              </div>
            ) : null}
            <div className="text-qb-xs text-qb-inkMuted pt-1">
              Raised by {claim.createdBy.fullName} ({claim.createdBy.employeeCode}) on{" "}
              {claim.claimDate.toLocaleDateString("en-US")}
              {claim.approvedBy ? " · decided by " + claim.approvedBy.fullName : ""}
            </div>
          </div>
        </div>

        {claim.creditMemo ? (
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Credit raised</span>
              <span className="qb-field-card-value font-qbMono">
                <Link
                  href={"/dashboard/credit-memos/" + claim.creditMemo.id}
                  className="text-qb-blue hover:underline"
                >
                  {claim.creditMemo.creditMemoNo}
                </Link>
                {" · "}
                {formatMoney(claim.creditMemo.total)}
                {" · "}
                {claim.creditMemo.status}
              </span>
            </div>
          </div>
        ) : null}

        <div className="text-qb-xs text-qb-inkMuted">
          <Link href="/dashboard/warranty" className="text-qb-blue hover:underline">
            ← Back to the warranty register
          </Link>
        </div>
      </div>
    </QbWindow>
  );
}
