/**
 * Assets and debts (PRD §9.1, §10.1): add, edit details, update a value or
 * balance, correct a dated observation, and the combined "property and
 * mortgage" entry. Statement accounts are already holdings: their details
 * (access, rates, terms) live in an asset or debt record linked to the
 * account, and their balances keep coming from statements, so nothing is
 * counted twice. Every value is a dated observation; history is never
 * overwritten, and a correction is a new observation naming the old one.
 */
import type { LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { isCurrencyCode, type CurrencyCode } from "../money";
import { appendAudit, cleanNickname } from "../workspace/document";
import {
  ACCESS_LEVELS,
  ASSET_TYPES,
  DEBT_TYPES,
  MAX_ASSETS,
  MAX_DEBT_EVENTS,
  MAX_INVESTMENT_LINES,
  MAX_LIABILITIES,
  MAX_RATE_PERIODS,
  MAX_VALUATIONS,
  PERCENT_TEXT,
  PROVIDER_MAX_LENGTH,
  type Access,
  type AccountType,
  type AllocationSlice,
  type Asset,
  type AssetClass,
  type AssetType,
  type DebtEvent,
  type DebtEventKind,
  type DebtTerms,
  type DebtType,
  type HoldingStatus,
  type InvestmentLine,
  type Liability,
  type RateKind,
  type RatePeriod,
  type RateSource,
  type Valuation,
  type ValuationSource,
  type WorkspaceDocument,
} from "../workspace/schema";

export type HoldingId = Id<"asset"> | Id<"liability">;

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  current: "Current account",
  "easy-access": "Easy-access savings",
  notice: "Notice savings",
  "fixed-term": "Fixed-term savings or bond",
  "cash-isa": "Cash ISA",
  "lifetime-isa": "Lifetime ISA",
  "stocks-isa": "Stocks & Shares ISA",
  "general-investment": "General investment account",
  "funds-shares-bonds": "Funds, shares or bonds held directly",
  pension: "Pension",
  property: "Property",
  vehicle: "Vehicle",
  business: "Business interest",
  "other-asset": "Other asset",
};

export const DEBT_TYPE_LABELS: Record<DebtType, string> = {
  mortgage: "Mortgage",
  "secured-loan": "Secured loan",
  "personal-loan": "Personal loan",
  "car-finance": "Car finance",
  "credit-card": "Credit card",
  overdraft: "Overdraft",
  "student-loan": "Student loan",
  "family-loan": "Loan from family or friends",
  "other-debt": "Other debt",
};

export const ACCESS_LABELS: Record<Access, string> = {
  instant: "Can use now",
  notice: "Notice needed",
  "fixed-term": "Locked until a date",
  locked: "Locked (e.g. pension, property)",
  unknown: "Not stated",
};

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  cash: "Cash",
  bonds: "Bonds",
  "uk-shares": "UK shares",
  "global-shares": "Global shares",
  "property-funds": "Property funds",
  "multi-asset": "Multi-asset",
  other: "Other",
};

export const VALUATION_SOURCE_LABELS: Record<ValuationSource, string> = {
  owner: "Entered by you",
  lender: "From your lender",
  provider: "From the provider",
  valuer: "From a valuer or estate agent",
  workbook: "From your valuation workbook",
};

/** The default access for a type, used until the owner says otherwise. */
export function defaultAccess(type: AssetType): Access {
  switch (type) {
    case "current":
    case "easy-access":
      return "instant";
    case "notice":
      return "notice";
    case "fixed-term":
      return "fixed-term";
    case "pension":
    case "property":
    case "lifetime-isa":
      return "locked";
    default:
      return "unknown";
  }
}

/** The asset or debt type a statement account starts as. */
export function holdingTypeForAccount(type: AccountType): { side: "asset"; type: AssetType } | { side: "debt"; type: DebtType } {
  switch (type) {
    case "current":
      return { side: "asset", type: "current" };
    case "savings":
      return { side: "asset", type: "easy-access" };
    case "investment":
      return { side: "asset", type: "general-investment" };
    case "pension":
      return { side: "asset", type: "pension" };
    case "credit-card":
      return { side: "debt", type: "credit-card" };
    case "loan":
      return { side: "debt", type: "personal-loan" };
    case "mortgage":
      return { side: "debt", type: "mortgage" };
    default:
      return { side: "asset", type: "other-asset" };
  }
}

const iso = (now: Date) => now.toISOString() as Asset["createdAt"];

// ── Inputs ──────────────────────────────────────────────────────────────────

interface CommonInput {
  readonly nickname: string;
  readonly provider: string;
  readonly currency: string;
  readonly ownerIds: readonly Id<"person">[];
  readonly accountId: Id<"account"> | null;
  readonly inHousehold: boolean;
  readonly status: HoldingStatus;
  readonly openedOn: LocalDate | null;
  readonly closedOn: LocalDate | null;
}

export interface AssetInput extends CommonInput {
  readonly type: AssetType;
  readonly access: Access;
  readonly accessNote: string;
  readonly allocation: readonly AllocationSlice[];
  readonly noMortgage: boolean;
}

export interface DebtInput extends CommonInput {
  readonly type: DebtType;
  readonly propertyId: Id<"asset"> | null;
  readonly terms: DebtTermsInput | null;
}

/** Terms as the owner enters them; rate periods and events are kept separately. */
export interface DebtTermsInput {
  readonly repayment: DebtTerms["repayment"];
  readonly interestOnlyPart: number | null;
  readonly instalment: number | null;
  readonly paymentDay: number | null;
  readonly firstPaymentDate: LocalDate | null;
  readonly maturityDate: LocalDate | null;
  readonly interestMethod: DebtTerms["interestMethod"];
  readonly overpaymentAllowance: string | null;
  readonly earlyRepaymentCharge: string | null;
  readonly earlyRepaymentUntil: LocalDate | null;
  readonly paymentSeriesId: Id<"recurring"> | null;
}

export interface ValueInput {
  readonly date: LocalDate;
  /** Minor units, not negative: a value, or the amount owed. */
  readonly amount: number;
  readonly source: ValuationSource;
  readonly note: string;
}

function provider(text: string): string | null {
  const p = text.normalize("NFC").replace(/\s+/g, " ").trim();
  if (p.length > PROVIDER_MAX_LENGTH) throw new ChangeError(`Keep the provider to ${PROVIDER_MAX_LENGTH} characters.`);
  return p === "" ? null : p;
}

function nickname(text: string): string {
  try {
    return cleanNickname(text);
  } catch {
    throw new ChangeError("Enter a short name for it (up to 80 characters).");
  }
}

function note(text: string, what = "note"): string {
  const n = text.normalize("NFC").replace(/\s+/g, " ").trim();
  if (n.length > 200) throw new ChangeError(`Keep the ${what} to 200 characters.`);
  if (/\d{6,}/.test(n)) throw new ChangeError(`Don't put account or phone numbers in the ${what}.`);
  return n;
}

function common(doc: WorkspaceDocument, input: CommonInput, self: HoldingId | null) {
  if (!isCurrencyCode(input.currency)) throw new ChangeError("Choose the currency.");
  const persons = new Set(doc.persons.map((p) => p.id as string));
  if (input.ownerIds.some((p) => !persons.has(p))) throw new ChangeError("One of the owners no longer exists.");
  if (new Set(input.ownerIds).size !== input.ownerIds.length) throw new ChangeError("An owner is listed twice.");
  if (input.openedOn && input.closedOn && input.closedOn < input.openedOn) throw new ChangeError("The closing date is before the opening date.");
  if (input.accountId !== null) {
    const account = doc.accounts.find((a) => a.id === input.accountId);
    if (!account) throw new ChangeError("That statement account no longer exists.");
    if (account.currency !== input.currency) throw new ChangeError(`The linked account is in ${account.currency}.`);
    const other = [...doc.assets, ...doc.liabilities].find((h) => h.accountId === input.accountId && h.id !== self);
    if (other) throw new ChangeError(`That account is already "${other.nickname}". Edit that one instead of adding it twice.`);
  }
  return {
    nickname: nickname(input.nickname),
    provider: provider(input.provider),
    currency: input.currency as CurrencyCode,
    ownerIds: [...input.ownerIds],
    accountId: input.accountId,
    inHousehold: input.inHousehold,
    status: input.status,
    openedOn: input.openedOn,
    closedOn: input.closedOn,
  };
}

function checkAllocation(slices: readonly AllocationSlice[]): AllocationSlice[] {
  const kept = slices.filter((s) => s.percent !== 0);
  if (kept.some((s) => !Number.isInteger(s.percent) || s.percent < 0 || s.percent > 100)) throw new ChangeError("Use whole percentages from 0 to 100.");
  if (new Set(kept.map((s) => s.assetClass)).size !== kept.length) throw new ChangeError("Each kind of investment appears once.");
  if (kept.length > 0 && kept.reduce((n, s) => n + s.percent, 0) !== 100) throw new ChangeError("The split must add up to 100%.");
  return kept.map((s) => ({ assetClass: s.assetClass, percent: s.percent }));
}

function checkAsset(doc: WorkspaceDocument, input: AssetInput, self: Id<"asset"> | null) {
  if (!ASSET_TYPES.includes(input.type)) throw new ChangeError("Choose what kind of asset it is.");
  if (!ACCESS_LEVELS.includes(input.access)) throw new ChangeError("Choose how soon the money can be used.");
  if (input.noMortgage && input.type !== "property") throw new ChangeError("Only a property can be marked as having no mortgage.");
  if (input.noMortgage && self && doc.liabilities.some((l) => l.propertyId === self)) throw new ChangeError("This property has a mortgage recorded. Remove the link first.");
  if (self && input.type !== "property" && doc.liabilities.some((l) => l.propertyId === self)) throw new ChangeError("A mortgage is secured on this property, so it must stay a property.");
  if (self && input.type !== "pension" && (doc.pensionPots.some((p) => p.assetId === self) || doc.pensionIncomes.some((p) => p.assetId === self) || doc.jobs.some((j) => j.pension.assetId === self))) throw new ChangeError("Pay & retirement uses this pension, so it must stay a pension. Unlink it there first.");
  if (input.accountId) {
    const account = doc.accounts.find((a) => a.id === input.accountId);
    if (account && holdingTypeForAccount(account.type).side === "debt") throw new ChangeError("That account is a debt, not an asset.");
  }
  return { ...common(doc, input, self), type: input.type, access: input.access, accessNote: note(input.accessNote, "access note"), allocation: checkAllocation(input.allocation), noMortgage: input.noMortgage };
}

function percentOrNull(value: string | null, what: string): string | null {
  if (value === null || value.trim() === "") return null;
  const v = value.trim();
  if (!PERCENT_TEXT.test(v)) throw new ChangeError(`Enter the ${what} as a percentage such as 4.29.`);
  return v;
}

function checkTerms(doc: WorkspaceDocument, terms: DebtTermsInput, existing: DebtTerms | null, self: Id<"liability"> | null): DebtTerms {
  if ((terms.repayment === "mixed") !== (terms.interestOnlyPart !== null)) throw new ChangeError(terms.repayment === "mixed" ? "Enter how much of the balance is interest-only." : "The interest-only part applies to a part-and-part mortgage only.");
  if (terms.interestOnlyPart !== null && (!Number.isInteger(terms.interestOnlyPart) || terms.interestOnlyPart <= 0)) throw new ChangeError("Enter the interest-only part as a positive amount.");
  if (terms.instalment !== null && (!Number.isInteger(terms.instalment) || terms.instalment <= 0)) throw new ChangeError("Enter the monthly payment as a positive amount.");
  if (terms.paymentDay !== null && (!Number.isInteger(terms.paymentDay) || terms.paymentDay < 1 || terms.paymentDay > 31)) throw new ChangeError("The payment day is a day of the month, 1 to 31.");
  if (terms.firstPaymentDate && terms.maturityDate && terms.maturityDate < terms.firstPaymentDate) throw new ChangeError("The end date is before the first payment.");
  if (terms.paymentSeriesId !== null) {
    if (!doc.recurring.some((r) => r.id === terms.paymentSeriesId)) throw new ChangeError("That regular payment no longer exists.");
    const other = doc.liabilities.find((l) => l.id !== self && l.terms?.paymentSeriesId === terms.paymentSeriesId);
    if (other) throw new ChangeError(`That regular payment already pays "${other.nickname}". One payment can't pay two debts.`);
  }
  return {
    repayment: terms.repayment,
    interestOnlyPart: terms.interestOnlyPart,
    instalment: terms.instalment,
    paymentDay: terms.paymentDay,
    firstPaymentDate: terms.firstPaymentDate,
    maturityDate: terms.maturityDate,
    interestMethod: terms.interestMethod,
    ratePeriods: existing?.ratePeriods ?? [],
    overpaymentAllowance: percentOrNull(terms.overpaymentAllowance, "overpayment allowance"),
    earlyRepaymentCharge: percentOrNull(terms.earlyRepaymentCharge, "early repayment charge"),
    earlyRepaymentUntil: terms.earlyRepaymentUntil,
    events: existing?.events ?? [],
    paymentSeriesId: terms.paymentSeriesId,
  };
}

function checkDebt(doc: WorkspaceDocument, input: DebtInput, self: Id<"liability"> | null, existing: Liability | null, pendingProperties: readonly Asset[] = []) {
  if (!DEBT_TYPES.includes(input.type)) throw new ChangeError("Choose what kind of debt it is.");
  if (input.propertyId !== null) {
    const property = [...doc.assets, ...pendingProperties].find((a) => a.id === input.propertyId);
    if (!property || property.type !== "property") throw new ChangeError("Choose the property this is secured on.");
    if (property.noMortgage) throw new ChangeError(`"${property.nickname}" is marked as having no mortgage. Change that first.`);
  }
  if (input.accountId) {
    const account = doc.accounts.find((a) => a.id === input.accountId);
    if (account && holdingTypeForAccount(account.type).side === "asset" && account.type !== "other" && account.type !== "unknown") throw new ChangeError("That account is an asset, not a debt.");
  }
  return { ...common(doc, input, self), type: input.type, propertyId: input.propertyId, terms: input.terms ? checkTerms(doc, input.terms, existing?.terms ?? null, self) : null };
}

// ── Values ──────────────────────────────────────────────────────────────────

/** Observations still in force: those no later observation corrects. */
export function effectiveValuations(doc: Pick<WorkspaceDocument, "valuations">, holdingId: HoldingId): Valuation[] {
  const corrected = new Set(doc.valuations.filter((v) => v.corrects !== null).map((v) => v.corrects as string));
  return doc.valuations.filter((v) => v.holdingId === holdingId && !corrected.has(v.id)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1));
}

function checkValue(input: ValueInput): ValueInput {
  if (!Number.isInteger(input.amount) || input.amount < 0) throw new ChangeError("Enter the amount as a number that isn't negative.");
  return { ...input, note: note(input.note) };
}

function newValuation(holdingId: HoldingId, input: ValueInput, corrects: Id<"valuation"> | null, now: Date): Valuation {
  return { id: newId("valuation"), holdingId, date: input.date, amount: input.amount, source: input.source, note: input.note, corrects, createdAt: iso(now) };
}

function holdingName(doc: WorkspaceDocument, id: HoldingId): string {
  const h = [...doc.assets, ...doc.liabilities].find((x) => x.id === id);
  if (!h) throw new ChangeError("That asset or debt no longer exists.");
  return h.nickname;
}

/** Update value / balance: a new dated observation; earlier ones are kept. */
export function recordValue(doc: WorkspaceDocument, holdingId: HoldingId, input: ValueInput, now: Date = new Date()): { doc: WorkspaceDocument; valuation: Valuation } {
  holdingName(doc, holdingId);
  const clean = checkValue(input);
  if (doc.valuations.length >= MAX_VALUATIONS) throw new ChangeError(`A workspace can hold up to ${MAX_VALUATIONS} values.`);
  if (effectiveValuations(doc, holdingId).some((v) => v.date === clean.date)) throw new ChangeError("There is already a value for that date. Use Correct to change it, so the history shows what changed.");
  const valuation = newValuation(holdingId, clean, null, now);
  return { doc: appendAudit({ ...doc, valuations: [...doc.valuations, valuation] }, "valuation.saved", "A dated value or balance recorded.", now), valuation };
}

/** Correct a dated observation: the original stays in the history, marked as corrected. */
export function correctValue(doc: WorkspaceDocument, valuationId: Id<"valuation">, input: ValueInput, now: Date = new Date()): { doc: WorkspaceDocument; valuation: Valuation } {
  const original = doc.valuations.find((v) => v.id === valuationId);
  if (!original) throw new ChangeError("That value no longer exists.");
  if (doc.valuations.some((v) => v.corrects === valuationId)) throw new ChangeError("That value was already corrected. Correct the newest one.");
  const clean = checkValue(input);
  if (effectiveValuations(doc, original.holdingId).some((v) => v.id !== valuationId && v.date === clean.date)) throw new ChangeError("There is already a value for that date.");
  const valuation = newValuation(original.holdingId, clean, valuationId, now);
  return { doc: appendAudit({ ...doc, valuations: [...doc.valuations, valuation] }, "valuation.corrected", "A dated value corrected; the original is kept in the history.", now), valuation };
}

// ── Assets and debts ───────────────────────────────────────────────────────

export function addAsset(doc: WorkspaceDocument, input: AssetInput, value: ValueInput | null = null, now: Date = new Date()): { doc: WorkspaceDocument; asset: Asset } {
  if (doc.assets.length >= MAX_ASSETS) throw new ChangeError(`Up to ${MAX_ASSETS} assets can be recorded.`);
  const asset: Asset = { id: newId("asset"), ...checkAsset(doc, input, null), rates: [], lines: [], createdAt: iso(now), updatedAt: iso(now) };
  let next = appendAudit({ ...doc, assets: [...doc.assets, asset] }, "holding.saved", "An asset added.", now);
  if (value) next = recordValue(next, asset.id, value, now).doc;
  return { doc: next, asset };
}

export function updateAsset(doc: WorkspaceDocument, id: Id<"asset">, input: AssetInput, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.assets.find((a) => a.id === id);
  if (!existing) throw new ChangeError("That asset no longer exists.");
  const clean = checkAsset(doc, input, id);
  return appendAudit({ ...doc, assets: doc.assets.map((a) => (a.id === id ? { ...a, ...clean, updatedAt: iso(now) } : a)) }, "holding.saved", "An asset's details changed.", now);
}

export function addDebt(doc: WorkspaceDocument, input: DebtInput, balance: ValueInput | null = null, now: Date = new Date()): { doc: WorkspaceDocument; liability: Liability } {
  if (doc.liabilities.length >= MAX_LIABILITIES) throw new ChangeError(`Up to ${MAX_LIABILITIES} debts can be recorded.`);
  const liability: Liability = { id: newId("liability"), ...checkDebt(doc, input, null, null), createdAt: iso(now), updatedAt: iso(now) };
  let next = appendAudit({ ...doc, liabilities: [...doc.liabilities, liability] }, "holding.saved", "A debt added.", now);
  if (balance) next = recordValue(next, liability.id, balance, now).doc;
  return { doc: next, liability };
}

export function updateDebt(doc: WorkspaceDocument, id: Id<"liability">, input: DebtInput, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.liabilities.find((l) => l.id === id);
  if (!existing) throw new ChangeError("That debt no longer exists.");
  const clean = checkDebt(doc, input, id, existing);
  return appendAudit({ ...doc, liabilities: doc.liabilities.map((l) => (l.id === id ? { ...l, ...clean, updatedAt: iso(now) } : l)) }, "holding.saved", "A debt's details changed.", now);
}

/** Remove an asset or debt and its value history (for one added by mistake). Mortgages on a removed property stay, unlinked. */
export function removeHolding(doc: WorkspaceDocument, id: HoldingId, now: Date = new Date()): WorkspaceDocument {
  holdingName(doc, id);
  const isAsset = doc.assets.some((a) => a.id === id);
  return appendAudit(
    {
      ...doc,
      assets: doc.assets.filter((a) => a.id !== id),
      liabilities: doc.liabilities.filter((l) => l.id !== id).map((l) => (isAsset && l.propertyId === id ? { ...l, propertyId: null, updatedAt: iso(now) } : l)),
      valuations: doc.valuations.filter((v) => v.holdingId !== id),
      // Pay and pension details that pointed at a removed pension stay, unlinked.
      jobs: doc.jobs.map((j) => (j.pension.assetId === id ? { ...j, pension: { ...j.pension, assetId: null }, updatedAt: iso(now) } : j)),
      pensionIncomes: doc.pensionIncomes.map((p) => (p.assetId === id ? { ...p, assetId: null, updatedAt: iso(now) } : p)),
      pensionPots: doc.pensionPots.filter((p) => p.assetId !== id),
    },
    "holding.removed",
    isAsset ? "An asset and its value history removed." : "A debt and its balance history removed.",
    now,
  );
}

// ── Property and mortgage together (§10.1) ─────────────────────────────────

export interface PropertyMortgageInput {
  readonly property: AssetInput;
  /** The full market value and its date (entered once). */
  readonly value: ValueInput | null;
  /** None, one or several mortgages, each with its balance and date. */
  readonly mortgages: readonly { readonly debt: Omit<DebtInput, "propertyId">; readonly balance: ValueInput | null }[];
}

/**
 * Add a property and its mortgages in one step, written together: either
 * everything is saved or nothing is. With no mortgage the owner must say so
 * (`property.noMortgage`); a missing mortgage is never taken as none.
 */
export function addPropertyWithMortgages(doc: WorkspaceDocument, input: PropertyMortgageInput, now: Date = new Date()): { doc: WorkspaceDocument; property: Asset; mortgages: Liability[] } {
  if (input.property.type !== "property") throw new ChangeError("Choose Property as the type.");
  if (input.mortgages.length > 0 && input.property.noMortgage) throw new ChangeError("You said there is no mortgage, but added one.");
  const added = addAsset(doc, input.property, input.value, now);
  let next = added.doc;
  const mortgages: Liability[] = [];
  for (const m of input.mortgages) {
    const debt = addDebt(next, { ...m.debt, propertyId: added.asset.id }, m.balance, now);
    next = debt.doc;
    mortgages.push(debt.liability);
  }
  return { doc: next, property: added.asset, mortgages };
}

/** "No mortgage" confirmed, or undone (§10.1: a property with no recorded mortgage is never assumed unencumbered). */
export function setNoMortgage(doc: WorkspaceDocument, propertyId: Id<"asset">, noMortgage: boolean, now: Date = new Date()): WorkspaceDocument {
  const property = doc.assets.find((a) => a.id === propertyId);
  if (!property || property.type !== "property") throw new ChangeError("That property no longer exists.");
  if (noMortgage && doc.liabilities.some((l) => l.propertyId === propertyId)) throw new ChangeError("A mortgage is recorded on this property.");
  return appendAudit({ ...doc, assets: doc.assets.map((a) => (a.id === propertyId ? { ...a, noMortgage, updatedAt: iso(now) } : a)) }, "holding.saved", noMortgage ? "A property confirmed as having no mortgage." : "A property's mortgage status reset.", now);
}

/**
 * Details for a statement account: the asset or debt record linked to it,
 * created with defaults the first time the owner edits it. Balances keep
 * coming from its statements.
 */
export function holdingForAccount(doc: WorkspaceDocument, accountId: Id<"account">, now: Date = new Date()): { doc: WorkspaceDocument; holding: Asset | Liability } {
  const existing = [...doc.assets, ...doc.liabilities].find((h) => h.accountId === accountId);
  if (existing) return { doc, holding: existing };
  const account = doc.accounts.find((a) => a.id === accountId);
  if (!account) throw new ChangeError("That statement account no longer exists.");
  const kind = holdingTypeForAccount(account.type);
  const base = {
    nickname: account.nickname,
    provider: account.provider ?? "",
    currency: account.currency,
    ownerIds: account.ownerIds,
    accountId: account.id,
    inHousehold: account.inHousehold,
    status: (account.status === "closed" ? "closed" : "active") as HoldingStatus,
    openedOn: account.openedOn,
    closedOn: account.closedOn,
  };
  if (kind.side === "asset") {
    const r = addAsset(doc, { ...base, type: kind.type, access: defaultAccess(kind.type), accessNote: "", allocation: [], noMortgage: false }, null, now);
    return { doc: r.doc, holding: r.asset };
  }
  const r = addDebt(doc, { ...base, type: kind.type, propertyId: null, terms: null }, null, now);
  return { doc: r.doc, holding: r.liability };
}

// ── Rates, loan events and investment lines ────────────────────────────────

export interface RateInput {
  readonly from: LocalDate;
  readonly until: LocalDate | null;
  readonly kind: RateKind;
  /** Exact annual percentage, or null when the period's rate isn't known. */
  readonly annualRate: string | null;
  readonly source: RateSource;
  readonly note: string;
}

function checkRates(rates: readonly RateInput[], keep: readonly RatePeriod[]): RatePeriod[] {
  if (rates.length > MAX_RATE_PERIODS) throw new ChangeError(`Up to ${MAX_RATE_PERIODS} rate periods.`);
  const out = rates.map((r, i) => {
    if (r.until !== null && r.until < r.from) throw new ChangeError("A rate period ends before it starts.");
    const old = keep[i];
    return { id: old?.id ?? newId("ratePeriod"), from: r.from, until: r.until, kind: r.kind, annualRate: percentOrNull(r.annualRate, "rate"), source: r.source, note: note(r.note) };
  });
  const sorted = [...out].sort((a, b) => (a.from < b.from ? -1 : 1));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1] as RatePeriod;
    const cur = sorted[i] as RatePeriod;
    if (prev.until === null || prev.until >= cur.from) throw new ChangeError("Rate periods overlap. End each one before the next starts; history is never replaced.");
  }
  return sorted;
}

/** Set the dated rate periods of a debt (with terms) or a savings asset. Earlier periods stay unless the owner removes them. */
export function setRates(doc: WorkspaceDocument, holdingId: HoldingId, rates: readonly RateInput[], now: Date = new Date()): WorkspaceDocument {
  const asset = doc.assets.find((a) => a.id === holdingId);
  if (asset) {
    const next = checkRates(rates, asset.rates);
    return appendAudit({ ...doc, assets: doc.assets.map((a) => (a.id === holdingId ? { ...a, rates: next, updatedAt: iso(now) } : a)) }, "holding.saved", "Interest rates changed.", now);
  }
  const debt = doc.liabilities.find((l) => l.id === holdingId);
  if (!debt) throw new ChangeError("That asset or debt no longer exists.");
  if (!debt.terms) throw new ChangeError("Add the loan's terms first.");
  const next = checkRates(rates, debt.terms.ratePeriods);
  return appendAudit({ ...doc, liabilities: doc.liabilities.map((l) => (l.id === holdingId && l.terms ? { ...l, terms: { ...l.terms, ratePeriods: next }, updatedAt: iso(now) } : l)) }, "holding.saved", "Interest rates changed.", now);
}

export interface DebtEventInput {
  readonly date: LocalDate;
  readonly kind: DebtEventKind;
  readonly amount: number | null;
  readonly note: string;
}

export function addDebtEvent(doc: WorkspaceDocument, debtId: Id<"liability">, input: DebtEventInput, now: Date = new Date()): WorkspaceDocument {
  const debt = doc.liabilities.find((l) => l.id === debtId);
  if (!debt?.terms) throw new ChangeError("Add the loan's terms first.");
  if (debt.terms.events.length >= MAX_DEBT_EVENTS) throw new ChangeError(`Up to ${MAX_DEBT_EVENTS} changes per loan.`);
  if (input.kind === "payment-holiday" ? input.amount !== null : input.amount === null || !Number.isInteger(input.amount) || input.amount <= 0) {
    throw new ChangeError(input.kind === "payment-holiday" ? "A payment holiday has no amount." : "Enter the amount as a positive number.");
  }
  if (input.kind === "payment-holiday" && debt.terms.events.some((e) => e.kind === "payment-holiday" && e.date.slice(0, 7) === input.date.slice(0, 7))) throw new ChangeError("That month is already a payment holiday.");
  const event: DebtEvent = { id: newId("debtEvent"), date: input.date, kind: input.kind, amount: input.amount, note: note(input.note) };
  const terms = { ...debt.terms, events: [...debt.terms.events, event].sort((a, b) => (a.date < b.date ? -1 : 1)) };
  return appendAudit({ ...doc, liabilities: doc.liabilities.map((l) => (l.id === debtId ? { ...l, terms, updatedAt: iso(now) } : l)) }, "holding.saved", "A loan change recorded.", now);
}

export function removeDebtEvent(doc: WorkspaceDocument, debtId: Id<"liability">, eventId: Id<"debtEvent">, now: Date = new Date()): WorkspaceDocument {
  const debt = doc.liabilities.find((l) => l.id === debtId);
  if (!debt?.terms?.events.some((e) => e.id === eventId)) throw new ChangeError("That change no longer exists.");
  const terms = { ...debt.terms, events: debt.terms.events.filter((e) => e.id !== eventId) };
  return appendAudit({ ...doc, liabilities: doc.liabilities.map((l) => (l.id === debtId ? { ...l, terms, updatedAt: iso(now) } : l)) }, "holding.saved", "A loan change removed.", now);
}

export interface LineInput {
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly units: string | null;
  readonly value: number;
}

/**
 * Optional individual lines (funds, shares, bonds) valued on one date. Their
 * total becomes the account's value on that date (or corrects it), so the
 * account value and the lines never disagree.
 */
export function setInvestmentLines(doc: WorkspaceDocument, assetId: Id<"asset">, date: LocalDate, lines: readonly LineInput[], now: Date = new Date()): WorkspaceDocument {
  const asset = doc.assets.find((a) => a.id === assetId);
  if (!asset) throw new ChangeError("That asset no longer exists.");
  if (lines.length > MAX_INVESTMENT_LINES) throw new ChangeError(`Up to ${MAX_INVESTMENT_LINES} lines.`);
  const clean: InvestmentLine[] = lines.map((l) => {
    if (!Number.isInteger(l.value) || l.value < 0) throw new ChangeError("Enter each line's value as a number that isn't negative.");
    const units = l.units === null || l.units.trim() === "" ? null : l.units.trim();
    if (units !== null && !/^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(units)) throw new ChangeError("Enter units as a number such as 12.345.");
    return { id: newId("holdingLine"), name: nickname(l.name), assetClass: l.assetClass, units, value: l.value, date };
  });
  const kept = asset.lines.filter((l) => l.date !== date);
  let next: WorkspaceDocument = { ...doc, assets: doc.assets.map((a) => (a.id === assetId ? { ...a, lines: [...kept, ...clean], updatedAt: iso(now) } : a)) };
  const total = clean.reduce((n, l) => n + l.value, 0);
  const sameDay = effectiveValuations(next, assetId).find((v) => v.date === date);
  const value: ValueInput = { date, amount: total, source: "owner", note: `Total of ${clean.length} line${clean.length === 1 ? "" : "s"}` };
  if (clean.length > 0) next = sameDay ? (sameDay.amount === total ? next : correctValue(next, sameDay.id, value, now).doc) : recordValue(next, assetId, value, now).doc;
  return appendAudit(next, "holding.saved", "Investment lines recorded.", now);
}
