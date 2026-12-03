#!/usr/bin/env node
/**
 * Database backup.
 *
 *   npm run db:backup                       -> ./backups, keep the newest 14
 *   npm run db:backup -- --out /mnt/backups --keep 30
 *
 * Takes a custom-format pg_dump (compressed, restorable table by table),
 * then PROVES it is readable by listing its contents with pg_restore. A
 * dump file that exists but cannot be restored is the usual way a backup
 * routine turns out to have been worthless, so a dump that fails that check
 * is deleted and the script exits non-zero.
 *
 * Uses DIRECT_URL when set (a pooler in transaction mode is wrong for
 * pg_dump), otherwise DATABASE_URL. Credentials are handed to pg_dump through
 * the environment, never the command line.
 *
 * Restoring is deliberately NOT scripted: it overwrites live data, so it
 * should be a person typing a command, ideally into a scratch database first.
 * See "Backup and recovery" in README.md.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { connectionEnv, backupName, backupsToPrune } from "./backup-lib.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("No DIRECT_URL or DATABASE_URL in the environment.");
  process.exit(2);
}

let pgEnv;
try {
  pgEnv = connectionEnv(url);
} catch (err) {
  console.error(err.message);
  process.exit(2);
}

const outDir = resolve(arg("out", "backups"));
const keep = arg("keep", "14");
mkdirSync(outDir, { recursive: true });

const file = join(outDir, backupName(new Date()));
const env = { ...process.env, ...pgEnv };

console.log("Backing up " + pgEnv.PGDATABASE + " on " + pgEnv.PGHOST + " to " + file);
const dump = spawnSync("pg_dump", ["--format=custom", "--no-owner", "--file", file], {
  env,
  stdio: ["ignore", "inherit", "inherit"],
});
if (dump.error || dump.status !== 0) {
  console.error(
    dump.error?.code === "ENOENT"
      ? "pg_dump is not installed or not on PATH."
      : "pg_dump failed (exit " + dump.status + ").",
  );
  try { unlinkSync(file); } catch { /* nothing was written */ }
  process.exit(1);
}

const check = spawnSync("pg_restore", ["--list", file], { stdio: ["ignore", "ignore", "inherit"] });
const size = (() => { try { return statSync(file).size; } catch { return 0; } })();
if (check.status !== 0 || size === 0) {
  console.error("The dump was written but could not be read back. Deleting it; this is NOT a valid backup.");
  try { unlinkSync(file); } catch { /* already gone */ }
  process.exit(1);
}
console.log("Verified: " + (size / 1024 / 1024).toFixed(2) + " MB, readable by pg_restore.");

for (const old of backupsToPrune(readdirSync(outDir), keep)) {
  unlinkSync(join(outDir, old));
  console.log("Removed old backup " + old);
}
