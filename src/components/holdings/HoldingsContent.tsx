"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { HoldingsTab } from "./HoldingsTab";
import { MortgagesTab } from "./MortgagesTab";
import { PositionTab } from "./PositionTab";
import { SetAsideTab } from "./SetAsideTab";
import { WorkbookTab } from "./WorkbookTab";

const TABS = [
  { id: "position", label: "Position" },
  { id: "holdings", label: "Assets and debts" },
  { id: "set-aside", label: "Money set aside" },
  { id: "mortgages", label: "Mortgages and loans" },
  { id: "workbook", label: "Valuation workbook" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Assets, debts and net position (PRD §9) and mortgages and loans (§10). */
export function HoldingsContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Assets and debts">
          {(tab) => (
            <>
              {tab === "position" && <PositionTab session={session} />}
              {tab === "holdings" && <HoldingsTab session={session} />}
              {tab === "set-aside" && <SetAsideTab session={session} />}
              {tab === "mortgages" && <MortgagesTab session={session} />}
              {tab === "workbook" && <WorkbookTab session={session} />}
            </>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
