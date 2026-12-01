"use server";

import { requirePermission, AuthError } from "@/lib/auth";
import { PERM, PermissionError } from "@/lib/permissions";
import { loadVendorPanel, type VendorPanelData } from "@/lib/vendor-bills";

/**
 * The Vendor Details side panel on the bill screen.
 *
 * Fetched when the clerk picks a vendor rather than shipped for every vendor
 * up-front, so the form stays light and the figures are read at the moment
 * they are looked at. Gated on the same permission as the vendor list.
 */
export async function getVendorPanel(vendorId: string): Promise<VendorPanelData | null> {
  try {
    await requirePermission(PERM.PURCHASING_VIEW);
  } catch (err) {
    if (err instanceof PermissionError || err instanceof AuthError) return null;
    throw err;
  }
  if (!vendorId) return null;
  return loadVendorPanel(vendorId);
}
