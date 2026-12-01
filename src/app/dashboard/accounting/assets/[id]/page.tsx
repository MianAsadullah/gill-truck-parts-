import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { num, formatMoney, formatAccounting } from "@/lib/money";
import { isoDay } from "@/lib/period";
import { scheduleFor, bookValue, depreciableBase, periodsElapsed } from "@/lib/depreciation";
import { QbWindow, QbBanner, QbButton, QbPill, QbFieldset } from "@/components/qb/Ui";
import { IconLedger } from "@/components/qb/icons";
import { DisposeAssetPanel } from "@/components/accounting/DisposeAssetPanel";

export const metadata = { title: "Fixed Asset" };

export default async function AssetDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.ACCOUNTING_VIEW_GL)) {
    return (
      <QbWindow icon={<IconLedger />} title="Fixed Asset">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot view the general ledger.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  const canPost = user.permissions.includes(PERM.ACCOUNTING_POST_JOURNAL);

  const { id } = await params;
  const asset = await prisma.fixedAsset.findUnique({
    where: { id },
    include: {
      assetAccount: { select: { number: true, name: true } },
      accumAccount: { select: { number: true, name: true } },
      expenseAccount: { select: { number: true, name: true } },
      createdBy: { select: { fullName: true } },
      postings: { orderBy: { periodKey: "asc" }, select: { periodKey: true, amount: true, entryDate: true } },
    },
  });
  if (!asset) notFound();

  const chequebooks = canPost
    ? await prisma.bankAccount.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, account: { select: { number: true, name: true } } },
      })
    : [];

  const spec = {
    cost: num(asset.cost),
    salvage: num(asset.salvageValue),
    lifeMonths: asset.lifeMonths,
    inServiceOn: asset.inServiceOn,
  };
  const accumulated = num(asset.accumulated);
  const schedule = scheduleFor(spec);
  const posted = new Map(asset.postings.map((p) => [p.periodKey, num(p.amount)]));
  const elapsed = periodsElapsed(spec, new Date());

  return (
    <QbWindow
      icon={<IconLedger />}
      title={"Asset " + asset.assetNo}
      subtitle={"— " + asset.description}
      toolbar={
        <Link href="/dashboard/accounting/assets">
          <QbButton variant="onTitle" size="sm">
            Register
          </QbButton>
        </Link>
      }
    >
      <div className="p-3 space-y-3">
        {asset.status === "DISPOSED" ? (
          <QbBanner variant="warn" title="Disposed of">
            Left the books on {isoDay(asset.disposedOn!)} for{" "}
            {formatMoney(num(asset.disposalProceeds ?? 0))}. Its cost and
            accumulated depreciation came off together; the difference against
            the proceeds was taken to gain or loss.
          </QbBanner>
        ) : null}

        <QbFieldset legend="The asset">
          <div className="p-2 space-y-1 text-[12px]">
            {[
              ["State", <QbPill key="s" status={asset.status} />],
              ["Cost", formatMoney(spec.cost)],
              ["Salvage value", formatMoney(spec.salvage)],
              ["Depreciable base", formatMoney(depreciableBase(spec))],
              ["Useful life", asset.lifeMonths + " months"],
              ["Placed in service", isoDay(asset.inServiceOn)],
              ["Accumulated to date", formatMoney(accumulated)],
              ["Book value", formatAccounting(bookValue(spec, accumulated))],
              ["Cost sits in", asset.assetAccount.number + " " + asset.assetAccount.name],
              ["Accumulated in", asset.accumAccount.number + " " + asset.accumAccount.name],
              ["Expensed to", asset.expenseAccount.number + " " + asset.expenseAccount.name],
              ["Entered by", asset.createdBy?.fullName ?? "—"],
            ].map(([label, value], i) => (
              <div className="flex gap-4" key={i}>
                <span className="w-[180px] text-qb-inkMuted">{label as string}</span>
                <span className="font-qbMono" data-field={label as string}>
                  {value as React.ReactNode}
                </span>
              </div>
            ))}
            {asset.notes ? (
              <div className="flex gap-4">
                <span className="w-[180px] text-qb-inkMuted">Notes</span>
                <span>{asset.notes}</span>
              </div>
            ) : null}
          </div>
        </QbFieldset>

        <QbFieldset legend={"Schedule — " + schedule.length + " months"}>
          <table className="qb-grid">
            <thead>
              <tr>
                <th className="w-[70px] text-right">Period</th>
                <th className="w-[100px]">Month</th>
                <th className="w-[120px] text-right">Charge</th>
                <th className="w-[130px] text-right">Accumulated</th>
                <th className="w-[130px] text-right">Book value</th>
                <th>Posted</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((p) => {
                const actual = posted.get(p.periodKey);
                const isFinal = p.period === schedule.length;
                return (
                  <tr key={p.period} data-period={p.periodKey}>
                    <td className="qb-grid-num text-qb-inkMuted">{p.period}</td>
                    <td className="font-qbMono">{p.periodKey}</td>
                    <td className="qb-grid-num">
                      {formatMoney(p.amount)}
                      {isFinal &&
                      schedule.length > 1 &&
                      Math.round(p.amount * 100) !==
                        Math.round(schedule[0].amount * 100) ? (
                        <span className="text-qb-inkMuted text-[11px]"> true-up</span>
                      ) : null}
                    </td>
                    <td className="qb-grid-num">{formatMoney(p.accumulated)}</td>
                    <td className="qb-grid-num">{formatAccounting(p.bookValue)}</td>
                    <td className="text-[11px]">
                      {actual !== undefined ? (
                        <span className="text-qb-blue" data-posted={p.periodKey}>
                          posted {formatMoney(actual)}
                        </span>
                      ) : p.period <= elapsed ? (
                        <span className="text-qb-red">due</span>
                      ) : (
                        <span className="text-qb-inkDisabled">future</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="px-2 py-2 text-[11px] text-qb-inkMuted border-t border-qb-line">
            The final month carries the <strong>true-up</strong>. Monthly
            depreciation almost never divides into whole cents, so repeating one
            figure to the end would depreciate the asset by more than it ever
            cost — leaving a credit balance on an asset account while the trial
            balance went on balancing. The schedule is built in integer cents
            and the last month takes the remainder.
          </div>
        </QbFieldset>

        {canPost && asset.status !== "DISPOSED" ? (
          <QbFieldset legend="Disposal">
            <div className="p-2">
              <DisposeAssetPanel
                assetId={asset.id}
                assetNo={asset.assetNo}
                cost={spec.cost}
                accumulated={accumulated}
                today={isoDay(new Date())}
                chequebooks={chequebooks.map((b) => ({
                  id: b.id,
                  name: b.name,
                  glLabel: b.account.number + " " + b.account.name,
                }))}
              />
            </div>
          </QbFieldset>
        ) : null}
      </div>
    </QbWindow>
  );
}
