"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { AccountsSection } from "./AccountsSection";
import { PeopleSection } from "./PeopleSection";
import { StatementsSection } from "./StatementsSection";

export function AccountsContent() {
  return (
    <RequireWorkspace>
      {(session) => (
        <>
          <StatementsSection session={session} />
          <AccountsSection session={session} />
          <PeopleSection session={session} />
        </>
      )}
    </RequireWorkspace>
  );
}
