"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { ChoicesTab } from "./ChoicesTab";
import { PayTab } from "./PayTab";
import { RetirementTab } from "./RetirementTab";
import { TaxYearsTab } from "./TaxYearsTab";

const TABS = [
  { id: "pay", label: "Pay and tax" },
  { id: "choices", label: "Pension choices" },
  { id: "retirement", label: "Retirement" },
  { id: "years", label: "Tax years" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** Take-home pay, pension choices, retirement and tax-year figures (PRD §11.3, §11.4, §11.7). */
export function PayContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs<TabId> tabs={TABS} label="Pay and retirement">
          {(tab, choose) => (
            <div className="plans">
              {tab === "pay" && <PayTab session={session} />}
              {tab === "choices" && <ChoicesTab session={session} />}
              {tab === "retirement" && <RetirementTab session={session} onPay={() => choose("pay")} />}
              {tab === "years" && <TaxYearsTab session={session} />}
            </div>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
