"use client";

import * as React from "react";
import { previewImport, runImport, type ImportKind, type ImportSummary } from "@/server/actions/import";
import { PART_COLUMNS, COMPANY_COLUMNS, issuesToCsv } from "@/lib/import-csv";
import { QbButton, QbBanner, QbFieldset } from "@/components/qb/Ui";

const KINDS: { key: ImportKind; label: string; columns: string }[] = [
  {
    key: "parts",
    label: "Parts",
    columns: PART_COLUMNS.required.concat(PART_COLUMNS.optional).join(", "),
  },
  {
    key: "customers",
    label: "Customers",
    columns: COMPANY_COLUMNS.required.concat(COMPANY_COLUMNS.optional).join(", "),
  },
  {
    key: "vendors",
    label: "Vendors",
    columns: COMPANY_COLUMNS.required.concat(COMPANY_COLUMNS.optional.filter((c) => c !== "creditlimit" && c !== "taxexempt")).join(", "),
  },
];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportForm() {
  const [kind, setKind] = React.useState<ImportKind>("parts");
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [text, setText] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState<ImportSummary | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const current = KINDS.find((k) => k.key === kind)!;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setSummary(null);
    setError(null);
    if (!f) return;
    setFileName(f.name);
    setText(await f.text());
  }

  async function preview() {
    if (!text) return;
    setBusy(true);
    setError(null);
    const res = await previewImport(kind, text);
    setBusy(false);
    if (!res.ok) { setError(res.error); setSummary(null); return; }
    setSummary(res.data);
  }

  async function doImport() {
    if (!text) return;
    setBusy(true);
    setError(null);
    const res = await runImport(kind, text);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setSummary(res.data);
    setText(null);
    setFileName(null);
  }

  const problems = summary ? [...summary.errorRows, ...summary.duplicateRows].sort((a, b) => a.row - b.row) : [];

  return (
    <div className="p-3 space-y-3 max-w-[860px]">
      <QbBanner variant="warn" title="Check the preview before importing">
        Rows that already exist are skipped, not overwritten. Opening stock is not imported here;
        bring stock in through receipts or an inventory adjustment so it is valued and booked.
      </QbBanner>

      <QbFieldset legend="1. Choose what you are importing">
        <div className="flex gap-3 text-qb">
          {KINDS.map((k) => (
            <label key={k.key} className="flex items-center gap-1">
              <input
                type="radio"
                name="kind"
                checked={kind === k.key}
                onChange={() => { setKind(k.key); setSummary(null); setError(null); }}
              />
              {k.label}
            </label>
          ))}
        </div>
        <p className="text-qb-xs text-qb-inkMuted pt-2">
          First row must be column headings. Columns: <span className="font-qbMono">{current.columns}</span>.
          Only the first is required for customers and vendors; for parts the first three are.
        </p>
        <div className="pt-2">
          <QbButton
            size="sm"
            onClick={() => download(kind + "-template.csv", current.columns.split(", ").join(",") + "\r\n")}
          >
            Download blank template
          </QbButton>
        </div>
      </QbFieldset>

      <QbFieldset legend="2. Choose the CSV file">
        <input type="file" accept=".csv,text/csv" onChange={onFile} />
        {fileName ? <div className="text-qb-xs pt-1">{fileName}</div> : null}
        <div className="pt-2">
          <QbButton variant="primary" disabled={!text || busy} onClick={preview}>
            {busy ? "Checking…" : "Preview"}
          </QbButton>
        </div>
      </QbFieldset>

      {error ? <QbBanner variant="err" title="Problem">{error}</QbBanner> : null}

      {summary?.fatal ? <QbBanner variant="err" title="This file cannot be imported">{summary.fatal}</QbBanner> : null}

      {summary && !summary.fatal ? (
        <QbFieldset legend={summary.imported !== undefined ? "Imported" : "3. Preview"}>
          <div className="grid grid-cols-4 gap-3 text-qb">
            <div>Rows in file<div className="font-qbMono text-[16px]">{summary.total}</div></div>
            <div>{summary.imported !== undefined ? "Imported" : "Will import"}<div className="font-qbMono text-[16px]">{summary.imported ?? summary.importable}</div></div>
            <div>Skipped (exist)<div className="font-qbMono text-[16px]">{summary.duplicates}</div></div>
            <div>Rejected<div className="font-qbMono text-[16px]">{summary.errors}</div></div>
          </div>

          {problems.length > 0 ? (
            <>
              <table className="qb-table w-full mt-3">
                <thead><tr><th className="text-left">Row</th><th className="text-left">Field</th><th className="text-left">Problem</th></tr></thead>
                <tbody>
                  {problems.map((p, i) => (
                    <tr key={i}><td className="font-qbMono">{p.row}</td><td>{p.field}</td><td>{p.message}</td></tr>
                  ))}
                </tbody>
              </table>
              {summary.errors + summary.duplicates > problems.length ? (
                <p className="text-qb-xs pt-1">Showing the first {problems.length}. Download the log for the rest.</p>
              ) : null}
              <div className="pt-2">
                <QbButton size="sm" onClick={() => download(kind + "-import-problems.csv", issuesToCsv(problems))}>
                  Download problem log
                </QbButton>
              </div>
            </>
          ) : null}

          {summary.imported === undefined && summary.importable > 0 ? (
            <div className="pt-3 flex justify-end">
              <QbButton variant="primary" disabled={busy} onClick={doImport}>
                {busy ? "Importing…" : "Import " + summary.importable + " row" + (summary.importable === 1 ? "" : "s")}
              </QbButton>
            </div>
          ) : null}
        </QbFieldset>
      ) : null}
    </div>
  );
}
