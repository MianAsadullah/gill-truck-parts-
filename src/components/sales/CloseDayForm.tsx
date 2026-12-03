"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { closeDay } from "@/server/actions/cash-close";
import { formatMoney } from "@/lib/money";
import {
  DENOMINATIONS,
  cashVariance,
  countedFromDenominations,
  expectedCash,
} from "@/lib/cash-close";
import { QbButton, QbField, QbInput, QbBanner, QbFieldset } from "@/components/qb/Ui";

interface TenderRow {
  method: string;
  count: number;
  total: number;
}

const METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  CHECK: "Cheque",
  CREDIT_CARD: "Credit / debit card",
  ACH: "Bank transfer (ACH)",
  STORE_CREDIT: "Store credit",
  OTHER: "Other",
};

/**
 * The count sheet. Receipts per tender arrive from the server; the person at
 * the drawer supplies the float, any cash paid out, and the count. The
 * expected figure and the variance update as they type, using the same
 * functions the server applies on submit, so what they see is what is saved.
 */
export function CloseDayForm({
  date,
  tenders,
  closed,
}: {
  date: string;
  tenders: TenderRow[];
  closed: { counted: number; expected: number; variance: number; by: string } | null;
}) {
  const router = useRouter();
  const [openingFloat, setOpeningFloat] = React.useState("0");
  const [paidOut, setPaidOut] = React.useState("0");
  const [byDenom, setByDenom] = React.useState(true);
  const [counts, setCounts] = React.useState<Record<string, string>>({});
  const [typed, setTyped] = React.useState("0");
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const cashReceived = tenders.find((t) => t.method === "CASH")?.total ?? 0;

  const denomNumbers = React.useMemo(() => {
    const out: Record<string, number> = {};
    for (const [face, v] of Object.entries(counts)) {
      const n = Math.trunc(Number(v));
      if (Number.isFinite(n) && n > 0) out[face] = n;
    }
    return out;
  }, [counts]);

  let counted = 0;
  try {
    counted = byDenom ? countedFromDenominations(denomNumbers) : Number(typed) || 0;
  } catch {
    counted = 0;
  }
  const expected = expectedCash({
    openingFloat: Number(openingFloat) || 0,
    cashReceived,
    paidOut: Number(paidOut) || 0,
  });
  const variance = cashVariance(expected, counted);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await closeDay({
      date,
      openingFloat: Number(openingFloat) || 0,
      paidOut: Number(paidOut) || 0,
      counted,
      denominations: byDenom ? denomNumbers : null,
      notes,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="p-3 space-y-3 max-w-[820px]">
      <QbFieldset legend={"Receipts recorded for " + date}>
        <table className="qb-table w-full">
          <thead>
            <tr>
              <th className="text-left">Tender</th>
              <th className="text-right">Payments</th>
              <th className="text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {tenders.map((t) => (
              <tr key={t.method}>
                <td>{METHOD_LABEL[t.method] ?? t.method}</td>
                <td className="text-right font-qbMono">{t.count}</td>
                <td className="text-right font-qbMono">{formatMoney(t.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-qb-xs text-qb-inkMuted pt-2">
          Card, transfer and cheque totals are for checking against the processor
          settlement and the deposit slip. Only cash is counted at the drawer.
        </p>
      </QbFieldset>

      {closed ? (
        <QbBanner
          variant={closed.variance === 0 ? "ok" : "warn"}
          title={"This day is closed by " + closed.by}
        >
          Expected {formatMoney(closed.expected)}, counted {formatMoney(closed.counted)}
          {closed.variance === 0
            ? " — balanced."
            : closed.variance < 0
              ? " — short by " + formatMoney(Math.abs(closed.variance)) + "."
              : " — over by " + formatMoney(closed.variance) + "."}
        </QbBanner>
      ) : (
        <>
          <QbFieldset legend="Drawer">
            <QbField label="Opening float" htmlFor="float">
              <QbInput id="float" numeric value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
            </QbField>
            <QbField label="Cash paid out" htmlFor="paidout" hint="Petty cash, cash refunds taken from the drawer.">
              <QbInput id="paidout" numeric value={paidOut} onChange={(e) => setPaidOut(e.target.value)} />
            </QbField>
            <QbField label="Count method">
              <label className="text-qb flex items-center gap-1">
                <input type="checkbox" checked={byDenom} onChange={(e) => setByDenom(e.target.checked)} />
                Count by denomination
              </label>
            </QbField>
            {byDenom ? (
              <div className="grid grid-cols-5 gap-2 pt-1">
                {DENOMINATIONS.map((d) => (
                  <label key={d} className="text-qb-xs flex flex-col gap-0.5">
                    {d >= 1 ? "$" + d : Math.round(d * 100) + "¢"}
                    <QbInput
                      numeric
                      value={counts[String(d)] ?? ""}
                      onChange={(e) => setCounts((c) => ({ ...c, [String(d)]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            ) : (
              <QbField label="Counted cash" htmlFor="counted">
                <QbInput id="counted" numeric value={typed} onChange={(e) => setTyped(e.target.value)} />
              </QbField>
            )}
          </QbFieldset>

          <QbFieldset legend="Result">
            <div className="grid grid-cols-3 gap-3 text-qb">
              <div>Expected<div className="font-qbMono text-[16px]">{formatMoney(expected)}</div></div>
              <div>Counted<div className="font-qbMono text-[16px]">{formatMoney(counted)}</div></div>
              <div>
                {variance.status === "BALANCED" ? "Balanced" : variance.status === "SHORT" ? "Short" : "Over"}
                <div className="font-qbMono text-[16px]">{formatMoney(Math.abs(variance.amount))}</div>
              </div>
            </div>
            <QbField label="Notes" className="pt-2">
              <QbInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Reason for any variance" />
            </QbField>
          </QbFieldset>

          {error ? <QbBanner variant="err" title="Not closed">{error}</QbBanner> : null}

          <div className="flex justify-end">
            <QbButton variant="primary" disabled={busy} onClick={submit}>
              {busy ? "Closing…" : "Close the day"}
            </QbButton>
          </div>
        </>
      )}
    </div>
  );
}
