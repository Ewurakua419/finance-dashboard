"use client";

import { useMemo, useState } from "react";
import type { Id } from "@/lib/ids";
import {
  alternativesFor,
  BASIS_LABELS,
  classifyAll,
  clearDismissedMatches,
  confirmMatches,
  dismissSuggestion,
  linkTransactions,
  matchSuggestions,
  relinkMatch,
  SUGGESTION_REASON_TEXT,
  TREATMENT_LABELS,
  unlinkMatch,
  type Suggestion,
} from "@/lib/reconcile";
import { categoryByKey, setCategory } from "@/lib/categories";
import type { SessionSnapshot } from "@/lib/session/controller";
import type { Link, Transaction } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatMinor, plural } from "@/components/common/format";
import { Evidence, Leg, Legs, linkKindLabel } from "./shared";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

/**
 * Matches between household accounts (PRD §5, §5.1): automatic matches are
 * shown for the owner to keep, undo or replace; suggestions to link or turn
 * down; and rows whose other side isn't imported yet, shown separately.
 */
export function MatchesTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [message, setMessage] = useState<string | null>(null);
  const [relinking, setRelinking] = useState<Id<"link"> | null>(null);
  const busy = session.busy !== null;
  const suggestions = useMemo(() => matchSuggestions(doc), [doc]);
  const classes = useMemo(() => classifyAll(doc), [doc]);
  const automatic = doc.links.filter((l) => !l.confirmed);
  const confirmed = doc.links.filter((l) => l.confirmed);
  const unresolved = useMemo(() => doc.transactions.filter((t) => t.duplicateOf === null && classes.get(t.id)?.basis === "unresolved"), [doc, classes]);

  function run(label: string, change: Parameters<NonNullable<typeof controller>["apply"]>[1], done?: string) {
    if (!controller) return;
    const result = controller.apply(label, change);
    setMessage(result.ok ? (done ?? null) : result.message);
    if (result.ok) setRelinking(null);
  }

  const keep = (ids: Id<"link">[]) => run(ids.length === 1 ? "Keep a match" : `Keep ${ids.length} matches`, (d, now) => ({ doc: confirmMatches(d, ids, now), value: null }), ids.length === 1 ? "Match kept." : `${ids.length} matches kept.`);
  const unlink = (id: Id<"link">) => run("Undo a match", (d, now) => ({ doc: unlinkMatch(d, id, now), value: null }), "Match undone. It won't be made again automatically; both rows are shown as unmatched.");
  const relink = (id: Id<"link">, s: Suggestion) => run("Choose a different match", (d, now) => ({ doc: relinkMatch(d, id, [...s.outIds, ...s.inIds], now).doc, value: null }), "Match changed.");
  const link = (s: Suggestion) => run("Link a suggested match", (d, now) => ({ doc: linkTransactions(d, [...s.outIds, ...s.inIds], now).doc, value: null }), "Linked. They are no longer counted as spending or income.");
  const dismiss = (s: Suggestion) => run("Turn down a suggested match", (d, now) => ({ doc: dismissSuggestion(d, s, now), value: null }), "Turned down. It won't be suggested again.");
  const notInternal = (t: Transaction) =>
    run("Mark as not a transfer", (d, now) => ({ doc: setCategory(d, [t.id], { categoryId: categoryByKey(d, "unclassified").id }, now), value: null }), "Marked as an ordinary payment, not between your accounts. Choose what it was for on the Income & spending page.");

  const linkBlock = (l: Link, auto: boolean) => (
    <li key={l.id} className="match-item" data-testid={auto ? "automatic-match" : "confirmed-match"}>
      <strong>{linkKindLabel(doc, l)}</strong>{" "}
      <span className={`badge badge-match-${auto ? "automatic" : "confirmed"}`}>{auto ? "Matched automatically" : l.origin === "owner" ? "Linked by you" : "Kept by you"}</span>
      <Legs doc={doc} outIds={l.outIds} inIds={l.inIds} />
      <Evidence evidence={l.evidence} />
      <div className="button-row">
        {auto && <button type="button" className="button" disabled={busy} onClick={() => keep([l.id])} data-testid="keep-match">Keep</button>}
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => unlink(l.id)} data-testid="unlink-match">Not a match</button>
        {l.outIds.length === 1 && l.inIds.length === 1 && (
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRelinking(relinking === l.id ? null : l.id)} aria-expanded={relinking === l.id} data-testid="relink-match">
            Choose a different match
          </button>
        )}
      </div>
      {relinking === l.id && alternatives(l.id)}
    </li>
  );

  function alternatives(linkId: Id<"link">) {
    const onPick = (s: Suggestion) => relink(linkId, s);
    const options = alternativesFor(doc, linkId);
    if (options.length === 0) return <p className="field-note">No other transaction has the same amount within a few days on another of your accounts. Use <strong>Not a match</strong>, then link the right rows on the Transactions page.</p>;
    return (
      <ul className="match-list" data-testid="alternatives">
        {options.map((s) => (
          <li key={[...s.outIds, ...s.inIds].join("-")} className="match-item">
            <Legs doc={doc} outIds={s.outIds} inIds={s.inIds} />
            <Evidence evidence={s.evidence} />
            <button type="button" className="button" disabled={busy} onClick={() => onPick(s)} data-testid="use-alternative">Use this match instead</button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="matches-heading" data-testid="matches-tab">
      <h2 id="matches-heading">Matches between your accounts</h2>
      <p className="field-note">
        A payment from one of your accounts to another (for example a credit card repayment from a current account) appears on both statements.
        Matched, it counts once: as a movement between your accounts, never as spending or income. Purchases on the card are the spending.
      </p>
      {message && <p role="status" className="status-line" data-testid="matches-message">{message}</p>}

      <h3>Matched automatically: please check</h3>
      {automatic.length === 0 ? (
        <p className="muted" data-testid="no-automatic">Nothing waiting. Matches made automatically appear here until you keep or undo them.</p>
      ) : (
        <>
          <p>
            {plural(automatic.length, "payment")} {automatic.length === 1 ? "was" : "were"} matched automatically because the evidence was clear. They already count
            correctly; keep them, or undo any that are wrong.
          </p>
          <button type="button" className="button" disabled={busy} onClick={() => keep(automatic.map((l) => l.id))} data-testid="keep-all-matches">Keep all {automatic.length}</button>
          <ul className="match-list">{automatic.map((l) => linkBlock(l, true))}</ul>
        </>
      )}

      <h3>Suggested matches</h3>
      {suggestions.length === 0 ? (
        <p className="muted" data-testid="no-suggestions">No suggestions.</p>
      ) : (
        <ul className="match-list">
          {suggestions.map((s) => (
            <li key={[...s.outIds, ...s.inIds].join("-")} className="match-item" data-testid="suggestion">
              <strong>{linkKindLabel(doc, s)}?</strong>
              <p className="field-note">{SUGGESTION_REASON_TEXT[s.reason]}</p>
              <Legs doc={doc} outIds={s.outIds} inIds={s.inIds} />
              {s.fx && (
                <p className="field-note">
                  At your rate of {s.fx.rate.rate} {s.fx.rate.to} per {s.fx.rate.from}
                  {s.fx.rate.date ? ` (for ${s.fx.rate.date})` : ""}, the money out is about {formatMinor(s.fx.converted, doc.transactions.find((t) => t.id === s.inIds[0])?.currency ?? s.fx.rate.to)}: {s.fx.differencePercent}% apart.
                  Both original amounts are kept; nothing is converted.
                </p>
              )}
              <Evidence evidence={s.evidence} />
              <div className="button-row">
                <button type="button" className="button" disabled={busy} onClick={() => link(s)} data-testid="link-suggestion">Link them</button>
                <button type="button" className="button button-secondary" disabled={busy} onClick={() => dismiss(s)} data-testid="dismiss-suggestion">Not a match</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3>Other side not found yet</h3>
      {unresolved.length === 0 ? (
        <p className="muted" data-testid="no-unresolved">None.</p>
      ) : (
        <>
          <p className="field-note">
            These look like one side of a transfer or card repayment, but the other side isn&apos;t in your imported statements (that statement may not be
            uploaded yet). They are shown separately and are not counted as spending or income. When the other statement arrives they are matched
            automatically.
          </p>
          <ul className="match-list" data-testid="unresolved-list">
            {unresolved.map((t) => {
              const c = classes.get(t.id);
              return (
                <li key={t.id} className="match-item" data-testid="unresolved">
                  <strong>Probably: {c ? TREATMENT_LABELS[c.treatment] : ""}</strong> <span className="badge badge-unresolved">{BASIS_LABELS.unresolved}</span>
                  <Leg doc={doc} transaction={t} side={t.amount < 0 ? "out" : "in"} />
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => notInternal(t)} data-testid="not-internal">It&apos;s an ordinary payment, not between my accounts</button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <details>
        <summary>Confirmed matches ({confirmed.length})</summary>
        {confirmed.length === 0 ? <p className="muted">None yet.</p> : <ul className="match-list">{confirmed.map((l) => linkBlock(l, false))}</ul>}
      </details>
      {doc.dismissedMatches.length > 0 && (
        <p className="field-note">
          {plural(doc.dismissedMatches.length, "pairing")} you turned down or undid won&apos;t be suggested again.{" "}
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => run("Forget turned-down matches", (d, now) => ({ doc: clearDismissedMatches(d, now), value: null }), "Forgotten: they can be suggested or matched again.")}>
            Forget them
          </button>
        </p>
      )}
    </section>
  );
}
