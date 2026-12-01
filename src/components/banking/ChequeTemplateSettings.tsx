"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { updateChequeTemplate } from "@/server/actions/cheques";
import {
  OFFSET_LIMIT_MM,
  chequeLayouts,
  chequePositions,
  type ChequeTemplateValues,
} from "@/lib/validation/cheques";
import {
  QbButton,
  QbInput,
  QbSelect,
  QbCheckbox,
  QbField,
  QbBanner,
} from "@/components/qb/Ui";
import { IconPrinter, IconCheque } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export interface ChequeTemplateRow {
  id: string;
  name: string;
  layout: string;
  position: string;
  offsetXmm: number;
  offsetYmm: number;
  isDefault: boolean;
  isActive: boolean;
}

const LAYOUT_LABEL: Record<string, string> = {
  CHEQUE_STUB: "Cheque + stub",
  CHEQUE_ONLY: "Cheque only",
};

const POSITION_LABEL: Record<string, string> = {
  TOP: "Cheque at top",
  MIDDLE: "Cheque in middle",
  BOTTOM: "Cheque at bottom",
};

/** Letter sheet in millimetres, for the thumbnail. */
const SHEET_W_MM = 215.9;
const SHEET_H_MM = 279.4;
/** Printable area after the page's 0.5in margin. */
const MARGIN_MM = 12.7;

/**
 * A letter sheet with the cheque block drawn where it will actually land.
 *
 * Millimetres are hard to picture. This turns the two numbers into the thing
 * they control, so an operator can see at a glance that +20mm down is about
 * to push the voucher off the page before they spend a numbered form
 * finding out.
 */
function SheetThumb({
  layout,
  position,
  offsetX,
  offsetY,
}: {
  layout: string;
  position: string;
  offsetX: number;
  offsetY: number;
}) {
  const W = 96; // px
  const H = Math.round((W * SHEET_H_MM) / SHEET_W_MM);
  const mmToPx = W / SHEET_W_MM;

  // Mirrors the print route: a 0.5in margin, then the position padding.
  const padTopMm = position === "BOTTOM" ? 106.7 : position === "MIDDLE" ? 53.3 : 0;
  const chequeHmm = 76;
  const stubHmm = layout === "CHEQUE_ONLY" ? 0 : 60;

  const x = MARGIN_MM + offsetX;
  const y = MARGIN_MM + padTopMm + offsetY;
  const blockW = SHEET_W_MM - MARGIN_MM * 2;

  const overflows =
    y < 0 || x < 0 || y + chequeHmm + stubHmm > SHEET_H_MM || x + blockW > SHEET_W_MM;

  return (
    <div
      className={cn(
        "relative shrink-0 bg-white border rounded-[3px] overflow-hidden",
        overflows ? "border-qb-red" : "border-qb-line",
      )}
      style={{ width: W, height: H }}
      aria-hidden="true"
    >
      <div
        className={cn("absolute", overflows ? "bg-qb-red/25" : "bg-qb-blue/25")}
        style={{
          left: x * mmToPx,
          top: y * mmToPx,
          width: blockW * mmToPx,
          height: chequeHmm * mmToPx,
        }}
      />
      {stubHmm > 0 ? (
        <div
          className={cn("absolute", overflows ? "bg-qb-red/12" : "bg-qb-blue/12")}
          style={{
            left: x * mmToPx,
            top: (y + chequeHmm + 3) * mmToPx,
            width: blockW * mmToPx,
            height: stubHmm * mmToPx,
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateRow({
  row,
  onSaved,
}: {
  row: ChequeTemplateRow;
  onSaved: (message: string) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = React.useState<ChequeTemplateRow>(row);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A save elsewhere (another row claiming default) re-renders this one with
  // fresh server data; adopt it unless the user is mid-edit.
  const dirty =
    draft.name !== row.name ||
    draft.layout !== row.layout ||
    draft.position !== row.position ||
    draft.offsetXmm !== row.offsetXmm ||
    draft.offsetYmm !== row.offsetYmm ||
    draft.isDefault !== row.isDefault ||
    draft.isActive !== row.isActive;

  React.useEffect(() => {
    if (!dirty) setDraft(row);
    // Only when the server row itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.id, row.name, row.layout, row.position, row.offsetXmm, row.offsetYmm, row.isDefault, row.isActive]);

  const set = <K extends keyof ChequeTemplateRow>(k: K, v: ChequeTemplateRow[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  /** Nudge buttons: the common case is "it came out 2mm high". */
  const nudge = (axis: "offsetXmm" | "offsetYmm", by: number) =>
    setDraft((d) => ({
      ...d,
      [axis]: Math.round(
        Math.min(OFFSET_LIMIT_MM, Math.max(-OFFSET_LIMIT_MM, d[axis] + by)) * 10,
      ) / 10,
    }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload: ChequeTemplateValues = {
        id: draft.id,
        name: draft.name,
        layout: draft.layout as ChequeTemplateValues["layout"],
        position: draft.position as ChequeTemplateValues["position"],
        offsetXmm: draft.offsetXmm,
        offsetYmm: draft.offsetYmm,
        isDefault: draft.isDefault,
        isActive: draft.isActive,
      };
      const res = await updateChequeTemplate(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved("Saved " + res.data.name + ".");
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("qb-field-card", !draft.isActive && "opacity-70")}>
      <div className="flex items-start gap-4 p-3">
        <SheetThumb
          layout={draft.layout}
          position={draft.position}
          offsetX={draft.offsetXmm}
          offsetY={draft.offsetYmm}
        />

        <div className="flex-1 min-w-0 space-y-1">
          <QbField label="Stock name" labelWidth={150} required>
            <QbInput
              value={draft.name}
              onChange={(e) => set("name", e.target.value)}
              className="max-w-[420px]"
              aria-label={"Name for " + row.name}
            />
          </QbField>

          <QbField label="Layout" labelWidth={150}>
            <QbSelect
              value={draft.layout}
              onChange={(e) => set("layout", e.target.value)}
              className="max-w-[260px]"
              aria-label={"Layout for " + row.name}
            >
              {chequeLayouts.map((l) => (
                <option key={l} value={l}>
                  {LAYOUT_LABEL[l]}
                </option>
              ))}
            </QbSelect>
          </QbField>

          <QbField label="Cheque sits" labelWidth={150}>
            <QbSelect
              value={draft.position}
              onChange={(e) => set("position", e.target.value)}
              className="max-w-[260px]"
              aria-label={"Position for " + row.name}
            >
              {chequePositions.map((p) => (
                <option key={p} value={p}>
                  {POSITION_LABEL[p]}
                </option>
              ))}
            </QbSelect>
          </QbField>

          <QbField label="Across (→ mm)" labelWidth={150}>
            <div className="flex items-center gap-1">
              <QbButton type="button" size="sm" onClick={() => nudge("offsetXmm", -0.5)}>
                −
              </QbButton>
              <QbInput
                type="number"
                step="0.1"
                value={String(draft.offsetXmm)}
                onChange={(e) =>
                  set("offsetXmm", e.target.value === "" ? 0 : Number(e.target.value))
                }
                className="w-[120px] text-right font-qbMono"
                aria-label={"Horizontal offset for " + row.name}
              />
              <QbButton type="button" size="sm" onClick={() => nudge("offsetXmm", 0.5)}>
                +
              </QbButton>
              <span className="text-qb-xs text-qb-inkMuted ml-2">
                positive moves right
              </span>
            </div>
          </QbField>

          <QbField label="Down (↓ mm)" labelWidth={150}>
            <div className="flex items-center gap-1">
              <QbButton type="button" size="sm" onClick={() => nudge("offsetYmm", -0.5)}>
                −
              </QbButton>
              <QbInput
                type="number"
                step="0.1"
                value={String(draft.offsetYmm)}
                onChange={(e) =>
                  set("offsetYmm", e.target.value === "" ? 0 : Number(e.target.value))
                }
                className="w-[120px] text-right font-qbMono"
                aria-label={"Vertical offset for " + row.name}
              />
              <QbButton type="button" size="sm" onClick={() => nudge("offsetYmm", 0.5)}>
                +
              </QbButton>
              <span className="text-qb-xs text-qb-inkMuted ml-2">
                positive moves down
              </span>
            </div>
          </QbField>

          <div className="flex items-center gap-6 pt-1 pl-[150px]">
            <label className="flex items-center gap-2 text-qb-xs">
              <QbCheckbox
                checked={draft.isDefault}
                onChange={(e) => set("isDefault", e.target.checked)}
                aria-label={"Default stock: " + row.name}
              />
              Default for new cheques
            </label>
            <label className="flex items-center gap-2 text-qb-xs">
              <QbCheckbox
                checked={draft.isActive}
                onChange={(e) => set("isActive", e.target.checked)}
                aria-label={"Active: " + row.name}
              />
              Available to choose
            </label>
          </div>

          {error ? (
            <div className="pt-2">
              <QbBanner variant="err" title="Not saved">
                {error}
              </QbBanner>
            </div>
          ) : null}

          <div className="flex items-center gap-2 pt-2 pl-[150px]">
            <QbButton
              type="button"
              variant="primary"
              size="sm"
              disabled={busy || !dirty}
              onClick={save}
            >
              {busy ? "Saving…" : "Save changes"}
            </QbButton>
            {dirty ? (
              <QbButton type="button" size="sm" onClick={() => setDraft(row)}>
                Revert
              </QbButton>
            ) : null}
            <a
              href={"/dashboard/cheques/alignment?template=" + row.id}
              target="_blank"
              rel="noreferrer"
              className="qb-btn qb-btn-sm"
            >
              <IconPrinter /> Print test page
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChequeTemplateSettings({ rows }: { rows: ChequeTemplateRow[] }) {
  const [flash, setFlash] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(t);
  }, [flash]);

  return (
    <div className="space-y-2">
      <QbBanner variant="ok" title="How to calibrate">
        Print the test page on ordinary paper, hold it against a blank cheque
        up to the light, and measure the gap. Enter that gap here — positive
        moves the printing right and down — then print the test page again.
        Two rounds is usually enough. Nothing here can change an amount or a
        payee; it only moves where the ink lands.
      </QbBanner>

      {flash ? (
        <QbBanner variant="ok" title={flash}>
          The new alignment applies to the next cheque printed. Cheques
          already printed are unchanged.
        </QbBanner>
      ) : null}

      {rows.length === 0 ? (
        <QbBanner variant="warn" title="No cheque stock is set up">
          Add a cheque template before writing cheques.
        </QbBanner>
      ) : (
        rows.map((r) => <TemplateRow key={r.id} row={r} onSaved={setFlash} />)
      )}
    </div>
  );
}
