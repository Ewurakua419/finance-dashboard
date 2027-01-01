"use client";

import { removeLayout } from "@/lib/ledger";
import { removePdfLayout } from "@/lib/pdf";
import type { SessionSnapshot } from "@/lib/session/controller";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate } from "@/components/common/format";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

/**
 * Layouts the owner has taught the app (PRD §4.2 "local configurable mappings
 * that can be retained when corrected"), with a way to remove one that is no
 * longer wanted. Removing a layout never changes statements already imported.
 */
export function SavedLayoutsSection({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const busy = session.busy !== null;
  const rows = [
    ...doc.pdfLayouts.map((l) => ({ id: l.id, kind: "PDF" as const, name: l.name, provider: l.provider, createdAt: l.createdAt })),
    ...doc.csvLayouts.map((l) => ({ id: l.id, kind: "CSV" as const, name: l.name, provider: l.provider, createdAt: l.createdAt })),
  ];

  function remove(row: (typeof rows)[number]) {
    if (!controller) return;
    if (!window.confirm(`Remove the saved layout "${row.name}"? Statements already imported are not changed, and you can undo this.`)) return;
    controller.apply(`Remove layout "${row.name}"`, (d, now) => ({ doc: row.kind === "PDF" ? removePdfLayout(d, row.id, now) : removeLayout(d, row.id, now), value: null }));
  }

  return (
    <section className="card" aria-labelledby="layouts-heading" data-testid="saved-layouts">
      <h2 id="layouts-heading">Saved statement layouts</h2>
      <p className="field-note">Column matching you have saved. Statements with the same layout are read with it automatically.</p>
      {rows.length === 0 && <p className="muted" data-testid="no-layouts">None yet. When you match a file&apos;s columns yourself, you can save the layout, and it appears here.</p>}
      {rows.length > 0 && <div className="table-wrap">
        <table className="table table-compact">
          <thead>
            <tr>
              <th scope="col">Layout</th>
              <th scope="col">File type</th>
              <th scope="col">Bank</th>
              <th scope="col">Saved</th>
              <th scope="col"><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-testid="saved-layout-row">
                <td>{row.name}</td>
                <td>{row.kind}</td>
                <td>{row.provider ?? "—"}</td>
                <td>{formatDate(row.createdAt.slice(0, 10))}</td>
                <td>
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => remove(row)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </section>
  );
}
