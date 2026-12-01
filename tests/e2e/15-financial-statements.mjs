/**
 * Profit & Loss and Balance Sheet.
 *
 * These two are what the whole ledger exists to produce. Every control
 * built before them — the balance invariant at the chokepoint, the closing
 * date, the control-account refusal, the cached-balance check — is in
 * service of these being true.
 *
 * What this proves:
 *   - counter staff can reach NEITHER: a profit and loss sets cost of
 *     goods sold against income, so reading one derives the shop's margin
 *   - the store manager can read the P&L but NOT the balance sheet; how
 *     the shop traded and what the company is worth are different questions
 *   - the P&L's own arithmetic ties: income − cost of sales = gross
 *     profit, and the margin matches
 *   - balance-sheet accounts do not appear on the P&L
 *   - the balance sheet BALANCES, and says so
 *   - the two earnings lines are present and explained — without them the
 *     statement would be out by exactly their sum
 *   - THE TWO STATEMENTS AGREE: the P&L's net income for the fiscal year
 *     is the figure the balance sheet carries as current-year earnings
 *   - posting a journal entry moves both statements by the right amount
 *     and the identity still holds afterwards
 *   - a period with no activity reports nil rather than breaking
 *
 * Reverses the entry it posts, so the books end as they began.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
// Statements render negatives in accounting brackets, not with a minus
// sign, so the figures here must be parsed accordingly.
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
const dialog = (p) => p.locator('[role="presentation"]');

const PL = "/dashboard/reports/profit-loss";
const BS = "/dashboard/reports/balance-sheet";

/* ── the cost firewall reaches the reports ────────────────────────── */
{
  const { ctx, page } = await ctxFor("counter");
  await page.goto(BASE + PL, { waitUntil: "networkidle" });
  const body = await page.textContent("body");
  ok(/Access denied/i.test(body),
    "counter staff cannot open the profit and loss");
  ok(/margin/i.test(body),
    "and the refusal says why — a P&L reveals the margin on every part");
  await page.goto(BASE + BS, { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await page.textContent("body")),
    "nor the balance sheet");
  /* Nor is either offered to them in the Report Centre. */
  await page.goto(BASE + "/dashboard/reports", { waitUntil: "networkidle" });
  const centre = await page.textContent("body");
  ok(!/Profit & Loss|Profit &amp; Loss/.test(centre),
    "and the Report Centre does not list the P&L for them at all");
  await ctx.close();
}

/* The manager is the interesting middle case. */
{
  const { ctx, page } = await ctxFor("mgr");
  await page.goto(BASE + PL, { waitUntil: "networkidle" });
  ok(!/Access denied/i.test(await page.textContent("body")),
    "the store manager CAN read the profit and loss — they hold reports.view_profit");
  await page.goto(BASE + BS, { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await page.textContent("body")),
    "but NOT the balance sheet — how the shop traded and what it is worth are different questions");
  await ctx.close();
}

const { ctx: acctCtx, page } = await ctxFor("acct");
const figure = async (f) =>
  parseAccounting(
    await page.locator('[data-figure="' + f + '"]').first().textContent(),
  );

/* ── the profit and loss ties to itself ──────────────────────────── */
await page.goto(BASE + PL, { waitUntil: "networkidle" });
ok(!/Access denied/i.test(await page.textContent("body")), "the accountant can read the P&L");
ok((await page.locator('[data-note="fy"]').count()) === 1,
  "it defaults to the fiscal year to date and says where the year starts");

const income = await figure("total:Income");
const cos = await figure("total:Cost of Goods Sold");
const gross = await figure("grossProfit");
const expenses = await figure("total:Expenses");
const operating = await figure("operatingIncome");
const net = await figure("netIncome");

ok(income > 0, "there is income in the period: " + income.toFixed(2));
ok(cos > 0, "and cost of sales: " + cos.toFixed(2));
ok(Math.abs(gross - (income - cos)) < 0.005,
  "gross profit is income less cost of sales, to the cent");
ok(Math.abs(operating - (gross - expenses)) < 0.005,
  "operating income is gross profit less expenses");
{
  const pct = await figure("grossMarginPct");
  ok(Math.abs(pct - (gross / income) * 100) < 0.1,
    "and the gross margin matches the figures above it");
}
/* A balance-sheet account must never appear on a P&L, however much it moved. */
{
  const body = await page.textContent("body");
  ok(!/1200\s+Accounts Receivable/.test(body),
    "Accounts Receivable does not appear on the profit and loss");
  ok(!/1300\s+Inventory Asset/.test(body), "nor does Inventory");
}
await page.screenshot({ path: SHOTS + "47-profit-and-loss.png" });

/* ── the balance sheet balances ───────────────────────────────────── */
await page.goto(BASE + BS, { waitUntil: "networkidle" });
ok((await page.locator('[data-state="balanced"]').count()) === 1,
  "the balance sheet reports itself as balanced");
const assets = await figure("totalAssets");
const liabsEquity = await figure("totalLiabilitiesAndEquity");
const equity = await figure("totalEquity");
const liabilities = await figure("total:Liabilities");
const prior = await figure("priorYearEarnings");
const current = await figure("currentYearEarnings");

ok(Math.abs(await figure("difference")) < 0.005, "the difference is 0.00");
ok(Math.abs(assets - liabsEquity) < 0.005,
  "assets equal liabilities plus equity: " + assets.toFixed(2));
ok(Math.abs(equity - (liabilities === 0 ? equity : liabsEquity - liabilities)) < 0.005,
  "and equity is the remainder");
ok((await page.locator('[data-figure="priorYearEarnings"]').count()) === 1,
  "the prior-year earnings line is present");
ok((await page.locator('[data-figure="currentYearEarnings"]').count()) === 1,
  "and the current fiscal year's");
{
  const body = await page.textContent("body");
  ok(/not yet closed/i.test(body),
    "the statement explains that they are computed because nothing closes them out");
}
await page.screenshot({ path: SHOTS + "48-balance-sheet.png" });

/* ── THE CROSS-CHECK: the two statements agree ────────────────────── */
ok(Math.abs(current - net) < 0.005,
  "the balance sheet's current-year earnings IS the P&L's net income (" +
    net.toFixed(2) + ") — two different builders, one answer");

/* Dropping the earnings lines would break it, which is the point of them. */
ok(Math.abs(assets - (liabilities + (equity - prior - current))) > 0.005,
  "and without those two lines the statement would NOT balance");

/* ── posting moves both, and the identity survives ────────────────── */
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
await page.fill("#je-memo", "Suite 15 — rent accrual to move both statements");
await pickAccount(1, "6100 Rent");
await page.fill('input[aria-label="Debit for line 1"]', "1000.00");
await pickAccount(2, "2100 Company Credit Card");
await page.fill('input[aria-label="Credit for line 2"]', "1000.00");
await page.click("#je-post");
await page.waitForSelector("text=/Posted JE/i", { timeout: 20000 });
const jeNo = (await page.textContent("body")).match(/Posted (JE-?[A-Za-z0-9-]+)/)?.[1];
ok(Boolean(jeNo), "a 1,000.00 rent accrual posts: " + jeNo);

await page.goto(BASE + PL, { waitUntil: "networkidle" });
ok(Math.abs((await figure("total:Expenses")) - (expenses + 1000)) < 0.005,
  "the P&L's expenses are 1,000.00 higher");
ok(Math.abs((await figure("netIncome")) - (net - 1000)) < 0.005,
  "and net income 1,000.00 lower");

await page.goto(BASE + BS, { waitUntil: "networkidle" });
ok(Math.abs((await figure("total:Liabilities")) - (liabilities + 1000)) < 0.005,
  "the balance sheet's liabilities are 1,000.00 higher");
ok(Math.abs((await figure("currentYearEarnings")) - (current - 1000)) < 0.005,
  "current-year earnings 1,000.00 lower");
ok(Math.abs((await figure("totalAssets")) - assets) < 0.005,
  "assets are unchanged — the entry never touched one");
ok(Math.abs(await figure("difference")) < 0.005,
  "and the statement STILL balances: the liability rose exactly as equity fell");
ok((await page.locator('[data-state="balanced"]').count()) === 1, "and it says so");

/* ── a period with nothing in it ──────────────────────────────────── */
await page.goto(BASE + PL + "?from=2020-01-01&to=2020-01-31", { waitUntil: "networkidle" });
{
  const body = await page.textContent("body");
  ok(/Nothing was posted in this period/i.test(body),
    "a period with no activity says so rather than showing a blank table");
  ok(Math.abs(await figure("netIncome")) < 0.005, "and nets to 0.00");
}

/* ── put it back ──────────────────────────────────────────────────── */
await page.goto(BASE + "/dashboard/accounting/journal", { waitUntil: "networkidle" });
{
  const href = await page
    .locator("tr", { hasText: jeNo })
    .first()
    .locator("a")
    .first()
    .getAttribute("href");
  await page.goto(BASE + href, { waitUntil: "networkidle" });
  await page.click("#je-reverse");
  await page.waitForTimeout(300);
  await dialog(page)
    .locator('input[aria-label="Reversal reason"]')
    .fill("Suite 15 reversing its own accrual");
  await dialog(page).locator("#je-reverse-confirm").click();
  await page.waitForSelector("text=/Reversed/i", { timeout: 20000 });
}
await page.goto(BASE + PL, { waitUntil: "networkidle" });
ok(Math.abs((await figure("netIncome")) - net) < 0.005,
  "after reversal the P&L is back where it started");
await page.goto(BASE + BS, { waitUntil: "networkidle" });
ok(Math.abs((await figure("totalAssets")) - assets) < 0.005, "and so is the balance sheet");
ok(Math.abs(await figure("difference")) < 0.005, "still balanced");

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
