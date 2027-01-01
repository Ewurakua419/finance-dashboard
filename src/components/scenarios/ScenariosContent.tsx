"use client";

import { useState } from "react";
import type { PackUse } from "@/lib/scenarios";
import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import type { OpenSnapshot } from "@/components/categories/common";
import { CompareTab } from "./CompareTab";
import { DecisionsTab } from "./DecisionsTab";
import { PacksTab } from "./PacksTab";
import { ScenariosTab } from "./ScenariosTab";
import { isDirty, newWorking, type Working } from "./working";

const TABS = [
  { id: "scenarios", label: "Scenarios" },
  { id: "compare", label: "Compare" },
  { id: "packs", label: "Assumption packs" },
  { id: "decisions", label: "Decisions" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** The scenario being worked on lives here, so switching tabs doesn't lose it. Locking the workspace clears it. */
function ScenarioTabs({ session }: { session: OpenSnapshot }) {
  const [working, setWorking] = useState<Working | null>(null);

  /** Open something else, asking first when there are unsaved edits. */
  function open(next: Working): boolean {
    if (working && isDirty(working) && !window.confirm(`"${working.draft.name || "This scenario"}" has unsaved changes. Discard them?`)) return false;
    setWorking(next);
    return true;
  }

  return (
    <Tabs<TabId> tabs={TABS} label="Compare decisions">
      {(tab, choose) => (
        <div className="plans">
          {tab === "scenarios" && <ScenariosTab session={session} working={working} setWorking={setWorking} open={open} onRecord={() => choose("decisions")} />}
          {tab === "compare" && <CompareTab session={session} />}
          {tab === "packs" && (
            <PacksTab
              session={session}
              onUse={(name: string, use: PackUse) => {
                if (open(newWorking({ name, changes: use.changes, packs: [use.pack] }, use.unused.map((u) => ({ row: u.row, reason: u.reason }))))) choose("scenarios");
              }}
            />
          )}
          {tab === "decisions" && <DecisionsTab session={session} />}
        </div>
      )}
    </Tabs>
  );
}

/** Scenarios, comparisons, assumption packs and decisions (PRD §12, §13). */
export function ScenariosContent() {
  return <RequireWorkspace>{(session) => <ScenarioTabs session={session} />}</RequireWorkspace>;
}
