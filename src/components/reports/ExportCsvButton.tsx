"use client";

import * as React from "react";
import { logReportExport } from "@/server/actions/report-export";
import { toCsv } from "@/lib/report-math";

/** Downloads the rows on screen as CSV, after the server has authorized and logged it. */
export function ExportCsvButton({
  report,
  fileName,
  headers,
  rows,
}: {
  report: string;
  fileName: string;
  headers: string[];
  rows: (string | number | null)[][];
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    const res = await logReportExport(report, rows.length);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    // The BOM makes Excel read the file as UTF-8, so accented names survive.
    const url = URL.createObjectURL(new Blob(["﻿" + toCsv(headers, rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <button type="button" className="qb-btn qb-btn-sm" disabled={busy || rows.length === 0} onClick={onClick}>
        {busy ? "Preparing…" : "Export CSV"}
      </button>
      {error ? <span className="text-qb-xs text-qb-red">{error}</span> : null}
    </>
  );
}
