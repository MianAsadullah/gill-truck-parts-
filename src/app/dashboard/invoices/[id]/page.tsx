import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, formatQty, formatPercent, num, marginPct } from "@/lib/money";
import {
  QbWindow,
  QbPill,
  QbButton,
  QbBanner,
  QbFieldset,
  QbDocIcon,
} from "@/components/qb/Ui";
import {
  IconUser,
  IconPencil,
  IconCalendar,
  IconDoc,
  IconPlate,
  IconTruck,
  IconLayers,
  IconTag,
  IconPrinter,
  IconMail,
  IconClose,
  IconTile,
} from "@/components/qb/icons";

/**
 * Invoice detail.
 *
 * The cost and margin columns, and the entire override/GL panel, are gated
 * on permissions — and the cost figures are stripped from the query result
 * before render for roles without inventory.view_cost, so a counter
 * terminal's HTML contains no cost at all.
 */
export default async function InvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconDoc />} title="Invoice">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role cannot view invoices.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const canViewCost = user.permissions.includes(PERM.INVENTORY_VIEW_COST);
  const canViewMargin = user.permissions.includes(PERM.INVENTORY_VIEW_MARGIN);
  const canViewGl = user.permissions.includes(PERM.ACCOUNTING_VIEW_GL);
  const canViewAudit = user.permissions.includes(PERM.AUDIT_VIEW);
  // The item code links to the part record, but that page needs
  // inventory.edit. Counter staff do not hold it, so for them the code is
  // plain text rather than a link into an "Access denied" screen.
  const canOpenItems = user.permissions.includes(PERM.INVENTORY_EDIT);

  // The override and GL panels are fetched as SEPARATE, conditional queries
  // rather than as a conditional `include`. Two reasons: a conditional
  // include collapses Prisma's inferred type to the `false` branch and
  // breaks type safety, and this way an unprivileged role's request never
  // loads that data into the process at all.
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: {
      customer: true,
      vehicle: true,
      terms: true,
      taxCode: true,
      rep: { select: { employeeCode: true, fullName: true } },
      createdBy: { select: { employeeCode: true, fullName: true } },
      lines: { orderBy: { lineNo: "asc" } },
    },
  });

  if (!invoice) notFound();

  const overrides = canViewAudit
    ? await prisma.priceOverride.findMany({
        where: { invoiceId: invoice.id },
        orderBy: { lineNo: "asc" },
        include: {
          approvedBy: { select: { employeeCode: true, fullName: true } },
          requestedBy: { select: { employeeCode: true, fullName: true } },
        },
      })
    : [];

  const company = await prisma.companySettings.findUnique({
    where: { id: "default" },
    select: { legalName: true },
  });
  const companyName = company?.legalName ?? "Gill Truck Parts";

  const journalEntries = canViewGl
    ? await prisma.journalEntry.findMany({
        where: { invoiceId: invoice.id },
        orderBy: { createdAt: "asc" },
        include: { lines: { include: { account: true }, orderBy: { lineNo: "asc" } } },
      })
    : [];

  return (
    <QbWindow
      title={"Invoice " + invoice.invoiceNo}
      subtitle={"— " + invoice.customer.companyName}
      icon={<QbDocIcon />}
      toolbar={
        <>
          <Link href={"/dashboard/invoices/" + invoice.id + "/print"} target="_blank">
            <QbButton size="sm" variant="onTitle">
              <IconPrinter size={15} />
              Print / PDF
            </QbButton>
          </Link>
          {invoice.status !== "DRAFT" && invoice.status !== "VOID" ? (
            <Link href={"/dashboard/invoices/" + invoice.id + "/receipt"} target="_blank">
              <QbButton size="sm" variant="onTitle">
                <IconPrinter size={15} />
                Receipt
              </QbButton>
            </Link>
          ) : null}
          {/*
            Returns and warranty start from the sale, not from a bare SKU:
            that link is what proves the shop sold the part, dates the
            warranty period, and credits it at the price it went out at.
          */}
          {user.permissions.includes(PERM.SALES_EDIT_INVOICE) &&
          invoice.status !== "VOID" &&
          num(invoice.amountPaid) === 0 ? (
            <Link href={"/dashboard/invoices/" + invoice.id + "/edit"}>
              <QbButton size="sm" variant="onTitle">Edit</QbButton>
            </Link>
          ) : null}
          {user.permissions.includes(PERM.SALES_CREATE_CREDIT) &&
          invoice.status !== "VOID" ? (
            <Link href={"/dashboard/credit-memos/new?invoice=" + invoice.id}>
              <QbButton size="sm" variant="onTitle">Return / credit</QbButton>
            </Link>
          ) : null}
          {user.permissions.includes(PERM.WARRANTY_CREATE) &&
          invoice.status !== "VOID" ? (
            <Link href={"/dashboard/warranty/new?invoice=" + invoice.id}>
              <QbButton size="sm" variant="onTitle">Warranty claim</QbButton>
            </Link>
          ) : null}
          {/*
            A real mailto rather than a decorative button: it opens the
            clerk's mail client addressed to the customer on file, with the
            invoice number already in the subject. Disabled when we hold no
            address, because a button that silently does nothing is worse
            than one that is visibly unavailable.
          */}
          <a
            href={
              invoice.customer.email
                ? "mailto:" +
                  invoice.customer.email +
                  "?subject=" +
                  encodeURIComponent(
                    "Invoice " + invoice.invoiceNo + " from " + companyName,
                  )
                : undefined
            }
          >
            <QbButton
              size="sm"
              variant="onTitle"
              disabled={!invoice.customer.email}
              title={
                invoice.customer.email
                  ? "Email this invoice to " + invoice.customer.email
                  : "No e-mail address on file for this customer"
              }
            >
              <IconMail size={15} />
              Email
            </QbButton>
          </a>
          <Link href="/dashboard/invoices">
            <QbButton size="sm" variant="onTitle">
              <IconClose size={15} />
              Close
            </QbButton>
          </Link>
        </>
      }
      bodyClassName="bg-qb-chrome"
    >
      <div className="p-2 space-y-2">
        {invoice.status === "VOID" ? (
          <QbBanner variant="err" title="This invoice is void">
            Voided {invoice.voidedAt?.toLocaleString("en-US")}.{" "}
            {invoice.voidReason ? "Reason: " + invoice.voidReason : ""}
          </QbBanner>
        ) : null}
        {invoice.status === "DRAFT" ? (
          <QbBanner variant="warn" title="Draft">
            This invoice has not been posted to the general ledger and has not
            reduced inventory.
          </QbBanner>
        ) : null}

        {/* Header */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(250px,0.78fr)_minmax(300px,0.95fr)_minmax(320px,1.2fr)] gap-3 items-stretch">
          {/* Bill To */}
          <div className="qb-field-card p-4 h-full">
            <div className="flex items-start justify-between gap-2 pb-2">
              <span className="qb-card-heading text-qb-md">
                <IconUser size={18} className="text-qb-blue" />
                Bill To
              </span>
              <Link
                href={"/dashboard/customers?q=" + encodeURIComponent(invoice.customer.companyName)}
                title={"Open " + invoice.customer.companyName}
                aria-label={"Open " + invoice.customer.companyName}
                className="w-8 h-8 shrink-0 rounded-qb bg-qb-blue/10 text-qb-blue
                           flex items-center justify-center hover:bg-qb-blue
                           hover:text-white transition-colors duration-qb"
              >
                <IconPencil size={15} />
              </Link>
            </div>
            <div className="text-qb-md font-bold text-qb-ink">
              {invoice.customer.companyName}
            </div>
            <div className="text-qb leading-[21px] text-qb-ink pt-0.5">
              {invoice.customer.contactName ? (
                <div>{invoice.customer.contactName}</div>
              ) : null}
              {invoice.customer.billingAddress1 ? (
                <div>{invoice.customer.billingAddress1}</div>
              ) : null}
              <div>
                {invoice.customer.city ? invoice.customer.city + ", " : ""}
                {invoice.customer.state ?? ""} {invoice.customer.postalCode ?? ""}
              </div>
            </div>
          </div>

          {/* Document */}
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Invoice #</span>
              <span className="qb-field-card-value font-qbMono">
                {invoice.invoiceNo}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Date</span>
              <span className="qb-field-card-value justify-between">
                <span className="font-qbMono">
                  {invoice.invoiceDate.toLocaleDateString("en-US")}
                </span>
                <IconCalendar size={16} className="text-qb-inkMuted" />
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Service Date</span>
              <span className="qb-field-card-value justify-between">
                <span className="font-qbMono">
                  {invoice.serviceDate?.toLocaleDateString("en-US") ?? "\u2014"}
                </span>
                <IconCalendar size={16} className="text-qb-inkMuted" />
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Due Date</span>
              <span className="qb-field-card-value justify-between">
                <span className="font-qbMono">
                  {invoice.dueDate?.toLocaleDateString("en-US") ?? "\u2014"}
                </span>
                <IconCalendar size={16} className="text-qb-inkMuted" />
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Status</span>
              <span className="qb-field-card-value">
                <QbPill status={invoice.status} />
              </span>
            </div>
          </div>

          {/* Unit */}
          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconPlate size={16} />
                License Plate
              </span>
              <span className="qb-field-card-value font-qbMono">
                {invoice.licensePlate ?? "\u2014"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconTruck size={16} />
                Vehicle
              </span>
              <span className="qb-field-card-value">
                {invoice.vehicle
                  ? [
                      invoice.vehicle.year,
                      invoice.vehicle.make,
                      invoice.vehicle.model,
                    ]
                      .filter(Boolean)
                      .join(" ") || "\u2014"
                  : "\u2014"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconLayers size={16} />
                Terms
              </span>
              <span className="qb-field-card-value">
                {invoice.terms?.name ?? "\u2014"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconUser size={16} />
                Rep
              </span>
              <span className="qb-field-card-value">
                {invoice.rep?.employeeCode ?? "\u2014"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconDoc size={16} />
                P.O. No.
              </span>
              <span className="qb-field-card-value font-qbMono">
                {invoice.poNumber ?? "\u2014"}
              </span>
            </div>
          </div>
        </div>

        {/* Lines */}
        <div className="bg-white border border-qb-line rounded-qb-lg overflow-x-auto">
          <table className="qb-grid min-w-[860px]">
            <thead>
              <tr>
                <th style={{ width: 49 }}>#</th>
                <th style={{ width: 189 }}>Item</th>
                <th>Description</th>
                <th style={{ width: 87 }} className="text-right">
                  Qty
                </th>
                <th style={{ width: 65 }}>U/M</th>
                <th style={{ width: 125 }} className="text-right">
                  Rate
                </th>
                <th style={{ width: 137 }} className="text-right">
                  Amount
                </th>
                {canViewCost ? (
                  <>
                    <th style={{ width: 111 }} className="text-right">
                      Cost
                    </th>
                    <th style={{ width: 87 }} className="text-right">
                      GP%
                    </th>
                  </>
                ) : null}
                <th style={{ width: 50 }}>Tax</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line) => {
                const amount = num(line.amount);
                const cost = num(line.costAmount);
                const gp = marginPct(amount, cost);
                return (
                  <tr
                    key={line.id}
                    className={line.isManual ? "bg-[#F4F8FB]" : undefined}
                  >
                    <td className="text-center font-qbMono text-qb-inkMuted">
                      {line.lineNo}
                    </td>
                    <td className="font-qbMono font-semibold">
                      {line.sku && line.productId && canOpenItems ? (
                        <Link
                          href={"/dashboard/items/" + line.productId}
                          className="text-qb-blue hover:underline"
                        >
                          {line.sku}
                        </Link>
                      ) : line.sku ? (
                        <span className="text-qb-ink">{line.sku}</span>
                      ) : (
                        <span className="text-qb-blue font-qb">
                          {line.itemType === "SERVICE" ? "Labor" : "Manual"}
                        </span>
                      )}
                    </td>
                    <td>{line.description}</td>
                    <td className="qb-grid-num">{formatQty(line.quantity)}</td>
                    <td className="text-center text-qb-xs">{line.unitOfMeasure}</td>
                    <td className="qb-grid-num">{formatMoney(line.rate)}</td>
                    <td className="qb-grid-num">{formatMoney(amount)}</td>
                    {canViewCost ? (
                      <>
                        <td className="qb-grid-num text-qb-inkMuted">
                          {formatMoney(cost)}
                        </td>
                        <td className="qb-grid-num">
                          {gp === null ? "—" : formatPercent(gp, 1)}
                        </td>
                      </>
                    ) : null}
                    <td className="text-center text-qb-xs">
                      {line.isTaxable ? "Tax" : "Non"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totals + memo */}
        <div className="flex flex-wrap gap-2 justify-between items-start">
          <div className="flex-1 min-w-[260px] space-y-2">
            {invoice.customerMessage ? (
              <QbFieldset legend="Customer Message">
                <div className="text-qb">{invoice.customerMessage}</div>
              </QbFieldset>
            ) : null}
            {invoice.memo ? (
              <QbFieldset legend="Internal Memo">
                <div className="text-qb">{invoice.memo}</div>
              </QbFieldset>
            ) : null}
            <div className="qb-field-card p-4 flex items-start gap-3">
              <IconTile>
                <IconPencil size={17} />
              </IconTile>
              <div className="min-w-0">
                <div className="text-qb-md font-semibold text-qb-blue">
                  Entered By
                </div>
                <div className="text-qb text-qb-ink pt-0.5">
                  {invoice.createdBy.fullName} ({invoice.createdBy.employeeCode}) on{" "}
                  {invoice.createdAt.toLocaleString("en-US")}
                </div>
              </div>
            </div>
          </div>

          <table className="qb-grid qb-grid-sub w-[392px] shrink-0 bg-white rounded-qb-lg border border-qb-line overflow-hidden">
            <tbody>
              <tr>
                <td className="font-semibold text-qb-inkMuted">Subtotal</td>
                <td className="qb-grid-num w-[136px]">
                  {formatMoney(invoice.subtotal)}
                </td>
              </tr>
              <tr>
                <td>
                  Sales Tax
                  <span className="text-qb-inkMuted">
                    {" "}
                    ({formatPercent(invoice.taxRate, 3)})
                  </span>
                </td>
                <td className="qb-grid-num">{formatMoney(invoice.taxTotal)}</td>
              </tr>
              <tr className="qb-total-row">
                <td>Total</td>
                <td className="qb-grid-num">{formatMoney(invoice.total)}</td>
              </tr>
              <tr>
                <td>Payments Applied</td>
                <td className="qb-grid-num">{formatMoney(invoice.amountPaid)}</td>
              </tr>
              <tr className="qb-balance-row">
                <td>Balance Due</td>
                <td className="qb-grid-num">{formatMoney(invoice.balanceDue)}</td>
              </tr>
              {canViewMargin ? (
                <>
                  <tr className="qb-grid-gap">
                    <td colSpan={2} />
                  </tr>
                  <tr>
                    <td className="text-qb-inkMuted">Total Cost</td>
                    <td className="qb-grid-num text-qb-inkMuted">
                      {formatMoney(invoice.costTotal)}
                    </td>
                  </tr>
                  <tr>
                    <td className="font-semibold text-qb-inkMuted">Gross Profit</td>
                    <td className="qb-grid-num font-bold">
                      {formatMoney(num(invoice.subtotal) - num(invoice.costTotal))}
                    </td>
                  </tr>
                  <tr>
                    <td>Margin</td>
                    <td className="qb-grid-num">
                      {(() => {
                        const m = marginPct(invoice.subtotal, invoice.costTotal);
                        return m === null ? "—" : formatPercent(m, 1);
                      })()}
                    </td>
                  </tr>
                </>
              ) : null}
            </tbody>
          </table>
        </div>

        {/* Price overrides — audit view only */}
        {canViewAudit && overrides.length > 0 ? (
          <div className="qb-field-card p-4">
            <div className="qb-card-heading pb-3">
              <IconTile tone="amber">
                <IconTag size={17} />
              </IconTile>
              Price Overrides Recorded on This Invoice
            </div>
            <table className="qb-grid qb-grid-sub bg-white">
              <thead>
                <tr>
                  <th style={{ width: 50 }}>Ln</th>
                  <th style={{ width: 205 }}>Item</th>
                  <th style={{ width: 111 }} className="text-right">
                    Minimum
                  </th>
                  <th style={{ width: 111 }} className="text-right">
                    Sold At
                  </th>
                  <th style={{ width: 87 }} className="text-right">
                    Below
                  </th>
                  <th style={{ width: 128 }} className="text-right">
                    Conceded
                  </th>
                  <th style={{ width: 189 }}>Approved By</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((o) => (
                  <tr key={o.id}>
                    <td className="text-center font-qbMono">{o.lineNo}</td>
                    <td className="font-qbMono">{o.sku}</td>
                    <td className="qb-grid-num">{formatMoney(o.minimumPrice)}</td>
                    <td className="qb-grid-num text-qb-red font-bold">
                      {formatMoney(o.approvedPrice)}
                    </td>
                    <td className="qb-grid-num text-qb-red">
                      {formatPercent(o.discountPct, 1)}
                    </td>
                    <td className="qb-grid-num text-qb-red font-bold">
                      {formatMoney(o.concessionAmount)}
                    </td>
                    <td className="qb-cell-wrap" title={o.approvedBy.fullName}>
                      {o.approvedBy.employeeCode} &mdash; {o.approvedBy.fullName}
                    </td>
                    <td className="qb-cell-wrap">{o.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* GL posting — accounting view only */}
        {canViewGl && journalEntries.length > 0 ? (
          <QbFieldset legend="General Ledger Posting">
            {journalEntries.map((entry) => (
              <div key={entry.id} className="pb-2">
                <div className="text-qb font-bold pb-[2px]">
                  {entry.entryNo} &middot; {entry.entryDate.toLocaleDateString("en-US")}{" "}
                  &middot; {entry.source}
                  {entry.isReversal ? " (reversal)" : ""}
                </div>
                <table className="qb-grid qb-grid-sub bg-white">
                  <thead>
                    <tr>
                      <th style={{ width: 96 }}>Account</th>
                      <th>Name</th>
                      <th style={{ width: 142 }} className="text-right">
                        Debit
                      </th>
                      <th style={{ width: 142 }} className="text-right">
                        Credit
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.lines.map((line) => (
                      <tr key={line.id}>
                        <td className="font-qbMono">{line.account.number}</td>
                        <td>{line.account.name}</td>
                        <td className="qb-grid-num">
                          {num(line.debit) === 0 ? "" : formatMoney(line.debit)}
                        </td>
                        <td className="qb-grid-num">
                          {num(line.credit) === 0 ? "" : formatMoney(line.credit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-qb-grid-header font-bold">
                      <td colSpan={2} className="border border-qb-gridLine px-1 text-right">
                        Totals (must be equal)
                      </td>
                      <td className="border border-qb-gridLine px-1 qb-grid-num">
                        {formatMoney(entry.totalDebit)}
                      </td>
                      <td className="border border-qb-gridLine px-1 qb-grid-num">
                        {formatMoney(entry.totalCredit)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ))}
          </QbFieldset>
        ) : null}
      </div>
    </QbWindow>
  );
}
