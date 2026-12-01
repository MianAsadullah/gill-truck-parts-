import { redirect, notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconBank } from "@/components/qb/icons";
import { ReconcileWorksheet } from "@/components/banking/ReconcileWorksheet";

export const metadata = { title: "Reconcile" };

/**
 * The reconciliation worksheet.
 *
 * Shows every movement of the bank's GL account that has not already been
 * proved on an earlier reconciliation — so cheques, deposits, card
 * settlements and manual entries all appear without this page knowing
 * those words. Anything cleared on an EARLIER reconciliation is deliberately
 * absent: it is already inside the opening balance, and showing it again
 * would invite it to be counted twice.
 */
export default async function ReconcileWorksheetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.BANKING_RECONCILE)) {
    return (
      <QbWindow icon={<IconBank />} title="Reconcile">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot reconcile a bank account.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const rec = await prisma.bankReconciliation.findUnique({
    where: { id },
    select: {
      id: true,
      statementDate: true,
      statementBalance: true,
      openingBalance: true,
      clearedAmount: true,
      status: true,
      notes: true,
      completedAt: true,
      completedBy: { select: { fullName: true } },
      createdBy: { select: { fullName: true } },
      bankAccount: {
        select: {
          id: true,
          name: true,
          accountId: true,
          institutionName: true,
          account: { select: { number: true, name: true, balance: true } },
        },
      },
    },
  });
  if (!rec) notFound();

  /*
   * Everything on this account that is either untouched or ticked on THIS
   * reconciliation. A line proved on an earlier one is inside the opening
   * balance already.
   */
  const lines = await prisma.journalLine.findMany({
    where: {
      accountId: rec.bankAccount.accountId,
      OR: [{ clearedOn: null }, { clearedOn: { reconciliationId: rec.id } }],
    },
    orderBy: [{ entry: { entryDate: "asc" } }, { entry: { entryNo: "asc" } }],
    select: {
      id: true,
      debit: true,
      credit: true,
      memo: true,
      clearedOn: { select: { clearedDate: true } },
      entry: {
        select: {
          id: true,
          entryNo: true,
          entryDate: true,
          source: true,
          memo: true,
          referenceType: true,
        },
      },
    },
  });

  /*
   * A cheque number is what a bank statement actually shows, so the
   * worksheet has to show it too — matching 6514 against "JE-000212" is
   * not matching. Pulled in one query and joined by entry number rather
   * than per row.
   */
  const entryIds = lines.map((l) => l.entry.id);
  const [cheques, deposits] = await Promise.all([
    entryIds.length > 0
      ? prisma.cheque.findMany({
          // Cheque carries journalEntryId without a Prisma relation, so
          // this matches on the id rather than joining.
          where: { journalEntryId: { in: entryIds } },
          select: { chequeNumber: true, payeeName: true, journalEntryId: true, status: true },
        })
      : Promise.resolve([]),
    entryIds.length > 0
      ? prisma.deposit.findMany({
          where: { journalEntries: { some: { id: { in: entryIds } } } },
          select: { depositNo: true, journalEntries: { select: { id: true } } },
        })
      : Promise.resolve([]),
  ]);

  const docByEntry = new Map<string, string>();
  for (const c of cheques) {
    if (c.journalEntryId) {
      docByEntry.set(
        c.journalEntryId,
        "Chq " + c.chequeNumber + " · " + c.payeeName + (c.status === "VOID" ? " (void)" : ""),
      );
    }
  }
  for (const d of deposits) {
    for (const e of d.journalEntries) docByEntry.set(e.id, d.depositNo);
  }

  const iso = (d: Date) => d.toISOString().slice(0, 10);

  return (
    <ReconcileWorksheet
      rec={{
        id: rec.id,
        statementDate: iso(rec.statementDate),
        statementBalance: num(rec.statementBalance),
        openingBalance: num(rec.openingBalance),
        clearedAmount: num(rec.clearedAmount),
        status: rec.status,
        notes: rec.notes,
        completedAt: rec.completedAt ? iso(rec.completedAt) : null,
        completedBy: rec.completedBy?.fullName ?? null,
        startedBy: rec.createdBy.fullName,
        bankName: rec.bankAccount.name,
        institution: rec.bankAccount.institutionName,
        glLabel:
          rec.bankAccount.account.number + " " + rec.bankAccount.account.name,
        ledgerBalance: num(rec.bankAccount.account.balance),
      }}
      lines={lines.map((l) => ({
        journalLineId: l.id,
        date: iso(l.entry.entryDate),
        entryNo: l.entry.entryNo,
        source: l.entry.source,
        document: docByEntry.get(l.entry.id) ?? null,
        memo: l.memo ?? l.entry.memo ?? "",
        debit: num(l.debit),
        credit: num(l.credit),
        cleared: Boolean(l.clearedOn),
        clearedDate: l.clearedOn ? iso(l.clearedOn.clearedDate) : null,
      }))}
    />
  );
}
