/**
 * SYNTHETIC monthly statements for cash-flow tests (Phase 6). Every account
 * number is a fake 9999xxxx number; every description says SYNTHETIC or is a
 * well-known public brand. Statement figures (period, opening, closing,
 * totals) are computed from the rows so each statement reconciles.
 */
import type { Row, StatementSpec } from "./household";

const toMinor = (decimal: string) => Math.round(Number(decimal) * 100);
const toDecimal = (minor: number) => (minor / 100).toFixed(2);

const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export interface MonthRows {
  /** "YYYY-MM". */
  readonly month: string;
  readonly rows: readonly Row[];
}

/**
 * One statement per month, each with period, opening and closing balances and
 * totals that agree with its rows. `owed` = card convention (balance owed).
 */
export function monthlyStatements(base: (rows: readonly Row[], extra?: Partial<StatementSpec>) => StatementSpec, months: readonly MonthRows[], opening: string, owed = false): StatementSpec[] {
  let balance = toMinor(opening);
  return months.map(({ month, rows }) => {
    const totalIn = rows.reduce((n, r) => n + (r.in ? toMinor(r.in) : 0), 0);
    const totalOut = rows.reduce((n, r) => n + (r.out ? toMinor(r.out) : 0), 0);
    const open = balance;
    balance = owed ? open + totalOut - totalIn : open + totalIn - totalOut;
    return base(rows, {
      start: `${month}-01`,
      end: `${month}-${String(lastDay(month)).padStart(2, "0")}`,
      opening: toDecimal(open),
      closing: toDecimal(balance),
      totalIn: toDecimal(totalIn),
      totalOut: toDecimal(totalOut),
    });
  });
}

/** A household's ordinary month on the current account (amounts in pounds). */
export function ordinaryMonth(month: string, extra: readonly Row[] = []): MonthRows {
  return {
    month,
    rows: [
      { date: `${month}-01`, description: "SYNTHETIC MORTGAGE CO", out: "900.00", type: "DD" },
      { date: `${month}-03`, description: "TESCO STORES 9999", out: "400.00", type: "DEB" },
      { date: `${month}-05`, description: "NETFLIX.COM", out: "10.99", type: "DD" },
      { date: `${month}-15`, description: "SYNTHETIC ISA PROVIDER", out: "300.00", type: "SO" },
      { date: `${month}-25`, description: "SYNTHETIC EMPLOYER LTD SALARY", in: "3000.00", type: "BGC" },
      ...extra,
    ],
  };
}
