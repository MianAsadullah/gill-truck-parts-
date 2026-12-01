import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { isoDay, firstOpenDate, endOfPreviousMonth, isDateClosed } from "@/lib/period";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { CloseBooksPanel } from "@/components/accounting/CloseBooksPanel";

export const metadata = { title: "Close the Books" };

/**
 * Close the Books.
 *
 * The screen deliberately shows readiness before it shows the button.
 * Closing a month whose bank has not been reconciled is the classic
 * mistake: it locks the period that the one control capable of finding a
 * missing cheque has not yet been run over. So the page states, per
 * chequebook, whether the statement is proved through the date about to
 * be closed — and says plainly that it will not stop you, because
 * sometimes a month must close before the statement arrives.
 */
export default async function CloseBooksPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_CLOSE_PERIOD)) {
    return (
      <QbWindow icon={<IconLedger />} title="Close the Books">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot close or reopen an accounting
            period.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const latest = await prisma.periodClose.findFirst({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { closedThrough: true, closedBy: { select: { fullName: true } } },
  });
  const closedThrough = latest?.closedThrough ?? null;

  const history = await prisma.periodClose.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 25,
    select: {
      id: true,
      closedThrough: true,
      previousThrough: true,
      isReopen: true,
      reason: true,
      createdAt: true,
      closedBy: { select: { fullName: true } },
    },
  });

  // The usual thing to close is the month just gone.
  const suggested = endOfPreviousMonth(new Date());

  /*
   * What is sitting in the period about to be closed, and is the bank
   * proved through it? Both are read for the suggested date; the client
   * re-reads nothing, so changing the date in the form does not refresh
   * these — which is why they are labelled with the date they describe.
   */
  const openFrom = closedThrough ? firstOpenDate(closedThrough) : null;
  const entriesInPeriod = await prisma.journalEntry.count({
    where: {
      entryDate: {
        ...(openFrom ? { gte: openFrom } : {}),
        lte: suggested,
      },
    },
  });

  const banks = await prisma.bankAccount.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      account: { select: { number: true, name: true, balance: true } },
    },
  });

  const readiness = await Promise.all(
    banks.map(async (b) => {
      const [proved, open] = await Promise.all([
        prisma.bankReconciliation.findFirst({
          where: { bankAccountId: b.id, status: "COMPLETED" },
          orderBy: { statementDate: "desc" },
          select: { statementDate: true },
        }),
        prisma.bankReconciliation.findFirst({
          where: { bankAccountId: b.id, status: "IN_PROGRESS" },
          select: { statementDate: true },
        }),
      ]);
      return {
        name: b.name,
        glLabel: b.account.number + " " + b.account.name,
        balance: num(b.account.balance),
        provedThrough: proved ? isoDay(proved.statementDate) : null,
        // Proved far enough? The statement must reach the closing date.
        coversClose: proved ? !isDateClosed(proved.statementDate, suggested) : false,
        hasOpen: Boolean(open),
      };
    }),
  );

  return (
    <CloseBooksPanel
      closedThrough={closedThrough ? isoDay(closedThrough) : null}
      closedBy={latest?.closedBy?.fullName ?? null}
      firstOpen={
        closedThrough ? isoDay(firstOpenDate(closedThrough)!) : null
      }
      suggested={isoDay(suggested)}
      entriesInPeriod={entriesInPeriod}
      readiness={readiness}
      history={history.map((h) => ({
        id: h.id,
        closedThrough: h.closedThrough ? isoDay(h.closedThrough) : null,
        previousThrough: h.previousThrough ? isoDay(h.previousThrough) : null,
        isReopen: h.isReopen,
        reason: h.reason,
        at: h.createdAt.toISOString().slice(0, 16).replace("T", " "),
        by: h.closedBy.fullName,
      }))}
    />
  );
}
