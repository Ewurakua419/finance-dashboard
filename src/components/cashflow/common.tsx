"use client";

import { useMemo, useState } from "react";
import { endOfMonth, formatMonthLabel, localToday, type DateRange, type LocalDate } from "@/lib/dates";
import { monthsWithTransactions } from "@/lib/ledger";
import { flowParts, regularPayments, type FlowPart, type Method, type SeriesView, type WindowMonths } from "@/lib/cashflow";
import { reconcileStatements, type StatementReconciliation } from "@/lib/reconcile";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import type { CurrencyCode } from "@/lib/money";
import { formatMinor } from "@/components/common/format";

export const fmt = (minor: number, currency: CurrencyCode) => formatMinor(minor, currency);

export interface Flow {
  readonly parts: readonly FlowPart[];
  readonly reconciliations: readonly StatementReconciliation[];
  readonly series: readonly SeriesView[];
}

/** The figures every cash-flow tab starts from, computed once per document. */
export function useFlow(doc: WorkspaceDocument): Flow {
  return useMemo(() => {
    const parts = flowParts(doc);
    const reconciliations = reconcileStatements(doc);
    const names = new Map(doc.categories.map((c) => [c.id as string, c.name]));
    const series = regularPayments(doc, parts, { asOf: localToday(), changeThresholdPercent: doc.cashflow.changeThresholdPercent, reconciliations, categoryName: (id) => names.get(id) ?? null });
    return { parts, reconciliations, series };
  }, [doc]);
}

/** A period chosen as a first and last month ("YYYY-MM"); defaults to every month with transactions. */
export function usePeriod(doc: WorkspaceDocument): { months: string[]; from: string; to: string; setFrom: (m: string) => void; setTo: (m: string) => void; range: DateRange | null } {
  const months = useMemo(() => [...monthsWithTransactions(doc)].sort(), [doc]);
  const [fromChoice, setFrom] = useState<string | null>(null);
  const [toChoice, setTo] = useState<string | null>(null);
  const from = fromChoice && months.includes(fromChoice) ? fromChoice : (months[0] ?? "");
  const to = toChoice && months.includes(toChoice) ? toChoice : (months.at(-1) ?? "");
  const range = from && to ? (from <= to ? { from: `${from}-01` as LocalDate, to: endOfMonth(`${to}-01` as LocalDate) } : { from: `${to}-01` as LocalDate, to: endOfMonth(`${from}-01` as LocalDate) }) : null;
  return { months, from, to, setFrom, setTo, range };
}

export function PeriodPicker({ period, testId }: { period: ReturnType<typeof usePeriod>; testId: string }) {
  const label = (m: string) => formatMonthLabel(`${m}-01` as LocalDate);
  return (
    <div className="toolbar" data-testid={testId}>
      <label className="inline-select">
        From{" "}
        <select value={period.from} onChange={(e) => period.setFrom(e.target.value)} data-testid={`${testId}-from`}>
          {period.months.map((m) => (
            <option key={m} value={m}>{label(m)}</option>
          ))}
        </select>
      </label>
      <label className="inline-select">
        To{" "}
        <select value={period.to} onChange={(e) => period.setTo(e.target.value)} data-testid={`${testId}-to`}>
          {period.months.map((m) => (
            <option key={m} value={m}>{label(m)}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

/**
 * The method and months for "normal" figures. As the owner decided, there is
 * no default: nothing is worked out until both are chosen, every time.
 */
export function MethodPicker({ method, window, onMethod, onWindow, testId }: { method: Method | ""; window: WindowMonths | 0; onMethod: (m: Method | "") => void; onWindow: (w: WindowMonths | 0) => void; testId: string }) {
  return (
    <div className="toolbar" data-testid={testId}>
      <label className="inline-select">
        Months to use{" "}
        <select value={window} onChange={(e) => onWindow(Number(e.target.value) as WindowMonths | 0)} data-testid={`${testId}-window`}>
          <option value={0}>Choose…</option>
          <option value={3}>Last 3 complete months</option>
          <option value={6}>Last 6 complete months</option>
          <option value={12}>Last 12 complete months</option>
        </select>
      </label>
      <label className="inline-select">
        Typical month by{" "}
        <select value={method} onChange={(e) => onMethod(e.target.value as Method | "")} data-testid={`${testId}-method`}>
          <option value="">Choose…</option>
          <option value="median">Median (the middle month; one odd month matters less)</option>
          <option value="mean">Mean (the average of the months)</option>
        </select>
      </label>
    </div>
  );
}

export function Money({ minor, currency, testId }: { minor: number; currency: CurrencyCode; testId?: string }) {
  return (
    <span className={minor < 0 ? "amount-out" : undefined} data-testid={testId}>
      {fmt(minor, currency)}
    </span>
  );
}
