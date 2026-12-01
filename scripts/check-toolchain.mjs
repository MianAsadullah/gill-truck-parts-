/**
 * Guard that runs before every Prisma npm script.
 *
 * Why this exists
 * ---------------
 * `npm run db:push` does NOT guarantee you get this project's Prisma. npm
 * puts `./node_modules/.bin` at the front of PATH, but if that directory has
 * no `prisma` binary — because `npm install` was never run, failed, or ran in
 * a different directory — the shell simply keeps walking PATH and finds a
 * globally installed one instead.
 *
 * That failure is silent and the resulting error is misleading. A global
 * Prisma 8 reports:
 *
 *   ✘ [CLI.UNKNOWN_COMMAND] No command registered for `push`, did you mean `update`?
 *
 * which reads like the project is wrong, when in fact the project pins
 * Prisma 6 and the local install is simply missing. This script turns that
 * into a message that names the real cause.
 */

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(projectRoot, "package.json"));

const RED = "\u001b[31m";
const YELLOW = "\u001b[33m";
const DIM = "\u001b[2m";
const BOLD = "\u001b[1m";
const RESET = "\u001b[0m";

function fail(lines) {
  console.error("");
  console.error(RED + BOLD + "  Prisma toolchain check failed" + RESET);
  console.error("");
  for (const line of lines) console.error("  " + line);
  console.error("");
  process.exit(1);
}

const pkg = require("./package.json");
const wanted = pkg.devDependencies?.prisma ?? "^6.1.0";
const wantedMajor = wanted.replace(/[^0-9.]/g, "").split(".")[0];

// 1. Is there a local install at all?
if (!existsSync(join(projectRoot, "node_modules"))) {
  fail([
    "No " + BOLD + "node_modules/" + RESET + " directory in this project.",
    "",
    "Without it, " + BOLD + "npm run" + RESET + " falls through to whatever " +
      BOLD + "prisma" + RESET + " is on your PATH",
    "(often a different major version), which produces a confusing error.",
    "",
    YELLOW + "  npm install" + RESET,
    "",
    DIM + "Then run this command again." + RESET,
  ]);
}

// 2. Is Prisma itself resolvable from the project?
let resolved;
try {
  resolved = require("prisma/package.json");
} catch {
  fail([
    BOLD + "prisma" + RESET + " is not installed in this project.",
    "",
    "A global Prisma on your PATH will be used instead, and its CLI may be a",
    "different major version with different commands.",
    "",
    YELLOW + "  npm install" + RESET,
  ]);
}

// 3. Is it the major version this project was built against?
const actualMajor = String(resolved.version).split(".")[0];
if (actualMajor !== wantedMajor) {
  fail([
    "This project expects Prisma " + BOLD + wantedMajor + RESET +
      " (" + wanted + ") but resolved " + BOLD + resolved.version + RESET + ".",
    "",
    "Prisma 8 restructured the CLI: " + BOLD + "db push" + RESET + " became " +
      BOLD + "db update" + RESET + ", the schema file",
    "is now called a " + BOLD + "contract" + RESET + ", and " + BOLD + "generate" +
      RESET + " became " + BOLD + "contract emit" + RESET + ". Nothing in this",
    "repository has been tested against it.",
    "",
    "To reinstall the pinned version:",
    "",
    YELLOW + "  rm -rf node_modules package-lock.json && npm install" + RESET,
  ]);
}

// Quiet on success — this runs before every db script and should not add noise.
if (process.env.PRISMA_CHECK_VERBOSE) {
  console.log(DIM + "  prisma " + resolved.version + " (local) ✓" + RESET);
}
