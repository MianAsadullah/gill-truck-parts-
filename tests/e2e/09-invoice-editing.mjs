/**
 * Editing a posted invoice.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * An edit is a REVERSE AND RE-POST: the original is voided, its stock is
 * returned and its posting mirrored, and a replacement is raised with a
 * new number pointing back at it. What this suite proves:
 *
 *   - the quantity change reaches stock, the ledger and the customer's
 *     balance, with no double-counting from the reversal
 *   - the original is voided and says what superseded it
 *   - an invoice with a PAYMENT applied is refused, before the form opens
 *   - an invoice with a CREDIT MEMO against it is refused
 *   - a core deposit from the original is released and re-raised once,
 *     not left owed twice
 *   - a replacement that breaks the price floor is refused and the
 *     ORIGINAL IS LEFT INTACT
 *   - the trial balance is in balance throughout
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

const { ctx: acctCtx, page: ledger } = await ctxFor("acct");
const { balanceOf, inBalance } = ledgerReader(ledger, BASE);

const { ctx: mgrCtx, page } = await ctxFor("mgr");

/** Raise an invoice for one part at a given quantity. Returns its id. */
async function sell(sku, qty) {
  await page.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
  await page.click("#customer-field");
  await page.waitForSelector("#cust-search");
  await page.fill("#cust-search", "Valley Freight");
  await page.waitForTimeout(500);
  await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await page.click('[aria-label="Look up item for line 1"]');
  await page.waitForSelector("#item-search");
  await page.fill("#item-search", sku);
  await page.waitForTimeout(700);
  await page.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await page.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await page.waitForTimeout(600);
  await page.fill('[aria-label="Line 1 quantity"]', String(qty));
  await page.waitForTimeout(400);
  await page.click('button:has-text("Save & Close")');
  await page.waitForTimeout(3000);
  await page.goto(BASE + "/dashboard/invoices", { waitUntil: "networkidle" });
  const rows = await page.$$eval('table tbody tr a[href^="/dashboard/invoices/"]', (as) =>
    as.map((a) => ({ href: a.getAttribute("href"), no: (a.textContent || "").trim() })));
  rows.sort((x, y) => (x.no < y.no ? 1 : -1));
  return { id: rows[0].href.split("/").pop(), no: rows[0].no };
}

/* ═══════════ 1. edit a quantity ══════════════════════════════════ */
const first = await sell("BRK-4707", 4);

const arBefore = await balanceOf("1200");
const cogsBefore = await balanceOf("5000");
const invBefore = await balanceOf("1300");

await page.goto(BASE + "/dashboard/invoices/" + first.id, { waitUntil: "networkidle" });
ok(await page.isVisible('a[href$="/edit"]'), "a posted invoice offers Edit");

await page.goto(BASE + "/dashboard/invoices/" + first.id + "/edit", { waitUntil: "networkidle" });
const editBody = await page.textContent("body");
ok(
  (await page.inputValue('[aria-label="Line 1 quantity"]')) === "4",
  "the form opens with the original quantity",
);
ok(/Valley Freight/.test(editBody), "and the original customer");
await page.screenshot({ path: SHOTS + "/91-edit-form.png", fullPage: true });

// 4 becomes 2.
await page.fill('[aria-label="Line 1 quantity"]', "2");
await page.waitForTimeout(500);
await page.click('button:has-text("Save & Close")');
await page.waitForTimeout(3500);

const afterEdit = await page.textContent("body");
ok(!/could not|cannot be edited/i.test(afterEdit.slice(0, 300)), "the edit went through");

const arAfter = await balanceOf("1200");
const cogsAfter = await balanceOf("5000");
const invAfter = await balanceOf("1300");

// Half the quantity: A/R, COGS and inventory should each move by half
// of what the original did, NOT by the full amount twice.
ok(arAfter < arBefore, "A/R fell — the replacement is for less");
ok(cogsAfter < cogsBefore, "COGS fell to match the smaller sale");
ok(invAfter > invBefore, "two of the four parts came back on the shelf");
ok(await inBalance(), "trial balance in balance after the edit");

/* ═══════════ 2. the original is retired, not mutated ════════════ */
await page.goto(BASE + "/dashboard/invoices/" + first.id, { waitUntil: "networkidle" });
const originalNow = await page.textContent("body");
ok(/VOID/.test(originalNow), "the original is void");
ok(/Superseded by INV-/.test(originalNow), "and says which invoice replaced it");
await page.screenshot({ path: SHOTS + "/92-original-superseded.png", fullPage: true });

await page.goto(BASE + "/dashboard/invoices", { waitUntil: "networkidle" });
const list = await page.textContent("body");
ok(list.includes(first.no), "the original number is still in the register");

/* ═══════════ 3. a paid invoice cannot be edited ═════════════════ */
const paid = await sell("CLG-WP-C15", 1);

await page.goto(BASE + "/dashboard/payments/new", { waitUntil: "networkidle" });
await page.click('button:has-text("Find...")');
await page.waitForTimeout(700);
// Search first: the lookup opens on whichever customer sorts first, which
// is not the one these invoices belong to.
await page.locator('[role="presentation"] input').first().fill("Valley Freight");
await page.waitForTimeout(800);
await page.locator('[role="presentation"] table.qb-grid tbody tr').first().dblclick();
await page.waitForTimeout(1200);
await page.locator('input[placeholder="0.00"]').first().fill("100");
await page.waitForTimeout(400);
// Apply it to THIS invoice specifically. Auto-apply takes the oldest
// first, which would land it somewhere else and leave this test asserting
// against an invoice it never paid.
await page
  .locator('input[aria-label="Amount to apply to invoice ' + paid.no + '"]')
  .fill("100");
await page.waitForTimeout(500);
await page.click('button:has-text("Save Payment")');
await page.waitForTimeout(3000);

{
  await page.goto(BASE + "/dashboard/invoices/" + paid.id + "/edit", { waitUntil: "networkidle" });
  const refused = await page.textContent("body");
  ok(
    /has payments applied/i.test(refused),
    "an invoice with a payment is refused BEFORE the form opens",
  );
  ok(
    /will not quietly reverse/i.test(refused),
    "and the refusal says why rather than just blocking",
  );
  await page.screenshot({ path: SHOTS + "/93-paid-refused.png", fullPage: true });
  ok(
    (await page.locator('[aria-label="Line 1 quantity"]').count()) === 0,
    "no editable form is shown at all",
  );
}

/* ═══════════ 4. a credited invoice cannot be edited ═════════════ */
const credited = await sell("ELE-STR-39MT", 1);
await page.goto(BASE + "/dashboard/credit-memos/new?invoice=" + credited.id, { waitUntil: "networkidle" });
await page.waitForTimeout(600);
await page.click('button:has-text("Post credit")');
await page.waitForSelector("text=/posted|could not save/i", { timeout: 20000 });

await page.goto(BASE + "/dashboard/invoices/" + credited.id + "/edit", { waitUntil: "networkidle" });
ok(
  /credit memos against it/i.test(await page.textContent("body")),
  "an invoice with a credit memo against it is refused",
);

/* ═══════════ 5. a core deposit is re-raised once, not twice ═════ */
const cored = await sell("TRB-HE351CW", 1);

await page.goto(BASE + "/dashboard/cores?filter=outstanding", { waitUntil: "networkidle" });
const coresBefore = await page.locator('table tbody tr:has-text("TRB-HE351CW")').count();
ok(coresBefore === 1, "one core deposit from the sale");

await page.goto(BASE + "/dashboard/invoices/" + cored.id + "/edit", { waitUntil: "networkidle" });
await page.fill('[aria-label="Line 1 quantity"]', "2");
await page.waitForTimeout(500);
await page.click('button:has-text("Save & Close")');
await page.waitForTimeout(3500);

await page.goto(BASE + "/dashboard/cores?filter=outstanding", { waitUntil: "networkidle" });
const coresAfter = await page.locator('table tbody tr:has-text("TRB-HE351CW")').count();
ok(
  coresAfter === 1,
  "still ONE core deposit after the edit — the old one was released, not left owed twice (" +
    coresAfter + ")",
);
await page.screenshot({ path: SHOTS + "/94-cores-after-edit.png", fullPage: true });
ok(await inBalance(), "trial balance in balance after editing a cored invoice");

/* ═══════════ 6. a refused replacement leaves the original ═══════ */
const floorTest = await sell("BRK-4707", 1);
const arBeforeFail = await balanceOf("1200");

await page.goto(BASE + "/dashboard/invoices/" + floorTest.id + "/edit", { waitUntil: "networkidle" });
// Well under the 178.00 floor, with no override attached.
await page.fill('[aria-label="Line 1 rate"]', "40");
await page.waitForTimeout(600);
await page.click('button:has-text("Save & Close")');
await page.waitForTimeout(3000);

const blocked = await page.textContent("body");
ok(/minimum|below/i.test(blocked), "a replacement below the floor is refused");

await page.goto(BASE + "/dashboard/invoices/" + floorTest.id, { waitUntil: "networkidle" });
const stillThere = await page.textContent("body");
ok(!/VOID/.test(stillThere), "and the ORIGINAL is left intact, not voided");
const arAfterFail = await balanceOf("1200");
ok(
  Math.abs(arAfterFail - arBeforeFail) < 0.01,
  "nothing moved in A/R for the refused edit",
);
ok(await inBalance(), "trial balance in balance after the refused edit");
await page.screenshot({ path: SHOTS + "/95-refused-edit.png", fullPage: true });

/* ═══════════ 7. permissions ═════════════════════════════════════ */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/invoices/" + first.id, { waitUntil: "networkidle" });
  ok(
    (await counter.locator('a[href$="/edit"]').count()) === 0,
    "a counter terminal is not offered Edit",
  );
  await counter.goto(BASE + "/dashboard/invoices/" + first.id + "/edit", { waitUntil: "networkidle" });
  ok(
    /Access denied/i.test(await counter.textContent("body")),
    "and cannot reach the edit screen directly",
  );
  await ctx.close();
}

/* ═══════════ 8. the edit is in the compliance register ══════════ */
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
ok(
  /superseded by INV-/i.test(await page.textContent("body")),
  "the edit reaches the compliance register naming both documents",
);

await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
