/**
 * Regular payments and receipts (PRD §8.4, approved improvement C).
 *
 * Detection (as the owner chose: the app detects, the owner confirms):
 *  - rows are grouped by normalised payee words, direction, currency and
 *    account; matched transfers, card repayments and one-sided transfers are
 *    left out (settlement isn't a regular payment, and a card purchase is
 *    never mistaken for its repayment);
 *  - a group is "detected" when its dates repeat at a credible frequency
 *    (weekly, fortnightly, four-weekly, monthly, quarterly, yearly) with at
 *    least 3 occurrences (2 for yearly) and at least three quarters of the
 *    gaps on that rhythm; "uncertain" with at least half. A group that isn't
 *    regular is tried again amount band by amount band (two subscriptions
 *    from one payee);
 *  - the cadence never changes a category: a regular payment to a person
 *    stays "purpose not chosen" until the owner says what it is.
 *
 * The owner can confirm a series (with their own name, frequency and
 * whether it is an essential commitment), stop monitoring it, mark it
 * one-off, merge another payee wording into it, or narrow it to an amount
 * range. A confirmed series is followed even with few occurrences.
 *
 * Flags are raised only when the statements support them: "changed" when the
 * latest amount moves by more than the owner's threshold (variable bills only
 * when outside their usual range), "missing" when the expected date has
 * passed inside the dates the account's statements cover, "possibly ended"
 * after two missed dates, "new" for a series that started recently. When the
 * statements stop before the expected date the next date is "unknown", never
 * evidence that it stopped. Nothing is cancelled, no ledger row is created
 * and no plan value is overwritten.
 */
import { addDays, addMonths, daysBetween, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import type { CurrencyCode } from "../money";
import { payeeKey } from "../classify/normalise";
import type { StatementReconciliation } from "../reconcile/statements";
import { appendAudit } from "../workspace/document";
import {
  MAX_MERGED_KEYS,
  MAX_RECURRING,
  type FlowDirection,
  type Frequency,
  type RecurringSeries,
  type RecurringState,
  type WorkspaceDocument,
} from "../workspace/schema";
import type { FlowPart, FlowRole } from "./roles";

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: "Weekly",
  fortnightly: "Every two weeks",
  "four-weekly": "Every four weeks",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

const PER_YEAR: Record<Frequency, number> = { weekly: 52, fortnightly: 26, "four-weekly": 13, monthly: 12, quarterly: 4, yearly: 1 };
const NOMINAL: Record<Frequency, number> = { weekly: 7, fortnightly: 14, "four-weekly": 28, monthly: 30.4, quarterly: 91.3, yearly: 365.25 };
/** How far a gap may stray from the rhythm (days). */
const TOLERANCE: Record<Frequency, readonly [number, number]> = {
  weekly: [5, 9],
  fortnightly: [11, 17],
  "four-weekly": [26, 30],
  monthly: [25, 36],
  quarterly: [80, 102],
  yearly: [350, 380],
};
/** Days after the expected date before it is called missing. */
const GRACE: Record<Frequency, number> = { weekly: 3, fortnightly: 4, "four-weekly": 4, monthly: 6, quarterly: 12, yearly: 21 };
const MIN_OCCURRENCES: Record<Frequency, number> = { weekly: 3, fortnightly: 3, "four-weekly": 3, monthly: 3, quarterly: 3, yearly: 2 };

/** Rows that are never a regular payment in their own right. */
const EXCLUDED_ROLES: ReadonlySet<FlowRole> = new Set<FlowRole>(["own-accounts", "card-repayment", "unresolved-in", "unresolved-out"]);

export type SeriesStatus = "detected" | "uncertain" | "confirmed" | "stopped" | "one-off";
export type SeriesFlag = "new" | "changed" | "missing" | "possibly-ended";

export const STATUS_TEXT: Record<SeriesStatus, string> = {
  detected: "Detected",
  uncertain: "Possibly regular",
  confirmed: "Confirmed by you",
  stopped: "Not monitored",
  "one-off": "Marked one-off",
};

export interface Occurrence {
  readonly id: Id<"transaction">;
  readonly date: LocalDate;
  /** Positive. */
  readonly amount: number;
  readonly description: string;
}

export interface SeriesView {
  /** The owner's series id, or a stable "detected:" key. */
  readonly key: string;
  readonly seriesId: Id<"recurring"> | null;
  readonly status: SeriesStatus;
  readonly name: string;
  readonly payeeKey: string;
  readonly mergedKeys: readonly string[];
  readonly direction: FlowDirection;
  readonly currency: CurrencyCode;
  readonly accountId: Id<"account"> | null;
  readonly amountMin: number | null;
  readonly amountMax: number | null;
  readonly frequency: Frequency | null;
  readonly frequencySource: "detected" | "yours" | null;
  readonly occurrences: readonly Occurrence[];
  readonly latest: Occurrence | null;
  readonly previousAmount: number | null;
  /** Median amount (positive). */
  readonly typical: number;
  readonly low: number;
  readonly high: number;
  readonly variable: boolean;
  /** Estimated from the rhythm; null when there is no rhythm. */
  readonly expectedNext: LocalDate | null;
  readonly annualised: number | null;
  /** The most common category name among its rows, or null. */
  readonly category: string | null;
  readonly essential: boolean;
  /** The latest date the account's statements cover. */
  readonly coveredTo: LocalDate | null;
  /** The latest date the account's statements reach, ignoring rows typed by hand: what the account's balance includes. */
  readonly statementsTo: LocalDate | null;
  readonly flags: readonly SeriesFlag[];
  readonly notes: readonly string[];
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
};

/** The frequency whose rhythm fits the gaps best, with the share of gaps that fit. */
export function rhythm(dates: readonly LocalDate[]): { frequency: Frequency; fit: number } | null {
  if (dates.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < dates.length; i++) gaps.push(daysBetween(dates[i - 1] as LocalDate, dates[i] as LocalDate));
  const typical = median(gaps);
  let best: { frequency: Frequency; fit: number } | null = null;
  for (const frequency of Object.keys(TOLERANCE) as Frequency[]) {
    const [lo, hi] = TOLERANCE[frequency];
    if (typical < lo || typical > hi) continue;
    const fit = gaps.filter((g) => g >= lo && g <= hi).length / gaps.length;
    // Four-weekly only when the gaps are exactly four weeks (otherwise monthly).
    if (frequency === "four-weekly" && !gaps.every((g) => g >= 27 && g <= 29)) continue;
    if (!best || fit > best.fit || (fit === best.fit && frequency === "four-weekly")) best = { frequency, fit };
  }
  return best;
}

export function nextDate(from: LocalDate, frequency: Frequency): LocalDate {
  switch (frequency) {
    case "weekly":
      return addDays(from, 7);
    case "fortnightly":
      return addDays(from, 14);
    case "four-weekly":
      return addDays(from, 28);
    case "monthly":
      return addMonths(from, 1);
    case "quarterly":
      return addMonths(from, 3);
    case "yearly":
      return addMonths(from, 12);
  }
}

interface Row {
  readonly part: FlowPart;
  readonly key: string;
  readonly direction: FlowDirection;
  readonly magnitude: number;
}

/** One entry per counted row (split rows once, with their whole amount). */
function candidateRows(parts: readonly FlowPart[]): Row[] {
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const p of parts) {
    if (seen.has(p.transaction.id) || EXCLUDED_ROLES.has(p.role)) continue;
    seen.add(p.transaction.id);
    const key = payeeKey(p.transaction.description);
    if (!key) continue;
    rows.push({ part: p, key, direction: p.transaction.amount > 0 ? "in" : "out", magnitude: Math.abs(p.transaction.amount) });
  }
  return rows.sort((a, b) => (a.part.date < b.part.date ? -1 : a.part.date > b.part.date ? 1 : 0));
}

const belongs = (s: Pick<RecurringSeries, "payeeKey" | "mergedKeys" | "direction" | "currency" | "accountId" | "amountMin" | "amountMax">, r: Row): boolean =>
  (r.key === s.payeeKey || s.mergedKeys.includes(r.key)) &&
  r.direction === s.direction &&
  r.part.currency === s.currency &&
  (s.accountId === null || r.part.account.id === s.accountId) &&
  (s.amountMin === null || r.magnitude >= s.amountMin) &&
  (s.amountMax === null || r.magnitude <= s.amountMax);

/** Amount bands: sorted amounts split where the next is more than 25% above the previous. */
function bands(rows: readonly Row[]): Row[][] {
  const sorted = [...rows].sort((a, b) => a.magnitude - b.magnitude);
  const out: Row[][] = [];
  let current: Row[] = [];
  for (const r of sorted) {
    const last = current.at(-1);
    if (last && r.magnitude > last.magnitude * 1.25) {
      out.push(current);
      current = [];
    }
    current.push(r);
  }
  if (current.length) out.push(current);
  return out.map((b) => b.sort((a, c) => (a.part.date < c.part.date ? -1 : 1)));
}

export interface RecurringOptions {
  /** Today (for "new"). */
  readonly asOf: LocalDate;
  readonly changeThresholdPercent: number;
  readonly reconciliations: readonly StatementReconciliation[];
  /** Category names by id. */
  readonly categoryName: (id: string) => string | null;
}

/** The latest date each account's statements cover (or its latest row when statements don't say). `statementRowsOnly` ignores rows typed by hand. */
function coveredTo(parts: readonly FlowPart[], reconciliations: readonly StatementReconciliation[], statementRowsOnly = false): Map<string, LocalDate> {
  const map = new Map<string, LocalDate>();
  for (const r of reconciliations) {
    const id = r.statement.accountId;
    if (!id || !r.period.to) continue;
    const prev = map.get(id);
    if (!prev || r.period.to > prev) map.set(id, r.period.to);
  }
  for (const p of parts) {
    if (statementRowsOnly && p.transaction.statementId === null) continue;
    const prev = map.get(p.account.id);
    if (!prev || p.date > prev) map.set(p.account.id, p.date);
  }
  return map;
}

/** How far each account's statements reach, ignoring rows typed by hand (by account id). */
export function statementEnds(parts: readonly FlowPart[], reconciliations: readonly StatementReconciliation[]): ReadonlyMap<string, LocalDate> {
  return coveredTo(parts, reconciliations, true);
}

function view(
  rows: readonly Row[],
  base: Omit<SeriesView, "occurrences" | "latest" | "previousAmount" | "typical" | "low" | "high" | "variable" | "expectedNext" | "annualised" | "category" | "coveredTo" | "statementsTo" | "flags" | "notes" | "frequency" | "frequencySource">,
  ownFrequency: Frequency | null,
  covered: Map<string, LocalDate>,
  statements: ReadonlyMap<string, LocalDate>,
  options: RecurringOptions,
): SeriesView {
  const occurrences: Occurrence[] = rows.map((r) => ({ id: r.part.transaction.id, date: r.part.date, amount: r.magnitude, description: r.part.transaction.description }));
  const detected = rhythm(occurrences.map((o) => o.date));
  const frequency = ownFrequency ?? detected?.frequency ?? null;
  const amounts = occurrences.map((o) => o.amount);
  const latest = occurrences.at(-1) ?? null;
  const earlier = amounts.slice(0, -1);
  const typical = amounts.length ? median(amounts) : 0;
  const low = amounts.length ? Math.min(...amounts) : 0;
  const high = amounts.length ? Math.max(...amounts) : 0;
  const threshold = options.changeThresholdPercent / 100;
  const earlierTypical = earlier.length ? median(earlier) : null;
  const variable = earlier.length >= 2 && Math.max(...earlier) - Math.min(...earlier) > (earlierTypical ?? 0) * threshold;
  const accountTo = latest ? (base.accountId ? covered.get(base.accountId) : covered.get(rows.at(-1)?.part.account.id ?? "")) ?? null : null;
  const statementsTo = latest ? (base.accountId ? statements.get(base.accountId) : statements.get(rows.at(-1)?.part.account.id ?? "")) ?? null : null;
  const flags: SeriesFlag[] = [];
  const notes: string[] = [];
  const counted = base.status === "detected" || base.status === "confirmed";
  const expectedNext = latest && frequency ? nextDate(latest.date, frequency) : null;
  if (counted && latest && earlierTypical !== null) {
    const lo = variable ? Math.min(...earlier) : earlierTypical;
    const hi = variable ? Math.max(...earlier) : earlierTypical;
    const outside = latest.amount > hi * (1 + threshold) || latest.amount < lo * (1 - threshold);
    if (outside) {
      flags.push("changed");
      notes.push(variable ? "The latest amount is outside its usual range" : "The latest amount is different from before");
    }
  }
  if (counted && expectedNext && frequency && accountTo) {
    const grace = GRACE[frequency];
    if (daysBetween(expectedNext, accountTo) > grace) {
      const second = nextDate(expectedNext, frequency);
      if (daysBetween(second, accountTo) > grace) {
        flags.push("possibly-ended");
        notes.push("Two expected dates have passed in the dates your statements cover");
      } else {
        flags.push("missing");
        notes.push("The expected date has passed in the dates your statements cover");
      }
    } else if (expectedNext > accountTo) {
      notes.push("Next date not covered by your statements yet: unknown, not missed");
    }
  }
  if (counted && frequency && occurrences[0] && occurrences.length <= MIN_OCCURRENCES[frequency] + 1 && daysBetween(occurrences[0].date, options.asOf) <= NOMINAL[frequency] * (MIN_OCCURRENCES[frequency] + 1)) {
    flags.push("new");
  }
  const categoryCounts = new Map<string, number>();
  for (const r of rows) {
    const id = r.part.category?.id;
    if (id) categoryCounts.set(id, (categoryCounts.get(id) ?? 0) + 1);
  }
  const top = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    ...base,
    frequency,
    frequencySource: ownFrequency ? "yours" : detected ? "detected" : null,
    occurrences,
    latest,
    previousAmount: earlier.at(-1) ?? null,
    typical,
    low,
    high,
    variable,
    expectedNext,
    annualised: frequency ? typical * PER_YEAR[frequency] : null,
    category: top ? options.categoryName(top[0]) : null,
    coveredTo: accountTo,
    statementsTo,
    flags,
    notes,
  };
}

/** Every regular series: the owner's (confirmed, stopped, one-off) first, then newly detected ones. */
export function regularPayments(doc: WorkspaceDocument, parts: readonly FlowPart[], options: RecurringOptions): SeriesView[] {
  const rows = candidateRows(parts);
  const covered = coveredTo(parts, options.reconciliations);
  const statements = statementEnds(parts, options.reconciliations);
  const claimed = new Set<string>();
  const out: SeriesView[] = [];
  for (const s of doc.recurring) {
    const own = rows.filter((r) => belongs(s, r));
    for (const r of own) claimed.add(r.part.transaction.id);
    out.push(
      view(
        own,
        { key: s.id, seriesId: s.id, status: s.state, name: s.name, payeeKey: s.payeeKey, mergedKeys: s.mergedKeys, direction: s.direction, currency: s.currency, accountId: s.accountId, amountMin: s.amountMin, amountMax: s.amountMax, essential: s.essential },
        s.frequency,
        covered,
        statements,
        options,
      ),
    );
  }
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (claimed.has(r.part.transaction.id)) continue;
    const id = `${r.key}|${r.direction}|${r.part.currency}|${r.part.account.id}`;
    const list = groups.get(id) ?? [];
    list.push(r);
    groups.set(id, list);
  }
  for (const [id, list] of groups) {
    // Distinct amount bands that each repeat on their own rhythm are separate series
    // (two subscriptions from one payee on different days would otherwise look fortnightly).
    const banded = bands(list);
    const regularBands = banded.filter((b) => {
      const r = rhythm(b.map((x) => x.part.date));
      return r !== null && b.length >= MIN_OCCURRENCES[r.frequency] && r.fit >= 0.75;
    });
    const whole = rhythm(list.map((r) => r.part.date));
    const useBands = regularBands.length >= 2 || !whole || whole.fit < 0.75;
    const candidates: { rows: Row[]; banded: boolean }[] = useBands ? banded.map((b) => ({ rows: b, banded: banded.length > 1 })) : [{ rows: list, banded: false }];
    for (const c of candidates) {
      const r = rhythm(c.rows.map((x) => x.part.date));
      if (!r || c.rows.length < MIN_OCCURRENCES[r.frequency] || r.fit < 0.5) continue;
      const first = c.rows[0] as Row;
      const mags = c.rows.map((x) => x.magnitude);
      const amountMin = c.banded ? Math.min(...mags) : null;
      const amountMax = c.banded ? Math.max(...mags) : null;
      out.push(
        view(
          c.rows,
          {
            key: `detected:${id}|${amountMin ?? ""}|${amountMax ?? ""}`,
            seriesId: null,
            status: r.fit >= 0.75 ? "detected" : "uncertain",
            name: first.key,
            payeeKey: first.key,
            mergedKeys: [],
            direction: first.direction,
            currency: first.part.currency,
            accountId: first.part.account.id,
            amountMin,
            amountMax,
            essential: false,
          },
          null,
          covered,
          statements,
          options,
        ),
      );
    }
  }
  const order: Record<SeriesStatus, number> = { confirmed: 0, detected: 1, uncertain: 2, "one-off": 3, stopped: 4 };
  return out.sort((a, b) => order[a.status] - order[b.status] || (b.annualised ?? 0) - (a.annualised ?? 0) || a.name.localeCompare(b.name));
}

export interface UpcomingItem {
  readonly date: LocalDate;
  readonly name: string;
  readonly direction: FlowDirection;
  readonly currency: CurrencyCode;
  /** Positive, the series' typical amount: an estimate, never an actual. */
  readonly amount: number;
  readonly key: string;
}

/**
 * Expected dates of confirmed and detected series from `from` to `to`
 * (forward baseline, §8.4). Estimates only, kept apart from actuals; a
 * series flagged possibly-ended is left out.
 */
export function upcoming(series: readonly SeriesView[], from: LocalDate, to: LocalDate): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  for (const s of series) {
    if ((s.status !== "confirmed" && s.status !== "detected") || !s.frequency || !s.latest || s.flags.includes("possibly-ended")) continue;
    let date = nextDate(s.latest.date, s.frequency);
    let guard = 0;
    while (date <= to && guard++ < 400) {
      if (date >= from) out.push({ date, name: s.name, direction: s.direction, currency: s.currency, amount: s.typical, key: s.key });
      date = nextDate(date, s.frequency);
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
}

// ── Owner decisions ──────────────────────────────────────────────────────────

export interface SeriesDraft {
  readonly payeeKey: string;
  readonly mergedKeys?: readonly string[] | undefined;
  readonly direction: FlowDirection;
  readonly currency: CurrencyCode;
  readonly accountId: Id<"account"> | null;
  readonly amountMin: number | null;
  readonly amountMax: number | null;
  readonly name: string;
  readonly frequency: Frequency | null;
  readonly essential: boolean;
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, " ");
  if (!n) throw new ChangeError("Give the regular payment a name.");
  if (n.length > 80) throw new ChangeError("Keep the name to 80 characters.");
  if (/\d{6,}/.test(n)) throw new ChangeError("Don't put account or phone numbers in the name.");
  return n;
}

function checkDraft(doc: WorkspaceDocument, d: SeriesDraft, ignore: Id<"recurring"> | null): void {
  if (!/^[A-Z0-9]+( [A-Z0-9]+)*$/.test(d.payeeKey)) throw new ChangeError("The payee words aren't valid.");
  if (d.amountMin !== null && d.amountMax !== null && d.amountMin > d.amountMax) throw new ChangeError("The smallest amount must not be more than the largest.");
  if ((d.mergedKeys?.length ?? 0) > MAX_MERGED_KEYS) throw new ChangeError(`A regular payment can combine up to ${MAX_MERGED_KEYS} payee wordings.`);
  if (d.accountId !== null && !doc.accounts.some((a) => a.id === d.accountId)) throw new ChangeError("That account no longer exists.");
  const keys = [d.payeeKey, ...(d.mergedKeys ?? [])];
  if (new Set(keys).size !== keys.length) throw new ChangeError("Each payee wording can be added once.");
  for (const s of doc.recurring) {
    if (s.id === ignore) continue;
    const same = s.direction === d.direction && s.currency === d.currency && s.accountId === d.accountId && s.amountMin === d.amountMin && s.amountMax === d.amountMax;
    if (same && [s.payeeKey, ...s.mergedKeys].some((k) => keys.includes(k))) throw new ChangeError(`These payments are already in "${s.name}".`);
  }
}

/** Save the owner's decision about a detected series (confirm, stop monitoring, or one-off). */
export function decideSeries(doc: WorkspaceDocument, draft: SeriesDraft, state: RecurringState, now: Date = new Date()): { doc: WorkspaceDocument; series: RecurringSeries } {
  if (doc.recurring.length >= MAX_RECURRING) throw new ChangeError(`A workspace can hold up to ${MAX_RECURRING} regular payments.`);
  checkDraft(doc, draft, null);
  const at = now.toISOString() as RecurringSeries["createdAt"];
  const series: RecurringSeries = {
    id: newId("recurring"),
    payeeKey: draft.payeeKey,
    mergedKeys: [...(draft.mergedKeys ?? [])],
    direction: draft.direction,
    currency: draft.currency,
    accountId: draft.accountId,
    amountMin: draft.amountMin,
    amountMax: draft.amountMax,
    state,
    name: cleanName(draft.name),
    frequency: draft.frequency,
    essential: draft.essential,
    createdAt: at,
    updatedAt: at,
  };
  const text = state === "confirmed" ? "confirmed" : state === "stopped" ? "no longer monitored" : "marked one-off";
  return { doc: appendAudit({ ...doc, recurring: [...doc.recurring, series] }, "recurring.saved", `A regular payment ${text}.`, now), series };
}

export function updateSeries(doc: WorkspaceDocument, id: Id<"recurring">, draft: SeriesDraft, state: RecurringState, now: Date = new Date()): WorkspaceDocument {
  const old = doc.recurring.find((s) => s.id === id);
  if (!old) throw new ChangeError("That regular payment no longer exists.");
  checkDraft(doc, draft, id);
  const next: RecurringSeries = {
    ...old,
    payeeKey: draft.payeeKey,
    mergedKeys: [...(draft.mergedKeys ?? old.mergedKeys)],
    direction: draft.direction,
    currency: draft.currency,
    accountId: draft.accountId,
    amountMin: draft.amountMin,
    amountMax: draft.amountMax,
    state,
    name: cleanName(draft.name),
    frequency: draft.frequency,
    essential: draft.essential,
    updatedAt: now.toISOString() as RecurringSeries["updatedAt"],
  };
  return appendAudit({ ...doc, recurring: doc.recurring.map((s) => (s.id === id ? next : s)) }, "recurring.saved", "A regular payment changed.", now);
}

/** Merge another payee wording (e.g. a renamed direct debit) into a series. */
export function mergeIntoSeries(doc: WorkspaceDocument, id: Id<"recurring">, key: string, now: Date = new Date()): WorkspaceDocument {
  const s = doc.recurring.find((x) => x.id === id);
  if (!s) throw new ChangeError("That regular payment no longer exists.");
  return updateSeries(doc, id, { ...s, mergedKeys: [...s.mergedKeys, key] }, s.state, now);
}

/** Forget the owner's decision: the series goes back to being detected (or not). */
export function forgetSeries(doc: WorkspaceDocument, id: Id<"recurring">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.recurring.some((s) => s.id === id)) throw new ChangeError("That regular payment no longer exists.");
  const debt = doc.liabilities.find((l) => l.terms?.paymentSeriesId === id);
  if (debt) throw new ChangeError(`It is the payment for "${debt.nickname}". Unlink it in Assets & debts → Mortgages first.`);
  const plan = doc.plannedItems.find((p) => p.replacesSeriesId === id);
  if (plan) throw new ChangeError(`"${plan.name}" in Goals & plans replaces it. Change that planned item first.`);
  const job = doc.jobs.find((j) => j.seriesId === id);
  if (job) throw new ChangeError(`It is the pay for "${job.name}". Unlink it in Pay & retirement first.`);
  return appendAudit({ ...doc, recurring: doc.recurring.filter((s) => s.id !== id) }, "recurring.removed", "A regular payment decision removed.", now);
}

/** The draft for a series view (to confirm, stop or mark one-off). */
export const draftOf = (s: SeriesView): SeriesDraft => ({
  payeeKey: s.payeeKey,
  mergedKeys: s.mergedKeys,
  direction: s.direction,
  currency: s.currency,
  accountId: s.accountId,
  amountMin: s.amountMin,
  amountMax: s.amountMax,
  name: s.name,
  frequency: s.frequencySource === "yours" ? s.frequency : null,
  essential: s.essential,
});
