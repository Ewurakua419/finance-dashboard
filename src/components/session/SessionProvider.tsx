"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { SessionController, type SessionSnapshot } from "@/lib/session/controller";
import { createBrowserGateway } from "@/lib/storage/browser-gateway";

declare global {
  interface Window {
    /** Asked by the Windows app before its window closes. */
    householdFinanceCanClose?: () => boolean;
  }
}

const SessionContext = createContext<SessionController | null>(null);

/** Snapshot used while pre-rendering the static pages (no browser, no workspace). */
const SERVER_SNAPSHOT: SessionSnapshot = { kind: "no-workspace", busy: null, pendingOpen: null, directWrite: false, display: "system" };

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
    // Forms with something typed but not added yet. Closing would lose that too.
    const typed = new Set<HTMLFormElement>();
    const formOf = (event: Event) => (event.target instanceof Element ? event.target.closest("form") : null);
    const onInput = (event: Event) => {
      const form = formOf(event);
      if (form) typed.add(form);
    };
    const onSubmit = (event: Event) => {
      const form = formOf(event);
      if (form) typed.delete(form);
    };
    const wouldLose = () => controller.hasUnsavedChanges() || (controller.getSnapshot().kind === "open" && [...typed].some((form) => form.isConnected));
    // Warn before closing or reloading with unsaved changes (PRD §3.4).
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!wouldLose()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    for (const name of ACTIVITY_EVENTS) document.addEventListener(name, onActivity, { passive: true, capture: true });
    document.addEventListener("input", onInput, { capture: true });
    document.addEventListener("submit", onSubmit, { capture: true });
    window.addEventListener("beforeunload", onBeforeUnload);
    // The Windows app gets no beforeunload when its window closes, so it asks here first (src-tauri/src/lib.rs).
    window.householdFinanceCanClose = () => !wouldLose() || window.confirm("You have changes that aren't saved. Close without saving them?");
    return () => {
      for (const name of ACTIVITY_EVENTS) document.removeEventListener(name, onActivity, { capture: true });
      document.removeEventListener("input", onInput, { capture: true });
      document.removeEventListener("submit", onSubmit, { capture: true });
      window.removeEventListener("beforeunload", onBeforeUnload);
      delete window.householdFinanceCanClose;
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
