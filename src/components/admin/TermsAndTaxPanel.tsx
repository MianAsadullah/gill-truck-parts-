"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  saveTerms,
  saveTaxCode,
  saveTaxComponent,
  deleteTaxComponent,
} from "@/server/actions/admin";
import { QbButton, QbField, QbInput, QbSelect, QbCheckbox, QbBanner } from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconPlusCircle } from "@/components/qb/icons";
import { formatPercent } from "@/lib/money";
import { cn } from "@/lib/cn";

export interface TermsRow {
  id: string;
  name: string;
  netDays: number;
  discountPct: number;
  discountDays: number;
  isActive: boolean;
  inUse: number;
}
export interface TaxComponentRow {
  id: string;
  name: string;
  authority: string;
  rate: number;
  accountId: string | null;
  accountLabel: string | null;
  isActive: boolean;
}
export interface TaxRow {
  id: string;
  code: string;
  name: string;
  rate: number;
  isActive: boolean;
  inUse: number;
  components: TaxComponentRow[];
}

/**
 * Terms and tax codes.
 *
 * Neither can be deleted, only retired: every invoice that used one still
 * points at it, and the count of documents using each is shown so nobody
 * retires something under the impression it is unused.
 */
export function TermsAndTaxPanel({
  terms,
  taxCodes,
  taxAccounts,
}: {
  terms: TermsRow[];
  taxCodes: TaxRow[];
  /** Liability accounts a jurisdiction's tax can be booked to. */
  taxAccounts: { id: string; number: string; name: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [flash, setFlash] = React.useState<string | null>(null);

  const [termsOpen, setTermsOpen] = React.useState<TermsRow | "new" | null>(null);
  const [taxOpen, setTaxOpen] = React.useState<TaxRow | "new" | null>(null);

  const [tName, setTName] = React.useState("");
  const [tNet, setTNet] = React.useState("30");
  const [tPct, setTPct] = React.useState("0");
  const [tDays, setTDays] = React.useState("0");
  const [tActive, setTActive] = React.useState(true);

  const [compOpen, setCompOpen] = React.useState<
    { code: TaxRow; row: TaxComponentRow | "new" } | null
  >(null);
  const [cName, setCName] = React.useState("");
  const [cAuthority, setCAuthority] = React.useState("");
  const [cRate, setCRate] = React.useState("0");
  const [cAccount, setCAccount] = React.useState("");
  const [cActive, setCActive] = React.useState(true);

  const openComponent = (code: TaxRow, row: TaxComponentRow | "new") => {
    setCompOpen({ code, row }); setError(null);
    if (row === "new") {
      // Pre-fill the gap so the slices add up without arithmetic.
      const used = code.components.filter((c) => c.isActive).reduce((s, c) => s + c.rate, 0);
      setCName(""); setCAuthority("");
      setCRate(String(Math.max(0, Math.round((code.rate - used) * 1e6) / 1e6)));
      setCAccount(""); setCActive(true);
    } else {
      setCName(row.name); setCAuthority(row.authority);
      setCRate(String(row.rate)); setCAccount(row.accountId ?? "");
      setCActive(row.isActive);
    }
  };

  const [xCode, setXCode] = React.useState("");
  const [xName, setXName] = React.useState("");
  const [xRate, setXRate] = React.useState("0");
  const [xActive, setXActive] = React.useState(true);

  const openTerms = (row: TermsRow | "new") => {
    setTermsOpen(row); setError(null);
    if (row === "new") { setTName(""); setTNet("30"); setTPct("0"); setTDays("0"); setTActive(true); }
    else {
      setTName(row.name); setTNet(String(row.netDays));
      setTPct(String(row.discountPct)); setTDays(String(row.discountDays));
      setTActive(row.isActive);
    }
  };
  const openTax = (row: TaxRow | "new") => {
    setTaxOpen(row); setError(null);
    if (row === "new") { setXCode(""); setXName(""); setXRate("0"); setXActive(true); }
    else {
      setXCode(row.code); setXName(row.name);
      setXRate(String(row.rate)); setXActive(row.isActive);
    }
  };

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) => {
    setBusy(true); setError(null);
    try {
      const res = await fn();
      if (!res.ok) { setError(res.error ?? "That did not work."); return false; }
      setFlash(msg); router.refresh(); return true;
    } finally { setBusy(false); }
  };

  return (
    <div className="p-2 space-y-3">
      {flash ? <QbBanner variant="ok" title={flash} /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        {/* ── terms ───────────────────────────────────────────────── */}
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="qb-card-heading">Terms</span>
            <QbButton size="sm" onClick={() => openTerms("new")}>
              <IconPlusCircle /> Add
            </QbButton>
          </div>
          <table className="qb-grid qb-grid-sub bg-white min-w-[560px]">
            <thead>
              <tr>
                <th>Name</th>
                <th style={{ width: 110 }} className="text-right">Net</th>
                <th style={{ width: 160 }} className="text-right">Discount</th>
                <th style={{ width: 90 }} className="text-center">In use</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {terms.map((t) => (
                <tr key={t.id} className={cn(!t.isActive && "text-qb-inkDisabled")}>
                  <td>{t.name}{!t.isActive ? " (retired)" : ""}</td>
                  <td className="qb-grid-num">{t.netDays}</td>
                  <td className="qb-grid-num">
                    {t.discountPct > 0
                      ? formatPercent(t.discountPct, 0) + " / " + t.discountDays + "d"
                      : "—"}
                  </td>
                  <td className="text-center text-qb-inkMuted">{t.inUse}</td>
                  <td className="text-center">
                    <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() => openTerms(t)}>edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── tax codes ───────────────────────────────────────────── */}
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="qb-card-heading">Sales tax codes</span>
            <QbButton size="sm" onClick={() => openTax("new")}>
              <IconPlusCircle /> Add
            </QbButton>
          </div>
          <table className="qb-grid qb-grid-sub bg-white min-w-[680px]">
            <thead>
              <tr>
                <th style={{ width: 160 }}>Code</th>
                <th>Jurisdiction</th>
                <th style={{ width: 130 }} className="text-right">Rate</th>
                <th style={{ width: 90 }} className="text-center">In use</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {taxCodes.map((t) => (
                <tr key={t.id} className={cn(!t.isActive && "text-qb-inkDisabled")}>
                  <td className="font-qbMono">{t.code}{!t.isActive ? " (retired)" : ""}</td>
                  <td className="truncate">{t.name}</td>
                  <td className="qb-grid-num">{formatPercent(t.rate, 3)}</td>
                  <td className="text-center text-qb-inkMuted">{t.inUse}</td>
                  <td className="text-center">
                    <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() => openTax(t)}>edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── jurisdictions ──────────────────────────────────────── */}
      <div>
        <div className="qb-card-heading mb-1">
          Jurisdictions inside each tax code
        </div>
        <p className="text-qb-xs text-qb-inkMuted mb-1">
          8.25% in Fresno is not one tax: it is 6.00% to the state, 0.25%
          to the county and 2.00% to the transit district, each filed and
          paid separately. The slices must sum to the code&apos;s own rate
          — a code whose parts do not add up splits every invoice across
          authorities in the wrong proportions.
        </p>
        <table className="qb-grid qb-grid-sub bg-white min-w-[1120px]">
          <thead>
            <tr>
              <th style={{ width: 160 }}>Code</th>
              <th style={{ width: 240 }}>Jurisdiction</th>
              <th style={{ width: 230 }}>Files with</th>
              <th style={{ width: 120 }} className="text-right">Rate</th>
              <th>Liability account</th>
              <th style={{ width: 150 }} />
            </tr>
          </thead>
          <tbody>
            {taxCodes.flatMap((code) => {
              const summed = code.components
                .filter((c) => c.isActive)
                .reduce((s, c) => s + c.rate, 0);
              const agrees = Math.abs(summed - code.rate) < 1e-6;

              if (code.components.length === 0) {
                return [(
                  <tr key={code.id} className="text-qb-inkMuted">
                    <td className="font-qbMono">{code.code}</td>
                    <td colSpan={4} className="qb-cell-wrap text-qb-xs">
                      Flat {formatPercent(code.rate, 3)} — no jurisdictions
                      configured. It still works; the return just cannot be
                      broken down by authority.
                    </td>
                    <td className="text-center">
                      <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                        onClick={() => openComponent(code, "new")}>add one</button>
                    </td>
                  </tr>
                )];
              }

              const rows = code.components.map((c, i) => (
                <tr key={c.id} className={cn(!c.isActive && "text-qb-inkDisabled")}>
                  <td className="font-qbMono">{i === 0 ? code.code : ""}</td>
                  <td>{c.name}</td>
                  <td className="text-qb-xs">{c.authority}</td>
                  <td className="qb-grid-num">{formatPercent(c.rate, 3)}</td>
                  <td className="font-qbMono text-qb-xs truncate">
                    {c.accountLabel ?? "2200 Sales Tax Payable (default)"}
                  </td>
                  <td className="text-center">
                    <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() => openComponent(code, c)}>edit</button>
                  </td>
                </tr>
              ));

              rows.push(
                <tr key={code.id + "-sum"} className={cn(agrees ? "qb-total-row" : "bg-qb-errBg")}>
                  <td />
                  <td colSpan={2} className="text-right font-bold">
                    {agrees
                      ? "sums to the code rate"
                      : "DOES NOT SUM — code charges " + formatPercent(code.rate, 3)}
                  </td>
                  <td className="qb-grid-num font-bold">{formatPercent(summed, 3)}</td>
                  <td />
                  <td className="text-center">
                    <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                      onClick={() => openComponent(code, "new")}>add</button>
                  </td>
                </tr>,
              );
              return rows;
            })}
          </tbody>
        </table>
      </div>

      <p className="text-qb-xs text-qb-inkMuted px-1">
        Neither can be deleted, only retired — every document that used one
        still points at it. Changing a tax rate affects new documents only:
        an invoice snapshots the rate it was issued at.
      </p>

      {/* ── terms dialog ──────────────────────────────────────────── */}
      <QbModal
        open={termsOpen !== null}
        title={termsOpen === "new" ? "Add terms" : "Edit terms"}
        onClose={() => setTermsOpen(null)} width={620}
        footer={
          <>
            <QbButton onClick={() => setTermsOpen(null)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy}
              onClick={async () => {
                const okay = await run(() => saveTerms({
                  id: termsOpen === "new" ? null : (termsOpen?.id ?? null),
                  name: tName, netDays: Number(tNet) || 0,
                  discountPct: Number(tPct) || 0, discountDays: Number(tDays) || 0,
                  isActive: tActive,
                }), "Saved terms " + tName + ".");
                if (okay) setTermsOpen(null);
              }}>
              {busy ? "Saving…" : "Save"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}
        <div className="space-y-1 mt-2">
          <QbField label="Name" labelWidth={170} required>
            <QbInput value={tName} onChange={(e) => setTName(e.target.value)}
              className="max-w-[300px]" placeholder="Net 30" aria-label="Terms name" autoFocus />
          </QbField>
          <QbField label="Net days" labelWidth={170} required>
            <QbInput type="number" value={tNet} onChange={(e) => setTNet(e.target.value)}
              className="max-w-[140px] text-right font-qbMono" aria-label="Net days" />
          </QbField>
          <QbField label="Early-pay discount" labelWidth={170}>
            <QbInput type="number" step="0.0001" value={tPct} onChange={(e) => setTPct(e.target.value)}
              className="max-w-[140px] text-right font-qbMono" aria-label="Discount percent" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">
              a fraction: 0.02 for 2%
            </span>
          </QbField>
          <QbField label="Discount within" labelWidth={170}>
            <QbInput type="number" value={tDays} onChange={(e) => setTDays(e.target.value)}
              className="max-w-[140px] text-right font-qbMono" aria-label="Discount days" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">days</span>
          </QbField>
          <QbField label="Offered on new documents" labelWidth={170}>
            <QbCheckbox checked={tActive} onChange={(e) => setTActive(e.target.checked)}
              aria-label="Terms active" />
          </QbField>
        </div>
      </QbModal>

      {/* ── jurisdiction dialog ───────────────────────────────────── */}
      <QbModal
        open={compOpen !== null}
        title={
          (compOpen?.row === "new" ? "Add a jurisdiction to " : "Edit a jurisdiction on ") +
          (compOpen?.code.code ?? "")
        }
        onClose={() => setCompOpen(null)}
        width={680}
        footer={
          <>
            {compOpen && compOpen.row !== "new" ? (
              <QbButton
                onClick={async () => {
                  const row = compOpen.row as TaxComponentRow;
                  const okay = await run(
                    () => deleteTaxComponent(row.id),
                    "Removed " + row.name + ".",
                  );
                  if (okay) setCompOpen(null);
                }}
              >
                Remove
              </QbButton>
            ) : null}
            <QbButton onClick={() => setCompOpen(null)}>Cancel</QbButton>
            <QbButton
              variant="primary"
              disabled={busy}
              onClick={async () => {
                if (!compOpen) return;
                const okay = await run(() => saveTaxComponent({
                  id: compOpen.row === "new" ? null : compOpen.row.id,
                  taxCodeId: compOpen.code.id,
                  name: cName,
                  authority: cAuthority,
                  rate: Number(cRate) || 0,
                  accountId: cAccount || null,
                  sortOrder: compOpen.row === "new" ? compOpen.code.components.length : 0,
                  isActive: cActive,
                }), "Saved " + cName + ".");
                if (okay) setCompOpen(null);
              }}
            >
              {busy ? "Saving…" : "Save"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}
        <QbBanner variant="ok" title="The slices must sum to the code's rate">
          {compOpen ? (
            <>
              {compOpen.code.code} charges {formatPercent(compOpen.code.rate, 3)}. The
              rate below has been pre-filled with whatever is still
              unallocated, so the parts add up without doing the arithmetic.
            </>
          ) : null}
        </QbBanner>
        <div className="space-y-1 mt-3">
          <QbField label="Jurisdiction" labelWidth={170} required>
            <QbInput value={cName} onChange={(e) => setCName(e.target.value)}
              className="max-w-[320px]" placeholder="California State"
              aria-label="Jurisdiction name" autoFocus />
          </QbField>
          <QbField label="Files with" labelWidth={170} required>
            <QbInput value={cAuthority} onChange={(e) => setCAuthority(e.target.value)}
              className="max-w-[320px]" placeholder="CDTFA — State"
              aria-label="Jurisdiction authority" />
          </QbField>
          <QbField label="Rate" labelWidth={170} required>
            <QbInput type="number" step="0.000001" value={cRate}
              onChange={(e) => setCRate(e.target.value)}
              className="max-w-[160px] text-right font-qbMono"
              aria-label="Jurisdiction rate" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">
              a fraction: <strong>0.06</strong> for 6%
            </span>
          </QbField>
          <QbField label="Liability account" labelWidth={170}>
            <QbSelect value={cAccount} onChange={(e) => setCAccount(e.target.value)}
              className="max-w-[360px]" aria-label="Jurisdiction account">
              <option value="">2200 Sales Tax Payable (default)</option>
              {taxAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.number} — {a.name}</option>
              ))}
            </QbSelect>
          </QbField>
          <QbField label="Active" labelWidth={170}>
            <QbCheckbox checked={cActive} onChange={(e) => setCActive(e.target.checked)}
              aria-label="Jurisdiction active" />
          </QbField>
        </div>
      </QbModal>

      {/* ── tax dialog ────────────────────────────────────────────── */}
      <QbModal
        open={taxOpen !== null}
        title={taxOpen === "new" ? "Add a sales tax code" : "Edit sales tax code"}
        onClose={() => setTaxOpen(null)} width={620}
        footer={
          <>
            <QbButton onClick={() => setTaxOpen(null)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy}
              onClick={async () => {
                const okay = await run(() => saveTaxCode({
                  id: taxOpen === "new" ? null : (taxOpen?.id ?? null),
                  code: xCode, name: xName, rate: Number(xRate) || 0, isActive: xActive,
                }), "Saved tax code " + xCode.toUpperCase() + ".");
                if (okay) setTaxOpen(null);
              }}>
              {busy ? "Saving…" : "Save"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}
        {taxOpen !== "new" && taxOpen && Number(xRate) !== taxOpen.rate ? (
          <QbBanner variant="warn" title="Changing a live tax rate">
            {taxOpen.inUse} document(s) already use this code. They keep the
            rate they were issued at — only new documents pick up the change.
          </QbBanner>
        ) : null}
        <div className="space-y-1 mt-2">
          <QbField label="Code" labelWidth={150} required>
            <QbInput value={xCode} onChange={(e) => setXCode(e.target.value)}
              className="max-w-[200px] font-qbMono" placeholder="CA-FRESNO"
              aria-label="Tax code" autoFocus />
          </QbField>
          <QbField label="Jurisdiction" labelWidth={150} required>
            <QbInput value={xName} onChange={(e) => setXName(e.target.value)}
              className="max-w-[340px]" aria-label="Tax jurisdiction" />
          </QbField>
          <QbField label="Rate" labelWidth={150} required>
            <QbInput type="number" step="0.000001" value={xRate}
              onChange={(e) => setXRate(e.target.value)}
              className="max-w-[160px] text-right font-qbMono" aria-label="Tax rate" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">
              a fraction: <strong>0.0825</strong> for 8.25%
            </span>
          </QbField>
          <QbField label="Offered on new documents" labelWidth={150}>
            <QbCheckbox checked={xActive} onChange={(e) => setXActive(e.target.checked)}
              aria-label="Tax code active" />
          </QbField>
        </div>
      </QbModal>
    </div>
  );
}
