import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, sumMoney } from "@/lib/money";
import { isoDay } from "@/lib/period";
import { QbWindow, QbBanner, QbButton, QbPill, QbEmpty } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";

export const metadata = { title: "General Journal" };

/**
 * The manual entries, and only the manual entries.
 *
 * Every posting in the system is a JournalEntry, so this list filters to
 * source MANUAL on purpose: the General Ledger screen already shows
 * everything, and what an accountant wants here is the much shorter list of
 * postings that were asserted by a person rather than produced by a
 * document. Those are the ones worth re-reading.
 */
export default async function JournalPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Reading the journal needs GL access; posting to it needs more.
  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconLedger />} title="General Journal">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  const canPost = user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL);

  const entries = await prisma.journalEntry.findMany({
    where: { source: "MANUAL" },
    orderBy: [{ entryDate: "desc" }, { entryNo: "desc" }],
    take: 100,
    select: {
      id: true,
      entryNo: true,
      entryDate: true,
      memo: true,
      isReversal: true,
      reversesId: true,
      createdBy: { select: { fullName: true } },
      lines: { select: { debit: true } },
    },
  });

  // Which of these have been reversed, so the list can say so rather than
  // leaving someone to scan for a mirrored amount.
  const reversedIds = new Set(
    entries.map((e) => e.reversesId).filter((x): x is string => Boolean(x)),
  );
  const reversalNoById = new Map(
    entries
      .filter((e) => e.reversesId)
      .map((e) => [e.reversesId as string, e.entryNo]),
  );
  const noById = new Map(entries.map((e) => [e.id, e.entryNo]));

  return (
    <QbWindow
      icon={<IconLedger />}
      title="General Journal"
      subtitle="— postings made by hand"
      toolbar={
        canPost ? (
          <Link href="/dashboard/accounting/journal/new">
            <QbButton variant="onTitle" size="sm">
              New entry
            </QbButton>
          </Link>
        ) : null
      }
    >
      <div className="p-3 space-y-3">
        <QbBanner variant="ok" title="Why these are listed separately">
          Every posting in the books is a journal entry; these are the ones a
          person asserted rather than a document produced. They carry no
          invoice or cheque to go back to, so the memo and the name against
          each is the whole audit trail — which is also why each one is
          recorded in the compliance register.
        </QbBanner>

        <table className="qb-grid">
          <thead>
            <tr>
              <th className="w-[100px]">Entry</th>
              <th className="w-[100px]">Date</th>
              <th>Memo</th>
              <th className="w-[130px]">Posted by</th>
              <th className="w-[110px] text-right">Amount</th>
              <th className="w-[150px]">State</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const amount = sumMoney(e.lines.map((l) => num(l.debit)));
              const wasReversed = reversedIds.has(e.id);
              return (
                <tr key={e.id}>
                  <td className="font-qbMono">
                    <Link
                      href={"/dashboard/accounting/journal/" + e.id}
                      className="text-qb-blue hover:underline"
                    >
                      {e.entryNo}
                    </Link>
                  </td>
                  <td className="font-qbMono">{isoDay(e.entryDate)}</td>
                  <td>{e.memo}</td>
                  <td>{e.createdBy.fullName}</td>
                  <td className="qb-grid-num">{formatMoney(amount)}</td>
                  <td>
                    {e.isReversal ? (
                      <span className="text-[11px]">
                        <QbPill status="REVERSAL" />{" "}
                        {e.reversesId ? (
                          <span className="font-qbMono text-qb-inkMuted">
                            of {noById.get(e.reversesId) ?? "—"}
                          </span>
                        ) : null}
                      </span>
                    ) : wasReversed ? (
                      <span className="text-[11px]">
                        <QbPill status="REVERSED" />{" "}
                        <span className="font-qbMono text-qb-inkMuted">
                          by {reversalNoById.get(e.id)}
                        </span>
                      </span>
                    ) : (
                      <QbPill status="POSTED" />
                    )}
                  </td>
                </tr>
              );
            })}
            {entries.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <QbEmpty>
                    No journal entries have been made by hand. Everything in
                    the ledger came from a document.
                  </QbEmpty>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </QbWindow>
  );
}
