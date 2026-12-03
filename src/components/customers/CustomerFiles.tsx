"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { saveCustomerNotes } from "@/server/actions/customer-notes";
import { QbButton, QbBanner, QbFieldset, QbInput, QbEmpty } from "@/components/qb/Ui";

interface FileRow {
  id: string;
  fileName: string;
  size: string;
  note: string | null;
  uploadedBy: string;
  uploadedOn: string;
}

export function CustomerFiles({
  customerId,
  initialNotes,
  files,
  canEdit,
  canDelete,
}: {
  customerId: string;
  initialNotes: string;
  files: FileRow[];
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [notes, setNotes] = React.useState(initialNotes);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [armed, setArmed] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  async function saveNotes() {
    setBusy(true); setError(null); setSaved(false);
    const res = await saveCustomerNotes(customerId, notes);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setSaved(true);
    router.refresh();
  }

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) { setError("Choose a file to attach."); return; }
    setBusy(true); setError(null);
    const body = new FormData();
    body.append("file", file);
    body.append("note", note);
    try {
      const res = await fetch("/api/customers/" + customerId + "/attachments", { method: "POST", body });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? "The file could not be attached.");
        return;
      }
      if (fileRef.current) fileRef.current.value = "";
      setNote("");
      router.refresh();
    } catch {
      setError("The upload did not reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (armed !== id) { setArmed(id); return; }
    setArmed(null); setBusy(true); setError(null);
    try {
      const res = await fetch("/api/customers/attachments/" + id, { method: "DELETE" });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? "The file could not be removed.");
        return;
      }
      router.refresh();
    } catch {
      setError("The request did not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-3 space-y-3 max-w-[860px]">
      {error ? <QbBanner variant="err" title="Problem">{error}</QbBanner> : null}

      <QbFieldset legend="Notes">
        <textarea
          className="qb-input w-full min-h-[120px]"
          value={notes}
          readOnly={!canEdit}
          maxLength={4000}
          aria-label="Customer notes"
          onChange={(e) => { setNotes(e.target.value); setSaved(false); }}
        />
        {canEdit ? (
          <div className="flex items-center justify-end gap-2 pt-1">
            {saved ? <span className="text-qb-xs text-qb-inkMuted">Saved</span> : null}
            <QbButton variant="primary" disabled={busy || notes === initialNotes} onClick={saveNotes}>Save notes</QbButton>
          </div>
        ) : null}
      </QbFieldset>

      <QbFieldset legend={"Files (" + files.length + ")"}>
        {files.length === 0 ? (
          <QbEmpty>No files are attached to this customer.</QbEmpty>
        ) : (
          <table className="qb-table w-full">
            <thead>
              <tr><th className="text-left">File</th><th className="text-left">Note</th><th className="text-right">Size</th><th className="text-left">Added</th><th /></tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id}>
                  <td>
                    <a href={"/api/customers/attachments/" + f.id} target="_blank" rel="noreferrer" className="text-qb-blue hover:underline">{f.fileName}</a>
                  </td>
                  <td>{f.note ?? ""}</td>
                  <td className="text-right font-qbMono">{f.size}</td>
                  <td>{f.uploadedOn} by {f.uploadedBy}</td>
                  <td className="text-right whitespace-nowrap">
                    <a href={"/api/customers/attachments/" + f.id + "?download=1"} className="qb-btn qb-btn-sm">Download</a>
                    {canDelete ? (
                      <button type="button" className="qb-btn qb-btn-sm ml-1" disabled={busy} onClick={() => remove(f.id)}>
                        {armed === f.id ? "Click again to remove" : "Remove"}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {canEdit ? (
          <div className="flex flex-wrap items-end gap-2 pt-3">
            <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/gif,image/webp" aria-label="File to attach" />
            <label className="text-qb-xs flex flex-col">
              Note (optional)
              <QbInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </label>
            <QbButton disabled={busy} onClick={upload}>{busy ? "Working…" : "Attach file"}</QbButton>
            <span className="text-qb-xs text-qb-inkMuted">PDF or image, up to 4 MB.</span>
          </div>
        ) : null}
      </QbFieldset>
    </div>
  );
}
