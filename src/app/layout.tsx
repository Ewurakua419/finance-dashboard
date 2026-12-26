import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/AppHeader";
import { TestOnlyNotice } from "@/components/TestOnlyNotice";
import "./globals.css";

export const metadata: Metadata = {
  title: "Household Finance",
  description: "Private, offline household financial planning. Starts empty.",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB">
      <body>
        <a className="skip-link" href="#main">
          Skip to main content
        </a>
        <AppHeader />
        <TestOnlyNotice />
        <main id="main" className="main">
          {children}
        </main>
      </body>
    </html>
  );
}
