"use client";

import { isLocalDate, type LocalDate } from "@/lib/dates";
import { describeInflation, PRICE_BASIS_LABELS } from "@/lib/planning";
import type { InflationChoice, InflationMode, PlanningSettings, PriceBasis, WorkspaceDocument } from "@/lib/workspace/schema";

import type { useRun } from "@/components/holdings/common";

export { amountOrNull, Feedback, fmt, fmtOrDash, Options, today, toInput, useRun } from "@/components/holdings/common";

export type Run = ReturnType<typeof useRun>["run"];

/** A date input's value as a date, or null when blank or invalid. */
export const dateOrNull = (value: string): LocalDate | null => (isLocalDate(value) ? (value as LocalDate) : null);

/** Currencies the owner is likely to use: the reporting currency, account currencies and any with a rate. */
export function currencyChoices(doc: WorkspaceDocument, current?: string): string[] {
  return [...new Set([doc.household.reportingCurrency, ...doc.accounts.map((a) => a.currency), ...doc.fxRates.flatMap((r) => [r.from, r.to]), ...(current ? [current] : [])])].sort();
}

export const INFLATION_MODE_LABELS: Record<InflationMode, string> = {
  household: "The household rate",
  own: "Its own rate",
  none: "No inflation (a fixed amount)",
};

export interface PriceState {
  readonly basis: PriceBasis;
  readonly priceDate: string;
  readonly mode: InflationMode;
  readonly rate: string;
}

export const priceStateOf = (x: { priceBasis: PriceBasis; priceDate: LocalDate; inflation: InflationChoice } | null, fallbackDate: LocalDate): PriceState => ({
  basis: x?.priceBasis ?? "today",
  priceDate: x?.priceDate ?? fallbackDate,
  mode: x?.inflation.mode ?? "household",
  rate: x?.inflation.rate ?? "",
});

export const inflationOf = (p: PriceState): InflationChoice => ({ mode: p.mode, rate: p.mode === "own" ? p.rate : null });

/** How an amount is priced (today's money or a quote) and how it grows with inflation. */
export function PriceFields({ value, onChange, settings, testId }: { value: PriceState; onChange: (next: PriceState) => void; settings: PlanningSettings; testId: string }) {
  const set = (patch: Partial<PriceState>) => onChange({ ...value, ...patch });
  return (
    <fieldset className="field" data-testid={testId}>
      <legend>Prices and inflation</legend>
      <div className="field">
        <label>
          The amount is
          <select value={value.basis} onChange={(e) => set({ basis: e.target.value as PriceBasis })} data-testid={`${testId}-basis`}>
            {(Object.entries(PRICE_BASIS_LABELS) as [PriceBasis, string][]).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="field">
        <label>
          Priced as at
          <input type="date" value={value.priceDate} onChange={(e) => set({ priceDate: e.target.value })} data-testid={`${testId}-date`} />
        </label>
      </div>
      {value.basis === "today" && (
        <>
          <div className="field">
            <label>
              Grows with
              <select value={value.mode} onChange={(e) => set({ mode: e.target.value as InflationMode })} data-testid={`${testId}-mode`}>
                {(Object.entries(INFLATION_MODE_LABELS) as [InflationMode, string][]).map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
            </label>
          </div>
          {value.mode === "own" && (
            <div className="field">
              <label>
                Its own rate (% a year)
                <input className="input-short" inputMode="decimal" value={value.rate} onChange={(e) => set({ rate: e.target.value })} data-testid={`${testId}-rate`} />
              </label>
            </div>
          )}
        </>
      )}
      <p className="field-note" data-testid={`${testId}-note`}>{describeInflation(inflationOf(value), settings, value.basis)}</p>
    </fieldset>
  );
}

/** A percentage text for display, e.g. "3" → "3%". */
export const pct = (value: string | null) => (value === null ? "—" : `${value}%`);
