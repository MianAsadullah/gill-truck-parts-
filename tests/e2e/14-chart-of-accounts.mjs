/**
 * Maintaining the chart of accounts.
 *
 * A chart of accounts reads like reference data and is not. The posting
 * engine addresses accounts by literal NUMBER, the general journal decides
 * what may be hand-posted from the subType, and normal balance side comes
 * from the type — so all three fields are ways to make the books wrong
 * from a screen that looks administrative.
 *
 * The suite ends where this module was built to lead. The seeded chart has
 * no depreciation account, so the commonest adjusting entry in any set of
 * books had nowhere to post. Here it adds the pair and posts it.
 *
 * What this proves:
 *   - only accounting.edit_coa can change anything; the accountant can,
 *     the store manager cannot even read the chart
 *   - a new account must sit in the block its type belongs to
 *   - an engine account's number is reserved, and its own number, type
 *     and subType are fixed, with the reason on the field
 *   - a second Accounts Receivable account is refused; a fourth sales-tax
 *     component is not
 *   - an account with postings can be renamed but not renumbered
 *   - an account carrying a balance cannot be deactivated
 *   - clearing the balance makes deactivation possible
 *   - Delete is offered only for an account never posted to, and needs the
 *     number typed back
 *   - the new accounts work: a depreciation entry posts across them
 *
 * NEEDS A FRESHLY SEEDED DATABASE, like suites 3 and 11: it adds accounts
 * 1520, 6600 and 6690, and on a second run against the same database the
 * first two already exist. It says so and exits rather than failing
 * obscurely.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
import { ledgerReader } from "./_ledger.mjs";
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS " + m); } else { fail++; console.log("FAIL " + m); } };

const b = await chromium.launch();

async function login(page, user) {
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.fill("#email", user);
  await page.fill("#password", "parts123");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard", { timeout: 25000 });
}
async function ctxFor(user) {
  const ctx = await b.newContext({ viewport: { width: 1672, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page, user);
  return { ctx, page };
}
const dialog = (p) => p.locator('[role="presentation"]');
const COA = "/dashboard/accounting/accounts";

/* ── permission ───────────────────────────────────────────────────── */
{
  const { ctx, page } = await ctxFor("mgr");
  await page.goto(BASE + COA, { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await page.textContent("body")),
    "the store manager cannot even read the chart of accounts",
  );
  await ctx.close();
}
{
  const { ctx, page } = await ctxFor("counter");
  await page.goto(BASE + COA, { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await page.textContent("body")),
    "nor can counter staff",
  );
  await ctx.close();
}

const { ctx: acctCtx, page } = await ctxFor("acct");
const { balanceOf } = ledgerReader(page, BASE);

await page.goto(BASE + COA, { waitUntil: "networkidle" });
ok(!/Access denied/i.test(await page.textContent("body")), "the accountant can read it");
ok((await page.locator("#coa-new").count()) === 1, "and is offered New account");

/* Fresh-seed guard, stated rather than hidden. */
if ((await page.locator('tr[data-account="6600"]').count()) > 0) {
  console.log("");
  console.log("  Account 6600 already exists, so this suite has run against this");
  console.log("  database before. It adds accounts and cannot add them twice.");
  console.log("  Re-seed first (npm run db:seed on a fresh database) — the same");
  console.log("  requirement suites 3 and 11 carry, documented in tests/e2e/README.md.");
  console.log("");
  await acctCtx.close();
  await b.close();
  process.exit(0);
}

/* ── the system accounts are locked, and say why ──────────────────── */
await page.click('button[aria-label="Edit account 1200"]');
await page.waitForTimeout(300);
{
  const d = dialog(page);
  ok(await d.locator("#coa-number").isDisabled(), "A/R's number field is disabled");
  ok(await d.locator("#coa-type").isDisabled(), "so is its type");
  ok(await d.locator("#coa-subtype").isDisabled(), "and its kind");
  ok(!(await d.locator("#coa-name").isDisabled()),
    "but the NAME is editable — renaming an account restates nothing");
}
await page.screenshot({ path: SHOTS + "44-coa-system-locked.png" });
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(200);

/* 2300 Accrued Payroll was NOT flagged isSystem in the seed, yet the
 * posting engine addresses it by number. Protection is derived from
 * SYSTEM_ACCOUNTS, so it must be locked all the same. */
await page.click('button[aria-label="Edit account 2300"]');
await page.waitForTimeout(300);
{
  const d = dialog(page);
  ok(await d.locator("#coa-number").isDisabled(),
    "2300 Accrued Payroll is locked too — protection comes from SYSTEM_ACCOUNTS, not a flag");
  const why = await d.locator('[data-refusal="number"]').textContent();
  ok(/accrued payroll/i.test(why), "and the reason names the role it plays");
}
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(200);

/* ── a new account must sit in its type's block ───────────────────── */
await page.click("#coa-new");
await page.waitForTimeout(300);
{
  const d = dialog(page);
  await d.locator("#coa-number").fill("2600");
  await d.locator("#coa-name").fill("Depreciation Expense");
  await d.locator("#coa-type").selectOption("EXPENSE");
  await page.waitForTimeout(200);
  ok((await d.locator('[data-refusal="block"]').count()) === 1,
    "an expense numbered 2600 is flagged as being in the wrong block");
  const why = await d.locator('[data-refusal="block"]').textContent();
  ok(/6000/.test(why), "and the message names the block it belongs in");
  ok(await d.locator("#coa-save").isDisabled(), "and Save is unavailable");

  /* A reserved engine number is refused as well. */
  await d.locator("#coa-number").fill("1200");
  await d.locator("#coa-type").selectOption("ASSET");
  await page.waitForTimeout(200);
  ok(!(await d.locator("#coa-save").isDisabled()),
    "1200 as an ASSET passes the block rule client-side");
  await d.locator("#coa-save").click();
  await page.waitForTimeout(1200);
  const body = await page.textContent("body");
  ok(/reserved/i.test(body) || /already exists/i.test(body),
    "but the server refuses it — 1200 is the account the engine posts A/R to");
}
await page.waitForTimeout(300);
if ((await dialog(page).count()) > 0) {
  await dialog(page).locator('button:has-text("Cancel")').click();
  await page.waitForTimeout(200);
}

/* ── a second Accounts Receivable is refused ──────────────────────── */
await page.click("#coa-new");
await page.waitForTimeout(300);
{
  const d = dialog(page);
  await d.locator("#coa-number").fill("1250");
  await d.locator("#coa-name").fill("Receivables From Fleet Accounts");
  await d.locator("#coa-type").selectOption("ASSET");
  await page.waitForTimeout(150);
  await d.locator("#coa-subtype").selectOption("ACCOUNTS_RECEIVABLE");
  await d.locator("#coa-save").click();
  await page.waitForTimeout(1200);
  const body = await page.textContent("body");
  ok(/1200 Accounts Receivable already holds that role/i.test(body),
    "a second A/R account is refused, naming the one that already holds the role");
  ok(/nothing derived its balance/i.test(body),
    "and explains that the journal would refuse it for a subledger that does not exist");
}
await page.waitForTimeout(200);
if ((await dialog(page).count()) > 0) {
  await dialog(page).locator('button:has-text("Cancel")').click();
  await page.waitForTimeout(200);
}

/* ── a fourth sales-tax component IS allowed ──────────────────────── */
await page.click("#coa-new");
await page.waitForTimeout(300);
{
  const d = dialog(page);
  await d.locator("#coa-number").fill("2240");
  await d.locator("#coa-name").fill("Sales Tax Payable - City");
  await d.locator("#coa-type").selectOption("LIABILITY");
  await page.waitForTimeout(150);
  await d.locator("#coa-subtype").selectOption("SALES_TAX_PAYABLE");
  await d.locator("#coa-save").click();
  await page.waitForTimeout(1500);
  ok(/Added 2240/i.test(await page.textContent("body")),
    "a FOURTH sales-tax component is allowed — three exist and a new jurisdiction needs one");
}

/* ── the depreciation pair this chart was missing ─────────────────── */
async function addAccount(number, name, type, subType) {
  await page.click("#coa-new");
  await page.waitForTimeout(300);
  const d = dialog(page);
  await d.locator("#coa-number").fill(number);
  await d.locator("#coa-name").fill(name);
  await d.locator("#coa-type").selectOption(type);
  await page.waitForTimeout(150);
  await d.locator("#coa-subtype").selectOption(subType);
  await d.locator("#coa-save").click();
  await page.waitForTimeout(1500);
  return /Added /i.test(await page.textContent("body"));
}
ok(await addAccount("6600", "Depreciation Expense", "EXPENSE", "OPERATING_EXPENSE"),
  "6600 Depreciation Expense is added");
ok(await addAccount("1520", "Accumulated Depreciation", "ASSET", "FIXED_ASSET"),
  "1520 Accumulated Depreciation is added");
await page.goto(BASE + COA, { waitUntil: "networkidle" });
ok((await page.locator('tr[data-account="6600"]').count()) === 1, "6600 is in the chart");
ok((await page.locator('tr[data-account="1520"]').count()) === 1, "1520 is in the chart");
await page.screenshot({ path: SHOTS + "45-coa-with-depreciation.png" });

/* A duplicate number is refused. */
ok(!(await addAccount("6600", "Depreciation Again", "EXPENSE", "OPERATING_EXPENSE")),
  "the same number cannot be added twice");
ok(/already exists/i.test(await page.textContent("body")), "and the refusal says so");
await page.waitForTimeout(200);
if ((await dialog(page).count()) > 0) {
  await dialog(page).locator('button:has-text("Cancel")').click();
  await page.waitForTimeout(200);
}

/* ── the payoff: post depreciation across them ────────────────────── */
async function pickAccount(line, prefix) {
  const sel = 'select[aria-label="Account for line ' + line + '"]';
  const value = await page.$eval(sel, (el, p) => {
    const o = [...el.options].find((o) => o.textContent.trim().startsWith(p));
    return o ? o.value : "";
  }, prefix);
  if (!value) throw new Error("no account option starting with " + prefix);
  await page.selectOption(sel, value);
}

await page.goto(BASE + "/dashboard/accounting/journal/new", { waitUntil: "networkidle" });
await page.fill("#je-memo", "November depreciation — shop equipment");
await pickAccount(1, "6600 Depreciation Expense");
await page.fill('input[aria-label="Debit for line 1"]', "416.67");
await pickAccount(2, "1520 Accumulated Depreciation");
await page.fill('input[aria-label="Credit for line 2"]', "416.67");
await page.click("#je-post");
await page.waitForSelector("text=/Posted JE/i", { timeout: 20000 });
let depEntry = null;
{
  const m = (await page.textContent("body")).match(/Posted (JE-?[A-Za-z0-9-]+)/);
  depEntry = m ? m[1] : null;
  ok(Boolean(depEntry),
    "a depreciation entry posts across the two new accounts: " + depEntry);
}
ok(Math.abs((await balanceOf("6600")) - 416.67) < 0.005, "6600 carries 416.67 as a debit");
ok(Math.abs((await balanceOf("1520")) + 416.67) < 0.005,
  "1520 carries 416.67 the other way — a contra-asset in credit");
await page.screenshot({ path: SHOTS + "46-coa-depreciation-posted.png" });

/* ── a posted-to account: renamed yes, renumbered no ──────────────── */
await page.goto(BASE + COA, { waitUntil: "networkidle" });
await page.click('button[aria-label="Edit account 6600"]');
await page.waitForTimeout(300);
{
  const d = dialog(page);
  ok(await d.locator("#coa-number").isDisabled(),
    "6600 now has a posting, so its number is fixed");
  const why = await d.locator('[data-refusal="number"]').textContent();
  ok(/1 posting/.test(why), "and the refusal counts the postings");
  ok(await d.locator("#coa-type").isDisabled(), "its type is fixed too");
  ok(!(await d.locator("#coa-name").isDisabled()), "but it can still be renamed");
  await d.locator("#coa-name").fill("Depreciation Expense - Equipment");
  await d.locator("#coa-save").click();
  await page.waitForTimeout(1500);
  ok(/Changed 6600/i.test(await page.textContent("body")), "and the rename is accepted");
}

/* ── a balance blocks deactivation ────────────────────────────────── */
await page.goto(BASE + COA, { waitUntil: "networkidle" });
{
  const btn = page.locator('button[aria-label="Deactivate account 6600"]');
  ok(await btn.isDisabled(),
    "6600 cannot be deactivated while it carries a balance");
  const why = await btn.getAttribute("title");
  ok(/416\.67/.test(why ?? ""), "and the reason names the balance");
  ok(/stays on the trial balance/i.test(why ?? ""),
    "and explains that deactivating would strand it rather than hide it");
}

/* Clear it, and deactivation becomes possible. */
await page.goto(BASE + "/dashboard/accounting/journal", { waitUntil: "networkidle" });
{
  const href = await page
    .locator("tr", { hasText: depEntry })
    .first()
    .locator("a")
    .first()
    .getAttribute("href");
  await page.goto(BASE + href, { waitUntil: "networkidle" });
  await page.click("#je-reverse");
  await page.waitForTimeout(300);
  await dialog(page)
    .locator('input[aria-label="Reversal reason"]')
    .fill("Suite 14 clearing the balance it posted");
  await dialog(page).locator("#je-reverse-confirm").click();
  await page.waitForSelector("text=/Reversed/i", { timeout: 20000 });
}
ok(Math.abs(await balanceOf("6600")) < 0.005, "6600 is back to nil");

await page.goto(BASE + COA, { waitUntil: "networkidle" });
{
  const btn = page.locator('button[aria-label="Deactivate account 6600"]');
  ok(!(await btn.isDisabled()),
    "with the balance cleared, 6600 can be deactivated even though it has postings");
  await btn.click();
  await page.waitForTimeout(1500);
  ok(/now inactive/i.test(await page.textContent("body")), "and it is");
}
await page.goto(BASE + COA, { waitUntil: "networkidle" });
{
  const row = page.locator('tr[data-account="6600"]');
  ok(/inactive/i.test(await row.textContent()), "the row says inactive");
  ok((await page.locator('button[aria-label="Delete account 6600"]').count()) === 0,
    "and Delete is NOT offered — it has been posted to, and the ledger is append-only");
  await page.locator('button[aria-label="Reactivate account 6600"]').click();
  await page.waitForTimeout(1500);
  ok(/now active/i.test(await page.textContent("body")), "reactivating it works");
}

/* ── deleting a typo ──────────────────────────────────────────────── */
ok(await addAccount("6690", "Deprecaition Expnse", "EXPENSE", "OPERATING_EXPENSE"),
  "a typo account is added");
await page.goto(BASE + COA, { waitUntil: "networkidle" });
ok((await page.locator('button[aria-label="Delete account 6690"]').count()) === 1,
  "Delete IS offered for an account never posted to");
await page.locator('button[aria-label="Delete account 6690"]').click();
await page.waitForTimeout(300);
{
  const d = dialog(page);
  ok(await d.locator("#coa-delete-confirm").isDisabled(),
    "deleting needs the number typed back, not just a click");
  await d.locator("#coa-delete-confirm-number").fill("6699");
  await page.waitForTimeout(150);
  ok(await d.locator("#coa-delete-confirm").isDisabled(), "the wrong number does not unlock it");
  await d.locator("#coa-delete-confirm-number").fill("6690");
  await page.waitForTimeout(150);
  ok(!(await d.locator("#coa-delete-confirm").isDisabled()), "the right one does");
  await d.locator("#coa-delete-confirm").click();
  await page.waitForTimeout(1500);
  ok(/Deleted 6690/i.test(await page.textContent("body")), "and it is deleted");
}
await page.goto(BASE + COA, { waitUntil: "networkidle" });
ok((await page.locator('tr[data-account="6690"]').count()) === 0, "the row is gone");

/* ── it is all in the audit trail ─────────────────────────────────── */
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/6600/.test(body), "the audit trail records the account changes");
  ok(/Deleted unused account 6690/i.test(body), "including the deletion, by number and name");
}

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
