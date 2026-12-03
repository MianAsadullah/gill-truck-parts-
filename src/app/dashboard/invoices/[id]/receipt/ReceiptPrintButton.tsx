"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { logReceiptPrint, logReturnReceiptPrint } from "@/server/actions/receipts";

/**
 * Logs the print, then opens the print dialog. Nothing prints unless the
 * server agreed, so a counter user cannot get a duplicate by clicking twice.
 */
export function ReceiptPrintButton({
  invoiceId,
  kind = "invoice",
}: {
  /** The invoice id, or the credit memo id when kind is "return". */
  invoiceId: string;
  kind?: "invoice" | "return";
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    const res = kind === "return" ? await logReturnReceiptPrint(invoiceId) : await logReceiptPrint(invoiceId);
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
