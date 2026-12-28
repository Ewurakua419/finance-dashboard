/**
 * CSV exports of the category reports (PRD §6.4, §6.7, §2.3): spending by
 * category, giving and support, and transactions with their categories.
 * Formula-safe (see csv/write.ts); amounts as plain decimals with their
 * currency, never added across currencies. Category names and notes are the
 * owner's own words; no account numbers are included.
 */
import { writeCsv, numberCell, textCell } from "../csv/write";
import { maskIdentifiers } from "../reconcile/report";
import { money, toDecimalString, type CurrencyCode } from "../money";
import { classifyAll, STATUS_LABELS, TREATMENT_SHORT } from "../reconcile/treatment";
import type { WorkspaceDocument } from "../workspace/schema";
import type { CategoryBreakdown, GivingReport } from "./reports";
import { GROUP_LABELS } from "./taxonomy";

const amount = (minor: number, currency: CurrencyCode) => numberCell(toDecimalString(money(minor, currency)));

/** File name such as SpendingByCategory_2026-12-28.csv (local date). */
export function categoryReportFileName(kind: "SpendingByCategory" | "GivingAndSupport" | "CategorisedTransactions", generatedAt: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${kind}_${generatedAt.getFullYear()}-${pad(generatedAt.getMonth() + 1)}-${pad(generatedAt.getDate())}.csv`;
}

export function spendingCsv(list: readonly CategoryBreakdown[]): string {
  const rows = [["Currency", "Group", "Category", "Level", "Spent", "Refunded", "Net", "Transactions"].map(textCell)];
  for (const b of list) {
    for (const l of b.lines) {
      rows.push([textCell(b.currency), textCell(l.group ? GROUP_LABELS[l.group] : ""), textCell(l.name), textCell(l.depth ? "Subcategory" : "Category"), amount(l.spent, b.currency), amount(l.refunded, b.currency), amount(l.net, b.currency), numberCell(String(l.count))]);
    }
    rows.push([textCell(b.currency), textCell(""), textCell("Total"), textCell(""), amount(b.spent, b.currency), amount(b.refunded, b.currency), amount(b.net, b.currency), null]);
  }
  return writeCsv(rows);
}

export function givingCsv(list: readonly GivingReport[]): string {
  const rows = [["Currency", "View", "Name", "Net", "Transactions"].map(textCell)];
  for (const g of list) {
    for (const l of g.byCategory) rows.push([textCell(g.currency), textCell("By category"), textCell(l.name), amount(l.net, g.currency), numberCell(String(l.count))]);
    for (const b of g.byBeneficiary) rows.push([textCell(g.currency), textCell("By person or organisation"), textCell(b.name), amount(b.net, g.currency), numberCell(String(b.count))]);
    for (const m of g.byMonth) rows.push([textCell(g.currency), textCell("By month"), textCell(m.month), amount(m.net, g.currency), null]);
    rows.push([textCell(g.currency), textCell("Total"), textCell(g.shareOfIncome ? `${g.shareOfIncome} of income` : "No income in the period"), amount(g.net, g.currency), null]);
  }
  return writeCsv(rows);
}

/** Every counted transaction with its category and status (split rows give one line per part). */
export function categorisedTransactionsCsv(doc: WorkspaceDocument): string {
  const classes = classifyAll(doc);
  const names = new Map(doc.categories.map((c) => [c.id as string, c.name]));
  const people = new Map(doc.beneficiaries.map((b) => [b.id as string, b.nickname]));
  const accounts = new Map(doc.accounts.map((a) => [a.id as string, a.nickname]));
  const rows = [["Date", "Account", "Description", "Currency", "Amount", "Category", "Counts as", "Status", "Person or organisation", "Note"].map(textCell)];
  for (const t of [...doc.transactions].filter((x) => x.duplicateOf === null).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const c = classes.get(t.id);
    if (!c) continue;
    const base = [textCell(t.date), textCell(maskIdentifiers(t.accountId ? (accounts.get(t.accountId) ?? "") : "Unassigned")), textCell(maskIdentifiers(t.description)), textCell(t.currency)];
    const parts = c.parts ?? [{ amount: t.amount, categoryId: c.categoryId, beneficiaryId: c.beneficiaryId, treatment: c.treatment }];
    parts.forEach((p, i) => {
      const note = c.parts ? (t.splits?.[i]?.note ?? "") : (t.category?.note ?? "");
      rows.push([
        ...base,
        amount(p.amount, t.currency),
        textCell(p.categoryId ? (names.get(p.categoryId) ?? "") : "No category yet"),
        textCell(TREATMENT_SHORT[p.treatment]),
        textCell(STATUS_LABELS[c.status]),
        textCell(p.beneficiaryId ? (people.get(p.beneficiaryId) ?? "") : ""),
        textCell(maskIdentifiers(note)),
      ]);
    });
  }
  return writeCsv(rows);
}
