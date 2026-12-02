"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { updateCompanySettings } from "@/server/actions/admin";
import type { CompanySettingsValues } from "@/lib/validation/admin";
import { QbButton, QbField, QbInput, QbSelect, QbCheckbox, QbBanner } from "@/components/qb/Ui";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function CompanySettingsForm({
  initial,
  taxCodes,
}: {
  initial: CompanySettingsValues;
  taxCodes: { id: string; code: string; name: string; rate: number }[];
}) {
  const router = useRouter();
  const [form, setForm] = React.useState<CompanySettingsValues>(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = <K extends keyof CompanySettingsValues>(k: K, v: CompanySettingsValues[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const res = await updateCompanySettings(form);
      if (!res.ok) { setError(res.error); return; }
      setSaved(true);
      router.refresh();
    } finally { setBusy(false); }
  };

  const overrideTurningOff = initial.allowPriceOverride && !form.allowPriceOverride;

  return (
    <div className="p-2 space-y-2">
      {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}
      {saved ? <QbBanner variant="ok" title="Saved">
        These details print on invoices and cheques from now on. Documents
        already issued keep what they were printed with.
      </QbBanner> : null}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
        <QbField label="Legal name" labelWidth={160} required>
          <QbInput value={form.legalName} onChange={(e) => set("legalName", e.target.value)}
            className="max-w-[380px]" aria-label="Legal name" />
        </QbField>
        <QbField label="Tax ID" labelWidth={160}>
          <QbInput value={form.taxId ?? ""} onChange={(e) => set("taxId", e.target.value || null)}
            className="max-w-[240px] font-qbMono" aria-label="Tax ID" />
        </QbField>
        <QbField label="Currency" labelWidth={160}>
          <QbInput value={form.currencyCode} maxLength={3}
            onChange={(e) => set("currencyCode", e.target.value.toUpperCase())}
            className="max-w-[90px] font-qbMono uppercase" aria-label="Currency" />
        </QbField>
        <QbField label="Address" labelWidth={160}>
          <QbInput value={form.address1 ?? ""} onChange={(e) => set("address1", e.target.value || null)}
            className="max-w-[380px]" aria-label="Address" />
        </QbField>
        <QbField label="Phone" labelWidth={160}>
          <QbInput value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value || null)}
            className="max-w-[240px] font-qbMono" aria-label="Phone" />
        </QbField>
        <QbField label="City" labelWidth={160}>
          <QbInput value={form.city ?? ""} onChange={(e) => set("city", e.target.value || null)}
            className="max-w-[280px]" aria-label="City" />
        </QbField>
        <QbField label="Email" labelWidth={160}>
          <QbInput value={form.email ?? ""} onChange={(e) => set("email", e.target.value || null)}
            className="max-w-[320px]" aria-label="Email" />
        </QbField>
        <QbField label="State / ZIP" labelWidth={160}>
          <div className="flex gap-2">
            <QbInput value={form.state ?? ""} onChange={(e) => set("state", e.target.value || null)}
              className="w-[90px]" aria-label="State" />
            <QbInput value={form.postalCode ?? ""} onChange={(e) => set("postalCode", e.target.value || null)}
              className="w-[140px] font-qbMono" aria-label="Postal code" />
          </div>
        </QbField>
        <QbField label="Fiscal year starts" labelWidth={160}>
          <QbSelect
            value={String(form.fiscalYearStartMonth)}
            onChange={(e) => set("fiscalYearStartMonth", Number(e.target.value))}
            className="max-w-[220px]" aria-label="Fiscal year start month"
          >
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </QbSelect>
        </QbField>
        <QbField label="Default sales tax" labelWidth={160}>
          <QbSelect
            value={form.defaultTaxCodeId ?? ""}
            onChange={(e) => set("defaultTaxCodeId", e.target.value || null)}
            className="max-w-[320px]" aria-label="Default tax code"
          >
            <option value="">-- none --</option>
            {taxCodes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.code} — {(t.rate * 100).toFixed(3)}%
              </option>
            ))}
          </QbSelect>
        </QbField>
      </div>

      <div className="border-t border-qb-line mt-2 pt-3">
        <label className="flex items-start gap-3">
          <QbCheckbox
            checked={form.allowPriceOverride}
            onChange={(e) => set("allowPriceOverride", e.target.checked)}
            aria-label="Allow below-minimum pricing with a manager override"
          />
          <span className="text-qb-md">
            <strong>Allow below-minimum pricing with a manager override.</strong>
            <span className="block text-qb-xs text-qb-inkMuted mt-1">
              This is the hard switch. Turned off, no sale below a part&apos;s
              minimum price is possible at all — not by a manager, not with a
              code. Turned on, a manager may still approve one and every
              approval is logged.
            </span>
          </span>
        </label>

        {overrideTurningOff ? (
          <div className="mt-2">
            <QbBanner variant="warn" title="This stops every counter terminal mid-sale">
              Any below-minimum price a manager would otherwise approve will
              simply be refused. The change is recorded in the compliance
              register.
            </QbBanner>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2 pt-2">
        <QbButton variant="primary" disabled={busy || !dirty} onClick={save}>
          {busy ? "Saving…" : "Save company details"}
        </QbButton>
        {dirty ? <QbButton onClick={() => { setForm(initial); setSaved(false); }}>Revert</QbButton> : null}
      </div>
    </div>
  );
}
