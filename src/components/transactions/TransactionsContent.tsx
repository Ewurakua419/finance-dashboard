"use client";

import { RequireWorkspace } from "@/components/common/RequireWorkspace";
import { TransactionsView } from "./TransactionsView";

export function TransactionsContent() {
  return <RequireWorkspace>{(session) => <TransactionsView session={session} />}</RequireWorkspace>;
}
