import { prisma } from "@/lib/db";

/**
 * The location a new purchasing document lands in when nothing says
 * otherwise. The migration creates "Main Warehouse" as the default; if an
 * install somehow has none, the first active location stands in, and with
 * no locations at all documents are simply left unassigned.
 */
export async function defaultLocationId(): Promise<string | null> {
  const preferred = await prisma.location.findFirst({
    where: { isDefault: true, isActive: true },
    select: { id: true },
  });
  if (preferred) return preferred.id;
  const any = await prisma.location.findFirst({
    where: { isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return any?.id ?? null;
}

export interface LocationOption {
  id: string;
  name: string;
  isDefault: boolean;
}

export async function listLocations(): Promise<LocationOption[]> {
  return prisma.location.findMany({
    where: { isActive: true },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, name: true, isDefault: true },
  });
}

/** Display name for a document's location, falling back to the default. */
export function locationName(
  locationId: string | null | undefined,
  byId: Map<string, string>,
  fallback: string,
): string {
  if (locationId && byId.has(locationId)) return byId.get(locationId) as string;
  return fallback;
}
