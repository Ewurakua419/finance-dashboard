"use client";

import { useState } from "react";
import { amountOrNull, fmt } from "@/components/plans/common";
import type { Id } from "@/lib/ids";
import { profileOf } from "@/lib/tax";
import type { WorkspaceDocument } from "@/lib/workspace/schema";

/** Form values as typed. They're only read when the form is saved. */
export function useValues(start: Readonly<Record<string, string>>) {
  const [values, setValues] = useState(start);
  return { f: (key: string) => values[key] ?? "", set: (key: string) => (value: string) => setValues((v) => ({ ...v, [key]: value })) };
}
export type Values = ReturnType<typeof useValues>;

type Kind = "text" | "amount" | "short" | "date" | "month";

/** One labelled box. Amounts and percentages open the number pad on a tablet. */
export function Box({ v, name, label, kind = "text", note, max = 80, testId }: { v: Values; name: string; label: string; kind?: Kind; note?: string | undefined; max?: number; testId: string }) {
  const common = { value: v.f(name), onChange: (e: { target: { value: string } }) => v.set(name)(e.target.value), "data-testid": `${testId}-${name}` };
  return (
    <div className="field">
      <label>
        {label}
        {kind === "date" || kind === "month" ? <input type={kind} {...common} /> : kind === "text" ? <input maxLength={max} {...common} /> : <input inputMode="decimal" className={kind === "short" ? "input-short" : undefined} {...common} />}
      </label>
      {note && <p className="field-note">{note}</p>}
    </div>
  );
}

export function Pick({ v, name, label, options, note, testId }: { v: Values; name: string; label: string; options: readonly (readonly [string, string])[]; note?: string | undefined; testId: string }) {
  return (
    <div className="field">
      <label>
        {label}
        <select value={v.f(name)} onChange={(e) => v.set(name)(e.target.value)} data-testid={`${testId}-${name}`}>
          {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {note && <p className="field-note">{note}</p>}
    </div>
  );
}

export function Tick({ v, name, label, note, testId }: { v: Values; name: string; label: string; note?: string | undefined; testId: string }) {
  return (
    <div className="field">
      <label className="checkbox">
        <input type="checkbox" checked={v.f(name) === "yes"} onChange={(e) => v.set(name)(e.target.checked ? "yes" : "")} data-testid={`${testId}-${name}`} /> {label}
      </label>
      {note && <p className="field-note">{note}</p>}
    </div>
  );
}

const MONTH_YEAR = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** "November 2070": a two-digit year would be unclear this far ahead. */
export const longMonth = (date: string) => MONTH_YEAR.format(new Date(`${date}T00:00:00Z`));
/** Whole pounds: pennies mean nothing decades ahead. */
export const wholeMoney = (minor: number, currency: string) => new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);

export const gbp = (n: number) => fmt(n, "GBP");
/** Pounds as typed → pence. Blank is 0. */
export const pence = (v: Values, name: string, what: string) => amountOrNull(v.f(name), "GBP", what) ?? 0;
export const penceOrNull = (v: Values, name: string, what: string) => amountOrNull(v.f(name), "GBP", what);

/** A whole number, or an error in plain words. */
export function wholeNumber(text: string, what: string): number {
  if (!/^\d{1,4}$/.test(text.trim())) throw new Error(`Enter ${what} as a whole number.`);
  return Number(text.trim());
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Adults, and anyone else with a job, pension or tax details. */
export const workers = (doc: WorkspaceDocument) =>
  doc.persons.filter((p) => p.role === "adult" || doc.jobs.some((j) => j.personId === p.id) || doc.taxProfiles.some((t) => t.personId === p.id));
export const nameOf = (doc: WorkspaceDocument, id: Id<"person"> | string) => doc.persons.find((p) => p.id === id)?.nickname ?? "";
export const personOptions = (doc: WorkspaceDocument) => workers(doc).map((p) => [p.id as string, p.nickname] as const);
export const birthKnown = (doc: WorkspaceDocument, id: Id<"person">) => profileOf(doc, id).birthMonth !== null;

export function Notes({ items, testId }: { items: readonly string[]; testId: string }) {
  return items.length === 0 ? null : (
    <ul className="callout" data-testid={testId}>
      {items.map((w) => <li key={w}>{w}</li>)}
    </ul>
  );
}

export function Tile({ label, value, note, testId }: { label: string; value: string; note?: string | undefined; testId: string }) {
  return (
    <div className="total-tile">
      <span className="muted">{label}</span>
      <strong className="num" data-testid={testId}>{value}</strong>
      {note && <span className="field-note">{note}</span>}
    </div>
  );
}
