/**
 * Normal, predictable irregular and exceptional spending (PRD §8.5,
 * approved improvement D).
 *
 * A second, analytical dimension beside the category: it never changes a
 * category, an amount or a date, and actual spending always adds up to the
 * same total as everywhere else. Each spending row is:
 *  - the owner's tag (one row, or every payment to a payee), first;
 *  - otherwise from a regular series: weekly to monthly = routine,
 *    quarterly or yearly = predictable irregular;
 *  - otherwise from history: a category the household spends in during
 *    most of the chosen months is routine;
 *  - otherwise not typed yet. Exceptional is only ever the owner's word:
 *    a large cost is never assumed to be exceptional, and giving is never
 *    treated as waste.
 *
 * "Normal monthly spending" uses the window and method the owner chooses
 * each time (as they decided: no default): the last 3, 6 or 12 complete
 * months with statements, by median or mean. It is everything except
 * predictable irregular and exceptional items, with the untyped part shown.
 * Missing months are never zero; too few months is said plainly.
 *
 * A planning allowance spreads predictable irregular costs over a year
 * (£1,200 a year → £100 a month) for forward planning only. It is never
 * added to actual spending, and the actual bill stays in its own month.
 */
import { addMonths, endOfMonth, monthKey, type DateRange, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import type { CurrencyCode } from "../money";
import { payeeKey } from "../classify/normalise";
import type { StatementReconciliation } from "../reconcile/statements";
import { appendAudit } from "../workspace/document";
import { MAX_TAG_RULES, type FlowDirection, type SpendingType, type SpendingTypeRule, type WorkspaceDocument } from "../workspace/schema";
import type { FlowPart } from "./roles";
import type { SeriesView } from "./recurring";
import { coverageGaps } from "./use-of-income";

export type PatternType = SpendingType | "undecided";
export type PatternSource = "yours" | "your-rule" | "regular-payment" | "history" | "none";

export const PATTERN_LABELS: Record<PatternType, string> = {
  routine: "Normal (routine)",
  irregular: "Predictable irregular",
  exceptional: "Exceptional or one-off",
  undecided: "Not typed yet",
};

export const SOURCE_LABELS: Record<PatternSource, string> = {
  yours: "tagged by you",
  "your-rule": "by your tag for this payee",
  "regular-payment": "from a regular payment",
  history: "spent in most months",
  none: "",
};

export type Method = "median" | "mean";
export type WindowMonths = 3 | 6 | 12;

export interface TypedPart {
  readonly part: FlowPart;
  readonly type: PatternType;
  readonly source: PatternSource;
}

const REGULAR_TO_TYPE = (s: SeriesView): SpendingType | null => {
  if (s.status !== "confirmed" && s.status !== "detected") return null;
  if (!s.frequency) return null;
  return s.frequency === "quarterly" || s.frequency === "yearly" ? "irregular" : "routine";
};

/** The complete calendar months (statements cover all of them) up to and including `lastMonthOf`, newest first. */
export function completeMonths(doc: WorkspaceDocument, lastMonthOf: LocalDate, count: number, reconciliations: readonly StatementReconciliation[], earliest: LocalDate | null): DateRange[] {
  const out: DateRange[] = [];
  let cursor = `${monthKey(lastMonthOf)}-01` as LocalDate;
  for (let i = 0; i < 240 && out.length < count; i++) {
    if (earliest && cursor < `${monthKey(earliest)}-01`) break;
    const range = { from: cursor, to: endOfMonth(cursor) };
    if (coverageGaps(doc, range, reconciliations).length === 0) out.push(range);
    cursor = addMonths(cursor, -1);
  }
  return out;
}

/**
 * Type every spending part. `historyMonths` are the months used for the
 * "spent in most months" rule (at least 3 needed; otherwise no history typing).
 */
export function typeSpending(doc: WorkspaceDocument, parts: readonly FlowPart[], series: readonly SeriesView[], historyMonths: readonly DateRange[]): TypedPart[] {
  const tagRules = new Map(doc.spendingTypeRules.map((r) => [`${r.payeeKey}|${r.direction}`, r.type]));
  const fromSeries = new Map<string, SpendingType>();
  for (const s of series) {
    const t = REGULAR_TO_TYPE(s);
    if (t) for (const o of s.occurrences) fromSeries.set(o.id, t);
  }
  const routineCategories = new Set<string>();
  if (historyMonths.length >= 3) {
    const monthsSeen = new Map<string, Set<string>>();
    for (const p of parts) {
      if (p.role !== "spending" || p.amount >= 0 || !p.topCategory) continue;
      const m = historyMonths.find((r) => p.date >= r.from && p.date <= r.to);
      if (!m) continue;
      const set = monthsSeen.get(p.topCategory.id) ?? new Set<string>();
      set.add(m.from);
      monthsSeen.set(p.topCategory.id, set);
    }
    for (const [id, set] of monthsSeen) if (set.size * 3 >= historyMonths.length * 2) routineCategories.add(id);
  }
  const out: TypedPart[] = [];
  for (const p of parts) {
    if (p.role !== "spending") continue;
    const t = p.transaction;
    if (t.spendingType) {
      out.push({ part: p, type: t.spendingType, source: "yours" });
      continue;
    }
    const rule = tagRules.get(`${payeeKey(t.description)}|${t.amount > 0 ? "in" : "out"}`);
    if (rule) {
      out.push({ part: p, type: rule, source: "your-rule" });
      continue;
    }
    const regular = fromSeries.get(t.id);
    if (regular) {
      out.push({ part: p, type: regular, source: "regular-payment" });
      continue;
    }
    if (p.topCategory && routineCategories.has(p.topCategory.id)) {
      out.push({ part: p, type: "routine", source: "history" });
      continue;
    }
    out.push({ part: p, type: "undecided", source: "none" });
  }
  return out;
}

export interface PatternTotals {
  readonly routine: number;
  readonly irregular: number;
  readonly exceptional: number;
  readonly undecided: number;
  /** Equals net spending for the same dates. */
  readonly total: number;
}

const ZERO: PatternTotals = { routine: 0, irregular: 0, exceptional: 0, undecided: 0, total: 0 };

function totals(typed: readonly TypedPart[], range: DateRange, currency: CurrencyCode): PatternTotals {
  const t = { ...ZERO };
  for (const x of typed) {
    if (x.part.currency !== currency || x.part.date < range.from || x.part.date > range.to) continue;
    const spent = -x.part.amount;
    t[x.type] += spent;
    t.total += spent;
  }
  return t;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
};
const mean = (values: readonly number[]): number => Math.round(values.reduce((a, b) => a + b, 0) / values.length);
/** The normal figure for a list of monthly amounts, by the owner's method. */
export const normalOf = (method: Method, values: readonly number[]): number => (method === "median" ? median(values) : mean(values));

export interface NormalMonthly {
  readonly method: Method;
  readonly windowMonths: WindowMonths;
  /** The months actually used, oldest first ("YYYY-MM"). */
  readonly months: readonly string[];
  /** Fewer complete months than the window asked for. */
  readonly shortWindow: boolean;
  /** Fewer than 3 months: the figure isn't shown. */
  readonly insufficient: boolean;
  /** Normal monthly spending (everything except predictable irregular and exceptional), or null when insufficient. */
  readonly amount: number | null;
  /** Of which not typed yet. */
  readonly untyped: number | null;
  /** Per-month figure used, oldest first. */
  readonly perMonth: readonly number[];
  /** Exceptional spending left out over the window. */
  readonly exceptionalExcluded: number;
  readonly irregularExcluded: number;
}

export interface IrregularAllowance {
  /** Monthly planning allowance, or null when nothing predictable irregular is known. */
  readonly monthly: number | null;
  readonly basis: "12-months-history" | "regular-payments" | "none";
  readonly note: string;
}

export interface PatternReport {
  readonly currency: CurrencyCode;
  readonly actual: PatternTotals;
  readonly normal: NormalMonthly;
  readonly allowance: IrregularAllowance;
  /** Normal monthly income by the same method and months, or null. */
  readonly normalIncome: number | null;
  /** Required debt payments a month by the same method, or null. */
  readonly normalRequiredDebt: number | null;
  /** Planning basis: normal income − normal spending − allowance − required debt; never "actual". */
  readonly normalisedCapacity: number | null;
  /** Exceptional and predictable irregular items in the selected period (largest first), for drill-down. */
  readonly items: readonly TypedPart[];
}

export interface PatternOptions {
  readonly range: DateRange;
  readonly method: Method;
  readonly windowMonths: WindowMonths;
  readonly reconciliations: readonly StatementReconciliation[];
}

export function spendingPatterns(doc: WorkspaceDocument, parts: readonly FlowPart[], series: readonly SeriesView[], options: PatternOptions): PatternReport[] {
  const earliest = parts.reduce<LocalDate | null>((m, p) => (m === null || p.date < m ? p.date : m), null);
  const window = completeMonths(doc, options.range.to, options.windowMonths, options.reconciliations, earliest).reverse();
  const year = completeMonths(doc, options.range.to, 12, options.reconciliations, earliest);
  const typed = typeSpending(doc, parts, series, window);
  const currencies = [...new Set(parts.map((p) => p.currency))].sort();
  const pick = options.method === "median" ? median : mean;
  return currencies
    .map((currency) => {
      const actual = totals(typed, options.range, currency);
      const per = window.map((m) => totals(typed, m, currency));
      const insufficient = window.length < 3;
      const perMonth = per.map((t) => t.routine + t.undecided);
      const incomePer = window.map((m) => parts.filter((p) => p.currency === currency && p.role === "income" && p.date >= m.from && p.date <= m.to).reduce((n, p) => n + p.amount, 0));
      const debtPer = window.map((m) =>
        -parts.filter((p) => p.currency === currency && (p.role === "required-principal" || p.role === "unsplit-instalment") && p.date >= m.from && p.date <= m.to).reduce((n, p) => n + p.amount, 0),
      );
      const normal: NormalMonthly = {
        method: options.method,
        windowMonths: options.windowMonths,
        months: window.map((m) => monthKey(m.from)),
        shortWindow: window.length < options.windowMonths,
        insufficient,
        amount: insufficient ? null : pick(perMonth),
        untyped: insufficient ? null : pick(per.map((t) => t.undecided)),
        perMonth,
        exceptionalExcluded: per.reduce((n, t) => n + t.exceptional, 0),
        irregularExcluded: per.reduce((n, t) => n + t.irregular, 0),
      };
      const allowance = irregularAllowance(typed, year, series, currency);
      const normalIncome = insufficient ? null : pick(incomePer);
      const normalRequiredDebt = insufficient ? null : pick(debtPer);
      const normalisedCapacity = normal.amount === null || normalIncome === null || normalRequiredDebt === null ? null : normalIncome - normal.amount - (allowance.monthly ?? 0) - normalRequiredDebt;
      const items = typed
        .filter((x) => x.part.currency === currency && (x.type === "exceptional" || x.type === "irregular") && x.part.date >= options.range.from && x.part.date <= options.range.to)
        .sort((a, b) => a.part.amount - b.part.amount);
      return { currency, actual, normal, allowance, normalIncome, normalRequiredDebt, normalisedCapacity, items };
    })
    .filter((r) => r.actual.total !== 0 || r.normal.amount !== null);
}

function irregularAllowance(typed: readonly TypedPart[], year: readonly DateRange[], series: readonly SeriesView[], currency: CurrencyCode): IrregularAllowance {
  if (year.length >= 12) {
    const total = typed.filter((x) => x.part.currency === currency && x.type === "irregular" && year.some((m) => x.part.date >= m.from && x.part.date <= m.to)).reduce((n, x) => n - x.part.amount, 0);
    if (total !== 0) return { monthly: Math.round(total / 12), basis: "12-months-history", note: "Predictable irregular spending over the last 12 complete months, spread evenly. For planning only." };
  }
  const yearly = series.filter((s) => s.currency === currency && s.direction === "out" && (s.status === "confirmed" || s.status === "detected") && (s.frequency === "yearly" || s.frequency === "quarterly"));
  if (yearly.length > 0) {
    const perYear = yearly.reduce((n, s) => n + (s.annualised ?? 0), 0);
    return { monthly: Math.round(perYear / 12), basis: "regular-payments", note: `${yearly.length} yearly or quarterly payment${yearly.length === 1 ? "" : "s"} spread over 12 months. For planning only${year.length < 12 ? `; only ${year.length} complete month${year.length === 1 ? "" : "s"} of statements so far` : ""}.` };
  }
  return { monthly: null, basis: "none", note: "No predictable irregular costs are known yet. Tag yearly bills, school costs or holidays as predictable irregular to plan for them." };
}

// ── Owner tags ───────────────────────────────────────────────────────────────

/** Tag rows as routine, predictable irregular or exceptional (null = remove the tag). */
export function setSpendingType(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], type: SpendingType | null, now: Date = new Date()): WorkspaceDocument {
  const wanted = new Set<string>(ids);
  const rows = doc.transactions.filter((t) => wanted.has(t.id));
  if (rows.length !== wanted.size) throw new ChangeError("Some of those transactions no longer exist.");
  if (rows.length === 0) throw new ChangeError("Choose at least one transaction.");
  const next = { ...doc, transactions: doc.transactions.map((t) => (wanted.has(t.id) ? { ...t, spendingType: type } : t)) };
  const text = type ? `tagged ${PATTERN_LABELS[type].toLowerCase()}` : "untagged";
  return appendAudit(next, "spending-type.changed", `${rows.length} transaction(s) ${text} by you.`, now);
}

/** Tag every payment to this payee, going this way (replaces an earlier tag for the same payee). */
export function saveTagRule(doc: WorkspaceDocument, description: string, direction: FlowDirection, type: SpendingType, now: Date = new Date()): { doc: WorkspaceDocument; rule: SpendingTypeRule } {
  const key = payeeKey(description);
  if (!key) throw new ChangeError("This description has no payee words to remember.");
  const others = doc.spendingTypeRules.filter((r) => !(r.payeeKey === key && r.direction === direction));
  if (others.length >= MAX_TAG_RULES) throw new ChangeError(`A workspace can hold up to ${MAX_TAG_RULES} payee tags.`);
  const rule: SpendingTypeRule = { id: newId("tagRule"), payeeKey: key, direction, type, createdAt: now.toISOString() as SpendingTypeRule["createdAt"] };
  return { doc: appendAudit({ ...doc, spendingTypeRules: [...others, rule] }, "spending-type.changed", `Payments to one payee tagged ${PATTERN_LABELS[type].toLowerCase()}.`, now), rule };
}

export function removeTagRule(doc: WorkspaceDocument, id: Id<"tagRule">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.spendingTypeRules.some((r) => r.id === id)) throw new ChangeError("That tag no longer exists.");
  return appendAudit({ ...doc, spendingTypeRules: doc.spendingTypeRules.filter((r) => r.id !== id) }, "spending-type.changed", "A payee tag removed.", now);
}
