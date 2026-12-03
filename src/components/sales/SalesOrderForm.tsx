"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createSalesOrder, updateSalesOrder } from "@/server/actions/sales-orders";
import { QbButton, QbField, QbInput, QbBanner, QbFieldset } from "@/components/qb/Ui";

interface CustomerHit {
  id: string;
  customerNo: string;
  companyName: string;
}
interface Line {
  sku: string;
  quantity: string;
  rate: string;
}

const blank = (): Line => ({ sku: "", quantity: "1", rate: "" });

/**
 * New quote / sales order. Deliberately plain: SKU, quantity, and a price
 * that may be left blank to take the customer's usual price. The server
 * resolves the part, the price and the price floor; nothing typed here is
 * trusted for money.
 */
export interface SalesOrderInitial {
  id: string;
  orderNo: string;
  isQuote: boolean;
  customer: CustomerHit;
  expiresOn: string;
  poNumber: string;
  memo: string;
  lines: Line[];
}

export function SalesOrderForm({ initial }: { initial?: SalesOrderInitial }) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<CustomerHit[]>([]);
  const [customer, setCustomer] = React.useState<CustomerHit | null>(initial?.customer ?? null);
  const [lines, setLines] = React.useState<Line[]>(initial?.lines ?? [blank(), blank(), blank()]);
  const [expiresOn, setExpiresOn] = React.useState(initial?.expiresOn ?? "");
  const [poNumber, setPoNumber] = React.useState(initial?.poNumber ?? "");
  const [memo, setMemo] = React.useState(initial?.memo ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (customer || query.trim().length < 2) { setHits([]); return; }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/customers/search?q=" + encodeURIComponent(query.trim()), { signal: ctrl.signal });
        if (!res.ok) return;
        const body = (await res.json()) as { customers: CustomerHit[] };
        setHits(body.customers.slice(0, 8));
      } catch { /* aborted or offline: leave the list as it was */ }
    }, 200);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [query, customer]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  async function save(confirm: boolean) {
    if (!customer) { setError("Select a customer."); return; }
    setBusy(true); setError(null); setFieldErrors({});
    // Blank rows are dropped here, so keep each row's on-screen index to put
    // a server error back on the right row.
    const kept = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.sku.trim() !== "");
    const payloadLines = kept.map(({ l }) => ({
      sku: l.sku, quantity: Number(l.quantity), rate: l.rate.trim() === "" ? null : Number(l.rate),
    }));
    const res = initial
      ? await updateSalesOrder(initial.id, { expiresOn: expiresOn || null, poNumber, memo, lines: payloadLines })
      : await createSalesOrder({
          customerId: customer.id,
          confirm,
          expiresOn: confirm ? null : expiresOn || null,
          poNumber, memo,
          lines: payloadLines,
        });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      const mapped: Record<string, string> = {};
      for (const [path, msg] of Object.entries(res.fieldErrors ?? {})) {
        const m = /^lines\.(\d+)\.(\w+)$/.exec(path);
        if (m && kept[Number(m[1])]) mapped["lines." + kept[Number(m[1])].i + "." + m[2]] = msg;
      }
      setFieldErrors(mapped);
      return;
    }
    router.push("/dashboard/sales-orders/" + res.data.id);
  }

  return (
    <div className="p-3 space-y-3 max-w-[860px]">
      <QbFieldset legend="Customer">
        {customer ? (
          <div className="flex items-center gap-2 text-qb">
            <span className="font-bold">{customer.companyName}</span>
            <span className="font-qbMono text-qb-inkMuted">{customer.customerNo}</span>
            {initial ? null : <QbButton size="sm" onClick={() => { setCustomer(null); setQuery(""); }}>Change</QbButton>}
          </div>
        ) : (
          <>
            <QbInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type a company name, account number or plate" />
            {hits.length > 0 ? (
              <ul className="bg-white border border-qb-border mt-1">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="w-full text-left px-2 py-1 text-qb hover:bg-qb-chromeDark" onClick={() => setCustomer(h)}>
                      {h.companyName} <span className="font-qbMono text-qb-inkMuted">{h.customerNo}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </QbFieldset>

      <QbFieldset legend="Lines">
        <table className="qb-table w-full">
          <thead>
            <tr>
              <th className="text-left">SKU or barcode</th>
              <th className="text-right w-[90px]">Qty</th>
              <th className="text-right w-[120px]">Price (blank = usual)</th>
              <th className="w-[30px]" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const err = fieldErrors["lines." + i + ".sku"] ?? fieldErrors["lines." + i + ".quantity"] ?? fieldErrors["lines." + i + ".rate"];
              return (
                <React.Fragment key={i}>
                  <tr>
                    <td><QbInput value={l.sku} invalid={!!fieldErrors["lines." + i + ".sku"]} onChange={(e) => setLine(i, { sku: e.target.value })} /></td>
                    <td><QbInput numeric value={l.quantity} invalid={!!fieldErrors["lines." + i + ".quantity"]} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                    <td><QbInput numeric value={l.rate} invalid={!!fieldErrors["lines." + i + ".rate"]} onChange={(e) => setLine(i, { rate: e.target.value })} /></td>
                    <td>
                      <button type="button" aria-label="Remove line" className="qb-btn qb-btn-sm" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls))}>×</button>
                    </td>
                  </tr>
                  {err ? <tr><td colSpan={4} className="text-qb-xs text-qb-red">{err}</td></tr> : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        <div className="pt-2"><QbButton size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>Add line</QbButton></div>
      </QbFieldset>

      <QbFieldset legend="Details">
        <QbField label="Customer PO" htmlFor="so-po"><QbInput id="so-po" value={poNumber} onChange={(e) => setPoNumber(e.target.value)} /></QbField>
        <QbField label="Quote valid until" htmlFor="so-exp" hint="Quotes only."><QbInput id="so-exp" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></QbField>
        <QbField label="Memo" htmlFor="so-memo"><QbInput id="so-memo" value={memo} onChange={(e) => setMemo(e.target.value)} /></QbField>
      </QbFieldset>

      {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}

      <div className="flex justify-end gap-2">
        {initial ? (
          <QbButton variant="primary" disabled={busy} onClick={() => save(!initial.isQuote)}>
            {busy ? "Saving…" : "Save changes to " + initial.orderNo}
          </QbButton>
        ) : (
          <>
            <QbButton disabled={busy} onClick={() => save(false)}>Save as quote</QbButton>
            <QbButton variant="primary" disabled={busy} onClick={() => save(true)}>
              {busy ? "Saving…" : "Save as order (reserves stock)"}
            </QbButton>
          </>
        )}
      </div>
    </div>
  );
}
