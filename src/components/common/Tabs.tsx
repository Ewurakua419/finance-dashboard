"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface TabSpec<T extends string> {
  readonly id: T;
  readonly label: string;
}

function fromHash<T extends string>(tabs: readonly TabSpec<T>[], fallback: T): T {
  const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1);
  return tabs.find((t) => t.id === hash)?.id ?? fallback;
}

/**
 * Tabs that follow the WAI-ARIA tabs pattern: arrow keys, Home and End move
 * between them; the URL hash links straight to one (e.g. #giving).
 */
export function Tabs<T extends string>({ tabs, label, children }: { tabs: readonly TabSpec<T>[]; label: string; children: (tab: T, choose: (id: T) => void) => ReactNode }) {
  const first = (tabs[0] as TabSpec<T>).id;
  const [tab, setTab] = useState<T>(first);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => {
    const sync = () => setTab(fromHash(tabs, first));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [tabs, first]);

  /** Switch tab (also handed to the panel, e.g. "Review these" on another tab). */
  function go(id: T) {
    setTab(id);
    window.history.replaceState(null, "", `#${id}`);
  }

  function choose(id: T, focus = false) {
    go(id);
    if (focus) refs.current[id]?.focus();
  }

  function onKey(event: KeyboardEvent) {
    const index = tabs.findIndex((t) => t.id === tab);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (event.key === "Home") choose(first, true);
    else if (event.key === "End") choose(tabs[tabs.length - 1]?.id ?? first, true);
    else if (step) choose(tabs[(index + step + tabs.length) % tabs.length]?.id ?? first, true);
  }

  return (
    <div className="card">
      <div role="tablist" aria-label={label} className="tabs" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            className="tab"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => choose(t.id)}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {children(tab, go)}
      </div>
    </div>
  );
}
