/**
 * The fixed asset register.
 *
 * The chart-of-accounts work added 1520 Accumulated Depreciation and 6600
 * Depreciation Expense, and the General Journal could post an entry between
 * them. Neither could say what the entry should BE — so the figure came out
 * of someone's head or a spreadsheet, every month, forever.
 *
 * What this proves:
 *   - the store manager cannot see the register at all (no view_gl)
 *   - entering an asset POSTS NOTHING: the cost was already on the books
 *     when the cheque was coded to 1500
 *   - the schedule's final month TRUES UP, so an asset is never
 *     depreciated by more than it cost
 *   - the monthly run posts one entry and is safe to click twice — the
 *     database refuses a second charge for the same asset-month
 *   - a disposal removes BOTH balances and books the gain or loss, rather
 *     than crediting the asset and debiting the bank
 *
 * Needs 1520 to exist, which suite 14 creates. In the ordered suite that
 * has already happened; run alone against a fresh seed, the Enter-an-asset
 * screen says what is missing rather than failing.
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
import { ledgerReader, parseAccounting, followLink } from "./_ledger.mjs";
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
const REG = "/dashboard/accounting/assets";

/* ── who may see it ───────────────────────────────────────────────── */
{
  const { ctx, page } = await ctxFor("mgr");
  await page.goto(BASE + REG, { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await page.textContent("body")),
    "the store manager cannot see the fixed asset register");
  await ctx.close();
}

const { ctx: acctCtx, page } = await ctxFor("acct");
const { balanceOf } = ledgerReader(page, BASE);
const figure = async (f) =>
  parseAccounting(await page.locator('[data-figure="' + f + '"]').first().textContent());

async function pick(id, prefix) {
  const value = await page.$eval(
    "#" + id,
    (el, pfx) => {
      const o = [...el.options].find((x) => x.textContent.trim().startsWith(pfx));
      return o ? o.value : "";
    },
    prefix,
  );
  if (!value) throw new Error("no option starting with " + prefix + " in #" + id);
  await page.selectOption("#" + id, value);
}

await page.goto(BASE + REG, { waitUntil: "networkidle" });
ok(!/Access denied/i.test(await page.textContent("body")), "the accountant can");
ok((await page.locator('[data-state="ties"]').count()) === 1,
  "the register reconciles itself against the ledger before anyone trusts it");

/* ── enter an asset ───────────────────────────────────────────────── */
const today = new Date();
const firstOfMonth =
  today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-01";

/*
 * Read the ledger BEFORE opening the form. `balanceOf` navigates to the
 * trial balance to read it, so calling it halfway through filling a form
 * silently leaves the page — and the next click finds nothing.
 */
const costBefore = await balanceOf("1500");
const accumBefore = await balanceOf("1520");
const expenseBefore = await balanceOf("6600");

await page.goto(BASE + REG + "/new", { waitUntil: "networkidle" });
if (/two fixed-asset accounts first/i.test(await page.textContent("body"))) {
  console.log("");
  console.log("  The chart has no accumulated-depreciation account. Suite 14");
  console.log("  creates 1520; run the ordered suite, or add it by hand.");
  console.log("");
  await acctCtx.close();
  await b.close();
  process.exit(1);
}

await page.fill("#asset-description", "Two-post vehicle hoist, bay 3");
await page.fill("#asset-cost", "10000");
await page.fill("#asset-salvage", "0");
await page.fill("#asset-life", "36");
await page.fill("#asset-in-service", firstOfMonth);
await pick("asset-cost-account", "1500");
await pick("asset-accum-account", "1520");
await pick("asset-expense-account", "6600");
await page.waitForTimeout(300);

/* THE TRAP, previewed before anything is saved. */
ok(Math.abs((await figure("base")) - 10000) < 0.005, "the depreciable base is 10,000.00");
ok(Math.abs((await figure("monthly")) - 277.78) < 0.005,
  "10,000 over 36 months is 277.78 a month");
ok(Math.abs((await figure("finalMonth")) - 277.7) < 0.005,
  "and the FINAL month trues up to 277.70 — 36 × 277.78 would be 10,000.08");
await page.screenshot({ path: SHOTS + "57-asset-preview.png" });

await page.click("#asset-save");
await page.waitForURL("**/accounting/assets", { timeout: 20000 });
let assetNo = null;
{
  const body = await page.textContent("body");
  assetNo = (body.match(/FA-\d{4}/) ?? [])[0] ?? null;
  ok(Boolean(assetNo), "the asset is entered as " + assetNo);
}

/* Entering it posted nothing — the cheque that bought it was the posting. */
ok(Math.abs((await balanceOf("1500")) - costBefore) < 0.005,
  "entering the asset posted NOTHING to 1500 — the cost was already on the books");
ok(Math.abs((await balanceOf("1520")) - accumBefore) < 0.005, "nor to 1520");

/* And the register now disagrees with the ledger, as a warning not a refusal. */
await page.goto(BASE + REG, { waitUntil: "networkidle" });
{
  const drifting = (await page.locator('[data-state="drift"]').count()) === 1;
  ok(drifting,
    "the register now reports a difference against the asset accounts — the hoist is in the register and its cost is not in 1500");
  if (drifting) {
    const t = await page.locator('[data-state="drift"]').textContent();
    ok(/warning, not a refusal/i.test(t),
      "and says plainly that this is a warning, because equipment bought by cheque is a real posting");
  }
}

/* ── the monthly run ──────────────────────────────────────────────── */
ok((await page.locator("[data-due]").count()) >= 1, "the register shows depreciation due");
await page.click("#dep-run");
await page.waitForTimeout(2500);
{
  const body = await page.textContent("body");
  ok(/Depreciation posted/i.test(body), "the run posts");
  ok(/277\.78/.test(body), "for 277.78 — one month of this asset");
}
await page.screenshot({ path: SHOTS + "58-depreciation-run.png" });

ok(Math.abs((await balanceOf("6600")) - (expenseBefore + 277.78)) < 0.005,
  "6600 Depreciation Expense is 277.78 higher");
ok(Math.abs((await balanceOf("1520")) - (accumBefore - 277.78)) < 0.005,
  "and 1520 is 277.78 lower — a contra-asset in credit");

/* Clicking it again charges nothing: the database refuses a second charge
 * for the same asset-month. */
await page.goto(BASE + REG, { waitUntil: "networkidle" });
await page.click("#dep-run");
await page.waitForTimeout(2000);
{
  const body = await page.textContent("body");
  ok(/already charged|Nothing to depreciate|already up to date/i.test(body),
    "running the same month again charges nothing and says so");
}
ok(Math.abs((await balanceOf("6600")) - (expenseBefore + 277.78)) < 0.005,
  "and the expense has NOT doubled");

/* ── the schedule on the detail screen ───────────────────────────── */
await page.goto(BASE + REG, { waitUntil: "networkidle" });
await followLink(page, BASE, page.locator('tr[data-asset="' + assetNo + '"] a').first());
{
  const body = await page.textContent("body");
  ok(/true-up/i.test(body), "the schedule labels the final month as a true-up");
  ok((await page.locator("[data-posted]").count()) === 1,
    "exactly one month shows as posted");
  const rows = await page.locator("tr[data-period]").count();
  ok(rows === 36, "the schedule runs the asset's full 36 months, got " + rows);
}
await page.screenshot({ path: SHOTS + "59-asset-schedule.png" });

/* ── disposal removes BOTH balances ──────────────────────────────── */
const bankBefore = await balanceOf("1000");
const lossBefore = await balanceOf("6950");
const costAt = await balanceOf("1500");
const accumAt = await balanceOf("1520");

// Back to the asset, since reading those four balances navigated away.
await page.goto(BASE + REG, { waitUntil: "networkidle" });
await followLink(page, BASE, page.locator('tr[data-asset="' + assetNo + '"] a').first());

await page.click("#dispose-open");
await page.waitForTimeout(400);
{
  const d = dialog(page);
  await d.locator("#dispose-proceeds").fill("9000");
  await page.waitForTimeout(250);
  ok(Math.abs((await figure("disposeBook")) - 9722.22) < 0.005,
    "book value is 10,000 less the 277.78 already expensed = 9,722.22");
  ok(Math.abs((await figure("disposeGainLoss")) - 722.22) < 0.005,
    "selling for 9,000 is a 722.22 LOSS — not the 1,000 a naive entry would show");
  await d.locator("#dispose-reason").fill("Sold to Fresno Equipment Resale");
  await d.locator("#dispose-confirm").click();
}
await page.waitForTimeout(2800);
await page.screenshot({ path: SHOTS + "60-asset-disposed.png" });

ok(Math.abs((await balanceOf("1500")) - (costAt - 10000)) < 0.005,
  "the full 10,000 cost comes off 1500");
ok(Math.abs((await balanceOf("1520")) - (accumAt + 277.78)) < 0.005,
  "the accumulated depreciation comes off 1520 too — the entry nobody remembers");
ok(Math.abs((await balanceOf("1000")) - (bankBefore + 9000)) < 0.005,
  "the 9,000 of proceeds lands in the bank");
ok(Math.abs((await balanceOf("6950")) - (lossBefore + 722.22)) < 0.005,
  "and 722.22 goes to 6950 Loss on Asset Disposal");

await page.goto(BASE + REG, { waitUntil: "networkidle" });
{
  const row = await page.locator('tr[data-asset="' + assetNo + '"]').textContent();
  ok(/DISPOSED/.test(row), "the register marks it disposed");
}

await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
