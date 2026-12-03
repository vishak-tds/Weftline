import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { BRAND } from "@/config/brand";
import { AppProvider } from "@/ui/provider";
import "./globals.css";

// Each screen draws its own title. One set here would overwrite it whenever the address changes.
export const metadata: Metadata = { description: BRAND.tagline, robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2f62b3" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN" data-dept="group" suppressHydrationWarning>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
