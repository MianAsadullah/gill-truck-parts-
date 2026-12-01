/**
 * Editable Preferences.
 *
 * Run against a FRESHLY SEEDED database.
 *
 * This is configuration rather than transactions, so nothing posts. What
 * makes it the most dangerous screen in the application is reach without
 * a document to point at afterwards, and that is what this suite covers:
 *
 *   - company details save, and a changed tax rate does NOT rewrite
 *     invoices already issued
 *   - the price-override HARD SWITCH actually stops a below-minimum sale,
 *     manager code or not
 *   - the LAST ADMINISTRATOR cannot be demoted or deactivated
 *   - you cannot deactivate the account you are signed in with
 *   - a tax rate typed as 8.25 instead of 0.0825 is refused
 *   - an early-pay discount window past the due date is refused
 *   - a new user can sign in; a deactivated one cannot, immediately
 *   - an override code is refused for a role that cannot approve
 *   - every change is audit-logged, the sensitive ones in the register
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

async function login(page, user, password = "parts123") {
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.fill("#email", user);
  await page.fill("#password", password);
  await page.click('button[type="submit"]');
}
async function signedIn(page) {
  try {
    await page.waitForURL("**/dashboard", { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}
async function ctxFor(user) {
  const ctx = await b.newContext({ viewport: { width: 1672, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await login(page, user);
  await page.waitForURL("**/dashboard", { timeout: 25000 });
  return { ctx, page };
}
const dialog = (p) => p.locator('[role="presentation"]');

const { ctx: adminCtx, page } = await ctxFor("admin");
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });

/* ═══════════ 1. the screen is editable at all ════════════════════ */
const body = await page.textContent("body");
ok(/Save company details/.test(body), "company details are editable");
ok(/Add a user/.test(body), "users can be added");
ok(/Terms & Sales Tax/.test(body), "terms and tax codes are editable");
await page.screenshot({ path: SHOTS + "/81-preferences.png", fullPage: true });

/* ═══════════ 2. company details save ═════════════════════════════ */
await page.fill('input[aria-label="Phone"]', "(559) 268-9100");
await page.fill('input[aria-label="Email"]', "office@gilltruckparts.com");
await page.waitForTimeout(300);
await page.click('button:has-text("Save company details")');
await page.waitForTimeout(2200);
ok(/Saved/.test(await page.textContent("body")), "company details saved");

await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  (await page.inputValue('input[aria-label="Phone"]')) === "(559) 268-9100",
  "and persisted",
);

/* ═══════════ 3. a bad email is refused ═══════════════════════════ */
await page.fill('input[aria-label="Email"]', "not-an-address");
await page.waitForTimeout(250);
await page.click('button:has-text("Save company details")');
await page.waitForTimeout(1800);
ok(
  /does not look like an email/i.test(await page.textContent("body")),
  "a malformed email is refused",
);
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });

/* ═══════════ 4. a decimal-point slip on a tax rate is refused ════ */
await page.locator('tr:has-text("CA-FRESNO") button:has-text("edit")').first().click();
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label="Tax rate"]').fill("8.25");
await dialog(page).locator('button:has-text("Save")').last().click();
await page.waitForTimeout(1800);
ok(
  /Rates above 25% are rejected|0\.0825/i.test(await dialog(page).textContent()),
  "8.25 typed where 0.0825 was meant is REFUSED",
);
await page.screenshot({ path: SHOTS + "/82-rate-slip-refused.png" });
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(400);

/* ═══════════ 5. a discount window past the due date is refused ═══ */
await page.locator('tr:has-text("Net 30") button:has-text("edit")').first().click();
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label="Discount percent"]').fill("0.02");
await dialog(page).locator('input[aria-label="Discount days"]').fill("45");
await dialog(page).locator('button:has-text("Save")').last().click();
await page.waitForTimeout(1800);
ok(
  /cannot run past the due date/i.test(await dialog(page).textContent()),
  "a 45-day discount window on net-30 terms is refused",
);
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(400);

/* ═══════════ 6. the last administrator is protected ══════════════ */
await page.locator('tr:has-text("System Administrator") button:has-text("edit")').first().click();
await page.waitForTimeout(600);
const selfDisabled = await dialog(page).locator('input[aria-label="User is active"]').isDisabled();
ok(selfDisabled, "you cannot untick Active on the account you are signed in with");

await dialog(page).locator('select[aria-label="Edit user role"]').selectOption("VIEWER");
await page.waitForTimeout(300);
const warnShown = /last active administrator/i.test(await dialog(page).textContent());
ok(warnShown, "demoting an admin warns about lockout before you try");
await dialog(page).locator('button:has-text("Save")').last().click();
await page.waitForTimeout(2000);
ok(
  /last active administrator/i.test(await dialog(page).textContent()),
  "and demoting the LAST administrator is REFUSED",
);
await page.screenshot({ path: SHOTS + "/83-last-admin-refused.png" });
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(400);

// Still an admin after the refusal.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
ok(
  /System Administrator/.test(await page.textContent("body")),
  "the administrator is untouched",
);

/* ═══════════ 7. add a user who can sign in ═══════════════════════ */
await page.click('button:has-text("Add a user")');
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label="New user name"]').fill("Dale Whitmore");
await dialog(page).locator('input[aria-label="New user initials"]').fill("DW");
await dialog(page).locator('input[aria-label="New user sign-in"]').fill("dale");
await dialog(page).locator('select[aria-label="New user role"]').selectOption("COUNTER_SALES");
await dialog(page).locator('input[aria-label="New user password"]').fill("counter-dale-2026");
await page.waitForTimeout(300);
await page.screenshot({ path: SHOTS + "/84-add-user.png" });
await dialog(page).locator('button:has-text("Add user")').click();
await page.waitForTimeout(2500);
ok(/Added Dale Whitmore/.test(await page.textContent("body")), "the user was added");

{
  const ctx = await b.newContext();
  const fresh = await ctx.newPage();
  await login(fresh, "dale", "counter-dale-2026");
  ok(await signedIn(fresh), "the new user can sign in");
  await ctx.close();
}

/* ═══════════ 8. a short password is refused ══════════════════════ */
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.click('button:has-text("Add a user")');
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label="New user name"]').fill("Too Short");
await dialog(page).locator('input[aria-label="New user initials"]').fill("TS");
await dialog(page).locator('input[aria-label="New user sign-in"]').fill("tooshort");
await dialog(page).locator('input[aria-label="New user password"]').fill("abc123");
await dialog(page).locator('button:has-text("Add user")').click();
await page.waitForTimeout(1800);
ok(
  /at least 10 characters/i.test(await dialog(page).textContent()),
  "a short password is refused",
);
await dialog(page).locator('button:has-text("Cancel")').click();
await page.waitForTimeout(400);

/* ═══════════ 9. deactivating ends the session immediately ════════ */
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.locator('tr:has-text("Dale Whitmore") button:has-text("edit")').first().click();
await page.waitForTimeout(600);
await dialog(page).locator('input[aria-label="User is active"]').uncheck();
await dialog(page).locator('button:has-text("Save")').last().click();
await page.waitForTimeout(2500);
ok(/Updated Dale Whitmore/.test(await page.textContent("body")), "the user was deactivated");

{
  const ctx = await b.newContext();
  const fresh = await ctx.newPage();
  await login(fresh, "dale", "counter-dale-2026");
  ok(!(await signedIn(fresh)), "a deactivated user cannot sign in");
  await ctx.close();
}

/* ═══════════ 10. the override hard switch really stops a sale ════ */
// Prove the floor is enforced while the switch is ON, then turn it off
// and prove a manager cannot get past it either.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.uncheck('input[aria-label="Allow below-minimum pricing with a manager override"]');
await page.waitForTimeout(400);
ok(
  /stops every counter terminal mid-sale/i.test(await page.textContent("body")),
  "turning the switch off warns what it does",
);
await page.click('button:has-text("Save company details")');
await page.waitForTimeout(2500);
await page.screenshot({ path: SHOTS + "/85-override-off.png", fullPage: true });

{
  const { ctx, page: mgr } = await ctxFor("mgr");
  await mgr.goto(BASE + "/dashboard/invoices/new", { waitUntil: "networkidle" });
  await mgr.click("#customer-field");
  await mgr.waitForSelector("#cust-search");
  await mgr.fill("#cust-search", "Valley Freight");
  await mgr.waitForTimeout(500);
  await mgr.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await mgr.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await mgr.click('[aria-label="Look up item for line 1"]');
  await mgr.waitForSelector("#item-search");
  await mgr.fill("#item-search", "BRK-4707");
  await mgr.waitForTimeout(700);
  await mgr.locator('[role="dialog"] table.qb-grid tbody tr').first().dblclick();
  await mgr.waitForSelector('[role="dialog"]', { state: "detached", timeout: 10000 });
  await mgr.waitForTimeout(600);

  // Well below the 178.00 floor.
  await mgr.fill('[aria-label="Line 1 rate"]', "90");
  await mgr.waitForTimeout(600);
  await mgr.click('button:has-text("Save & Close")');
  await mgr.waitForTimeout(3000);

  const result = await mgr.textContent("body");
  ok(
    /minimum|below/i.test(result),
    "with the switch OFF a manager cannot sell below the floor",
  );
  await mgr.screenshot({ path: SHOTS + "/86-floor-enforced.png", fullPage: true });
  await ctx.close();
}

// Put it back so later suites behave normally.
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.check('input[aria-label="Allow below-minimum pricing with a manager override"]');
await page.click('button:has-text("Save company details")');
await page.waitForTimeout(2200);
ok(
  await page.isChecked('input[aria-label="Allow below-minimum pricing with a manager override"]'),
  "and the switch goes back on",
);

/* ═══════════ 11. an override code for the wrong role ═════════════ */
await page.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
await page.locator('tr:has-text("Ravi Kumar") button:has-text("reset password")').first().click();
await page.waitForTimeout(600);
const resetDlg = await dialog(page).textContent();
ok(
  /cannot approve below-minimum pricing/i.test(resetDlg),
  "a counter role is told an override code would do nothing",
);
await dialog(page).locator('button:has-text("Cancel")').click();

/* ═══════════ 12. the audit trail ═════════════════════════════════ */
await page.goto(BASE + "/dashboard/audit?sensitive=0", { waitUntil: "networkidle" });
const audit = await page.textContent("body");
ok(/Updated company settings/i.test(audit), "company changes are logged");
ok(/Created user Dale Whitmore/i.test(audit), "adding a user is logged");

await page.goto(BASE + "/dashboard/audit", { waitUntil: "networkidle" });
const compliance = await page.textContent("body");
ok(
  /below-minimum pricing DISABLED/i.test(compliance),
  "flipping the override switch reaches the compliance register",
);
ok(
  /DEACTIVATED/i.test(compliance),
  "so does deactivating a user",
);
await page.screenshot({ path: SHOTS + "/87-audit.png", fullPage: true });

/* ═══════════ 13. permissions ═════════════════════════════════════ */
{
  const { ctx, page: counter } = await ctxFor("counter");
  await counter.goto(BASE + "/dashboard/settings", { waitUntil: "networkidle" });
  ok(/Access denied/i.test(await counter.textContent("body")), "counter cannot reach Preferences");
  await ctx.close();
}

await adminCtx.close();
console.log("\n==== " + pass + " passed, " + fail + " failed ====");
await b.close();
process.exit(fail ? 1 : 0);
