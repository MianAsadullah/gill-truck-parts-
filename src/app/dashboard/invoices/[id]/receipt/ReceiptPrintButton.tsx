"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { logReceiptPrint } from "@/server/actions/receipts";

/**
 * Logs the print, then opens the print dialog. Nothing prints unless the
 * server agreed, so a counter user cannot get a duplicate by clicking twice.
 */
export function ReceiptPrintButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    const res = await logReceiptPrint(invoiceId);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    window.print();
    router.refresh();
  }

  return (
    <>
      <button type="button" className="qb-btn" onClick={onClick} disabled={busy}>
        {busy ? "Checking…" : "Print receipt"}
      </button>
      {error ? <span className="text-qb-xs text-qb-red">{error}</span> : null}
    </>
  );
}
