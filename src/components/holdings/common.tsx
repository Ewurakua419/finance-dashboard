"use client";

import { useMemo, useState } from "react";
import { localToday, type LocalDate } from "@/lib/dates";
import { readPositiveAmount } from "@/lib/ledger/values";
import { positionContext, type PositionContext } from "@/lib/holdings";
import { money, toDecimalString, type CurrencyCode } from "@/lib/money";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatMinor } from "@/components/common/format";

export type Change = Parameters<NonNullable<ReturnType<typeof useSessionController>>["apply"]>[1];

export const fmt = (minor: number, currency: CurrencyCode | string) => formatMinor(minor, currency as CurrencyCode);
export const fmtOrDash = (minor: number | null, currency: CurrencyCode | string) => (minor === null ? "—" : fmt(minor, currency));
/** Minor units as a plain decimal for an input, in the currency's own decimal places: 123456 GBP → "1234.56", 1500 XOF → "1500". */
export const toInput = (minor: number | null, currency: CurrencyCode | string) => (minor === null ? "" : toDecimalString(money(minor, currency)));

/** Messages and a change runner shared by the tabs: every change goes through the session (undoable, audited). */
export function useRun() {
  const controller = useSessionController();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  function run(label: string | null, change: Change, done: string): boolean {
    if (!controller) return false;
    const result = controller.apply(label, change);
    setError(result.ok ? null : result.message);
    setMessage(result.ok ? done : null);
    return result.ok;
  }
  function fail(text: string) {
    setError(text);
    setMessage(null);
  }
  return { run, fail, message, error, setMessage };
}

/** Amount text → minor units, or a thrown message naming the field. Blank → null. */
export function amountOrNull(raw: string, currency: CurrencyCode | string, what: string): number | null {
  if (raw.trim() === "") return null;
  try {
    return readPositiveAmount(raw, currency as CurrencyCode);
  } catch {
    throw new Error(`Enter ${what} as a number that isn't negative, like 1500.00.`);
  }
}

export function Feedback({ message, error, testId }: { message: string | null; error: string | null; testId: string }) {
  return (
    <>
      {message && <p className="field-note" role="status" data-testid={`${testId}-message`}>{message}</p>}
      {error && <p className="form-error" role="alert" data-testid={`${testId}-error`}>{error}</p>}
    </>
  );
}

/** The statement checks and linked payments the position engine needs, once per document. */
export function useContext(doc: WorkspaceDocument): PositionContext {
  return useMemo(() => positionContext(doc, localToday()), [doc]);
}

export function Options<K extends string>({ labels, blank }: { labels: Record<K, string>; blank?: string }) {
  return (
    <>
      {blank !== undefined && <option value="">{blank}</option>}
      {(Object.entries(labels) as [K, string][]).map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </>
  );
}

export const today = (): LocalDate => localToday();
