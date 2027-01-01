"use client";

import { useState, type FormEvent } from "react";
import type { Id } from "@/lib/ids";
import { addPlannedItem, describeInflation, FLEXIBILITY_LABELS, PLAN_FREQUENCY_LABELS, removePlannedItem, updatePlannedItem, type PlannedItemInput } from "@/lib/planning";
import type { Flexibility, PlanDirection, PlanFrequency, PlannedItem, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { amountOrNull, currencyChoices, dateOrNull, Feedback, fmt, inflationOf, Options, PriceFields, priceStateOf, today, toInput, useRun, type PriceState, type Run } from "./common";

function PlannedForm({ doc, item, run, onDone }: { doc: WorkspaceDocument; item: PlannedItem | null; run: Run; onDone: () => void }) {
  const [name, setName] = useState(item?.name ?? "");
  const [direction, setDirection] = useState<PlanDirection>(item?.direction ?? "out");
  const [currency, setCurrency] = useState<string>(item?.currency ?? doc.household.reportingCurrency);
  const [amount, setAmount] = useState(item && item.amount > 0 ? toInput(item.amount, item.currency) : "");
  const [frequency, setFrequency] = useState<PlanFrequency>(item?.frequency ?? "monthly");
  const [start, setStart] = useState<string>(item?.start ?? "");
  const [end, setEnd] = useState<string>(item?.end ?? "");
  const [price, setPrice] = useState<PriceState>(() => priceStateOf(item, today()));
  const [flexibility, setFlexibility] = useState<Flexibility>(item?.flexibility ?? "essential");
  const [personId, setPersonId] = useState<string>(item?.personId ?? "");
  const [replaces, setReplaces] = useState<string>(item?.replacesSeriesId ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const confirmed = doc.recurring.filter((r) => r.state === "confirmed");

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const minor = amountOrNull(amount, currency, "the amount") ?? 0;
      const startDate = dateOrNull(start);
      if (!startDate) throw new Error(frequency === "once" ? "Enter the date." : "Enter the start date.");
      const priceDate = dateOrNull(price.priceDate);
      if (!priceDate) throw new Error("Enter the date the amount is priced at.");
      const input: PlannedItemInput = {
        name,
        direction,
        amount: minor,
        currency,
        frequency,
        start: startDate,
        end: dateOrNull(end),
        priceBasis: price.basis,
        priceDate,
        inflation: inflationOf(price),
        flexibility,
        personId: personId ? (personId as Id<"person">) : null,
        replacesSeriesId: replaces ? (replaces as Id<"recurring">) : null,
        note,
      };
      const ok = item
        ? run("Change planned item", (d, now) => ({ doc: updatePlannedItem(d, item.id, input, now), value: null }), "Saved.")
        : run("Add planned item", (d, now) => ({ doc: addPlannedItem(d, input, now).doc, value: null }), `"${name.trim()}" added to the forward cash flow.`);
      if (ok) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="planned-form">
      {error && <p className="form-error" role="alert" data-testid="planned-error">{error}</p>}
      <div className="field">
        <label>
          What it is
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="planned-name" />
        </label>
      </div>
      <fieldset className="field">
        <legend>Money</legend>
        <div className="radio-row">
          <label className="radio">
            <input type="radio" name="planned-direction" checked={direction === "out"} onChange={() => setDirection("out")} data-testid="planned-out" /> Going out (a cost)
          </label>
          <label className="radio">
            <input type="radio" name="planned-direction" checked={direction === "in"} onChange={() => setDirection("in")} data-testid="planned-in" /> Coming in (income)
          </label>
        </div>
      </fieldset>
      <div className="field">
        <label>
          Currency
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} data-testid="planned-currency">
            {currencyChoices(doc, currency).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Amount each time ({currency})
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="planned-amount" />
        </label>
        {replaces && <p className="field-note">Leave blank (0) to end the regular payment from the start date.</p>}
      </div>
      <div className="field">
        <label>
          How often
          <select value={frequency} onChange={(e) => setFrequency(e.target.value as PlanFrequency)} data-testid="planned-frequency">
            <Options labels={PLAN_FREQUENCY_LABELS} />
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          {frequency === "once" ? "Date" : "From"}
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} data-testid="planned-start" />
        </label>
      </div>
      {frequency !== "once" && (
        <div className="field">
          <label>
            Until (optional)
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} data-testid="planned-end" />
          </label>
        </div>
      )}
      <PriceFields value={price} onChange={setPrice} settings={doc.planning} testId="planned-price" />
      {direction === "out" && (
        <div className="field">
          <label>
            Essential or flexible
            <select value={flexibility} onChange={(e) => setFlexibility(e.target.value as Flexibility)} data-testid="planned-flexibility">
              <Options labels={FLEXIBILITY_LABELS} />
            </select>
          </label>
        </div>
      )}
      <div className="field">
        <label>
          Who is responsible (optional)
          <select value={personId} onChange={(e) => setPersonId(e.target.value)} data-testid="planned-person">
            <option value="">Not said</option>
            {doc.persons.map((p) => (
              <option key={p.id} value={p.id}>{p.nickname}</option>
            ))}
          </select>
        </label>
      </div>
      {confirmed.length > 0 && (
        <div className="field">
          <label>
            Replaces a confirmed regular payment (optional)
            <select value={replaces} onChange={(e) => setReplaces(e.target.value)} data-testid="planned-replaces">
              <option value="">No</option>
              {confirmed.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </label>
          <p className="field-note">From this item&apos;s start, the regular payment stops in the forecast and this amount is used instead.</p>
        </div>
      )}
      <div className="field">
        <label>
          Note (optional)
          <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <div className="button-row">
        <button type="submit" className="button" data-testid="planned-save">{item ? "Save" : "Add"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function PlannedRow({ doc, item, run }: { doc: WorkspaceDocument; item: PlannedItem; run: Run }) {
  const [editing, setEditing] = useState(false);
  const replaced = item.replacesSeriesId ? doc.recurring.find((r) => r.id === item.replacesSeriesId) : undefined;
  const person = item.personId ? doc.persons.find((p) => p.id === item.personId) : undefined;
  return (
    <>
      <tr data-testid="planned-row" data-direction={item.direction}>
        <th scope="row">
          {item.name}
          <div className="field-note">
            {[
              item.direction === "in" ? "Income" : FLEXIBILITY_LABELS[item.flexibility],
              person?.nickname,
              replaced && `${item.amount === 0 ? "ends" : "replaces"} "${replaced.name}"`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </th>
        <td className="num">{item.amount === 0 ? "—" : `${item.direction === "in" ? "+" : "−"}${fmt(item.amount, item.currency)}`}</td>
        <td>
          {PLAN_FREQUENCY_LABELS[item.frequency]}
          <div className="field-note">
            {item.frequency === "once" ? formatDate(item.start) : `From ${formatDate(item.start)}${item.end ? ` to ${formatDate(item.end)}` : ""}`}
          </div>
        </td>
        <td>{describeInflation(item.inflation, doc.planning, item.priceBasis)}</td>
        <td>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => setEditing(!editing)} data-testid="planned-edit">Edit</button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                if (window.confirm(`Remove "${item.name}" from the forward cash flow? You can undo this.`)) run("Remove planned item", (d, now) => ({ doc: removePlannedItem(d, item.id, now), value: null }), "Removed.");
              }}
              data-testid="planned-remove"
            >
              Remove
            </button>
          </div>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={5}>
            <PlannedForm doc={doc} item={item} run={run} onDone={() => setEditing(false)} />
          </td>
        </tr>
      )}
    </>
  );
}

/** §11.1: planned future costs and income for the forward cash flow. */
export function CostsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [adding, setAdding] = useState(false);
  const items = [...doc.plannedItems].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.name.localeCompare(b.name)));
  return (
    <section aria-labelledby="costs-heading">
      <h2 id="costs-heading">Planned costs and income</h2>
      <p className="field-note">
        Costs and income you expect: a new nursery fee, a pay rise, a car, a regular payment that will end. They go into the forward cash flow on their dates.
        School fees and other goal costs belong in Goals, as milestones.
      </p>
      <Feedback message={message} error={error} testId="costs" />
      {!adding && <button type="button" className="button" onClick={() => setAdding(true)} data-testid="planned-add">Add a planned cost or income</button>}
      {adding && <PlannedForm doc={doc} item={null} run={run} onDone={() => setAdding(false)} />}
      {items.length === 0 ? (
        <p className="muted" data-testid="planned-empty">Nothing planned yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="planned-table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">When</th>
                <th scope="col">Prices</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <PlannedRow key={i.id} doc={doc} item={i} run={run} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
