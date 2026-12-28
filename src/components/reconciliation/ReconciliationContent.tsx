"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { FxRatesTab } from "./FxRatesTab";
import { MatchesTab } from "./MatchesTab";
import { RepaymentsTab } from "./RepaymentsTab";
import { StatementReconciliationTab } from "./StatementReconciliationTab";

const TABS = [
  { id: "statements", label: "Statement reconciliation" },
  { id: "matches", label: "Matches between accounts" },
  { id: "repayments", label: "Card repayments" },
  { id: "rates", label: "Exchange rates" },
] as const;

type TabId = (typeof TABS)[number]["id"];

function fromHash(): TabId {
  const hash = typeof window === "undefined" ? "" : window.location.hash.slice(1);
  return TABS.find((t) => t.id === hash)?.id ?? "statements";
}

/** Tabs follow the WAI-ARIA tabs pattern: arrow keys move between them; the URL hash links straight to one. */
export function ReconciliationContent() {
  const [tab, setTab] = useState<TabId>("statements");
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => {
    const sync = () => setTab(fromHash());
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  function choose(id: TabId, focus = false) {
    setTab(id);
    window.history.replaceState(null, "", `#${id}`);
    if (focus) refs.current[id]?.focus();
  }

  function onKey(event: KeyboardEvent) {
    const index = TABS.findIndex((t) => t.id === tab);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (event.key === "Home") choose(TABS[0].id, true);
    else if (event.key === "End") choose(TABS[TABS.length - 1]?.id ?? "statements", true);
    else if (step) choose(TABS[(index + step + TABS.length) % TABS.length]?.id ?? "statements", true);
  }

  return (
    <RequireWorkspace>
      {(session) => (
        <div className="card">
          <div role="tablist" aria-label="Reconciliation" className="tabs" onKeyDown={onKey}>
            {TABS.map((t) => (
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
            {tab === "statements" && <StatementReconciliationTab session={session} />}
            {tab === "matches" && <MatchesTab session={session} />}
            {tab === "repayments" && <RepaymentsTab session={session} />}
            {tab === "rates" && <FxRatesTab session={session} />}
          </div>
        </div>
      )}
    </RequireWorkspace>
  );
}
