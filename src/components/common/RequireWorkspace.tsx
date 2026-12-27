"use client";

import type { ReactNode } from "react";
import type { SessionSnapshot } from "@/lib/session/controller";
import { useSession } from "@/components/session/SessionProvider";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

/** Shows children only while a workspace is open (locked workspaces are covered by LockGate). */
export function RequireWorkspace({ children }: { children: (session: OpenSnapshot) => ReactNode }) {
  const session = useSession();
  if (session.kind !== "open") {
    return (
      <section className="card" data-testid="needs-workspace">
        <h2>No workspace is open</h2>
        <p>
          Use <strong>New workspace</strong> to start an empty one, or <strong>Open workspace</strong> to continue with a file you saved before.
        </p>
      </section>
    );
  }
  return <>{children(session)}</>;
}
