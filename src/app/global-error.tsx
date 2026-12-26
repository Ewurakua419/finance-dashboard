"use client";

import "./globals.css";

/**
 * Last-resort error screen (OWASP A10:2025 — fail safely). It never shows a
 * stack trace or any financial data, only what happened and what to do.
 */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en-GB">
      <body>
        <main className="main">
          <h1>Something went wrong</h1>
          <p className="purpose-note">
            The app hit an unexpected problem and stopped this screen to protect your data. Nothing has been saved or
            changed by this error.
          </p>
          <button type="button" className="button" onClick={() => reset()}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
