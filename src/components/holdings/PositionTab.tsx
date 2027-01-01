"use client";

import { useMemo, useState } from "react";
import { addDays, isLocalDate, type LocalDate } from "@/lib/dates";
import { GROUP_LABELS, positionAt, positionChange, type HoldingGroup, type HoldingValue } from "@/lib/holdings";
import type { OpenSnapshot } from "@/components/categories/common";
import { Fold } from "@/components/common/Fold";
import { formatDate, plural } from "@/components/common/format";
import { fmt, fmtOrDash, today, useContext } from "./common";

const GROUP_ORDER: readonly HoldingGroup[] = ["cash", "savings-restricted", "investments", "pensions", "property", "other-assets", "mortgages", "cards", "loans", "other-debts"];

/** "2 items: £12,000.00", and how many of them have no value. */
function groupSummary(items: readonly HoldingValue[], currency: string): string {
  const missing = items.filter((i) => i.converted === null).length;
  const total = fmt(items.reduce((n, i) => n + (i.converted ?? 0), 0), currency);
  if (missing === items.length) return `${plural(items.length, "item")}, no value yet`;
  return `${plural(items.length, "item")}: ${total}${missing > 0 ? `, ${missing} without a value` : ""}`;
}

function ItemRow({ item, currency }: { item: HoldingValue; currency: string }) {
  return (
    <tr data-testid="position-item" data-basis={item.basis}>
      <th scope="row">
        {item.name}
        <div className="field-note">{item.typeLabel}</div>
      </th>
      <td className="num" data-testid="position-amount">
        {item.amount === null ? <span className="badge">Missing</span> : fmt(item.amount, item.currency)}
        {item.amount !== null && item.currency !== currency && <div className="field-note">{fmtOrDash(item.converted, currency)}</div>}
      </td>
      <td>
        {item.valueDate ? formatDate(item.valueDate) : "—"}
        {item.stale && <div><span className="badge">Older than usual</span></div>}
      </td>
      <td>
        <div data-testid="position-verification">{item.verification}</div>
        <div className="field-note">{item.source}</div>
        {item.note && <div className="field-note" data-testid="position-note">{item.note}</div>}
      </td>
    </tr>
  );
}

/** §9.3–§9.4: the position on a date, the three cash measures, property equity and the change between two dates. */
export function PositionTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const context = useContext(doc);
  const currency = doc.household.reportingCurrency;
  const [asOfText, setAsOf] = useState<string>(today());
  const asOf = (isLocalDate(asOfText) ? asOfText : today()) as LocalDate;
  const [fromText, setFrom] = useState<string>("");
  const position = useMemo(() => positionAt(doc, asOf, context), [doc, asOf, context]);
  const change = useMemo(() => (isLocalDate(fromText) && fromText <= asOf ? positionChange(doc, fromText as LocalDate, asOf, context) : null), [doc, fromText, asOf, context]);
  const equity = position.property.filter((p) => p.equity !== null).reduce((n, p) => n + (p.equity as number), 0);
  const cash = position.cash;

  if (position.items.length === 0) {
    return (
      <p className="muted" data-testid="position-empty">
        Nothing to show yet. Import statements, or add assets and debts on the <a href="#holdings">Assets &amp; debts</a> tab.
      </p>
    );
  }

  return (
    <>
      <div className="toolbar">
        <label className="inline-select">
          Position on <input type="date" value={asOfText} onChange={(e) => setAsOf(e.target.value)} data-testid="position-date" />
        </label>
      </div>
      <p className="field-note">
        Each figure is the value on or before this date, with where it came from. A later value is never used for an earlier date, and a missing value is never counted as zero.
      </p>
      <div className="cards" data-testid="position-totals">
        <section className="card">
          <h2>Total assets</h2>
          <p className="stat-line" data-testid="position-assets">{fmt(position.totalAssets, currency)}</p>
          {position.pensions > 0 && <p className="field-note">Includes pensions {fmt(position.pensions, currency)}, which usually can&apos;t be used yet.</p>}
        </section>
        <section className="card">
          <h2>Total liabilities</h2>
          <p className="stat-line" data-testid="position-liabilities">{fmt(position.totalLiabilities, currency)}</p>
        </section>
        <section className="card">
          <h2>Net worth</h2>
          <p className="stat-line" data-testid="position-net">{fmt(position.netWorth, currency)}</p>
          {!position.complete && <p className="field-note" data-testid="position-partial">Partial: {position.exclusions.length} left out (see below).</p>}
        </section>
        <section className="card">
          <h2>Property equity</h2>
          <p className="stat-line" data-testid="position-equity">{position.property.length === 0 ? "—" : fmt(equity, currency)}</p>
          {position.property.some((p) => p.equity === null) && <p className="field-note">Some property equity can&apos;t be confirmed (see below).</p>}
        </section>
      </div>

      <section className="card" data-testid="position-cash">
        <h2>Cash</h2>
        <dl className="facts">
          <dt>Cash you can use now</dt>
          <dd data-testid="cash-accessible">{fmt(cash.accessible, currency)}</dd>
          <dt>Already set aside</dt>
          <dd data-testid="cash-set-aside">{fmt(cash.setAside, currency)}</dd>
          {cash.shortfall !== null ? (
            <>
              <dt>Shortfall</dt>
              <dd data-testid="cash-shortfall">{fmt(cash.shortfall, currency)} more is set aside than is held</dd>
            </>
          ) : (
            <>
              <dt>Not yet set aside</dt>
              <dd data-testid="cash-uncommitted">{fmtOrDash(cash.uncommitted, currency)}</dd>
            </>
          )}
        </dl>
        <p className="field-note">
          Cash you can use now is current accounts and savings with instant access. Notice and fixed-term savings, investments, pensions and property aren&apos;t counted. <a href="#set-aside">Money set aside</a> is deducted.
        </p>
        {cash.earmarks.filter((u) => !u.counted).map((u) => (
          <p key={u.earmark.id} className="field-note" data-testid="cash-not-counted">
            {u.earmark.purpose}: {u.reason}.
          </p>
        ))}
        {cash.notes.length > 0 && (
          <ul className="comments-list" data-testid="cash-notes">
            {cash.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </section>

      {position.exclusions.length > 0 && (
        <section data-testid="position-exclusions">
          <h2>Left out of the totals</h2>
          <ul className="comments-list">
            {position.exclusions.map((e) => <li key={e.name}>{e.name}: {e.reason}</li>)}
          </ul>
        </section>
      )}

      {GROUP_ORDER.map((g) => {
        const items = position.items.filter((i) => i.group === g);
        if (items.length === 0) return null;
        return (
          <Fold key={g} level={2} title={GROUP_LABELS[g]} testId={`position-group-${g}`} summary={groupSummary(items, currency)}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col" className="num">{g === "mortgages" || g === "cards" || g === "loans" || g === "other-debts" ? "Owed" : "Value"}</th>
                    <th scope="col">Dated</th>
                    <th scope="col">Source and check</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => <ItemRow key={i.key} item={i} currency={currency} />)}
                </tbody>
              </table>
            </div>
          </Fold>
        );
      })}

      {position.property.length > 0 && (
        <Fold level={2} title="Property equity" testId="position-property" summary={plural(position.property.length, "property", "properties")}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Property</th>
                  <th scope="col" className="num">Value</th>
                  <th scope="col" className="num">Mortgages</th>
                  <th scope="col" className="num">Equity</th>
                  <th scope="col" className="num">Loan to value</th>
                </tr>
              </thead>
              <tbody>
                {position.property.map((p) => (
                  <tr key={p.property.key} data-testid="equity-row">
                    <th scope="row">
                      {p.property.name}
                      {p.note && <div className="field-note">{p.note}</div>}
                    </th>
                    <td className="num">{fmtOrDash(p.property.converted, currency)}</td>
                    <td className="num">{p.mortgages.length === 0 ? "None recorded" : fmt(p.mortgages.reduce((n, m) => n + (m.converted ?? 0), 0), currency)}</td>
                    <td className="num" data-testid="equity-amount">{p.equity === null ? "Can't confirm" : fmt(p.equity, currency)}</td>
                    <td className="num">{p.ltv ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Fold>
      )}

      <Fold level={2} title="Change over a period" testId="position-change" summary="Compare two dates">
        <div className="toolbar">
          <label className="inline-select">
            From <input type="date" value={fromText} max={asOf} onChange={(e) => setFrom(e.target.value)} data-testid="change-from" />
          </label>
          <span className="field-note">to {formatDate(asOf)} (the date above). The opening position is at the end of the day before.</span>
        </div>
        {change && (
          <>
            <dl className="facts">
              <dt>Opening net worth ({formatDate(addDays(fromText as LocalDate, -1))})</dt>
              <dd>{fmt(change.opening.netWorth, currency)}</dd>
              <dt>Closing net worth</dt>
              <dd>{fmt(change.closing.netWorth, currency)}</dd>
              <dt>Change</dt>
              <dd data-testid="change-total">{change.change === null ? "Not comparable" : fmt(change.change, currency)}</dd>
              <dt>Like-for-like change</dt>
              <dd data-testid="change-like">{fmt(change.likeForLike.change, currency)} across {change.likeForLike.holdings.length} holdings valued on both dates</dd>
            </dl>
            {change.reason && <p className="field-note" data-testid="change-reason">{change.reason}</p>}
            {change.drivers.length > 0 && (
              <ul className="comments-list" data-testid="change-drivers">
                {change.drivers.map((x) => <li key={x.label}>{x.label}: {fmt(x.amount, currency)}</li>)}
              </ul>
            )}
          </>
        )}
      </Fold>
    </>
  );
}
