/**
 * Stock by location (WHS).
 *
 * THE MODEL
 * ---------
 * Product.quantityOnHand is the one total that every sale, receipt, report
 * and valuation already reads, and it stays that way. Locations are a
 * breakdown OF that total, not a second set of books:
 *
 *   - a stock level row says "n of the total sit at this non-default location"
 *   - whatever is left is, by definition, at the default location
 *
 * Because the default location's figure is derived, the breakdown can never
 * add up to something other than the total.
 *
 * WHAT THIS DOES NOT DO (yet)
 * ---------------------------
 * Sales and receipts are not location-aware: they move the total, which means
 * they implicitly move the default location (the counter). If the counter
 * sells a unit that physically sits in another warehouse, the default
 * location's derived figure goes negative. That is shown as a shortfall to be
 * fixed by a transfer, rather than hidden — it is a true statement about
 * where the stock is.
 *
 * Pure functions; the database is the caller's business.
 */

import { round4 } from "./money";

export interface LocationRef {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface LevelRow {
  locationId: string;
  quantity: number;
}

export interface LocationQuantity {
  locationId: string;
  name: string;
  isDefault: boolean;
  quantity: number;
}

/** Quantity at every location, default first. The rows always sum to `onHand`. */
export function locationBreakdown(
  onHand: number,
  levels: LevelRow[],
  locations: LocationRef[],
): LocationQuantity[] {
  const def = locations.find((l) => l.isDefault);
  if (!def) throw new Error("There is no default location.");
  const byId = new Map<string, number>();
  for (const l of levels) {
    if (l.locationId === def.id) continue; // never stored; ignore if present
    byId.set(l.locationId, round4((byId.get(l.locationId) ?? 0) + l.quantity));
  }
  let away = 0;
  for (const q of byId.values()) away = round4(away + q);

  const out: LocationQuantity[] = [
    { locationId: def.id, name: def.name, isDefault: true, quantity: round4(onHand - away) },
  ];
  for (const loc of locations) {
    if (loc.isDefault) continue;
    out.push({ locationId: loc.id, name: loc.name, isDefault: false, quantity: byId.get(loc.id) ?? 0 });
  }
  return out;
}

export function quantityAt(breakdown: LocationQuantity[], locationId: string): number {
  return breakdown.find((b) => b.locationId === locationId)?.quantity ?? 0;
}

/** Why a transfer is refused; empty means it may proceed. */
export function transferRefusals(input: {
  fromId: string;
  toId: string;
  quantity: number;
  availableAtFrom: number;
  fromActive: boolean;
  toActive: boolean;
  isStockItem: boolean;
}): string[] {
  const out: string[] = [];
  if (!input.isStockItem) out.push("Only stocked parts can be transferred.");
  if (input.fromId === input.toId) out.push("Choose two different locations.");
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    out.push("Enter a quantity greater than zero.");
  } else if (input.quantity > input.availableAtFrom) {
    out.push(
      "Only " + Math.max(0, input.availableAtFrom) + " available at the source location; cannot move " +
        input.quantity + ".",
    );
  }
  if (!input.fromActive) out.push("The source location is inactive.");
  if (!input.toActive) out.push("The destination location is inactive.");
  return out;
}

/**
 * The stored (non-default) levels after a transfer. Only non-default
 * locations appear in the result; a location that reaches zero is returned
 * with quantity 0 so the caller can delete its row.
 */
export function levelsAfterTransfer(
  levels: LevelRow[],
  defaultId: string,
  fromId: string,
  toId: string,
  quantity: number,
): LevelRow[] {
  const map = new Map<string, number>();
  for (const l of levels) if (l.locationId !== defaultId) map.set(l.locationId, l.quantity);
  const touched = new Set<string>();
  if (fromId !== defaultId) {
    map.set(fromId, round4((map.get(fromId) ?? 0) - quantity));
    touched.add(fromId);
  }
  if (toId !== defaultId) {
    map.set(toId, round4((map.get(toId) ?? 0) + quantity));
    touched.add(toId);
  }
  for (const id of touched) {
    if ((map.get(id) as number) < 0) throw new Error("A transfer cannot leave a location below zero.");
  }
  return [...touched].map((id) => ({ locationId: id, quantity: map.get(id) as number }));
}
