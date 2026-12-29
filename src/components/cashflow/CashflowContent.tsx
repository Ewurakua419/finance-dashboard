"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { CashTab } from "./CashTab";
import { CoverTab } from "./CoverTab";
import { PatternsTab } from "./PatternsTab";
import { RegularTab } from "./RegularTab";
import { UseOfIncomeTab } from "./UseOfIncomeTab";

const TABS = [
  { id: "use", label: "Use of income" },
  { id: "cash", label: "Cash in & out" },
  { id: "regular", label: "Regular payments" },
  { id: "patterns", label: "Spending patterns" },
  { id: "cover", label: "Essential cover" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Cash flow and resilience (PRD §8): where income went, bank cash, regular payments, patterns and cover. */
export function CashflowContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Cash flow">
          {(tab) => (
            <>
              {tab === "use" && <UseOfIncomeTab session={session} />}
              {tab === "cash" && <CashTab session={session} />}
              {tab === "regular" && <RegularTab session={session} />}
              {tab === "patterns" && <PatternsTab session={session} />}
              {tab === "cover" && <CoverTab session={session} />}
            </>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
