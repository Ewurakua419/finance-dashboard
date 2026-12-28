/**
 * SYNTHETIC household statements for reconciliation tests (PRD §1.2:
 * synthetic data only, never real figures). Every account number is a fake
 * 9999xxxx value and every description says SYNTHETIC or is a generic bank
 * phrase. Files are written in the app's own statement-data template, so the
 * tests go through the real read → identity → import path.
 */
import { TEMPLATE_HEADER } from "./csv-statements";

export const LLOYDS_CURRENT = "99990001";
export const JOINT_CURRENT = "99990002";
export const SAVINGS = "99990003";
export const HSBC_CARD = "99994321";
export const EURO_ACCOUNT = "99990005";

export interface Row {
  /** Transaction date, YYYY-MM-DD. */
  readonly date: string;
  readonly description: string;
  /** Decimal pounds, e.g. "500.00". One of in / out. */
  readonly in?: string;
  readonly out?: string;
  readonly balance?: string;
  readonly type?: string;
  readonly reference?: string;
  readonly posted?: string;
}

export interface StatementSpec {
  readonly provider: string;
  readonly nickname: string;
  readonly type: "current" | "savings" | "credit card" | "investment" | "loan" | "mortgage";
  readonly number: string;
  readonly currency?: string;
  readonly start?: string;
  readonly end?: string;
  readonly opening?: string;
  readonly closing?: string;
  readonly totalIn?: string;
  readonly totalOut?: string;
  readonly rows: readonly Row[];
}

const uk = (iso: string | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const line = (cells: readonly string[]) => cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");

/** A statement-data template CSV for the spec; statement details on the first row. */
export function templateStatement(spec: StatementSpec): string {
  const lines = [line(TEMPLATE_HEADER)];
  spec.rows.forEach((r, i) => {
    const first = i === 0;
    lines.push(
      line([
        first ? spec.provider : "",
        first ? spec.nickname : "",
        first ? spec.type : "",
        first ? (spec.currency ?? "GBP") : "",
        first ? spec.number : "",
        first ? uk(spec.start) : "",
        first ? uk(spec.end) : "",
        "",
        first ? (spec.opening ?? "") : "",
        first ? (spec.closing ?? "") : "",
        first ? (spec.totalIn ?? "") : "",
        first ? (spec.totalOut ?? "") : "",
        uk(r.date),
        uk(r.posted),
        r.description,
        r.in ?? "",
        r.out ?? "",
        r.balance ?? "",
        r.type ?? "",
        r.reference ?? "",
        "",
      ]),
    );
  });
  return lines.join("\r\n") + "\r\n";
}

/** Lloyds-style current account, March 2026, with the given rows (no figures unless given). */
export const lloyds = (rows: readonly Row[], extra: Partial<StatementSpec> = {}): StatementSpec => ({
  provider: "Lloyds",
  nickname: "SYNTHETIC Lloyds current",
  type: "current",
  number: LLOYDS_CURRENT,
  rows,
  ...extra,
});

/** HSBC-style credit card with the given rows. */
export const hsbcCard = (rows: readonly Row[], extra: Partial<StatementSpec> = {}): StatementSpec => ({
  provider: "HSBC",
  nickname: "SYNTHETIC HSBC credit card",
  type: "credit card",
  number: HSBC_CARD,
  rows,
  ...extra,
});

export const savings = (rows: readonly Row[], extra: Partial<StatementSpec> = {}): StatementSpec => ({
  provider: "Nationwide",
  nickname: "SYNTHETIC Rainy day saver",
  type: "savings",
  number: SAVINGS,
  rows,
  ...extra,
});

export const joint = (rows: readonly Row[], extra: Partial<StatementSpec> = {}): StatementSpec => ({
  provider: "Lloyds",
  nickname: "SYNTHETIC Joint household",
  type: "current",
  number: JOINT_CURRENT,
  rows,
  ...extra,
});
