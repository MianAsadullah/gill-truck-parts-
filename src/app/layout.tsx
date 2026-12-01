import type { Metadata, Viewport } from "next";
import { BRANDING } from "@/lib/branding";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: BRANDING.productName,
    // Pages set their own title; the product name is the suffix.
    template: "%s \u00B7 " + BRANDING.productName,
  },
  description:
    "Inventory, counter sales, purchasing and accounting for heavy-duty truck parts.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The app is a dense desktop surface; pinch-zoom is how a user reads a
  // grid on a small screen, so it stays enabled.
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="h-screen w-screen overflow-hidden">{children}</body>
    </html>
  );
}
