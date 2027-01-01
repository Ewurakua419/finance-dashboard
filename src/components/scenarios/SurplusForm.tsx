"use client";

import { useState, type FormEvent } from "react";
import { addMonths, isLocalDate, startOfMonth } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import { checkChange } from "@/lib/scenarios";
import type { ScenarioChange, WorkspaceDocument } from "@/lib/workspace/schema";
import { amountOrNull, fmt, today } from "@/components/plans/common";

/** "Allocate your surplus": split what the plan leaves each month between goals, loans and investing. What's left stays as cash. */
export function SurplusForm({ doc, surplus, onDone, onCancel }: { doc: WorkspaceDocument; surplus: number; onDone: (changes: ScenarioChange[]) => void; onCancel: () => void }) {
  const home = doc.household.reportingCurrency;
  const goals = doc.goals.filter((g) => g.status === "active" && g.currency === home);
  const loans = doc.liabilities.filter((l) => l.status === "active" && l.terms !== null && l.currency === home);
  const [amounts, setAmounts] = useState<Readonly<Record<string, string>>>({});
  const [from, setFrom] = useState<string>(startOfMonth(addMonths(today(), 1)));
  const [annualReturn, setAnnualReturn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const read = (key: string) => {
    try {
      return amountOrNull(amounts[key] ?? "", home, "each amount") ?? 0;
    } catch {
      return 0;
    }
  };
  const used = [...goals, ...loans].reduce((n, x) => n + read(x.id), 0) + read("invest");
  const left = surplus - used;

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (!isLocalDate(from)) throw new Error("Enter when it starts.");
      const amount = (key: string) => amountOrNull(amounts[key] ?? "", home, "each amount") ?? 0;
      const changes: ScenarioChange[] = [
        ...goals.filter((g) => amount(g.id) > 0).map((g): ScenarioChange => ({ kind: "goal", goalId: g.id, costPercent: 0, shiftMonths: 0, monthlySaving: (g.monthlySaving ?? 0) + amount(g.id), assumedReturn: null, inflationRate: null })),
        ...loans.filter((l) => amount(l.id) > 0).map((l): ScenarioChange => ({ kind: "overpay", debtId: l.id as Id<"liability">, monthly: amount(l.id), from, lump: 0, lumpDate: null })),
        ...(amount("invest") > 0 ? [{ kind: "invest", monthly: amount("invest"), lump: 0, from, annualReturn } as ScenarioChange] : []),
      ];
      if (changes.length === 0) throw new Error("Enter at least one amount.");
      onDone(changes.map((c) => checkChange(doc, c)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const input = (key: string, label: string) => (
    <div className="field" key={key}>
      <label>
        {label}
        <input inputMode="decimal" value={amounts[key] ?? ""} onChange={(e) => setAmounts((a) => ({ ...a, [key]: e.target.value }))} data-testid="surplus-amount" />
      </label>
    </div>
  );

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="surplus-form">
      <h4>Allocate your surplus</h4>
      <p data-testid="surplus-available">
        {surplus > 0 ? (
          <>Your plan leaves <strong className="nowrap">{fmt(surplus, home)}</strong> a month on average, after everything in your forecast. Choose where some of it goes. The rest stays as cash.</>
        ) : (
          <>Your plan has no surplus: on average <strong className="nowrap">{fmt(-surplus, home)}</strong> a month more goes out than comes in. You can still try amounts here, but they add to that.</>
        )}
      </p>
      {error && <p className="form-error" role="alert" data-testid="surplus-error">{error}</p>}
      {goals.map((g) => input(g.id, `More each month for "${g.name}" (${home})`))}
      {loans.map((l) => input(l.id, `Extra each month off "${l.nickname}" (${home})`))}
      {input("invest", `Invest each month (${home})`)}
      {read("invest") > 0 && (
        <div className="field">
          <label>
            Assumed return (% a year, after charges)
            <input inputMode="decimal" className="input-short" value={annualReturn} onChange={(e) => setAnnualReturn(e.target.value)} data-testid="surplus-return" />
          </label>
        </div>
      )}
      <div className="field">
        <label>
          Loan payments and investing start
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        {goals.length > 0 && <p className="field-note">Goal saving follows each goal&apos;s own start date, or next month if it has none.</p>}
      </div>
      <p className={left < 0 && used > 0 ? "callout" : "field-note"} role="status" data-testid="surplus-left">
        {surplus <= 0 ? `These amounts add ${fmt(used, home)} a month to what goes out.` : left < 0 ? `That's ${fmt(-left, home)} a month more than your plan leaves.` : `${fmt(left, home)} a month left as cash.`}
      </p>
      <div className="button-row">
        <button type="submit" className="button" data-testid="surplus-save">Add these changes</button>
        <button type="button" className="button button-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
