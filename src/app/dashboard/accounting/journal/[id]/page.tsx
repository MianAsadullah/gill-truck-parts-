import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, sumMoney } from "@/lib/money";
import { isoDay } from "@/lib/period";
import { QbWindow, QbBanner, QbButton, QbPill, QbFieldset } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { ReverseEntryPanel } from "@/components/accounting/ReverseEntryPanel";

export const metadata = { title: "Journal Entry" };

export default async function JournalEntryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Journal Entry">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const { id } = await params;
  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    select: {
      id: true,
      entryNo: true,
      entryDate: true,
      memo: true,
      source: true,
      isReversal: true,
      reversesId: true,
      referenceId: true,
      referenceType: true,
      createdAt: true,
      createdBy: { select: { fullName: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        select: {
          id: true,
          debit: true,
          credit: true,
          memo: true,
          account: { select: { number: true, name: true } },
        },
      },
    },
  });
  if (!entry) notFound();

  const [reversal, original] = await Promise.all([
    prisma.journalEntry.findFirst({
      where: { reversesId: entry.id },
      select: { id: true, entryNo: true, entryDate: true },
    }),
    entry.reversesId
      ? prisma.journalEntry.findUnique({
          where: { id: entry.reversesId },
          select: { id: true, entryNo: true },
        })
      : Promise.resolve(null),
  ]);

  const debit = sumMoney(entry.lines.map((l) => num(l.debit)));
  const credit = sumMoney(entry.lines.map((l) => num(l.credit)));

  const canReverse =
    user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL) &&
    entry.source === "MANUAL" &&
    !entry.isReversal &&
    !reversal;

  return (
    <QbWindow
      icon={<IconLedger />}
      title={"Journal Entry " + entry.entryNo}
      subtitle={"— " + isoDay(entry.entryDate)}
      toolbar={
        <Link href="/dashboard/accounting/journal">
          <QbButton variant="onTitle" size="sm">
            Journal
          </QbButton>
        </Link>
      }
    >
      <div className="p-3 space-y-3">
        {entry.isReversal && original ? (
          <QbBanner variant="warn" title="This entry is a reversal">
            It mirrors{" "}
            <Link
              href={"/dashboard/accounting/journal/" + original.id}
              className="text-qb-blue hover:underline"
            >
              {original.entryNo}
            </Link>
            , which stays in the ledger as posted.
          </QbBanner>
        ) : null}

        {reversal ? (
          <QbBanner variant="warn" title="This entry has been reversed">
            Reversed by{" "}
            <Link
              href={"/dashboard/accounting/journal/" + reversal.id}
              className="text-qb-blue hover:underline"
            >
              {reversal.entryNo}
            </Link>{" "}
            on {isoDay(reversal.entryDate)}. Both remain in the books; the
            pair nets to nothing.
          </QbBanner>
        ) : null}

        <QbFieldset legend="Entry">
          <div className="p-2 space-y-1 text-[12px]">
            <div className="flex gap-4">
              <span className="w-[140px]">Source</span>
              <QbPill status={entry.source} />
            </div>
            <div className="flex gap-4">
              <span className="w-[140px]">Memo</span>
              <span>{entry.memo ?? "—"}</span>
            </div>
            {entry.referenceType === "ManualReference" && entry.referenceId ? (
              <div className="flex gap-4">
                <span className="w-[140px]">Reference</span>
                <span className="font-qbMono">{entry.referenceId}</span>
              </div>
            ) : null}
            <div className="flex gap-4">
              <span className="w-[140px]">Posted by</span>
              <span>{entry.createdBy.fullName}</span>
            </div>
            <div className="flex gap-4 text-qb-inkMuted">
              <span className="w-[140px]">Posted at</span>
              <span className="font-qbMono">
                {entry.createdAt.toISOString().slice(0, 16).replace("T", " ")}
              </span>
            </div>
          </div>
        </QbFieldset>

        <QbFieldset legend="Distribution">
          <table className="qb-grid">
            <thead>
              <tr>
                <th className="w-[300px]">Account</th>
                <th>Memo</th>
                <th className="w-[120px] text-right">Debit</th>
                <th className="w-[120px] text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {entry.lines.map((l) => (
                <tr key={l.id}>
                  <td className="font-qbMono">
                    {l.account.number} {l.account.name}
                  </td>
                  <td>{l.memo ?? "—"}</td>
                  <td className="qb-grid-num">
                    {num(l.debit) !== 0 ? formatMoney(num(l.debit)) : ""}
                  </td>
                  <td className="qb-grid-num">
                    {num(l.credit) !== 0 ? formatMoney(num(l.credit)) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="qb-total-row">
                <td colSpan={2} className="text-right font-semibold">
                  Totals
                </td>
                <td className="qb-grid-num font-semibold">
                  <span data-figure="Debits">{formatMoney(debit)}</span>
                </td>
                <td className="qb-grid-num font-semibold">
                  <span data-figure="Credits">{formatMoney(credit)}</span>
                </td>
              </tr>
            </tfoot>
          </table>
        </QbFieldset>

        {canReverse ? (
          <QbFieldset legend="Correcting this entry">
            <div className="p-2 space-y-2">
              <ReverseEntryPanel
                entryId={entry.id}
                entryNo={entry.entryNo}
                today={isoDay(new Date())}
              />
            </div>
          </QbFieldset>
        ) : entry.source !== "MANUAL" ? (
          <QbBanner variant="ok" title="This entry came from a document">
            It was posted by the {entry.source.toLowerCase().replace(/_/g, " ")}{" "}
            module. To undo it, void the document that created it — that keeps
            the document and the ledger in step, which reversing the ledger
            half on its own would not.
          </QbBanner>
        ) : null}
      </div>
    </QbWindow>
  );
}
