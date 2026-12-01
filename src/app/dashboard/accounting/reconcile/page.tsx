import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney } from "@/lib/money";
import { QbWindow, QbBanner, QbEmpty, QbPill, QbFieldset } from "@/components/qb/Ui";
import { IconBank } from "@/components/qb/icons";
import { ReconcileStart } from "@/components/banking/ReconcileStart";

export const metadata = { title: "Reconcile Accounts" };

/**
 * Reconcile Accounts.
 *
 * One row per bank account showing where it stands: what the ledger says,
 * when it was last proved against a statement, and how much has moved
 * since. That last figure is the useful one — an account with 340 uncleared
 * lines has not been reconciled in a year, and the screen should say so
 * without anyone having to open it.
 */
export default async function ReconcilePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.BANKING_RECONCILE)) {
    return (
      <QbWindow icon={<IconBank />} title="Reconcile Accounts">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot reconcile a bank account. This is
            kept separate from writing cheques on purpose.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const banks = await prisma.bankAccount.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      institutionName: true,
      accountId: true,
      account: { select: { number: true, name: true, balance: true } },
    },
  });

  const rows = await Promise.all(
    banks.map(async (b) => {
      const [open, last, unclearedCount] = await Promise.all([
        prisma.bankReconciliation.findFirst({
          where: { bankAccountId: b.id, status: "IN_PROGRESS" },
          select: { id: true, statementDate: true, statementBalance: true },
        }),
        prisma.bankReconciliation.findFirst({
          where: { bankAccountId: b.id, status: "COMPLETED" },
          orderBy: { statementDate: "desc" },
          select: {
            id: true,
            statementDate: true,
            statementBalance: true,
            completedAt: true,
            completedBy: { select: { fullName: true } },
          },
        }),
        prisma.journalLine.count({
          where: { accountId: b.accountId, clearedOn: null },
        }),
      ]);
      return { bank: b, open, last, unclearedCount };
    }),
  );

  const history = await prisma.bankReconciliation.findMany({
    orderBy: [{ statementDate: "desc" }],
    take: 25,
    select: {
      id: true,
      statementDate: true,
      statementBalance: true,
      clearedAmount: true,
      status: true,
      completedAt: true,
      bankAccount: { select: { name: true } },
      completedBy: { select: { fullName: true } },
      _count: { select: { items: true } },
    },
  });

  const iso = (d: Date) => d.toISOString().slice(0, 10);

  return (
    <QbWindow
      icon={<IconBank />}
      title="Reconcile Accounts"
      subtitle="— prove the chequebook against the bank's own statement"
      
    >
      <div className="p-3 space-y-3">
        <QbBanner variant="ok" title="What reconciling is for">
          The ledger and the statement always disagree — a cheque written on
          the 29th clears on the 4th. Reconciling asks a narrower question:
          <strong> last month&apos;s proved balance, plus everything that has
          cleared since, should equal what the bank now says.</strong> If it
          does not, something is wrong, and this is the only screen that will
          find it. A reconciliation <em>posts nothing of its own</em> and
          cannot be filed while out of balance.
        </QbBanner>

        <QbFieldset legend="Accounts">
          <table className="qb-grid">
            <thead>
              <tr>
                <th className="text-left">Account</th>
                <th className="text-left">GL</th>
                <th className="text-right">Ledger balance</th>
                <th className="text-left">Last proved</th>
                <th className="text-right">Uncleared lines</th>
                <th className="text-left">State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ bank, open, last, unclearedCount }) => (
                <tr key={bank.id}>
                  <td>
                    <div className="font-medium">{bank.name}</div>
                    {bank.institutionName ? (
                      <div className="text-qb-inkMuted text-[11px]">
                        {bank.institutionName}
                      </div>
                    ) : null}
                  </td>
                  <td className="font-qbMono">
                    {bank.account.number} {bank.account.name}
                  </td>
                  <td className="qb-grid-num">
                    {formatMoney(num(bank.account.balance))}
                  </td>
                  <td>
                    {last ? (
                      <>
                        <div className="font-qbMono">{iso(last.statementDate)}</div>
                        <div className="text-qb-inkMuted text-[11px]">
                          {formatMoney(num(last.statementBalance))}
                          {last.completedBy ? " · " + last.completedBy.fullName : ""}
                        </div>
                      </>
                    ) : (
                      <span className="text-qb-inkMuted">never</span>
                    )}
                  </td>
                  <td className="qb-grid-num">{unclearedCount}</td>
                  <td>
                    {open ? (
                      <Link
                        href={"/dashboard/accounting/reconcile/" + open.id}
                        className="text-qb-blue hover:underline"
                      >
                        resume {iso(open.statementDate)}
                      </Link>
                    ) : (
                      <span className="text-qb-inkMuted">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <QbEmpty>No active bank accounts.</QbEmpty>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </QbFieldset>

        <ReconcileStart
          banks={rows.map(({ bank, open, last }) => ({
            id: bank.id,
            name: bank.name,
            glLabel: bank.account.number + " " + bank.account.name,
            hasOpen: Boolean(open),
            openId: open?.id ?? null,
            lastProvedOn: last ? iso(last.statementDate) : null,
            openingBalance: last ? num(last.statementBalance) : 0,
          }))}
        />

        <QbFieldset legend="Reconciliation history">
          <table className="qb-grid">
            <thead>
              <tr>
                <th className="text-left">Account</th>
                <th className="text-left">Statement date</th>
                <th className="text-right">Statement balance</th>
                <th className="text-right">Cleared</th>
                <th className="text-right">Lines</th>
                <th className="text-left">Status</th>
                <th className="text-left">Proved by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{h.bankAccount.name}</td>
                  <td className="font-qbMono">{iso(h.statementDate)}</td>
                  <td className="qb-grid-num">
                    {formatMoney(num(h.statementBalance))}
                  </td>
                  <td className="qb-grid-num">
                    {h.status === "COMPLETED" ? formatMoney(num(h.clearedAmount)) : "—"}
                  </td>
                  <td className="qb-grid-num">{h._count.items}</td>
                  <td>
                    <QbPill status={h.status === "COMPLETED" ? "RECONCILED" : "IN PROGRESS"} />
                  </td>
                  <td>{h.completedBy?.fullName ?? "—"}</td>
                  <td>
                    <Link
                      href={"/dashboard/accounting/reconcile/" + h.id}
                      className="text-qb-blue hover:underline"
                    >
                      open
                    </Link>
                  </td>
                </tr>
              ))}
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <QbEmpty>
                      Nothing reconciled yet. Start with the closing balance from
                      your most recent statement.
                    </QbEmpty>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </QbFieldset>
      </div>
    </QbWindow>
  );
}
