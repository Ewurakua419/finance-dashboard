/**
 * The household's position on a date (PRD §9.3–§9.5, §10.3): one engine for
 * the Overview, Assets & debts, reports and scenarios.
 *
 * Each holding gets a value on the date, with where it came from and how far
 * it can be trusted:
 *  - statement accounts: the balance printed for that exact date ("Matches
 *    statement" when its statement reconciles, otherwise "As printed —
 *    difference to check"); or a calculated balance rolled forward from the
 *    latest printed balance through every posted row, only when statements
 *    cover every day in between; otherwise the latest known balance, labelled
 *    as earlier and not exact. A later balance is never copied backwards.
 *  - other assets and debts: the latest observation on or before the date,
 *    with its date (an older one is shown as stale, not missing). A mortgage
 *    with terms is rolled forward from its latest balance by the schedule
 *    ("Calculated estimate"). Nothing after the date is ever used.
 *  - nothing on or before the date: "No value recorded on or before this
 *    date", with the first value after it named; never a zero.
 *
 * Totals add only holdings with a value; whatever is left out is listed with
 * its reason, and net worth is marked incomplete. Property equity is the full
 * value less every mortgage secured on it; a property with no mortgage
 * recorded (and not confirmed as having none) has no confirmed equity.
 *
 * The three cash measures (§9.3): currently accessible cash, cash already set
 * aside (earmarks in force on the date, held in accessible cash) and
 * uncommitted accessible cash. Over-allocation is shown as a shortfall, never
 * as a negative or hidden zero.
 */
import { formatUkDate, addDays, type LocalDate } from "../dates";
import { accountLabel } from "../ledger/accounts";
import type { CurrencyCode } from "../money";
import { periodCoverage } from "../reconcile/coverage";
import { convertAtRate, rateFor } from "../reconcile/match";
import type { StatementReconciliation } from "../reconcile/statements";
import type { Account, Asset, Earmark, Liability, Valuation, WorkspaceDocument } from "../workspace/schema";
import { estimatedBalance, type PaymentSeen } from "./amortise";
import { earmarksAt } from "./earmarks";
import { ASSET_TYPE_LABELS, DEBT_TYPE_LABELS, effectiveValuations, holdingTypeForAccount, VALUATION_SOURCE_LABELS } from "./holdings";

export type ValueBasis = "printed" | "printed-unchecked" | "calculated" | "latest-known" | "observed" | "estimate" | "missing";

export type HoldingGroup = "cash" | "savings-restricted" | "investments" | "pensions" | "property" | "other-assets" | "mortgages" | "cards" | "loans" | "other-debts";

export const GROUP_LABELS: Record<HoldingGroup, string> = {
  cash: "Cash and savings you can use now",
  "savings-restricted": "Savings with notice or a fixed term",
  investments: "Investments",
  pensions: "Pensions",
  property: "Property",
  "other-assets": "Other assets",
  mortgages: "Mortgages",
  cards: "Credit cards",
  loans: "Loans",
  "other-debts": "Other debts",
};

export interface HoldingValue {
  /** Stable key: the asset or debt id, or the account id for a statement account with no details yet. */
  readonly key: string;
  readonly side: "asset" | "debt";
  readonly name: string;
  readonly typeLabel: string;
  readonly group: HoldingGroup;
  readonly currency: CurrencyCode;
  readonly account: Account | null;
  readonly asset: Asset | null;
  readonly liability: Liability | null;
  /** In the holding's currency: a value, or the amount owed (positive). Null when not known on the date. */
  readonly amount: number | null;
  /** In the reporting currency; null when the amount or an exchange rate is missing. */
  readonly converted: number | null;
  /** The date the value belongs to. */
  readonly valueDate: LocalDate | null;
  readonly basis: ValueBasis;
  /** "Value source": where the figure came from. */
  readonly source: string;
  /** "Verification status" in plain words. */
  readonly verification: string;
  /** Older than is normal for its kind (the date is shown; it isn't missing). */
  readonly stale: boolean;
  /** A specific, actionable note (missing rate, no exchange rate, first value later…). */
  readonly note: string | null;
  /** Counted as currently accessible cash (§9.3). */
  readonly accessible: boolean;
  /** For a debt: the property it is secured on. */
  readonly propertyId: string | null;
}

export interface PropertyEquity {
  readonly property: HoldingValue;
  readonly mortgages: readonly HoldingValue[];
  /** Full value less all linked mortgages, or null when it can't be confirmed. */
  readonly equity: number | null;
  /** Loan-to-value, e.g. "62.5%", or null. */
  readonly ltv: string | null;
  readonly note: string | null;
}

export interface EarmarkUse {
  readonly earmark: Earmark;
  /** In the reporting currency, or null without a rate. */
  readonly converted: number | null;
  /** Deducted from accessible cash. */
  readonly counted: boolean;
  readonly reason: string | null;
}

export interface CashMeasures {
  /** Currently accessible cash (reporting currency), from the accounts with a value. */
  readonly accessible: number;
  /** Cash already set aside within accessible cash. */
  readonly setAside: number;
  /** Accessible cash not yet set aside, or null when set-aside exceeds it (see shortfall). */
  readonly uncommitted: number | null;
  /** How much more is set aside than is held, or null. */
  readonly shortfall: number | null;
  /** Accessible accounts without a value on the date (so the figures are partial). */
  readonly missing: readonly string[];
  readonly earmarks: readonly EarmarkUse[];
  readonly notes: readonly string[];
}

export interface Position {
  readonly asOf: LocalDate;
  readonly currency: CurrencyCode;
  readonly items: readonly HoldingValue[];
  readonly totalAssets: number;
  readonly totalLiabilities: number;
  /** Recorded assets less recorded liabilities. */
  readonly netWorth: number;
  /** Every holding has a value and a conversion: net worth is complete. */
  readonly complete: boolean;
  /** Each holding left out of the totals, with its reason. */
  readonly exclusions: readonly { readonly name: string; readonly reason: string }[];
  readonly pensions: number;
  readonly property: readonly PropertyEquity[];
  readonly cash: CashMeasures;
}

export interface PositionContext {
  readonly reconciliations: readonly StatementReconciliation[];
  readonly today: LocalDate;
  /** Payments seen for each debt (by liability id) and how far the paying account's statements reach. */
  readonly payments?: ReadonlyMap<string, { readonly seen: readonly PaymentSeen[]; readonly coverUntil: LocalDate | null }>;
}

const STALE_DAYS: Record<HoldingGroup, number> = {
  cash: 45,
  "savings-restricted": 100,
  investments: 100,
  pensions: 400,
  property: 400,
  "other-assets": 400,
  mortgages: 100,
  cards: 45,
  loans: 100,
  "other-debts": 400,
};

function daysBetweenDates(a: LocalDate, b: LocalDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function assetGroup(asset: Pick<Asset, "type" | "access">): HoldingGroup {
  switch (asset.type) {
    case "current":
    case "easy-access":
    case "cash-isa":
      return asset.access === "notice" || asset.access === "fixed-term" || asset.access === "locked" ? "savings-restricted" : "cash";
    case "notice":
    case "fixed-term":
    case "lifetime-isa":
      return "savings-restricted";
    case "stocks-isa":
    case "general-investment":
    case "funds-shares-bonds":
      return "investments";
    case "pension":
      return "pensions";
    case "property":
      return "property";
    default:
      return "other-assets";
  }
}

function debtGroup(type: Liability["type"]): HoldingGroup {
  if (type === "mortgage" || type === "secured-loan") return "mortgages";
  if (type === "credit-card") return "cards";
  if (type === "personal-loan" || type === "car-finance" || type === "student-loan" || type === "overdraft" || type === "family-loan") return "loans";
  return "other-debts";
}

/** Accessible cash: current accounts and savings the owner can use now (access not stated counts, with a note). */
function isAccessible(group: HoldingGroup, asset: Asset | null): boolean {
  if (group !== "cash") return false;
  return asset === null || asset.access === "instant" || asset.access === "unknown";
}

interface Found {
  readonly amount: number | null;
  readonly date: LocalDate | null;
  readonly basis: ValueBasis;
  readonly source: string;
  readonly verification: string;
  readonly note: string | null;
}

const MISSING = (date: LocalDate, firstLater: LocalDate | null): Found => ({
  amount: null,
  date: null,
  basis: "missing",
  source: "None",
  verification: "No value recorded on or before this date",
  note: firstLater ? `No value was recorded on or before ${formatUkDate(date)}; the first recorded value is on ${formatUkDate(firstLater)}.` : `No value recorded on or before ${formatUkDate(date)}.`,
});

/**
 * A statement account's balance at the end of `date` (§9.4), in the
 * account's own convention (owed for cards and loans).
 */
export function statementBalance(doc: WorkspaceDocument, reconciliations: readonly StatementReconciliation[], account: Account, date: LocalDate): Found {
  const owed = holdingTypeForAccount(account.type).side === "debt";
  const own = reconciliations.filter((r) => r.statement.accountId === account.id && r.period.from && r.period.to);
  // Printed balances on or before the date: closings at their end, openings the day before their start.
  type Anchor = { date: LocalDate; amount: number; file: string; reconciled: boolean; printedOn: "closing" | "opening" };
  const anchors: Anchor[] = [];
  for (const r of own) {
    const reconciled = r.status === "reconciled";
    if (r.statement.reported.closingBalance !== null) anchors.push({ date: r.period.to as LocalDate, amount: r.statement.reported.closingBalance, file: r.statement.fileName, reconciled, printedOn: "closing" });
    if (r.statement.reported.openingBalance !== null) anchors.push({ date: addDays(r.period.from as LocalDate, -1), amount: r.statement.reported.openingBalance, file: r.statement.fileName, reconciled, printedOn: "opening" });
  }
  const exact = anchors.filter((a) => a.date === date).sort((a, b) => Number(b.reconciled) - Number(a.reconciled))[0];
  if (exact) {
    return {
      amount: exact.amount,
      date,
      basis: exact.reconciled ? "printed" : "printed-unchecked",
      source: `${exact.printedOn === "closing" ? "Closing" : "Opening"} balance printed on ${exact.file}`,
      verification: exact.reconciled ? "Matches statement" : "As printed — difference to check",
      note: null,
    };
  }
  const before = anchors.filter((a) => a.date < date).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : Number(b.reconciled) - Number(a.reconciled)))[0];
  if (!before) {
    const later = anchors.filter((a) => a.date > date).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
    return MISSING(date, later?.date ?? null);
  }
  const range = { from: addDays(before.date, 1), to: date };
  const coverage = periodCoverage(doc, range, reconciliations).find((c) => c.account.id === account.id);
  if (coverage?.status === "complete") {
    let amount = before.amount;
    let rows = 0;
    for (const t of doc.transactions) {
      if (t.accountId !== account.id || t.duplicateOf !== null) continue;
      const posted = t.postedDate ?? t.date;
      if (posted <= before.date || posted > date) continue;
      amount += owed ? -t.amount : t.amount;
      rows += 1;
    }
    return {
      amount,
      date,
      basis: "calculated",
      source: `Calculated: the balance printed for ${formatUkDate(before.date)} on ${before.file}, plus ${rows} posted transaction${rows === 1 ? "" : "s"} to ${formatUkDate(date)} (statements cover every day)`,
      verification: "Calculated estimate",
      note: null,
    };
  }
  return {
    amount: before.amount,
    date: before.date,
    basis: "latest-known",
    source: `Latest printed balance, from ${before.file}`,
    verification: "Earlier balance — not exact for this date",
    note: `Statements don't cover ${coverage?.missing.map((m) => `${formatUkDate(m.from)} to ${formatUkDate(m.to)}`).join(", ") || `every day from ${formatUkDate(range.from)} to ${formatUkDate(date)}`}, so this is the balance on ${formatUkDate(before.date)}, not on ${formatUkDate(date)}.`,
  };
}

function observedValue(observations: readonly Valuation[], date: LocalDate): Found {
  const prior = observations.filter((v) => v.date <= date);
  const latest = prior.at(-1);
  if (!latest) return MISSING(date, observations.find((v) => v.date > date)?.date ?? null);
  return {
    amount: latest.amount,
    date: latest.date,
    basis: latest.date === date ? "observed" : "latest-known",
    source: `${VALUATION_SOURCE_LABELS[latest.source]}${latest.note ? ` (${latest.note})` : ""}`,
    verification: latest.source === "lender" || latest.source === "provider" ? `${latest.source === "lender" ? "From your lender" : "From the provider"}, ${formatUkDate(latest.date)}` : latest.source === "valuer" ? `From a valuer, ${formatUkDate(latest.date)}` : `Entered by you, ${formatUkDate(latest.date)}`,
    note: null,
  };
}

function convert(doc: WorkspaceDocument, minor: number, from: CurrencyCode, to: CurrencyCode, date: LocalDate): number | null {
  if (from === to) return minor;
  const rate = rateFor(doc, from, to, date);
  if (!rate) return null;
  const magnitude = convertAtRate(Math.abs(minor), from, to, rate);
  return minor < 0 ? -magnitude : magnitude;
}

const live = (h: { openedOn: LocalDate | null; closedOn: LocalDate | null; status: string }, date: LocalDate) => !(h.openedOn && h.openedOn > date) && !(h.closedOn && h.closedOn < date);

export function positionAt(doc: WorkspaceDocument, asOf: LocalDate, context: PositionContext): Position {
  const currency = doc.household.reportingCurrency;
  const items: HoldingValue[] = [];
  const byAccount = new Map<string, Asset | Liability>([...doc.assets, ...doc.liabilities].filter((h) => h.accountId).map((h) => [h.accountId as string, h]));

  const push = (base: Omit<HoldingValue, "converted" | "stale" | "note"> & { note: string | null }) => {
    let converted: number | null = null;
    let note = base.note;
    if (base.amount !== null) {
      converted = convert(doc, base.amount, base.currency, currency, base.valueDate ?? asOf);
      if (converted === null) note = [note, `No exchange rate from ${base.currency} to ${currency}: add one on Reconciliation → Exchange rates`].filter(Boolean).join(" ");
    }
    const stale = base.valueDate !== null && daysBetweenDates(base.valueDate, asOf) > STALE_DAYS[base.group];
    items.push({ ...base, converted, stale, note });
  };

  // Statement accounts (with or without details).
  for (const account of doc.accounts) {
    if (!account.inHousehold) continue;
    if (account.openedOn && account.openedOn > asOf) continue;
    if (account.closedOn && account.closedOn < asOf) continue;
    const holding = byAccount.get(account.id) ?? null;
    if (holding && !holding.inHousehold) continue;
    const asset = holding && "access" in holding ? holding : null;
    const liability = holding && "terms" in holding ? holding : null;
    const kind = holdingTypeForAccount(account.type);
    const side = liability || (!asset && kind.side === "debt") ? "debt" : "asset";
    const group = asset ? assetGroup(asset) : liability ? debtGroup(liability.type) : kind.side === "asset" ? assetGroup({ type: kind.type, access: account.type === "savings" ? "unknown" : "instant" }) : debtGroup(kind.type);
    let found = statementBalance(doc, context.reconciliations, account, asOf);
    // A dated observation of the same account (e.g. a pension valuation) is used when it is later than the statement figure.
    if (holding) {
      const obs = observedValue(effectiveValuations(doc, holding.id), asOf);
      if (obs.amount !== null && (found.amount === null || (found.basis === "latest-known" && (obs.date as string) > (found.date as string)))) found = obs;
    }
    const typeLabel = asset ? ASSET_TYPE_LABELS[asset.type] : liability ? DEBT_TYPE_LABELS[liability.type] : kind.side === "asset" ? ASSET_TYPE_LABELS[kind.type] : DEBT_TYPE_LABELS[kind.type];
    const accessible = side === "asset" && isAccessible(group, asset);
    const accessNote = accessible && (asset === null ? account.type === "savings" : asset.access === "unknown") ? "Access not stated: counted as cash you can use now. Change it in Edit details if not." : null;
    push({
      key: holding?.id ?? account.id,
      side,
      name: holding?.nickname ?? accountLabel(account),
      typeLabel,
      group,
      currency: account.currency,
      account,
      asset,
      liability,
      amount: found.amount === null ? null : side === "asset" ? found.amount : found.amount,
      valueDate: found.date,
      basis: found.basis,
      source: found.source,
      verification: found.verification,
      note: [found.note, accessNote].filter(Boolean).join(" ") || null,
      accessible,
      propertyId: liability?.propertyId ?? null,
    });
  }

  // Assets and debts with no statements.
  for (const asset of doc.assets) {
    if (asset.accountId !== null || !asset.inHousehold || !live(asset, asOf)) continue;
    const found = observedValue(effectiveValuations(doc, asset.id), asOf);
    const group = assetGroup(asset);
    push({
      key: asset.id,
      side: "asset",
      name: asset.nickname,
      typeLabel: ASSET_TYPE_LABELS[asset.type],
      group,
      currency: asset.currency,
      account: null,
      asset,
      liability: null,
      amount: found.amount,
      valueDate: found.date,
      basis: found.basis,
      source: found.source,
      verification: found.verification,
      note: found.note ?? (asset.type === "property" && found.date && found.date < asOf ? `Last valued on ${formatUkDate(found.date)}; carried forward, not a current market appraisal.` : null),
      accessible: isAccessible(group, asset),
      propertyId: null,
    });
  }
  for (const debt of doc.liabilities) {
    if (debt.accountId !== null || !debt.inHousehold || !live(debt, asOf)) continue;
    const observations = effectiveValuations(doc, debt.id);
    let found = observedValue(observations, asOf);
    if (found.amount !== null && found.date !== asOf && debt.terms) {
      const pay = context.payments?.get(debt.id);
      const est = estimatedBalance(debt, observations, asOf, { today: context.today, payments: pay?.seen ?? [], paymentsCoverUntil: pay?.coverUntil ?? null });
      if (est.amount !== null) {
        found = {
          amount: est.amount,
          date: asOf,
          basis: "estimate",
          source: `Estimated from the balance on ${formatUkDate(est.from.date)} (${VALUATION_SOURCE_LABELS[est.from.source].toLowerCase()}), payments and rates`,
          verification: "Calculated estimate",
          note: null,
        };
      } else {
        found = { ...found, note: `${est.reason} Showing the balance on ${formatUkDate(est.from?.date ?? asOf)}.` };
      }
    }
    push({
      key: debt.id,
      side: "debt",
      name: debt.nickname,
      typeLabel: DEBT_TYPE_LABELS[debt.type],
      group: debtGroup(debt.type),
      currency: debt.currency,
      account: null,
      asset: null,
      liability: debt,
      amount: found.amount,
      valueDate: found.date,
      basis: found.basis,
      source: found.source,
      verification: found.verification,
      note: found.note,
      accessible: false,
      propertyId: debt.propertyId,
    });
  }

  // Totals, with specific exclusions.
  const exclusions: { name: string; reason: string }[] = [];
  let totalAssets = 0;
  let totalLiabilities = 0;
  let pensions = 0;
  for (const i of items) {
    if (i.converted === null) {
      exclusions.push({ name: i.name, reason: i.amount === null ? i.verification : `No exchange rate from ${i.currency} to ${currency}` });
      continue;
    }
    if (i.side === "asset") {
      // An overdrawn current account is a negative asset here, not a debt: it is still that account's balance.
      totalAssets += i.converted;
      if (i.group === "pensions") pensions += i.converted;
    } else totalLiabilities += i.converted;
  }

  // Property equity and loan-to-value.
  const property: PropertyEquity[] = items
    .filter((i) => i.group === "property" && i.asset)
    .map((p) => {
      const mortgages = items.filter((i) => i.side === "debt" && i.propertyId === p.key);
      const asset = p.asset as Asset;
      let note: string | null = null;
      let equity: number | null = null;
      let ltv: string | null = null;
      if (p.converted === null) note = "No value for the property on this date.";
      else if (mortgages.length === 0 && !asset.noMortgage) note = "No mortgage recorded and not confirmed as mortgage-free: equity can't be confirmed. Add the mortgage or confirm there is none.";
      else if (mortgages.some((m) => m.converted === null)) note = "A mortgage on this property has no balance on this date.";
      else {
        const owed = mortgages.reduce((n, m) => n + (m.converted as number), 0);
        equity = p.converted - owed;
        ltv = p.converted > 0 ? `${((owed * 100) / p.converted).toFixed(1)}%` : null;
        if (mortgages.some((m) => m.valueDate !== p.valueDate)) note = `Property valued on ${p.valueDate ? formatUkDate(p.valueDate) : "an unknown date"}; ${mortgages.map((m) => `${m.name} balance ${m.basis === "estimate" ? "estimated" : "dated"} ${m.valueDate ? formatUkDate(m.valueDate) : "unknown"}`).join("; ")}.`;
      }
      return { property: p, mortgages, equity, ltv, note };
    });

  return {
    asOf,
    currency,
    items,
    totalAssets,
    totalLiabilities,
    netWorth: totalAssets - totalLiabilities,
    complete: exclusions.length === 0,
    exclusions,
    pensions,
    property,
    cash: cashMeasures(doc, items, asOf, currency),
  };
}

function cashMeasures(doc: WorkspaceDocument, items: readonly HoldingValue[], asOf: LocalDate, currency: CurrencyCode): CashMeasures {
  const accessibleItems = items.filter((i) => i.accessible);
  const accessible = accessibleItems.reduce((n, i) => n + (i.converted ?? 0), 0);
  const missing = accessibleItems.filter((i) => i.converted === null).map((i) => i.name);
  const notes: string[] = [];
  const byAccountId = new Map(accessibleItems.filter((i) => i.account).map((i) => [i.account?.id as string, i]));
  const uses: EarmarkUse[] = [];
  let setAside = 0;
  const perAccount = new Map<string, number>();
  for (const e of earmarksAt(doc, asOf)) {
    const converted = convert(doc, e.amount, e.currency, currency, asOf);
    if (e.accountId !== null) {
      const holder = byAccountId.get(e.accountId);
      if (!holder) {
        const account = doc.accounts.find((a) => a.id === e.accountId);
        uses.push({ earmark: e, converted, counted: false, reason: `Held in ${account ? account.nickname : "an account"}, which isn't cash you can use now: shown separately, not deducted` });
        continue;
      }
      if (holder.converted === null) {
        uses.push({ earmark: e, converted, counted: false, reason: `${holder.name} has no balance on this date, so the amount set aside in it can't be checked` });
        continue;
      }
    }
    if (converted === null) {
      uses.push({ earmark: e, converted, counted: false, reason: `No exchange rate from ${e.currency} to ${currency}` });
      notes.push(`Money set aside in ${e.currency} isn't deducted: no exchange rate to ${currency}. Uncommitted cash may be overstated.`);
      continue;
    }
    setAside += converted;
    if (e.accountId) perAccount.set(e.accountId, (perAccount.get(e.accountId) ?? 0) + converted);
    uses.push({ earmark: e, converted, counted: true, reason: null });
  }
  for (const [accountId, amount] of perAccount) {
    const holder = byAccountId.get(accountId);
    if (holder?.converted !== null && holder?.converted !== undefined && amount > holder.converted) notes.push(`More is set aside in ${holder.name} than it holds on this date.`);
  }
  if (missing.length) notes.push(`Partial: no balance on this date for ${missing.join(", ")}.`);
  const left = accessible - setAside;
  return { accessible, setAside, uncommitted: left >= 0 ? left : null, shortfall: left < 0 ? -left : null, missing, earmarks: uses, notes };
}

// ── Change between two dates (§9.4) ─────────────────────────────────────────

export interface PositionChange {
  readonly opening: Position;
  readonly closing: Position;
  /** Full change in net worth, only when both positions are complete over the same holdings. */
  readonly change: number | null;
  /** Change over the holdings with a value on both dates (like for like), and which holdings that is. */
  readonly likeForLike: { readonly change: number; readonly holdings: readonly string[] };
  /** Change by kind of holding, over the like-for-like holdings. */
  readonly drivers: readonly { readonly label: string; readonly amount: number }[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly excluded: readonly string[];
  readonly reason: string | null;
}

const DRIVER_LABELS: Record<HoldingGroup, string> = {
  cash: "Cash and savings you can use",
  "savings-restricted": "Savings with notice or a fixed term",
  investments: "Investments (contributions and returns together)",
  pensions: "Pensions (contributions and returns together)",
  property: "Property value changed",
  "other-assets": "Other assets",
  mortgages: "Mortgage paid down (or increased)",
  cards: "Credit card balances",
  loans: "Loans paid down (or increased)",
  "other-debts": "Other debts",
};

export function positionChange(doc: WorkspaceDocument, from: LocalDate, to: LocalDate, context: PositionContext): PositionChange {
  const opening = positionAt(doc, addDays(from, -1), context);
  const closing = positionAt(doc, to, context);
  const o = new Map(opening.items.map((i) => [i.key, i]));
  const c = new Map(closing.items.map((i) => [i.key, i]));
  const both = [...c.values()].filter((i) => i.converted !== null && o.get(i.key)?.converted != null);
  const added = [...c.values()].filter((i) => !o.has(i.key)).map((i) => i.name);
  const removed = [...o.values()].filter((i) => !c.has(i.key)).map((i) => i.name);
  const excluded = [...c.values()].filter((i) => o.has(i.key) && (i.converted === null || o.get(i.key)?.converted == null)).map((i) => i.name);
  const firstValued = [...c.values()].filter((i) => i.amount !== null && o.get(i.key)?.amount === null).map((i) => i.name);
  const drivers = new Map<HoldingGroup, number>();
  let like = 0;
  for (const i of both) {
    const before = o.get(i.key)?.converted as number;
    const delta = i.side === "asset" ? (i.converted as number) - before : before - (i.converted as number);
    like += delta;
    drivers.set(i.group, (drivers.get(i.group) ?? 0) + delta);
  }
  const comparable = opening.complete && closing.complete && added.length === 0 && removed.length === 0;
  return {
    opening,
    closing,
    change: comparable ? closing.netWorth - opening.netWorth : null,
    likeForLike: { change: like, holdings: both.map((i) => i.name) },
    drivers: [...drivers.entries()].filter(([, v]) => v !== 0).map(([g, v]) => ({ label: DRIVER_LABELS[g], amount: v })),
    added,
    removed,
    excluded,
    reason: comparable
      ? null
      : [
          !opening.complete || !closing.complete ? "Some holdings have no value on one of the dates" : null,
          firstValued.length ? `First valued during the period: ${firstValued.join(", ")} (a first recorded value isn't a gain)` : null,
          added.length ? `New since the start: ${added.join(", ")} (a first recorded value isn't a gain)` : null,
          removed.length ? `No longer held: ${removed.join(", ")}` : null,
        ]
          .filter(Boolean)
          .join(". ") + ". The like-for-like change covers only holdings valued on both dates.",
  };
}
