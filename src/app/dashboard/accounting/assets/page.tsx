import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, round2, formatMoney, formatAccounting } from "@/lib/money";
import { isoDay } from "@/lib/period";
import {
  depreciableBase,
  depreciationDue,
  bookValue,
  monthlyAmount,
} from "@/lib/depreciation";
import { QbWindow, QbBanner, QbButton, QbPill, QbEmpty, QbFieldset } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { DepreciationRunPanel } from "@/components/accounting/DepreciationRunPanel";

export const metadata = { title: "Fixed Asset Register" };

/**
 * The fixed asset register.
 *
 * It exists so the monthly depreciation entry is computed from something
 * rather than remembered by someone — before it, the General Journal could
 * post the entry and nothing could say what the entry should be.
 *
 * The register is a SUBLEDGER of the asset accounts, in the same
 * relationship invoices have to A/R, so the screen reconciles itself
 * against the general ledger before anyone trusts it. Unlike A/R, though,
 * the asset accounts are deliberately NOT closed to the General Journal:
 * a shop legitimately buys equipment with a cheque coded straight to 1500,
 * and an asset bought but never entered here is an omission to surface,
 * not a posting to forbid. So a difference is reported, not refused.
 */
export default async function AssetRegisterPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Fixed Asset Register">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  const canPost = user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL);

  const assets = await prisma.fixedAsset.findMany({
    orderBy: [{ status: "asc" }, { assetNo: "asc" }],
    include: {
      assetAccount: { select: { id: true, number: true, name: true } },
      accumAccount: { select: { id: true, number: true } },
      _count: { select: { postings: true } },
    },
  });

  const today = new Date();
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);

  const rows = assets.map((a) => {
    const spec = {
      cost: num(a.cost),
      salvage: num(a.salvageValue),
      lifeMonths: a.lifeMonths,
      inServiceOn: a.inServiceOn,
    };
    const accumulated = num(a.accumulated);
    return {
      ...a,
      spec,
      accumulated,
      book: bookValue(spec, accumulated),
      monthly: monthlyAmount(spec),
      due: a.status === "ACTIVE" ? depreciationDue(spec, accumulated, monthEnd) : 0,
      base: depreciableBase(spec),
    };
  });

  const live = rows.filter((r) => r.status !== "DISPOSED");
  const totalCost = round2(live.reduce((s, r) => s + r.spec.cost, 0));
  const totalAccum = round2(live.reduce((s, r) => s + r.accumulated, 0));
  const totalBook = round2(totalCost - totalAccum);
  const dueRows = rows.filter((r) => r.due > 0);
  const dueTotal = round2(dueRows.reduce((s, r) => s + r.due, 0));

  /*
   * Reconcile the register against the ledger.
   *
   * Cost against the asset accounts named by the register's own rows, and
   * accumulated depreciation against 1520. A difference means either an
   * asset was bought and never entered, or something was posted to these
   * accounts by hand.
   */
  /*
   * Both sides are reconciled against the accounts the REGISTER'S OWN ROWS
   * name, not against a hardcoded 1520. There is deliberately no
   * SYSTEM_ACCOUNTS entry for accumulated depreciation: the seeded chart
   * does not ship one, and different classes of asset can legitimately
   * accumulate into different accounts.
   */
  const costAccountIds = Array.from(new Set(live.map((r) => r.assetAccount.id)));
  const accumAccountIds = Array.from(new Set(live.map((r) => r.accumAccount.id)));
  const [costAccounts, accumAccounts] = await Promise.all([
    costAccountIds.length > 0
      ? prisma.account.findMany({
          where: { id: { in: costAccountIds } },
          select: { number: true, name: true, balance: true },
        })
      : Promise.resolve([]),
    accumAccountIds.length > 0
      ? prisma.account.findMany({
          where: { id: { in: accumAccountIds } },
          select: { number: true, name: true, balance: true },
        })
      : Promise.resolve([]),
  ]);
  const glCost = round2(costAccounts.reduce((s, a) => s + num(a.balance), 0));
  /*
   * Accumulated depreciation is a CONTRA-asset: it lives in an asset
   * account carrying a credit balance, which the ledger stores as a
   * negative on the account's own normal side. Negating it here is what
   * makes it comparable with the register's positive figure — and
   * forgetting to is how a reconciliation reports double the real
   * difference and sends someone hunting.
   */
  const glAccum = round2(-accumAccounts.reduce((s, a) => s + num(a.balance), 0));
  const costDiff = round2(totalCost - glCost);
  const accumDiff = round2(totalAccum - glAccum);
  const ties =
    Math.round(costDiff * 100) === 0 && Math.round(accumDiff * 100) === 0;

  return (
    <QbWindow
      icon={<IconLedger />}
      title="Fixed Asset Register"
      subtitle={"— " + live.length + " on the books"}
      toolbar={
        canPost ? (
          <Link href="/dashboard/accounting/assets/new">
            <QbButton id="asset-new" variant="onTitle" size="sm">
              Enter an asset
            </QbButton>
          </Link>
        ) : null
      }
    >
      <div className="p-3 space-y-3">
        {ties ? (
          <QbBanner variant="ok" title="The register agrees with the general ledger">
            <span data-state="ties">
              Cost of {formatMoney(totalCost)} matches the asset accounts, and
              accumulated depreciation of {formatMoney(totalAccum)} matches{" "}
              {accumAccounts.map((a) => a.number).join(", ") ||
                "the accumulated depreciation account"}
              .
            </span>
          </QbBanner>
        ) : (
          <QbBanner variant="warn" title="The register and the ledger disagree">
            <span data-state="drift">
              {Math.round(costDiff * 100) !== 0 ? (
                <>
                  Cost: the register holds {formatMoney(totalCost)} against{" "}
                  {formatMoney(glCost)} in the asset accounts — out by{" "}
                  {formatMoney(costDiff)}.{" "}
                </>
              ) : null}
              {Math.round(accumDiff * 100) !== 0 ? (
                <>
                  Accumulated: {formatMoney(totalAccum)} against{" "}
                  {formatMoney(glAccum)} — out by {formatMoney(accumDiff)}.{" "}
                </>
              ) : null}
              This is a warning, not a refusal: equipment bought with a cheque
              coded straight to an asset account is a real posting, so the
              usual cause is an asset that was bought and never entered here.
            </span>
          </QbBanner>
        )}

        {canPost ? (
          <QbFieldset legend="Monthly depreciation">
            <div className="p-2">
              <DepreciationRunPanel
                defaultThrough={isoDay(monthEnd)}
                dueCount={dueRows.length}
                dueTotal={dueTotal}
              />
            </div>
          </QbFieldset>
        ) : null}

        <table className="qb-grid">
          <thead>
            <tr>
              <th className="w-[80px]">Asset</th>
              <th>Description</th>
              <th className="w-[120px]">Cost account</th>
              <th className="w-[100px]">In service</th>
              <th className="w-[60px] text-right">Life</th>
              <th className="w-[110px] text-right">Cost</th>
              <th className="w-[110px] text-right">Accumulated</th>
              <th className="w-[110px] text-right">Book value</th>
              <th className="w-[100px] text-right">Per month</th>
              <th className="w-[110px]">State</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-asset={r.assetNo}>
                <td className="font-qbMono">
                  <Link
                    href={"/dashboard/accounting/assets/" + r.id}
                    className="text-qb-blue hover:underline"
                  >
                    {r.assetNo}
                  </Link>
                </td>
                <td className={r.status === "DISPOSED" ? "text-qb-inkDisabled" : ""}>
                  {r.description}
                </td>
                <td className="font-qbMono text-qb-xs">{r.assetAccount.number}</td>
                <td className="font-qbMono">{isoDay(r.inServiceOn)}</td>
                <td className="qb-grid-num">{r.lifeMonths}m</td>
                <td className="qb-grid-num">{formatMoney(r.spec.cost)}</td>
                <td className="qb-grid-num">{formatMoney(r.accumulated)}</td>
                <td className="qb-grid-num font-semibold">
                  <span data-book={r.assetNo}>{formatAccounting(r.book)}</span>
                </td>
                <td className="qb-grid-num text-qb-inkMuted">
                  {r.status === "ACTIVE" ? formatMoney(r.monthly) : ""}
                </td>
                <td>
                  <QbPill status={r.status} />
                  {r.due > 0 ? (
                    <span className="text-[11px] text-qb-red" data-due={r.assetNo}>
                      {" "}
                      {formatMoney(r.due)} due
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={10}>
                  <QbEmpty>
                    Nothing in the register. An asset entered here is one the
                    shop already owns and has already paid for — entering it
                    posts nothing, it just makes the monthly depreciation
                    computable.
                  </QbEmpty>
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr className="qb-total-row">
              <td colSpan={5} className="text-right font-semibold">
                On the books
              </td>
              <td className="qb-grid-num font-semibold">
                <span data-figure="totalCost">{formatMoney(totalCost)}</span>
              </td>
              <td className="qb-grid-num font-semibold">
                <span data-figure="totalAccum">{formatMoney(totalAccum)}</span>
              </td>
              <td className="qb-grid-num font-semibold">
                <span data-figure="totalBook">{formatAccounting(totalBook)}</span>
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>

        <div className="text-[11px] text-qb-inkMuted max-w-[800px]">
          Entering an asset <strong>posts nothing</strong>. Equipment is bought
          with a cheque coded to an asset account, which is already a posting;
          recording it here is what makes the monthly charge computable. That is
          why the register has to be reconciled against the ledger rather than
          being the ledger.
        </div>
      </div>
    </QbWindow>
  );
}
