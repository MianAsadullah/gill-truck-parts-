"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveBill } from "@/server/actions/bills";
import { saveCheque } from "@/server/actions/cheques";
import { getVendorPanel } from "@/server/actions/vendor-panel";
import type { VendorPanelData } from "@/lib/vendor-bills";
import { extend, formatMoney, round2, sumMoney } from "@/lib/money";
import { cn } from "@/lib/cn";
import { QbBanner } from "@/components/qb/Ui";
import { BillIcon } from "@/components/purchasing/bill-icons";
import { VendorPanel } from "@/components/purchasing/VendorPanel";
import { btnPlain, btnPrimary, control, fieldLabel, money } from "@/components/purchasing/bills-kit";

/**
 * Enter Bill, the first tab of Vendor Bills & Payments.
 *
 * One grid holds three kinds of line, the way the paperwork arrives:
 *
 *   receipt lines  copied from the item receipt chosen in "Receive / Bill
 *                  Against". Quantity and cost are locked: that stock is
 *                  already on the books. Only their tax can be set.
 *   item lines     stock that came with the bill and no receipt (Add Items,
 *                  Scan Barcode). Posting brings it into inventory.
 *   expense lines  freight, shop supplies, rent (Add Expense).
 *
 * Save as Draft keeps everything without posting. Save Bill, Pay Bill and
 * Print Cheque all post first, then go where their names say.
 */

/* ── types passed in from the page ─────────────────────────────────── */

export interface UnbilledReceipt {
  id: string;
  receiptNo: string;
  receivedDate: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  total: number;
  lines: {
    id: string;
    sku: string | null;
    productId: string | null;
    description: string;
    quantity: number;
    unitOfMeasure: string | null;
    unitCost: number;
    amount: number;
  }[];
}

export interface AccountOption {
  id: string;
  number: string;
  name: string;
}

export interface BillVendorOption {
  id: string;
  vendorNo: string;
  companyName: string;
  termsId: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
}

export interface BillTermsOption {
  id: string;
  name: string;
  netDays: number;
}

export interface TaxOption {
  id: string;
  code: string;
  name: string;
  rate: number;
  recoverable: boolean;
}

export interface ChequeBookOption {
  id: string;
  name: string;
}

export interface DraftBill {
  id: string;
  vendorId: string;
  billNo: string;
  billDate: string;
  dueDate: string | null;
  termsId: string | null;
  memo: string | null;
  notes: string | null;
  receiptId: string | null;
  /** Receipt shown with a draft even though it is no longer "waiting". */
  receipt: UnbilledReceipt | null;
  lines: {
    kind: "RECEIPT" | "ITEM" | "EXPENSE";
    receiptLineId: string | null;
    productId: string | null;
    sku: string | null;
    accountId: string | null;
    description: string;
    quantity: number;
    unitOfMeasure: string | null;
    unitCost: number;
    taxCodeId: string | null;
  }[];
  attachments: { id: string; fileName: string; sizeBytes: number }[];
}

/* ── local line state ──────────────────────────────────────────────── */

interface Line {
  key: string;
  kind: "RECEIPT" | "ITEM" | "EXPENSE";
  receiptLineId: string | null;
  productId: string | null;
  sku: string | null;
  accountId: string;
  description: string;
  quantity: string;
  unitOfMeasure: string;
  unitCost: string;
  taxCodeId: string;
}

interface SearchItem {
  id: string;
  sku: string;
  description: string;
  unitOfMeasure: string;
  barcode: string | null;
  quantityOnHand: number;
  type: string;
  lastCost?: number;
  averageCost?: number;
}

type AfterSave = "draft" | "list" | "pay" | "cheque";

const asNumber = (raw: string): number => {
  if (raw.trim() === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

let keySeq = 0;
function newKey(): string {
  keySeq += 1;
  return "ln-" + Date.now().toString(36) + "-" + keySeq;
}

function uomLabel(u: string | null | undefined): string {
  if (!u) return "Each";
  const up = u.toUpperCase();
  if (up === "EA" || up === "EACH") return "Each";
  return u;
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + days);
  return (
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")
  );
}

function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

function blankExpense(taxCodeId = ""): Line {
  return {
    key: newKey(),
    kind: "EXPENSE",
    receiptLineId: null,
    productId: null,
    sku: null,
    accountId: "",
    description: "",
    quantity: "1",
    unitOfMeasure: "Each",
    unitCost: "",
    taxCodeId,
  };
}

function receiptLines(r: UnbilledReceipt, taxFor: (id: string) => string = () => ""): Line[] {
  return r.lines.map((l) => ({
    key: "rl-" + l.id,
    kind: "RECEIPT" as const,
    receiptLineId: l.id,
    productId: l.productId,
    sku: l.sku,
    accountId: "",
    description: l.description,
    quantity: String(l.quantity),
    unitOfMeasure: uomLabel(l.unitOfMeasure),
    unitCost: l.unitCost.toFixed(2),
    taxCodeId: taxFor(l.id),
  }));
}

/** "Freight In" -> "FREIGHT"; nothing chosen -> "EXPENSE". */
function expenseCode(account: AccountOption | undefined): string {
  if (!account) return "EXPENSE";
  const word = account.name.split(/[\s&/-]+/)[0] ?? account.number;
  return word.toUpperCase().slice(0, 10);
}

/* ── component ─────────────────────────────────────────────────────── */

export function BillForm({
  vendors,
  expenseAccounts,
  inventoryAccountLabel,
  terms,
  taxCodes,
  unbilledReceipts,
  chequeBooks,
  preselectedReceiptId,
  preselectedVendorId,
  draft,
  canPay,
  canCheque,
  canCredit,
  currency,
  today,
  tiles,
  tabs,
}: {
  vendors: BillVendorOption[];
  expenseAccounts: AccountOption[];
  inventoryAccountLabel: string;
  terms: BillTermsOption[];
  taxCodes: TaxOption[];
  unbilledReceipts: UnbilledReceipt[];
  chequeBooks: ChequeBookOption[];
  preselectedReceiptId: string | null;
  preselectedVendorId: string | null;
  draft: DraftBill | null;
  canPay: boolean;
  canCheque: boolean;
  canCredit: boolean;
  currency: string;
  /** yyyy-mm-dd on the server, so both renders agree. */
  today: string;
  tiles: React.ReactNode;
  tabs: React.ReactNode;
}) {
  const router = useRouter();

  // A draft's own receipt is not "waiting" any more, but it must be choosable.
  const receipts = React.useMemo(() => {
    const list = [...unbilledReceipts];
    if (draft?.receipt && !list.some((r) => r.id === draft.receipt!.id)) list.unshift(draft.receipt);
    return list;
  }, [unbilledReceipts, draft]);

  const preReceipt = receipts.find((r) => r.id === (draft?.receiptId ?? preselectedReceiptId)) ?? null;
  const initialVendorId = draft?.vendorId ?? preReceipt?.vendorId ?? preselectedVendorId ?? "";
  const initialVendor = vendors.find((v) => v.id === initialVendorId) ?? null;

  const [draftId, setDraftId] = React.useState<string | null>(draft?.id ?? null);
  const [receiptId, setReceiptId] = React.useState(preReceipt?.id ?? "");
  const [vendorId, setVendorId] = React.useState(initialVendorId);
  const [billNo, setBillNo] = React.useState(draft?.billNo ?? "");
  const [billDate, setBillDate] = React.useState(draft?.billDate ?? today);
  const [dueDate, setDueDate] = React.useState(draft?.dueDate ?? "");
  const [dueTouched, setDueTouched] = React.useState(!!draft?.dueDate);
  const [termsId, setTermsId] = React.useState(draft?.termsId ?? initialVendor?.termsId ?? "");
  const [memo, setMemo] = React.useState(draft?.memo ?? "");
  const [notes, setNotes] = React.useState(draft?.notes ?? "");
  const [poFilter, setPoFilter] = React.useState("");

  const [lines, setLines] = React.useState<Line[]>(() => {
    if (draft) {
      const own: Line[] = draft.lines
        .filter((l) => l.kind !== "RECEIPT")
        .map((l) => ({
          key: newKey(),
          kind: l.kind,
          receiptLineId: null,
          productId: l.productId,
          sku: l.sku,
          accountId: l.accountId ?? "",
          description: l.description,
          quantity: String(l.quantity),
          unitOfMeasure: uomLabel(l.unitOfMeasure),
          unitCost: l.unitCost.toFixed(2),
          taxCodeId: l.taxCodeId ?? "",
        }));
      const taxByReceiptLine = new Map(
        draft.lines.filter((l) => l.kind === "RECEIPT").map((l) => [l.receiptLineId, l.taxCodeId ?? ""]),
      );
      const rl = preReceipt ? receiptLines(preReceipt, (id) => taxByReceiptLine.get(id) ?? "") : [];
      const all = [...rl, ...own];
      return all.length ? all : [blankExpense()];
    }
    return preReceipt ? receiptLines(preReceipt) : [blankExpense()];
  });
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  const [existingFiles, setExistingFiles] = React.useState(draft?.attachments ?? []);
  const [pendingFiles, setPendingFiles] = React.useState<File[]>([]);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState<AfterSave | null>(null);

  const [panel, setPanel] = React.useState<VendorPanelData | null>(null);
  const [panelLoading, setPanelLoading] = React.useState(false);

  // item search / barcode
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [pickerQuery, setPickerQuery] = React.useState("");
  const [pickerResults, setPickerResults] = React.useState<SearchItem[]>([]);
  const [pickerBusy, setPickerBusy] = React.useState(false);
  const [scanOpen, setScanOpen] = React.useState(false);
  const [scanValue, setScanValue] = React.useState("");
  const scanRef = React.useRef<HTMLInputElement>(null);

  const receipt = receipts.find((r) => r.id === receiptId) ?? null;
  const vendor = vendors.find((v) => v.id === vendorId) ?? null;
  const accountById = React.useMemo(() => new Map(expenseAccounts.map((a) => [a.id, a])), [expenseAccounts]);
  const taxById = React.useMemo(() => new Map(taxCodes.map((t) => [t.id, t])), [taxCodes]);

  const receiptChoices = receipts.filter(
    (r) =>
      (!vendorId || r.vendorId === vendorId) &&
      (!poFilter.trim() || r.poNumber.toLowerCase().includes(poFilter.trim().toLowerCase())),
  );

  // Due date follows bill date and terms until someone types one.
  React.useEffect(() => {
    if (dueTouched) return;
    const t = terms.find((x) => x.id === termsId);
    setDueDate(t ? addDays(billDate, t.netDays) : billDate);
  }, [billDate, termsId, terms, dueTouched]);

  // Vendor Details is read when the vendor is picked.
  React.useEffect(() => {
    if (!vendorId) {
      setPanel(null);
      return;
    }
    let stale = false;
    setPanelLoading(true);
    getVendorPanel(vendorId)
      .then((data) => {
        if (!stale) setPanel(data);
      })
      .catch(() => {
        if (!stale) setPanel(null);
      })
      .finally(() => {
        if (!stale) setPanelLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [vendorId]);

  // Item search, debounced.
  React.useEffect(() => {
    if (!pickerOpen) return;
    const q = pickerQuery.trim();
    let stale = false;
    const t = setTimeout(async () => {
      setPickerBusy(true);
      try {
        const res = await fetch(
          "/api/items/search?type=INVENTORY&q=" + encodeURIComponent(q),
          { cache: "no-store" },
        );
        const data = (await res.json()) as { items?: SearchItem[]; error?: string };
        if (!stale) setPickerResults(data.items ?? []);
      } catch {
        if (!stale) setPickerResults([]);
      } finally {
        if (!stale) setPickerBusy(false);
      }
    }, 220);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [pickerOpen, pickerQuery]);

  React.useEffect(() => {
    if (scanOpen) scanRef.current?.focus();
  }, [scanOpen]);

  /* ── line helpers ───────────────────────────────────────────────── */

  const lastTax = React.useMemo(() => {
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].taxCodeId) return lines[i].taxCodeId;
    return "";
  }, [lines]);

  function patchLine(key: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLines(keys: Set<string>) {
    setLines((prev) => {
      const next = prev.filter((l) => l.kind === "RECEIPT" || !keys.has(l.key));
      return next.length ? next : [blankExpense()];
    });
    setSelected(new Set());
  }

  function dropBlankOwn(prev: Line[]): Line[] {
    return prev.filter(
      (l) => l.kind !== "EXPENSE" || l.description.trim() !== "" || asNumber(l.unitCost) !== 0 || l.accountId,
    );
  }

  function addItem(item: SearchItem) {
    setLines((prev) => {
      const existing = prev.find((l) => l.kind === "ITEM" && l.productId === item.id);
      if (existing) {
        return prev.map((l) =>
          l.key === existing.key ? { ...l, quantity: String(asNumber(l.quantity) + 1) } : l,
        );
      }
      const cost = item.lastCost ?? item.averageCost;
      return [
        ...dropBlankOwn(prev),
        {
          key: newKey(),
          kind: "ITEM" as const,
          receiptLineId: null,
          productId: item.id,
          sku: item.sku,
          accountId: "",
          description: item.description,
          quantity: "1",
          unitOfMeasure: uomLabel(item.unitOfMeasure),
          unitCost: cost !== undefined && cost > 0 ? cost.toFixed(2) : "",
          taxCodeId: lastTax,
        },
      ];
    });
  }

  async function scan(code: string) {
    const c = code.trim();
    if (!c) return;
    setError(null);
    try {
      const res = await fetch("/api/items/search?type=INVENTORY&q=" + encodeURIComponent(c), {
        cache: "no-store",
      });
      const data = (await res.json()) as { items?: SearchItem[] };
      const items = data.items ?? [];
      const hit =
        items.find((i) => i.barcode === c) ??
        items.find((i) => i.sku.toUpperCase() === c.toUpperCase()) ??
        (items.length === 1 ? items[0] : undefined);
      if (!hit) {
        setError("No stocked item has the barcode or part number " + c + ".");
        return;
      }
      addItem(hit);
      setScanValue("");
    } catch {
      setError("The barcode could not be looked up. Check the connection and scan again.");
    }
  }

  function chooseVendor(id: string) {
    setVendorId(id);
    const v = vendors.find((x) => x.id === id);
    if (v?.termsId) setTermsId(v.termsId);
    if (receipt && receipt.vendorId !== id) chooseReceipt("");
  }

  function chooseReceipt(id: string) {
    const r = receipts.find((x) => x.id === id) ?? null;
    setReceiptId(id);
    setLines((prev) => {
      const own = prev.filter((l) => l.kind !== "RECEIPT");
      const ownKept = r ? dropBlankOwn(own) : own;
      const next = [...(r ? receiptLines(r, () => lastTax) : []), ...ownKept];
      return next.length ? next : [blankExpense()];
    });
    if (r && r.vendorId !== vendorId) {
      setVendorId(r.vendorId);
      const v = vendors.find((x) => x.id === r.vendorId);
      if (v?.termsId) setTermsId(v.termsId);
    }
  }

  /* ── totals ─────────────────────────────────────────────────────── */

  const computed = lines.map((l) => {
    const qty = l.kind === "EXPENSE" ? asNumber(l.quantity) || 1 : asNumber(l.quantity);
    const amount = l.kind === "RECEIPT" ? round2(qty * asNumber(l.unitCost)) : extend(qty, asNumber(l.unitCost));
    const tax = l.taxCodeId ? taxById.get(l.taxCodeId) : undefined;
    return { line: l, amount, tax, taxAmount: tax ? round2(amount * tax.rate) : 0 };
  });
  const subtotal = sumMoney(computed.map((c) => c.amount));
  const taxGroups = new Map<string, { label: string; amount: number }>();
  for (const c of computed) {
    if (!c.tax || c.taxAmount === 0) continue;
    const label = c.tax.name + " (" + +(c.tax.rate * 100).toFixed(3) + "%)";
    const g = taxGroups.get(c.tax.id) ?? { label, amount: 0 };
    g.amount = round2(g.amount + c.taxAmount);
    taxGroups.set(c.tax.id, g);
  }
  const taxTotal = sumMoney([...taxGroups.values()].map((g) => g.amount));
  const total = round2(subtotal + taxTotal);

  const removable = lines.filter((l) => l.kind !== "RECEIPT");
  const allSelected = removable.length > 0 && removable.every((l) => selected.has(l.key));

  /* ── save ───────────────────────────────────────────────────────── */

  async function uploadPending(billId: string): Promise<string | null> {
    for (const f of pendingFiles) {
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/bills/" + billId + "/attachments", { method: "POST", body });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return data.error ?? f.name + " could not be attached.";
      }
    }
    return null;
  }

  async function submit(after: AfterSave) {
    setError(null);
    setNotice(null);
    if (!vendorId) {
      setError("Select a vendor.");
      return;
    }
    if (!billNo.trim()) {
      setError("Enter the vendor's invoice number in Bill No.");
      return;
    }

    const payload = lines
      .filter((l) => l.kind !== "EXPENSE" || l.description.trim() || asNumber(l.unitCost) !== 0)
      .map((l) => ({
        key: l.key,
        kind: l.kind,
        receiptLineId: l.receiptLineId,
        productId: l.productId,
        accountId: l.kind === "EXPENSE" ? l.accountId || null : null,
        description: l.description.trim(),
        quantity: l.kind === "EXPENSE" ? asNumber(l.quantity) || 1 : asNumber(l.quantity),
        unitCost: asNumber(l.unitCost),
        taxCodeId: l.taxCodeId || null,
      }));

    setSubmitting(after);
    try {
      const result = await saveBill({
        id: draftId,
        mode: after === "draft" ? "draft" : "post",
        vendorId,
        billNo: billNo.trim(),
        billDate,
        dueDate: dueDate || null,
        termsId: termsId || null,
        memo: memo.trim() || null,
        notes: notes.trim() || null,
        receiptId: receipt ? receipt.id : null,
        lines: payload,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const billId = result.data.id;
      const uploadError = await uploadPending(billId);
      setPendingFiles([]);

      if (after === "draft") {
        setDraftId(billId);
        setNotice(
          "Draft " + result.data.billNo + " saved. Nothing has been posted." +
            (uploadError ? " " + uploadError : ""),
        );
        router.replace("/dashboard/bills/new?draft=" + billId);
        router.refresh();
        return;
      }
      if (uploadError) {
        // The bill is posted; tell them about the file and let them carry on.
        setError("Bill " + result.data.billNo + " was posted, but " + uploadError);
      }

      if (after === "pay") {
        router.push("/dashboard/bills?filter=unpaid&bills=" + billId);
      } else if (after === "cheque") {
        const book = chequeBooks[0];
        if (!book) {
          router.push("/dashboard/cheques/new");
        } else {
          const cheque = await saveCheque(
            {
              bankAccountId: book.id,
              chequeNumber: null,
              payeeType: "VENDOR",
              vendorId,
              employeeId: null,
              otherPayeeName: null,
              paymentDate: today,
              memo: "Bill " + result.data.billNo,
              amountInWords: null,
              amountInWordsManual: false,
              templateId: null,
              lines: [
                {
                  source: "BILL",
                  lineDate: billDate,
                  description: "Bill " + result.data.billNo,
                  amount: result.data.total,
                  tax: 0,
                  billId,
                  payrollId: null,
                  accountId: null,
                },
              ],
              duplicateAcknowledged: true,
            },
            { print: false },
          );
          if (cheque.ok) router.push("/dashboard/cheques/" + cheque.data.chequeId);
          else {
            setError("Bill " + result.data.billNo + " was posted, but the cheque could not be prepared: " + cheque.error);
            return;
          }
        }
      } else {
        router.push("/dashboard/bills");
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The bill could not be saved.");
    } finally {
      setSubmitting(null);
    }
  }

  async function removeExistingFile(id: string) {
    setError(null);
    const res = await fetch("/api/bills/attachments/" + id, { method: "DELETE" });
    if (res.ok) setExistingFiles((prev) => prev.filter((f) => f.id !== id));
    else setError("That attachment could not be removed.");
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const ok: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > 4 * 1024 * 1024) {
        setError(f.name + " is larger than 4 MB. Scan it at a lower resolution and try again.");
        continue;
      }
      ok.push(f);
    }
    setPendingFiles((prev) => [...prev, ...ok]);
  }

  const busy = submitting !== null;
  const attachmentCount = existingFiles.length + pendingFiles.length;

  /* ── render ─────────────────────────────────────────────────────── */

  const th = "whitespace-nowrap px-2.5 py-[9px] text-left text-[14.5px] font-semibold text-qb-ink";
  const cellInput =
    "h-[30px] w-full rounded-[6px] border border-transparent bg-transparent px-2 text-[14.5px] text-qb-ink " +
    "hover:border-[#CBD5E1] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:hover:border-transparent";
  const cellSelect =
    "h-[30px] w-full rounded-[6px] border border-[#CBD5E1] bg-white px-2 text-[14px] text-qb-ink focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] disabled:text-qb-ink";

  return (
    <div className="grid items-start gap-[15px] xl:grid-cols-[minmax(0,1fr)_386px]">
      <div className="min-w-0 space-y-[14px]">
        {tiles}
        {tabs}

        <section className="rounded-[12px] border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06)]">
          {/* ── Bill Entry ───────────────────────────────────────── */}
          <div className="flex items-center justify-between gap-3 px-4 pt-3">
            <div className="flex items-center gap-3">
              <h2 className="text-[22px] font-bold text-qb-ink">Bill Entry</h2>
              <span className="rounded-[8px] bg-[#DBEAFE] px-3 py-[3px] text-[15px] font-semibold text-[#1D4ED8]">
                {draftId ? "Draft" : "Bill"}
              </span>
            </div>
            <div className="flex overflow-hidden rounded-[8px] border border-[#CBD5E1] text-[15px] font-semibold">
              <span className="flex h-[36px] w-[92px] items-center justify-center bg-[#1A56DB] text-white">Bill</span>
              {canCredit ? (
                <Link
                  href={"/dashboard/vendor-credits/new" + (vendorId ? "?vendor=" + vendorId : "")}
                  className="flex h-[36px] w-[92px] items-center justify-center bg-white text-qb-ink hover:bg-[#F1F5FB]"
                >
                  Credit
                </Link>
              ) : (
                <span className="flex h-[36px] w-[92px] items-center justify-center bg-white text-qb-inkMuted">
                  Credit
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2 px-4 pt-3 empty:hidden">
            {error ? (
              <QbBanner variant="err" onDismiss={() => setError(null)}>
                {error}
              </QbBanner>
            ) : null}
            {notice ? (
              <QbBanner variant="ok" onDismiss={() => setNotice(null)}>
                {notice}
              </QbBanner>
            ) : null}
          </div>

          <div className="grid grid-cols-12 gap-x-4 gap-y-2.5 px-4 pb-3 pt-2.5">
            <div className="col-span-12 lg:col-span-4">
              <label className={fieldLabel} htmlFor="bill-vendor">
                Vendor <span className="text-qb-red">*</span>
              </label>
              <div className="relative">
                <BillIcon name="person" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#334155]" />
                <select
                  id="bill-vendor"
                  aria-label="Vendor"
                  value={vendorId}
                  onChange={(e) => chooseVendor(e.target.value)}
                  className={cn(control, "pl-10 font-semibold")}
                >
                  <option value="">-- select vendor --</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.companyName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="col-span-6 lg:col-span-2">
              <label className={fieldLabel} htmlFor="bill-no">
                Bill No.
              </label>
              <input
                id="bill-no"
                value={billNo}
                onChange={(e) => setBillNo(e.target.value)}
                className={control}
                placeholder="vendor's number"
                maxLength={60}
              />
            </div>
            <div className="col-span-6 lg:col-span-2">
              <label className={fieldLabel} htmlFor="bill-date">
                Bill Date <span className="text-qb-red">*</span>
              </label>
              <input
                id="bill-date"
                type="date"
                value={billDate}
                onChange={(e) => setBillDate(e.target.value)}
                className={control}
              />
            </div>
            <div className="col-span-6 lg:col-span-2">
              <label className={fieldLabel} htmlFor="bill-due">
                Due Date <span className="text-qb-red">*</span>
              </label>
              <input
                id="bill-due"
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueTouched(true);
                  setDueDate(e.target.value);
                }}
                className={control}
              />
            </div>
            <div className="col-span-6 lg:col-span-2">
              <label className={fieldLabel} htmlFor="bill-terms">
                Terms
              </label>
              <select
                id="bill-terms"
                aria-label="Terms"
                value={termsId}
                onChange={(e) => {
                  setTermsId(e.target.value);
                  setDueTouched(false);
                }}
                className={control}
              >
                <option value="">None</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-12 lg:col-span-4">
              <div className="flex min-h-[74px] gap-3 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[14px] text-qb-ink">
                <BillIcon name="pin" size={18} className="mt-[1px] shrink-0 text-[#334155]" />
                {vendor ? (
                  <div className="min-w-0 leading-[21px]">
                    <div className="font-bold">{vendor.companyName}</div>
                    {vendor.address ? <div>{vendor.address}</div> : null}
                    <div className="truncate">
                      {[vendor.phone, vendor.email].filter(Boolean).join("  |  ") || "Vendor ID: " + vendor.vendorNo}
                    </div>
                  </div>
                ) : (
                  <div className="text-qb-inkMuted">The vendor&rsquo;s address appears here.</div>
                )}
              </div>
            </div>
            <div className="col-span-6 lg:col-span-2">
              <label className={fieldLabel} htmlFor="bill-po">
                Reference / PO No.
              </label>
              <div className="relative">
                <BillIcon name="search" size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#334155]" />
                <input
                  id="bill-po"
                  value={receipt ? receipt.poNumber : poFilter}
                  onChange={(e) => {
                    if (receipt) chooseReceipt("");
                    setPoFilter(e.target.value);
                  }}
                  placeholder="Find a PO"
                  className={cn(control, "pl-9 pr-9")}
                />
                {receipt || poFilter ? (
                  <button
                    type="button"
                    aria-label="Clear PO"
                    onClick={() => {
                      setPoFilter("");
                      if (receipt) chooseReceipt("");
                    }}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-[26px] w-[26px] items-center justify-center rounded-[6px] text-[#334155] hover:bg-[#F1F5F9]"
                  >
                    <BillIcon name="x" size={15} />
                  </button>
                ) : null}
              </div>
            </div>
            <div className="col-span-6 lg:col-span-3">
              <label className={fieldLabel} htmlFor="bill-receipt">
                Receive / Bill Against
              </label>
              <select
                id="bill-receipt"
                aria-label="Receive / Bill Against"
                value={receiptId}
                onChange={(e) => chooseReceipt(e.target.value)}
                className={cn(control, "font-semibold")}
                title={
                  receipt
                    ? "Receipt #" + receipt.receiptNo + " already posted DR Inventory Asset / CR Accounts Payable when it was received, so its lines post nothing again. Tax and any lines you add post with this bill."
                    : "Pick an item receipt to bill it, or leave None for an expense bill."
                }
              >
                <option value="">
                  None (expense bill){receiptChoices.length > 0 ? " (" + receiptChoices.length + " waiting)" : ""}
                </option>
                {receiptChoices.map((r) => (
                  <option key={r.id} value={r.id}>
                    Receipt #{r.receiptNo} &middot; {r.poNumber} &middot; ${formatMoney(r.total)}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-12 lg:col-span-3">
              <label className={fieldLabel} htmlFor="bill-memo">
                Memo
              </label>
              <textarea
                id="bill-memo"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                maxLength={500}
                rows={2}
                className={cn(control, "h-[50px] resize-y py-1.5 leading-5")}
              />
            </div>
          </div>

          {/* ── Bill Items ───────────────────────────────────────── */}
          <div className="border-t border-[#EEF2F6] px-4 py-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-[20px] font-bold text-qb-ink">Bill Items</h3>
              <div className="flex flex-wrap items-center gap-2">
                {selected.size > 0 ? (
                  <button type="button" className={cn(btnPlain, "h-[36px] text-qb-red")} onClick={() => removeLines(selected)}>
                    <BillIcon name="trash" size={17} />
                    Remove ({selected.size})
                  </button>
                ) : null}
                <div className="relative">
                  <button
                    type="button"
                    className={cn(btnPlain, "h-[36px]")}
                    aria-expanded={pickerOpen}
                    onClick={() => {
                      setPickerOpen((o) => !o);
                      setScanOpen(false);
                    }}
                  >
                    <BillIcon name="plus" size={17} />
                    Add Items
                    <BillIcon name="chevronDown" size={16} />
                  </button>
                  {pickerOpen ? (
                    <div className="absolute right-0 top-full z-40 mt-1.5 w-[420px] rounded-[10px] border border-qb-line bg-white p-2 shadow-qb-dropdown">
                      <div className="relative">
                        <BillIcon name="search" size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" />
                        <input
                          autoFocus
                          value={pickerQuery}
                          onChange={(e) => setPickerQuery(e.target.value)}
                          placeholder="Part number, OEM number or description"
                          aria-label="Search items to add"
                          className={cn(control, "pl-9")}
                        />
                      </div>
                      <div className="mt-2 max-h-[300px] overflow-y-auto">
                        {pickerBusy && pickerResults.length === 0 ? (
                          <div className="px-3 py-2 text-[14px] text-qb-inkMuted">Searching…</div>
                        ) : pickerResults.length === 0 ? (
                          <div className="px-3 py-2 text-[14px] text-qb-inkMuted">No stocked items match.</div>
                        ) : (
                          pickerResults.slice(0, 30).map((it) => (
                            <button
                              key={it.id}
                              type="button"
                              onClick={() => addItem(it)}
                              className="flex w-full items-center justify-between gap-3 rounded-[7px] px-3 py-2 text-left hover:bg-qb-menuHover"
                            >
                              <span className="min-w-0">
                                <span className="block font-semibold text-[#1D4ED8]">{it.sku}</span>
                                <span className="block truncate text-[13.5px] text-qb-inkMuted">{it.description}</span>
                              </span>
                              <span className="shrink-0 text-[13px] text-qb-inkMuted">{it.quantityOnHand} on hand</span>
                            </button>
                          ))
                        )}
                      </div>
                      <div className="flex justify-end pt-1">
                        <button type="button" className="px-2 py-1 text-[14px] font-semibold text-[#1D4ED8]" onClick={() => setPickerOpen(false)}>
                          Done
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="relative">
                  <button
                    type="button"
                    className={cn(btnPlain, "h-[36px]")}
                    aria-expanded={scanOpen}
                    onClick={() => {
                      setScanOpen((o) => !o);
                      setPickerOpen(false);
                    }}
                  >
                    <BillIcon name="barcode" size={18} />
                    Scan Barcode
                  </button>
                  {scanOpen ? (
                    <div className="absolute right-0 top-full z-40 mt-1.5 w-[320px] rounded-[10px] border border-qb-line bg-white p-2 shadow-qb-dropdown">
                      <input
                        ref={scanRef}
                        value={scanValue}
                        onChange={(e) => setScanValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void scan(scanValue);
                          } else if (e.key === "Escape") setScanOpen(false);
                        }}
                        placeholder="Scan, or type a barcode and press Enter"
                        aria-label="Barcode"
                        className={control}
                      />
                      <p className="px-1 pt-1.5 text-[13px] text-qb-inkMuted">
                        Each scan adds one. Scanning the same part again adds to its quantity.
                      </p>
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className={cn(btnPlain, "h-[36px]")}
                  onClick={() => setLines((prev) => [...prev, blankExpense(lastTax)])}
                >
                  <BillIcon name="tag" size={17} />
                  Add Expense
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-[10px] border border-[#E2E8F0]">
              <table className="w-full min-w-[920px] table-fixed text-[14.5px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <th className="w-[44px] px-3 py-[9px]">
                      <input
                        type="checkbox"
                        aria-label="Select all lines"
                        checked={allSelected}
                        onChange={(e) =>
                          setSelected(e.target.checked ? new Set(removable.map((l) => l.key)) : new Set())
                        }
                        className="h-[17px] w-[17px] accent-[#1A56DB]"
                      />
                    </th>
                    <th className={cn(th, "w-[38px]")}>#</th>
                    <th className={cn(th, "w-[140px]")}>Item / Expense</th>
                    <th className={th}>Description</th>
                    <th className={cn(th, "w-[64px] text-right")}>Qty</th>
                    <th className={cn(th, "w-[60px]")}>U/M</th>
                    <th className={cn(th, "w-[92px] text-right")}>Cost</th>
                    <th className={cn(th, "w-[100px] text-right")}>Amount</th>
                    <th className={cn(th, "w-[96px]")}>Tax</th>
                    <th className={cn(th, "w-[176px]")}>Acct.</th>
                    <th className="w-[42px]" />
                  </tr>
                </thead>
                <tbody>
                  {computed.map(({ line, amount }, index) => {
                    const locked = line.kind === "RECEIPT";
                    const n = index + 1;
                    return (
                      <tr key={line.key} className="border-b border-[#EEF2F6] last:border-b-0">
                        <td className="px-3">
                          <input
                            type="checkbox"
                            aria-label={"Select line " + n}
                            disabled={locked}
                            checked={selected.has(line.key)}
                            onChange={(e) =>
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(line.key);
                                else next.delete(line.key);
                                return next;
                              })
                            }
                            className="h-[17px] w-[17px] accent-[#1A56DB] disabled:opacity-40"
                          />
                        </td>
                        <td className="px-2.5 text-qb-ink">{n}</td>
                        <td className="px-2.5">
                          <span className="flex items-center gap-2 font-semibold text-[#1D4ED8]">
                            <BillIcon name={line.kind === "EXPENSE" ? "tag" : "box"} size={18} className="shrink-0 text-[#334155]" />
                            <span className="truncate" title={line.kind === "RECEIPT" ? "From the item receipt" : undefined}>
                              {line.kind === "EXPENSE" ? expenseCode(accountById.get(line.accountId)) : (line.sku ?? "ITEM")}
                            </span>
                          </span>
                        </td>
                        <td className="px-1">
                          <input
                            className={cellInput}
                            value={line.description}
                            disabled={locked}
                            onChange={(e) => patchLine(line.key, { description: e.target.value })}
                            aria-label={"Description for line " + n}
                          />
                        </td>
                        <td className="px-1">
                          <input
                            className={cn(cellInput, "text-right tabular-nums")}
                            type="number"
                            step="any"
                            value={line.quantity}
                            disabled={locked}
                            onChange={(e) => patchLine(line.key, { quantity: e.target.value })}
                            aria-label={"Quantity for line " + n}
                          />
                        </td>
                        <td className="px-2.5 text-qb-ink">{line.unitOfMeasure}</td>
                        <td className="px-1">
                          <span className="relative block">
                            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[14.5px] text-qb-ink">
                              $
                            </span>
                            <input
                              className={cn(cellInput, "pl-4 text-right tabular-nums")}
                              inputMode="decimal"
                              value={line.unitCost}
                              disabled={locked}
                              onChange={(e) => patchLine(line.key, { unitCost: e.target.value.replace(/[$,\s]/g, "") })}
                              onBlur={(e) => {
                                const raw = e.target.value.replace(/[$,\s]/g, "");
                                if (raw !== "" && Number.isFinite(Number(raw))) {
                                  patchLine(line.key, { unitCost: Number(raw).toFixed(2) });
                                }
                              }}
                              aria-label={"Amount for line " + n}
                            />
                          </span>
                        </td>
                        <td className="px-2.5 text-right tabular-nums text-qb-ink">{money(amount)}</td>
                        <td className="px-1.5">
                          <select
                            className={cellSelect}
                            value={line.taxCodeId}
                            onChange={(e) => patchLine(line.key, { taxCodeId: e.target.value })}
                            aria-label={"Tax for line " + n}
                          >
                            <option value="">None</option>
                            {taxCodes.map((t) => (
                              <option key={t.id} value={t.id} disabled={locked && !t.recoverable && t.rate > 0}>
                                {t.code}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1.5">
                          {line.kind === "EXPENSE" ? (
                            <select
                              className={cellSelect}
                              value={line.accountId}
                              onChange={(e) => patchLine(line.key, { accountId: e.target.value })}
                              aria-label={"Expense account for line " + n}
                            >
                              <option value="">Account…</option>
                              {expenseAccounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <select className={cellSelect} disabled aria-label={"Account for line " + n}>
                              <option>{inventoryAccountLabel}</option>
                            </select>
                          )}
                        </td>
                        <td className="px-1 text-center">
                          <button
                            type="button"
                            aria-label={"Delete line " + n}
                            title={locked ? "Lines from a receipt come off by clearing the receipt" : "Delete line"}
                            disabled={locked}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#334155] hover:bg-qb-errBg hover:text-qb-red disabled:opacity-30 disabled:hover:bg-transparent"
                            onClick={() => removeLines(new Set([line.key]))}
                          >
                            <BillIcon name="trash" size={18} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-[#EEF2F6]">
                    <td colSpan={11} className="px-3 py-[6px]">
                      <button
                        type="button"
                        className="flex items-center gap-2 text-[15px] text-qb-ink hover:text-[#1D4ED8]"
                        onClick={() => setLines((prev) => [...prev, blankExpense(lastTax)])}
                      >
                        <BillIcon name="plus" size={17} />
                        Add another line
                      </button>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* ── notes, attachments, totals ───────────────────────── */}
            <div className="mt-3 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_250px]">
              <div>
                <label className={fieldLabel} htmlFor="bill-notes">
                  Notes
                </label>
                <textarea
                  id="bill-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={2000}
                  rows={3}
                  className={cn(control, "h-[60px] resize-y py-1.5 leading-5")}
                />
              </div>
              <div>
                <div className={cn(fieldLabel, "flex items-center gap-1.5")}>
                  <BillIcon name="clip" size={16} />
                  Attachments ({attachmentCount})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {existingFiles.map((f) => (
                    <span key={f.id} className="inline-flex h-[38px] max-w-full items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] pl-3 pr-1 text-[14px]">
                      <BillIcon name="file" size={17} className="shrink-0 text-[#334155]" />
                      <a href={"/api/bills/attachments/" + f.id} target="_blank" rel="noreferrer" className="truncate hover:underline">
                        {f.fileName}
                      </a>
                      <span className="shrink-0 text-[12.5px] text-qb-inkMuted">{fileSize(f.sizeBytes)}</span>
                      <button type="button" aria-label={"Remove " + f.fileName} onClick={() => void removeExistingFile(f.id)} className="flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-white">
                        <BillIcon name="x" size={14} />
                      </button>
                    </span>
                  ))}
                  {pendingFiles.map((f, i) => (
                    <span key={f.name + i} className="inline-flex h-[38px] max-w-full items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] pl-3 pr-1 text-[14px]">
                      <BillIcon name="file" size={17} className="shrink-0 text-[#334155]" />
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-[12.5px] text-qb-inkMuted">{fileSize(f.size)}</span>
                      <button
                        type="button"
                        aria-label={"Remove " + f.name}
                        onClick={() => setPendingFiles((prev) => prev.filter((_, j) => j !== i))}
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-white"
                      >
                        <BillIcon name="x" size={14} />
                      </button>
                    </span>
                  ))}
                  <button type="button" className={cn(btnPlain, "h-[38px] px-3 text-[14px]")} onClick={() => fileInput.current?.click()}>
                    <BillIcon name="plus" size={16} />
                    Add File
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept="application/pdf,image/png,image/jpeg,image/webp,image/gif,image/heic"
                    className="hidden"
                    onChange={(e) => {
                      addFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
              <dl className="self-start text-[15px] text-qb-ink">
                <div className="flex justify-between py-[3px]">
                  <dt>Sub-Total</dt>
                  <dd className="tabular-nums">{money(subtotal)}</dd>
                </div>
                {[...taxGroups.values()].map((g) => (
                  <div key={g.label} className="flex justify-between py-[3px]">
                    <dt>{g.label}</dt>
                    <dd className="tabular-nums">{money(g.amount)}</dd>
                  </div>
                ))}
                <div className="mt-1.5 flex items-baseline justify-between border-t border-[#E2E8F0] pt-2">
                  <dt className="text-[17px] font-bold">Total ({currency})</dt>
                  <dd className="text-[22px] font-bold tabular-nums">{money(total)}</dd>
                </div>
              </dl>
            </div>
          </div>

          {/* ── actions ─────────────────────────────────────────── */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF2F6] px-4 py-3">
            <button type="button" className={btnPlain} disabled={busy} onClick={() => router.push("/dashboard/bills")}>
              Cancel
            </button>
            <div className="flex flex-wrap items-center gap-2.5">
              <button type="button" className={btnPlain} disabled={busy} onClick={() => void submit("draft")}>
                {submitting === "draft" ? "Saving…" : "Save as Draft"}
              </button>
              <button type="button" className={btnPrimary} disabled={busy} onClick={() => void submit("list")}>
                {submitting === "list" ? "Saving…" : "Save Bill"}
              </button>
              {canPay ? (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busy}
                  title="Post this bill, then pay it"
                  onClick={() => void submit("pay")}
                >
                  <BillIcon name="card" size={18} />
                  {submitting === "pay" ? "Saving…" : "Pay Bill"}
                </button>
              ) : null}
              {canCheque ? (
                <button
                  type="button"
                  className={btnPlain}
                  disabled={busy}
                  title="Post this bill, then prepare a cheque for it"
                  onClick={() => void submit("cheque")}
                >
                  <BillIcon name="printer" size={18} />
                  {submitting === "cheque" ? "Saving…" : "Print Cheque"}
                </button>
              ) : null}
            </div>
          </div>
        </section>
      </div>

      <VendorPanel data={panel} loading={panelLoading} canPay={canPay} />
    </div>
  );
}
