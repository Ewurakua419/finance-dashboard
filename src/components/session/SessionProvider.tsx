"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { SessionController, type SessionSnapshot } from "@/lib/session/controller";
import { createBrowserGateway } from "@/lib/storage/browser-gateway";

const SessionContext = createContext<SessionController | null>(null);

/** Snapshot used while pre-rendering the static pages (no browser, no workspace). */
const SERVER_SNAPSHOT: SessionSnapshot = { kind: "no-workspace", busy: null, pendingOpen: null, directWrite: false };

const noopSubscribe = () => () => undefined;

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

export function SessionProvider({ children }: { children: ReactNode }) {
  // The controller is only exposed once hydration is complete, so the first
  // client render matches the pre-rendered static HTML (no workspace controls).
  const isClient = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [created] = useState(() =>
    typeof window === "undefined" ? null : new SessionController({ gateway: createBrowserGateway(window) }),
  );
  const controller = isClient ? created : null;

  useEffect(() => {
    if (!controller) return;
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last < 1_000) return; // at most once a second
      last = now;
      controller.recordActivity();
    };
    // Warn before closing or reloading with unsaved changes (PRD §3.4).
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!controller.hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    for (const name of ACTIVITY_EVENTS) document.addEventListener(name, onActivity, { passive: true, capture: true });
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      for (const name of ACTIVITY_EVENTS) document.removeEventListener(name, onActivity, { capture: true });
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [controller]);

  return <SessionContext.Provider value={controller}>{children}</SessionContext.Provider>;
}

export function useSessionController(): SessionController | null {
  return useContext(SessionContext);
}

export function useSession(): SessionSnapshot {
  const controller = useContext(SessionContext);
  return useSyncExternalStore(
    controller?.subscribe ?? noopSubscribe,
    controller ? controller.getSnapshot : () => SERVER_SNAPSHOT,
    () => SERVER_SNAPSHOT,
  );
}
