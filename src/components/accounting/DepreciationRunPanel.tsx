"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { runDepreciation } from "@/server/actions/assets";
import { formatMoney } from "@/lib/money";
import { QbButton, QbField, QbInput, QbBanner } from "@/components/qb/Ui";

/**
 * The monthly depreciation run.
 *
 * Catches up rather than advancing one month: an asset entered three
 * months late is brought current in one run. Running the same month twice
 * charges nothing the second time — the database refuses a second posting
 * for an asset-month, so this is safe to click again if nobody is sure
 * whether it was done.
 */
export function DepreciationRunPanel({
  defaultThrough,
  dueCount,
  dueTotal,
}: {
  defaultThrough: string;
  dueCount: number;
  dueTotal: number;
}) {
  const router = useRouter();
  const [through, setThrough] = React.useState(defaultThrough);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await runDepreciation({ throughDate: through });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDone(
        "Posted " +
          res.data.entryNo +
          " for " +
          formatMoney(res.data.total) +
          " across " +
          res.data.assets +
          " asset(s)" +
          (res.data.months > 1 ? " and " + res.data.months + " month(s)" : "") +
          ".",
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {error ? (
        <QbBanner variant="err" title="Nothing posted">
          <span data-refusal="run">{error}</span>
        </QbBanner>
      ) : null}
      {done ? (
        <QbBanner variant="ok" title="Depreciation posted">
          <span data-run-posted="true">{done}</span>
        </QbBanner>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <QbField label="Depreciate through" labelWidth={160}>
          <QbInput
            id="dep-through"
            type="date"
            aria-label="Depreciate through"
            value={through}
            onChange={(e) => setThrough(e.target.value)}
            className="w-[160px]"
          />
        </QbField>
        <QbButton id="dep-run" variant="primary" disabled={busy} onClick={go}>
          {busy ? "Posting…" : "Run depreciation"}
        </QbButton>
        <span className="text-[11px] text-qb-inkMuted">
          {dueCount === 0 ? (
            "Every active asset is charged up to this month."
          ) : (
            <>
              <span data-figure="dueCount">{dueCount}</span> asset(s) owe{" "}
              <span data-figure="dueTotal">{formatMoney(dueTotal)}</span> to this
              date.
            </>
          )}
        </span>
      </div>

      <div className="text-[11px] text-qb-inkMuted max-w-[760px]">
        The charge is always dated the <strong>last day of the month</strong>
        chosen, because depreciation is a monthly figure and a mid-month date
        invites someone to run it twice in one month. One journal entry covers
        the whole run; the per-asset detail lives in the register, so forty
        assets do not produce an eighty-line entry nobody reads.
      </div>
    </div>
  );
}
