"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { changeSalesOrder, convertSalesOrder } from "@/server/actions/sales-orders";

/** The buttons on an order. Which ones appear is decided on the server and re-checked there on click. */
export function SalesOrderActions({
  id,
  can,
}: {
  id: string;
  can: { confirm: boolean; cancel: boolean; convert: boolean; reopen: boolean };
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [armed, setArmed] = React.useState<string | null>(null);

  async function run(action: "confirm" | "cancel" | "reopen" | "convert") {
    // Cancel and convert are not undoable from here: ask twice, in the page,
    // rather than with a browser dialog.
    if ((action === "cancel" || action === "convert") && armed !== action) {
      setArmed(action);
      return;
    }
    setArmed(null);
    setBusy(action);
    setError(null);
    if (action === "convert") {
      const res = await convertSalesOrder(id);
      setBusy(null);
      if (!res.ok) { setError(res.error); router.refresh(); return; }
      router.push("/dashboard/invoices/" + res.data.invoiceId);
      return;
    }
    const res = await changeSalesOrder(id, action);
    setBusy(null);
    if (!res.ok) { setError(res.error); return; }
    router.refresh();
  }

  const label = (action: string, text: string, confirmText: string) =>
    busy === action ? "Working…" : armed === action ? confirmText : text;

  return (
    <>
      {can.confirm ? <button type="button" className="qb-btn" disabled={!!busy} onClick={() => run("confirm")}>{label("confirm", "Confirm order (reserve stock)", "")}</button> : null}
      {can.convert ? <button type="button" className="qb-btn qb-btn-primary" disabled={!!busy} onClick={() => run("convert")}>{label("convert", "Convert to invoice", "Click again to raise the invoice")}</button> : null}
      {can.reopen ? <button type="button" className="qb-btn" disabled={!!busy} onClick={() => run("reopen")}>{label("reopen", "Reopen / find invoice", "")}</button> : null}
      {can.cancel ? <button type="button" className="qb-btn" disabled={!!busy} onClick={() => run("cancel")}>{label("cancel", "Cancel", "Click again to cancel this order")}</button> : null}
      {error ? <span className="text-qb-xs text-qb-red">{error}</span> : null}
    </>
  );
}
