"use client";

import { useMemo } from "react";
import { endOfMonth, formatMonthLabel, type DateRange, type LocalDate } from "@/lib/dates";
import { monthsWithTransactions } from "@/lib/ledger";
import { PRIVACY_NOTE } from "@/lib/reconcile";
import type { SessionController, SessionSnapshot } from "@/lib/session/controller";
import { appendAudit } from "@/lib/workspace/document";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import { downloadText } from "@/components/common/format";

export type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

/** "all" or a "YYYY-MM" month. */
export type MonthChoice = string;

export function rangeOf(choice: MonthChoice): DateRange | null {
  if (choice === "all") return null;
  const from = `${choice}-01` as LocalDate;
  return { from, to: endOfMonth(from) };
}

export function MonthPicker({ doc, value, onChange, testId, allowAll = true }: { doc: WorkspaceDocument; value: MonthChoice; onChange: (v: MonthChoice) => void; testId: string; allowAll?: boolean }) {
  const months = useMemo(() => monthsWithTransactions(doc), [doc]);
  return (
    <label className="inline-select">
      Period{" "}
      <select value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {allowAll && <option value="all">All dates</option>}
        {months.map((m) => (
          <option key={m} value={m}>
            {formatMonthLabel(`${m}-01` as LocalDate)}
          </option>
        ))}
        {!allowAll && !months.includes(value) && <option value={value}>{formatMonthLabel(`${value}-01` as LocalDate)}</option>}
      </select>
    </label>
  );
}

/** Offer a CSV after a privacy reminder, and note the export in the audit trail (not an undoable change). */
export function exportCsv(controller: SessionController | null, name: string, text: string, what: string): string | null {
  if (!controller) return null;
  if (!window.confirm(`${PRIVACY_NOTE}\n\nExport ${what} as CSV?`)) return null;
  downloadText(name, text);
  const notUndoable = null;
  controller.apply(notUndoable, (d, now) => ({ doc: appendAudit(d, "report.exported", `${what[0]?.toUpperCase() ?? ""}${what.slice(1)} exported as CSV.`, now), value: null }));
  return `${name} was offered as a download. It is not encrypted: keep it somewhere private.`;
}
