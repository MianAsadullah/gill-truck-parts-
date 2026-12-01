"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AccountType, AccountSubType } from "@prisma/client";
import {
  createAccount,
  updateAccount,
  setAccountActive,
  deleteAccount,
} from "@/server/actions/accounts";
import { formatAccounting, formatMoney } from "@/lib/money";
import {
  SUBTYPES_FOR,
  LEADING_DIGIT,
  TYPE_BLOCK_LABEL,
  engineRoleOf,
  lockedFields,
  editRefusals,
  deactivationRefusals,
  deletionRefusals,
  type AccountFacts,
} from "@/lib/coa-rules";
import {
  QbWindow,
  QbButton,
  QbField,
  QbInput,
  QbBanner,
  QbEmpty,
} from "@/components/qb/Ui";
import { QbModal } from "@/components/qb/Modal";
import { IconLedger } from "@/components/qb/icons";

/**
 * The chart of accounts, and the screen that maintains it.
 *
 * Every refusal is computed here as well as on the server, so a button that
 * cannot work is disabled with the reason next to it rather than failing on
 * click. The rules themselves are imported from `coa-rules.ts` — the same
 * module the server action uses — so there is one definition and not a
 * client copy that drifts.
 *
 * The one thing the client cannot know is whether some *other* document
 * still names an account; those counts are passed down from the page for
 * exactly that reason, rather than being guessed at or left to a failed
 * submit.
 */

export interface CoaRow {
  id: string;
  number: string;
  name: string;
  type: AccountType;
  subType: AccountSubType;
  description: string | null;
  isActive: boolean;
  isSystem: boolean;
  balance: number;
  journalLineCount: number;
  childCount: number;
  /** Rows elsewhere that name this account. Computed server-side. */
  references: { label: string; count: number }[];
}

const TYPE_ORDER: AccountType[] = [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "INCOME",
  "COST_OF_GOODS_SOLD",
  "EXPENSE",
  "OTHER_INCOME",
  "OTHER_EXPENSE",
];

const TYPE_LABELS: Record<AccountType, string> = {
  ASSET: "Assets",
  LIABILITY: "Liabilities",
  EQUITY: "Equity",
  INCOME: "Income",
  COST_OF_GOODS_SOLD: "Cost of Goods Sold",
  EXPENSE: "Expense",
  OTHER_INCOME: "Other Income",
  OTHER_EXPENSE: "Other Expense",
};

const DEBIT_NORMAL: AccountType[] = ["ASSET", "COST_OF_GOODS_SOLD", "EXPENSE", "OTHER_EXPENSE"];
const pretty = (s: string) => s.replace(/_/g, " ").toLowerCase();

const factsOf = (r: CoaRow): AccountFacts => ({
  journalLineCount: r.journalLineCount,
  balance: r.balance,
  references: r.references,
  childCount: r.childCount,
});

export function ChartOfAccountsTable({
  rows,
  canEdit,
}: {
  rows: CoaRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<CoaRow | null>(null);
  const [deleting, setDeleting] = React.useState<CoaRow | null>(null);

  const grouped = TYPE_ORDER.map((type) => ({
    type,
    label: TYPE_LABELS[type],
    rows: rows.filter((a) => a.type === type),
  })).filter((g) => g.rows.length > 0);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string; note?: string }>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fn();
      if (!res.ok) {
        setError(res.error ?? "Nothing was changed.");
        return false;
      }
      setNote(res.note ?? null);
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = (r: CoaRow) =>
    run(async () => {
      const res = await setAccountActive({ id: r.id, isActive: !r.isActive });
      return res.ok
        ? {
            ok: true,
            note:
              "Account " +
              res.data.number +
              " is now " +
              (res.data.isActive ? "active" : "inactive") +
              ".",
          }
        : { ok: false, error: res.error };
    });

  return (
    <QbWindow
      icon={<IconLedger />}
      title="Chart of Accounts"
      subtitle={"— " + rows.length + " accounts"}
      toolbar={
        canEdit ? (
          <QbButton
            id="coa-new"
            variant="onTitle"
            size="sm"
            onClick={() => setAdding(true)}
          >
            New account
          </QbButton>
        ) : null
      }
      bodyClassName="bg-white"
    >
      {error ? (
        <div className="p-2">
          <QbBanner variant="err" title="Not changed">
            <span data-refusal="coa">{error}</span>
          </QbBanner>
        </div>
      ) : null}
      {note ? (
        <div className="p-2">
          <QbBanner variant="ok" title="Done">
            {note}
          </QbBanner>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <QbEmpty>No accounts have been set up.</QbEmpty>
      ) : (
        <table className="qb-grid">
          <thead>
            <tr>
              <th style={{ width: 111 }}>Number</th>
              <th>Account Name</th>
              <th style={{ width: 230 }}>Type</th>
              <th style={{ width: 80 }} className="text-center">Txns</th>
              <th style={{ width: 60 }} className="text-center">Side</th>
              <th style={{ width: 150 }} className="text-right">Balance</th>
              {canEdit ? <th style={{ width: 190 }} /> : null}
            </tr>
          </thead>
          <tbody>
            {grouped.map((group) => (
              <React.Fragment key={group.type}>
                <tr className="qb-group-row">
                  <td colSpan={canEdit ? 7 : 6}>{group.label}</td>
                </tr>
                {group.rows.map((account) => {
                  const role = engineRoleOf(account.number);
                  const deact = deactivationRefusals(account, factsOf(account));
                  const del = deletionRefusals(account, factsOf(account));
                  return (
                    <tr key={account.id} data-account={account.number}>
                      <td className="font-qbMono">{account.number}</td>
                      <td className={account.isActive ? "" : "text-qb-inkDisabled"}>
                        {account.name}
                        {role ? (
                          <span
                            className="text-qb-xs text-qb-blue"
                            title={"The posting engine posts " + role + " here, by this number"}
                          >
                            {" "}
                            [system]
                          </span>
                        ) : account.isSystem ? (
                          <span className="text-qb-xs text-qb-blue"> [system]</span>
                        ) : null}
                        {!account.isActive ? (
                          <span className="text-qb-xs"> (inactive)</span>
                        ) : null}
                      </td>
                      <td className="text-qb-xs text-qb-inkMuted">{pretty(account.subType)}</td>
                      <td className="text-center text-qb-inkMuted">
                        {account.journalLineCount > 0 ? (
                          <Link
                            href={"/dashboard/accounting/general-ledger?account=" + account.number}
                            className="text-qb-blue hover:underline"
                          >
                            {account.journalLineCount}
                          </Link>
                        ) : (
                          0
                        )}
                      </td>
                      <td className="text-center text-qb-xs text-qb-inkMuted">
                        {DEBIT_NORMAL.includes(account.type) ? "DR" : "CR"}
                      </td>
                      <td
                        className={
                          "qb-grid-num " + (account.balance === 0 ? "text-qb-inkDisabled" : "")
                        }
                      >
                        {formatAccounting(account.balance)}
                      </td>
                      {canEdit ? (
                        <td className="text-qb-xs">
                          <div className="flex gap-1 justify-end">
                            <button
                              type="button"
                              className="text-qb-blue hover:underline"
                              aria-label={"Edit account " + account.number}
                              onClick={() => {
                                setError(null);
                                setNote(null);
                                setEditing(account);
                              }}
                            >
                              Edit
                            </button>
                            <span className="text-qb-inkDisabled">·</span>
                            <button
                              type="button"
                              className={
                                deact.length > 0 && account.isActive
                                  ? "text-qb-inkDisabled cursor-not-allowed"
                                  : "text-qb-blue hover:underline"
                              }
                              aria-label={
                                (account.isActive ? "Deactivate" : "Reactivate") +
                                " account " +
                                account.number
                              }
                              title={account.isActive ? deact.join(" ") : undefined}
                              disabled={busy || (account.isActive && deact.length > 0)}
                              onClick={() => toggleActive(account)}
                            >
                              {account.isActive ? "Deactivate" : "Reactivate"}
                            </button>
                            {del.length === 0 ? (
                              <>
                                <span className="text-qb-inkDisabled">·</span>
                                <button
                                  type="button"
                                  className="text-qb-red hover:underline"
                                  aria-label={"Delete account " + account.number}
                                  onClick={() => {
                                    setError(null);
                                    setNote(null);
                                    setDeleting(account);
                                  }}
                                >
                                  Delete
                                </button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}

      <div className="px-2 py-2 text-qb-xs text-qb-inkMuted border-t border-qb-line">
        Balances are maintained transactionally by the posting engine. An account
        marked <strong>[system]</strong> is one the engine addresses by its literal
        number — A/R is &ldquo;1200&rdquo;, not &ldquo;whichever account is marked
        receivable&rdquo; — so its number, type and subType are fixed and it cannot
        be deactivated or deleted. An account that has been posted to can be
        renamed and deactivated but never renumbered or re-typed: both would
        restate periods that have already been reported. Delete is offered only
        for an account that has never been used.
      </div>

      {adding ? (
        <AccountDialog
          title="New account"
          busy={busy}
          onClose={() => setAdding(false)}
          onSubmit={async (v) => {
            const okd = await run(async () => {
              const res = await createAccount({
                number: v.number,
                name: v.name,
                type: v.type,
                subType: v.subType,
                description: v.description || null,
                parentId: null,
              });
              return res.ok
                ? { ok: true, note: "Added " + res.data.number + " " + res.data.name + "." }
                : { ok: false, error: res.error };
            });
            if (okd) setAdding(false);
          }}
        />
      ) : null}

      {editing ? (
        <AccountDialog
          title={"Edit " + editing.number}
          busy={busy}
          existing={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (v) => {
            const okd = await run(async () => {
              const res = await updateAccount({
                id: editing.id,
                number: v.number,
                name: v.name,
                type: v.type,
                subType: v.subType,
                description: v.description || null,
              });
              return res.ok
                ? { ok: true, note: "Changed " + res.data.number + ": " + res.data.changed.join("; ") + "." }
                : { ok: false, error: res.error };
            });
            if (okd) setEditing(null);
          }}
        />
      ) : null}

      {deleting ? (
        <DeleteDialog
          account={deleting}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async (confirmNumber) => {
            const okd = await run(async () => {
              const res = await deleteAccount({ id: deleting.id, confirmNumber });
              return res.ok
                ? { ok: true, note: "Deleted " + res.data.number + " " + res.data.name + "." }
                : { ok: false, error: res.error };
            });
            if (okd) setDeleting(null);
          }}
        />
      ) : null}
    </QbWindow>
  );
}

/* ── the add/edit dialog ───────────────────────────────────────────── */

interface DialogValues {
  number: string;
  name: string;
  type: AccountType;
  subType: AccountSubType;
  description: string;
}

function AccountDialog({
  title,
  busy,
  existing,
  onClose,
  onSubmit,
}: {
  title: string;
  busy: boolean;
  existing?: CoaRow;
  onClose: () => void;
  onSubmit: (v: DialogValues) => void | Promise<void>;
}) {
  const [v, setV] = React.useState<DialogValues>({
    number: existing?.number ?? "",
    name: existing?.name ?? "",
    type: existing?.type ?? "EXPENSE",
    subType: existing?.subType ?? "OPERATING_EXPENSE",
    description: existing?.description ?? "",
  });

  /* Keep the subType coherent when the type changes — an EXPENSE cannot
   * keep subType BANK, and silently submitting one is a refusal the user
   * did not ask for. */
  const setType = (type: AccountType) =>
    setV((prev) => ({
      ...prev,
      type,
      subType: SUBTYPES_FOR[type].includes(prev.subType)
        ? prev.subType
        : SUBTYPES_FOR[type][0],
    }));

  /*
   * `lockedFields`, not `editRefusals`. The latter answers "is this change
   * refused?", which for an unchanged field is always no — so a dialog
   * opened on A/R showed every field as editable until the user typed.
   * What the form needs is which fields can never move.
   */
  const refusals = existing ? lockedFields(existing, existing) : {};

  /*
   * ...and `editRefusals` for whether Save may be pressed, which is the
   * other question. Blocking Save on `refusals` instead disabled it
   * permanently for any account with a posting — including for a pure
   * rename, the one change that is always allowed, because the locked
   * fields are disabled and therefore never differ from what is stored.
   */
  const proposed = existing
    ? editRefusals(existing, { number: v.number, type: v.type, subType: v.subType }, existing)
    : {};

  const shapeOk = /^[0-9]{4}$/.test(v.number.trim());
  const blockOk = shapeOk && v.number.trim()[0] === LEADING_DIGIT[v.type];
  const blocked =
    busy ||
    !shapeOk ||
    !blockOk ||
    v.name.trim().length < 3 ||
    Boolean(proposed.number || proposed.type || proposed.subType);

  return (
    <QbModal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <QbButton onClick={onClose}>Cancel</QbButton>
          <QbButton
            id="coa-save"
            variant="primary"
            disabled={blocked}
            onClick={() => onSubmit(v)}
          >
            {busy ? "Working…" : existing ? "Save" : "Add the account"}
          </QbButton>
        </>
      }
    >
      <div className="space-y-2">
        <QbField label="Number" labelWidth={110}>
          <QbInput
            id="coa-number"
            aria-label="Account number"
            value={v.number}
            disabled={Boolean(refusals.number)}
            onChange={(e) => setV({ ...v, number: e.target.value })}
            className="w-[110px] font-qbMono"
          />
        </QbField>
        {refusals.number ? (
          <QbBanner variant="err" title="The number is fixed">
            <span data-refusal="number">{refusals.number}</span>
          </QbBanner>
        ) : shapeOk && !blockOk ? (
          <QbBanner variant="warn" title="Wrong block for this type">
            <span data-refusal="block">
              A {pretty(v.type)} account belongs in {TYPE_BLOCK_LABEL[v.type]}. Reports
              group by the block, and the test suites read an account&apos;s normal
              balance side from its first digit.
            </span>
          </QbBanner>
        ) : null}

        <QbField label="Name" labelWidth={110}>
          <QbInput
            id="coa-name"
            aria-label="Account name"
            value={v.name}
            onChange={(e) => setV({ ...v, name: e.target.value })}
            className="w-[320px]"
          />
        </QbField>

        <QbField label="Type" labelWidth={110}>
          <select
            id="coa-type"
            aria-label="Account type"
            className="qb-select w-[240px]"
            value={v.type}
            disabled={Boolean(refusals.type)}
            onChange={(e) => setType(e.target.value as AccountType)}
          >
            {TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]} ({TYPE_BLOCK_LABEL[t]})
              </option>
            ))}
          </select>
        </QbField>
        {refusals.type ? (
          <QbBanner variant="err" title="The type is fixed">
            <span data-refusal="type">{refusals.type}</span>
          </QbBanner>
        ) : null}

        <QbField label="Kind" labelWidth={110}>
          <select
            id="coa-subtype"
            aria-label="Account subtype"
            className="qb-select w-[240px]"
            value={v.subType}
            disabled={Boolean(refusals.subType)}
            onChange={(e) => setV({ ...v, subType: e.target.value as AccountSubType })}
          >
            {SUBTYPES_FOR[v.type].map((s) => (
              <option key={s} value={s}>
                {pretty(s)}
              </option>
            ))}
          </select>
        </QbField>
        {refusals.subType ? (
          <QbBanner variant="err" title="The kind is fixed">
            <span data-refusal="subtype">{refusals.subType}</span>
          </QbBanner>
        ) : null}

        <QbField label="Description" labelWidth={110}>
          <QbInput
            id="coa-description"
            aria-label="Account description"
            value={v.description}
            onChange={(e) => setV({ ...v, description: e.target.value })}
            className="w-[380px]"
          />
        </QbField>

        {existing && existing.journalLineCount > 0 ? (
          <div className="text-[11px] text-qb-inkMuted">
            This account has {existing.journalLineCount} posting(s) against it, so its
            number, type and kind are fixed. The name and description can always be
            changed — renaming an account does not restate anything.
          </div>
        ) : null}
      </div>
    </QbModal>
  );
}

/* ── delete confirmation ───────────────────────────────────────────── */

function DeleteDialog({
  account,
  busy,
  onClose,
  onConfirm,
}: {
  account: CoaRow;
  busy: boolean;
  onClose: () => void;
  onConfirm: (confirmNumber: string) => void | Promise<void>;
}) {
  const [typed, setTyped] = React.useState("");
  return (
    <QbModal
      open
      title={"Delete " + account.number + " " + account.name}
      onClose={onClose}
      footer={
        <>
          <QbButton onClick={onClose}>Cancel</QbButton>
          <QbButton
            id="coa-delete-confirm"
            variant="primary"
            disabled={busy || typed.trim() !== account.number}
            onClick={() => onConfirm(typed.trim())}
          >
            Delete it
          </QbButton>
        </>
      }
    >
      <div className="space-y-2">
        <QbBanner variant="warn" title="Only an account that has never been used">
          {account.number} has no postings against it and a balance of{" "}
          {formatMoney(account.balance)}, so deleting it removes a line from a list
          and nothing else. An account that has ever been posted to is deactivated
          instead — the ledger is append-only, and deleting it would leave journal
          lines pointing at nothing.
        </QbBanner>
        <QbField label={"Type " + account.number} labelWidth={110}>
          <QbInput
            id="coa-delete-confirm-number"
            aria-label="Confirm account number"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="w-[110px] font-qbMono"
          />
        </QbField>
        <div className="text-[11px] text-qb-inkMuted">
          Typed rather than clicked, so a stray click on the wrong row cannot do it.
        </div>
      </div>
    </QbModal>
  );
}
