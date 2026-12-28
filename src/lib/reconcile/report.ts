/**
 * The Statement reconciliation report (PRD §7.2): one record per statement
 * with independent credit and debit reported / extracted / discrepancy
 * columns and direction, the closing balance check in its own column,
 * comments, dates and source details. The same canonical rows feed the
 * screen's export buttons as CSV (structured evidence), XLSX and PDF.
 *
 * Privacy: no full account identity is exported. Accounts appear as
 * nickname, provider and last four digits; any run of six or more digits in
 * a file name is masked. Each export carries a privacy note, and the owner
 * is warned before the file is written.
 */
import { formatUkDate, type LocalDate } from "../dates";
import { writeCsv, numberCell, textCell, type CsvCell } from "../csv/write";
import { writePdf, type PdfBlock } from "../export/pdf";
import { writeXlsx, type XlsxCell } from "../export/xlsx";
import { accountLabel } from "../ledger/accounts";
import { money, toDecimalString, type CurrencyCode } from "../money";
import { RELEASE } from "../release";
import { LOCALISATION_LABELS, RECONCILIATION_STATUS_LABELS, reconciliationCounts, type DirectionCheck, type PeriodSource, type StatementReconciliation } from "./statements";

export const PRIVACY_NOTE =
  "This file is not encrypted. It contains statement figures and descriptions from your workspace, with account numbers reduced to their last four digits. Keep it somewhere private and delete it when you no longer need it.";

const PERIOD_SOURCE_TEXT: Record<PeriodSource, string> = {
  reported: "printed on the statement",
  "statement-date": "statement date",
  "previous-statement": "inferred from the previous statement",
  transactions: "first or last transaction",
  unknown: "not known",
};

/** Mask runs of six or more digits (possible account or card numbers) to their last four. */
export function maskIdentifiers(text: string): string {
  return text.replace(/\d{6,}/g, (run) => `••${run.slice(-4)}`);
}

type Value =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "money"; readonly minor: number | null; readonly currency: CurrencyCode }
  | { readonly kind: "date"; readonly date: LocalDate | null }
  | { readonly kind: "count"; readonly count: number };

export interface ReportColumn {
  readonly key: string;
  readonly header: string;
  /** Spreadsheet width in characters. */
  readonly width: number;
}

export const REPORT_COLUMNS: readonly ReportColumn[] = [
  { key: "institution", header: "Institution", width: 14 },
  { key: "account", header: "Account (masked)", width: 26 },
  { key: "statementId", header: "Statement ID", width: 18 },
  { key: "file", header: "Source file", width: 26 },
  { key: "from", header: "Period start", width: 12 },
  { key: "to", header: "Period end", width: 12 },
  { key: "periodBasis", header: "Period dates from", width: 22 },
  { key: "currency", header: "Currency", width: 9 },
  { key: "status", header: "Reconciliation status", width: 22 },
  { key: "creditLabel", header: "Credits are", width: 22 },
  { key: "creditReported", header: "Credits reported", width: 14 },
  { key: "creditExtracted", header: "Credits extracted", width: 14 },
  { key: "creditDiscrepancy", header: "Credit discrepancy (extracted − reported)", width: 18 },
  { key: "creditDirection", header: "Credit discrepancy direction", width: 28 },
  { key: "debitLabel", header: "Debits are", width: 22 },
  { key: "debitReported", header: "Debits reported", width: 14 },
  { key: "debitExtracted", header: "Debits extracted", width: 14 },
  { key: "debitDiscrepancy", header: "Debit discrepancy (extracted − reported)", width: 18 },
  { key: "debitDirection", header: "Debit discrepancy direction", width: 28 },
  { key: "opening", header: "Opening balance (reported)", width: 16 },
  { key: "closingReported", header: "Closing balance (reported)", width: 16 },
  { key: "closingCalculated", header: "Closing balance (calculated)", width: 16 },
  { key: "closingCheck", header: "Closing balance check (reported − calculated)", width: 18 },
  { key: "closingText", header: "Closing balance check result", width: 30 },
  { key: "summary", header: "Statement's own figures", width: 30 },
  { key: "running", header: "Running balances", width: 30 },
  { key: "adjacent", header: "Previous statement's closing", width: 30 },
  { key: "localisation", header: "Where the difference is", width: 20 },
  { key: "localisationReason", header: "Reason", width: 40 },
  { key: "comments", header: "Comments", width: 50 },
  { key: "dateBasis", header: "Date basis", width: 26 },
  { key: "rows", header: "Rows read", width: 9 },
  { key: "hidden", header: "Rows already counted elsewhere", width: 12 },
];

export interface ReportRow {
  readonly reconciliation: StatementReconciliation;
  readonly values: Readonly<Record<string, Value>>;
}

const text = (t: string): Value => ({ kind: "text", text: t });

function directionValues(prefix: "credit" | "debit", d: DirectionCheck, currency: CurrencyCode): Record<string, Value> {
  return {
    [`${prefix}Label`]: text(d.label),
    [`${prefix}Reported`]: { kind: "money", minor: d.reported, currency },
    [`${prefix}Extracted`]: { kind: "money", minor: d.extracted, currency },
    [`${prefix}Discrepancy`]: { kind: "money", minor: d.discrepancy, currency },
    [`${prefix}Direction`]: text(d.text),
  };
}

export function reportRows(list: readonly StatementReconciliation[]): ReportRow[] {
  return list.map((r) => {
    const c = r.currency;
    const runningText =
      r.running.status === "not-available"
        ? `Not available — ${r.running.note.replace(/\.$/, "").toLowerCase()}`
        : r.running.status === "pass"
          ? r.running.note
          : `${r.running.note} First at row ${r.running.divergences[0]?.row ?? "?"}${r.running.divergences[0]?.page ? `, page ${r.running.divergences[0].page}` : ""}.`;
    const values: Record<string, Value> = {
      institution: text(r.account?.provider ?? r.statement.pdf?.provider ?? ""),
      account: text(r.account ? accountLabel(r.account) : "Unassigned"),
      statementId: text(r.statement.id),
      file: text(maskIdentifiers(r.statement.fileName)),
      from: { kind: "date", date: r.period.from },
      to: { kind: "date", date: r.period.to },
      periodBasis: text(r.period.fromSource === r.period.toSource ? PERIOD_SOURCE_TEXT[r.period.fromSource] : `start: ${PERIOD_SOURCE_TEXT[r.period.fromSource]}; end: ${PERIOD_SOURCE_TEXT[r.period.toSource]}`),
      currency: text(c),
      status: text(RECONCILIATION_STATUS_LABELS[r.status]),
      ...directionValues("credit", r.credit, c),
      ...directionValues("debit", r.debit, c),
      opening: { kind: "money", minor: r.closing.reportedOpening, currency: c },
      closingReported: { kind: "money", minor: r.closing.reportedClosing, currency: c },
      closingCalculated: { kind: "money", minor: r.closing.calculatedClosing, currency: c },
      closingCheck: { kind: "money", minor: r.closing.difference, currency: c },
      closingText: text(r.closing.text),
      summary: text(r.summary.text),
      running: text(runningText),
      adjacent: text(r.adjacent.text),
      localisation: text(LOCALISATION_LABELS[r.localisation.outcome]),
      localisationReason: text(r.localisation.reason),
      comments: text(r.comments.join("; ")),
      dateBasis: text(r.postingDateRows > 0 ? `Transaction dates; ${r.postingDateRows} row(s) posting date only` : "Transaction dates"),
      rows: { kind: "count", count: r.rows },
      hidden: { kind: "count", count: r.hiddenDuplicates },
    };
    return { reconciliation: r, values };
  });
}

/** Summary lines for the top of the report: counts only, by direction and currency (never a netted amount). */
export function summaryLines(list: readonly StatementReconciliation[]): string[] {
  const counts = reconciliationCounts(list);
  const lines = [
    `${counts.total} statement(s): ${counts.reconciled} reconciled, ${counts.discrepantStatements} need reconciliation, ${counts.transactionsOnly} transactions only, ${counts.unassigned} without an account.`,
  ];
  for (const c of counts.byCurrency) {
    lines.push(`${c.currency}: ${c.creditIssues} credit discrepancy check(s) and ${c.debitIssues} debit discrepancy check(s) failed; ${c.closingIssues} closing balance check(s) and ${c.runningIssues} running balance check(s) failed. Each statement is listed separately; differences are never added together.`);
  }
  return lines;
}

const decimal = (minor: number, currency: CurrencyCode) => toDecimalString(money(minor, currency));

function csvCell(v: Value): CsvCell {
  switch (v.kind) {
    case "text":
      return textCell(v.text);
    case "money":
      return v.minor === null ? textCell("Not available") : numberCell(decimal(v.minor, v.currency));
    case "date":
      return v.date ? textCell(v.date) : textCell("Not known");
    case "count":
      return numberCell(String(v.count));
  }
}

function xlsxCell(v: Value): XlsxCell {
  switch (v.kind) {
    case "text":
      return { text: v.text };
    case "money":
      return v.minor === null ? { text: "Not available" } : { money: decimal(v.minor, v.currency) };
    case "date":
      return v.date ? { date: v.date } : { text: "Not known" };
    case "count":
      return { count: v.count };
  }
}

export interface ExportMeta {
  readonly generatedAt: Date;
  readonly householdName: string;
  /** e.g. "All statements" or "Statements needing attention". */
  readonly scope: string;
}

/** File name for a reconciliation export, e.g. StatementReconciliation_2026-12-28.xlsx. */
export function reportFileName(generatedAt: Date, extension: "csv" | "xlsx" | "pdf"): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `StatementReconciliation_${generatedAt.getFullYear()}-${pad(generatedAt.getMonth() + 1)}-${pad(generatedAt.getDate())}.${extension}`;
}

function heading(meta: ExportMeta): string[] {
  return [
    "Statement reconciliation",
    `${meta.householdName} · ${meta.scope} · generated ${meta.generatedAt.toLocaleString("en-GB")} · Household Finance ${RELEASE.version}`,
    "Credit discrepancy = extracted credits − statement credits; Debit discrepancy = extracted debits − statement debits; Closing balance check = reported closing − calculated closing. Each is checked independently and never netted. Card credits are payments and refunds, not necessarily income.",
    PRIVACY_NOTE,
  ];
}

/** Structured evidence: one CSV row per statement (formula-safe). */
export function reconciliationCsv(list: readonly StatementReconciliation[]): string {
  const rows = reportRows(list);
  return writeCsv([REPORT_COLUMNS.map((c) => textCell(c.header)), ...rows.map((r) => REPORT_COLUMNS.map((c) => csvCell(r.values[c.key] as Value)))]);
}

/** Candidate rows and divergence points for statements needing attention (the detail sheet / appendix). */
function detailRows(list: readonly StatementReconciliation[]): { statement: string; account: string; row: string; page: string; date: LocalDate | null; description: string; amount: number | null; currency: CurrencyCode; reason: string; outcome: string }[] {
  const out = [];
  for (const r of list) {
    for (const c of r.localisation.candidates) {
      out.push({
        statement: maskIdentifiers(r.statement.fileName),
        account: r.account ? accountLabel(r.account) : "Unassigned",
        row: c.row === null ? "" : String(c.row),
        page: c.page === null ? "" : String(c.page),
        date: c.date,
        description: maskIdentifiers(c.description),
        amount: c.amount,
        currency: r.currency,
        reason: c.reason,
        outcome: LOCALISATION_LABELS[r.localisation.outcome],
      });
    }
  }
  return out;
}

export function reconciliationXlsx(list: readonly StatementReconciliation[], meta: ExportMeta): Uint8Array {
  const rows = reportRows(list);
  const counts = reconciliationCounts(list);
  const details = detailRows(list);
  return writeXlsx(
    [
      {
        name: "Statement reconciliation",
        preamble: heading(meta),
        columns: REPORT_COLUMNS.map((c) => ({ header: c.header, width: c.width })),
        rows: rows.map((r) => REPORT_COLUMNS.map((c) => xlsxCell(r.values[c.key] as Value))),
      },
      {
        name: "Counts",
        preamble: ["Statement reconciliation: counts", "Counts of statements and failed checks by direction and currency. They are counts, not amounts, and link to the individual statements on the first sheet."],
        columns: [
          { header: "Currency", width: 10 },
          { header: "Credit discrepancy checks failed", width: 18 },
          { header: "Debit discrepancy checks failed", width: 18 },
          { header: "Closing balance checks failed", width: 18 },
          { header: "Running balance checks failed", width: 18 },
        ],
        rows: [
          ...counts.byCurrency.map((c) => [{ text: c.currency }, { count: c.creditIssues }, { count: c.debitIssues }, { count: c.closingIssues }, { count: c.runningIssues }]),
          [{ text: "Statements" }, { text: `${counts.total} in total; ${counts.discrepantStatements} need reconciliation (each counted once even with both errors); ${counts.reconciled} reconciled; ${counts.transactionsOnly} transactions only; ${counts.unassigned} without an account` }, null, null, null],
        ],
      },
      {
        name: "Where differences are",
        preamble: ["Rows that locate or may explain each difference", "Possible causes are evidence, not proof. When nothing explains a difference, the first sheet says “Cause not identified”."],
        columns: [
          { header: "Source file", width: 26 },
          { header: "Account (masked)", width: 26 },
          { header: "Row", width: 6 },
          { header: "Page", width: 6 },
          { header: "Date", width: 12 },
          { header: "Description", width: 34 },
          { header: "Amount", width: 12 },
          { header: "Currency", width: 9 },
          { header: "Finding", width: 18 },
          { header: "Why", width: 70 },
        ],
        rows: details.map((d) => [
          { text: d.statement },
          { text: d.account },
          { text: d.row },
          { text: d.page },
          d.date ? { date: d.date } : null,
          { text: d.description },
          d.amount === null ? null : { money: decimal(d.amount, d.currency) },
          { text: d.currency },
          { text: d.outcome },
          { text: d.reason, wrap: true },
        ]),
      },
    ],
    { title: "Statement reconciliation", createdAt: meta.generatedAt },
  );
}

const pdfMoney = (minor: number | null, currency: CurrencyCode) => (minor === null ? "Not available" : `${decimal(minor, currency)}`);

export function reconciliationPdf(list: readonly StatementReconciliation[], meta: ExportMeta): Uint8Array {
  const [title, subtitle, formula] = heading(meta);
  const blocks: PdfBlock[] = [
    { kind: "paragraph", text: subtitle ?? "", muted: true },
    { kind: "paragraph", text: formula ?? "" },
    { kind: "heading", text: "Summary" },
    ...summaryLines(list).map((t): PdfBlock => ({ kind: "paragraph", text: t })),
    { kind: "heading", text: "Statements" },
    {
      kind: "table",
      columns: [
        { header: "Account and file", width: 120 },
        { header: "Period", width: 62 },
        { header: "Status", width: 58 },
        { header: "Credits reported / extracted", width: 70, align: "right" },
        { header: "Credit discrepancy", width: 70 },
        { header: "Debits reported / extracted", width: 70, align: "right" },
        { header: "Debit discrepancy", width: 70 },
        { header: "Closing balance check", width: 66 },
        { header: "Comments", width: 184 },
      ],
      rows: list.map((r) => [
        `${r.account ? accountLabel(r.account) : "Unassigned"}\n${maskIdentifiers(r.statement.fileName)}`,
        `${r.period.from ? formatUkDate(r.period.from) : "?"} to ${r.period.to ? formatUkDate(r.period.to) : "?"}`,
        RECONCILIATION_STATUS_LABELS[r.status],
        `${r.currency} ${pdfMoney(r.credit.reported, r.currency)}\n${pdfMoney(r.credit.extracted, r.currency)}`,
        r.credit.text,
        `${r.currency} ${pdfMoney(r.debit.reported, r.currency)}\n${pdfMoney(r.debit.extracted, r.currency)}`,
        r.debit.text,
        r.closing.text,
        r.comments.join("; "),
      ]),
    },
  ];
  const details = detailRows(list);
  if (details.length > 0) {
    blocks.push({ kind: "heading", text: "Where the differences are" });
    blocks.push({ kind: "paragraph", text: "Rows that locate or may explain each difference. Possible causes are evidence, not proof.", muted: true });
    blocks.push({
      kind: "table",
      columns: [
        { header: "File", width: 110 },
        { header: "Row / page", width: 48 },
        { header: "Date", width: 52 },
        { header: "Description", width: 150 },
        { header: "Amount", width: 60, align: "right" },
        { header: "Finding and reason", width: 350 },
      ],
      rows: details.map((d) => [
        d.statement,
        `${d.row}${d.page ? ` / p${d.page}` : ""}`,
        d.date ? formatUkDate(d.date) : "",
        d.description,
        d.amount === null ? "" : `${d.currency} ${decimal(d.amount, d.currency)}`,
        `${d.outcome}: ${d.reason}`,
      ]),
    });
  }
  return writePdf({ title: title ?? "Statement reconciliation", blocks, createdAt: meta.generatedAt, footer: PRIVACY_NOTE });
}
