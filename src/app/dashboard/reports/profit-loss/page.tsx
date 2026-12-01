import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, formatAccounting } from "@/lib/money";
import { isoDay } from "@/lib/period";
import {
  buildProfitAndLoss,
  fiscalYearStart,
  sumsByAccount,
  type StatementSection,
} from "@/lib/financials";
import { QbWindow, QbBanner, QbButton, QbEmpty } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";

export const metadata = { title: "Profit & Loss" };

/**
 * Profit & Loss (the income statement).
 *
 * Gated on `reports.view_profit`, which counter staff do not have — and
 * that is not a formality. A profit and loss shows cost of goods sold
 * against income, so anyone reading it can derive the shop's margin on
 * every class of part. The cost firewall is only as good as its narrowest
 * gap, and a report is the easiest gap to leave open.
 *
 * Figures come from the journal lines in the period, never from
 * `Account.balance`, which is a cumulative running total since inception
 * and would turn any date range into the same answer.
 */
export default async function ProfitAndLossPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.REPORTS_VIEW_PROFIT)) {
    return (
      <QbWindow icon={<IconReport />} title="Profit & Loss">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view profit figures. A profit
            and loss sets cost of goods sold against income, so reading one
            reveals the margin on every part the shop sells.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const company = await prisma.companySettings.findUnique({
    where: { id: "default" },
    select: { fiscalYearStartMonth: true, legalName: true },
  });
  const fyStartMonth = company?.fiscalYearStartMonth ?? 1;

  const params = await searchParams;
  const today = new Date();
  const defaultFrom = fiscalYearStart(today, fyStartMonth);

  const from = params.from ? new Date(params.from + "T00:00:00") : defaultFrom;
  const to = params.to ? new Date(params.to + "T23:59:59") : today;

  const [accounts, lines] = await Promise.all([
    prisma.account.findMany({
      orderBy: { number: "asc" },
      select: { id: true, number: true, name: true, type: true },
    }),
    prisma.journalLine.findMany({
      where: { entry: { entryDate: { gte: from, lte: to } } },
      select: { accountId: true, debit: true, credit: true },
    }),
  ]);

  const pl = buildProfitAndLoss(
    accounts,
    sumsByAccount(
      lines.map((l) => ({
        accountId: l.accountId,
        debit: num(l.debit),
        credit: num(l.credit),
      })),
    ),
  );

  const isFiscalYearToDate =
    !params.from && !params.to;

  return (
    <QbWindow
      icon={<IconReport />}
      title="Profit & Loss"
      subtitle={"— " + isoDay(from) + " to " + isoDay(to)}
      toolbar={
        <Link href="/dashboard/reports/balance-sheet">
          <QbButton variant="onTitle" size="sm">
            Balance Sheet
          </QbButton>
        </Link>
      }
      bodyClassName="bg-white"
    >
      <form
        method="get"
        className="bg-qb-chrome border-b border-qb-line px-2 py-1 flex items-end gap-2 sticky top-0 z-20"
      >
        <div>
          <label htmlFor="from" className="qb-label block">
            From
          </label>
          <input id="from" name="from" type="date" className="qb-input w-[150px]" defaultValue={isoDay(from)} />
        </div>
        <div>
          <label htmlFor="to" className="qb-label block">
            To
          </label>
          <input id="to" name="to" type="date" className="qb-input w-[150px]" defaultValue={isoDay(to)} />
        </div>
        <QbButton type="submit" variant="primary">
          Run
        </QbButton>
        <Link href="/dashboard/reports/profit-loss" className="text-qb-blue hover:underline text-[11px] pb-1">
          Fiscal year to date
        </Link>
      </form>

      <div className="p-3">
        {isFiscalYearToDate ? (
          <div className="text-[11px] text-qb-inkMuted mb-2" data-note="fy">
            Fiscal year to date. The year starts in month {fyStartMonth} per
            Company Settings, so this period begins {isoDay(from)}.
          </div>
        ) : null}

        <table className="qb-grid max-w-[720px]">
          <tbody>
            <Section section={pl.income} />
            <Section section={pl.costOfSales} />
            <Total label="Gross Profit" amount={pl.grossProfit} figure="grossProfit" strong />
            {pl.grossMarginPct !== null ? (
              <tr>
                <td className="text-qb-inkMuted text-[11px]" colSpan={1}>
                  Gross margin
                </td>
                <td className="qb-grid-num text-qb-inkMuted text-[11px]">
                  <span data-figure="grossMarginPct">{pl.grossMarginPct.toFixed(1)}%</span>
                </td>
              </tr>
            ) : null}
            <Section section={pl.expenses} />
            <Total label="Operating Income" amount={pl.operatingIncome} figure="operatingIncome" strong />
            {pl.otherIncome.lines.length > 0 ? <Section section={pl.otherIncome} /> : null}
            {pl.otherExpenses.lines.length > 0 ? <Section section={pl.otherExpenses} /> : null}
            <Total label="Net Income" amount={pl.netIncome} figure="netIncome" strong doubleRule />
          </tbody>
        </table>

        {pl.income.lines.length === 0 &&
        pl.costOfSales.lines.length === 0 &&
        pl.expenses.lines.length === 0 ? (
          <QbEmpty>Nothing was posted in this period.</QbEmpty>
        ) : null}

        <div className="mt-3 text-[11px] text-qb-inkMuted max-w-[720px]">
          Every figure is summed from the journal lines dated in the period —
          not from the running balance on each account, which is cumulative
          since the books began and would give the same answer for any dates
          you chose. An account with no movement in the period is not shown;
          the chart of accounts is the document that lists what exists.
        </div>
      </div>
    </QbWindow>
  );
}

function Section({ section }: { section: StatementSection }) {
  return (
    <>
      <tr className="qb-group-row">
        <td>{section.label}</td>
        <td />
      </tr>
      {section.lines.map((l) => (
        <tr key={l.number}>
          <td className="pl-4">
            <span className="font-qbMono text-qb-inkMuted">{l.number}</span> {l.name}
          </td>
          <td className="qb-grid-num">{formatAccounting(l.amount)}</td>
        </tr>
      ))}
      <tr>
        <td className="pl-4 text-qb-inkMuted">Total {section.label}</td>
        <td className="qb-grid-num border-t border-qb-line">
          <span data-figure={"total:" + section.label}>{formatMoney(section.total)}</span>
        </td>
      </tr>
    </>
  );
}

function Total({
  label,
  amount,
  figure,
  strong,
  doubleRule,
}: {
  label: string;
  amount: number;
  figure: string;
  strong?: boolean;
  doubleRule?: boolean;
}) {
  return (
    <tr className={strong ? "qb-total-row" : ""}>
      <td className={strong ? "font-semibold" : ""}>{label}</td>
      <td
        className={
          "qb-grid-num " +
          (strong ? "font-semibold " : "") +
          (doubleRule ? "border-t-2 border-double border-qb-ink " : "") +
          (amount < 0 ? "text-qb-red" : "")
        }
      >
        <span data-figure={figure}>{formatAccounting(amount)}</span>
      </td>
    </tr>
  );
}
