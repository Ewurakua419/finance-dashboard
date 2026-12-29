/**
 * What the position engine needs from the rest of the app: statement checks,
 * and the payments to each loan seen in the statements (through the regular
 * payment the owner linked to it, never by guessing). Also the instalment
 * suggestion for a new mortgage or loan (§10.1 "prefill high-confidence
 * recurring mortgage instalment from actual eligible statement rows").
 */
import { flowParts, regularPayments, type SeriesView } from "../cashflow";
import type { LocalDate } from "../dates";
import { reconcileStatements } from "../reconcile/statements";
import type { WorkspaceDocument } from "../workspace/schema";
import type { PaymentSeen } from "./amortise";
import type { PositionContext } from "./position";

export function seriesViews(doc: WorkspaceDocument, today: LocalDate, reconciliations = reconcileStatements(doc)): SeriesView[] {
  const names = new Map(doc.categories.map((c) => [c.id as string, c.name]));
  return regularPayments(doc, flowParts(doc), { asOf: today, changeThresholdPercent: doc.cashflow.changeThresholdPercent, reconciliations, categoryName: (id) => names.get(id) ?? null });
}

export function positionContext(doc: WorkspaceDocument, today: LocalDate): PositionContext {
  const reconciliations = reconcileStatements(doc);
  const series = doc.liabilities.some((l) => l.terms?.paymentSeriesId) ? seriesViews(doc, today, reconciliations) : [];
  const payments = new Map<string, { seen: PaymentSeen[]; coverUntil: LocalDate | null }>();
  for (const debt of doc.liabilities) {
    const id = debt.terms?.paymentSeriesId;
    if (!id) continue;
    const s = series.find((x) => x.seriesId === id);
    if (!s) continue;
    const seen = s.occurrences.map((o) => ({ date: o.date, amount: o.amount }));
    const accounts = new Set(doc.transactions.filter((t) => s.occurrences.some((o) => o.id === t.id)).map((t) => t.accountId as string));
    const ends = reconciliations.filter((r) => r.statement.accountId && accounts.has(r.statement.accountId) && r.period.to).map((r) => r.period.to as LocalDate);
    const coverUntil = ends.length ? ends.reduce((a, b) => (a > b ? a : b)) : null;
    payments.set(debt.id, { seen, coverUntil });
  }
  return { reconciliations, today, payments };
}

export interface InstalmentSuggestion {
  readonly series: SeriesView;
  readonly amount: number;
  readonly paymentDay: number | null;
  readonly confidence: "high" | "medium";
  readonly evidence: string;
}

const LENDER_WORDS = /\b(MORTGAGE|MTG|HOME LOAN|BUILDING SOCIETY|NATIONWIDE|HALIFAX|SANTANDER|BARCLAYS|NATWEST|HSBC|LLOYDS|COVENTRY|YORKSHIRE BS|SKIPTON|LEEDS BS|VIRGIN MONEY|TSB|ACCORD|PLATFORM|LOAN)\b/;

/**
 * Regular monthly payments that look like a mortgage or loan instalment: the
 * owner's "mortgage payment" or debt categories first, then lender words in
 * the payee. Each comes with its evidence; nothing is linked until the owner
 * accepts one, and outstanding balance, rate and type are never inferred.
 */
export function instalmentSuggestions(doc: WorkspaceDocument, series: readonly SeriesView[], forType: "mortgage" | "loan" = "mortgage"): InstalmentSuggestion[] {
  const linked = new Set(doc.liabilities.map((l) => l.terms?.paymentSeriesId).filter(Boolean) as string[]);
  const debtCategories = new Set(doc.categories.filter((c) => c.group === "debt-principal" || c.key === "mortgage-payment" || c.key === "mortgage-interest" || c.key === "loan-interest").map((c) => c.name));
  const out: InstalmentSuggestion[] = [];
  for (const s of series) {
    if (s.direction !== "out" || s.frequency !== "monthly" || s.status === "stopped" || s.status === "one-off") continue;
    if (s.seriesId && linked.has(s.seriesId)) continue;
    const byCategory = s.category !== null && debtCategories.has(s.category);
    const byWords = LENDER_WORDS.test(s.payeeKey) && (forType === "loan" || /MORTGAGE|MTG|BUILDING SOCIETY|HOME LOAN/.test(s.payeeKey) || byCategory);
    if (!byCategory && !byWords) continue;
    const latest = s.latest;
    if (!latest) continue;
    const day = Number(latest.date.slice(8, 10));
    out.push({
      series: s,
      amount: latest.amount,
      paymentDay: Number.isFinite(day) ? day : null,
      confidence: byCategory && !s.variable ? "high" : "medium",
      evidence: `${s.occurrences.length} monthly payments to ${s.name}${s.category ? ` (${s.category})` : ""}, latest ${latest.date}${s.variable ? ", amount varies" : ""}`,
    });
  }
  return out.sort((a, b) => (a.confidence === b.confidence ? b.series.occurrences.length - a.series.occurrences.length : a.confidence === "high" ? -1 : 1));
}
