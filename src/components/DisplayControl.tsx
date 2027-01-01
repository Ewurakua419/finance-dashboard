"use client";

import { useEffect, useId } from "react";
import type { DisplayMode } from "@/lib/workspace";
import { useSession, useSessionController } from "./session/SessionProvider";

const OPTIONS: readonly { value: DisplayMode; label: string }[] = [
  { value: "system", label: "Match computer" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * Light or dark, on every page. The colours are in globals.css; this only
 * marks the page with the choice. "Match computer" needs no mark, so the page
 * is right before any script runs.
 */
export function DisplayControl() {
  const controller = useSessionController();
  const { display, busy } = useSession();
  const id = useId();

  useEffect(() => {
    if (display === "system") delete document.documentElement.dataset.display;
    else document.documentElement.dataset.display = display;
  }, [display]);

  return (
    <div className="display-control">
      <label htmlFor={id}>Display</label>
      <select id={id} value={display} disabled={!controller || busy !== null} onChange={(e) => controller?.setDisplayMode(e.target.value as DisplayMode)} data-testid="display-mode">
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
