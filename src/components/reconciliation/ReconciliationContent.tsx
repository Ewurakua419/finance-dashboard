"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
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

export function ReconciliationContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Reconciliation">
          {(tab) => (
            <>
              {tab === "statements" && <StatementReconciliationTab session={session} />}
              {tab === "matches" && <MatchesTab session={session} />}
              {tab === "repayments" && <RepaymentsTab session={session} />}
              {tab === "rates" && <FxRatesTab session={session} />}
            </>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
