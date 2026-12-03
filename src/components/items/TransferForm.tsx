"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { transferStock, createLocation, updateLocation } from "@/server/actions/stock-transfers";
import { QbButton, QbField, QbInput, QbSelect, QbBanner, QbFieldset } from "@/components/qb/Ui";

interface Loc {
  id: string;
  name: string;
  isDefault: boolean;
}

export function TransferForm({
  locations,
  canTransfer,
  canAddLocation,
  initialSku,
  allLocations,
}: {
  /** Every location including inactive ones; only sent to administrators. */
  allLocations?: { id: string; code: string; name: string; isDefault: boolean; isActive: boolean }[];
  locations: Loc[];
  canTransfer: boolean;
  canAddLocation: boolean;
  initialSku: string;
}) {
  const router = useRouter();
  const def = locations.find((l) => l.isDefault) ?? locations[0];
  const other = locations.find((l) => l.id !== def?.id);

  const [sku, setSku] = React.useState(initialSku);
  const [fromId, setFromId] = React.useState(def?.id ?? "");
  const [toId, setToId] = React.useState(other?.id ?? "");
  const [quantity, setQuantity] = React.useState("1");
  const [toBin, setToBin] = React.useState("");
  const [memo, setMemo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [locError, setLocError] = React.useState<string | null>(null);

  async function submit() {
    setBusy(true); setError(null); setDone(null);
    const res = await transferStock({
      sku, fromLocationId: fromId, toLocationId: toId, quantity: Number(quantity), toBin, memo,
    });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setDone(res.data.transferNo + ": moved " + quantity + " x " + res.data.sku + ".");
    router.refresh();
  }

  const [names, setNames] = React.useState<Record<string, string>>({});
  const [manageError, setManageError] = React.useState<string | null>(null);

  async function saveLocation(id: string, name: string, isActive: boolean) {
    setBusy(true); setManageError(null);
    const res = await updateLocation(id, { name, isActive });
    setBusy(false);
    if (!res.ok) { setManageError(res.error); return; }
    setNames((n) => { const c = { ...n }; delete c[id]; return c; });
    router.refresh();
  }

  async function addLocation() {
    setBusy(true); setLocError(null);
    const res = await createLocation({ code, name });
    setBusy(false);
    if (!res.ok) { setLocError(res.error); return; }
    setCode(""); setName("");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {canTransfer ? (
        <QbFieldset legend="Transfer stock">
          {locations.length < 2 ? (
            <QbBanner variant="warn">Add a second location before transferring stock.</QbBanner>
          ) : (
            <>
              <QbField label="SKU or barcode" htmlFor="t-sku" required>
                <QbInput id="t-sku" value={sku} onChange={(e) => setSku(e.target.value)} />
              </QbField>
              <QbField label="From" htmlFor="t-from">
                <QbSelect id="t-from" value={fromId} onChange={(e) => setFromId(e.target.value)}>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </QbSelect>
              </QbField>
              <QbField label="To" htmlFor="t-to">
                <QbSelect id="t-to" value={toId} onChange={(e) => setToId(e.target.value)}>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </QbSelect>
              </QbField>
              <QbField label="Quantity" htmlFor="t-qty" required>
                <QbInput id="t-qty" numeric value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </QbField>
              <QbField label="Bin at destination" htmlFor="t-bin" hint="Optional. Not used when moving to the default location.">
                <QbInput id="t-bin" value={toBin} onChange={(e) => setToBin(e.target.value)} />
              </QbField>
              <QbField label="Memo" htmlFor="t-memo">
                <QbInput id="t-memo" value={memo} onChange={(e) => setMemo(e.target.value)} />
              </QbField>
              {error ? <QbBanner variant="err" title="Not moved">{error}</QbBanner> : null}
              {done ? <QbBanner variant="ok">{done}</QbBanner> : null}
              <div className="flex justify-end pt-1">
                <QbButton variant="primary" disabled={busy} onClick={submit}>
                  {busy ? "Moving…" : "Transfer"}
                </QbButton>
              </div>
            </>
          )}
        </QbFieldset>
      ) : null}

      {canAddLocation && allLocations ? (
        <QbFieldset legend="Locations">
          <ul className="space-y-1">
            {allLocations.map((l) => {
              const name = names[l.id] ?? l.name;
              return (
                <li key={l.id} className="flex items-center gap-1">
                  <span className="font-qbMono text-qb-xs w-[52px] shrink-0">{l.code}</span>
                  <QbInput value={name} aria-label={"Name of " + l.code} onChange={(e) => setNames((n) => ({ ...n, [l.id]: e.target.value }))} />
                  {name.trim() !== l.name ? (
                    <QbButton size="sm" disabled={busy} onClick={() => saveLocation(l.id, name, l.isActive)}>Save</QbButton>
                  ) : l.isDefault ? (
                    <span className="text-qb-xs text-qb-inkMuted shrink-0">default</span>
                  ) : (
                    <QbButton size="sm" disabled={busy} onClick={() => saveLocation(l.id, l.name, !l.isActive)}>
                      {l.isActive ? "Deactivate" : "Reactivate"}
                    </QbButton>
                  )}
                </li>
              );
            })}
          </ul>
          {manageError ? <QbBanner variant="err">{manageError}</QbBanner> : null}
        </QbFieldset>
      ) : null}

      {canAddLocation ? (
        <QbFieldset legend="Add a location">
          <QbField label="Code" htmlFor="l-code" hint="Short, e.g. YARD or WH2">
            <QbInput id="l-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </QbField>
          <QbField label="Name" htmlFor="l-name">
            <QbInput id="l-name" value={name} onChange={(e) => setName(e.target.value)} />
          </QbField>
          {locError ? <QbBanner variant="err">{locError}</QbBanner> : null}
          <div className="flex justify-end pt-1">
            <QbButton disabled={busy} onClick={addLocation}>Add location</QbButton>
          </div>
        </QbFieldset>
      ) : null}
    </div>
  );
}
