import { PrismaClient } from "@prisma/client";

/**
 * One PrismaClient per process.
 *
 * In development this exists because Next's hot reload re-evaluates modules
 * on every save, and without the global cache we would open a new connection
 * pool each time and exhaust Postgres after a handful of edits.
 *
 * In production — and on Vercel in particular — it is cached for a different
 * reason. Next bundles server code into several independent chunks (a page
 * bundle, a route-handler bundle, a server-action bundle), and a module
 * imported from more than one of them can be instantiated more than once in
 * the same process. Each instance would bring its own pool. `globalThis`
 * outlives the chunk boundary, so the cache is the only thing that makes
 * "one client per process" actually true.
 *
 * What this does NOT solve is the number of processes. Every warm serverless
 * function is its own process with its own pool, so the fix for connection
 * exhaustion is a pooled DATABASE_URL with connection_limit=1 — see the
 * datasource block in prisma/schema.prisma.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

globalForPrisma.prisma = prisma;

/** The transactional client handed to callbacks by prisma.$transaction. */
export type Tx = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;
