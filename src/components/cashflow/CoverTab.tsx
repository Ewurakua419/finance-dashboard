"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { essentialCover, setCoverAccount, setEssentialMonthly, type Method, type Stress, type WindowMonths } from "@/lib/cashflow";
import { formatMonthLabel, localToday, type LocalDate } from "@/lib/dates";
import { readPositiveAmount } from "@/lib/ledger/values";
import { addEarmark, earmarksAt, removeEarmark } from "@/lib/holdings/earmarks";
import { accountLabel } from "@/lib/ledger";
import { money, toDecimalString } from "@/lib/money";
import type { Account } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate } from "@/components/common/format";
import type { OpenSnapshot } from "@/components/categories/common";
import { fmt, MethodPicker, Money, useFlow } from "./common";

type Change = Parameters<NonNullable<ReturnType<typeof useSessionController>>["apply"]>[1];
const month = (m: string) => formatMonthLabel(`${m}-01` as LocalDate);

/** §8.6: how many months accessible cash would cover essential spending and required commitments. */
export function CoverTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const controller = useSessionController();
  const flow = useFlow(doc);
  const currency = doc.household.reportingCurrency;
  const [method, setMethod] = useState<Method | "">("");
  const [windowMonths, setWindow] = useState<WindowMonths | 0>(0);
  const [incomeDrop, setIncomeDrop] = useState("");
  const [essentialRise, setEssentialRise] = useState("");
  const [own, setOwn] = useState(doc.cashflow.essentialMonthly ? toDecimalString(money(doc.cashflow.essentialMonthly.amount, doc.cashflow.essentialMonthly.currency)) : "");
  const [reserveAccount, setReserveAccount] = useState("");
  const [reserveAmount, setReserveAmount] = useState("");
  const [reserveNote, setReserveNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = session.busy !== null;
  const ownSet = doc.cashflow.essentialMonthly !== null && doc.cashflow.essentialMonthly.currency === currency;
  const chosen = method !== "" && windowMonths !== 0;

  const stress: Stress | null = useMemo(() => {
    if (incomeDrop.trim() === "" && essentialRise.trim() === "") return null;
    const a = Number(incomeDrop || "0");
    const b = Number(essentialRise || "0");
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || a > 100 || b < 0 || b > 500) return null;
    return { incomeDropPercent: a, essentialRisePercent: b };
  }, [incomeDrop, essentialRise]);
  const stressInvalid = stress === null && (incomeDrop.trim() !== "" || essentialRise.trim() !== "");

  const cover = useMemo(
    () =>
      chosen || ownSet
        ? essentialCover(doc, flow.parts, flow.series, {
            reconciliations: flow.reconciliations,
            // The owner's own amount needs no method; history and the scenario's income do.
            method: method === "" ? "median" : method,
            windowMonths: windowMonths === 0 ? 3 : windowMonths,
            asOf: localToday(),
            stress: chosen ? stress : null,
          })
        : null,
    [chosen, ownSet, doc, flow, method, windowMonths, stress],
  );

  function run(label: string, change: Change, done: string): boolean {
    if (!controller) return false;
    const result = controller.apply(label, change);
    setError(result.ok ? null : result.message);
    setMessage(result.ok ? done : null);
    return result.ok;
  }

  function amountOf(raw: string, what: string): number | null {
    try {
      return readPositiveAmount(raw, currency);
    } catch {
      setError(`Enter ${what} as a positive number, like 1500.00.`);
      setMessage(null);
      return null;
    }
  }

  function saveOwn(event: FormEvent) {
    event.preventDefault();
    const amount = amountOf(own, "the monthly amount");
    if (amount !== null) run("Set your own monthly essential amount", (d, now) => ({ doc: setEssentialMonthly(d, { currency, amount }, now), value: null }), "Your own monthly amount is now used.");
  }

  function saveReserve(event: FormEvent) {
    event.preventDefault();
    const amount = amountOf(reserveAmount, "the amount set aside");
    if (amount === null) return;
    const account = doc.accounts.find((a) => a.id === reserveAccount) ?? null;
    const ok = run(
      "Record money set aside",
      (d, now) => ({ doc: addEarmark(d, { accountId: account ? account.id : null, currency: account ? account.currency : currency, amount, purpose: reserveNote.trim() || "Money set aside", kind: "reserve", from: localToday(), until: null }, now).doc, value: null }),
      "Money set aside recorded. It is deducted from the cash available.",
    );
    if (ok) {
      setReserveAmount("");
      setReserveNote("");
    }
  }

  const setAside = earmarksAt(doc, localToday());
  const cashAccounts = doc.accounts.filter((a) => a.inHousehold && (a.type === "current" || a.type === "savings"));
  return (
    <>
      <p className="field-note">
        Months that accessible cash would cover essential spending and required debt payments if income stopped. Cash comes from the latest statement balance of each current and savings account, and only when that statement&apos;s numbers agree. Cards, loans, unused credit, investments and pensions are never counted as cash. This is an estimate from history, not a promise.
      </p>
      {message && <p className="field-note" role="status" data-testid="cover-message">{message}</p>}
      {error && <p className="form-error" role="alert" data-testid="cover-error">{error}</p>}
      <MethodPicker method={method} window={windowMonths} onMethod={setMethod} onWindow={setWindow} testId="cover-method" />
      {!cover ? (
        <p className="muted" data-testid="cover-choose">
          Choose the months to use and how to find a typical month, or enter your own monthly amount below. Nothing is worked out until you choose: there is no default.
        </p>
      ) : (
        <section className="card" data-testid="cover-result">
          <h2>Essential spending cover</h2>
          {cover.months === null ? (
            <p className="stat-line" data-testid="cover-reason">{cover.reason}</p>
          ) : (
            <p className="stat-line" data-testid="cover-months">
              About <strong>{cover.months} months</strong>
              {cover.asOf && <span className="field-note"> (balances as at {formatDate(cover.asOf)})</span>}
            </p>
          )}
          <dl className="facts" data-testid="cover-breakdown">
            <dt>Cash in counted accounts</dt>
            <dd data-testid="cover-gross"><Money minor={cover.gross} currency={currency} /></dd>
            <dt>Less money set aside</dt>
            <dd data-testid="cover-reserves">{fmt(cover.reserves, currency)}</dd>
            <dt>Cash available</dt>
            <dd data-testid="cover-eligible"><Money minor={cover.eligible} currency={currency} /></dd>
            {cover.denominator && (
              <>
                <dt>A month of essentials</dt>
                <dd data-testid="cover-monthly">
                  {fmt(cover.denominator.amount, currency)}
                  {cover.denominator.source === "yours" ? (
                    <div className="field-note">Your own monthly amount.</div>
                  ) : (
                    <div className="field-note">
                      Essential spending {fmt(cover.denominator.essentialSpending, currency)} + yearly essential bills spread monthly {fmt(cover.denominator.irregularAllowance, currency)} + required debt payments {fmt(cover.denominator.requiredDebt, currency)} + essential regular payments in other categories {fmt(cover.denominator.commitments, currency)}. {method === "median" ? "Median" : "Mean"} of {cover.denominator.months.map(month).join(", ")}.
                      {cover.denominator.categories.length > 0 && ` Essential categories: ${cover.denominator.categories.join(", ")}.`}
                    </div>
                  )}
                </dd>
              </>
            )}
          </dl>
          {cover.notes.length > 0 && (
            <ul className="comments-list" data-testid="cover-notes">
              {cover.notes.map((n) => (
                <li key={n}>{n}.</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <h2>Accounts</h2>
      {cover === null ? null : (
        <div className="table-wrap">
          <table className="table" data-testid="cover-accounts">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col" className="num">Latest balance</th>
                <th scope="col">Counted?</th>
                <th scope="col"><span className="visually-hidden">Available now</span></th>
              </tr>
            </thead>
            <tbody>
              {cover.accounts.map((a) => (
                <tr key={a.account.id} data-testid="cover-account" data-included={a.included}>
                  <th scope="row">{accountLabel(a.account)}</th>
                  <td className="num">
                    {a.balance === null ? "—" : <Money minor={a.balance} currency={a.account.currency} />}
                    {a.asOf && <div className="field-note">{formatDate(a.asOf)}</div>}
                  </td>
                  <td>{a.included ? (a.reason ?? "Yes") : `No: ${a.reason ?? ""}`}</td>
                  <td>
                    {(a.account.type === "current" || a.account.type === "savings") && (
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={!doc.cashflow.coverExcludedAccountIds.includes(a.account.id)}
                          disabled={busy}
                          onChange={(e) => run("Mark an account available or not", (d, now) => ({ doc: setCoverAccount(d, a.account.id, e.target.checked, now), value: null }), e.target.checked ? `${accountLabel(a.account)} counted as available.` : `${accountLabel(a.account)} left out: not available now.`)}
                          data-testid="cover-available"
                        />{" "}
                        Available now
                      </label>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cover === null && <p className="muted">Shown once you choose above.</p>}

      <h2>Money set aside</h2>
      <p className="field-note">
        Money already earmarked (for example a house deposit or tax bill) is deducted so it isn&apos;t counted as available. These are the same amounts as on{" "}
        <Link href="/holdings/#set-aside">Assets &amp; debts → Money set aside</Link>, where you can date, release or mark them used.
      </p>
      {setAside.length > 0 && (
        <ul className="comments-list" data-testid="cover-reserve-list">
          {setAside.map((r) => (
            <li key={r.id} data-testid="cover-reserve">
              {fmt(r.amount, r.currency)}
              {r.accountId && ` in ${doc.accounts.find((a) => a.id === r.accountId) ? accountLabel(doc.accounts.find((a) => a.id === r.accountId) as Account) : "an account"}`}
              {` — ${r.purpose}`}{" "}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => run("Remove money set aside", (d, now) => ({ doc: removeEarmark(d, r.id, now), value: null }), "Money set aside removed.")} data-testid="cover-reserve-remove">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="toolbar" onSubmit={saveReserve} noValidate>
        <label className="inline-select">
          Account{" "}
          <select value={reserveAccount} onChange={(e) => setReserveAccount(e.target.value)} data-testid="cover-reserve-account">
            <option value="">Any ({currency})</option>
            {cashAccounts.map((a) => (
              <option key={a.id} value={a.id}>{accountLabel(a)}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Amount <input type="text" inputMode="decimal" value={reserveAmount} onChange={(e) => setReserveAmount(e.target.value)} data-testid="cover-reserve-amount" />
        </label>
        <label className="inline-select">
          For <input type="text" maxLength={200} value={reserveNote} onChange={(e) => setReserveNote(e.target.value)} data-testid="cover-reserve-note" />
        </label>
        <button type="submit" className="button button-secondary" disabled={busy} data-testid="cover-reserve-add">Add</button>
      </form>

      <h2>Your own monthly amount</h2>
      <p className="field-note">Instead of history, you can give the monthly amount you need for essentials ({currency}). It is used until you clear it.</p>
      <form className="toolbar" onSubmit={saveOwn} noValidate>
        <label className="inline-select">
          A month of essentials <input type="text" inputMode="decimal" value={own} onChange={(e) => setOwn(e.target.value)} data-testid="cover-own" />
        </label>
        <button type="submit" className="button button-secondary" disabled={busy} data-testid="cover-own-save">Use this amount</button>
        {doc.cashflow.essentialMonthly && (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => {
              if (run("Clear your own monthly amount", (d, now) => ({ doc: setEssentialMonthly(d, null, now), value: null }), "History is used again.")) setOwn("");
            }}
            data-testid="cover-own-clear"
          >
            Use history instead
          </button>
        )}
      </form>

      <h2>What if?</h2>
      <p className="field-note">A scenario changes only what it says. It needs the months and method above, because income comes from history.</p>
      <div className="toolbar">
        <label className="inline-select">
          Income lower by <input type="number" min={0} max={100} className="input-short" value={incomeDrop} onChange={(e) => setIncomeDrop(e.target.value)} data-testid="cover-stress-income" />%
        </label>
        <label className="inline-select">
          Essentials higher by <input type="number" min={0} max={500} className="input-short" value={essentialRise} onChange={(e) => setEssentialRise(e.target.value)} data-testid="cover-stress-essential" />%
        </label>
      </div>
      {stressInvalid && <p className="form-error" role="alert">Use percentages from 0 to 100 for income and 0 to 500 for essentials.</p>}
      {stress && !chosen && <p className="muted" data-testid="cover-stress-choose">Choose the months and method above to see the scenario.</p>}
      {cover?.stress && (
        <div className="callout" data-testid="cover-stress">
          <p>{cover.stress.text}</p>
          <p className="field-note">
            With no income at all: {cover.stress.monthsWithoutIncome} months at {fmt(cover.stress.monthlyEssential, currency)} a month.
            {cover.stress.monthlyIncome !== null && ` Income in the scenario: ${fmt(cover.stress.monthlyIncome, currency)} a month.`}
          </p>
        </div>
      )}
      {cover && cover.months === null && stress && chosen && <p className="muted">The scenario needs a cover figure first.</p>}
    </>
  );
}
