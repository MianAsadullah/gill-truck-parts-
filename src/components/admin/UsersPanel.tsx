"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createUser, updateUser, resetCredentials } from "@/server/actions/admin";
import { roleCodes } from "@/lib/validation/admin";
import {
  QbButton, QbField, QbInput, QbSelect, QbCheckbox, QbBanner, QbPill,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconUser, IconPlusCircle } from "@/components/qb/icons";
import { cn } from "@/lib/cn";

export interface UserRow {
  id: string;
  employeeCode: string;
  email: string;
  fullName: string;
  roleCode: string;
  roleName: string;
  isActive: boolean;
  hasOverrideCode: boolean;
  lastLoginAt: string | null;
  isSelf: boolean;
}

/**
 * Users.
 *
 * A password is never shown, only set. An override code is never shown
 * either — the list says whether one exists, which is all anybody needs
 * to know from a screen.
 */
export function UsersPanel({
  users,
  rolesThatApprove,
}: {
  users: UserRow[];
  /** Role codes that can actually use an override code. */
  rolesThatApprove: string[];
}) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [flash, setFlash] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<UserRow | null>(null);
  const [resetting, setResetting] = React.useState<UserRow | null>(null);
  const [adding, setAdding] = React.useState(false);

  // edit form
  const [eName, setEName] = React.useState("");
  const [eCode, setECode] = React.useState("");
  const [eRole, setERole] = React.useState("COUNTER_SALES");
  const [eActive, setEActive] = React.useState(true);

  // new user form
  const [nName, setNName] = React.useState("");
  const [nCode, setNCode] = React.useState("");
  const [nEmail, setNEmail] = React.useState("");
  const [nRole, setNRole] = React.useState("COUNTER_SALES");
  const [nPass, setNPass] = React.useState("");
  const [nOverride, setNOverride] = React.useState("");

  // reset form
  const [rPass, setRPass] = React.useState("");
  const [rOverride, setROverride] = React.useState("");

  const openEdit = (u: UserRow) => {
    setEditing(u); setEName(u.fullName); setECode(u.employeeCode);
    setERole(u.roleCode); setEActive(u.isActive); setError(null);
  };

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) => {
    setBusy(true); setError(null);
    try {
      const res = await fn();
      if (!res.ok) { setError(res.error ?? "That did not work."); return false; }
      setFlash(msg);
      router.refresh();
      return true;
    } finally { setBusy(false); }
  };

  return (
    <div className="p-2 space-y-2">
      {flash ? <QbBanner variant="ok" title={flash} /> : null}

      <div className="flex items-center gap-2">
        <QbButton size="sm" onClick={() => { setAdding(true); setError(null); }}>
          <IconPlusCircle /> Add a user
        </QbButton>
        <span className="text-qb-xs text-qb-inkMuted">
          Deactivating someone ends their sessions immediately. So does
          changing their password.
        </span>
      </div>

      <table className="qb-grid min-w-[1360px]">
        <thead>
          <tr>
            <th style={{ width: 110 }}>Initials</th>
            <th style={{ width: 168 }}>Sign-in</th>
            <th>Name</th>
            <th style={{ width: 196 }}>Role</th>
            <th style={{ width: 150 }} className="text-center">Override code</th>
            <th style={{ width: 152 }}>Last signed in</th>
            <th style={{ width: 130 }}>Status</th>
            <th style={{ width: 210 }} />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={cn(!u.isActive && "text-qb-inkDisabled")}>
              <td className="font-qbMono font-bold">{u.employeeCode}</td>
              <td className="font-qbMono text-qb-xs">{u.email}</td>
              <td className="truncate">
                {u.fullName}
                {u.isSelf ? <span className="text-qb-xs text-qb-inkMuted"> (you)</span> : null}
              </td>
              <td>{u.roleName}</td>
              <td className="text-center text-qb-xs">
                {u.hasOverrideCode ? (
                  <span className="text-qb-green font-bold">set</span>
                ) : rolesThatApprove.includes(u.roleCode) ? (
                  <span className="text-qb-amber">none</span>
                ) : (
                  <span className="text-qb-inkMuted">n/a</span>
                )}
              </td>
              <td className="font-qbMono text-qb-xs">
                {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString("en-US") : "never"}
              </td>
              <td><QbPill status={u.isActive ? "ACTIVE" : "INACTIVE"} /></td>
              <td>
                <div className="flex gap-2">
                  <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                    onClick={() => openEdit(u)}>edit</button>
                  <button type="button" className="text-qb-xs text-qb-blue hover:underline"
                    onClick={() => { setResetting(u); setRPass(""); setROverride(""); setError(null); }}>
                    reset password
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── add ───────────────────────────────────────────────────── */}
      <QbModal
        open={adding} title="Add a user" onClose={() => setAdding(false)} width={660}
        footer={
          <>
            <QbButton onClick={() => setAdding(false)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy}
              onClick={async () => {
                const okay = await run(() => createUser({
                  employeeCode: nCode, email: nEmail, fullName: nName,
                  roleCode: nRole as (typeof roleCodes)[number],
                  password: nPass, overrideCode: nOverride || null,
                }), "Added " + nName + ".");
                if (okay) {
                  setAdding(false);
                  setNName(""); setNCode(""); setNEmail(""); setNPass(""); setNOverride("");
                }
              }}>
              {busy ? "Adding…" : "Add user"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not added">{error}</QbBanner> : null}
        <div className="space-y-1 mt-2">
          <QbField label="Name" labelWidth={160} required>
            <QbInput value={nName} onChange={(e) => setNName(e.target.value)}
              className="max-w-[340px]" aria-label="New user name" autoFocus />
          </QbField>
          <QbField label="Initials" labelWidth={160} required>
            <QbInput value={nCode} onChange={(e) => setNCode(e.target.value)}
              className="max-w-[140px] font-qbMono" aria-label="New user initials" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">prints in the Rep column</span>
          </QbField>
          <QbField label="Sign-in name" labelWidth={160} required>
            <QbInput value={nEmail} onChange={(e) => setNEmail(e.target.value)}
              className="max-w-[300px] font-qbMono" aria-label="New user sign-in" />
          </QbField>
          <QbField label="Role" labelWidth={160} required>
            <QbSelect value={nRole} onChange={(e) => setNRole(e.target.value)}
              className="max-w-[280px]" aria-label="New user role">
              {roleCodes.map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
            </QbSelect>
          </QbField>
          <QbField label="Password" labelWidth={160} required>
            <QbInput type="password" value={nPass} onChange={(e) => setNPass(e.target.value)}
              className="max-w-[300px]" aria-label="New user password" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">10 characters or more</span>
          </QbField>
          {rolesThatApprove.includes(nRole) ? (
            <QbField label="Override code" labelWidth={160}>
              <QbInput value={nOverride} onChange={(e) => setNOverride(e.target.value)}
                className="max-w-[160px] font-qbMono" placeholder="4–8 digits"
                aria-label="New user override code" />
              <span className="text-qb-xs text-qb-inkMuted ml-3">
                typed at the counter to approve a below-minimum price
              </span>
            </QbField>
          ) : (
            <div className="pl-[160px] text-qb-xs text-qb-inkMuted">
              A {nRole.replace(/_/g, " ")} cannot approve below-minimum
              pricing, so no override code applies.
            </div>
          )}
        </div>
      </QbModal>

      {/* ── edit ──────────────────────────────────────────────────── */}
      <QbModal
        open={editing !== null} title={"Edit " + (editing?.fullName ?? "")}
        onClose={() => setEditing(null)} width={620}
        footer={
          <>
            <QbButton onClick={() => setEditing(null)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy}
              onClick={async () => {
                if (!editing) return;
                const okay = await run(() => updateUser({
                  userId: editing.id, fullName: eName, employeeCode: eCode,
                  roleCode: eRole as (typeof roleCodes)[number], isActive: eActive,
                }), "Updated " + eName + ".");
                if (okay) setEditing(null);
              }}>
              {busy ? "Saving…" : "Save"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not saved">{error}</QbBanner> : null}
        <div className="space-y-1 mt-2">
          <QbField label="Name" labelWidth={140} required>
            <QbInput value={eName} onChange={(e) => setEName(e.target.value)}
              className="max-w-[340px]" aria-label="Edit user name" />
          </QbField>
          <QbField label="Initials" labelWidth={140} required>
            <QbInput value={eCode} onChange={(e) => setECode(e.target.value)}
              className="max-w-[140px] font-qbMono" aria-label="Edit user initials" />
          </QbField>
          <QbField label="Role" labelWidth={140} required>
            <QbSelect value={eRole} onChange={(e) => setERole(e.target.value)}
              className="max-w-[280px]" aria-label="Edit user role">
              {roleCodes.map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
            </QbSelect>
          </QbField>
          <QbField label="Active" labelWidth={140}>
            <QbCheckbox checked={eActive} onChange={(e) => setEActive(e.target.checked)}
              disabled={editing?.isSelf} aria-label="User is active" />
            <span className="text-qb-xs text-qb-inkMuted ml-3">
              {editing?.isSelf
                ? "You cannot deactivate the account you are signed in with."
                : "Deactivating ends their sessions immediately."}
            </span>
          </QbField>
        </div>
        {editing?.roleCode === "ADMIN" && eRole !== "ADMIN" ? (
          <div className="mt-3">
            <QbBanner variant="warn" title="Removing an administrator">
              If this is the last active administrator the change will be
              refused — otherwise there would be nobody left who could undo it.
            </QbBanner>
          </div>
        ) : null}
      </QbModal>

      {/* ── reset ─────────────────────────────────────────────────── */}
      <QbModal
        open={resetting !== null} title={"Reset credentials for " + (resetting?.fullName ?? "")}
        onClose={() => setResetting(null)} width={640}
        footer={
          <>
            <QbButton onClick={() => setResetting(null)}>Cancel</QbButton>
            <QbButton variant="primary" disabled={busy || (!rPass && !rOverride)}
              onClick={async () => {
                if (!resetting) return;
                const okay = await run(() => resetCredentials({
                  userId: resetting.id, password: rPass, overrideCode: rOverride,
                }), "Reset credentials for " + resetting.fullName + ".");
                if (okay) setResetting(null);
              }}>
              {busy ? "Saving…" : "Set"}
            </QbButton>
          </>
        }
      >
        {error ? <QbBanner variant="err" title="Not changed">{error}</QbBanner> : null}
        <QbBanner variant="warn" title="Neither is ever shown back">
          Both are hashed. Setting a new password ends every session that
          person has open — which is the point if the old one leaked.
        </QbBanner>
        <div className="space-y-1 mt-3">
          <QbField label="New password" labelWidth={160}>
            <QbInput type="password" value={rPass} onChange={(e) => setRPass(e.target.value)}
              className="max-w-[300px]" placeholder="leave blank to keep"
              aria-label="New password" />
          </QbField>
          {resetting && rolesThatApprove.includes(resetting.roleCode) ? (
            <QbField label="Override code" labelWidth={160}>
              <QbInput value={rOverride} onChange={(e) => setROverride(e.target.value)}
                className="max-w-[200px] font-qbMono"
                placeholder='blank to keep, "clear" to remove'
                aria-label="New override code" />
            </QbField>
          ) : (
            <div className="pl-[160px] text-qb-xs text-qb-inkMuted">
              This role cannot approve below-minimum pricing, so no override
              code applies.
            </div>
          )}
        </div>
      </QbModal>
    </div>
  );
}
