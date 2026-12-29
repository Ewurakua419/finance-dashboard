"use client";

import { useMemo, useState } from "react";
import { cashInOut, isCashAccount, type AccountMovement, type BalanceAt } from "@/lib/cashflow";
import { formatDate } from "@/components/common/format";
import type { OpenSnapshot } from "@/components/categories/common";
import { fmt, PeriodPicker, useFlow, usePeriod } from "./common";

function Balance({ b, currency, owed }: { b: BalanceAt | null; currency: AccountMovement["currency"]; owed: boolean }) {
  if (!b) return <span className="muted">Not available</span>;
  return (
    <span title={b.source}>
      {fmt(b.amount, currency)}
      {owed && " owed"}
      <span className="field-note"> {b.basis === "recorded" ? "printed" : "worked out"}</span>
    </span>
  );
}

function AccountRow({ m }: { m: AccountMovement }) {
  const [open, setOpen] = useState(false);
  const owed = m.kind === "debt";
  return (
    <>
      <tr data-testid="cash-account">
        <th scope="row">
          {m.account.nickname}
          {m.coverage && <div className="field-note">{m.coverage}</div>}
        </th>
        <td className="num"><Balance b={m.opening} currency={m.currency} owed={owed} /></td>
        <td className="num">{fmt(m.moneyIn, m.currency)}</td>
        <td className="num">{fmt(m.moneyOut, m.currency)}</td>
        <td className="num"><Balance b={m.closing} currency={m.currency} owed={owed} /></td>
        <td className="num" data-testid="cash-discrepancy">{m.discrepancy === null ? <span className="muted">Not available</span> : m.discrepancy === 0 ? "Agrees" : fmt(m.discrepancy, m.currency)}</td>
        <td>
          <button type="button" className="button button-secondary" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="cash-toggle">
            {open ? "Hide" : "What it was"}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7}>
            <div className="field-row" data-testid="cash-breakdown">
              <div>
                <h4>{owed ? "Credits (payments and refunds)" : "Money in"}</h4>
                <ul className="comments-list">
                  {m.inLines.map((l) => (
                    <li key={l.role}>{l.label}: {fmt(l.amount, m.currency)} ({l.count})</li>
                  ))}
                  {m.inLines.length === 0 && <li className="muted">None</li>}
                </ul>
              </div>
              <div>
                <h4>{owed ? "Debits (purchases, fees, cash)" : "Money out"}</h4>
                <ul className="comments-list">
                  {m.outLines.map((l) => (
                    <li key={l.role}>{l.label}: {fmt(l.amount, m.currency)} ({l.count})</li>
                  ))}
                  {m.outLines.length === 0 && <li className="muted">None</li>}
                </ul>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function AccountTable({ list, caption, testId }: { list: readonly AccountMovement[]; caption: string; testId: string }) {
  if (list.length === 0) return null;
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testId}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col" className="num">Start</th>
            <th scope="col" className="num">In</th>
            <th scope="col" className="num">Out</th>
            <th scope="col" className="num">End</th>
            <th scope="col" className="num">Start + in − out = end?</th>
            <th scope="col"><span className="visually-hidden">Details</span></th>
          </tr>
        </thead>
        <tbody>
          {list.map((m) => (
            <AccountRow key={m.account.id} m={m} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** §8.1 view 1: every observed credit and debit, once, by account, with statement balances. */
export function CashTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const flow = useFlow(doc);
  const period = usePeriod(doc);
  const cashAccounts = useMemo(() => doc.accounts.filter(isCashAccount), [doc.accounts]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const view = useMemo(() => new Set(cashAccounts.filter((a) => !hidden.has(a.id)).map((a) => a.id as string)), [cashAccounts, hidden]);
  const result = useMemo(() => (period.range ? cashInOut(doc, flow.parts, period.range, flow.reconciliations, view) : null), [doc, flow, period.range, view]);
  if (!result || !period.range) return <p className="muted">No transactions yet.</p>;
  const cash = result.accounts.filter((m) => m.kind === "cash");
  const debt = result.accounts.filter((m) => m.kind === "debt");
  const investments = result.accounts.filter((m) => m.kind === "investment");

  return (
    <>
      <PeriodPicker period={period} testId="cash-period" />
      <p className="field-note">
        Every transaction counts once in its account&apos;s money in or out, even if its purpose isn&apos;t chosen yet. Dates here are posting dates (as on the statement). Balances are printed on a statement, worked out from a statement&apos;s opening balance and its rows, or not available — never guessed.
      </p>
      {cashAccounts.length > 1 && (
        <fieldset className="toolbar" data-testid="cash-view">
          <legend>Accounts in this view</legend>
          {cashAccounts.map((a) => (
            <label key={a.id} className="checkbox">
              <input
                type="checkbox"
                checked={!hidden.has(a.id)}
                onChange={(e) => {
                  const next = new Set(hidden);
                  if (e.target.checked) next.delete(a.id);
                  else next.add(a.id);
                  setHidden(next);
                }}
              />{" "}
              {a.nickname}
            </label>
          ))}
        </fieldset>
      )}
      {result.totals.map((t) => (
        <div key={t.currency} className="totals-grid" data-testid={`cash-totals-${t.currency}`}>
          <div className="total-tile">
            <span className="muted">Money in ({t.currency})</span>
            <strong>{fmt(t.netOfWithinIn, t.currency)}</strong>
            {t.withinIn > 0 && <span className="field-note">Plus {fmt(t.withinIn, t.currency)} moved between accounts in this view</span>}
          </div>
          <div className="total-tile">
            <span className="muted">Money out ({t.currency})</span>
            <strong>{fmt(t.netOfWithinOut, t.currency)}</strong>
            {t.withinOut > 0 && <span className="field-note">Plus {fmt(t.withinOut, t.currency)} moved between accounts in this view</span>}
          </div>
          <div className="total-tile" data-testid="cash-net">
            <span className="muted">Net cash movement</span>
            <strong>{fmt(t.moneyIn - t.moneyOut, t.currency)}</strong>
          </div>
          <div className="total-tile">
            <span className="muted">Balance at start → end</span>
            <strong>{t.opening === null || t.closing === null ? "Not available" : `${fmt(t.opening, t.currency)} → ${fmt(t.closing, t.currency)}`}</strong>
            {t.balancesMissing.length > 0 && <span className="field-note">No statement balance for {t.balancesMissing.join(", ")}</span>}
          </div>
        </div>
      ))}
      <AccountTable list={cash} caption={`Cash accounts, ${formatDate(period.range.from)} to ${formatDate(period.range.to)}`} testId="cash-accounts" />
      <AccountTable list={debt} caption="Cards and loans (what you owe, not cash)" testId="debt-accounts" />
      <AccountTable list={investments} caption="Investments and pensions" testId="investment-accounts" />
    </>
  );
}
