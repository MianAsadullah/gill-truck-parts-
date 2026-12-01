/**
 * Product branding.
 *
 * Two different names appear in this application and they are not the same
 * thing:
 *
 *   PRODUCT   the software itself, shown on the navigation rail and in the
 *             browser title. One deployment of it could serve any dealer.
 *   COMPANY   whose books these are. That comes from CompanySettings in the
 *             database, appears in the status bar, and is what prints on an
 *             invoice the customer receives.
 *
 * Keeping them apart means rebranding the product never touches a document
 * a customer sees, and onboarding a second company never touches the chrome.
 */
export const BRANDING = {
  productName: "Xalovo ERP",
  productShort: "Xalovo",
  /** Shown under the wordmark on the rail. */
  tagline: "Parts · Service · Accounting",
} as const;

/** "Manpreet Gill" -> "MG"; falls back to the employee code. */
export function initialsFor(fullName: string, employeeCode?: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);

  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  if (parts.length === 1 && parts[0].length >= 2) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (employeeCode ?? "?").slice(0, 2).toUpperCase();
}
