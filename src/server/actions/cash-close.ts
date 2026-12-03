"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePermission, AuthError } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { round2 } from "@/lib/money";
import {
  cardSettlementVariance,
  cashVariance,
  closeRefusals,
  countedFromDenominations,
  expectedCash,
} from "@/lib/cash-close";
import { parseDayKey, tendersForDay } from "@/lib/cash-close-query";
import type { ActionResult } from "@/lib/validation/invoice";

/**
 * Close the day (POS).
 *
 * The client sends what only a person at the drawer knows: the opening float,
 * cash paid out, and the counted cash. Everything the system already knows —
 * how much was taken in each tender — is recomputed here from the payments
 * table. A tampered or stale form therefore cannot change the reported
 * receipts, only the figures a human is entitled to state.
 */
export async function closeDay(input: {
  date: string;
  openingFloat: number;
  paidOut: number;
  /** Counted cash; ignored when `denominations` is supplied. */
  counted: number;
  denominations?: Record<string, number> | null;
  /** Batch total from the card terminal's end-of-day report; null when not entered. */
  cardSettled?: number | null;
  notes?: string | null;
}): Promise<ActionResult<{ date: string; expected: number; counted: number; variance: number; status: string }>> {
  let user;
  try {
    user = await requirePermission(PERM.SALES_RECEIVE_PAYMENT);
  } catch (err) {
    if (err instanceof PermissionError) {
      return { ok: false, error: "You do not have permission to close the day." };
    }
    if (err instanceof AuthError) {
      return { ok: false, error: "Your session has expired. Please sign in again." };
    }
    throw err;
  }

  const parts = parseDayKey(input.date);
  if (!parts) return { ok: false, error: "Enter a valid date." };

  let counted = Number(input.counted);
  if (input.denominations) {
    try {
      counted = countedFromDenominations(input.denominations);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Invalid cash count." };
    }
  }
  const openingFloat = Number(input.openingFloat);
  const paidOut = Number(input.paidOut);
  if (![counted, openingFloat, paidOut].every(Number.isFinite)) {
    return { ok: false, error: "Enter the float, paid-out and counted amounts as numbers." };
  }

  const closeDate = new Date(Date.UTC(parts.y, parts.m - 1, parts.d));
  const startOfDay = new Date(parts.y, parts.m - 1, parts.d);
  const existing = await prisma.cashClose.findUnique({
    where: { closeDate },
    select: { id: true },
  });

  const cardSettled =
    input.cardSettled === null || input.cardSettled === undefined ? null : Number(input.cardSettled);

  const refusals = closeRefusals({
    alreadyClosed: !!existing,
    openingFloat,
    paidOut,
    counted,
    cardSettled,
    isFuture: startOfDay.getTime() > Date.now(),
  });
  if (refusals.length > 0) return { ok: false, error: refusals[0] };

  const tenders = await tendersForDay(input.date);
  if (!tenders) return { ok: false, error: "Enter a valid date." };
  const cashReceived = tenders.find((t) => t.method === "CASH")?.total ?? 0;

  const expected = expectedCash({ openingFloat, cashReceived, paidOut });
  const variance = cashVariance(expected, round2(counted));
  const cardRecorded = tenders.find((t) => t.method === "CREDIT_CARD")?.total ?? 0;
  const card = cardSettled === null ? null : cardSettlementVariance(cardRecorded, round2(cardSettled));

  try {
    const row = await prisma.cashClose.create({
      data: {
        closeDate,
        openingFloat: round2(openingFloat),
        cashReceived,
        paidOut: round2(paidOut),
        expectedCash: expected,
        countedCash: round2(counted),
        variance: variance.amount,
        tenders: tenders as unknown as Prisma.InputJsonValue,
        denominations: input.denominations
          ? (input.denominations as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        cardSettled: cardSettled === null ? null : round2(cardSettled),
        cardVariance: card ? card.amount : null,
        notes: input.notes?.trim() || null,
        closedById: user.id,
        closedByName: user.fullName,
      },
      select: { id: true },
    });

    await writeAuditLog({
      action: "POST",
      entity: "CashClose",
      entityId: row.id,
      summary:
        "Closed " + input.date + ": expected " + expected.toFixed(2) + ", counted " +
        round2(counted).toFixed(2) + " (" + variance.status.toLowerCase() +
        (variance.amount !== 0 ? " " + Math.abs(variance.amount).toFixed(2) : "") + ")" +
        (card
          ? "; cards recorded " + cardRecorded.toFixed(2) + ", terminal batch " + round2(cardSettled as number).toFixed(2) +
            " (" + card.status.toLowerCase() + (card.amount !== 0 ? " " + Math.abs(card.amount).toFixed(2) : "") + ")"
          : "; card batch not entered"),
      // A drawer or card batch that does not balance is what an owner wants surfaced.
      isSensitive: variance.status !== "BALANCED" || (card !== null && card.status !== "BALANCED"),
      user,
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, error: "That day has already been closed." };
    }
    return { ok: false, error: "The day could not be closed. Nothing was saved." };
  }

  revalidatePath("/dashboard/payments/close-day");
  return {
    ok: true,
    data: {
      date: input.date,
      expected,
      counted: round2(counted),
      variance: variance.amount,
      status: variance.status,
    },
  };
}
