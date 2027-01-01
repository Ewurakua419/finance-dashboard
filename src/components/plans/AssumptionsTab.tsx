"use client";

import { useState, type FormEvent } from "react";
import { MAX_HORIZON_MONTHS, MIN_HORIZON_MONTHS, type ForecastBasis, type PlanningSettings } from "@/lib/workspace/schema";
import { setPlanningSettings } from "@/lib/planning";
import type { OpenSnapshot } from "@/components/categories/common";
import { dateOrNull, Feedback, useRun } from "./common";

interface PeriodRow {
  from: string;
  rate: string;
}

/** §11.2: household inflation, and how the forward cash flow is built. Nothing is filled in for the owner. */
export function AssumptionsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const s = doc.planning;
  const { run, fail, message, error } = useRun();
  const [rate, setRate] = useState(s.inflationRate ?? "");
  const [baseDate, setBaseDate] = useState<string>(s.inflationBaseDate ?? "");
  const [periods, setPeriods] = useState<PeriodRow[]>(s.inflationPeriods.map((p) => ({ from: p.from, rate: p.rate })));
  const [basis, setBasis] = useState<ForecastBasis>(s.forecastBasis);
  const [months, setMonths] = useState<string>(s.normalMonths === null ? "" : String(s.normalMonths));
  const [method, setMethod] = useState<string>(s.normalMethod ?? "");
  const [years, setYears] = useState(String(s.horizonMonths / 12));

  function submit(event: FormEvent) {
    event.preventDefault();
    const inflationPeriods = periods.map((p) => {
      const from = dateOrNull(p.from);
      return from ? { from, rate: p.rate } : null;
    });
    if (inflationPeriods.some((p) => p === null)) return fail("Enter the date each later rate starts, or remove it.");
    const horizon = Number(years) * 12;
    const next: PlanningSettings = {
      inflationRate: rate,
      inflationBaseDate: dateOrNull(baseDate),
      inflationPeriods: inflationPeriods.filter((p): p is NonNullable<typeof p> => p !== null),
      forecastBasis: basis,
      normalMonths: months === "" ? null : (Number(months) as 3 | 6 | 12),
      normalMethod: method === "" ? null : (method as "median" | "mean"),
      horizonMonths: Number.isInteger(horizon) ? horizon : NaN,
    };
    run("Change planning assumptions", (d, now) => ({ doc: setPlanningSettings(d, next, now), value: null }), "Assumptions saved. Goals and the forecast now use them.");
  }

  return (
    <section aria-labelledby="assumptions-heading">
      <h2 id="assumptions-heading">Planning assumptions</h2>
      <p className="field-note">
        These are your assumptions, used for goals and the forward cash flow. None is filled in for you. Inflation only grows planned future amounts: it never
        changes your history, balances, mortgage rates or property values.
      </p>
      <Feedback message={message} error={error} testId="assumptions" />
      <form className="card" onSubmit={submit} noValidate data-testid="assumptions-form">
        <fieldset className="field">
          <legend>Household inflation</legend>
          <div className="field">
            <label>
              Household rate (% a year)
              <input className="input-short" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} data-testid="assumptions-rate" />
            </label>
            <p className="field-note">Blank means not set (different from 0%). Items can use their own rate instead.</p>
          </div>
          <div className="field">
            <label>
              Prices as at (optional)
              <input type="date" value={baseDate} onChange={(e) => setBaseDate(e.target.value)} data-testid="assumptions-base-date" />
            </label>
          </div>
          <h4>Later changes to the rate (optional)</h4>
          {periods.map((p, i) => (
            <div className="toolbar" key={i} data-testid="assumptions-period">
              <label className="inline-select">
                From <input type="date" value={p.from} onChange={(e) => setPeriods((all) => all.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} data-testid={`assumptions-period-${i}-from`} />
              </label>
              <label className="inline-select">
                Rate (%) <input className="input-short" inputMode="decimal" value={p.rate} onChange={(e) => setPeriods((all) => all.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} data-testid={`assumptions-period-${i}-rate`} />
              </label>
              <button type="button" className="button button-secondary" onClick={() => setPeriods((all) => all.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <button type="button" className="button button-secondary" onClick={() => setPeriods((all) => [...all, { from: "", rate: "" }])} data-testid="assumptions-add-period">Add a later rate</button>
        </fieldset>
        <fieldset className="field">
          <legend>Forward cash flow</legend>
          <div className="radio-row radio-column">
            <label className="radio">
              <input type="radio" name="assumptions-basis" checked={basis === "normal-month"} onChange={() => setBasis("normal-month")} data-testid="assumptions-basis-normal" /> Plans,
              confirmed regular payments and my normal month
            </label>
            <label className="radio">
              <input type="radio" name="assumptions-basis" checked={basis === "entered"} onChange={() => setBasis("entered")} data-testid="assumptions-basis-entered" /> Only what I enter,
              with confirmed regular payments
            </label>
          </div>
          <div className="field">
            <label>
              Months for the normal month
              <select value={months} onChange={(e) => setMonths(e.target.value)} data-testid="assumptions-months">
                <option value="">Choose…</option>
                <option value="3">Last 3 complete months</option>
                <option value="6">Last 6 complete months</option>
                <option value="12">Last 12 complete months</option>
              </select>
            </label>
          </div>
          <div className="field">
            <label>
              Method
              <select value={method} onChange={(e) => setMethod(e.target.value)} data-testid="assumptions-method">
                <option value="">Choose…</option>
                <option value="median">Median (the middle month; less affected by one big month)</option>
                <option value="mean">Mean (the average)</option>
              </select>
            </label>
          </div>
          <div className="field">
            <label>
              Look ahead (years)
              <select value={years} onChange={(e) => setYears(e.target.value)} data-testid="assumptions-years">
                {Array.from({ length: (MAX_HORIZON_MONTHS - MIN_HORIZON_MONTHS) / 12 + 1 }, (_, k) => k + MIN_HORIZON_MONTHS / 12).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>
        <div className="button-row">
          <button type="submit" className="button" data-testid="assumptions-save">Save assumptions</button>
        </div>
      </form>
    </section>
  );
}
