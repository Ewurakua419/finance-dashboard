"use client";

import { useState } from "react";
import { effectiveValuations } from "@/lib/holdings";
import { PERCENT_TEXT, type AssetType } from "@/lib/workspace/schema";
import { projectSavings, realReturn } from "@/lib/planning";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { amountOrNull, fmt, toInput } from "./common";

const GROWING: ReadonlySet<AssetType> = new Set<AssetType>(["easy-access", "notice", "fixed-term", "cash-isa", "lifetime-isa", "stocks-isa", "general-investment", "funds-shares-bonds", "pension"]);

/** §11.5: what savings could grow to. An assumed return is an assumption, never a forecast. */
export function ProjectionsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const holdings = doc.assets.filter((a) => a.status === "active" && GROWING.has(a.type));
  const [holdingId, setHoldingId] = useState("");
  const [currency, setCurrency] = useState<string>(doc.household.reportingCurrency);
  const [start, setStart] = useState("");
  const [monthly, setMonthly] = useState("");
  const [annualReturn, setAnnualReturn] = useState("");
  const [years, setYears] = useState("10");
  const [inflation, setInflation] = useState(doc.planning.inflationRate ?? "");

  function choose(id: string) {
    setHoldingId(id);
    const h = doc.assets.find((a) => a.id === id);
    if (!h) return;
    setCurrency(h.currency);
    const latest = effectiveValuations(doc, h.id).at(-1);
    if (latest) setStart(toInput(latest.amount, h.currency));
  }

  let result: { rows: ReturnType<typeof projectSavings>[]; error: string | null } = { rows: [], error: null };
  try {
    const p = amountOrNull(start, currency, "the starting value") ?? 0;
    const m = amountOrNull(monthly, currency, "the monthly saving") ?? 0;
    const r = annualReturn.trim() === "" ? null : annualReturn.trim().replace(/%$/, "");
    const i = inflation.trim() === "" ? null : inflation.trim().replace(/%$/, "");
    if (r !== null && !PERCENT_TEXT.test(r)) throw new Error("Enter the return as a percentage such as 4 or 4.5.");
    if (i !== null && !PERCENT_TEXT.test(i)) throw new Error("Enter inflation as a percentage such as 3.");
    const n = Number(years);
    if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error("Choose between 1 and 60 years.");
    result = { rows: Array.from({ length: n }, (_, k) => projectSavings({ start: p, monthly: m, annualReturn: r, months: (k + 1) * 12, inflation: i })), error: null };
  } catch (e) {
    result = { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
  const last = result.rows.at(-1);
  const holding = doc.assets.find((a) => a.id === holdingId);
  const latest = holding ? effectiveValuations(doc, holding.id).at(-1) : undefined;

  return (
    <section aria-labelledby="projections-heading">
      <h2 id="projections-heading">Savings projections</h2>
      <p className="field-note">
        What a pot could grow to with a monthly saving and an assumed return after fees. The return is an assumption, not a forecast: values can fall as well as
        rise. Nothing here is saved.
      </p>
      <form className="card" onSubmit={(e) => e.preventDefault()} noValidate data-testid="projection-form">
        {holdings.length > 0 && (
          <div className="field">
            <label>
              Start from a holding (optional)
              <select value={holdingId} onChange={(e) => choose(e.target.value)} data-testid="projection-holding">
                <option value="">Enter a starting value</option>
                {holdings.map((h) => (
                  <option key={h.id} value={h.id}>{h.nickname}</option>
                ))}
              </select>
            </label>
            {latest && <p className="field-note">Latest value {fmt(latest.amount, holding?.currency ?? currency)} on {formatDate(latest.date)}.</p>}
          </div>
        )}
        <div className="field">
          <label>
            Starting value ({currency})
            <input inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} data-testid="projection-start" />
          </label>
        </div>
        <div className="field">
          <label>
            Saving each month, at the end of the month ({currency})
            <input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} data-testid="projection-monthly" />
          </label>
        </div>
        <div className="field">
          <label>
            Assumed return after fees (% a year)
            <input className="input-short" inputMode="decimal" value={annualReturn} onChange={(e) => setAnnualReturn(e.target.value)} data-testid="projection-return" />
          </label>
        </div>
        <div className="field">
          <label>
            Years
            <input className="input-short" inputMode="numeric" value={years} onChange={(e) => setYears(e.target.value)} data-testid="projection-years" />
          </label>
        </div>
        <div className="field">
          <label>
            Inflation for today&apos;s money (% a year)
            <input className="input-short" inputMode="decimal" value={inflation} onChange={(e) => setInflation(e.target.value)} data-testid="projection-inflation" />
          </label>
          <p className="field-note">{doc.planning.inflationRate === null ? "The household rate isn't set; enter one here to see today's money." : `The household rate is ${doc.planning.inflationRate}%.`}</p>
        </div>
      </form>
      {result.error && <p className="form-error" role="alert" data-testid="projection-error">{result.error}</p>}
      {last && (
        <>
          <div className="totals-grid" data-testid="projection-result">
            <div className="total-tile">
              <span className="muted">After {years} years</span>
              <strong className="num" data-testid="projection-nominal">{fmt(last.nominal, currency)}</strong>
            </div>
            <div className="total-tile">
              <span className="muted">In today&apos;s money</span>
              <strong className="num" data-testid="projection-real">{last.real === null ? "—" : fmt(last.real, currency)}</strong>
            </div>
            <div className="total-tile">
              <span className="muted">You pay in</span>
              <strong className="num" data-testid="projection-contributions">{fmt(last.contributions, currency)}</strong>
            </div>
            <div className="total-tile">
              <span className="muted">Assumed growth</span>
              <strong className="num" data-testid="projection-growth">{fmt(last.growth, currency)}</strong>
            </div>
          </div>
          {annualReturn.trim() !== "" && inflation.trim() !== "" && PERCENT_TEXT.test(annualReturn.trim().replace(/%$/, "")) && PERCENT_TEXT.test(inflation.trim().replace(/%$/, "")) && (
            <p className="field-note" data-testid="projection-real-return">
              Real return: {realReturn(annualReturn.trim().replace(/%$/, ""), inflation.trim().replace(/%$/, ""))}% a year (the return after inflation).
            </p>
          )}
          <details>
            <summary>Year by year</summary>
            <div className="table-wrap">
              <table className="table table-compact" data-testid="projection-years-table">
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    <th scope="col" className="num">Value</th>
                    <th scope="col" className="num">In today&apos;s money</th>
                    <th scope="col" className="num">Paid in</th>
                    <th scope="col" className="num">Growth</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r, k) => (
                    <tr key={r.months}>
                      <th scope="row">{k + 1}</th>
                      <td className="num">{fmt(r.nominal, currency)}</td>
                      <td className="num">{r.real === null ? "—" : fmt(r.real, currency)}</td>
                      <td className="num">{fmt(r.contributions, currency)}</td>
                      <td className="num">{fmt(r.growth, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p className="field-note">Formula (PRD §11.5): monthly return m = (1 + r)^(1/12) − 1; value = P(1 + m)^n + C((1 + m)^n − 1) / m; today&apos;s money = value ÷ (1 + inflation)^years.</p>
        </>
      )}
    </section>
  );
}
