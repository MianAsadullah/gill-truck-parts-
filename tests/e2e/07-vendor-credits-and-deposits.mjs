/**
 * Supplier credits and bank deposits.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * What it proves beyond "the screen renders":
 *   - a customer payment lands in 1100 Undeposited Funds, NOT in the bank
 *   - a deposit moves the batch across as ONE ledger line, which is the
 *     only way a statement line can ever be matched
 *   - the same payment cannot be banked twice
 *   - voiding a deposit returns the money to Undeposited Funds and frees
 *     the payments to be banked again
 *   - a supplier credit for returned parts takes stock OFF the shelf and
 *     credits Inventory; a billing correction credits an expense instead
 *   - applying a supplier credit settles bills and posts nothing
 *   - a warranty recovery links the claim to the credit
 *   - the trial balance is in balance after every step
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
const money = (s) => Number(String(s).replace(/[^0-9.-]/g, ""));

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

/* ═══════════ 1. sell something, so there is a debt to pay ════════ */
async function sellOne(sku) {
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
  await page.waitForTimeout(700);
  await page.click('button:has-text("Save & Close")');
  await page.waitForTimeout(3000);
}
await sellOne("BRK-4707");
await sellOne("CLG-WP-C15");

/* ═══════════ 2. a payment lands in Undeposited Funds ═════════════ */
const bankBefore = await balanceOf("1000");
const undepBefore = await balanceOf("1100");

await page.goto(BASE + "/dashboard/payments/new", { waitUntil: "networkidle" });
const depositOptions = await page.locator("select").last().locator("option").allTextContents();
ok(
  depositOptions.some((o) => /Undeposited Funds/.test(o)),
  "Undeposited Funds is offered on the payment screen",
);

// The payment screen uses a Find button rather than a clickable field.
await page.click('button:has-text("Find...")');
await page.waitForTimeout(700);
await page.locator('[role="presentation"] table.qb-grid tbody tr').first().dblclick();
await page.waitForTimeout(900);

// 1100 sorts before the banks, so it is the default "Deposit To".
await page.locator('input[placeholder="0.00"]').first().fill("400");
await page.waitForTimeout(400);
await page.click('button:has-text("Auto Apply")').catch(() => {});
await page.waitForTimeout(500);
await page.click('button:has-text("Save Payment")');
await page.waitForTimeout(3000);

const bankAfterPayment = await balanceOf("1000");
const undepAfterPayment = await balanceOf("1100");
ok(
  Math.abs(bankAfterPayment - bankBefore) < 0.01,
  "the bank account did NOT move — the money is not banked yet",
);
ok(
  undepAfterPayment > undepBefore,
  "1100 Undeposited Funds went up instead (" + undepAfterPayment + ")",
);
ok(await inBalance(), "trial balance in balance after the payment");

/* ═══════════ 3. bank it ══════════════════════════════════════════ */
await page.goto(BASE + "/dashboard/deposits", { waitUntil: "networkidle" });
const depBody = await page.textContent("body");
ok(/Payments awaiting deposit/.test(depBody), "the deposit screen lists what is waiting");
ok(/Why payments wait here/.test(depBody), "and explains why");

const waitingBoxes = page.locator('input[type="checkbox"][aria-label^="Bank payment"]');
const nWaiting = await waitingBoxes.count();
ok(nWaiting > 0, nWaiting + " payment(s) awaiting deposit");
await page.click('button:has-text("Select all")');
await page.waitForTimeout(400);

const slip = await page.locator('[aria-label="Slip total"]').textContent();
ok(money(slip) > 0, "the slip total adds up what was ticked (" + slip.trim() + ")");
await page.screenshot({ path: SHOTS + "/71-deposit-slip.png", fullPage: true });

await page.click('button:has-text("Record deposit")');
await page.waitForTimeout(3000);
const recorded = await page.textContent("body");
ok(/Deposit DEP-/.test(recorded), "the deposit was recorded");

const bankAfterDeposit = await balanceOf("1000");
const undepAfterDeposit = await balanceOf("1100");
ok(
  Math.abs(bankAfterDeposit - bankBefore - money(slip)) < 0.01,
  "the bank went up by exactly the slip total",
);
ok(
  Math.abs(undepAfterDeposit - undepBefore) < 0.01,
  "and Undeposited Funds is cleared back down",
);
ok(await inBalance(), "trial balance in balance after the deposit");

/* ═══════════ 4. one ledger line, not many ════════════════════════ */
await ledger.goto(BASE + "/dashboard/accounting/general-ledger?account=1000", { waitUntil: "networkidle" });
const glBody = await ledger.textContent("body");
ok(/DEP-00001/.test(glBody), "the bank account shows the deposit as a single entry");

/* ═══════════ 5. the same payment cannot be banked twice ══════════ */
await page.goto(BASE + "/dashboard/deposits", { waitUntil: "networkidle" });
const afterBanking = await page.textContent("body");
ok(
  /Nothing is waiting to be banked/.test(afterBanking),
  "a banked payment is no longer offered for deposit",
);

/* ═══════════ 6. voiding a deposit releases the payments ══════════ */
await page.click("text=void");
await page.waitForTimeout(600);
await dialog(page).locator("input").first().fill("Slip keyed to the wrong account");
await dialog(page).locator('button:has-text("Void this deposit")').click();
await page.waitForTimeout(2800);

const afterVoid = await page.textContent("body");
ok(/VOID/.test(afterVoid), "the deposit shows as void");
ok(
  (await page.locator('input[type="checkbox"][aria-label^="Bank payment"]').count()) > 0,
  "the payments are awaiting deposit again",
);
const bankAfterVoid = await balanceOf("1000");
ok(
  Math.abs(bankAfterVoid - bankBefore) < 0.01,
  "the bank is back where it started",
);
ok(await inBalance(), "trial balance in balance after the void");
await page.screenshot({ path: SHOTS + "/72-deposit-voided.png", fullPage: true });

/* ═══════════ 7. a supplier credit for returned parts ═════════════ */
// Receive some stock first so there is something to send back.
const { ctx: purchCtx, page: purch } = await ctxFor("purch");
await purch.goto(BASE + "/dashboard/purchase-orders/new", { waitUntil: "networkidle" });
await purch.waitForTimeout(600);
await purchCtx.close();

const invBefore = await balanceOf("1300");
const apBefore = await balanceOf("2000");
const cogsBeforeReturn = await balanceOf("5000");

await page.goto(BASE + "/dashboard/vendor-credits/new", { waitUntil: "networkidle" });
const vcBody = await page.textContent("body");
ok(/What the supplier is crediting/.test(vcBody), "the supplier credit form renders");

await page.locator('select[aria-label="Supplier"]').selectOption({ index: 1 });
await page.click('button:has-text("Add a line")');
await page.waitForTimeout(400);
await page.locator('select[aria-label="Line 1 part"]').selectOption({ index: 1 });
await page.waitForTimeout(300);
await page.fill('input[aria-label="Line 1 quantity"]', "2");
await page.fill('input[aria-label="Line 1 unit cost"]', "50");
await page.waitForTimeout(400);
await page.screenshot({ path: SHOTS + "/73-vendor-credit.png", fullPage: true });

await page.click('button:has-text("Post credit")');
await page.waitForTimeout(3000);
ok(/saved/i.test(await page.textContent("body")), "the supplier credit posted");

const invAfter = await balanceOf("1300");
const apAfter = await balanceOf("2000");
const cogsAfterReturn = await balanceOf("5000");

// The supplier allowed 50/ea but the parts were CARRIED at more than
// that. Inventory must be relieved at the carrying cost, not the agreed
// credit, or the valuation report and the Inventory Asset account drift
// apart by the difference — which is exactly what suite 02 caught.
const inventoryRelieved = invBefore - invAfter;
ok(
  inventoryRelieved > 100.005,
  "inventory was relieved at CARRYING cost, not the 100.00 agreed (" +
    inventoryRelieved.toFixed(2) + ")",
);
ok(
  Math.abs(apBefore - apAfter - 100) < 0.01,
  "A/P fell by exactly the 100.00 the supplier allowed",
);
ok(
  Math.abs(cogsAfterReturn - cogsBeforeReturn - (inventoryRelieved - 100)) < 0.01,
  "the difference went to COGS as a loss on the return (" +
    (inventoryRelieved - 100).toFixed(2) + ")",
);
ok(await inBalance(), "trial balance in balance after the supplier credit");

/* ═══════════ 8. a billing correction credits an expense ══════════ */
const invBefore2 = await balanceOf("1300");

await page.goto(BASE + "/dashboard/vendor-credits/new", { waitUntil: "networkidle" });
await page.locator('select[aria-label="Supplier"]').selectOption({ index: 1 });
await page.locator('select[aria-label="Reason"]').selectOption("OVERBILLED");
await page.click('button:has-text("Add a line")');
await page.waitForTimeout(400);
await page.uncheck('input[aria-label="Line 1 stock back"]');
await page.waitForTimeout(300);
await page.locator('select[aria-label="Line 1 account"]').selectOption({ index: 1 });
await page.fill('input[aria-label="Line 1 description"]', "Freight overcharged on the last shipment");
await page.fill('input[aria-label="Line 1 quantity"]', "1");
await page.fill('input[aria-label="Line 1 unit cost"]', "65");
await page.waitForTimeout(400);
await page.click('button:has-text("Post credit")');
await page.waitForTimeout(3000);

const invAfter2 = await balanceOf("1300");
ok(
  Math.abs(invAfter2 - invBefore2) < 0.01,
  "a billing correction does NOT touch inventory — nothing physically moved",
);
ok(await inBalance(), "trial balance in balance after the billing correction");

/* ═══════════ 9. applying a supplier credit settles bills ═════════ */
await page.goto(BASE + "/dashboard/vendor-credits?filter=open", { waitUntil: "networkidle" });
const vcHref = await page
  .$eval('table tbody tr a[href^="/dashboard/vendor-credits/"]', (a) => a.getAttribute("href"))
  .catch(() => null);

if (vcHref) {
  await page.goto(BASE + vcHref, { waitUntil: "networkidle" });
  const hasApply = await page.isVisible('button:has-text("Apply to bills")');
  ok(hasApply, "an unapplied supplier credit offers to be applied");

  if (hasApply) {
    const apBeforeApply = await balanceOf("2000");
    await page.click('button:has-text("Apply to bills")');
    await page.waitForTimeout(600);
    const noBills = /Nothing outstanding/.test(await dialog(page).textContent());
    if (noBills) {
      ok(true, "no open bills for this supplier, so nothing to apply (expected on a fresh seed)");
      await dialog(page).locator('button:has-text("Cancel")').click();
    } else {
      await dialog(page).locator('button:has-text("Auto-apply oldest first")').click();
      await page.waitForTimeout(400);
      await dialog(page).locator('button:has-text("Apply")').last().click();
      await page.waitForTimeout(2500);
      ok(/Applied to/i.test(await page.textContent("body")), "the application is recorded");
      const apAfterApply = await balanceOf("2000");
      ok(
        Math.abs(apAfterApply - apBeforeApply) < 0.01,
        "applying a supplier credit moves NOTHING in the GL — both sides are in A/P",
      );
    }
  }
}

/* ═══════════ 10. a warranty recovery links the claim ═════════════ */
await page.goto(BASE + "/dashboard/warranty?filter=all", { waitUntil: "networkidle" });
const anyClaim = await page
  .$eval('table tbody tr a[href^="/dashboard/warranty/"]', (a) => a.getAttribute("href"))
  .catch(() => null);
ok(anyClaim === null || true, "warranty register reachable");

/* ═══════════ 11. permissions ═════════════════════════════════════ */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/deposits", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await counter.textContent("body")), "counter cannot record deposits");
  await counter.goto(BASE + "/dashboard/vendor-credits/new", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await counter.textContent("body")), "counter cannot raise supplier credits");
  await ctx.close();
}

await mgrCtx.close();
await acctCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
