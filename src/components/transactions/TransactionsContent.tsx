"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { AttentionTab } from "@/components/categories/AttentionTab";
import { GivingTab } from "@/components/categories/GivingTab";
import { SetupTab } from "@/components/categories/SetupTab";
import { SpendingTab } from "@/components/categories/SpendingTab";
import { TransactionsView } from "./TransactionsView";

const TABS = [
  { id: "transactions", label: "Transactions" },
  { id: "spending", label: "Spending by category" },
  { id: "giving", label: "Giving & support" },
  { id: "attention", label: "Needs attention" },
  { id: "categories", label: "Categories & rules" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Income & spending (PRD §6): transactions, what they were for, and what needs a decision. */
export function TransactionsContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Income and spending">
          {(tab) => (
            <>
              {tab === "transactions" && <TransactionsView session={session} />}
              {tab === "spending" && <SpendingTab session={session} />}
              {tab === "giving" && <GivingTab session={session} />}
              {tab === "attention" && <AttentionTab session={session} />}
              {tab === "categories" && <SetupTab session={session} />}
            </>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
