/**
 * Scenarios side by side with the plan (PRD §12), from the results saved
 * with each one. Nothing is recalculated here: when two were worked out on
 * different days, horizons, starting cash or packs, the comparison says so
 * and the owner can recalculate them together.
 */
import { formatMonthLabel, addMonths, formatUkDate, monthKey, startOfMonth, type LocalDate } from "../dates";
import { numberCell, textCell, writeCsv, type CsvCell } from "../csv/write";
import { writeXlsx, type XlsxCell, type XlsxSheet } from "../export/xlsx";
import { formatMoney, money, toDecimalString, type CurrencyCode } from "../money";
import type { Scenario, ScenarioBasis, ScenarioOutcome, ScenarioPackRef, WorkspaceDocument } from "../workspace/schema";
import { describeChange } from "./changes";
import { currentVersion } from "./records";

export type CompareValue = { readonly kind: "money"; readonly amount: number } | { readonly kind: "text"; readonly text: string } | null;

export interface CompareRow {
  readonly key: string;
  readonly label: string;
  /** How it's worked out. */
  readonly help: string;
  /** The plan first, then each scenario. */
  readonly values: readonly CompareValue[];
}

export interface CompareColumn {
  readonly name: string;
  readonly version: number | null;
  readonly basis: ScenarioBasis;
  readonly outcome: ScenarioOutcome;
  readonly changes: readonly string[];
  readonly packs: readonly ScenarioPackRef[];
}

export interface Comparison {
  readonly currency: CurrencyCode;
  readonly columns: readonly CompareColumn[];
  readonly rows: readonly CompareRow[];
  readonly warnings: readonly string[];
  /** True when recalculating them together would remove a difference in how they were worked out. */
  readonly recalculable: boolean;
}

const month = (key: string) => formatMonthLabel(`${key}-01` as LocalDate);
const packText = (p: ScenarioPackRef) => `${p.name}, version ${p.version}`;

export const startOf = (o: ScenarioOutcome) => (o.closings.at(-1) ?? 0) - o.totalIn + o.totalOut;
export const endOf = (o: ScenarioOutcome) => o.closings.at(-1) ?? 0;

/** The rows shown for any set of results, e.g. the plan and one working scenario. */
export function outcomeRows(outcomes: readonly ScenarioOutcome[]): CompareRow[] {
  const cash = (f: (o: ScenarioOutcome) => number | null): CompareValue[] =>
    outcomes.map((o) => {
      const amount = f(o);
      return amount === null ? null : { kind: "money", amount };
    });
  const words = (f: (o: ScenarioOutcome) => string | null): CompareValue[] =>
    outcomes.map((o) => {
      const text = f(o);
      return text === null ? null : { kind: "text", text };
    });
  const loans = outcomes.some((o) => o.loanBalanceAtEnd !== null || o.loanInterest !== null || o.loanPayoff !== null);
  const invested = outcomes.some((o) => o.invested > 0);
  const rows: CompareRow[] = [
    { key: "start", label: "Starting cash", help: "Accessible cash after money set aside, plus anything the scenario frees up.", values: cash(startOf) },
    { key: "end", label: "Cash at the end", help: "The last month's closing cash, in that month's money.", values: cash(endOf) },
    { key: "end-today", label: "Cash at the end, in today's money", help: "The same, less household inflation. Each column uses its own inflation rate.", values: cash((o) => o.endToday) },
    { key: "lowest", label: "Lowest cash", help: "The lowest month-end cash on the way.", values: cash((o) => o.lowest) },
    { key: "lowest-month", label: "When it's lowest", help: "The month of the lowest cash.", values: words((o) => month(o.lowestMonth)) },
    { key: "shortfall", label: "First month below zero", help: "When the cash would run out, if it does.", values: words((o) => (o.firstShortfall ? month(o.firstShortfall) : "None")) },
    { key: "monthly", label: "Left each month, on average", help: "Money in less money out, divided by the months in the forecast. One-off items are spread across it.", values: cash((o) => Math.round((o.totalIn - o.totalOut) / o.closings.length)) },
    { key: "goals", label: "Goal costs still needed", help: "Goal payments that money set aside and planned saving don't cover, over the whole life of the goals.", values: cash((o) => o.goalsStillNeeded) },
  ];
  if (loans) {
    rows.push(
      { key: "interest", label: "Loan interest still to pay", help: "Interest on mortgages and loans from today until they're paid off, or the end of the term. Not known when a later rate isn't known.", values: cash((o) => o.loanInterest) },
      { key: "charges", label: "Loan fees and early repayment charges", help: "Fees and charges on mortgages and loans from today.", values: cash((o) => o.loanCharges) },
      { key: "payoff", label: "Loans paid off", help: "When the last mortgage or loan is paid off.", values: words((o) => (o.loanPayoff ? formatUkDate(o.loanPayoff) : o.loanInterest !== null ? "Not by the end of the term" : null)) },
      { key: "balance", label: "Loans owed at the end", help: "What's still owed in the last month of the forecast.", values: cash((o) => o.loanBalanceAtEnd) },
    );
  }
  if (invested) rows.push({ key: "invested", label: "Value of money invested", help: "What the scenario's own investments would be worth at the end, at the return you assumed.", values: cash((o) => o.invested) });
  if (loans || invested) rows.push({ key: "net", label: "Cash and investments, less loans, at the end", help: "Cash at the end plus money invested, less loans owed: one figure that treats paying off a loan and investing alike.", values: cash((o) => (loans && o.loanBalanceAtEnd === null ? null : endOf(o) + o.invested - (o.loanBalanceAtEnd ?? 0))) });
  if (outcomes.some((o) => o.pay !== null)) {
    rows.push(
      { key: "take-home", label: "Take-home pay, a full year", help: "All jobs after each person's own tax, National Insurance and pension contributions, on this tax year's rules. Changes are shown as if they lasted all year.", values: cash((o) => o.pay?.takeHome ?? null) },
      { key: "pay-tax", label: "Income tax and National Insurance, a full year", help: "On pay from all jobs.", values: cash((o) => o.pay?.taxAndNi ?? null) },
      { key: "pension-added", label: "Paid into pensions, a full year", help: "Yours, your employer's and tax relief.", values: cash((o) => o.pay?.pensionAdded ?? null) },
    );
  }
  if (outcomes.some((o) => o.retirement !== null)) {
    rows.push(
      { key: "retirement-shortfall", label: "Retirement: first year costs aren't covered", help: "The first tax year when income, cash, investments and pensions you can use don't pay for everything.", values: words((o) => (o.retirement === null ? null : (o.retirement.firstShortfall ?? "None"))) },
      { key: "retirement-unpaid", label: "Retirement: costs not covered, in today's money", help: "Added up over the whole plan.", values: cash((o) => o.retirement?.shortfallToday ?? null) },
      { key: "retirement-bridge", label: "Retirement: short before pensions start, in today's money", help: "What cash and investments can't cover between stopping work and the first pension.", values: cash((o) => o.retirement?.bridgeShort ?? null) },
      { key: "retirement-left", label: "Retirement: money left at the end, in today's money", help: "Cash, investments and pension pots at the age you chose. Each column uses its own inflation rate.", values: cash((o) => o.retirement?.assetsAtEndToday ?? null) },
    );
  }
  return rows;
}

const unique = <T>(values: readonly T[]) => new Set(values.map((v) => JSON.stringify(v))).size === 1;

export function compareScenarios(doc: WorkspaceDocument, scenarios: readonly Scenario[]): Comparison | null {
  const versions = scenarios.map((s) => ({ s, v: currentVersion(s) }));
  const first = versions[0];
  if (!first) return null;
  const columns: CompareColumn[] = [
    { name: "Your plan", version: null, basis: first.v.basis, outcome: first.v.plan, changes: [], packs: [] },
    ...versions.map(({ s, v }) => ({ name: s.name, version: v.version, basis: v.basis, outcome: v.outcome, changes: v.changes.map((c) => describeChange(doc, c)), packs: v.packs })),
  ];
  const bases = versions.map(({ v }) => v.basis);
  const warnings: string[] = [];
  if (!unique(bases.map((b) => b.date))) warnings.push(`These were worked out on different days (${[...new Set(bases.map((b) => formatUkDate(b.date)))].join(", ")}), so they don't start from the same point.`);
  if (!unique(bases.map((b) => b.horizonMonths))) warnings.push("These look ahead for different lengths of time, so their end figures aren't comparable.");
  if (!unique(bases.map((b) => b.currency))) warnings.push("These are in different currencies, so their figures aren't comparable.");
  if (!unique(bases.map((b) => b.startingCash))) warnings.push("These start from different amounts of cash.");
  if (warnings.length === 0 && !unique(versions.map(({ v }) => v.plan))) warnings.push("Your plan changed between saving these, so they're compared with different plans. The plan shown is the first one's.");
  const recalculable = warnings.length > 0;
  const packSets = versions.map(({ v }) => v.packs.map((p) => `${p.packKey}|${p.version}`).sort());
  if (packSets.some((p) => p.length > 0) && !unique(packSets)) warnings.push("These use different assumption packs, so part of the difference comes from the packs.");
  return { currency: first.v.basis.currency, columns, rows: outcomeRows(columns.map((c) => c.outcome)), warnings, recalculable };
}

// ── Exports ─────────────────────────────────────────────────────────────────

const exportTitle = "Scenario comparison";
const BASIS_NOTE = "Worked out from your own entries and assumptions. Estimates to compare choices with, not predictions or advice.";
const valueText = (v: CompareValue, c: CurrencyCode) => (v === null ? "Not known" : v.kind === "money" ? formatMoney(money(v.amount, c)) : v.text);
export const compareText = valueText;

const heading = (c: CompareColumn) => (c.version === null ? c.name : `${c.name} (version ${c.version})`);

function monthRows(c: Comparison): { months: string[]; value: (column: number, row: number) => number | null } {
  // Columns can start in different months: line them up by calendar month.
  const keyed = c.columns.map((col) => new Map(col.outcome.closings.map((n, i) => [monthKey(addMonths(startOfMonth(col.basis.date), i)), n])));
  const months = [...new Set(keyed.flatMap((k) => [...k.keys()]))].sort();
  return { months, value: (column, row) => keyed[column]?.get(months[row] ?? "") ?? null };
}

export function comparisonCsv(c: Comparison): string {
  const cell = (v: CompareValue): CsvCell => (v === null ? textCell("Not known") : v.kind === "money" ? numberCell(toDecimalString(money(v.amount, c.currency))) : textCell(v.text));
  const rows: CsvCell[][] = [[textCell(exportTitle)], [textCell(BASIS_NOTE)], ...c.warnings.map((w) => [textCell(`Note: ${w}`)]), []];
  rows.push([`Result (${c.currency})`, ...c.columns.map(heading)].map(textCell));
  rows.push([textCell("Worked out on"), ...c.columns.map((x) => textCell(x.basis.date))]);
  rows.push([textCell("Months ahead"), ...c.columns.map((x) => numberCell(String(x.basis.horizonMonths)))]);
  for (const r of c.rows) rows.push([textCell(r.label), ...r.values.map(cell)]);
  rows.push([], ["Scenario", "What changes", "From assumption pack"].map(textCell));
  for (const col of c.columns) for (const change of col.changes) rows.push([textCell(heading(col)), textCell(change), textCell(col.packs.map(packText).join("; "))]);
  const m = monthRows(c);
  rows.push([], ["Cash at the end of", ...c.columns.map(heading)].map(textCell));
  m.months.forEach((key, r) => {
    rows.push([textCell(key), ...c.columns.map((_, i) => {
      const n = m.value(i, r);
      return n === null ? null : numberCell(toDecimalString(money(n, c.currency)));
    })]);
  });
  return writeCsv(rows);
}

export function comparisonWorkbook(c: Comparison, now: Date): Uint8Array {
  const amount = (n: number): XlsxCell => ({ money: toDecimalString(money(n, c.currency)) });
  const cell = (v: CompareValue): XlsxCell => (v === null ? { text: "Not known" } : v.kind === "money" ? amount(v.amount) : { text: v.text });
  const names = c.columns.map((x) => ({ header: heading(x), width: 26 }));
  const m = monthRows(c);
  const sheets: XlsxSheet[] = [
    {
      name: "Comparison",
      preamble: [exportTitle, BASIS_NOTE, ...c.warnings.map((w) => `Note: ${w}`)],
      columns: [{ header: `Result (${c.currency})`, width: 44 }, ...names, { header: "How it's worked out", width: 80 }],
      rows: [
        [{ text: "Worked out on" }, ...c.columns.map((x): XlsxCell => ({ date: x.basis.date })), null],
        [{ text: "Months ahead" }, ...c.columns.map((x): XlsxCell => ({ count: x.basis.horizonMonths })), null],
        ...c.rows.map((r): XlsxCell[] => [{ text: r.label }, ...r.values.map(cell), { text: r.help, wrap: true }]),
      ],
    },
    {
      name: "What changes",
      columns: [{ header: "Scenario", width: 34 }, { header: "Change", width: 90 }, { header: "From assumption pack", width: 50 }],
      rows: c.columns.flatMap((col) => col.changes.map((change): XlsxCell[] => [{ text: heading(col) }, { text: change, wrap: true }, { text: col.packs.map(packText).join("; ") }])),
    },
    {
      name: "Month by month",
      preamble: [`Cash at the end of each month (${c.currency})`],
      columns: [{ header: "Month", width: 18 }, ...names],
      rows: m.months.map((key, r) => [{ text: month(key) }, ...c.columns.map((_, i) => {
        const n = m.value(i, r);
        return n === null ? null : amount(n);
      })]),
    },
  ];
  return writeXlsx(sheets, { title: exportTitle, createdAt: now });
}
