/**
 * Pure helpers for scripts/backup-db.mjs, kept separate so they can be tested
 * without a database or pg_dump.
 */

/**
 * Split a postgres:// URL into the PG* environment variables libpq reads.
 *
 * Why not just pass the URL to pg_dump: a connection string given on the
 * command line shows up in `ps` for every user on the machine, password
 * included. Environment variables do not.
 */
export function connectionEnv(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("The database URL is not a valid URL.");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") {
    throw new Error("The database URL must start with postgres:// or postgresql://.");
  }
  const database = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!database) throw new Error("The database URL has no database name.");

  const env = {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGDATABASE: database,
  };
  if (u.username) env.PGUSER = decodeURIComponent(u.username);
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const sslmode = u.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}

const NAME = /^gill-(\d{8}-\d{6})\.dump$/;

/** gill-YYYYMMDD-HHMMSS.dump, in local time, so names sort chronologically. */
export function backupName(date) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    "gill-" +
    p(date.getFullYear(), 4) + p(date.getMonth() + 1) + p(date.getDate()) + "-" +
    p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds()) + ".dump"
  );
}

/**
 * Which existing backups to delete so that `keep` remain.
 *
 * Only files that match our own naming are ever candidates. Anything else in
 * the folder (someone's manual copy, a README) is left alone, and `keep` has
 * a floor of 1 so a typo can never prune every backup.
 */
export function backupsToPrune(filenames, keep) {
  const n = Math.max(1, Math.floor(Number(keep)) || 1);
  const ours = filenames.filter((f) => NAME.test(f)).sort();
  return ours.length > n ? ours.slice(0, ours.length - n) : [];
}
