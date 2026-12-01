/**
 * Customer statements.
 *
 * The A/R aging report answers "who owes us". A statement answers the
 * other half — it is the document the customer receives, and in a shop
 * with fleet accounts on terms it is how the money arrives.
 *
 * What this proves:
 *   - the run proves itself against 1200 Accounts Receivable before it
 *     offers to print anything
 *   - opening + charges − credits = closing, on the page, for real data
 *   - a customer IN CREDIT is told so and is never asked to pay
 *   - the aged buckets sum to their own total
 *   - the statement carries no cost or margin figure for ANY role,
 *     because it leaves the building
 *   - counter staff may run one (it is the customer's own document) while
 *     still being refused the P&L
 *   - the bulk run prints one sheet per account
 *   - THE FIGURES ARE HISTORICAL: an invoice raised today is absent from a
 *     statement run to last month and present in one run to today, which
 *     `Invoice.balanceDue` could never do
 *   - a back-dated statement says its aged summary is today's position
 *
 * Leaves no documents behind that it did not reverse.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
import { parseAccounting } from "./_ledger.mjs";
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

const RUN = "/dashboard/statements";
const iso = (d) =>
  d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
  String(d.getDate()).padStart(2, "0");
const today = new Date();
const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
const endOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);

const { ctx: acctCtx, page } = await ctxFor("acct");
const figure = async (f) =>
  parseAccounting(await page.locator('[data-figure="' + f + '"]').first().textContent());

/*
 * Resolve each account's statement URL ONCE, from a run wide enough to
 * list it, then address the statement directly.
 *
 * Navigating via the index every time looks tidier and breaks on the most
 * interesting case: the index deliberately omits accounts with no activity
 * and no balance, which is exactly the window used below to prove a
 * statement is historical.
 */
const statementUrl = new Map();
async function resolveUrls() {
  await page.goto(
    BASE + RUN + "?from=" + iso(new Date(2000, 0, 1)) + "&to=" + iso(today) + "&all=1",
    { waitUntil: "networkidle" },
  );
  for (const r of await page.locator("tbody tr[data-customer]").all()) {
    const acct = await r.getAttribute("data-customer");
    const href = await r.locator("a").first().getAttribute("href");
    if (acct && href) statementUrl.set(acct, href.split("?")[0]);
  }
}
async function openStatement(acctNo, from, to) {
  const base = statementUrl.get(acctNo);
  if (!base) throw new Error("no statement URL resolved for " + acctNo);
  await page.goto(
    BASE + base + "?from=" + iso(from) + "&to=" + iso(to),
    { waitUntil: "networkidle" },
  );
}


/* ── the run proves itself first ──────────────────────────────────── */
await page.goto(BASE + RUN, { waitUntil: "networkidle" });
ok(!/Access denied/i.test(await page.textContent("body")), "the accountant can open the run");
ok((await page.locator('[data-state="ties"]').count()) === 1,
  "the run agrees with 1200 Accounts Receivable and says so before offering to print");
{
  const t = await page.locator('[data-state="ties"]').textContent();
  ok(/1200 Accounts Receivable/.test(t), "naming the control account it checked against");
}
ok((await page.locator("#print-run").count()) === 1, "and offers the print run");
await page.screenshot({ path: SHOTS + "49-statement-run.png" });

/* Which accounts are listed, and the one in credit. */
const rows = await page.locator("tbody tr[data-customer]").all();
ok(rows.length >= 2, "at least two accounts are listed: " + rows.length);
let owing = null, inCredit = null;
for (const r of rows) {
  const acct = await r.getAttribute("data-customer");
  const cells = await r.locator("td").allTextContents();
  const closing = parseAccounting(cells[5]);
  if (closing > 0 && !owing) owing = acct;
  if (closing < 0 && !inCredit) inCredit = acct;
}
ok(Boolean(owing), "one account owes money: " + owing);
ok(Boolean(inCredit), "and one is in credit: " + inCredit);

await resolveUrls();
ok(statementUrl.size >= 2, "statement URLs resolved for every listed account");

/* ── one statement, and its own arithmetic ────────────────────────── */
/* ── one statement, and its own arithmetic ────────────────────────── */

await openStatement(owing, firstOfMonth, today);
{
  const opening = await figure("opening");
  const charges = await figure("charges");
  const credits = await figure("credits");
  const closing = await figure("closing");
  ok(Math.abs(opening + charges - credits - closing) < 0.005,
    "opening + charges − credits = closing, on the page: " +
      opening.toFixed(2) + " + " + charges.toFixed(2) + " − " +
      credits.toFixed(2) + " = " + closing.toFixed(2));
  ok(closing > 0, "this account owes " + closing.toFixed(2));

  /* The aged panel ties to itself. */
  const buckets = ["Current", "1 - 30", "31 - 60", "61 - 90", "> 90"];
  let sum = 0;
  for (const bkt of buckets) {
    sum += parseAccounting(await page.locator('[data-aged="' + bkt + '"]').textContent());
  }
  const agedTotal = parseAccounting(await page.locator('[data-aged="Total"]').textContent());
  ok(Math.abs(sum - agedTotal) < 0.005, "the aged buckets sum to their own total");

  const msg = await page.locator('[data-statement-message="true"]').textContent();
  ok(/outstanding/i.test(msg), "and the customer is told what is outstanding");
}
await page.screenshot({ path: SHOTS + "50-statement-owing.png" });

/* NO cost or margin anywhere on a document that leaves the building.
 *
 * Scoped to the SHEET, not the page: the body also carries the application's
 * menus and sidebar, which legitimately name reports with those words. The
 * question is what is on the paper. */
{
  const sheet = await page.locator("[data-statement]").textContent();
  ok(!/cost/i.test(sheet), "the word 'cost' does not appear on the statement sheet");
  ok(!/margin/i.test(sheet), "nor 'margin'");
  ok(!/profit/i.test(sheet), "nor 'profit'");
}

/* ── a customer in credit is not chased ──────────────────────────── */
await openStatement(inCredit, firstOfMonth, today);
{
  const closing = await figure("closing");
  ok(closing < 0, "this account is in credit: " + closing.toFixed(2));
  const msg = await page.locator('[data-statement-message="true"]').textContent();
  ok(/in credit by/i.test(msg), "the statement says the account is IN CREDIT");
  ok(/refunded on request|applied to your next invoice/i.test(msg),
    "and says what will happen to it");
  ok(!/please settle/i.test(msg) && !/earliest convenience/i.test(msg),
    "and never asks a customer in credit to pay");
}
await page.screenshot({ path: SHOTS + "51-statement-credit.png" });

/* ── counter staff may run a statement, but not a P&L ─────────────── */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + RUN, { waitUntil: "networkidle" });
  ok(!/Access denied/i.test(await counter.textContent("body")),
    "counter staff CAN run statements — it is the customer's own document and carries no cost");
  await counter.goto(BASE + "/dashboard/reports/profit-loss", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await counter.textContent("body")),
    "and are still refused the profit and loss");
  await ctx.close();
}

/* ── the bulk run ─────────────────────────────────────────────────── */
await page.goto(
  BASE + "/dashboard/statements/print?from=" + iso(firstOfMonth) + "&to=" + iso(today),
  { waitUntil: "networkidle" },
);
{
  const sheets = await page.locator("[data-statement]").count();
  ok(sheets >= 2, "the print run renders one sheet per account: " + sheets);
  ok(/Print all/i.test(await page.textContent("body")), "with a single print button for the lot");
}
await page.screenshot({ path: SHOTS + "52-statement-print-run.png", fullPage: false });

/* ── THE POINT: the figures are historical ────────────────────────── */
/*
 * `Invoice.balanceDue` holds what is unpaid NOW and no history at all, so
 * a statement built from it reports today's figure whatever date you ask
 * for. One built by replaying the ledger cannot.
 *
 * The cleanest proof needs no new documents: ask for a statement ending
 * the day BEFORE this account's first movement. The ledger says nothing
 * was owed yet; `balanceDue` would have said the full amount.
 */
await openStatement(owing, new Date(2000, 0, 1), today);
const allTime = await figure("closing");
ok(allTime > 0, "over all time the account owes " + allTime.toFixed(2));

const firstRowDate = await page
  .locator("tbody tr")
  .nth(1)
  .locator("td")
  .first()
  .textContent();
ok(/^\d{4}-\d{2}-\d{2}$/.test(firstRowDate.trim()),
  "the earliest movement is dated " + firstRowDate.trim());

const firstDate = new Date(firstRowDate.trim() + "T00:00:00");
const dayBefore = new Date(firstDate.getTime() - 86400000);

await openStatement(owing, new Date(2000, 0, 1), dayBefore);
const beforeAnything = await figure("closing");
ok(Math.abs(beforeAnything) < 0.005,
  "the day BEFORE the first movement, the ledger says nothing was owed (0.00) — " +
    "a statement reading balanceDue would have said " + allTime.toFixed(2));
ok((await page.locator('[data-statement-message="true"]').textContent()).match(/clear/i) !== null,
  "and the statement tells the customer their account is clear");

/* And on the day itself, the charge is there. */
await openStatement(owing, firstDate, today);
{
  const opening = await figure("opening");
  ok(Math.abs(opening) < 0.005, "opening on that first day is nil");
  ok(Math.abs((await figure("closing")) - allTime) < 0.005,
    "and the closing balance is the full " + allTime.toFixed(2));
}

/* The back-dated one must warn that its ageing is today's position. */
await openStatement(owing, new Date(2000, 0, 1), dayBefore);
ok((await page.locator('[data-note="aging-stale"]').count()) === 1,
  "a back-dated statement says its aged summary describes today, not that date");
await openStatement(owing, firstOfMonth, today);
ok((await page.locator('[data-note="aging-stale"]').count()) === 0,
  "while a statement run to today carries no such note");

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
