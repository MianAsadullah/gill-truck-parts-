/**
 * Backup helpers. The properties that matter: credentials never end up in a
 * command line, names sort by time, and pruning can never delete something
 * that is not ours or empty the folder.
 */
import { connectionEnv, backupName, backupsToPrune } from "../../scripts/backup-lib.mjs";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const throws = (fn: () => unknown, label: string) => {
  try { fn(); fail++; console.log("FAIL " + label); } catch { pass++; }
};

eq(
  connectionEnv("postgresql://gill:s3cret@db.example.com:6543/gilldb?sslmode=require"),
  { PGHOST: "db.example.com", PGPORT: "6543", PGDATABASE: "gilldb", PGUSER: "gill", PGPASSWORD: "s3cret", PGSSLMODE: "require" },
  "full URL",
);
eq(connectionEnv("postgres://localhost/app").PGPORT, "5432", "default port");
eq("PGPASSWORD" in connectionEnv("postgres://u@localhost/app"), false, "no password, no PGPASSWORD");
eq(connectionEnv("postgres://u:p%40ss%3Aword@h/d").PGPASSWORD, "p@ss:word", "percent-encoded password is decoded");
eq(connectionEnv("postgres://u:p@h/my%20db").PGDATABASE, "my db", "percent-encoded database name");
throws(() => connectionEnv("not a url"), "garbage URL");
throws(() => connectionEnv("mysql://u:p@h/d"), "wrong protocol");
throws(() => connectionEnv("postgres://u:p@h/"), "no database name");

eq(backupName(new Date(2026, 0, 5, 3, 4, 9)), "gill-20260105-030409.dump", "zero-padded local timestamp");
{
  const a = backupName(new Date(2026, 11, 3, 9, 0, 0));
  const b = backupName(new Date(2026, 11, 3, 10, 0, 0));
  eq(a < b, true, "names sort chronologically");
}

const names = ["gill-20260101-000000.dump", "gill-20260103-000000.dump", "gill-20260102-000000.dump", "notes.txt", "gill-manual-copy.dump", "gill-20260104-000000.dump"];
eq(backupsToPrune(names, 2), ["gill-20260101-000000.dump", "gill-20260102-000000.dump"], "deletes the oldest of our files, keeps the newest 2");
eq(backupsToPrune(names, 4), [], "nothing to prune when at the limit");
eq(backupsToPrune(names, 99), [], "keeping more than exist prunes nothing");
eq(backupsToPrune(names, 0), ["gill-20260101-000000.dump", "gill-20260102-000000.dump", "gill-20260103-000000.dump"], "keep=0 is floored to 1, never empties the folder");
eq(backupsToPrune(names, "abc"), ["gill-20260101-000000.dump", "gill-20260102-000000.dump", "gill-20260103-000000.dump"], "garbage keep is floored to 1");
eq(backupsToPrune(names, 1).includes("notes.txt") || backupsToPrune(names, 1).includes("gill-manual-copy.dump"), false, "foreign files are never candidates");
eq(backupsToPrune([], 3), [], "empty folder");

console.log(`backup-lib: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
