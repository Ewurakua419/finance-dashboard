"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { acceptSuggestions, ATTENTION_TEXT, needsAttention } from "@/lib/categories";
import type { Id } from "@/lib/ids";
import { reconcileStatements } from "@/lib/reconcile";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMagnitude, formatMinor, plural } from "@/components/common/format";
import { CategoryDialog } from "./CategoryDialog";
import { categoryLabel } from "./shared";
import type { OpenSnapshot } from "./common";

const SHOWN = 50;

/**
 * Everything that needs the owner (PRD §6.4, §8.1): each row under exactly
 * one reason, with the money in and out involved. Statements whose figures
 * don't reconcile are listed separately, on the Reconciliation page.
 */
export function AttentionTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const groups = useMemo(() => needsAttention(doc), [doc]);
  const statements = useMemo(() => reconcileStatements(doc).filter((r) => r.status === "needs-reconciliation").length, [doc]);
  const byId = useMemo(() => new Map(doc.transactions.map((t) => [t.id as string, t])), [doc.transactions]);
  const [choosing, setChoosing] = useState<readonly Id<"transaction">[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const busy = session.busy !== null;

  function acceptAll(ids: readonly Id<"transaction">[]) {
    if (!controller) return;
    const withSuggestion = ids.filter((id) => byId.get(id)?.suggestion);
    const result = controller.apply(`Accept ${plural(withSuggestion.length, "suggestion")}`, (d, now) => {
      const r = acceptSuggestions(d, withSuggestion, now);
      return { doc: r.doc, value: r.accepted };
    });
    setMessage(result.ok ? `${plural(result.value, "suggestion")} accepted. You can undo this.` : result.message);
  }

  return (
    <section aria-labelledby="attention-heading">
      <h2 id="attention-heading">Needs attention</h2>
      {statements > 0 && (
        <p data-testid="attention-statements">
          {plural(statements, "statement")} {statements === 1 ? "doesn't" : "don't"} reconcile. <Link href="/reconciliation/#statements">Check them on the Reconciliation page</Link>.
        </p>
      )}
      {message && <p className="field-note" role="status" data-testid="attention-message">{message}</p>}
      {groups.length === 0 ? (
        <p className="muted" data-testid="attention-none">Nothing needs your attention. Every transaction has a category, is matched, or was chosen by you.</p>
      ) : (
        groups.map((g) => {
          const suggestions = g.ids.filter((id) => byId.get(id)?.suggestion).length;
          return (
            <div key={g.reason} className="attention-group" data-testid={`attention-${g.reason}`}>
              <h3>
                {ATTENTION_TEXT[g.reason].title} <span className="badge">{g.ids.length.toLocaleString("en-GB")}</span>
              </h3>
              <p className="field-note">{ATTENTION_TEXT[g.reason].help}</p>
              <p>
                {g.totals.map((t) => `${t.currency}: money in ${formatMinor(t.moneyIn, t.currency)}, money out ${formatMinor(t.moneyOut, t.currency)}`).join(" · ")}
              </p>
              <div className="button-row">
                {suggestions > 0 && (
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => acceptAll(g.ids)} data-testid="attention-accept">
                    Accept all {plural(suggestions, "suggestion")}
                  </button>
                )}
                {(g.reason === "transfer-to-match" || g.reason === "card-to-match") && <Link href="/reconciliation/#matches">Match them on the Reconciliation page</Link>}
              </div>
              <div className="table-wrap">
                <table className="table table-compact">
                  <tbody>
                    {g.ids.slice(0, SHOWN).map((id) => {
                      const t = byId.get(id);
                      if (!t) return null;
                      return (
                        <tr key={id} data-testid="attention-row">
                          <td>{formatDate(t.date)}</td>
                          <td className="cell-wrap">
                            {t.description}
                            {t.suggestion && <div className="field-note">Suggested: {categoryLabel(doc, t.suggestion.categoryId)}</div>}
                          </td>
                          <td className="num">
                            {t.amount > 0 ? "In " : "Out "}
                            {formatMagnitude(t.amount, t.currency)}
                          </td>
                          <td>
                            <button type="button" className="button button-secondary" disabled={busy} onClick={() => setChoosing([t.id])} aria-label={`Choose what ${t.description} was for`}>
                              Choose…
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {g.ids.length > SHOWN && <p className="field-note">Showing the first {SHOWN}. Filter the Transactions tab by status to see them all.</p>}
              </div>
            </div>
          );
        })
      )}
      {choosing && (
        <CategoryDialog
          doc={doc}
          ids={choosing}
          onClose={() => setChoosing(null)}
          onDone={(text) => {
            setChoosing(null);
            setMessage(text);
          }}
        />
      )}
    </section>
  );
}
