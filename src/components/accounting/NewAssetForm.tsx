"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createFixedAsset } from "@/server/actions/assets";
import { formatMoney, round2 } from "@/lib/money";
import { scheduleFor, depreciableBase } from "@/lib/depreciation";
import { QbButton, QbField, QbInput, QbBanner, QbFieldset } from "@/components/qb/Ui";

export interface AssetAccountOption {
  id: string;
  number: string;
  name: string;
  type: string;
}

/**
 * Entering an asset.
 *
 * The form previews the schedule as it is typed, because the figure that
 * matters — what this will charge every month for the next several years —
 * is the one nobody checks until it has been wrong for a year.
 */
export function NewAssetForm({
  assetAccounts,
  accumAccounts,
  expenseAccounts,
  today,
}: {
  assetAccounts: AssetAccountOption[];
  accumAccounts: AssetAccountOption[];
  expenseAccounts: AssetAccountOption[];
  today: string;
}) {
  const router = useRouter();
  const [description, setDescription] = React.useState("");
  const [assetAccountId, setAssetAccountId] = React.useState(assetAccounts[0]?.id ?? "");
  const [accumAccountId, setAccumAccountId] = React.useState(accumAccounts[0]?.id ?? "");
  const [expenseAccountId, setExpenseAccountId] = React.useState(expenseAccounts[0]?.id ?? "");
  const [cost, setCost] = React.useState("");
  const [salvage, setSalvage] = React.useState("0");
  const [life, setLife] = React.useState("60");
  const [inService, setInService] = React.useState(today);
  const [notes, setNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const nz = (v: string) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const spec = {
    cost: round2(nz(cost)),
    salvage: round2(nz(salvage)),
    lifeMonths: Math.floor(nz(life)),
    inServiceOn: inService ? new Date(inService + "T00:00:00") : new Date(),
  };
  const base = depreciableBase(spec);
  const preview = spec.lifeMonths > 0 && base > 0 ? scheduleFor(spec) : [];
  const first = preview[0];
  const last = preview[preview.length - 1];

  const blocked =
    busy ||
    description.trim().length < 3 ||
    spec.cost <= 0 ||
    spec.lifeMonths < 1 ||
    spec.salvage >= spec.cost ||
    !assetAccountId ||
    !accumAccountId ||
    !expenseAccountId ||
    !inService;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await createFixedAsset({
        description: description.trim(),
        assetAccountId,
        accumAccountId,
        expenseAccountId,
        cost: spec.cost,
        salvageValue: spec.salvage,
        lifeMonths: spec.lifeMonths,
        inServiceDate: inService,
        notes: notes.trim() || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push("/dashboard/accounting/assets");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const sel = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    options: AssetAccountOption[],
  ) => (
    <QbField label={label} labelWidth={150}>
      <select
        id={id}
        aria-label={label}
        className="qb-select w-[320px]"
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {a.number} {a.name}
          </option>
        ))}
      </select>
    </QbField>
  );

  return (
    <div className="p-3 space-y-3">
      {error ? (
        <QbBanner variant="err" title="Not entered">
          <span data-refusal="asset">{error}</span>
        </QbBanner>
      ) : null}

      <QbBanner variant="warn" title="Entering an asset posts nothing">
        The equipment was bought with a cheque coded to an asset account, and
        that was the posting. This records what the cheque bought so the
        monthly depreciation can be computed — putting the cost on the books
        again would double it. The register is reconciled against the ledger
        on the previous screen for exactly that reason.
      </QbBanner>

      <QbFieldset legend="The asset">
        <div className="p-2 space-y-2">
          <QbField label="Description" labelWidth={150}>
            <QbInput
              id="asset-description"
              aria-label="Description"
              placeholder="Two-post vehicle hoist, bay 3"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-[420px]"
            />
          </QbField>
          <div className="flex flex-wrap gap-3">
            <QbField label="Cost" labelWidth={150}>
              <QbInput
                id="asset-cost"
                type="number"
                step="0.01"
                aria-label="Cost"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                className="w-[140px] qb-input-num"
              />
            </QbField>
            <QbField label="Salvage value" labelWidth={130}>
              <QbInput
                id="asset-salvage"
                type="number"
                step="0.01"
                aria-label="Salvage value"
                value={salvage}
                onChange={(e) => setSalvage(e.target.value)}
                className="w-[140px] qb-input-num"
              />
            </QbField>
          </div>
          <div className="flex flex-wrap gap-3">
            <QbField label="Useful life (months)" labelWidth={150}>
              <QbInput
                id="asset-life"
                type="number"
                step="1"
                aria-label="Useful life in months"
                value={life}
                onChange={(e) => setLife(e.target.value)}
                className="w-[100px] qb-input-num"
              />
            </QbField>
            <QbField label="Placed in service" labelWidth={130}>
              <QbInput
                id="asset-in-service"
                type="date"
                aria-label="Placed in service"
                value={inService}
                onChange={(e) => setInService(e.target.value)}
                className="w-[160px]"
              />
            </QbField>
          </div>
          <QbField label="Notes" labelWidth={150}>
            <QbInput
              id="asset-notes"
              aria-label="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-[420px]"
            />
          </QbField>
        </div>
      </QbFieldset>

      <QbFieldset legend="Where it posts">
        <div className="p-2 space-y-2">
          {sel("asset-cost-account", "Cost sits in", assetAccountId, setAssetAccountId, assetAccounts)}
          {sel("asset-accum-account", "Accumulated in", accumAccountId, setAccumAccountId, accumAccounts)}
          {sel("asset-expense-account", "Expensed to", expenseAccountId, setExpenseAccountId, expenseAccounts)}
          <div className="text-[11px] text-qb-inkMuted max-w-[600px]">
            Accumulated depreciation is a <strong>contra-asset</strong> — it
            lives in an asset account carrying a credit balance and reduces the
            asset it belongs to, rather than being a liability. The register
            refuses a liability account here for that reason.
          </div>
        </div>
      </QbFieldset>

      <QbFieldset legend="What it will charge">
        <div className="p-2 space-y-1 text-[12px]">
          {spec.salvage >= spec.cost && spec.cost > 0 ? (
            <QbBanner variant="err" title="Nothing to depreciate">
              Salvage value has to be less than cost. An asset expected to hold
              its whole value does not belong in the register.
            </QbBanner>
          ) : preview.length === 0 ? (
            <span className="text-qb-inkMuted">
              Enter a cost and a useful life to see the schedule.
            </span>
          ) : (
            <>
              <div className="flex gap-4">
                <span className="w-[200px]">Depreciable base</span>
                <span className="font-qbMono" data-figure="base">{formatMoney(base)}</span>
              </div>
              <div className="flex gap-4">
                <span className="w-[200px]">Each month</span>
                <span className="font-qbMono" data-figure="monthly">
                  {formatMoney(first?.amount ?? 0)}
                </span>
              </div>
              <div className="flex gap-4">
                <span className="w-[200px]">Final month</span>
                <span className="font-qbMono" data-figure="finalMonth">
                  {formatMoney(last?.amount ?? 0)}
                </span>
                {last && first && Math.round(last.amount * 100) !== Math.round(first.amount * 100) ? (
                  <span className="text-qb-inkMuted text-[11px]">
                    — the last month trues up, so the total is exactly the base
                    rather than a few cents over it
                  </span>
                ) : null}
              </div>
              <div className="flex gap-4">
                <span className="w-[200px]">Fully depreciated by</span>
                <span className="font-qbMono">{last?.periodKey}</span>
              </div>
            </>
          )}
        </div>
      </QbFieldset>

      <div className="flex gap-2">
        <QbButton id="asset-save" variant="primary" disabled={blocked} onClick={submit}>
          {busy ? "Saving…" : "Enter the asset"}
        </QbButton>
      </div>
    </div>
  );
}
