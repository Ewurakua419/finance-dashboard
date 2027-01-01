"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { AssumptionsTab } from "./AssumptionsTab";
import { CostsTab } from "./CostsTab";
import { ForecastTab } from "./ForecastTab";
import { GoalsTab } from "./GoalsTab";
import { ProjectionsTab } from "./ProjectionsTab";

const TABS = [
  { id: "goals", label: "Children and goals" },
  { id: "costs", label: "Planned costs and income" },
  { id: "forecast", label: "Forward cash flow" },
  { id: "projections", label: "Savings projections" },
  { id: "assumptions", label: "Assumptions" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Goals, milestones and the forward cash flow (PRD §11.1, §11.2, §11.5, §11.6). */
export function PlansContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Goals and plans">
          {(tab) => (
            <div className="plans">
              {tab === "goals" && <GoalsTab session={session} />}
              {tab === "costs" && <CostsTab session={session} />}
              {tab === "forecast" && <ForecastTab session={session} />}
              {tab === "projections" && <ProjectionsTab session={session} />}
              {tab === "assumptions" && <AssumptionsTab session={session} />}
            </div>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
