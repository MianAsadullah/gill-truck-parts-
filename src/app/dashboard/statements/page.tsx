import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { formatMoney, formatAccounting, round2 } from "@/lib/money";
import { isoDay } from "@/lib/period";
import { loadStatements, arControlBalance } from "@/lib/statement-query";
import { QbWindow, QbBanner, QbButton, QbEmpty } from "@/components/qb/Ui";
import { IconPeople } from "@/components/qb/icons";

export const metadata = { title: "Customer Statements" };

/**
 * The statement run.
 *
 * The A/R aging report answers "who owes us". This answers the other half:
 * it produces the document the customer receives, which in a shop with
 * fleet accounts on terms is how the money actually arrives.
 *
 * The screen proves itself before it offers to print anything. Every
 * customer's closing balance is summed and compared against 1200 Accounts
 * Receivable, because a statement run that does not add up to the control
 * account is the one thing that must never go in an envelope — a customer
 * reading a figure the books do not hold is how a shop loses an argument.
 */
export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; all?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.SALES_VIEW)) {
    return (
      <QbWindow icon={<IconPeople />} title="Customer Statements">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view customer accounts.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }

  const params = await searchParams;
  const showAll = params.all === "1";

  /*
   * A statement period runs to the end of the month just gone by default,
   * which is when shops actually send them. Running one to "today" produces
   * a document that is out of date the moment anything else is invoiced.
   */
  /*
   * To TODAY, from the first of the current month.
   *
   * The conventional default is the month just gone, because that is when
   * a shop posts statements. It is also the one default that can render a
   * completely blank screen on a system whose activity is all in the
   * current month — which reads as broken rather than as empty. Month end
   * is two keystrokes away in the date fields, and the screen says so.
   */
  const defaultTo = new Date();
  const to = params.to ? new Date(params.to + "T23:59:59") : defaultTo;
  const from = params.from
    ? new Date(params.from + "T00:00:00")
    : new Date(to.getFullYear(), to.getMonth(), 1);

  const [rows, arBalance] = await Promise.all([
    loadStatements({ from, to, onlyWithActivityOrBalance: !showAll }),
    arControlBalance(),
  ]);

  const totalClosing = round2(rows.reduce((s, r) => s + r.statement.closing, 0));
  const totalLedger = round2(rows.reduce((s, r) => s + r.ledgerBalance, 0));
  const withBalance = rows.filter((r) => Math.round(r.statement.closing * 100) !== 0);
  const overdueTotal = round2(rows.reduce((s, r) => s + r.overdue, 0));

  /*
   * Compared against the ALL-TIME customer total, not the window's closing
   * balances: a statement period ending last month legitimately excludes
   * this month's invoices, so its closing balances are not expected to
   * equal 1200 today. The ledger column is.
   */
  const tiesToControl = Math.round((totalLedger - arBalance) * 100) === 0;

  const q = "?from=" + isoDay(from) + "&to=" + isoDay(to);

  return (
    <QbWindow
      icon={<IconPeople />}
      title="Customer Statements"
      subtitle={"— " + isoDay(from) + " to " + isoDay(to)}
      toolbar={
        <Link href={"/dashboard/statements/print" + q}>
          <QbButton id="print-run" variant="onTitle" size="sm">
            Print the run
          </QbButton>
        </Link>
      }
    >
      <form
        method="get"
        className="bg-qb-chrome border-b border-qb-line px-2 py-1 flex items-end gap-2"
      >
        <div>
          <label htmlFor="from" className="qb-label block">From</label>
          <input id="from" name="from" type="date" className="qb-input w-[150px]" defaultValue={isoDay(from)} />
        </div>
        <div>
          <label htmlFor="to" className="qb-label block">To</label>
          <input id="to" name="to" type="date" className="qb-input w-[150px]" defaultValue={isoDay(to)} />
        </div>
        <label className="flex items-center gap-1 text-[11px] pb-1">
          <input type="checkbox" name="all" value="1" defaultChecked={showAll} className="qb-checkbox" />
          Include accounts with no activity and no balance
        </label>
        <QbButton type="submit" variant="primary">Run</QbButton>
        <span className="text-[11px] text-qb-inkMuted pb-1">
          Defaults to this month so far. Shops usually send statements for the
          month just gone — set the dates for that.
        </span>
      </form>

      <div className="p-3 space-y-3">
        {tiesToControl ? (
          <QbBanner variant="ok" title="The run agrees with the general ledger">
            <span data-state="ties">
              The customer balances below sum to {formatMoney(totalLedger)}, which
              is exactly 1200 Accounts Receivable. Statements are built by
              replaying the A/R control account per customer, so this holds by
              construction — and is checked rather than assumed, because a
              statement that disagrees with the books is the one that must not be
              posted.
            </span>
          </QbBanner>
        ) : (
          <QbBanner variant="err" title="This run does NOT agree with the general ledger">
            <span data-state="drift">
              Customer balances sum to {formatMoney(totalLedger)} against 1200
              Accounts Receivable of {formatMoney(arBalance)} — out by{" "}
              {formatMoney(round2(totalLedger - arBalance))}. Do not send these
              out. The usual cause is a posting to 1200 with no customer against
              it; <code>npm run verify</code> names it.
            </span>
          </QbBanner>
        )}

        <table className="qb-grid">
          <thead>
            <tr>
              <th className="w-[90px]">Account</th>
              <th>Customer</th>
              <th className="w-[110px] text-right">Opening</th>
              <th className="w-[100px] text-right">Charges</th>
              <th className="w-[100px] text-right">Credits</th>
              <th className="w-[110px] text-right">Closing</th>
              <th className="w-[110px] text-right">Overdue</th>
              <th className="w-[80px]" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.customerId} data-customer={r.accountNo ?? r.customerId}>
                <td className="font-qbMono">{r.accountNo ?? "—"}</td>
                <td>{r.customerName}</td>
                <td className="qb-grid-num">{formatAccounting(r.statement.opening)}</td>
                <td className="qb-grid-num">{formatMoney(r.statement.totalCharges)}</td>
                <td className="qb-grid-num">{formatMoney(r.statement.totalCredits)}</td>
                <td className="qb-grid-num font-semibold">
                  {formatAccounting(r.statement.closing)}
                </td>
                <td className={"qb-grid-num " + (r.overdue > 0 ? "text-qb-red" : "")}>
                  {r.overdue > 0 ? formatMoney(r.overdue) : ""}
                </td>
                <td className="text-[11px] text-right">
                  <Link
                    href={"/dashboard/customers/" + r.customerId + "/statement" + q}
                    className="text-qb-blue hover:underline"
                    aria-label={"Statement for " + r.customerName}
                  >
                    Statement
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8}>
                  <QbEmpty>
                    No account had activity or a balance in this period.
                  </QbEmpty>
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr className="qb-total-row">
              <td colSpan={5} className="text-right font-semibold">
                {rows.length} account(s), {withBalance.length} with a balance
              </td>
              <td className="qb-grid-num font-semibold">
                <span data-figure="totalClosing">{formatAccounting(totalClosing)}</span>
              </td>
              <td className="qb-grid-num font-semibold">
                <span data-figure="totalOverdue">{formatMoney(overdueTotal)}</span>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>

        <div className="text-[11px] text-qb-inkMuted max-w-[760px]">
          Figures come from the A/R control account&apos;s own journal lines,
          filtered by the customer each was posted for — not from{" "}
          <code>Invoice.balanceDue</code>, which holds what is unpaid{" "}
          <em>now</em> and no history at all, so it cannot say what was owed on
          a date while looking perfectly willing to try. The opening balance on
          each statement is therefore what the ledger actually said that
          morning.
        </div>
      </div>
    </QbWindow>
  );
}
