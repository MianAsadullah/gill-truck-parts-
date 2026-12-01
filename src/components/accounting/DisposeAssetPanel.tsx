"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { disposeFixedAsset } from "@/server/actions/assets";
import { formatMoney, round2 } from "@/lib/money";
import { disposalOf } from "@/lib/depreciation";
import { QbButton, QbField, QbInput, QbBanner } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";

/**
 * Taking an asset off the books.
 *
 * The panel previews the gain or loss before anything is posted, because
 * that figure is the whole content of the entry and the one nobody expects:
 * selling a van for 3,000 can be a gain even though it cost 28,000, and
 * whoever is doing it should see that before they commit it.
 */
export function DisposeAssetPanel({
  assetId,
  assetNo,
  cost,
  accumulated,
  today,
  chequebooks,
}: {
  assetId: string;
  assetNo: string;
  cost: number;
  accumulated: number;
  today: string;
  chequebooks: { id: string; name: string; glLabel: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [when, setWhen] = React.useState(today);
  const [proceedsText, setProceeds] = React.useState("0");
  const [bank, setBank] = React.useState(chequebooks[0]?.id ?? "");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const proceeds = round2(Number(proceedsText) || 0);
  const preview = disposalOf({ cost }, accumulated, proceeds);
  const needsBank = Math.round(proceeds * 100) > 0;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await disposeFixedAsset({
        assetId,
        disposedOn: when,
        proceeds,
        bankAccountId: needsBank ? bank : null,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {error ? (
        <QbBanner variant="err" title="Not disposed">
          <span data-refusal="dispose">{error}</span>
        </QbBanner>
      ) : null}

      <QbButton id="dispose-open" onClick={() => setOpen(true)}>
        Dispose of this asset…
      </QbButton>

      <QbModal
        open={open}
        title={"Dispose of " + assetNo}
        onClose={() => setOpen(false)}
        footer={
          <>
            <QbButton onClick={() => setOpen(false)}>Cancel</QbButton>
            <QbButton
              id="dispose-confirm"
              variant="primary"
              disabled={busy || reason.trim().length < 4 || !when || (needsBank && !bank)}
              onClick={go}
            >
              {busy ? "Posting…" : "Post the disposal"}
            </QbButton>
          </>
        }
      >
        <div className="space-y-2">
          <QbBanner variant="warn" title="Two balances come off, not one">
            A disposal is not an entry about cash. The asset&apos;s cost and its
            accumulated depreciation have both been sitting on the books, and
            they both come off; whatever is left against the proceeds is the
            gain or loss. Writing it as &ldquo;credit the asset, debit the
            bank&rdquo; loses the accumulated depreciation and overstates the
            loss by everything already expensed.
          </QbBanner>

          <QbField label="Date it left" labelWidth={150}>
            <QbInput
              id="dispose-date"
              type="date"
              aria-label="Disposal date"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              className="w-[160px]"
            />
          </QbField>
          <QbField label="Proceeds" labelWidth={150}>
            <QbInput
              id="dispose-proceeds"
              type="number"
              step="0.01"
              aria-label="Proceeds"
              value={proceedsText}
              onChange={(e) => setProceeds(e.target.value)}
              className="w-[140px] qb-input-num"
            />
          </QbField>
          {needsBank ? (
            <QbField label="Banked into" labelWidth={150}>
              <select
                id="dispose-bank"
                aria-label="Chequebook"
                className="qb-select w-[300px]"
                value={bank}
                onChange={(e) => setBank(e.target.value)}
              >
                {chequebooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.glLabel})
                  </option>
                ))}
              </select>
            </QbField>
          ) : (
            <div className="text-[11px] text-qb-inkMuted">
              Zero proceeds — scrapped. No bank account needed.
            </div>
          )}
          <QbField label="What happened" labelWidth={150}>
            <QbInput
              id="dispose-reason"
              aria-label="Reason"
              placeholder="Sold to Fresno Equipment Resale"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-[340px]"
            />
          </QbField>

          <div className="border-t border-qb-line pt-2 text-[12px] space-y-1">
            <div className="flex gap-4">
              <span className="w-[180px]">Cost off the books</span>
              <span className="font-qbMono">{formatMoney(preview.cost)}</span>
            </div>
            <div className="flex gap-4">
              <span className="w-[180px]">Accumulated off</span>
              <span className="font-qbMono">{formatMoney(preview.accumulated)}</span>
            </div>
            <div className="flex gap-4">
              <span className="w-[180px]">Book value</span>
              <span className="font-qbMono" data-figure="disposeBook">
                {formatMoney(preview.bookValue)}
              </span>
            </div>
            <div className="flex gap-4 font-semibold">
              <span className="w-[180px]">
                {preview.gainOrLoss >= 0 ? "Gain" : "Loss"}
              </span>
              <span
                className={
                  "font-qbMono " + (preview.gainOrLoss < 0 ? "text-qb-red" : "")
                }
                data-figure="disposeGainLoss"
              >
                {formatMoney(Math.abs(preview.gainOrLoss))}
              </span>
            </div>
            <div className="text-[11px] text-qb-inkMuted">
              {preview.gainOrLoss >= 0
                ? "A gain goes to 4960 Gain on Asset Disposal."
                : "A loss goes to 6950 Loss on Asset Disposal."}{" "}
              Two accounts rather than one signed account, because a year with
              a large gain and a large loss is not the same story as a year
              with a small net one.
            </div>
          </div>
        </div>
      </QbModal>
    </>
  );
}
