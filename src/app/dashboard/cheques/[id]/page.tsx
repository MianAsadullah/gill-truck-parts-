import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatMoney, num } from "@/lib/money";
import { QbWindow, QbBanner, QbButton, QbPill } from "@/components/qb/Ui";
import {
  IconCheque,
  IconBank,
  IconCalendar,
  IconUser,
  IconDoc,
  IconLedger,
  IconTile,
} from "@/components/qb/icons";
import { ChequePreview } from "@/components/banking/ChequePreview";
import { ChequeActions } from "@/components/banking/ChequeActions";

export const metadata = { title: "Cheque" };

export default async function ChequeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.BANKING_VIEW_CHEQUE)) {
    return (
      <QbWindow icon={<IconCheque />} title="Cheque">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view cheques.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;

  const cheque = await prisma.cheque.findUnique({
    where: { id },
    include: {
      bankAccount: { include: { account: { select: { number: true, name: true } } } },
      template: true,
      createdBy: { select: { fullName: true, employeeCode: true } },
      printedBy: { select: { fullName: true, employeeCode: true } },
      voidedBy: { select: { fullName: true, employeeCode: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: {
          bill: { select: { billNo: true, balanceDue: true } },
          payroll: { select: { reference: true } },
          creditMemo: { select: { creditMemoNo: true } },
          account: { select: { number: true, name: true } },
        },
      },
      billPayment: { select: { paymentNo: true } },
    },
  });
  if (!cheque) notFound();

  const company = await prisma.companySettings.findUnique({ where: { id: "default" } });

  // The journal entry is shown only to someone allowed to read the ledger.
  const journal =
    cheque.journalEntryId && user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)
      ? await prisma.journalEntry.findUnique({
          where: { id: cheque.journalEntryId },
          include: {
            lines: {
              orderBy: { lineNo: "asc" },
              include: { account: { select: { number: true, name: true } } },
            },
          },
        })
      : null;

  const companyAddress = company
    ? [
        company.address1,
        [company.city, company.state].filter(Boolean).join(", ") +
          (company.postalCode ? " " + company.postalCode : ""),
        company.phone,
      ]
        .filter((p) => p && p.trim().length > 0)
        .join("\n")
    : null;

  return (
    <QbWindow
      icon={<IconCheque />}
      title={"Cheque #" + cheque.chequeNumber}
      subtitle={"— " + cheque.payeeName}
      toolbar={
        <ChequeActions
          chequeId={cheque.id}
          chequeNumber={cheque.chequeNumber}
          status={cheque.status}
          canPrint={user.permissions.includes(PERM.BANKING_PRINT_CHEQUE)}
          canVoid={user.permissions.includes(PERM.BANKING_VOID_CHEQUE)}
          canDelete={user.permissions.includes(PERM.BANKING_WRITE_CHEQUE)}
        />
      }
      bodyClassName="bg-qb-canvas"
    >
      <div className="p-3 space-y-3">
        {cheque.status === "VOID" ? (
          <QbBanner variant="err" title={"Voided — " + (cheque.voidReason ?? "")}>
            {cheque.voidedBy
              ? "Voided by " +
                cheque.voidedBy.fullName +
                " on " +
                cheque.voidedAt?.toLocaleString("en-US") +
                ". The posting was reversed and the number will not be reused."
              : null}
          </QbBanner>
        ) : cheque.status === "DRAFT" ? (
          <QbBanner variant="warn" title="Draft — nothing has been posted">
            No money has moved and nothing the stub references has been marked
            paid. Printing this cheque is what posts it.
          </QbBanner>
        ) : null}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 items-start">
          <div className="qb-field-card">
            <div className="qb-field-card-row border-b-0">
              <IconTile>
                <IconBank />
              </IconTile>
              <span className="qb-card-heading">Drawn On</span>
            </div>
            <div className="px-3 pb-3">
              <div className="font-bold text-qb-md">{cheque.bankAccount.name}</div>
              {cheque.bankAccount.institutionName ? (
                <div className="text-qb-xs text-qb-inkMuted">
                  {cheque.bankAccount.institutionName}
                </div>
              ) : null}
              <div className="text-qb-xs text-qb-inkMuted font-qbMono mt-1">
                {cheque.bankAccount.account.number} —{" "}
                {cheque.bankAccount.account.name}
              </div>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconDoc /> Cheque No.
              </span>
              <span className="qb-field-card-value font-qbMono">
                {cheque.chequeNumber}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconCalendar /> Date
              </span>
              <span className="qb-field-card-value font-qbMono">
                {cheque.paymentDate.toLocaleDateString("en-US")}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">
                <IconUser /> Payee
              </span>
              <span className="qb-field-card-value">{cheque.payeeName}</span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Status</span>
              <span className="qb-field-card-value">
                <QbPill status={cheque.status} />
              </span>
            </div>
          </div>

          <div className="qb-field-card">
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Prepared by</span>
              <span className="qb-field-card-value">
                {cheque.createdBy.fullName} ({cheque.createdBy.employeeCode})
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Printed by</span>
              <span className="qb-field-card-value">
                {cheque.printedBy
                  ? cheque.printedBy.fullName +
                    " · " +
                    cheque.printedAt?.toLocaleDateString("en-US")
                  : "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Vendor payment</span>
              <span className="qb-field-card-value font-qbMono">
                {cheque.billPayment?.paymentNo ?? "—"}
              </span>
            </div>
            <div className="qb-field-card-row">
              <span className="qb-field-card-label">Amount</span>
              <span className="qb-field-card-value font-qbMono font-bold text-qb-md">
                {formatMoney(cheque.amount)}
              </span>
            </div>
          </div>
        </div>

        {/* what this cheque settled */}
        <div>
          <div className="qb-card-heading mb-1">What this cheque pays</div>
          <table className="qb-grid min-w-[1180px]">
            <thead>
              <tr>
                <th style={{ width: 56 }}>#</th>
                <th style={{ width: 150 }}>Date</th>
                <th>Description</th>
                <th style={{ width: 160 }}>Source</th>
                <th style={{ width: 260 }}>Settles</th>
                <th style={{ width: 150 }} className="text-right">
                  Amount
                </th>
                <th style={{ width: 130 }} className="text-right">
                  Tax
                </th>
                <th style={{ width: 150 }} className="text-right">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {cheque.lines.map((l) => (
                <tr key={l.id}>
                  <td className="text-qb-inkMuted">{l.lineNo}</td>
                  <td className="font-qbMono">
                    {l.lineDate.toLocaleDateString("en-US")}
                  </td>
                  <td className="qb-cell-wrap">{l.description}</td>
                  <td className="text-qb-xs">{l.source}</td>
                  <td className="text-qb-xs font-qbMono">
                    {l.bill
                      ? "Bill " + l.bill.billNo
                      : l.payroll
                        ? l.payroll.reference
                        : l.creditMemo
                          ? "Credit " + l.creditMemo.creditMemoNo
                          : l.account
                            ? l.account.number + " — " + l.account.name
                            : "—"}
                  </td>
                  <td className="qb-grid-num">{formatMoney(l.amount)}</td>
                  <td className="qb-grid-num">{formatMoney(l.tax)}</td>
                  <td className="qb-grid-num font-bold">{formatMoney(l.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="qb-total-row">
                <td colSpan={7} className="text-right font-bold">
                  Cheque total
                </td>
                <td className="qb-grid-num font-bold">{formatMoney(cheque.amount)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* GL posting, accounting roles only */}
        {journal ? (
          <div>
            <div className="qb-card-heading mb-1 flex items-center gap-2">
              <IconLedger /> General ledger — {journal.entryNo}
            </div>
            <table className="qb-grid min-w-[900px]">
              <thead>
                <tr>
                  <th style={{ width: 300 }}>Account</th>
                  <th>Memo</th>
                  <th style={{ width: 170 }} className="text-right">
                    Debit
                  </th>
                  <th style={{ width: 170 }} className="text-right">
                    Credit
                  </th>
                </tr>
              </thead>
              <tbody>
                {journal.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="font-qbMono">
                      {l.account.number} — {l.account.name}
                    </td>
                    <td className="qb-cell-wrap text-qb-xs">{l.memo ?? ""}</td>
                    <td className="qb-grid-num">
                      {num(l.debit) === 0 ? "" : formatMoney(l.debit)}
                    </td>
                    <td className="qb-grid-num">
                      {num(l.credit) === 0 ? "" : formatMoney(l.credit)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="qb-balance-row">
                  <td colSpan={2} className="text-right font-bold">
                    Posted
                  </td>
                  <td className="qb-grid-num font-bold">
                    {formatMoney(journal.totalDebit)}
                  </td>
                  <td className="qb-grid-num font-bold">
                    {formatMoney(journal.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : null}

        {/* the cheque as printed */}
        <div>
          <div className="qb-card-heading mb-1">As printed</div>
          <div className="max-w-[1000px]">
            <ChequePreview
              data={{
                chequeNumber: cheque.chequeNumber,
                payeeName: cheque.payeeName,
                paymentDate: cheque.paymentDate,
                amount: num(cheque.amount),
                amountInWords: cheque.amountInWords,
                memo: cheque.memo,
                currency: cheque.bankAccount.currency,
                companyName: company?.legalName ?? "Gill Truck Parts",
                companyAddress,
                bankName: cheque.bankAccount.institutionName,
                bankAddress: cheque.bankAccount.institutionAddress,
                routingNumber: cheque.bankAccount.routingNumber,
                accountNumber: cheque.bankAccount.accountNumber,
                layout: cheque.template?.layout ?? "CHEQUE_STUB",
                status: cheque.status,
                lines: cheque.lines.map((l) => ({
                  lineDate: l.lineDate,
                  description: l.description,
                  amount: l.amount,
                  tax: l.tax,
                  total: l.total,
                })),
              }}
            />
          </div>
        </div>

        <div className="text-qb-xs text-qb-inkMuted">
          <Link href="/dashboard/cheques" className="text-qb-blue hover:underline">
            ← Back to the cheque register
          </Link>
        </div>
      </div>
    </QbWindow>
  );
}
