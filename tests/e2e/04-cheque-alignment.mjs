/**
 * Cheque stock and print alignment.
 *
 * The point of these checks is that an offset typed into Settings actually
 * reaches the paper. It is easy to build a settings screen that saves a
 * number nobody reads; this asserts the transform on the printable cheque
 * changes to match, which is the only thing the operator cares about.
 *
 *   node tests/e2e/04-cheque-alignment.mjs
 */

import pw from "playwright";
const { chromium } = pw;
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const SHOTS = new URL("./screenshots/", import.meta.url).pathname;
import fs from "fs";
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
  const ctx = await b.newContext({ viewport: { width: 1672, height: 1100 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page, user);
  return { ctx, page };
}

/* ═════════════ 1. who may change alignment ═════════════════════════ */
{
  const { ctx, page } = await ctxFor("counter");
  await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
  const body = await page.textContent("body");
  ok(/Access denied/i.test(body), "counter is denied Preferences entirely");
  await page.goto(BASE + "/dashboard/cheques/alignment", { waitUntil: "networkidle" });
  ok(!/TEST PAGE/.test(await page.textContent("body")), "counter cannot reach the test page");
  await ctx.close();
}
{
  // The accountant has no admin.settings but does have
  // banking.manage_templates: they should see the alignment controls and
  // nothing else on the page.
  const { ctx, page } = await ctxFor("acct");
  await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
  const body = await page.textContent("body");
  ok(/Cheque Stock & Print Alignment/.test(body), "accountant sees the alignment section");
  ok(!/Permission Matrix/.test(body), "accountant does NOT see the permission matrix");
  ok(!/Legal name/.test(body), "accountant does NOT see company details");
  await page.screenshot({ path: SHOTS + "/41-settings-accountant.png", fullPage: true });
  await ctx.close();
}

/* ═════════════ 2. admin sees everything ════════════════════════════ */
const { ctx: adminCtx, page } = await ctxFor("admin");
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
const adminBody = await page.textContent("body");
ok(/Permission Matrix/.test(adminBody), "admin still sees the permission matrix");
ok(/Cheque Stock & Print Alignment/.test(adminBody), "admin sees the alignment section");

/* ═════════════ 3. the offset reaches the paper ═════════════════════ */

/** The translate() the print route applies, as the browser computes it. */
async function printedTransform(p, templateName) {
  await p.goto(BASE + "/dashboard/cheques", { waitUntil: "networkidle" });
  const href = await p.$eval(
    'table tbody tr a[href^="/dashboard/cheques/"]',
    (a) => a.getAttribute("href"),
  );
  await p.goto(BASE + href + "/print", { waitUntil: "networkidle" });
  return p.evaluate(() => {
    const el = document.querySelector('[style*="translate"]');
    return el ? getComputedStyle(el).transform : null;
  });
}

const before = await printedTransform(page);
ok(before !== null, "printable cheque applies a transform (" + before + ")");

// Change the default stock's offsets in Settings.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
const xInput = page.locator('input[aria-label^="Horizontal offset"]').first();
const yInput = page.locator('input[aria-label^="Vertical offset"]').first();
await xInput.fill("3.5");
await yInput.fill("-2");
await page.waitForTimeout(300);
await page.screenshot({ path: SHOTS + "/42-alignment-edited.png" });

const saveBtn = page.locator('button:has-text("Save changes")').first();
ok(await saveBtn.isEnabled(), "Save enables once a value changes");
await saveBtn.click();
await page.waitForTimeout(2200);
const saved = await page.textContent("body");
ok(/Saved /.test(saved), "the save is confirmed");

// Reload and confirm it persisted.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  (await page.locator('input[aria-label^="Horizontal offset"]').first().inputValue()) === "3.5",
  "the horizontal offset persisted",
);
ok(
  (await page.locator('input[aria-label^="Vertical offset"]').first().inputValue()) === "-2",
  "the vertical offset persisted",
);

const after = await printedTransform(page);
ok(after !== before, "the printable cheque moved (" + before + " -> " + after + ")");
// 3.5mm and -2mm, as a matrix in CSS pixels: 1mm ~= 3.7795px.
const m = (after ?? "").match(/matrix\(([^)]+)\)/);
const parts = m ? m[1].split(",").map((v) => parseFloat(v.trim())) : [];
const dx = parts[4], dy = parts[5];
ok(
  Math.abs(dx - 3.5 * 3.7795) < 1.5,
  "horizontal translate is 3.5mm (" + (dx / 3.7795).toFixed(2) + "mm)",
);
ok(
  Math.abs(dy - -2 * 3.7795) < 1.5,
  "vertical translate is -2mm (" + (dy / 3.7795).toFixed(2) + "mm)",
);
await page.screenshot({ path: SHOTS + "/43-print-offset-applied.png", fullPage: true });

/* ═════════════ 4. the test page reflects it too ════════════════════ */
await page.goto(BASE + "/dashboard/cheques/alignment", { waitUntil: "networkidle" });
const testBody = await page.textContent("body");
ok(/TEST PAGE/.test(testBody), "the alignment test page renders");
ok(/3.5mm across/.test(testBody), "the test page states the current offset");
ok(!/MICR/.test(testBody) || /MICR LINE POSITION/.test(testBody), "test page shows no real MICR data");
ok(!/\\$/.test(testBody.split("TEST PAGE")[1] ?? ""), "test page carries no real amount");
await page.screenshot({ path: SHOTS + "/44-alignment-test-page.png", fullPage: true });

/* ═════════════ 5. bounds are enforced ══════════════════════════════ */
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.locator('input[aria-label^="Vertical offset"]').first().fill("99");
await page.waitForTimeout(250);
await page.locator('button:has-text("Save changes")').first().click();
await page.waitForTimeout(1800);
const bounded = await page.textContent("body");
ok(/limited to/i.test(bounded), "an out-of-range offset is refused with a reason");
await page.screenshot({ path: SHOTS + "/45-offset-out-of-range.png" });

// And the stored value is untouched.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  (await page.locator('input[aria-label^="Vertical offset"]').first().inputValue()) === "-2",
  "the rejected value was not stored",
);

/* ═════════════ 6. one decimal place only ═══════════════════════════ */
await page.locator('input[aria-label^="Vertical offset"]').first().fill("1.234");
await page.waitForTimeout(250);
await page.locator('button:has-text("Save changes")').first().click();
await page.waitForTimeout(1800);
ok(
  /one decimal place/i.test(await page.textContent("body")),
  "false precision below 0.1mm is refused",
);

/* ═════════════ 7. exactly one default ══════════════════════════════ */
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
const defaultBoxes = page.locator('input[type="checkbox"][aria-label^="Default stock"]');
const nStock = await defaultBoxes.count();
ok(nStock >= 2, "more than one cheque stock exists (" + nStock + ")");

let checkedBefore = 0;
for (let i = 0; i < nStock; i++) if (await defaultBoxes.nth(i).isChecked()) checkedBefore++;
ok(checkedBefore === 1, "exactly one stock is default to begin with");

// Make the LAST one default; the first must give it up.
await defaultBoxes.nth(nStock - 1).check();
await page.waitForTimeout(250);
await page.locator('button:has-text("Save changes")').last().click();
await page.waitForTimeout(2500);

await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
const boxesAfter = page.locator('input[type="checkbox"][aria-label^="Default stock"]');
let checkedAfter = 0;
for (let i = 0; i < (await boxesAfter.count()); i++) {
  if (await boxesAfter.nth(i).isChecked()) checkedAfter++;
}
ok(checkedAfter === 1, "still exactly one default after switching (" + checkedAfter + ")");

/* ═════════════ 8. the change is audited ════════════════════════════ */
// The audit screen defaults to the compliance register (sensitive entries
// only: overrides, denials, voids). An alignment change is logged but is
// NOT a compliance exception — it cannot change an amount — so it shows up
// under the full log rather than that register. Both facts are asserted.
await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
ok(
  !/cheque stock/i.test(await page.textContent("body")),
  "an alignment change does NOT clutter the compliance register",
);

await page.goto(BASE + "/dashboard/audit?sensitive=0", { waitUntil: "networkidle" });
const audit = await page.textContent("body");
ok(/cheque stock/i.test(audit), "the alignment change IS in the full audit trail");
ok(/offsetXmm|offsetYmm/.test(audit), "the audit entry names what moved");
await page.screenshot({ path: SHOTS + "/46-audit.png" });

await adminCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
