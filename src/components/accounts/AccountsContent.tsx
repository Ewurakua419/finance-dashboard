"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { Tabs } from "@/components/common/Tabs";
import { AccountsSection } from "./AccountsSection";
import { PeopleSection } from "./PeopleSection";
import { SavedLayoutsSection } from "./SavedLayoutsSection";
import { StatementsSection } from "./StatementsSection";

const TABS = [
  { id: "statements", label: "Statements" },
  { id: "accounts", label: "Accounts" },
  { id: "people", label: "People" },
  { id: "layouts", label: "Saved layouts" },
] as const;

/** Every tab stays on the page, only hidden, so files waiting to be imported and half-filled forms survive a switch. */
export function AccountsContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <Tabs tabs={TABS} label="Statements and accounts sections">
          {(tab) => (
            <>
              <div hidden={tab !== "statements"}><StatementsSection session={session} /></div>
              <div hidden={tab !== "accounts"}><AccountsSection session={session} /></div>
              <div hidden={tab !== "people"}><PeopleSection session={session} /></div>
              <div hidden={tab !== "layouts"}><SavedLayoutsSection session={session} /></div>
            </>
          )}
        </Tabs>
      )}
    </RequireWorkspace>
  );
}
