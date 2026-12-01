import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, formatAccounting } from "@/lib/money";
import { isoDay } from "@/lib/period";
import {
  buildBalanceSheet,
  fiscalYearStart,
  sumsByAccount,
  type StatementSection,
} from "@/lib/financials";
import { QbWindow, QbBanner, QbButton } from "@/components/qb/Ui";
import { IconReport } from "@/components/qb/icons";

export const metadata = { title: "Balance Sheet" };

/**
 * Balance Sheet (the statement of financial position).
 *
 * Gated on `accounting.view_gl` rather than `reports.view_profit`. A store
 * manager may see how the shop traded; what the company owns and owes is a
 * narrower question, and the roles that hold view_gl are the accountant and
 * the admin.
 *
 * WHY THERE IS A "RETAINED EARNINGS NOT YET CLOSED" LINE
 * -----------------------------------------------------
 * A trial balance always balances. A balance sheet does not follow from
 * that: income and expense accounts are nominal, they accumulate from the
 * first day the books were kept, and nothing in this system posts a
 * year-end entry closing them into retained earnings. So the figure in
 * 3900 is only what was explicitly posted there, and
 * assets = liabilities + equity holds only once the cumulative result of
 * every nominal account is carried in equity.
 *
 * Shown as two lines rather than one, split at the fiscal year boundary,
 * because a single unexplained number in equity is the thing that makes
 * people distrust a balance sheet. The reasoning is in
 * `src/lib/financials.ts`.
 */
export default async function BalanceSheetPage({
  searchParams,
}: {
  searchParams: Promise<{ asOf?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconReport />} title="Balance Sheet">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger, which
            a balance sheet is a summary of.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const company = await prisma.companySettings.findUnique({
    where: { id: "default" },
    select: { fiscalYearStartMonth: true },
  });
  const fyStartMonth = company?.fiscalYearStartMonth ?? 1;

  const params = await searchParams;
  const asOf = params.asOf ? new Date(params.asOf + "T23:59:59") : new Date();
  const fyStart = fiscalYearStart(asOf, fyStartMonth);

  const [accounts, allLines, yearLines] = await Promise.all([
    prisma.account.findMany({
      orderBy: { number: "asc" },
      select: { id: true, number: true, name: true, type: true },
    }),
    prisma.journalLine.findMany({
      where: { entry: { entryDate: { lte: asOf } } },
      select: { accountId: true, debit: true, credit: true },
    }),
    prisma.journalLine.findMany({
      where: { entry: { entryDate: { gte: fyStart, lte: asOf } } },
      select: { accountId: true, debit: true, credit: true },
    }),
  ]);

  const shape = (rows: typeof allLines) =>
    sumsByAccount(
      rows.map((l) => ({
        accountId: l.accountId,
        debit: num(l.debit),
        credit: num(l.credit),
      })),
    );

  const bs = buildBalanceSheet({
    accounts,
    asOfSums: shape(allLines),
    currentYearSums: shape(yearLines),
  });

  return (
    <QbWindow
      icon={<IconReport />}
      title="Balance Sheet"
      subtitle={"— as of " + isoDay(asOf)}
      toolbar={
        <Link href="/dashboard/reports/profit-loss">
          <QbButton variant="onTitle" size="sm">
            Profit &amp; Loss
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
          <label htmlFor="asOf" className="qb-label block">
            As of
          </label>
          <input
            id="asOf"
            name="asOf"
            type="date"
            className="qb-input w-[150px]"
            defaultValue={isoDay(asOf)}
          />
        </div>
        <QbButton type="submit" variant="primary">
          Run
        </QbButton>
      </form>

      <div className="p-3">
        {bs.balances ? (
          <QbBanner variant="ok" title="Assets equal liabilities plus equity">
            <span data-state="balanced">
              The statement balances exactly. It only can once the cumulative
              result of every income and expense account is carried in equity —
              see the two earnings lines below.
            </span>
          </QbBanner>
        ) : (
          <QbBanner variant="err" title="This balance sheet does NOT balance">
            <span data-state="unbalanced">
              Assets are out by {formatMoney(bs.difference)} against
              liabilities plus equity. That should be impossible — the posting
              chokepoint refuses an unbalanced entry — so it means something
              reached the ledger without going through it. Run{" "}
              <code>npm run verify</code>.
            </span>
          </QbBanner>
        )}

        <table className="qb-grid max-w-[720px] mt-2">
          <tbody>
            <Section section={bs.assets} />
            <Total label="Total Assets" amount={bs.assets.total} figure="totalAssets" doubleRule />

            <Section section={bs.liabilities} />

            <tr className="qb-group-row">
              <td>Equity</td>
              <td />
            </tr>
            {bs.equityAccounts.lines.map((l) => (
              <tr key={l.number}>
                <td className="pl-4">
                  <span className="font-qbMono text-qb-inkMuted">{l.number}</span> {l.name}
                </td>
                <td className="qb-grid-num">{formatAccounting(l.amount)}</td>
              </tr>
            ))}
            <tr>
              <td className="pl-4">
                Retained earnings — prior years
                <span className="text-qb-inkMuted text-[11px]">
                  {" "}
                  (not yet closed out)
                </span>
              </td>
              <td className="qb-grid-num">
                <span data-figure="priorYearEarnings">
                  {formatAccounting(bs.priorYearEarnings)}
                </span>
              </td>
            </tr>
            <tr>
              <td className="pl-4">
                Net income — fiscal year to date
                <span className="text-qb-inkMuted text-[11px]">
                  {" "}
                  (from {isoDay(fyStart)})
                </span>
              </td>
              <td className="qb-grid-num">
                <span data-figure="currentYearEarnings">
                  {formatAccounting(bs.currentYearEarnings)}
                </span>
              </td>
            </tr>
            <tr>
              <td className="pl-4 text-qb-inkMuted">Total Equity</td>
              <td className="qb-grid-num border-t border-qb-line">
                <span data-figure="totalEquity">{formatMoney(bs.totalEquity)}</span>
              </td>
            </tr>

            <Total
              label="Total Liabilities and Equity"
              amount={bs.totalLiabilitiesAndEquity}
              figure="totalLiabilitiesAndEquity"
              doubleRule
            />
            <tr>
              <td className="text-qb-inkMuted text-[11px]">Difference</td>
              <td className="qb-grid-num text-[11px]">
                <span
                  data-figure="difference"
                  className={bs.balances ? "text-qb-inkMuted" : "text-qb-red font-semibold"}
                >
                  {formatMoney(bs.difference)}
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="mt-3 text-[11px] text-qb-inkMuted max-w-[720px]">
          There is no year-end closing entry in this system, so income and
          expense accounts are never emptied into retained earnings. The two
          earnings lines above are what that omission costs: they are computed,
          not posted, and together they carry the result of every nominal
          account since the books began. Without them this statement would be
          out by exactly that amount while the trial balance went on balancing.
          The split is at the fiscal year start from Company Settings.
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
      {section.label !== "Assets" ? (
        <tr>
          <td className="pl-4 text-qb-inkMuted">Total {section.label}</td>
          <td className="qb-grid-num border-t border-qb-line">
            <span data-figure={"total:" + section.label}>{formatMoney(section.total)}</span>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function Total({
  label,
  amount,
  figure,
  doubleRule,
}: {
  label: string;
  amount: number;
  figure: string;
  doubleRule?: boolean;
}) {
  return (
    <tr className="qb-total-row">
      <td className="font-semibold">{label}</td>
      <td
        className={
          "qb-grid-num font-semibold " +
          (doubleRule ? "border-t-2 border-double border-qb-ink " : "") +
          (amount < 0 ? "text-qb-red" : "")
        }
      >
        <span data-figure={figure}>{formatAccounting(amount)}</span>
      </td>
    </tr>
  );
}
