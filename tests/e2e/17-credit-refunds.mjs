/**
 * Refunding a customer credit.
 *
 * `sales.refund_credit` was granted to the accountant and the admin from
 * the first commit, `CreditMemo.refundedAt` and a REFUNDED status have been
 * in the schema the whole time, and nothing set either. A credit could be
 * applied to an invoice and nothing else — so a customer with a credit
 * balance and no further purchases had no way to get their money back. The
 * statements module made that visible by printing the balance and
 * promising a refund on request.
 *
 * What this proves:
 *   - neither counter staff nor the store manager can refund, though the
 *     manager can approve and void credits; it is not a seniority question
 *   - the refund raises a DRAFT cheque and settles nothing yet
 *   - the credit stays OPEN until the cheque is printed, because printing
 *     is what posts a cheque in this system
 *   - a second refund cannot be raised while one is waiting
 *   - printing moves A/R and the bank by exactly the unapplied amount and
 *     marks the credit REFUNDED
 *   - the refund reaches the customer's STATEMENT, which only happens if
 *     the A/R line carries the customer
 *   - voiding the cheque puts the credit back on the account, because the
 *     money never left
 *
 * Runs last and consumes one OPEN credit, so nothing downstream depends on
 * what it changes.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
import { ledgerReader, parseAccounting } from "./_ledger.mjs";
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

const { ctx: acctCtx, page } = await ctxFor("acct");
const { balanceOf } = ledgerReader(page, BASE);

/* ── find an OPEN credit with something left in it ────────────────── */
await page.goto(BASE + "/dashboard/credit-memos?filter=open", { waitUntil: "networkidle" });
let memoUrl = null, memoNo = null;
for (const row of await page.locator("tbody tr").all()) {
  const text = await row.textContent();
  if (!/OPEN/.test(text)) continue;
  const href = await row.locator("a").first().getAttribute("href").catch(() => null);
  if (!href) continue;
  memoUrl = href;
  /* Anchored to exactly five digits: the list renders the number straight
   * into the date ("CM-0000412/01/26"), so a greedy \\d+ swallows part of
   * the date and then matches nothing on the cheque. */
  memoNo = (text.match(/CM-\d{5}(?!\d)/) ?? [])[0] ?? null;
  break;
}
ok(Boolean(memoUrl), "found an OPEN credit memo to refund: " + memoNo);
if (!memoUrl) {
  console.log("\n  No OPEN credit memo with a balance. Suite 5 leaves several;");
  console.log("  run the ordered suite, or re-seed.\n");
  await acctCtx.close();
  await b.close();
  process.exit(1);
}

await page.goto(BASE + memoUrl, { waitUntil: "networkidle" });
const remaining = parseAccounting(
  (await page.textContent("body")).match(/Remaining[^0-9(-]*([\d,().-]+)/)?.[1] ?? "0",
);
ok(remaining > 0, "it has " + remaining.toFixed(2) + " unapplied");
ok((await page.locator("#refund-open").count()) === 1, "the accountant is offered a refund");

/* ── who may not ──────────────────────────────────────────────────── */
{
  const { ctx, page: mgr } = await ctxFor("mgr");
  await mgr.goto(BASE + memoUrl, { waitUntil: "networkidle" });
  ok(!/Access denied/i.test(await mgr.textContent("body")),
    "the store manager can read the credit memo");
  ok((await mgr.locator("#refund-open").count()) === 0,
    "but is NOT offered a refund — they can approve and void credits, and still not pay one back");
  await ctx.close();
}
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + memoUrl, { waitUntil: "networkidle" });
  ok((await counter.locator("#refund-open").count()) === 0,
    "nor are counter staff");
  await ctx.close();
}

/* ── raise the refund ─────────────────────────────────────────────── */
const arBefore = await balanceOf("1200");
const bankBefore = await balanceOf("1000");

await page.goto(BASE + memoUrl, { waitUntil: "networkidle" });
await page.click("#refund-open");
await page.waitForTimeout(400);
{
  const d = dialog(page);
  const warn = await d.textContent();
  ok(new RegExp(remaining.toFixed(2).replace(".", "\\.")).test(warn.replace(/,/g, "")),
    "the dialog names the unapplied amount that will be paid back");
  ok(/no amount to type/i.test(warn),
    "and explains there is no amount field — a refund returns exactly what is unapplied");
  await d.locator("#refund-confirm").click();
}
await page.waitForTimeout(1800);
let chequeNo = null;
{
  const body = await page.textContent("body");
  chequeNo = (body.match(/Cheque #(\d+)/) ?? [])[1] ?? null;
  ok(Boolean(chequeNo), "a refund cheque is raised: #" + chequeNo);
  ok(/not yet paid|waiting to be printed/i.test(body),
    "and the screen says it is a draft, not a payment");
}
await page.screenshot({ path: SHOTS + "53-refund-raised.png" });

/* Nothing has moved yet. */
ok(Math.abs((await balanceOf("1200")) - arBefore) < 0.005,
  "A/R has not moved — raising a draft posts nothing");
ok(Math.abs((await balanceOf("1000")) - bankBefore) < 0.005, "nor has the bank");

await page.goto(BASE + memoUrl, { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/OPEN/.test(body), "the credit is still OPEN until the cheque is printed");
  ok((await page.locator("[data-pending-refund]").count()) === 1,
    "and the memo shows the cheque awaiting printing");
  ok((await page.locator("#refund-open").count()) === 0,
    "a second refund cannot be raised while one is waiting");
}

/* ── print it: this is what pays the customer ─────────────────────── */
const chequeHref = await page.locator("[data-pending-refund]").getAttribute("href");
await page.goto(BASE + chequeHref, { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(new RegExp(memoNo).test(body), "the cheque stub names the credit memo it pays back");
  ok(/DRAFT/.test(body), "and is a draft");
}
await page.click('button:has-text("Print & Post")');
await page.waitForTimeout(3000);
ok(/PRINTED|Reprint/i.test(await page.textContent("body")), "printing posts it");
await page.screenshot({ path: SHOTS + "54-refund-printed.png" });

ok(Math.abs((await balanceOf("1200")) - (arBefore + remaining)) < 0.005,
  "A/R rises by " + remaining.toFixed(2) + " — the credit no longer reduces what the customer owes");
ok(Math.abs((await balanceOf("1000")) - (bankBefore - remaining)) < 0.005,
  "and the bank falls by the same, because the money left");

await page.goto(BASE + memoUrl, { waitUntil: "networkidle" });
ok(/REFUNDED/.test(await page.textContent("body")),
  "the credit memo is now REFUNDED");

/* ── it reaches the customer's statement ──────────────────────────── */
await page.goto(BASE + "/dashboard/statements?from=2000-01-01&to=2099-12-31&all=1", { waitUntil: "networkidle" });
ok((await page.locator('[data-state="ties"]').count()) === 1,
  "the statement run still agrees with 1200 after the refund");
{
  const href = await page.locator("tbody tr[data-customer] a").first().getAttribute("href");
  // The index's links already carry ?from&to — appending a second query
  // string makes the URL nonsense and the sheet never renders.
  await page.goto(BASE + href.split("?")[0] + "?from=2000-01-01&to=2099-12-31", {
    waitUntil: "networkidle",
  });
  const sheet = await page.locator("[data-statement]").textContent();
  ok(new RegExp("#?" + chequeNo).test(sheet) || /Adjustment|Refund/i.test(sheet),
    "the refund appears on the customer's statement — which only happens if the A/R line carries the customer");
}
await page.screenshot({ path: SHOTS + "55-refund-on-statement.png" });

/* ── void it: the money never left ────────────────────────────────── */
await page.goto(BASE + chequeHref, { waitUntil: "networkidle" });
await page.click('button:has-text("Void")');
await page.waitForTimeout(400);
await dialog(page).locator('input, textarea').first().fill("Suite 17 undoing its own refund");
await dialog(page).locator('button:has-text("Void this cheque")').click();
await page.waitForTimeout(2500);
/* "VOID" with the i flag matches the Void BUTTON, so this passed while
 * nothing had been voided at all. Assert on the past tense only, as
 * suite 3 does. */
ok(/Voided/.test(await page.textContent("body")), "the cheque is voided");

ok(Math.abs((await balanceOf("1200")) - arBefore) < 0.005,
  "A/R is back where it started");
ok(Math.abs((await balanceOf("1000")) - bankBefore) < 0.005, "and so is the bank");

await page.goto(BASE + memoUrl, { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/OPEN/.test(body) && !/REFUNDED/.test(body),
    "and the credit is back on the customer's account — the money never left, so it is still owed to them");
  ok((await page.locator("#refund-open").count()) === 1,
    "so it can be refunded again");
}
await page.screenshot({ path: SHOTS + "56-refund-voided.png" });

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
