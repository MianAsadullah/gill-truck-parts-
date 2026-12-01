/**
 * The Vercel build.
 *
 * Three jobs, in order, and the middle one is the only interesting part.
 *
 * 1. `prisma generate`
 *    Vercel restores `node_modules/` from its build cache, and when it does
 *    it does NOT re-run `postinstall`. The generated client lives inside
 *    node_modules, so a cached install can carry a client generated from an
 *    older schema — which fails at runtime, not at build, with a missing
 *    model or column. Generating here is unconditional for that reason.
 *
 * 2. `prisma migrate deploy` — guarded. See below.
 *
 * 3. `next build`
 *
 * WHY MIGRATIONS ARE NOT RUN ON EVERY DEPLOYMENT
 * ----------------------------------------------
 * The obvious build command is `prisma migrate deploy && next build`, and it
 * is wrong on Vercel the moment you open a pull request. Preview deployments
 * build with the same environment variables as production unless you have
 * deliberately given them their own, so a preview of a branch that adds a
 * migration will apply that migration to the PRODUCTION database — before
 * the branch is reviewed, and while the running production code knows
 * nothing about the new columns. A dropped column makes that outage
 * immediate; an added one makes it a surprise later.
 *
 * So: migrations run when this is a production deployment, or when
 * MIGRATE_ON_BUILD=1 says the target database belongs to this deployment.
 * Previews with their own database should set it. Previews sharing the
 * production database must not.
 *
 * A migration is then applied by promoting the deployment, or by running
 * `npm run db:deploy` against DIRECT_URL from a machine you trust.
 */

import { spawnSync } from "node:child_process";

const BOLD = "\u001b[1m";
const DIM = "\u001b[2m";
const YELLOW = "\u001b[33m";
const RED = "\u001b[31m";
const RESET = "\u001b[0m";

const env = process.env.VERCEL_ENV ?? "(not on Vercel)";
const onVercel = Boolean(process.env.VERCEL);

function say(msg) {
  console.log(BOLD + "[build]" + RESET + " " + msg);
}

function run(label, cmd, args) {
  say(label);
  const res = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
  if (res.status !== 0) {
    console.error("");
    console.error(RED + BOLD + "  Build failed at: " + label + RESET);
    console.error("");
    process.exit(res.status ?? 1);
  }
}

/*
 * Fail early and by name. Without this, a missing DATABASE_URL surfaces as
 * a Prisma P1012 in the middle of the build output, and a missing
 * SESSION_SECRET surfaces as a 500 on the login page of a deployment that
 * built perfectly — which is a much worse way to find out.
 */
const required = ["DATABASE_URL", "DIRECT_URL", "SESSION_SECRET"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error("");
  console.error(RED + BOLD + "  Missing environment variable(s): " + missing.join(", ") + RESET);
  console.error("");
  console.error("  Set them in Vercel under Settings → Environment Variables,");
  console.error("  for every environment you deploy (Production, Preview, Development).");
  console.error("");
  console.error("  " + DIM + "DATABASE_URL" + RESET + "    pooled connection, e.g. Supabase port 6543");
  console.error("                  " + DIM + "...?pgbouncer=true&connection_limit=1" + RESET);
  console.error("  " + DIM + "DIRECT_URL" + RESET + "      direct connection, port 5432, for migrations");
  console.error("  " + DIM + "SESSION_SECRET" + RESET + "  min 32 chars: " + YELLOW + "openssl rand -base64 48" + RESET);
  console.error("");
  process.exit(1);
}

/*
 * A pooled DATABASE_URL without connection_limit=1 is the single most
 * common way a Prisma app on Vercel falls over in production and not in
 * preview: it survives light traffic and exhausts the pooler under load.
 * Warn, do not fail — a direct connection is legitimate for a small
 * deployment, and some providers encode the limit elsewhere.
 */
if (onVercel && /pgbouncer=true/.test(process.env.DATABASE_URL ?? "")) {
  if (!/connection_limit=/.test(process.env.DATABASE_URL)) {
    console.warn("");
    console.warn(YELLOW + "  DATABASE_URL uses pgbouncer=true but sets no connection_limit." + RESET);
    console.warn("  Each warm function keeps its own pool; add " + BOLD + "&connection_limit=1" + RESET + ".");
    console.warn("");
  }
}

say("environment: " + env);
run("prisma generate", "npx", ["prisma", "generate"]);

const isProduction = process.env.VERCEL_ENV === "production";
const forced = process.env.MIGRATE_ON_BUILD === "1";
const blocked = process.env.MIGRATE_ON_BUILD === "0";

if (blocked) {
  say(DIM + "skipping migrations — MIGRATE_ON_BUILD=0" + RESET);
} else if (isProduction || forced) {
  say("applying migrations " + DIM + (forced ? "(MIGRATE_ON_BUILD=1)" : "(production deployment)") + RESET);
  /*
   * One-time sync. When the database predates the baseline migration (it was
   * pushed from an older schema), marking migrations as applied is not enough:
   * the missing tables have to be created. DB_PUSH_ONCE=1 runs `prisma db push`
   * first. It stops rather than drop data. Deploy once, then remove it.
   */
  if (process.env.DB_PUSH_ONCE === "1") {
    run("prisma db push (DB_PUSH_ONCE=1)", "npx", ["prisma", "db", "push", "--skip-generate"]);
  }
  /*
   * One-time baseline. A database first created with `prisma db push` has
   * the tables but no migration history, so `migrate deploy` fails on the
   * first migration with "already exists" (P3018). Set MIGRATE_BASELINE to
   * a comma-separated list of migration names to record as already applied,
   * deploy once, then remove the variable.
   */
  const baseline = (process.env.MIGRATE_BASELINE ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const name of baseline) {
    say("baseline: marking " + name + " as applied");
    const res = spawnSync("npx", ["prisma", "migrate", "resolve", "--applied", name], {
      stdio: "inherit",
      env: process.env,
    });
    if (res.status !== 0) {
      say(DIM + "baseline: " + name + " left unchanged (already recorded?)" + RESET);
    }
  }
  run("prisma migrate deploy", "npx", ["prisma", "migrate", "deploy"]);
} else if (onVercel) {
  say(DIM + "skipping migrations — " + env + " deployment." + RESET);
  console.log(
    "         " + DIM + "If this deployment has its OWN database, set MIGRATE_ON_BUILD=1" + RESET,
  );
  console.log(
    "         " + DIM + "for this environment. If it shares the production database," + RESET,
  );
  console.log("         " + DIM + "leave it unset — that is what protects it." + RESET);
} else {
  say(DIM + "skipping migrations — not a Vercel deployment. Use npm run db:deploy." + RESET);
}

run("next build", "npx", ["next", "build"]);
say("done.");
