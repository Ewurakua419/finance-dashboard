"use client";

import { useState, type FormEvent } from "react";
import { addMonths, isLocalDate, startOfMonth, type LocalDate } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import type { CurrencyCode } from "@/lib/money";
import { CHANGE_LABELS, checkChange } from "@/lib/scenarios";
import type { PlanDirection, PlanFrequency, ScenarioChange, ScenarioChangeKind, WorkspaceDocument } from "@/lib/workspace/schema";
import { PLAN_FREQUENCY_LABELS } from "@/lib/planning";
import { amountOrNull, currencyChoices, fmt, today, toInput } from "@/components/plans/common";

type Fields = Readonly<Record<string, string>>;
type FieldType = "text" | "amount" | "percent" | "months" | "years" | "date" | "select" | "check";

interface FieldSpec {
  readonly key: string;
  readonly label: string;
  readonly type: FieldType;
  readonly note?: string;
  readonly options?: readonly (readonly [string, string])[];
}

const nextMonth = (): LocalDate => startOfMonth(addMonths(today(), 1));
const DIRECTIONS = [["up", "Goes up by"], ["down", "Goes down by"]] as const;

/** What each kind of change needs, given what the household has recorded. */
function fieldsFor(kind: ScenarioChangeKind, doc: WorkspaceDocument, f: Fields): FieldSpec[] {
  const home = doc.household.reportingCurrency;
  const loans = doc.liabilities.filter((l) => l.status === "active" && l.terms !== null);
  const goals = doc.goals.filter((g) => g.status === "active");
  const pots = doc.earmarks.filter((e) => e.status === "active");
  const named = <T extends { id: string }>(items: readonly T[], label: (x: T) => string) => items.map((x) => [x.id as string, label(x)] as const);
  const debtCurrency = loans.find((l) => l.id === f.debtId)?.currency ?? home;
  const goal = goals.find((g) => g.id === f.goalId);
  const pot = pots.find((e) => e.id === f.earmarkId);
  const item = doc.plannedItems.find((p) => p.id === f.itemId);
  const loan: FieldSpec = { key: "debtId", label: "Mortgage or loan", type: "select", options: named(loans, (l) => l.nickname), ...(loans.length === 0 ? { note: "Add a mortgage or loan with its terms in Assets & debts first." } : {}) };
  const potField: FieldSpec = { key: "earmarkId", label: "Money set aside", type: "select", options: named(pots, (e) => `${e.purpose} (${fmt(e.amount, e.currency)})`), ...(pots.length === 0 ? { note: "Set some money aside in Assets & debts first." } : {}) };
  const goalField: FieldSpec = { key: "goalId", label: "Goal", type: "select", options: named(goals, (g) => g.name), ...(goals.length === 0 ? { note: "Add a goal in Goals & plans first." } : {}) };
  const range: FieldSpec[] = [
    { key: "from", label: "From", type: "date" },
    { key: "until", label: "Until (optional)", type: "date", note: "Leave blank if it lasts." },
  ];
  const job = doc.jobs.find((j) => j.id === f.jobId);
  const jobField: FieldSpec = { key: "jobId", label: "Job", type: "select", options: named(doc.jobs, (j) => j.name), ...(doc.jobs.length === 0 ? { note: "Add the job in Pay & retirement first." } : {}) };
  const planned = doc.persons.filter((p) => doc.retirement?.people.some((x) => x.personId === p.id));
  const livingCurrency = doc.retirement?.livingCurrency ?? home;
  switch (kind) {
    case "income":
      return [
        { key: "seriesId", label: "Which income", type: "select", options: [["all", "All regular income"], ...named(doc.recurring.filter((r) => r.state === "confirmed" && r.direction === "in"), (r) => r.name)], note: "Only income you've confirmed in Cash flow → Regular payments is in the forecast." },
        { key: "way", label: "What happens", type: "select", options: [["stop", "Stops"], ...DIRECTIONS] },
        ...(f.way === "stop" ? [] : [{ key: "percent", label: "By how much (%)", type: "percent" } as const]),
        ...range,
      ];
    case "everyday":
      return [{ key: "way", label: "What happens", type: "select", options: DIRECTIONS }, { key: "percent", label: "By how much (%)", type: "percent" }, ...range];
    case "item":
      return [
        { key: "name", label: "What it is", type: "text" },
        { key: "direction", label: "Cost or income", type: "select", options: [["out", "A cost"], ["in", "Income"]] },
        { key: "currency", label: "Currency", type: "select", options: currencyChoices(doc, f.currency).map((c) => [c, c] as const) },
        { key: "amount", label: `Amount each time (${f.currency || home})`, type: "amount" },
        { key: "frequency", label: "How often", type: "select", options: Object.entries(PLAN_FREQUENCY_LABELS) },
        { key: "start", label: f.frequency === "once" ? "Date" : "From", type: "date" },
        ...(f.frequency === "once" ? [] : [{ key: "end", label: "Until (optional)", type: "date" } as const]),
        { key: "inflated", label: "Grows with household inflation", type: "check" },
      ];
    case "planned":
      return [
        { key: "itemId", label: "Planned item", type: "select", options: named(doc.plannedItems, (p) => p.name), ...(doc.plannedItems.length === 0 ? { note: "There are no planned items yet. Use \"A new cost or income\" instead." } : {}) },
        { key: "way", label: "What changes", type: "select", options: [["change", "Its amount or date"], ["skip", "Leave it out"]] },
        ...(f.way === "skip" ? [] : ([{ key: "amount", label: `New amount (${item?.currency ?? home}, optional)`, type: "amount", ...(item ? { note: `Now ${fmt(item.amount, item.currency)}. Leave blank to keep it.` } : {}) }, { key: "shiftMonths", label: "Move by months", type: "months", note: "3 moves it 3 months later, −3 earlier. 0 keeps its date." }] as const)),
      ];
    case "goal":
      return [
        goalField,
        { key: "costPercent", label: "Change in cost (%)", type: "percent", note: "10 means 10% more, −10 means 10% less. 0 keeps the cost." },
        { key: "shiftMonths", label: "Move its payments by months", type: "months", note: "12 moves them a year later, −12 a year earlier." },
        { key: "monthlySaving", label: `Monthly saving (${goal?.currency ?? home}, optional)`, type: "amount", ...(goal ? { note: `Now ${goal.monthlySaving === null ? "none" : fmt(goal.monthlySaving, goal.currency)}. Leave blank to keep it, or enter 0 to stop.` } : {}) },
        { key: "assumedReturn", label: "Assumed return (% a year, optional)", type: "percent", note: "An assumption, not a forecast. It can be negative." },
        { key: "inflationRate", label: "Its own inflation (% a year, optional)", type: "percent", note: "For costs entered in today's prices." },
      ];
    case "allocation":
      return [potField, goalField, { key: "amount", label: `Amount for this goal (${pot?.currency ?? home})`, type: "amount", note: "The whole amount this goal gets from it. 0 takes it away from the goal." }];
    case "release":
      return [potField, { key: "amount", label: `Amount to free up (${pot?.currency ?? home})`, type: "amount", note: "It counts as available cash in this scenario only." }];
    case "overpay":
      return [loan, { key: "monthly", label: `Extra each month (${debtCurrency})`, type: "amount" }, { key: "from", label: "Starting", type: "date" }, { key: "lump", label: `Lump sum (${debtCurrency}, optional)`, type: "amount" }, ...(f.lump ? [{ key: "lumpDate", label: "Date of the lump sum", type: "date" } as const] : [])];
    case "refinance":
      return [
        loan,
        { key: "from", label: "New deal starts", type: "date" },
        { key: "rate", label: "New rate (% a year)", type: "percent" },
        { key: "termYears", label: "New term (years, optional)", type: "years", note: "Leave blank to keep the same end date." },
        { key: "fee", label: `Fee (${debtCurrency}, optional)`, type: "amount" },
        { key: "feeAdded", label: "Add the fee to the loan", type: "check" },
      ];
    case "loan-rate":
      return [loan, { key: "from", label: "From", type: "date", note: "If you have a fixed rate, use the day after it ends." }, { key: "rate", label: "New rate (% a year)", type: "percent" }];
    case "invest":
      return [{ key: "monthly", label: `Amount each month (${home})`, type: "amount" }, { key: "lump", label: `Lump sum (${home}, optional)`, type: "amount" }, { key: "from", label: "Starting", type: "date" }, { key: "annualReturn", label: "Assumed return (% a year, after charges)", type: "percent", note: "An assumption, not a forecast. Try a low or negative figure too." }];
    case "inflation":
      return [{ key: "rate", label: "Household inflation (% a year)", type: "percent" }, { key: "laterFrom", label: "Changes on (optional)", type: "date" }, ...(f.laterFrom ? [{ key: "laterRate", label: "To (% a year)", type: "percent" } as const] : [])];
    case "fx":
      return [
        { key: "currency", label: "Currency", type: "select", options: currencyChoices(doc).filter((c) => c !== home).map((c) => [c, c] as const), note: currencyChoices(doc).length < 2 ? "Add an exchange rate in Reconciliation → Exchange rates first." : "" },
        { key: "way", label: `What one unit of it costs in ${home}`, type: "select", options: DIRECTIONS },
        { key: "percent", label: "By how much (%)", type: "percent" },
      ];
    case "sacrifice":
      return [
        jobField,
        { key: "method", label: "How it's paid in", type: "select", options: [["sacrifice", "Salary sacrifice into the workplace pension"], ["top-up", "From take-home pay into another pension"]] },
        { key: "monthly", label: "Pay before tax given up each month (GBP)", type: "amount" },
        { key: "bonus", label: "Part of each bonus given up (GBP, optional)", type: "amount" },
        ...range,
      ];
    case "pay":
      return [jobField, { key: "annualSalary", label: "New salary a year, before tax (GBP)", type: "amount", ...(job ? { note: `Now ${fmt(job.annualSalary, "GBP")}. Enter 0 if it stops.` } : {}) }, { key: "from", label: "From", type: "date" }];
    case "retire":
      return [
        { key: "personId", label: "Who", type: "select", options: named(planned, (p) => p.nickname), ...(planned.length === 0 ? { note: "Set up your plan in Pay & retirement → Retirement first." } : {}) },
        { key: "workEnds", label: "Stops work on", type: "date" },
        { key: "reducedFrom", label: "Part-time first, from (optional)", type: "date" },
        ...(f.reducedFrom ? [{ key: "reducedPercent", label: "Part-time pay (% of full pay)", type: "percent" } as const] : []),
      ];
    case "later-life":
      return [
        { key: "livingCosts", label: `Living costs a year, in today's money (${livingCurrency}, optional)`, type: "amount", note: "Leave anything blank to keep what your plan uses." },
        { key: "investmentReturn", label: "Return on investments (% a year, optional)", type: "percent", note: "An assumption, not a forecast. It can be negative." },
        { key: "pensionReturn", label: "Return on pensions (% a year, optional)", type: "percent" },
        { key: "untilAge", label: "Follow the plan to age (optional)", type: "years" },
      ];
  }
}

const first = (items: readonly { readonly id: string }[]) => items[0]?.id ?? "";

/** Starting values for a new change. Only dates and choices are filled in, never figures. */
function blank(kind: ScenarioChangeKind, doc: WorkspaceDocument): Fields {
  const loans = doc.liabilities.filter((l) => l.status === "active" && l.terms !== null);
  return {
    seriesId: "all",
    way: kind === "income" ? "stop" : kind === "planned" ? "change" : "up",
    from: nextMonth(),
    start: nextMonth(),
    lumpDate: nextMonth(),
    direction: "out",
    frequency: "once",
    currency: kind === "fx" ? (currencyChoices(doc).find((c) => c !== doc.household.reportingCurrency) ?? "") : doc.household.reportingCurrency,
    debtId: first([...loans].sort((a, b) => Number(b.type === "mortgage") - Number(a.type === "mortgage"))),
    goalId: first(doc.goals.filter((g) => g.status === "active")),
    earmarkId: first(doc.earmarks.filter((e) => e.status === "active")),
    itemId: first(doc.plannedItems),
    jobId: first(doc.jobs),
    method: "sacrifice",
    personId: doc.retirement?.people[0]?.personId ?? "",
    costPercent: "0",
    shiftMonths: "0",
  };
}

/** An existing change as form values. */
function fieldsOf(change: ScenarioChange, doc: WorkspaceDocument): Fields {
  const home = doc.household.reportingCurrency;
  const out: Record<string, string> = { ...blank(change.kind, doc) };
  for (const [k, v] of Object.entries(change)) if (typeof v === "string" || typeof v === "number") out[k] = String(v);
  const way = (n: number) => {
    out.way = n === -100 && change.kind === "income" ? "stop" : n < 0 ? "down" : "up";
    out.percent = n === -100 && change.kind === "income" ? "" : String(Math.abs(n));
  };
  const money = (key: string, n: number | null, currency: string) => (out[key] = n === null ? "" : toInput(n, currency));
  const debt = "debtId" in change ? (doc.liabilities.find((l) => l.id === change.debtId)?.currency ?? home) : home;
  const pot = "earmarkId" in change ? (doc.earmarks.find((e) => e.id === change.earmarkId)?.currency ?? home) : home;
  if (change.kind === "income") out.seriesId = change.seriesId ?? "all";
  if (change.kind === "income" || change.kind === "everyday" || change.kind === "fx") way(change.percent);
  if (change.kind === "item") {
    money("amount", change.amount, change.currency);
    out.inflated = change.inflated ? "yes" : "";
  }
  if (change.kind === "planned") {
    out.way = change.skip ? "skip" : "change";
    money("amount", change.amount, doc.plannedItems.find((p) => p.id === change.itemId)?.currency ?? home);
  }
  if (change.kind === "goal") money("monthlySaving", change.monthlySaving, doc.goals.find((g) => g.id === change.goalId)?.currency ?? home);
  if (change.kind === "allocation" || change.kind === "release") money("amount", change.amount, pot);
  if (change.kind === "overpay" || change.kind === "invest") {
    money("monthly", change.monthly || null, debt);
    money("lump", change.lump || null, debt);
  }
  if (change.kind === "sacrifice") {
    money("monthly", change.monthly || null, "GBP");
    money("bonus", change.bonus || null, "GBP");
  }
  if (change.kind === "pay") money("annualSalary", change.annualSalary, "GBP");
  if (change.kind === "later-life") money("livingCosts", change.livingCosts, doc.retirement?.livingCurrency ?? home);
  if (change.kind === "refinance") {
    money("fee", change.fee || null, debt);
    out.feeAdded = change.feeAdded ? "yes" : "";
    out.termYears = change.termMonths === null ? "" : String(change.termMonths / 12);
  }
  if (change.kind === "inflation") {
    out.laterFrom = change.periods[0]?.from ?? "";
    out.laterRate = change.periods[0]?.rate ?? "";
  }
  return out;
}

/** Form values → a change, or an Error in plain words. */
function toChange(kind: ScenarioChangeKind, f: Fields, doc: WorkspaceDocument, was: ScenarioChange | null): ScenarioChange {
  const home = doc.household.reportingCurrency;
  const get = (key: string) => (f[key] ?? "").trim();
  const number = (key: string, what: string): number => {
    const text = get(key).replace("−", "-").replace(/\s*%$/, "");
    if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(`Enter ${what} as a number.`);
    return Number(text);
  };
  const date = (key: string, what: string): LocalDate => {
    const v = get(key);
    if (!isLocalDate(v)) throw new Error(`Enter ${what}.`);
    return v;
  };
  const optionalDate = (key: string): LocalDate | null => (get(key) === "" ? null : date(key, "a full date"));
  const moved = () => {
    if (get("way") === "stop") return -100;
    const n = Math.abs(number("percent", "by how much it changes"));
    return get("way") === "down" ? -n : n;
  };
  const debtCurrency = doc.liabilities.find((l) => l.id === get("debtId"))?.currency ?? home;
  const potCurrency = doc.earmarks.find((e) => e.id === get("earmarkId"))?.currency ?? home;
  const amount = (key: string, currency: string, what: string) => amountOrNull(get(key), currency, what);
  const textOrNull = (key: string) => (get(key) === "" ? null : get(key));
  switch (kind) {
    case "income":
      return { kind, seriesId: get("seriesId") === "all" ? null : (get("seriesId") as Id<"recurring">), percent: moved(), from: date("from", "when it starts"), until: optionalDate("until") };
    case "everyday":
      return { kind, percent: moved(), from: date("from", "when it starts"), until: optionalDate("until") };
    case "item":
      return { kind, name: get("name"), direction: get("direction") as PlanDirection, amount: amount("amount", get("currency"), "the amount") ?? 0, currency: get("currency") as CurrencyCode, frequency: get("frequency") as PlanFrequency, start: date("start", "the date"), end: get("frequency") === "once" ? null : optionalDate("end"), inflated: get("inflated") === "yes" };
    case "planned": {
      const currency = doc.plannedItems.find((p) => p.id === get("itemId"))?.currency ?? home;
      const skip = get("way") === "skip";
      return { kind, itemId: get("itemId") as Id<"commitment">, skip, amount: skip ? null : amount("amount", currency, "the new amount"), shiftMonths: skip ? 0 : number("shiftMonths", "how many months to move it") };
    }
    case "goal":
      return { kind, goalId: get("goalId") as Id<"goal">, costPercent: number("costPercent", "the change in cost"), shiftMonths: number("shiftMonths", "how many months to move it"), monthlySaving: amount("monthlySaving", doc.goals.find((g) => g.id === get("goalId"))?.currency ?? home, "the monthly saving"), assumedReturn: textOrNull("assumedReturn"), inflationRate: textOrNull("inflationRate") };
    case "allocation":
      return { kind, earmarkId: get("earmarkId") as Id<"earmark">, goalId: get("goalId") as Id<"goal">, amount: amount("amount", potCurrency, "the amount") ?? -1 };
    case "release":
      return { kind, earmarkId: get("earmarkId") as Id<"earmark">, amount: amount("amount", potCurrency, "the amount") ?? 0 };
    case "overpay": {
      const lump = amount("lump", debtCurrency, "the lump sum") ?? 0;
      return { kind, debtId: get("debtId") as Id<"liability">, monthly: amount("monthly", debtCurrency, "the extra each month") ?? 0, from: date("from", "when the extra payments start"), lump, lumpDate: lump > 0 ? date("lumpDate", "the date of the lump sum") : null };
    }
    case "refinance": {
      const months = get("termYears") === "" ? null : number("termYears", "the new term") * 12;
      return { kind, debtId: get("debtId") as Id<"liability">, from: date("from", "when the new deal starts"), rate: get("rate"), termMonths: months, fee: amount("fee", debtCurrency, "the fee") ?? 0, feeAdded: get("feeAdded") === "yes" };
    }
    case "loan-rate":
      return { kind, debtId: get("debtId") as Id<"liability">, from: date("from", "when the rate changes"), rate: get("rate") };
    case "invest":
      return { kind, monthly: amount("monthly", home, "the amount each month") ?? 0, lump: amount("lump", home, "the lump sum") ?? 0, from: date("from", "when you start"), annualReturn: get("annualReturn") };
    case "inflation": {
      const later = optionalDate("laterFrom");
      // The form edits the first later rate; a pack can bring more, which are kept.
      const rest = was?.kind === "inflation" ? was.periods.slice(1) : [];
      return { kind, rate: get("rate"), periods: later ? [{ from: later, rate: get("laterRate") }, ...rest] : rest };
    }
    case "fx":
      return { kind, currency: get("currency") as CurrencyCode, percent: moved() };
    case "sacrifice":
      return { kind, jobId: get("jobId") as Id<"job">, method: get("method") === "top-up" ? "top-up" : "sacrifice", monthly: amount("monthly", "GBP", "the pay given up each month") ?? 0, bonus: amount("bonus", "GBP", "the part of the bonus given up") ?? 0, from: date("from", "when it starts"), until: optionalDate("until") };
    case "pay": {
      const annualSalary = amount("annualSalary", "GBP", "the new salary");
      if (annualSalary === null) throw new Error("Enter the new salary. Use 0 if it stops.");
      return { kind, jobId: get("jobId") as Id<"job">, annualSalary, from: date("from", "when it changes") };
    }
    case "retire": {
      const reducedFrom = optionalDate("reducedFrom");
      return { kind, personId: get("personId") as Id<"person">, workEnds: date("workEnds", "the date work stops"), reducedFrom, reducedPercent: reducedFrom ? number("reducedPercent", "part-time pay") : 100 };
    }
    case "later-life":
      return { kind, livingCosts: amount("livingCosts", doc.retirement?.livingCurrency ?? home, "the living costs"), investmentReturn: textOrNull("investmentReturn"), pensionReturn: textOrNull("pensionReturn"), untilAge: get("untilAge") === "" ? null : number("untilAge", "the age") };
  }
}

/** Add or edit one change, with only the questions that kind of change needs. */
export function ChangeForm({ doc, change, kind: startKind, onDone, onCancel }: { doc: WorkspaceDocument; change: ScenarioChange | null; kind: ScenarioChangeKind; onDone: (change: ScenarioChange) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ScenarioChangeKind>(startKind);
  const [fields, setFields] = useState<Fields>(() => (change ? fieldsOf(change, doc) : blank(startKind, doc)));
  const [error, setError] = useState<string | null>(null);
  const set = (key: string, value: string) => setFields((f) => ({ ...f, [key]: value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      onDone(checkChange(doc, toChange(kind, fields, doc, change)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="change-form">
      {error && <p className="form-error" role="alert" data-testid="change-error">{error}</p>}
      <div className="field">
        <label>
          What changes
          <select
            value={kind}
            disabled={change !== null}
            onChange={(e) => {
              const next = e.target.value as ScenarioChangeKind;
              setKind(next);
              setFields(blank(next, doc));
              setError(null);
            }}
            data-testid="change-kind"
          >
            {Object.entries(CHANGE_LABELS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      {fieldsFor(kind, doc, fields).map((s) => (
        <div className="field" key={`${kind}-${s.key}`}>
          {s.type === "check" ? (
            <label className="checkbox">
              <input type="checkbox" checked={fields[s.key] === "yes"} onChange={(e) => set(s.key, e.target.checked ? "yes" : "")} data-testid={`change-${s.key}`} /> {s.label}
            </label>
          ) : (
            <label>
              {s.label}
              {s.type === "select" ? (
                <select value={fields[s.key] ?? ""} onChange={(e) => set(s.key, e.target.value)} data-testid={`change-${s.key}`}>
                  {(s.options ?? []).length === 0 && <option value="">None yet</option>}
                  {(s.options ?? []).map(([k, l]) => (
                    <option key={k} value={k}>{l}</option>
                  ))}
                </select>
              ) : s.type === "date" ? (
                <input type="date" value={fields[s.key] ?? ""} onChange={(e) => set(s.key, e.target.value)} data-testid={`change-${s.key}`} />
              ) : s.type === "text" ? (
                <input value={fields[s.key] ?? ""} maxLength={80} onChange={(e) => set(s.key, e.target.value)} data-testid={`change-${s.key}`} />
              ) : (
                <input inputMode="decimal" className={s.type === "amount" ? undefined : "input-short"} value={fields[s.key] ?? ""} onChange={(e) => set(s.key, e.target.value)} data-testid={`change-${s.key}`} />
              )}
            </label>
          )}
          {s.note && <p className="field-note">{s.note}</p>}
        </div>
      ))}
      <div className="button-row">
        <button type="submit" className="button" data-testid="change-save">{change ? "Change it" : "Add this change"}</button>
        <button type="button" className="button button-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
