import type { Id } from "../../src/lib/ids";
import type { WorkspaceDocument } from "../../src/lib/workspace";

/** A debt with another status, without going through the editor's checks. */
export const setDebtStatus = (doc: WorkspaceDocument, id: Id<"liability">, status: "active" | "closed"): WorkspaceDocument => ({ ...doc, liabilities: doc.liabilities.map((l) => (l.id === id ? { ...l, status } : l)) });
