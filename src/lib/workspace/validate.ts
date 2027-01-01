/**
 * Strict validation of a decrypted workspace document (OWASP A08:2025).
 *
 * Decryption proves the file was written by someone with the passphrase, not
 * that its contents are well-formed. Every field is checked and copied into a
 * fresh object, so unexpected keys (including "__proto__") are rejected and
 * never carried along.
 */
import { isLocalDate, type LocalDate } from "../dates";
import { isId, type Id, type IdKind } from "../ids";
import { isCurrencyCode, type CurrencyCode } from "../money";
import { BUILT_IN_CATEGORIES, directionProblem, LINKABLE_GROUPS, SPENDING_GROUPS } from "../categories/taxonomy";
import { rulePayeeProblem } from "../classify/normalise";
import {
  FLOW_DIRECTIONS,
  FREQUENCIES,
  MAX_MERGED_KEYS,
  MAX_RECURRING,
  MAX_TAG_RULES,
  RECURRING_STATES,
  SPENDING_TYPES,
  type CashflowSettings,
  ACCESS_LEVELS,
  ASSET_CLASSES,
  ASSET_TYPES,
  DEBT_EVENT_KINDS,
  DEBT_TYPES,
  EARMARK_KINDS,
  EARMARK_STATUSES,
  HOLDING_STATUSES,
  INTEREST_METHODS,
  MAX_ASSETS,
  MAX_DEBT_EVENTS,
  MAX_EARMARKS,
  MAX_INVESTMENT_LINES,
  MAX_LIABILITIES,
  MAX_RATE_PERIODS,
  MAX_VALUATIONS,
  PERCENT_TEXT,
  RATE_KINDS,
  RATE_SOURCES,
  REPAYMENT_TYPES,
  VALUATION_SOURCES,
  type Access,
  type AllocationSlice,
  type Asset,
  type AssetClass,
  type AssetType,
  type DebtEvent,
  type DebtEventKind,
  type DebtTerms,
  type DebtType,
  type Earmark,
  type EarmarkKind,
  type EarmarkStatus,
  type HoldingStatus,
  type InterestMethod,
  type InvestmentLine,
  type Liability,
  type RateKind,
  type RatePeriod,
  type RateSource,
  type RepaymentType,
  type Valuation,
  type ValuationSource,
  type FlowDirection,
  type Frequency,
  type RecurringSeries,
  type RecurringState,
  type SpendingType,
  type SpendingTypeRule,
  ASSIGNMENT_SOURCES,
  BENEFICIARY_KINDS,
  CATEGORY_GROUPS,
  COMMITMENTS,
  ESSENTIAL_FLAGS,
  EVIDENCE_MAX_LENGTH,
  MAX_BENEFICIARIES,
  MAX_BUDGETS,
  MAX_CATEGORIES,
  MAX_RULES,
  MAX_SPLIT_PARTS,
  NOTE_MAX_LENGTH,
  RECURRENCES,
  RULE_DIRECTIONS,
  RULE_PAYEE_MAX_TOKENS,
  type AssignmentSource,
  type Beneficiary,
  type BeneficiaryKind,
  type Budget,
  type Category,
  type CategoryAssignment,
  type CategoryGroup,
  type CategorySuggestion,
  type Commitment,
  type EssentialFlag,
  type Recurrence,
  type Rule,
  type RuleDirection,
  type SplitPart,
  ACCOUNT_MATCHES,
  ACCOUNT_ORIGINS,
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  AUDIT_ACTIONS,
  AUDIT_DETAIL_MAX_LENGTH,
  AUTO_LOCK_MAX_MINUTES,
  AUTO_LOCK_MIN_MINUTES,
  CSV_AMOUNT_SIGNS,
  CSV_DATE_ORDERS,
  CURRENT_SCHEMA_VERSION,
  DISPLAY_MODES,
  DATE_BASES,
  DESCRIPTION_MAX_LENGTH,
  FILE_NAME_MAX_LENGTH,
  IMPORT_MODES,
  MAX_ACCOUNTS,
  MAX_AUDIT_ENTRIES,
  MAX_CSV_LAYOUTS,
  MAX_IDENTITY_ALIASES,
  MAX_PDF_LAYOUT_COLUMNS,
  MAX_PDF_LAYOUTS,
  MAX_STATEMENT_FIELDS,
  PDF_COLUMN_ROLES,
  REPAYMENT_BASES,
  STATEMENT_FIELD_KEYS,
  STATEMENT_KINDS,
  MAX_PERSONS,
  MAX_SKIPPED_ROWS_KEPT,
  MAX_STATEMENTS,
  MAX_TRANSACTIONS,
  NICKNAME_MAX_LENGTH,
  PERSON_ROLES,
  PROVIDER_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  STATEMENT_FORMATS,
  TRANSACTION_ORIGINS,
  WORKSPACE_SCHEMA,
  type Account,
  type AccountIdentity,
  type AccountMatch,
  type AccountOrigin,
  type AccountStatus,
  type AccountType,
  type AuditAction,
  type AuditEntry,
  type Household,
  type IsoInstant,
  type Person,
  type PersonRole,
  type ReportedFigures,
  type SkippedRow,
  type Statement,
  type StatementFormat,
  type Transaction,
  type TransactionOrigin,
  type CsvAmountSign,
  type CsvColumnMap,
  type CsvDateOrder,
  type CsvLayout,
  type DateBasis,
  type ExpectedRepayment,
  type PdfColumnRole,
  type PdfFacts,
  type PdfLayout,
  type PdfLayoutColumn,
  type RepaymentBasis,
  type StatementField,
  type StatementFieldKey,
  type StatementFieldValue,
  type StatementKind,
  type DisplayMode,
  type ImportMode,
  type WorkspaceDocument,
  type WorkspaceSettings,
  type DismissedMatch,
  type FxRate,
  type Link,
  type LinkOrigin,
  type MatchEvidence,
  FX_NOTE_MAX_LENGTH,
  LINK_ORIGINS,
  MATCH_EVIDENCE,
  MAX_DISMISSED_MATCHES,
  MAX_FX_RATES,
  MAX_LINK_LEGS,
  MAX_LINKS,
  type Allocation,
  type Child,
  type Flexibility,
  type ForecastBasis,
  type Goal,
  type GoalKind,
  type GoalStatus,
  type InflationChoice,
  type InflationMode,
  type Milestone,
  type MilestoneFrequency,
  type PlanDirection,
  type PlanFrequency,
  type PlannedItem,
  type PlanningSettings,
  type PriceBasis,
  type Verification,
  FLEXIBILITIES,
  FORECAST_BASES,
  GOAL_KINDS,
  GOAL_STATUSES,
  INFLATION_MODES,
  MAX_ALLOCATIONS,
  MAX_CHILDREN,
  MAX_GOALS,
  MAX_HORIZON_MONTHS,
  MAX_INFLATION_PERIODS,
  MAX_MILESTONES,
  MAX_PLANNED_ITEMS,
  MILESTONE_FREQUENCIES,
  MIN_HORIZON_MONTHS,
  PLAN_DIRECTIONS,
  PLAN_FREQUENCIES,
  PRICE_BASES,
  VERIFICATIONS,
  DECISION_OUTCOMES,
  DECISION_TEXT_MAX,
  MAX_CHANGE_PERCENT,
  MAX_DECISIONS,
  MAX_PACKS,
  MAX_PACK_ROWS,
  MAX_PLAN_SNAPSHOTS,
  MAX_SCENARIOS,
  MAX_SCENARIO_CHANGES,
  MAX_SCENARIO_VERSIONS,
  MAX_SHIFT_MONTHS,
  RETURN_TEXT,
  PACK_MEASURES,
  PACK_ROW_TYPES,
  PACK_VALUE_BASES,
  PACK_VALUE_TEXT,
  SCENARIO_CHANGE_KINDS,
  SCENARIO_STATUSES,
  type AssumptionPack,
  type Decision,
  type DecisionOutcome,
  type PackMeasure,
  type PackRow,
  type PackRowType,
  type PackValueBasis,
  type PlanSnapshot,
  type Scenario,
  type ScenarioChange,
  type ScenarioChangeKind,
  type ScenarioOutcome,
  type ScenarioStatus,
  type ScenarioVersion,
  DRAW_SOURCES,
  EXTRA_PENSION_METHODS,
  LIVING_COST_BASES,
  MAX_JOBS,
  MAX_PENSION_INCOMES,
  MAX_POOR_YEARS,
  MAX_TAX_YEARS,
  MAX_UNTIL_AGE,
  MAX_UNUSED_YEARS,
  MIN_UNTIL_AGE,
  NI_CATEGORIES,
  PAY_FREQUENCIES,
  PENSION_INCOME_KINDS,
  PENSION_METHODS,
  PENSIONABLE_PAY,
  STUDENT_PLANS,
  TAX_FREE_CHOICES,
  TAX_KEYS,
  TAX_REGIONS,
  TAX_VALUE_TEXT,
  TAX_YEAR_STATUSES,
  TAX_YEAR_TEXT,
  type DrawSource,
  type ExtraPensionMethod,
  type Job,
  type LivingCostBasis,
  type NiCategory,
  type PayFrequency,
  type PayOutcome,
  type PensionablePay,
  type PensionIncome,
  type PensionIncomeKind,
  type PensionMethod,
  type PensionPot,
  type RetirementOutcome,
  type RetirementPerson,
  type RetirementPlan,
  type StudentPlan,
  type TaxFreeChoice,
  type TaxKey,
  type TaxProfile,
  type TaxRegion,
  type TaxYearFigures,
  type TaxYearStatus,
} from "./schema";

export class InvalidWorkspaceContentError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`Workspace content is not valid at ${path}: ${reason}`);
    this.name = "InvalidWorkspaceContentError";
  }
}

type Obj = Record<string, unknown>;

function fail(path: string, reason: string): never {
  throw new InvalidWorkspaceContentError(path, reason);
}

function object(value: unknown, path: string, keys: readonly string[]): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "expected an object");
  const obj = value as Obj;
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key)) fail(`${path}.${key}`, "unexpected field");
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) fail(`${path}.${key}`, "missing field");
  }
  return obj;
}

function array(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(path, "expected a list");
  if (value.length > max) fail(path, `more than ${max} entries`);
  return value;
}

 
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Plain text: no control characters, length-limited, trimmed. */
export function text(value: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string") fail(path, "expected text");
  if (CONTROL_CHARS.test(value)) fail(path, "contains control characters");
  if (value !== value.trim()) fail(path, "has leading or trailing spaces");
  if (!allowEmpty && value.length === 0) fail(path, "must not be empty");
  if ([...value].length > max) fail(path, `longer than ${max} characters`);
  return value;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export function instant(value: unknown, path: string): IsoInstant {
  if (typeof value !== "string" || !ISO_INSTANT.test(value) || Number.isNaN(Date.parse(value))) {
    fail(path, "expected an ISO-8601 UTC timestamp");
  }
  return value;
}

function id<K extends IdKind>(kind: K, value: unknown, path: string): Id<K> {
  if (!isId(kind, value)) fail(path, `expected a ${kind} identifier`);
  return value;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    fail(path, `expected a whole number from ${min} to ${max}`);
  }
  return value;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(path, "expected true or false");
  return value;
}

function optionalDate(value: unknown, path: string): LocalDate | null {
  if (value === null) return null;
  if (!isLocalDate(value)) fail(path, "expected a YYYY-MM-DD date or null");
  return value;
}

function oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(path, `expected one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function household(value: unknown, path: string): Household {
  const o = object(value, path, ["id", "nickname", "reportingCurrency", "createdAt"]);
  if (typeof o.reportingCurrency !== "string" || !isCurrencyCode(o.reportingCurrency)) {
    fail(`${path}.reportingCurrency`, "expected an ISO currency code");
  }
  return {
    id: id("household", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    reportingCurrency: o.reportingCurrency,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function person(value: unknown, path: string): Person {
  const o = object(value, path, ["id", "nickname", "role", "inHousehold", "activeFrom", "activeTo"]);
  const activeFrom = optionalDate(o.activeFrom, `${path}.activeFrom`);
  const activeTo = optionalDate(o.activeTo, `${path}.activeTo`);
  if (activeFrom && activeTo && activeTo < activeFrom) fail(`${path}.activeTo`, "is before activeFrom");
  return {
    id: id("person", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    role: oneOf<PersonRole>(o.role, `${path}.role`, PERSON_ROLES),
    inHousehold: bool(o.inHousehold, `${path}.inHousehold`),
    activeFrom,
    activeTo,
  };
}

function settings(value: unknown, path: string): WorkspaceSettings {
  const o = object(value, path, ["autoLockMinutes", "importMode", "display"]);
  return {
    autoLockMinutes: integer(o.autoLockMinutes, `${path}.autoLockMinutes`, AUTO_LOCK_MIN_MINUTES, AUTO_LOCK_MAX_MINUTES),
    importMode: oneOf<ImportMode>(o.importMode, `${path}.importMode`, IMPORT_MODES),
    display: oneOf<DisplayMode>(o.display, `${path}.display`, DISPLAY_MODES),
  };
}

// ── Phase 2 records ───────────────────────────────────────────────────────────

const HEX_64 = /^[0-9a-f]{64}$/;
const LAST4 = /^\d{4}$/;

function hex64(value: unknown, path: string): string {
  if (typeof value !== "string" || !HEX_64.test(value)) fail(path, "expected 64 hexadecimal characters");
  return value;
}

function currency(value: unknown, path: string): CurrencyCode {
  if (typeof value !== "string" || !isCurrencyCode(value)) fail(path, "expected an ISO currency code");
  return value;
}

function date(value: unknown, path: string): LocalDate {
  if (!isLocalDate(value)) fail(path, "expected a YYYY-MM-DD date");
  return value;
}

function optionalText(value: unknown, path: string, max: number): string | null {
  return value === null ? null : text(value, path, max);
}

/** Signed minor units (safe integer). */
function minor(value: unknown, path: string): number {
  return integer(value, path, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
}

function optionalMinor(value: unknown, path: string): number | null {
  return value === null ? null : minor(value, path);
}

function optionalNonNegativeMinor(value: unknown, path: string): number | null {
  return value === null ? null : integer(value, path, 0, Number.MAX_SAFE_INTEGER);
}

function optionalId<K extends IdKind>(kind: K, value: unknown, path: string): Id<K> | null {
  return value === null ? null : id(kind, value, path);
}

function optionalColumn(value: unknown, path: string): number | null {
  return value === null ? null : integer(value, path, 0, 199);
}

function identity(value: unknown, path: string): AccountIdentity | null {
  if (value === null) return null;
  const o = object(value, path, ["fingerprint", "last4"]);
  if (typeof o.last4 !== "string" || !LAST4.test(o.last4)) fail(`${path}.last4`, "expected four digits");
  return { fingerprint: hex64(o.fingerprint, `${path}.fingerprint`), last4: o.last4 };
}

function account(value: unknown, path: string): Account {
  const o = object(value, path, [
    "id", "nickname", "provider", "type", "currency", "ownerIds", "inHousehold",
    "status", "openedOn", "closedOn", "identity", "identityAliases", "origin", "createdAt",
  ]);
  const identityAliases = array(o.identityAliases, `${path}.identityAliases`, MAX_IDENTITY_ALIASES).map((a, i) => {
    const alias = identity(a, `${path}.identityAliases[${i}]`);
    if (alias === null) fail(`${path}.identityAliases[${i}]`, "expected an identity");
    return alias;
  });
  const ownerIds = array(o.ownerIds, `${path}.ownerIds`, MAX_PERSONS).map((p, i) => id("person", p, `${path}.ownerIds[${i}]`));
  if (new Set(ownerIds).size !== ownerIds.length) fail(`${path}.ownerIds`, "lists a person twice");
  const openedOn = optionalDate(o.openedOn, `${path}.openedOn`);
  const closedOn = optionalDate(o.closedOn, `${path}.closedOn`);
  if (openedOn && closedOn && closedOn < openedOn) fail(`${path}.closedOn`, "is before openedOn");
  return {
    id: id("account", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    type: oneOf<AccountType>(o.type, `${path}.type`, ACCOUNT_TYPES),
    currency: currency(o.currency, `${path}.currency`),
    ownerIds,
    inHousehold: bool(o.inHousehold, `${path}.inHousehold`),
    status: oneOf<AccountStatus>(o.status, `${path}.status`, ACCOUNT_STATUSES),
    openedOn,
    closedOn,
    identity: identity(o.identity, `${path}.identity`),
    identityAliases,
    origin: oneOf<AccountOrigin>(o.origin, `${path}.origin`, ACCOUNT_ORIGINS),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function reported(value: unknown, path: string): ReportedFigures {
  const o = object(value, path, ["periodStart", "periodEnd", "issueDate", "openingBalance", "closingBalance", "moneyIn", "moneyOut"]);
  const periodStart = optionalDate(o.periodStart, `${path}.periodStart`);
  const periodEnd = optionalDate(o.periodEnd, `${path}.periodEnd`);
  if (periodStart && periodEnd && periodEnd < periodStart) fail(`${path}.periodEnd`, "is before periodStart");
  return {
    periodStart,
    periodEnd,
    issueDate: optionalDate(o.issueDate, `${path}.issueDate`),
    openingBalance: optionalMinor(o.openingBalance, `${path}.openingBalance`),
    closingBalance: optionalMinor(o.closingBalance, `${path}.closingBalance`),
    moneyIn: optionalNonNegativeMinor(o.moneyIn, `${path}.moneyIn`),
    moneyOut: optionalNonNegativeMinor(o.moneyOut, `${path}.moneyOut`),
  };
}

function skippedRow(value: unknown, path: string): SkippedRow {
  const o = object(value, path, ["row", "reason"]);
  return { row: integer(o.row, `${path}.row`, 1, Number.MAX_SAFE_INTEGER), reason: text(o.reason, `${path}.reason`, DESCRIPTION_MAX_LENGTH) };
}

const PERCENT = /^\d{1,3}(\.\d{1,4})?$/;
const LAST4_OR_NULL = (value: unknown, path: string): string | null => {
  if (value === null) return null;
  if (typeof value !== "string" || !LAST4.test(value)) fail(path, "expected four digits or null");
  return value;
};

function fieldValue(value: unknown, path: string): StatementFieldValue {
  if (typeof value !== "object" || value === null) fail(path, "expected an object");
  switch ((value as Obj).type) {
    case "money": {
      const o = object(value, path, ["type", "minor", "marker"]);
      if (o.marker !== null && o.marker !== "CR" && o.marker !== "DR" && o.marker !== "minus") fail(`${path}.marker`, "expected CR, DR, minus or null");
      return { type: "money", minor: integer(o.minor, `${path}.minor`, 0, Number.MAX_SAFE_INTEGER), marker: o.marker };
    }
    case "date": {
      const o = object(value, path, ["type", "date"]);
      return { type: "date", date: date(o.date, `${path}.date`) };
    }
    case "rate": {
      const o = object(value, path, ["type", "percent"]);
      if (typeof o.percent !== "string" || !PERCENT.test(o.percent)) fail(`${path}.percent`, "expected a percentage such as 24.9");
      return { type: "rate", percent: o.percent };
    }
    case "conflict": {
      const o = object(value, path, ["type", "count"]);
      return { type: "conflict", count: integer(o.count, `${path}.count`, 2, 1_000) };
    }
    default:
      return fail(`${path}.type`, "expected money, date, rate or conflict");
  }
}

function statementField(value: unknown, path: string): StatementField {
  const o = object(value, path, ["key", "label", "page", "value"]);
  return {
    key: oneOf<StatementFieldKey>(o.key, `${path}.key`, STATEMENT_FIELD_KEYS),
    label: text(o.label, `${path}.label`, SHORT_TEXT_MAX_LENGTH),
    page: o.page === null ? null : integer(o.page, `${path}.page`, 1, 100_000),
    value: fieldValue(o.value, `${path}.value`),
  };
}

function pdfFacts(value: unknown, path: string): PdfFacts | null {
  if (value === null) return null;
  const o = object(value, path, ["pages", "ocrPages", "ocrConfidence", "kind", "provider", "maskedNumber"]);
  const pages = integer(o.pages, `${path}.pages`, 1, 100_000);
  const maskedNumber = optionalText(o.maskedNumber, `${path}.maskedNumber`, 8);
  if (maskedNumber !== null && !/^••\d{4}$/.test(maskedNumber)) fail(`${path}.maskedNumber`, "expected •• and four digits");
  return {
    pages,
    ocrPages: integer(o.ocrPages, `${path}.ocrPages`, 0, pages),
    ocrConfidence: o.ocrConfidence === null ? null : integer(o.ocrConfidence, `${path}.ocrConfidence`, 0, 100),
    kind: oneOf<StatementKind>(o.kind, `${path}.kind`, STATEMENT_KINDS),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    maskedNumber,
  };
}

function expectedRepayment(value: unknown, path: string): ExpectedRepayment | null {
  if (value === null) return null;
  const o = object(value, path, ["amount", "date", "fromAccountLast4", "basis", "label"]);
  return {
    amount: integer(o.amount, `${path}.amount`, 0, Number.MAX_SAFE_INTEGER),
    date: optionalDate(o.date, `${path}.date`),
    fromAccountLast4: LAST4_OR_NULL(o.fromAccountLast4, `${path}.fromAccountLast4`),
    basis: oneOf<RepaymentBasis>(o.basis, `${path}.basis`, REPAYMENT_BASES),
    label: text(o.label, `${path}.label`, DESCRIPTION_MAX_LENGTH),
  };
}

function statement(value: unknown, path: string): Statement {
  const o = object(value, path, [
    "id", "accountId", "accountMatch", "fileName", "fileSha256", "format", "layoutId", "parserVersion",
    "currency", "importedAt", "reported", "rowsRead", "skippedRows", "skippedRowCount",
    "identity", "fields", "pdf", "expectedRepayment",
  ]);
  const format = oneOf<StatementFormat>(o.format, `${path}.format`, STATEMENT_FORMATS);
  const pdf = pdfFacts(o.pdf, `${path}.pdf`);
  if ((format === "pdf") !== (pdf !== null)) fail(`${path}.pdf`, "PDF facts are recorded for PDF statements only, and always for them");
  const skippedRows = array(o.skippedRows, `${path}.skippedRows`, MAX_SKIPPED_ROWS_KEPT).map((r, i) => skippedRow(r, `${path}.skippedRows[${i}]`));
  const skippedRowCount = integer(o.skippedRowCount, `${path}.skippedRowCount`, skippedRows.length, Number.MAX_SAFE_INTEGER);
  const accountId = optionalId("account", o.accountId, `${path}.accountId`);
  const accountMatch = oneOf<AccountMatch>(o.accountMatch, `${path}.accountMatch`, ACCOUNT_MATCHES);
  if ((accountId === null) !== (accountMatch === "unassigned")) fail(`${path}.accountMatch`, "does not agree with accountId");
  return {
    id: id("statement", o.id, `${path}.id`),
    accountId,
    accountMatch,
    fileName: text(o.fileName, `${path}.fileName`, FILE_NAME_MAX_LENGTH),
    fileSha256: hex64(o.fileSha256, `${path}.fileSha256`),
    format,
    layoutId: optionalText(o.layoutId, `${path}.layoutId`, SHORT_TEXT_MAX_LENGTH),
    parserVersion: integer(o.parserVersion, `${path}.parserVersion`, 1, 1_000),
    currency: currency(o.currency, `${path}.currency`),
    importedAt: instant(o.importedAt, `${path}.importedAt`),
    reported: reported(o.reported, `${path}.reported`),
    rowsRead: integer(o.rowsRead, `${path}.rowsRead`, 0, MAX_TRANSACTIONS),
    skippedRows,
    skippedRowCount,
    identity: identity(o.identity, `${path}.identity`),
    fields: array(o.fields, `${path}.fields`, MAX_STATEMENT_FIELDS).map((f, i) => statementField(f, `${path}.fields[${i}]`)),
    pdf,
    expectedRepayment: expectedRepayment(o.expectedRepayment, `${path}.expectedRepayment`),
  };
}

function transaction(value: unknown, path: string): Transaction {
  const o = object(value, path, [
    "id", "accountId", "statementId", "origin", "sourceRow", "sourcePage", "date", "postedDate", "dateBasis",
    "description", "amount", "currency", "balance", "typeCode", "reference", "duplicateOf", "category", "suggestion", "splits", "spendingType", "createdAt",
  ]);
  return {
    id: id("transaction", o.id, `${path}.id`),
    accountId: optionalId("account", o.accountId, `${path}.accountId`),
    statementId: optionalId("statement", o.statementId, `${path}.statementId`),
    origin: oneOf<TransactionOrigin>(o.origin, `${path}.origin`, TRANSACTION_ORIGINS),
    sourceRow: o.sourceRow === null ? null : integer(o.sourceRow, `${path}.sourceRow`, 1, Number.MAX_SAFE_INTEGER),
    sourcePage: o.sourcePage === null ? null : integer(o.sourcePage, `${path}.sourcePage`, 1, 100_000),
    date: date(o.date, `${path}.date`),
    postedDate: optionalDate(o.postedDate, `${path}.postedDate`),
    dateBasis: oneOf<DateBasis>(o.dateBasis, `${path}.dateBasis`, DATE_BASES),
    description: text(o.description, `${path}.description`, DESCRIPTION_MAX_LENGTH, true),
    amount: minor(o.amount, `${path}.amount`),
    currency: currency(o.currency, `${path}.currency`),
    balance: optionalMinor(o.balance, `${path}.balance`),
    typeCode: optionalText(o.typeCode, `${path}.typeCode`, SHORT_TEXT_MAX_LENGTH),
    reference: optionalText(o.reference, `${path}.reference`, SHORT_TEXT_MAX_LENGTH),
    duplicateOf: optionalId("transaction", o.duplicateOf, `${path}.duplicateOf`),
    category: o.category === null ? null : assignment(o.category, `${path}.category`),
    suggestion: o.suggestion === null ? null : suggestion(o.suggestion, `${path}.suggestion`),
    splits: o.splits === null ? null : array(o.splits, `${path}.splits`, MAX_SPLIT_PARTS).map((p, i) => splitPart(p, `${path}.splits[${i}]`)),
    spendingType: o.spendingType === null ? null : oneOf<SpendingType>(o.spendingType, `${path}.spendingType`, SPENDING_TYPES),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function assignment(value: unknown, path: string): CategoryAssignment {
  const o = object(value, path, ["categoryId", "source", "ruleId", "beneficiaryId", "note", "evidence", "classifierVersion", "at"]);
  const source = oneOf<AssignmentSource>(o.source, `${path}.source`, ASSIGNMENT_SOURCES);
  const ruleId = optionalId("rule", o.ruleId, `${path}.ruleId`);
  if (ruleId !== null && source !== "rule") fail(`${path}.ruleId`, "only a category given by a rule names a rule");
  const classifierVersion = o.classifierVersion === null ? null : integer(o.classifierVersion, `${path}.classifierVersion`, 1, 1_000_000);
  if ((classifierVersion !== null) !== (source === "automatic")) fail(`${path}.classifierVersion`, "is set exactly when the category was given automatically");
  return {
    categoryId: id("category", o.categoryId, `${path}.categoryId`),
    source,
    ruleId,
    beneficiaryId: optionalId("beneficiary", o.beneficiaryId, `${path}.beneficiaryId`),
    note: text(o.note, `${path}.note`, NOTE_MAX_LENGTH, true),
    evidence: text(o.evidence, `${path}.evidence`, EVIDENCE_MAX_LENGTH, true),
    classifierVersion,
    at: instant(o.at, `${path}.at`),
  };
}

function suggestion(value: unknown, path: string): CategorySuggestion {
  const o = object(value, path, ["categoryId", "evidence", "classifierVersion"]);
  return {
    categoryId: id("category", o.categoryId, `${path}.categoryId`),
    evidence: text(o.evidence, `${path}.evidence`, EVIDENCE_MAX_LENGTH),
    classifierVersion: integer(o.classifierVersion, `${path}.classifierVersion`, 1, 1_000_000),
  };
}

function splitPart(value: unknown, path: string): SplitPart {
  const o = object(value, path, ["id", "amount", "categoryId", "beneficiaryId", "note"]);
  return {
    id: id("transactionPart", o.id, `${path}.id`),
    amount: minor(o.amount, `${path}.amount`),
    categoryId: optionalId("category", o.categoryId, `${path}.categoryId`),
    beneficiaryId: optionalId("beneficiary", o.beneficiaryId, `${path}.beneficiaryId`),
    note: text(o.note, `${path}.note`, NOTE_MAX_LENGTH, true),
  };
}

const BUILT_IN_GROUP = new Map(BUILT_IN_CATEGORIES.map((b) => [b.key, b.group]));

function category(value: unknown, path: string): Category {
  const o = object(value, path, ["id", "key", "name", "group", "parentId", "essential", "hidden", "createdAt"]);
  const key = o.key === null ? null : text(o.key, `${path}.key`, 40);
  const group = oneOf<CategoryGroup>(o.group, `${path}.group`, CATEGORY_GROUPS);
  if (key !== null && !BUILT_IN_GROUP.has(key)) fail(`${path}.key`, "is not a built-in category");
  if (key !== null && BUILT_IN_GROUP.get(key) !== group) fail(`${path}.group`, "a built-in category keeps its group");
  return {
    id: id("category", o.id, `${path}.id`),
    key,
    name: text(o.name, `${path}.name`, NICKNAME_MAX_LENGTH),
    group,
    parentId: optionalId("category", o.parentId, `${path}.parentId`),
    essential: oneOf<EssentialFlag>(o.essential, `${path}.essential`, ESSENTIAL_FLAGS),
    hidden: bool(o.hidden, `${path}.hidden`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function rule(value: unknown, path: string): Rule {
  const o = object(value, path, ["id", "match", "categoryId", "beneficiaryId", "future", "enabled", "createdFrom", "version", "createdAt", "updatedAt"]);
  const m = object(o.match, `${path}.match`, ["payee", "direction", "accountId", "typeCode", "reference"]);
  const direction = oneOf<RuleDirection>(m.direction, `${path}.match.direction`, RULE_DIRECTIONS);
  const accountId = optionalId("account", m.accountId, `${path}.match.accountId`);
  const payee = text(m.payee, `${path}.match.payee`, NICKNAME_MAX_LENGTH);
  const problem = rulePayeeProblem(payee, direction !== "any" && accountId !== null, RULE_PAYEE_MAX_TOKENS);
  if (problem) fail(`${path}.match.payee`, problem);
  return {
    id: id("rule", o.id, `${path}.id`),
    match: {
      payee,
      direction,
      accountId,
      typeCode: optionalText(m.typeCode, `${path}.match.typeCode`, SHORT_TEXT_MAX_LENGTH),
      reference: optionalText(m.reference, `${path}.match.reference`, SHORT_TEXT_MAX_LENGTH),
    },
    categoryId: id("category", o.categoryId, `${path}.categoryId`),
    beneficiaryId: optionalId("beneficiary", o.beneficiaryId, `${path}.beneficiaryId`),
    future: bool(o.future, `${path}.future`),
    enabled: bool(o.enabled, `${path}.enabled`),
    createdFrom: optionalId("transaction", o.createdFrom, `${path}.createdFrom`),
    version: integer(o.version, `${path}.version`, 1, Number.MAX_SAFE_INTEGER),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

const COUNTRY = /^[A-Z]{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function beneficiary(value: unknown, path: string): Beneficiary {
  const o = object(value, path, ["id", "nickname", "kind", "country", "recurrence", "commitment", "note", "createdAt"]);
  if (o.country !== null && (typeof o.country !== "string" || !COUNTRY.test(o.country))) fail(`${path}.country`, "expected a two-letter country code or null");
  return {
    id: id("beneficiary", o.id, `${path}.id`),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    kind: oneOf<BeneficiaryKind>(o.kind, `${path}.kind`, BENEFICIARY_KINDS),
    country: o.country,
    recurrence: oneOf<Recurrence>(o.recurrence, `${path}.recurrence`, RECURRENCES),
    commitment: oneOf<Commitment>(o.commitment, `${path}.commitment`, COMMITMENTS),
    note: text(o.note, `${path}.note`, NOTE_MAX_LENGTH, true),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function budget(value: unknown, path: string): Budget {
  const o = object(value, path, ["id", "categoryId", "currency", "monthlyAmount", "fromMonth", "note", "createdAt"]);
  if (typeof o.fromMonth !== "string" || !MONTH.test(o.fromMonth)) fail(`${path}.fromMonth`, "expected a YYYY-MM month");
  return {
    id: id("budget", o.id, `${path}.id`),
    categoryId: id("category", o.categoryId, `${path}.categoryId`),
    currency: currency(o.currency, `${path}.currency`),
    monthlyAmount: integer(o.monthlyAmount, `${path}.monthlyAmount`, 1, Number.MAX_SAFE_INTEGER),
    fromMonth: o.fromMonth,
    note: text(o.note, `${path}.note`, NOTE_MAX_LENGTH, true),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

/** Normalised payee words as the app writes them: capitals, digits and single spaces. */
const PAYEE_KEY = /^[A-Z0-9]+( [A-Z0-9]+)*$/;

function payeeKeyText(value: unknown, path: string): string {
  const key = text(value, path, NICKNAME_MAX_LENGTH);
  if (!PAYEE_KEY.test(key)) fail(path, "expected payee words in capitals separated by single spaces");
  return key;
}

function optionalPositive(value: unknown, path: string): number | null {
  return value === null ? null : integer(value, path, 1, Number.MAX_SAFE_INTEGER);
}

function recurringSeries(value: unknown, path: string): RecurringSeries {
  const o = object(value, path, ["id", "payeeKey", "mergedKeys", "direction", "currency", "accountId", "amountMin", "amountMax", "state", "name", "frequency", "essential", "createdAt", "updatedAt"]);
  const amountMin = optionalPositive(o.amountMin, `${path}.amountMin`);
  const amountMax = optionalPositive(o.amountMax, `${path}.amountMax`);
  if (amountMin !== null && amountMax !== null && amountMin > amountMax) fail(`${path}.amountMax`, "the largest amount can't be below the smallest");
  const payeeKey = payeeKeyText(o.payeeKey, `${path}.payeeKey`);
  const mergedKeys = array(o.mergedKeys, `${path}.mergedKeys`, MAX_MERGED_KEYS).map((k, i) => payeeKeyText(k, `${path}.mergedKeys[${i}]`));
  if (new Set([payeeKey, ...mergedKeys]).size !== mergedKeys.length + 1) fail(`${path}.mergedKeys`, "each payee wording appears once");
  return {
    id: id("recurring", o.id, `${path}.id`),
    payeeKey,
    mergedKeys,
    direction: oneOf<FlowDirection>(o.direction, `${path}.direction`, FLOW_DIRECTIONS),
    currency: currency(o.currency, `${path}.currency`),
    accountId: optionalId("account", o.accountId, `${path}.accountId`),
    amountMin,
    amountMax,
    state: oneOf<RecurringState>(o.state, `${path}.state`, RECURRING_STATES),
    name: text(o.name, `${path}.name`, NICKNAME_MAX_LENGTH),
    frequency: o.frequency === null ? null : oneOf<Frequency>(o.frequency, `${path}.frequency`, FREQUENCIES),
    essential: bool(o.essential, `${path}.essential`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function spendingTypeRule(value: unknown, path: string): SpendingTypeRule {
  const o = object(value, path, ["id", "payeeKey", "direction", "type", "createdAt"]);
  return {
    id: id("tagRule", o.id, `${path}.id`),
    payeeKey: payeeKeyText(o.payeeKey, `${path}.payeeKey`),
    direction: oneOf<FlowDirection>(o.direction, `${path}.direction`, FLOW_DIRECTIONS),
    type: oneOf<SpendingType>(o.type, `${path}.type`, SPENDING_TYPES),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function cashflowSettings(value: unknown, path: string): CashflowSettings {
  const o = object(value, path, ["changeThresholdPercent", "coverExcludedAccountIds", "essentialMonthly"]);
  let essentialMonthly: CashflowSettings["essentialMonthly"] = null;
  if (o.essentialMonthly !== null) {
    const e = object(o.essentialMonthly, `${path}.essentialMonthly`, ["currency", "amount"]);
    essentialMonthly = { currency: currency(e.currency, `${path}.essentialMonthly.currency`), amount: integer(e.amount, `${path}.essentialMonthly.amount`, 1, Number.MAX_SAFE_INTEGER) };
  }
  const coverExcludedAccountIds = array(o.coverExcludedAccountIds, `${path}.coverExcludedAccountIds`, MAX_ACCOUNTS).map((a, i) => id("account", a, `${path}.coverExcludedAccountIds[${i}]`));
  if (new Set(coverExcludedAccountIds).size !== coverExcludedAccountIds.length) fail(`${path}.coverExcludedAccountIds`, "an account is listed twice");
  return {
    changeThresholdPercent: integer(o.changeThresholdPercent, `${path}.changeThresholdPercent`, 1, 100),
    coverExcludedAccountIds,
    essentialMonthly,
  };
}


// ── Holdings, valuations and earmarks (data version 7) ──────────────────────

function percentText(value: unknown, path: string): string {
  if (typeof value !== "string" || !PERCENT_TEXT.test(value)) fail(path, "expected a percentage such as 4.29");
  return value;
}

function optionalPercent(value: unknown, path: string): string | null {
  return value === null ? null : percentText(value, path);
}

function positiveMinor(value: unknown, path: string): number {
  return integer(value, path, 1, Number.MAX_SAFE_INTEGER);
}

function nonNegativeMinor(value: unknown, path: string): number {
  return integer(value, path, 0, Number.MAX_SAFE_INTEGER);
}

function ownerList(value: unknown, path: string): Id<"person">[] {
  const ownerIds = array(value, path, MAX_PERSONS).map((p, i) => id("person", p, `${path}[${i}]`));
  if (new Set(ownerIds).size !== ownerIds.length) fail(path, "lists a person twice");
  return ownerIds;
}

function ratePeriods(value: unknown, path: string): RatePeriod[] {
  const list = array(value, path, MAX_RATE_PERIODS).map((v, i) => {
    const p = `${path}[${i}]`;
    const o = object(v, p, ["id", "from", "until", "kind", "annualRate", "source", "note"]);
    const from = date(o.from, `${p}.from`);
    const until = optionalDate(o.until, `${p}.until`);
    if (until !== null && until < from) fail(`${p}.until`, "is before the start of the period");
    return {
      id: id("ratePeriod", o.id, `${p}.id`),
      from,
      until,
      kind: oneOf<RateKind>(o.kind, `${p}.kind`, RATE_KINDS),
      annualRate: optionalPercent(o.annualRate, `${p}.annualRate`),
      source: oneOf<RateSource>(o.source, `${p}.source`, RATE_SOURCES),
      note: text(o.note, `${p}.note`, NOTE_MAX_LENGTH, true),
    };
  });
  unique(list, path);
  const sorted = [...list].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1] as RatePeriod;
    const cur = sorted[i] as RatePeriod;
    if (prev.until === null || prev.until >= cur.from) fail(path, "rate periods overlap: each period must end before the next one starts");
  }
  return list;
}

function allocation(value: unknown, path: string): AllocationSlice[] {
  const list = array(value, path, ASSET_CLASSES.length).map((v, i) => {
    const o = object(v, `${path}[${i}]`, ["assetClass", "percent"]);
    return { assetClass: oneOf<AssetClass>(o.assetClass, `${path}[${i}].assetClass`, ASSET_CLASSES), percent: integer(o.percent, `${path}[${i}].percent`, 1, 100) };
  });
  if (new Set(list.map((s) => s.assetClass)).size !== list.length) fail(path, "an asset class appears twice");
  if (list.length > 0 && list.reduce((n, s) => n + s.percent, 0) !== 100) fail(path, "the percentages must add up to 100");
  return list;
}

const UNITS = /^(0|[1-9]\d{0,11})(\.\d{1,8})?$/;

function investmentLines(value: unknown, path: string): InvestmentLine[] {
  const list = array(value, path, MAX_INVESTMENT_LINES).map((v, i) => {
    const p = `${path}[${i}]`;
    const o = object(v, p, ["id", "name", "assetClass", "units", "value", "date"]);
    if (o.units !== null && (typeof o.units !== "string" || !UNITS.test(o.units))) fail(`${p}.units`, "expected a number of units such as 12.345 or null");
    return {
      id: id("holdingLine", o.id, `${p}.id`),
      name: text(o.name, `${p}.name`, NICKNAME_MAX_LENGTH),
      assetClass: oneOf<AssetClass>(o.assetClass, `${p}.assetClass`, ASSET_CLASSES),
      units: o.units as string | null,
      value: nonNegativeMinor(o.value, `${p}.value`),
      date: date(o.date, `${p}.date`),
    };
  });
  unique(list, path);
  return list;
}

function assetRecord(value: unknown, path: string): Asset {
  const o = object(value, path, [
    "id", "type", "nickname", "provider", "currency", "ownerIds", "accountId", "inHousehold", "access", "accessNote",
    "status", "openedOn", "closedOn", "rates", "allocation", "lines", "noMortgage", "createdAt", "updatedAt",
  ]);
  const openedOn = optionalDate(o.openedOn, `${path}.openedOn`);
  const closedOn = optionalDate(o.closedOn, `${path}.closedOn`);
  if (openedOn && closedOn && closedOn < openedOn) fail(`${path}.closedOn`, "is before openedOn");
  const type = oneOf<AssetType>(o.type, `${path}.type`, ASSET_TYPES);
  const noMortgage = bool(o.noMortgage, `${path}.noMortgage`);
  if (noMortgage && type !== "property") fail(`${path}.noMortgage`, "only a property can be marked as having no mortgage");
  return {
    id: id("asset", o.id, `${path}.id`),
    type,
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    currency: currency(o.currency, `${path}.currency`),
    ownerIds: ownerList(o.ownerIds, `${path}.ownerIds`),
    accountId: optionalId("account", o.accountId, `${path}.accountId`),
    inHousehold: bool(o.inHousehold, `${path}.inHousehold`),
    access: oneOf<Access>(o.access, `${path}.access`, ACCESS_LEVELS),
    accessNote: text(o.accessNote, `${path}.accessNote`, NOTE_MAX_LENGTH, true),
    status: oneOf<HoldingStatus>(o.status, `${path}.status`, HOLDING_STATUSES),
    openedOn,
    closedOn,
    rates: ratePeriods(o.rates, `${path}.rates`),
    allocation: allocation(o.allocation, `${path}.allocation`),
    lines: investmentLines(o.lines, `${path}.lines`),
    noMortgage,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function debtEvents(value: unknown, path: string): DebtEvent[] {
  const list = array(value, path, MAX_DEBT_EVENTS).map((v, i) => {
    const p = `${path}[${i}]`;
    const o = object(v, p, ["id", "date", "kind", "amount", "note"]);
    const kind = oneOf<DebtEventKind>(o.kind, `${p}.kind`, DEBT_EVENT_KINDS);
    const amount = o.amount === null ? null : positiveMinor(o.amount, `${p}.amount`);
    if (kind === "payment-holiday" ? amount !== null : amount === null) fail(`${p}.amount`, kind === "payment-holiday" ? "a payment holiday has no amount" : "needs an amount");
    return { id: id("debtEvent", o.id, `${p}.id`), date: date(o.date, `${p}.date`), kind, amount, note: text(o.note, `${p}.note`, NOTE_MAX_LENGTH, true) };
  });
  unique(list, path);
  return list;
}

function debtTerms(value: unknown, path: string): DebtTerms | null {
  if (value === null) return null;
  const o = object(value, path, [
    "repayment", "interestOnlyPart", "instalment", "paymentDay", "firstPaymentDate", "maturityDate", "interestMethod",
    "ratePeriods", "overpaymentAllowance", "earlyRepaymentCharge", "earlyRepaymentUntil", "events", "paymentSeriesId",
  ]);
  const repayment = oneOf<RepaymentType>(o.repayment, `${path}.repayment`, REPAYMENT_TYPES);
  const interestOnlyPart = o.interestOnlyPart === null ? null : positiveMinor(o.interestOnlyPart, `${path}.interestOnlyPart`);
  if ((repayment === "mixed") !== (interestOnlyPart !== null)) fail(`${path}.interestOnlyPart`, "is given for a mixed (part interest-only) mortgage only, and is needed for one");
  const firstPaymentDate = optionalDate(o.firstPaymentDate, `${path}.firstPaymentDate`);
  const maturityDate = optionalDate(o.maturityDate, `${path}.maturityDate`);
  if (firstPaymentDate && maturityDate && maturityDate < firstPaymentDate) fail(`${path}.maturityDate`, "is before the first payment");
  return {
    repayment,
    interestOnlyPart,
    instalment: o.instalment === null ? null : positiveMinor(o.instalment, `${path}.instalment`),
    paymentDay: o.paymentDay === null ? null : integer(o.paymentDay, `${path}.paymentDay`, 1, 31),
    firstPaymentDate,
    maturityDate,
    interestMethod: oneOf<InterestMethod>(o.interestMethod, `${path}.interestMethod`, INTEREST_METHODS),
    ratePeriods: ratePeriods(o.ratePeriods, `${path}.ratePeriods`),
    overpaymentAllowance: optionalPercent(o.overpaymentAllowance, `${path}.overpaymentAllowance`),
    earlyRepaymentCharge: optionalPercent(o.earlyRepaymentCharge, `${path}.earlyRepaymentCharge`),
    earlyRepaymentUntil: optionalDate(o.earlyRepaymentUntil, `${path}.earlyRepaymentUntil`),
    events: debtEvents(o.events, `${path}.events`),
    paymentSeriesId: optionalId("recurring", o.paymentSeriesId, `${path}.paymentSeriesId`),
  };
}

function liabilityRecord(value: unknown, path: string): Liability {
  const o = object(value, path, [
    "id", "type", "nickname", "provider", "currency", "ownerIds", "accountId", "inHousehold",
    "status", "openedOn", "closedOn", "propertyId", "terms", "createdAt", "updatedAt",
  ]);
  const openedOn = optionalDate(o.openedOn, `${path}.openedOn`);
  const closedOn = optionalDate(o.closedOn, `${path}.closedOn`);
  if (openedOn && closedOn && closedOn < openedOn) fail(`${path}.closedOn`, "is before openedOn");
  return {
    id: id("liability", o.id, `${path}.id`),
    type: oneOf<DebtType>(o.type, `${path}.type`, DEBT_TYPES),
    nickname: text(o.nickname, `${path}.nickname`, NICKNAME_MAX_LENGTH),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    currency: currency(o.currency, `${path}.currency`),
    ownerIds: ownerList(o.ownerIds, `${path}.ownerIds`),
    accountId: optionalId("account", o.accountId, `${path}.accountId`),
    inHousehold: bool(o.inHousehold, `${path}.inHousehold`),
    status: oneOf<HoldingStatus>(o.status, `${path}.status`, HOLDING_STATUSES),
    openedOn,
    closedOn,
    propertyId: optionalId("asset", o.propertyId, `${path}.propertyId`),
    terms: debtTerms(o.terms, `${path}.terms`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function valuationRecord(value: unknown, path: string): Valuation {
  const o = object(value, path, ["id", "holdingId", "date", "amount", "source", "note", "corrects", "createdAt"]);
  const holdingId = isId("asset", o.holdingId) || isId("liability", o.holdingId) ? (o.holdingId as Id<"asset"> | Id<"liability">) : fail(`${path}.holdingId`, "expected an asset or debt identifier");
  return {
    id: id("valuation", o.id, `${path}.id`),
    holdingId,
    date: date(o.date, `${path}.date`),
    amount: nonNegativeMinor(o.amount, `${path}.amount`),
    source: oneOf<ValuationSource>(o.source, `${path}.source`, VALUATION_SOURCES),
    note: text(o.note, `${path}.note`, NOTE_MAX_LENGTH, true),
    corrects: optionalId("valuation", o.corrects, `${path}.corrects`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

const LONG_NUMBER = /\d{6,}/;

function earmarkRecord(value: unknown, path: string): Earmark {
  const o = object(value, path, ["id", "accountId", "currency", "amount", "purpose", "kind", "from", "until", "status", "statusDate", "createdAt"]);
  const from = date(o.from, `${path}.from`);
  const until = optionalDate(o.until, `${path}.until`);
  if (until !== null && until < from) fail(`${path}.until`, "is before the date it was set aside");
  const status = oneOf<EarmarkStatus>(o.status, `${path}.status`, EARMARK_STATUSES);
  const statusDate = optionalDate(o.statusDate, `${path}.statusDate`);
  if ((status === "active") !== (statusDate === null)) fail(`${path}.statusDate`, "is set only when the money was released or used");
  if (statusDate !== null && statusDate < from) fail(`${path}.statusDate`, "is before the date it was set aside");
  const purpose = text(o.purpose, `${path}.purpose`, NOTE_MAX_LENGTH);
  if (LONG_NUMBER.test(purpose)) fail(`${path}.purpose`, "must not contain account or phone numbers");
  return {
    id: id("earmark", o.id, `${path}.id`),
    accountId: optionalId("account", o.accountId, `${path}.accountId`),
    currency: currency(o.currency, `${path}.currency`),
    amount: positiveMinor(o.amount, `${path}.amount`),
    purpose,
    kind: oneOf<EarmarkKind>(o.kind, `${path}.kind`, EARMARK_KINDS),
    from,
    until,
    status,
    statusDate,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

const ASSET_ACCOUNT_TYPES: ReadonlySet<string> = new Set(["current", "savings", "investment", "pension", "other", "unknown"]);
const DEBT_ACCOUNT_TYPES: ReadonlySet<string> = new Set(["credit-card", "loan", "mortgage", "other", "unknown"]);

function checkHoldingRelations(doc: Omit<WorkspaceDocument, "audit">): void {
  const persons = new Set<string>(doc.persons.map((p) => p.id));
  const accounts = new Map<string, Account>(doc.accounts.map((a) => [a.id, a]));
  const linked = new Set<string>();
  const holdings = new Map<string, Asset | Liability>();
  const link = (accountId: Id<"account"> | null, currencyCode: CurrencyCode, allowed: ReadonlySet<string>, path: string) => {
    if (accountId === null) return;
    const account = accounts.get(accountId);
    if (!account) fail(`${path}.accountId`, "refers to an account that does not exist");
    if (!allowed.has(account.type)) fail(`${path}.accountId`, `a ${account.type} account can't be this kind of holding`);
    if (account.currency !== currencyCode) fail(`${path}.currency`, "must match the linked account's currency");
    if (linked.has(accountId)) fail(`${path}.accountId`, "this account is already linked to another asset or debt");
    linked.add(accountId);
  };
  doc.assets.forEach((a, i) => {
    const path = `workspace.assets[${i}]`;
    a.ownerIds.forEach((p, j) => {
      if (!persons.has(p)) fail(`${path}.ownerIds[${j}]`, "refers to a person who does not exist");
    });
    link(a.accountId, a.currency, ASSET_ACCOUNT_TYPES, path);
    holdings.set(a.id, a);
  });
  doc.liabilities.forEach((l, i) => {
    const path = `workspace.liabilities[${i}]`;
    l.ownerIds.forEach((p, j) => {
      if (!persons.has(p)) fail(`${path}.ownerIds[${j}]`, "refers to a person who does not exist");
    });
    link(l.accountId, l.currency, DEBT_ACCOUNT_TYPES, path);
    if (l.propertyId !== null) {
      const property = doc.assets.find((a) => a.id === l.propertyId);
      if (!property) fail(`${path}.propertyId`, "refers to a property that does not exist");
      if (property.type !== "property") fail(`${path}.propertyId`, "a debt can only be secured on a property");
      if (property.noMortgage) fail(`${path}.propertyId`, "the property is marked as having no mortgage");
    }
    if (l.terms?.paymentSeriesId && !doc.recurring.some((r) => r.id === l.terms?.paymentSeriesId)) fail(`${path}.terms.paymentSeriesId`, "refers to a regular payment that does not exist");
    holdings.set(l.id, l);
  });
  const series = new Map<string, number>();
  doc.liabilities.forEach((l, i) => {
    const s = l.terms?.paymentSeriesId;
    if (!s) return;
    if (series.has(s)) fail(`workspace.liabilities[${i}].terms.paymentSeriesId`, "one regular payment can't pay two debts");
    series.set(s, i);
  });
  const valuations = new Map<string, Valuation>(doc.valuations.map((v) => [v.id, v]));
  const corrected = new Set<string>();
  doc.valuations.forEach((v, i) => {
    const path = `workspace.valuations[${i}]`;
    if (!holdings.has(v.holdingId)) fail(`${path}.holdingId`, "refers to an asset or debt that does not exist");
    if (v.corrects !== null) {
      const target = valuations.get(v.corrects);
      if (!target) fail(`${path}.corrects`, "refers to an observation that does not exist");
      if (target.holdingId !== v.holdingId) fail(`${path}.corrects`, "corrects an observation of a different holding");
      if (target.id === v.id) fail(`${path}.corrects`, "can't correct itself");
      if (corrected.has(v.corrects)) fail(`${path}.corrects`, "that observation was already corrected");
      corrected.add(v.corrects);
    }
  });
  // No correction cycles.
  for (const v of doc.valuations) {
    const seen = new Set<string>();
    let cur: Valuation | undefined = v;
    while (cur?.corrects) {
      if (seen.has(cur.id)) fail("workspace.valuations", "corrections refer to each other in a loop");
      seen.add(cur.id);
      cur = valuations.get(cur.corrects);
    }
  }
  doc.earmarks.forEach((e, i) => {
    const path = `workspace.earmarks[${i}]`;
    if (e.accountId === null) return;
    const account = accounts.get(e.accountId);
    if (!account) fail(`${path}.accountId`, "refers to an account that does not exist");
    if (account.currency !== e.currency) fail(`${path}.currency`, "must match the account's currency");
  });
}

function checkCashflowRelations(doc: Omit<WorkspaceDocument, "audit">, accounts: ReadonlyMap<string, Account>): void {
  const identities = new Set<string>();
  doc.recurring.forEach((r, i) => {
    const path = `workspace.recurring[${i}]`;
    if (r.accountId !== null && !accounts.has(r.accountId)) fail(`${path}.accountId`, "refers to an account that does not exist");
    for (const key of [r.payeeKey, ...r.mergedKeys]) {
      const identity = `${key}|${r.direction}|${r.currency}|${r.accountId ?? ""}|${r.amountMin ?? ""}|${r.amountMax ?? ""}`;
      if (identities.has(identity)) fail(path, "the same payments are already in another regular payment");
      identities.add(identity);
    }
  });
  const tags = new Set<string>();
  doc.spendingTypeRules.forEach((r, i) => {
    const key = `${r.payeeKey}|${r.direction}`;
    if (tags.has(key)) fail(`workspace.spendingTypeRules[${i}]`, "recorded twice");
    tags.add(key);
  });
  doc.cashflow.coverExcludedAccountIds.forEach((a, i) => {
    if (!accounts.has(a)) fail(`workspace.cashflow.coverExcludedAccountIds[${i}]`, "refers to an account that does not exist");
  });
}

function transactionIds(value: unknown, path: string, min: number): Id<"transaction">[] {
  const list = array(value, path, MAX_LINK_LEGS).map((v, i) => id("transaction", v, `${path}[${i}]`));
  if (list.length < min) fail(path, `expected at least ${min}`);
  if (new Set(list).size !== list.length) fail(path, "lists a transaction twice");
  return list;
}

function link(value: unknown, path: string): Link {
  const o = object(value, path, ["id", "outIds", "inIds", "origin", "confirmed", "evidence", "createdAt"]);
  const evidence = array(o.evidence, `${path}.evidence`, MATCH_EVIDENCE.length).map((e, i) => oneOf<MatchEvidence>(e, `${path}.evidence[${i}]`, MATCH_EVIDENCE));
  if (new Set(evidence).size !== evidence.length) fail(`${path}.evidence`, "lists a reason twice");
  const origin = oneOf<LinkOrigin>(o.origin, `${path}.origin`, LINK_ORIGINS);
  const confirmed = bool(o.confirmed, `${path}.confirmed`);
  if (origin === "owner" && !confirmed) fail(`${path}.confirmed`, "a match made by the owner is always confirmed");
  return {
    id: id("link", o.id, `${path}.id`),
    outIds: transactionIds(o.outIds, `${path}.outIds`, 1),
    inIds: transactionIds(o.inIds, `${path}.inIds`, 1),
    origin,
    confirmed,
    evidence,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function dismissedMatch(value: unknown, path: string): DismissedMatch {
  const o = object(value, path, ["ids", "at"]);
  const ids = transactionIds(o.ids, `${path}.ids`, 2);
  if (ids.some((x, i) => i > 0 && (ids[i - 1] as string) > x)) fail(`${path}.ids`, "expected sorted identifiers");
  return { ids, at: instant(o.at, `${path}.at`) };
}

const RATE = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/;

function fxRate(value: unknown, path: string): FxRate {
  const o = object(value, path, ["id", "from", "to", "rate", "date", "note", "createdAt"]);
  const from = currency(o.from, `${path}.from`);
  const to = currency(o.to, `${path}.to`);
  if (from === to) fail(`${path}.to`, "a rate needs two different currencies");
  if (typeof o.rate !== "string" || !RATE.test(o.rate) || !/[1-9]/.test(o.rate)) fail(`${path}.rate`, "expected a positive decimal number");
  return {
    id: id("fxRate", o.id, `${path}.id`),
    from,
    to,
    rate: o.rate,
    date: optionalDate(o.date, `${path}.date`),
    note: text(o.note, `${path}.note`, FX_NOTE_MAX_LENGTH, true),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function columnMap(value: unknown, path: string): CsvColumnMap {
  const o = object(value, path, ["date", "postedDate", "description", "amount", "moneyIn", "moneyOut", "balance", "typeCode", "reference", "accountNumber"]);
  const map: CsvColumnMap = {
    date: integer(o.date, `${path}.date`, 0, 199),
    postedDate: optionalColumn(o.postedDate, `${path}.postedDate`),
    description: integer(o.description, `${path}.description`, 0, 199),
    amount: optionalColumn(o.amount, `${path}.amount`),
    moneyIn: optionalColumn(o.moneyIn, `${path}.moneyIn`),
    moneyOut: optionalColumn(o.moneyOut, `${path}.moneyOut`),
    balance: optionalColumn(o.balance, `${path}.balance`),
    typeCode: optionalColumn(o.typeCode, `${path}.typeCode`),
    reference: optionalColumn(o.reference, `${path}.reference`),
    accountNumber: optionalColumn(o.accountNumber, `${path}.accountNumber`),
  };
  if (map.amount === null && map.moneyIn === null && map.moneyOut === null) fail(path, "needs an amount column or money in/out columns");
  if (map.amount !== null && (map.moneyIn !== null || map.moneyOut !== null)) fail(path, "has both a single amount column and money in/out columns");
  return map;
}

function csvLayout(value: unknown, path: string): CsvLayout {
  const o = object(value, path, [
    "id", "name", "provider", "hasHeader", "headers", "columnCount", "columns", "dateOrder", "amountSign", "decimalSeparator", "currency", "createdAt",
  ]);
  const columnCount = integer(o.columnCount, `${path}.columnCount`, 1, 200);
  const hasHeader = bool(o.hasHeader, `${path}.hasHeader`);
  const headers = array(o.headers, `${path}.headers`, 200).map((h, i) => text(h, `${path}.headers[${i}]`, 200, true));
  if (hasHeader && headers.length !== columnCount) fail(`${path}.headers`, "does not match columnCount");
  if (!hasHeader && headers.length !== 0) fail(`${path}.headers`, "must be empty when there is no header row");
  const columns = columnMap(o.columns, `${path}.columns`);
  for (const [key, col] of Object.entries(columns)) {
    if (col !== null && col >= columnCount) fail(`${path}.columns.${key}`, "is beyond the last column");
  }
  if (o.decimalSeparator !== "." && o.decimalSeparator !== ",") fail(`${path}.decimalSeparator`, "expected . or ,");
  return {
    id: id("csvLayout", o.id, `${path}.id`),
    name: text(o.name, `${path}.name`, NICKNAME_MAX_LENGTH),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    hasHeader,
    headers,
    columnCount,
    columns,
    dateOrder: oneOf<CsvDateOrder>(o.dateOrder, `${path}.dateOrder`, CSV_DATE_ORDERS),
    amountSign: oneOf<CsvAmountSign>(o.amountSign, `${path}.amountSign`, CSV_AMOUNT_SIGNS),
    decimalSeparator: o.decimalSeparator,
    currency: currency(o.currency, `${path}.currency`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function pdfLayoutColumn(value: unknown, path: string): PdfLayoutColumn {
  const o = object(value, path, ["role", "from", "to"]);
  const from = integer(o.from, `${path}.from`, 0, 10_000);
  const to = integer(o.to, `${path}.to`, 0, 10_000);
  if (to <= from) fail(`${path}.to`, "must be after from");
  return { role: oneOf<PdfColumnRole>(o.role, `${path}.role`, PDF_COLUMN_ROLES), from, to };
}

function pdfLayout(value: unknown, path: string): PdfLayout {
  const o = object(value, path, ["id", "name", "provider", "headerSignature", "columns", "kind", "amountSign", "dateOrder", "decimalSeparator", "createdAt"]);
  const columns = array(o.columns, `${path}.columns`, MAX_PDF_LAYOUT_COLUMNS).map((c, i) => pdfLayoutColumn(c, `${path}.columns[${i}]`));
  const roles = columns.map((c) => c.role).filter((r) => r !== "ignore");
  if (new Set(roles).size !== roles.length) fail(`${path}.columns`, "uses a column role twice");
  if (!roles.includes("date") || !roles.includes("description")) fail(`${path}.columns`, "needs a date and a description column");
  const hasAmount = roles.includes("amount");
  const hasInOut = roles.includes("moneyIn") || roles.includes("moneyOut");
  if (hasAmount === hasInOut) fail(`${path}.columns`, "needs either an amount column or money in/out columns");
  for (let i = 1; i < columns.length; i++) {
    if ((columns[i]?.from ?? 0) < (columns[i - 1]?.to ?? 0)) fail(`${path}.columns[${i}]`, "overlaps the column before");
  }
  if (o.decimalSeparator !== "." && o.decimalSeparator !== ",") fail(`${path}.decimalSeparator`, "expected . or ,");
  if (o.kind !== "deposit" && o.kind !== "card") fail(`${path}.kind`, "expected deposit or card");
  return {
    id: id("pdfLayout", o.id, `${path}.id`),
    name: text(o.name, `${path}.name`, NICKNAME_MAX_LENGTH),
    provider: optionalText(o.provider, `${path}.provider`, PROVIDER_MAX_LENGTH),
    headerSignature: text(o.headerSignature, `${path}.headerSignature`, 400, true),
    columns,
    kind: o.kind,
    amountSign: oneOf<CsvAmountSign>(o.amountSign, `${path}.amountSign`, CSV_AMOUNT_SIGNS),
    dateOrder: oneOf<CsvDateOrder>(o.dateOrder, `${path}.dateOrder`, CSV_DATE_ORDERS),
    decimalSeparator: o.decimalSeparator,
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

/** Cross-record rules (Appendix A: valid relation constraints). */
function checkRelations(doc: Omit<WorkspaceDocument, "audit">): void {
  const persons = new Set<string>(doc.persons.map((p) => p.id));
  const accounts = new Map<string, Account>(doc.accounts.map((a) => [a.id, a]));
  const statements = new Map<string, Statement>(doc.statements.map((s) => [s.id, s]));
  const transactions = new Map<string, Transaction>(doc.transactions.map((t) => [t.id, t]));
  const fingerprints = new Set<string>();

  doc.accounts.forEach((a, i) => {
    a.ownerIds.forEach((p, j) => {
      if (!persons.has(p)) fail(`workspace.accounts[${i}].ownerIds[${j}]`, "refers to a person who does not exist");
    });
    for (const known of [a.identity, ...a.identityAliases]) {
      if (!known) continue;
      if (fingerprints.has(known.fingerprint)) fail(`workspace.accounts[${i}].identity`, "another account has the same account number");
      fingerprints.add(known.fingerprint);
    }
  });
  const hashes = new Set<string>();
  doc.statements.forEach((s, i) => {
    const path = `workspace.statements[${i}]`;
    if (hashes.has(s.fileSha256)) fail(`${path}.fileSha256`, "the same file is recorded twice");
    hashes.add(s.fileSha256);
    if (s.accountId !== null) {
      const a = accounts.get(s.accountId);
      if (!a) fail(`${path}.accountId`, "refers to an account that does not exist");
      if (a.currency !== s.currency) fail(`${path}.currency`, "differs from the account's currency");
    }
  });
  doc.transactions.forEach((t, i) => {
    const path = `workspace.transactions[${i}]`;
    if (t.origin === "import") {
      if (t.statementId === null) fail(`${path}.statementId`, "an imported transaction needs its statement");
      const s = statements.get(t.statementId);
      if (!s) fail(`${path}.statementId`, "refers to a statement that does not exist");
      if (t.accountId !== s.accountId) fail(`${path}.accountId`, "differs from its statement's account");
      if (t.currency !== s.currency) fail(`${path}.currency`, "differs from its statement's currency");
      if (t.sourceRow === null) fail(`${path}.sourceRow`, "an imported transaction needs its source row");
    } else {
      if (t.statementId !== null) fail(`${path}.statementId`, "a manual transaction has no statement");
      if (t.accountId === null) fail(`${path}.accountId`, "a manual transaction needs an account");
      if (t.duplicateOf !== null) fail(`${path}.duplicateOf`, "manual transactions are never marked as duplicates");
    }
    if (t.accountId !== null) {
      const a = accounts.get(t.accountId);
      if (!a) fail(`${path}.accountId`, "refers to an account that does not exist");
      if (a.currency !== t.currency) fail(`${path}.currency`, "differs from the account's currency");
    }
    if (t.duplicateOf !== null) {
      const original = transactions.get(t.duplicateOf);
      if (!original || original.id === t.id) fail(`${path}.duplicateOf`, "refers to a transaction that does not exist");
      if (original.duplicateOf !== null) fail(`${path}.duplicateOf`, "refers to a row that is itself a duplicate");
      if (original.accountId !== t.accountId || t.accountId === null) fail(`${path}.duplicateOf`, "refers to a row in another account");
    }
  });

  // Links: each side exists and counts, money leaves on one side and arrives
  // on the other, the two sides are different accounts, a transaction is in
  // at most one link, and in one currency the two sides total the same.
  const linked = new Set<string>();
  doc.links.forEach((l, i) => {
    const path = `workspace.links[${i}]`;
    const legs = (ids: readonly string[], side: "outIds" | "inIds") =>
      ids.map((x, j) => {
        const t = transactions.get(x);
        if (!t) fail(`${path}.${side}[${j}]`, "refers to a transaction that does not exist");
        if (linked.has(x)) fail(`${path}.${side}[${j}]`, "the transaction is already in another match");
        linked.add(x);
        if (t.duplicateOf !== null) fail(`${path}.${side}[${j}]`, "refers to a row hidden as a duplicate");
        if (t.accountId === null) fail(`${path}.${side}[${j}]`, "refers to a transaction without an account");
        if (side === "outIds" ? t.amount >= 0 : t.amount <= 0) fail(`${path}.${side}[${j}]`, side === "outIds" ? "expected money out" : "expected money in");
        return t;
      });
    const outs = legs(l.outIds, "outIds");
    const ins = legs(l.inIds, "inIds");
    const outAccounts = new Set(outs.map((t) => t.accountId));
    if (ins.some((t) => outAccounts.has(t.accountId))) fail(`${path}.inIds`, "money can't move from an account to itself");
    const currencies = new Set([...outs, ...ins].map((t) => t.currency));
    if (currencies.size === 1) {
      const out = outs.reduce((sum, t) => sum - t.amount, 0);
      const into = ins.reduce((sum, t) => sum + t.amount, 0);
      if (out !== into) fail(`${path}`, "the two sides of a match in one currency must total the same");
    } else if (new Set(outs.map((t) => t.currency)).size !== 1 || new Set(ins.map((t) => t.currency)).size !== 1) {
      fail(`${path}`, "each side of a match across currencies must be in one currency");
    }
  });
  checkCategoryRelations(doc, accounts, linked);
  checkCashflowRelations(doc, accounts);
  const dismissed = new Set<string>();
  doc.dismissedMatches.forEach((d, i) => {
    const key = d.ids.join("|");
    if (dismissed.has(key)) fail(`workspace.dismissedMatches[${i}]`, "recorded twice");
    dismissed.add(key);
  });
}

function auditEntry(value: unknown, path: string): AuditEntry {
  const o = object(value, path, ["id", "at", "action", "detail"]);
  return {
    id: id("audit", o.id, `${path}.id`),
    at: instant(o.at, `${path}.at`),
    action: oneOf<AuditAction>(o.action, `${path}.action`, AUDIT_ACTIONS),
    detail: text(o.detail, `${path}.detail`, AUDIT_DETAIL_MAX_LENGTH, true),
  };
}

function unique<T extends { id: string }>(items: readonly T[], path: string): void {
  const seen = new Set<string>();
  for (const [index, item] of items.entries()) {
    if (seen.has(item.id)) fail(`${path}[${index}].id`, "duplicate identifier");
    seen.add(item.id);
  }
}

/** Categories, assignments, splits, rules, beneficiaries and monthly amounts (Phase 5). */
function checkCategoryRelations(
  doc: Omit<WorkspaceDocument, "audit">,
  accounts: ReadonlyMap<string, Account>,
  linked: ReadonlySet<string>,
): void {
  const categories = new Map<string, Category>(doc.categories.map((c) => [c.id, c]));
  const keys = new Set<string>();
  const names = new Set<string>();
  doc.categories.forEach((c, i) => {
    const path = `workspace.categories[${i}]`;
    if (c.key !== null) {
      if (keys.has(c.key)) fail(`${path}.key`, "recorded twice");
      keys.add(c.key);
    }
    const name = `${c.parentId ?? ""}|${c.name.toLowerCase()}`;
    if (names.has(name)) fail(`${path}.name`, "another category with the same parent has this name");
    names.add(name);
    if (c.parentId !== null) {
      const parent = categories.get(c.parentId);
      if (!parent) fail(`${path}.parentId`, "refers to a category that does not exist");
      if (parent.id === c.id || parent.parentId !== null) fail(`${path}.parentId`, "subcategories go one level deep");
      if (parent.group !== c.group) fail(`${path}.parentId`, "a subcategory is in the same group as its parent");
    }
  });
  for (const b of BUILT_IN_CATEGORIES) if (!keys.has(b.key)) fail("workspace.categories", `the built-in category "${b.key}" is missing`);
  const beneficiaries = new Set<string>(doc.beneficiaries.map((b) => b.id));
  const rules = new Set<string>(doc.rules.map((r) => r.id));
  const parts = new Set<string>();
  const categoryFor = (categoryId: string, amount: number, path: string): Category => {
    const c = categories.get(categoryId);
    if (!c) fail(path, "refers to a category that does not exist");
    const problem = directionProblem(c.group, amount);
    if (problem) fail(path, problem);
    return c;
  };
  doc.transactions.forEach((t, i) => {
    const path = `workspace.transactions[${i}]`;
    if (t.category) {
      const c = categoryFor(t.category.categoryId, t.amount, `${path}.category.categoryId`);
      if (t.category.ruleId !== null && !rules.has(t.category.ruleId)) fail(`${path}.category.ruleId`, "refers to a rule that does not exist");
      if (t.category.beneficiaryId !== null && !beneficiaries.has(t.category.beneficiaryId)) fail(`${path}.category.beneficiaryId`, "refers to a beneficiary who does not exist");
      if (linked.has(t.id) && t.category.source !== "automatic" && !LINKABLE_GROUPS.has(c.group)) {
        fail(`${path}.category`, "a matched transfer can't also be spending or income");
      }
    }
    if (t.suggestion) categoryFor(t.suggestion.categoryId, t.amount, `${path}.suggestion.categoryId`);
    if (t.splits !== null) {
      if (t.splits.length < 2) fail(`${path}.splits`, "a split has at least two parts");
      if (t.category !== null) fail(`${path}.category`, "a split transaction has its categories on its parts");
      if (linked.has(t.id)) fail(`${path}.splits`, "a matched transfer can't be split");
      let total = 0;
      t.splits.forEach((p, j) => {
        const pp = `${path}.splits[${j}]`;
        if (parts.has(p.id)) fail(`${pp}.id`, "duplicate identifier");
        parts.add(p.id);
        if (p.amount === 0 || Math.sign(p.amount) !== Math.sign(t.amount)) fail(`${pp}.amount`, "each part goes the same way as the transaction and isn't zero");
        total += p.amount;
        if (p.categoryId !== null) categoryFor(p.categoryId, p.amount, `${pp}.categoryId`);
        if (p.beneficiaryId !== null && !beneficiaries.has(p.beneficiaryId)) fail(`${pp}.beneficiaryId`, "refers to a beneficiary who does not exist");
      });
      if (total !== t.amount) fail(`${path}.splits`, "the parts must add up exactly to the transaction");
    }
  });
  doc.rules.forEach((r, i) => {
    const path = `workspace.rules[${i}]`;
    const c = categories.get(r.categoryId);
    if (!c) fail(`${path}.categoryId`, "refers to a category that does not exist");
    const dirs = r.match.direction === "any" ? [-1, 1] : [r.match.direction === "in" ? 1 : -1];
    for (const d of dirs) {
      const problem = directionProblem(c.group, d);
      if (problem) fail(`${path}.categoryId`, `${problem}${r.match.direction === "any" ? " Make the rule for money in or money out only." : ""}`);
    }
    if (r.match.accountId !== null && !accounts.has(r.match.accountId)) fail(`${path}.match.accountId`, "refers to an account that does not exist");
    if (r.beneficiaryId !== null && !beneficiaries.has(r.beneficiaryId)) fail(`${path}.beneficiaryId`, "refers to a beneficiary who does not exist");
  });
  const budgetKeys = new Set<string>();
  doc.budgets.forEach((b, i) => {
    const path = `workspace.budgets[${i}]`;
    const c = categories.get(b.categoryId);
    if (!c) fail(`${path}.categoryId`, "refers to a category that does not exist");
    if (!SPENDING_GROUPS.has(c.group)) fail(`${path}.categoryId`, "monthly amounts are for spending, giving, tax or charges categories");
    const key = `${b.categoryId}|${b.currency}|${b.fromMonth}`;
    if (budgetKeys.has(key)) fail(path, "recorded twice");
    budgetKeys.add(key);
  });
}

// ── Planning: children, goals, milestones, allocations, planned items (data version 8) ──

function inflationChoice(value: unknown, path: string): InflationChoice {
  const o = object(value, path, ["mode", "rate"]);
  const mode = oneOf<InflationMode>(o.mode, `${path}.mode`, INFLATION_MODES);
  const rate = optionalPercent(o.rate, `${path}.rate`);
  if ((mode === "own") !== (rate !== null)) fail(`${path}.rate`, "is given only for the owner's own rate");
  return { mode, rate };
}

function plainNote(value: unknown, path: string, allowEmpty = true): string {
  const t = text(value, path, NOTE_MAX_LENGTH, allowEmpty);
  if (LONG_NUMBER.test(t)) fail(path, "must not contain account or phone numbers");
  return t;
}

function planningSettings(value: unknown, path: string): PlanningSettings {
  const o = object(value, path, ["inflationRate", "inflationBaseDate", "inflationPeriods", "forecastBasis", "normalMonths", "normalMethod", "horizonMonths"]);
  const inflationPeriods = array(o.inflationPeriods, `${path}.inflationPeriods`, MAX_INFLATION_PERIODS).map((v, i) => {
    const q = object(v, `${path}.inflationPeriods[${i}]`, ["from", "rate"]);
    return { from: date(q.from, `${path}.inflationPeriods[${i}].from`), rate: percentText(q.rate, `${path}.inflationPeriods[${i}].rate`) };
  });
  inflationPeriods.forEach((q, i) => {
    const prev = inflationPeriods[i - 1];
    if (prev && q.from <= prev.from) fail(`${path}.inflationPeriods[${i}].from`, "periods must be in date order, one per date");
  });
  const normalMonths = o.normalMonths === null ? null : (integer(o.normalMonths, `${path}.normalMonths`, 3, 12) as 3 | 6 | 12);
  if (normalMonths !== null && ![3, 6, 12].includes(normalMonths)) fail(`${path}.normalMonths`, "expected 3, 6 or 12");
  const normalMethod = o.normalMethod === null ? null : oneOf<"median" | "mean">(o.normalMethod, `${path}.normalMethod`, ["median", "mean"]);
  if ((normalMonths === null) !== (normalMethod === null)) fail(`${path}.normalMethod`, "months and method are chosen together");
  const inflationRate = optionalPercent(o.inflationRate, `${path}.inflationRate`);
  if (inflationRate === null && inflationPeriods.length > 0) fail(`${path}.inflationPeriods`, "later rates need a household rate");
  return {
    inflationRate,
    inflationBaseDate: optionalDate(o.inflationBaseDate, `${path}.inflationBaseDate`),
    inflationPeriods,
    forecastBasis: oneOf<ForecastBasis>(o.forecastBasis, `${path}.forecastBasis`, FORECAST_BASES),
    normalMonths,
    normalMethod,
    horizonMonths: integer(o.horizonMonths, `${path}.horizonMonths`, MIN_HORIZON_MONTHS, MAX_HORIZON_MONTHS),
  };
}

function childRecord(value: unknown, path: string): Child {
  const o = object(value, path, ["id", "nickname", "birthYear", "beneficiaryId", "note", "createdAt", "updatedAt"]);
  const nickname = text(o.nickname, `${path}.nickname`, 80);
  if (LONG_NUMBER.test(nickname)) fail(`${path}.nickname`, "must not contain account or phone numbers");
  return {
    id: id("child", o.id, `${path}.id`),
    nickname,
    birthYear: o.birthYear === null ? null : integer(o.birthYear, `${path}.birthYear`, 1900, 2200),
    beneficiaryId: optionalId("beneficiary", o.beneficiaryId, `${path}.beneficiaryId`),
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function goalRecord(value: unknown, path: string): Goal {
  const o = object(value, path, ["id", "name", "childId", "kind", "currency", "target", "targetDate", "priceBasis", "priceDate", "inflation", "monthlySaving", "savingFrom", "savingUntil", "assumedReturn", "status", "note", "createdAt", "updatedAt"]);
  const savingFrom = optionalDate(o.savingFrom, `${path}.savingFrom`);
  const savingUntil = optionalDate(o.savingUntil, `${path}.savingUntil`);
  if (savingFrom && savingUntil && savingUntil < savingFrom) fail(`${path}.savingUntil`, "is before the saving starts");
  const monthlySaving = o.monthlySaving === null ? null : positiveMinor(o.monthlySaving, `${path}.monthlySaving`);
  if (monthlySaving === null && (savingFrom !== null || savingUntil !== null)) fail(`${path}.savingFrom`, "saving dates need a monthly amount");
  return {
    id: id("goal", o.id, `${path}.id`),
    name: plainNote(o.name, `${path}.name`, false),
    childId: optionalId("child", o.childId, `${path}.childId`),
    kind: oneOf<GoalKind>(o.kind, `${path}.kind`, GOAL_KINDS),
    currency: currency(o.currency, `${path}.currency`),
    target: o.target === null ? null : positiveMinor(o.target, `${path}.target`),
    targetDate: optionalDate(o.targetDate, `${path}.targetDate`),
    priceBasis: oneOf<PriceBasis>(o.priceBasis, `${path}.priceBasis`, PRICE_BASES),
    priceDate: date(o.priceDate, `${path}.priceDate`),
    inflation: inflationChoice(o.inflation, `${path}.inflation`),
    monthlySaving,
    savingFrom,
    savingUntil,
    assumedReturn: optionalPercent(o.assumedReturn, `${path}.assumedReturn`),
    status: oneOf<GoalStatus>(o.status, `${path}.status`, GOAL_STATUSES),
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function milestoneRecord(value: unknown, path: string): Milestone {
  const o = object(value, path, ["id", "goalId", "name", "currency", "amount", "frequency", "date", "until", "priceBasis", "priceDate", "inflation", "verification", "note", "createdAt", "updatedAt"]);
  const frequency = oneOf<MilestoneFrequency>(o.frequency, `${path}.frequency`, MILESTONE_FREQUENCIES);
  const first = date(o.date, `${path}.date`);
  const until = optionalDate(o.until, `${path}.until`);
  if (frequency === "once" && until !== null) fail(`${path}.until`, "a one-off has no end date");
  if (frequency !== "once" && until === null) fail(`${path}.until`, "a repeating cost needs its last date");
  if (until !== null && until < first) fail(`${path}.until`, "is before the first payment");
  return {
    id: id("milestone", o.id, `${path}.id`),
    goalId: optionalId("goal", o.goalId, `${path}.goalId`),
    name: plainNote(o.name, `${path}.name`, false),
    currency: currency(o.currency, `${path}.currency`),
    amount: positiveMinor(o.amount, `${path}.amount`),
    frequency,
    date: first,
    until,
    priceBasis: oneOf<PriceBasis>(o.priceBasis, `${path}.priceBasis`, PRICE_BASES),
    priceDate: date(o.priceDate, `${path}.priceDate`),
    inflation: inflationChoice(o.inflation, `${path}.inflation`),
    verification: oneOf<Verification>(o.verification, `${path}.verification`, VERIFICATIONS),
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function allocationRecord(value: unknown, path: string): Allocation {
  const o = object(value, path, ["id", "earmarkId", "goalId", "amount", "createdAt"]);
  return {
    id: id("allocation", o.id, `${path}.id`),
    earmarkId: id("earmark", o.earmarkId, `${path}.earmarkId`),
    goalId: id("goal", o.goalId, `${path}.goalId`),
    amount: positiveMinor(o.amount, `${path}.amount`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
  };
}

function plannedItemRecord(value: unknown, path: string): PlannedItem {
  const o = object(value, path, ["id", "name", "direction", "amount", "currency", "frequency", "start", "end", "priceBasis", "priceDate", "inflation", "flexibility", "personId", "replacesSeriesId", "note", "createdAt", "updatedAt"]);
  const frequency = oneOf<PlanFrequency>(o.frequency, `${path}.frequency`, PLAN_FREQUENCIES);
  const start = date(o.start, `${path}.start`);
  const end = optionalDate(o.end, `${path}.end`);
  if (frequency === "once" && end !== null) fail(`${path}.end`, "a one-off has no end date");
  if (end !== null && end < start) fail(`${path}.end`, "is before the start");
  const replacesSeriesId = optionalId("recurring", o.replacesSeriesId, `${path}.replacesSeriesId`);
  const amount = integer(o.amount, `${path}.amount`, 0, Number.MAX_SAFE_INTEGER);
  if (amount === 0 && replacesSeriesId === null) fail(`${path}.amount`, "is zero only when it ends a regular payment");
  return {
    id: id("commitment", o.id, `${path}.id`),
    name: plainNote(o.name, `${path}.name`, false),
    direction: oneOf<PlanDirection>(o.direction, `${path}.direction`, PLAN_DIRECTIONS),
    amount,
    currency: currency(o.currency, `${path}.currency`),
    frequency,
    start,
    end,
    priceBasis: oneOf<PriceBasis>(o.priceBasis, `${path}.priceBasis`, PRICE_BASES),
    priceDate: date(o.priceDate, `${path}.priceDate`),
    inflation: inflationChoice(o.inflation, `${path}.inflation`),
    flexibility: oneOf<Flexibility>(o.flexibility, `${path}.flexibility`, FLEXIBILITIES),
    personId: optionalId("person", o.personId, `${path}.personId`),
    replacesSeriesId,
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function checkPlanningRelations(doc: Omit<WorkspaceDocument, "audit">): void {
  const beneficiaries = new Set<string>(doc.beneficiaries.map((b) => b.id));
  const children = new Set<string>(doc.children.map((c) => c.id));
  const goals = new Map(doc.goals.map((g) => [g.id as string, g]));
  const persons = new Set<string>(doc.persons.map((p) => p.id));
  const series = new Set<string>(doc.recurring.map((r) => r.id));
  const linkedBeneficiaries = new Set<string>();
  doc.children.forEach((c, i) => {
    if (c.beneficiaryId === null) return;
    if (!beneficiaries.has(c.beneficiaryId)) fail(`workspace.children[${i}].beneficiaryId`, "refers to a beneficiary who does not exist");
    if (linkedBeneficiaries.has(c.beneficiaryId)) fail(`workspace.children[${i}].beneficiaryId`, "is already linked to another child");
    linkedBeneficiaries.add(c.beneficiaryId);
  });
  doc.goals.forEach((g, i) => {
    if (g.childId !== null && !children.has(g.childId)) fail(`workspace.goals[${i}].childId`, "refers to a child who does not exist");
  });
  doc.milestones.forEach((m, i) => {
    if (m.goalId !== null && !goals.has(m.goalId)) fail(`workspace.milestones[${i}].goalId`, "refers to a goal that does not exist");
  });
  const earmarks = new Map(doc.earmarks.map((e) => [e.id as string, e]));
  const allocated = new Map<string, number>();
  const pairs = new Set<string>();
  doc.allocations.forEach((a, i) => {
    const path = `workspace.allocations[${i}]`;
    const e = earmarks.get(a.earmarkId);
    if (!e) fail(`${path}.earmarkId`, "refers to money set aside that does not exist");
    if (!goals.has(a.goalId)) fail(`${path}.goalId`, "refers to a goal that does not exist");
    const pair = `${a.earmarkId}|${a.goalId}`;
    if (pairs.has(pair)) fail(path, "the same money set aside is allocated to the same goal twice");
    pairs.add(pair);
    const total = (allocated.get(a.earmarkId) ?? 0) + a.amount;
    if (total > e.amount) fail(`${path}.amount`, "allocations add up to more than the amount set aside");
    allocated.set(a.earmarkId, total);
  });
  doc.plannedItems.forEach((p, i) => {
    if (p.personId !== null && !persons.has(p.personId)) fail(`workspace.plannedItems[${i}].personId`, "refers to a person who does not exist");
    if (p.replacesSeriesId !== null && !series.has(p.replacesSeriesId)) fail(`workspace.plannedItems[${i}].replacesSeriesId`, "refers to a regular payment that does not exist");
  });
}

// ── Scenarios, packs, decisions and snapshots (version 9) ───────────────────

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A change in percent, up to 2 decimals: −100 (stops) to +1,000. */
function percentChange(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < -100 || value > MAX_CHANGE_PERCENT || Number(value.toFixed(2)) !== value) fail(path, `expected a percentage from -100 to ${MAX_CHANGE_PERCENT}, up to 2 decimals`);
  return value;
}

/** An assumed annual return, which may be a loss. */
function returnText(value: unknown, path: string): string {
  if (typeof value !== "string" || !RETURN_TEXT.test(value) || Number(value) <= -100) fail(path, "expected an annual return such as 5 or -10");
  return value;
}

function dateRange(from: unknown, until: unknown, path: string): { from: LocalDate; until: LocalDate | null } {
  const start = date(from, `${path}.from`);
  const end = optionalDate(until, `${path}.until`);
  if (end !== null && end < start) fail(`${path}.until`, "is before the start");
  return { from: start, until: end };
}

function inflationPeriodList(value: unknown, path: string): { from: LocalDate; rate: string }[] {
  const periods = array(value, path, MAX_INFLATION_PERIODS).map((v, i) => {
    const q = object(v, `${path}[${i}]`, ["from", "rate"]);
    return { from: date(q.from, `${path}[${i}].from`), rate: percentText(q.rate, `${path}[${i}].rate`) };
  });
  periods.forEach((q, i) => {
    const prev = periods[i - 1];
    if (prev && q.from <= prev.from) fail(`${path}[${i}].from`, "periods must be in date order, one per date");
  });
  return periods;
}

function scenarioChange(value: unknown, path: string): ScenarioChange {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "expected an object");
  const kind = oneOf<ScenarioChangeKind>((value as Obj).kind, `${path}.kind`, SCENARIO_CHANGE_KINDS);
  const read = (...keys: string[]) => object(value, path, ["kind", ...keys]);
  switch (kind) {
    case "inflation": {
      const o = read("rate", "periods");
      return { kind, rate: percentText(o.rate, `${path}.rate`), periods: inflationPeriodList(o.periods, `${path}.periods`) };
    }
    case "fx": {
      const o = read("currency", "percent");
      const percent = percentChange(o.percent, `${path}.percent`);
      if (percent === -100) fail(`${path}.percent`, "a currency can't lose all its value");
      return { kind, currency: currency(o.currency, `${path}.currency`), percent };
    }
    case "income": {
      const o = read("seriesId", "percent", "from", "until");
      return { kind, seriesId: optionalId("recurring", o.seriesId, `${path}.seriesId`), percent: percentChange(o.percent, `${path}.percent`), ...dateRange(o.from, o.until, path) };
    }
    case "everyday": {
      const o = read("percent", "from", "until");
      return { kind, percent: percentChange(o.percent, `${path}.percent`), ...dateRange(o.from, o.until, path) };
    }
    case "item": {
      const o = read("name", "direction", "amount", "currency", "frequency", "start", "end", "inflated");
      const frequency = oneOf<PlanFrequency>(o.frequency, `${path}.frequency`, PLAN_FREQUENCIES);
      const start = date(o.start, `${path}.start`);
      const end = optionalDate(o.end, `${path}.end`);
      if (end !== null && (end < start || frequency === "once")) fail(`${path}.end`, "doesn't fit the start and frequency");
      return { kind, name: plainNote(o.name, `${path}.name`, false), direction: oneOf<PlanDirection>(o.direction, `${path}.direction`, PLAN_DIRECTIONS), amount: positiveMinor(o.amount, `${path}.amount`), currency: currency(o.currency, `${path}.currency`), frequency, start, end, inflated: bool(o.inflated, `${path}.inflated`) };
    }
    case "planned": {
      const o = read("itemId", "skip", "amount", "shiftMonths");
      return { kind, itemId: id("commitment", o.itemId, `${path}.itemId`), skip: bool(o.skip, `${path}.skip`), amount: o.amount === null ? null : positiveMinor(o.amount, `${path}.amount`), shiftMonths: integer(o.shiftMonths, `${path}.shiftMonths`, -MAX_SHIFT_MONTHS, MAX_SHIFT_MONTHS) };
    }
    case "goal": {
      const o = read("goalId", "costPercent", "shiftMonths", "monthlySaving", "assumedReturn", "inflationRate");
      const costPercent = percentChange(o.costPercent, `${path}.costPercent`);
      if (costPercent === -100) fail(`${path}.costPercent`, "a goal needs some cost");
      return { kind, goalId: id("goal", o.goalId, `${path}.goalId`), costPercent, shiftMonths: integer(o.shiftMonths, `${path}.shiftMonths`, -MAX_SHIFT_MONTHS, MAX_SHIFT_MONTHS), monthlySaving: o.monthlySaving === null ? null : nonNegativeMinor(o.monthlySaving, `${path}.monthlySaving`), assumedReturn: o.assumedReturn === null ? null : returnText(o.assumedReturn, `${path}.assumedReturn`), inflationRate: optionalPercent(o.inflationRate, `${path}.inflationRate`) };
    }
    case "allocation": {
      const o = read("earmarkId", "goalId", "amount");
      return { kind, earmarkId: id("earmark", o.earmarkId, `${path}.earmarkId`), goalId: id("goal", o.goalId, `${path}.goalId`), amount: nonNegativeMinor(o.amount, `${path}.amount`) };
    }
    case "release": {
      const o = read("earmarkId", "amount");
      return { kind, earmarkId: id("earmark", o.earmarkId, `${path}.earmarkId`), amount: positiveMinor(o.amount, `${path}.amount`) };
    }
    case "overpay": {
      const o = read("debtId", "monthly", "from", "lump", "lumpDate");
      const monthly = nonNegativeMinor(o.monthly, `${path}.monthly`);
      const lump = nonNegativeMinor(o.lump, `${path}.lump`);
      const lumpDate = optionalDate(o.lumpDate, `${path}.lumpDate`);
      if (monthly === 0 && lump === 0) fail(path, "needs a monthly amount or a lump sum");
      if (lump > 0 !== (lumpDate !== null)) fail(`${path}.lumpDate`, "goes with a lump sum");
      return { kind, debtId: id("liability", o.debtId, `${path}.debtId`), monthly, from: date(o.from, `${path}.from`), lump, lumpDate };
    }
    case "refinance": {
      const o = read("debtId", "from", "rate", "termMonths", "fee", "feeAdded");
      return { kind, debtId: id("liability", o.debtId, `${path}.debtId`), from: date(o.from, `${path}.from`), rate: percentText(o.rate, `${path}.rate`), termMonths: o.termMonths === null ? null : integer(o.termMonths, `${path}.termMonths`, 1, 600), fee: nonNegativeMinor(o.fee, `${path}.fee`), feeAdded: bool(o.feeAdded, `${path}.feeAdded`) };
    }
    case "loan-rate": {
      const o = read("debtId", "from", "rate");
      return { kind, debtId: id("liability", o.debtId, `${path}.debtId`), from: date(o.from, `${path}.from`), rate: percentText(o.rate, `${path}.rate`) };
    }
    case "invest": {
      const o = read("monthly", "lump", "from", "annualReturn");
      const monthly = nonNegativeMinor(o.monthly, `${path}.monthly`);
      const lump = nonNegativeMinor(o.lump, `${path}.lump`);
      if (monthly === 0 && lump === 0) fail(path, "needs a monthly amount or a lump sum");
      return { kind, monthly, lump, from: date(o.from, `${path}.from`), annualReturn: returnText(o.annualReturn, `${path}.annualReturn`) };
    }
    case "sacrifice": {
      const o = read("jobId", "method", "monthly", "bonus", "from", "until");
      const monthly = nonNegativeMinor(o.monthly, `${path}.monthly`);
      const bonus = nonNegativeMinor(o.bonus, `${path}.bonus`);
      if (monthly === 0 && bonus === 0) fail(path, "needs a monthly amount or a bonus");
      return { kind, jobId: id("job", o.jobId, `${path}.jobId`), method: oneOf<ExtraPensionMethod>(o.method, `${path}.method`, EXTRA_PENSION_METHODS), monthly, bonus, ...dateRange(o.from, o.until, path) };
    }
    case "pay": {
      const o = read("jobId", "annualSalary", "from");
      return { kind, jobId: id("job", o.jobId, `${path}.jobId`), annualSalary: nonNegativeMinor(o.annualSalary, `${path}.annualSalary`), from: date(o.from, `${path}.from`) };
    }
    case "retire": {
      const o = read("personId", "workEnds", "reducedFrom", "reducedPercent");
      return { kind, ...retirementPerson({ personId: o.personId, workEnds: o.workEnds, reducedFrom: o.reducedFrom, reducedPercent: o.reducedPercent }, path) };
    }
    case "later-life": {
      const o = read("livingCosts", "investmentReturn", "pensionReturn", "untilAge");
      return {
        kind,
        livingCosts: optionalNonNegativeMinor(o.livingCosts, `${path}.livingCosts`),
        investmentReturn: o.investmentReturn === null ? null : returnText(o.investmentReturn, `${path}.investmentReturn`),
        pensionReturn: o.pensionReturn === null ? null : returnText(o.pensionReturn, `${path}.pensionReturn`),
        untilAge: o.untilAge === null ? null : integer(o.untilAge, `${path}.untilAge`, MIN_UNTIL_AGE, MAX_UNTIL_AGE),
      };
    }
  }
}

function yearMonth(value: unknown, path: string): string {
  if (typeof value !== "string" || !YEAR_MONTH.test(value)) fail(path, "expected a month");
  return value;
}

function scenarioOutcome(value: unknown, path: string): ScenarioOutcome {
  const o = object(value, path, ["closings", "totalIn", "totalOut", "lowest", "lowestMonth", "firstShortfall", "endToday", "goalsStillNeeded", "loanInterest", "loanCharges", "loanBalanceAtEnd", "loanPayoff", "invested", "pay", "retirement"]);
  const closings = array(o.closings, `${path}.closings`, MAX_HORIZON_MONTHS + 1).map((v, i) => minor(v, `${path}.closings[${i}]`));
  if (closings.length === 0) fail(`${path}.closings`, "needs at least one month");
  return {
    closings,
    totalIn: nonNegativeMinor(o.totalIn, `${path}.totalIn`),
    totalOut: nonNegativeMinor(o.totalOut, `${path}.totalOut`),
    lowest: minor(o.lowest, `${path}.lowest`),
    lowestMonth: yearMonth(o.lowestMonth, `${path}.lowestMonth`),
    firstShortfall: o.firstShortfall === null ? null : yearMonth(o.firstShortfall, `${path}.firstShortfall`),
    endToday: optionalMinor(o.endToday, `${path}.endToday`),
    goalsStillNeeded: nonNegativeMinor(o.goalsStillNeeded, `${path}.goalsStillNeeded`),
    loanInterest: optionalNonNegativeMinor(o.loanInterest, `${path}.loanInterest`),
    loanCharges: nonNegativeMinor(o.loanCharges, `${path}.loanCharges`),
    loanBalanceAtEnd: optionalNonNegativeMinor(o.loanBalanceAtEnd, `${path}.loanBalanceAtEnd`),
    loanPayoff: optionalDate(o.loanPayoff, `${path}.loanPayoff`),
    invested: nonNegativeMinor(o.invested, `${path}.invested`),
    pay: o.pay === null ? null : payOutcome(o.pay, `${path}.pay`),
    retirement: o.retirement === null ? null : retirementOutcome(o.retirement, `${path}.retirement`),
  };
}

function scenarioVersion(value: unknown, path: string, expected: number): ScenarioVersion {
  const o = object(value, path, ["version", "savedAt", "note", "changes", "packs", "basis", "plan", "outcome"]);
  const b = object(o.basis, `${path}.basis`, ["date", "startingCash", "currency", "horizonMonths"]);
  const version = integer(o.version, `${path}.version`, 1, Number.MAX_SAFE_INTEGER);
  if (version <= expected) fail(`${path}.version`, "versions must be in order");
  return {
    version,
    savedAt: instant(o.savedAt, `${path}.savedAt`),
    note: plainNote(o.note, `${path}.note`),
    changes: array(o.changes, `${path}.changes`, MAX_SCENARIO_CHANGES).map((c, i) => scenarioChange(c, `${path}.changes[${i}]`)),
    packs: array(o.packs, `${path}.packs`, MAX_PACKS).map((v, i) => {
      const q = object(v, `${path}.packs[${i}]`, ["packKey", "name", "version"]);
      return { packKey: plainNote(q.packKey, `${path}.packs[${i}].packKey`, false), name: plainNote(q.name, `${path}.packs[${i}].name`, false), version: plainNote(q.version, `${path}.packs[${i}].version`, false) };
    }),
    basis: {
      date: date(b.date, `${path}.basis.date`),
      startingCash: minor(b.startingCash, `${path}.basis.startingCash`),
      currency: currency(b.currency, `${path}.basis.currency`),
      horizonMonths: integer(b.horizonMonths, `${path}.basis.horizonMonths`, MIN_HORIZON_MONTHS, MAX_HORIZON_MONTHS),
    },
    plan: scenarioOutcome(o.plan, `${path}.plan`),
    outcome: scenarioOutcome(o.outcome, `${path}.outcome`),
  };
}

function scenarioRecord(value: unknown, path: string): Scenario {
  const o = object(value, path, ["id", "name", "status", "versions", "adoptedAt", "createdAt", "updatedAt"]);
  let last = 0;
  const versions = array(o.versions, `${path}.versions`, MAX_SCENARIO_VERSIONS).map((v, i) => {
    const read = scenarioVersion(v, `${path}.versions[${i}]`, last);
    last = read.version;
    return read;
  });
  if (versions.length === 0) fail(`${path}.versions`, "needs at least one version");
  return {
    id: id("scenario", o.id, `${path}.id`),
    name: plainNote(o.name, `${path}.name`, false),
    status: oneOf<ScenarioStatus>(o.status, `${path}.status`, SCENARIO_STATUSES),
    versions,
    adoptedAt: o.adoptedAt === null ? null : instant(o.adoptedAt, `${path}.adoptedAt`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function packRow(value: unknown, path: string): PackRow {
  const o = object(value, path, ["rowKey", "scenario", "measure", "value", "unit", "currency", "place", "from", "until", "type", "valueBasis", "source", "reference", "sourceDate", "notes"]);
  const amount = text(o.value, `${path}.value`, 20);
  if (!PACK_VALUE_TEXT.test(amount)) fail(`${path}.value`, "expected an exact number");
  const from = optionalDate(o.from, `${path}.from`);
  const until = optionalDate(o.until, `${path}.until`);
  if (from && until && until < from) fail(`${path}.until`, "is before the start");
  return {
    rowKey: text(o.rowKey, `${path}.rowKey`, 80),
    scenario: text(o.scenario, `${path}.scenario`, 80),
    measure: oneOf<PackMeasure>(o.measure, `${path}.measure`, PACK_MEASURES),
    value: amount,
    unit: text(o.unit, `${path}.unit`, 80, true),
    currency: o.currency === null ? null : currency(o.currency, `${path}.currency`),
    place: text(o.place, `${path}.place`, 80, true),
    from,
    until,
    type: oneOf<PackRowType>(o.type, `${path}.type`, PACK_ROW_TYPES),
    valueBasis: oneOf<PackValueBasis>(o.valueBasis, `${path}.valueBasis`, PACK_VALUE_BASES),
    source: text(o.source, `${path}.source`, NOTE_MAX_LENGTH, true),
    reference: text(o.reference, `${path}.reference`, 500, true),
    sourceDate: optionalDate(o.sourceDate, `${path}.sourceDate`),
    notes: text(o.notes, `${path}.notes`, 500, true),
  };
}

function assumptionPack(value: unknown, path: string): AssumptionPack {
  const o = object(value, path, ["id", "packKey", "name", "version", "fileName", "importedAt", "enabled", "rows"]);
  const rows = array(o.rows, `${path}.rows`, MAX_PACK_ROWS).map((r, i) => packRow(r, `${path}.rows[${i}]`));
  if (rows.length === 0) fail(`${path}.rows`, "needs at least one row");
  if (new Set(rows.map((r) => r.rowKey)).size !== rows.length) fail(`${path}.rows`, "each row needs its own ID");
  return {
    id: id("assumptionPack", o.id, `${path}.id`),
    packKey: plainNote(o.packKey, `${path}.packKey`, false),
    name: plainNote(o.name, `${path}.name`, false),
    version: plainNote(o.version, `${path}.version`, false),
    fileName: text(o.fileName, `${path}.fileName`, FILE_NAME_MAX_LENGTH),
    importedAt: instant(o.importedAt, `${path}.importedAt`),
    enabled: bool(o.enabled, `${path}.enabled`),
    rows,
  };
}

function decisionRecord(value: unknown, path: string): Decision {
  const o = object(value, path, ["id", "date", "title", "options", "decision", "choice", "reason", "uncertainties", "action", "reviewDate", "result", "createdAt", "updatedAt"]);
  const long = (v: unknown, key: string) => {
    const t = text(v, `${path}.${key}`, DECISION_TEXT_MAX, true);
    if (LONG_NUMBER.test(t)) fail(`${path}.${key}`, "must not contain account or phone numbers");
    return t;
  };
  const options = array(o.options, `${path}.options`, 20).map((v, i) => plainNote(v, `${path}.options[${i}]`, false));
  const decision = oneOf<DecisionOutcome>(o.decision, `${path}.decision`, DECISION_OUTCOMES);
  const choice = o.choice === null ? null : plainNote(o.choice, `${path}.choice`, false);
  if (choice !== null && (!options.includes(choice) || decision === "deferred" || decision === "rejected")) fail(`${path}.choice`, "must be one of the options, and only when one was chosen");
  return {
    id: id("decision", o.id, `${path}.id`),
    date: date(o.date, `${path}.date`),
    title: plainNote(o.title, `${path}.title`, false),
    options,
    decision,
    choice,
    reason: long(o.reason, "reason"),
    uncertainties: long(o.uncertainties, "uncertainties"),
    action: long(o.action, "action"),
    reviewDate: optionalDate(o.reviewDate, `${path}.reviewDate`),
    result: long(o.result, "result"),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function planSnapshot(value: unknown, path: string): PlanSnapshot {
  const o = object(value, path, ["id", "takenAt", "reason", "planning", "goals", "milestones", "allocations", "plannedItems", "earmarks", "retirement"]);
  return {
    id: id("planSnapshot", o.id, `${path}.id`),
    takenAt: instant(o.takenAt, `${path}.takenAt`),
    reason: plainNote(o.reason, `${path}.reason`),
    planning: planningSettings(o.planning, `${path}.planning`),
    goals: array(o.goals, `${path}.goals`, MAX_GOALS).map((g, i) => goalRecord(g, `${path}.goals[${i}]`)),
    milestones: array(o.milestones, `${path}.milestones`, MAX_MILESTONES).map((m, i) => milestoneRecord(m, `${path}.milestones[${i}]`)),
    allocations: array(o.allocations, `${path}.allocations`, MAX_ALLOCATIONS).map((a, i) => allocationRecord(a, `${path}.allocations[${i}]`)),
    plannedItems: array(o.plannedItems, `${path}.plannedItems`, MAX_PLANNED_ITEMS).map((p, i) => plannedItemRecord(p, `${path}.plannedItems[${i}]`)),
    earmarks: array(o.earmarks, `${path}.earmarks`, MAX_EARMARKS).map((e, i) => earmarkRecord(e, `${path}.earmarks[${i}]`)),
    retirement: o.retirement === null ? null : retirementPlan(o.retirement, `${path}.retirement`),
  };
}

// ── Pay, tax and retirement (version 10) ────────────────────────────────────

const HOURS_TEXT = /^(0|[1-9]\d{0,2})(\.\d{1,2})?$/;

function taxYearLabel(value: unknown, path: string): string {
  const m = typeof value === "string" ? TAX_YEAR_TEXT.exec(value) : null;
  if (!m || Number(m[2]) !== (Number(m[1]) + 1) % 100) fail(path, "expected a tax year such as 2026/27");
  return value as string;
}

/** A share from 0% to 100%. */
function shareText(value: unknown, path: string): string {
  const t = percentText(value, path);
  if (Number(t) > 100) fail(path, "can't be more than 100%");
  return t;
}

function payOutcome(value: unknown, path: string): PayOutcome {
  const o = object(value, path, ["year", "takeHome", "taxAndNi", "pensionAdded"]);
  return { year: taxYearLabel(o.year, `${path}.year`), takeHome: minor(o.takeHome, `${path}.takeHome`), taxAndNi: minor(o.taxAndNi, `${path}.taxAndNi`), pensionAdded: nonNegativeMinor(o.pensionAdded, `${path}.pensionAdded`) };
}

function retirementOutcome(value: unknown, path: string): RetirementOutcome {
  const o = object(value, path, ["firstShortfall", "shortfallToday", "assetsAtEndToday", "bridgeShort"]);
  return {
    firstShortfall: o.firstShortfall === null ? null : taxYearLabel(o.firstShortfall, `${path}.firstShortfall`),
    shortfallToday: nonNegativeMinor(o.shortfallToday, `${path}.shortfallToday`),
    assetsAtEndToday: nonNegativeMinor(o.assetsAtEndToday, `${path}.assetsAtEndToday`),
    bridgeShort: nonNegativeMinor(o.bridgeShort, `${path}.bridgeShort`),
  };
}

function jobRecord(value: unknown, path: string): Job {
  const o = object(value, path, ["id", "personId", "name", "annualSalary", "frequency", "bonus", "bonusMonth", "niCategory", "studentPlan", "postgraduateLoan", "weeklyHours", "benefits", "deductions", "pension", "ownTakeHome", "seriesId", "deadline", "note", "createdAt", "updatedAt"]);
  const p = object(o.pension, `${path}.pension`, ["method", "employeePercent", "employerPercent", "matchUpTo", "bonusPercent", "pensionable", "niSharePercent", "assetId"]);
  const bonus = nonNegativeMinor(o.bonus, `${path}.bonus`);
  const bonusMonth = o.bonusMonth === null ? null : integer(o.bonusMonth, `${path}.bonusMonth`, 1, 12);
  if (bonus > 0 !== (bonusMonth !== null)) fail(`${path}.bonusMonth`, "goes with a bonus");
  if (o.weeklyHours !== null && (typeof o.weeklyHours !== "string" || !HOURS_TEXT.test(o.weeklyHours) || Number(o.weeklyHours) === 0 || Number(o.weeklyHours) > 168)) fail(`${path}.weeklyHours`, "expected hours a week");
  return {
    id: id("job", o.id, `${path}.id`),
    personId: id("person", o.personId, `${path}.personId`),
    name: plainNote(o.name, `${path}.name`, false),
    annualSalary: nonNegativeMinor(o.annualSalary, `${path}.annualSalary`),
    frequency: oneOf<PayFrequency>(o.frequency, `${path}.frequency`, PAY_FREQUENCIES),
    bonus,
    bonusMonth,
    niCategory: oneOf<NiCategory>(o.niCategory, `${path}.niCategory`, NI_CATEGORIES),
    studentPlan: o.studentPlan === null ? null : oneOf<StudentPlan>(o.studentPlan, `${path}.studentPlan`, STUDENT_PLANS),
    postgraduateLoan: bool(o.postgraduateLoan, `${path}.postgraduateLoan`),
    weeklyHours: o.weeklyHours as string | null,
    benefits: nonNegativeMinor(o.benefits, `${path}.benefits`),
    deductions: nonNegativeMinor(o.deductions, `${path}.deductions`),
    pension: {
      method: oneOf<PensionMethod>(p.method, `${path}.pension.method`, PENSION_METHODS),
      employeePercent: shareText(p.employeePercent, `${path}.pension.employeePercent`),
      employerPercent: shareText(p.employerPercent, `${path}.pension.employerPercent`),
      matchUpTo: p.matchUpTo === null ? null : shareText(p.matchUpTo, `${path}.pension.matchUpTo`),
      bonusPercent: shareText(p.bonusPercent, `${path}.pension.bonusPercent`),
      pensionable: oneOf<PensionablePay>(p.pensionable, `${path}.pension.pensionable`, PENSIONABLE_PAY),
      niSharePercent: shareText(p.niSharePercent, `${path}.pension.niSharePercent`),
      assetId: optionalId("asset", p.assetId, `${path}.pension.assetId`),
    },
    ownTakeHome: optionalNonNegativeMinor(o.ownTakeHome, `${path}.ownTakeHome`),
    seriesId: optionalId("recurring", o.seriesId, `${path}.seriesId`),
    deadline: optionalDate(o.deadline, `${path}.deadline`),
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function taxProfile(value: unknown, path: string): TaxProfile {
  const o = object(value, path, ["personId", "region", "birthMonth", "otherIncome", "taxAdjustment", "flexibleAccess", "otherPensionInput", "dbInput", "unusedAllowance", "statePensionWeekly", "statePensionFrom", "lumpSumUsed"]);
  const unusedAllowance = array(o.unusedAllowance, `${path}.unusedAllowance`, MAX_UNUSED_YEARS).map((v, i) => {
    const u = object(v, `${path}.unusedAllowance[${i}]`, ["year", "amount"]);
    return { year: taxYearLabel(u.year, `${path}.unusedAllowance[${i}].year`), amount: nonNegativeMinor(u.amount, `${path}.unusedAllowance[${i}].amount`) };
  });
  if (unusedAllowance.some((u, i) => i > 0 && u.year <= (unusedAllowance[i - 1] as { year: string }).year)) fail(`${path}.unusedAllowance`, "years must be in order, each once");
  return {
    personId: id("person", o.personId, `${path}.personId`),
    region: oneOf<TaxRegion>(o.region, `${path}.region`, TAX_REGIONS),
    birthMonth: o.birthMonth === null ? null : yearMonth(o.birthMonth, `${path}.birthMonth`),
    otherIncome: nonNegativeMinor(o.otherIncome, `${path}.otherIncome`),
    taxAdjustment: minor(o.taxAdjustment, `${path}.taxAdjustment`),
    flexibleAccess: bool(o.flexibleAccess, `${path}.flexibleAccess`),
    otherPensionInput: nonNegativeMinor(o.otherPensionInput, `${path}.otherPensionInput`),
    dbInput: nonNegativeMinor(o.dbInput, `${path}.dbInput`),
    unusedAllowance,
    statePensionWeekly: optionalNonNegativeMinor(o.statePensionWeekly, `${path}.statePensionWeekly`),
    statePensionFrom: optionalDate(o.statePensionFrom, `${path}.statePensionFrom`),
    lumpSumUsed: nonNegativeMinor(o.lumpSumUsed, `${path}.lumpSumUsed`),
  };
}

function pensionIncome(value: unknown, path: string): PensionIncome {
  const o = object(value, path, ["id", "personId", "kind", "name", "currency", "annualAmount", "lumpSum", "priceBasis", "priceDate", "inflation", "from", "until", "taxable", "survivorPercent", "assetId", "note", "createdAt", "updatedAt"]);
  return {
    id: id("pensionIncome", o.id, `${path}.id`),
    personId: id("person", o.personId, `${path}.personId`),
    kind: oneOf<PensionIncomeKind>(o.kind, `${path}.kind`, PENSION_INCOME_KINDS),
    name: plainNote(o.name, `${path}.name`, false),
    currency: currency(o.currency, `${path}.currency`),
    annualAmount: nonNegativeMinor(o.annualAmount, `${path}.annualAmount`),
    lumpSum: nonNegativeMinor(o.lumpSum, `${path}.lumpSum`),
    priceBasis: oneOf<PriceBasis>(o.priceBasis, `${path}.priceBasis`, PRICE_BASES),
    priceDate: date(o.priceDate, `${path}.priceDate`),
    inflation: inflationChoice(o.inflation, `${path}.inflation`),
    ...dateRange(o.from, o.until, path),
    taxable: bool(o.taxable, `${path}.taxable`),
    survivorPercent: shareText(o.survivorPercent, `${path}.survivorPercent`),
    assetId: optionalId("asset", o.assetId, `${path}.assetId`),
    note: plainNote(o.note, `${path}.note`),
    createdAt: instant(o.createdAt, `${path}.createdAt`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function pensionPot(value: unknown, path: string): PensionPot {
  const o = object(value, path, ["assetId", "personId", "accessDate", "taxFreePercent"]);
  return { assetId: id("asset", o.assetId, `${path}.assetId`), personId: id("person", o.personId, `${path}.personId`), accessDate: optionalDate(o.accessDate, `${path}.accessDate`), taxFreePercent: shareText(o.taxFreePercent, `${path}.taxFreePercent`) };
}

function retirementPerson(value: unknown, path: string): RetirementPerson {
  const o = object(value, path, ["personId", "workEnds", "reducedFrom", "reducedPercent"]);
  const workEnds = date(o.workEnds, `${path}.workEnds`);
  const reducedFrom = optionalDate(o.reducedFrom, `${path}.reducedFrom`);
  if (reducedFrom !== null && reducedFrom >= workEnds) fail(`${path}.reducedFrom`, "is before work ends");
  const reducedPercent = integer(o.reducedPercent, `${path}.reducedPercent`, 0, 100);
  return { personId: id("person", o.personId, `${path}.personId`), workEnds, reducedFrom, reducedPercent };
}

function retirementPlan(value: unknown, path: string): RetirementPlan {
  const o = object(value, path, ["people", "untilAge", "livingBasis", "essentialCosts", "flexibleCosts", "livingCurrency", "cashReturn", "investmentReturn", "pensionReturn", "payGrowth", "drawOrder", "cashBuffer", "taxFree", "bandsGrowFrom", "survivorCostsPercent", "poorReturn", "poorYears", "extraInflation", "updatedAt"]);
  const people = array(o.people, `${path}.people`, MAX_PERSONS).map((p, i) => retirementPerson(p, `${path}.people[${i}]`));
  if (people.length === 0) fail(`${path}.people`, "needs at least one person");
  if (new Set(people.map((p) => p.personId)).size !== people.length) fail(`${path}.people`, "lists a person twice");
  const livingBasis = oneOf<LivingCostBasis>(o.livingBasis, `${path}.livingBasis`, LIVING_COST_BASES);
  const essentialCosts = optionalNonNegativeMinor(o.essentialCosts, `${path}.essentialCosts`);
  const flexibleCosts = optionalNonNegativeMinor(o.flexibleCosts, `${path}.flexibleCosts`);
  if ((livingBasis === "entered") !== (essentialCosts !== null) || (essentialCosts === null) !== (flexibleCosts === null)) fail(`${path}.essentialCosts`, "is given only with the owner's own figure");
  const drawOrder = array(o.drawOrder, `${path}.drawOrder`, DRAW_SOURCES.length).map((d, i) => oneOf<DrawSource>(d, `${path}.drawOrder[${i}]`, DRAW_SOURCES));
  if (new Set(drawOrder).size !== DRAW_SOURCES.length) fail(`${path}.drawOrder`, "lists each kind of money once");
  return {
    people,
    untilAge: integer(o.untilAge, `${path}.untilAge`, MIN_UNTIL_AGE, MAX_UNTIL_AGE),
    livingBasis,
    essentialCosts,
    flexibleCosts,
    livingCurrency: currency(o.livingCurrency, `${path}.livingCurrency`),
    cashReturn: returnText(o.cashReturn, `${path}.cashReturn`),
    investmentReturn: returnText(o.investmentReturn, `${path}.investmentReturn`),
    pensionReturn: returnText(o.pensionReturn, `${path}.pensionReturn`),
    payGrowth: returnText(o.payGrowth, `${path}.payGrowth`),
    drawOrder,
    cashBuffer: nonNegativeMinor(o.cashBuffer, `${path}.cashBuffer`),
    taxFree: oneOf<TaxFreeChoice>(o.taxFree, `${path}.taxFree`, TAX_FREE_CHOICES),
    bandsGrowFrom: integer(o.bandsGrowFrom, `${path}.bandsGrowFrom`, 2025, 2200),
    survivorCostsPercent: integer(o.survivorCostsPercent, `${path}.survivorCostsPercent`, 0, 100),
    poorReturn: returnText(o.poorReturn, `${path}.poorReturn`),
    poorYears: integer(o.poorYears, `${path}.poorYears`, 1, MAX_POOR_YEARS),
    extraInflation: percentText(o.extraInflation, `${path}.extraInflation`),
    updatedAt: instant(o.updatedAt, `${path}.updatedAt`),
  };
}

function taxYearFigures(value: unknown, path: string): TaxYearFigures {
  const o = object(value, path, ["id", "year", "status", "source", "checkedOn", "fileName", "importedAt", "values"]);
  const values = array(o.values, `${path}.values`, TAX_KEYS.length).map((v, i) => {
    const q = object(v, `${path}.values[${i}]`, ["key", "value"]);
    if (typeof q.value !== "string" || !TAX_VALUE_TEXT.test(q.value)) fail(`${path}.values[${i}].value`, "expected an exact number");
    return { key: oneOf<TaxKey>(q.key, `${path}.values[${i}].key`, TAX_KEYS), value: q.value };
  });
  if (new Set(values.map((v) => v.key)).size !== values.length) fail(`${path}.values`, "lists a figure twice");
  return {
    id: id("taxYear", o.id, `${path}.id`),
    year: taxYearLabel(o.year, `${path}.year`),
    status: oneOf<TaxYearStatus>(o.status, `${path}.status`, TAX_YEAR_STATUSES),
    source: text(o.source, `${path}.source`, DECISION_TEXT_MAX, true),
    checkedOn: optionalDate(o.checkedOn, `${path}.checkedOn`),
    fileName: text(o.fileName, `${path}.fileName`, FILE_NAME_MAX_LENGTH),
    importedAt: instant(o.importedAt, `${path}.importedAt`),
    values,
  };
}

function checkPayRelations(doc: Omit<WorkspaceDocument, "audit">): void {
  const persons = new Set<string>(doc.persons.map((p) => p.id));
  const series = new Map(doc.recurring.map((r) => [r.id as string, r]));
  const pensions = new Set<string>(doc.assets.filter((a) => a.type === "pension").map((a) => a.id));
  const person = (v: string, path: string) => {
    if (!persons.has(v)) fail(`${path}.personId`, "refers to a person who does not exist");
  };
  const pension = (v: string | null, path: string) => {
    if (v !== null && !pensions.has(v)) fail(`${path}.assetId`, "refers to a pension that does not exist");
  };
  const linked = new Set<string>();
  doc.jobs.forEach((j, i) => {
    const path = `workspace.jobs[${i}]`;
    person(j.personId, path);
    pension(j.pension.assetId, `${path}.pension`);
    if (j.seriesId === null) return;
    if (series.get(j.seriesId)?.direction !== "in") fail(`${path}.seriesId`, "refers to regular income that does not exist");
    if (linked.has(j.seriesId)) fail(`${path}.seriesId`, "is already linked to another job");
    linked.add(j.seriesId);
  });
  doc.taxProfiles.forEach((p, i) => person(p.personId, `workspace.taxProfiles[${i}]`));
  if (new Set(doc.taxProfiles.map((p) => p.personId)).size !== doc.taxProfiles.length) fail("workspace.taxProfiles", "lists a person twice");
  doc.pensionPots.forEach((p, i) => {
    person(p.personId, `workspace.pensionPots[${i}]`);
    pension(p.assetId, `workspace.pensionPots[${i}]`);
  });
  if (new Set(doc.pensionPots.map((p) => p.assetId)).size !== doc.pensionPots.length) fail("workspace.pensionPots", "lists a pension twice");
  const paid = new Set<string>();
  doc.pensionIncomes.forEach((p, i) => {
    person(p.personId, `workspace.pensionIncomes[${i}]`);
    pension(p.assetId, `workspace.pensionIncomes[${i}]`);
    if (p.assetId === null) return;
    if (doc.pensionPots.some((x) => x.assetId === p.assetId)) fail(`workspace.pensionIncomes[${i}].assetId`, "is also counted as a pot");
    if (paid.has(p.assetId)) fail(`workspace.pensionIncomes[${i}].assetId`, "is already linked to another pension income");
    paid.add(p.assetId);
  });
  doc.retirement?.people.forEach((p, i) => person(p.personId, `workspace.retirement.people[${i}]`));
  if (new Set(doc.taxYears.map((t) => t.year)).size !== doc.taxYears.length) fail("workspace.taxYears", "the same tax year is recorded twice");
}

export function validateWorkspaceDocument(value: unknown): WorkspaceDocument {
  const o = object(value, "workspace", [
    "schema",
    "schemaVersion",
    "createdAt",
    "savedAt",
    "saveCount",
    "appVersion",
    "household",
    "persons",
    "settings",
    "accountKey",
    "accounts",
    "statements",
    "transactions",
    "csvLayouts",
    "pdfLayouts",
    "links",
    "dismissedMatches",
    "fxRates",
    "categories",
    "rules",
    "beneficiaries",
    "budgets",
    "recurring",
    "spendingTypeRules",
    "cashflow",
    "assets",
    "liabilities",
    "valuations",
    "earmarks",
    "planning",
    "children",
    "goals",
    "milestones",
    "allocations",
    "plannedItems",
    "scenarios",
    "assumptionPacks",
    "decisions",
    "planSnapshots",
    "jobs",
    "taxProfiles",
    "pensionIncomes",
    "pensionPots",
    "retirement",
    "taxYears",
    "audit",
  ]);
  if (o.schema !== WORKSPACE_SCHEMA) fail("workspace.schema", "not a Household Finance workspace");
  if (o.schemaVersion !== CURRENT_SCHEMA_VERSION) fail("workspace.schemaVersion", `expected ${CURRENT_SCHEMA_VERSION}`);
  const persons = array(o.persons, "workspace.persons", MAX_PERSONS).map((p, i) => person(p, `workspace.persons[${i}]`));
  const audit = array(o.audit, "workspace.audit", MAX_AUDIT_ENTRIES).map((a, i) => auditEntry(a, `workspace.audit[${i}]`));
  const accounts = array(o.accounts, "workspace.accounts", MAX_ACCOUNTS).map((a, i) => account(a, `workspace.accounts[${i}]`));
  const statements = array(o.statements, "workspace.statements", MAX_STATEMENTS).map((s, i) => statement(s, `workspace.statements[${i}]`));
  const transactions = array(o.transactions, "workspace.transactions", MAX_TRANSACTIONS).map((t, i) =>
    transaction(t, `workspace.transactions[${i}]`),
  );
  const csvLayouts = array(o.csvLayouts, "workspace.csvLayouts", MAX_CSV_LAYOUTS).map((l, i) => csvLayout(l, `workspace.csvLayouts[${i}]`));
  unique(persons, "workspace.persons");
  unique(audit, "workspace.audit");
  unique(accounts, "workspace.accounts");
  unique(statements, "workspace.statements");
  unique(transactions, "workspace.transactions");
  const pdfLayouts = array(o.pdfLayouts, "workspace.pdfLayouts", MAX_PDF_LAYOUTS).map((l, i) => pdfLayout(l, `workspace.pdfLayouts[${i}]`));
  unique(csvLayouts, "workspace.csvLayouts");
  unique(pdfLayouts, "workspace.pdfLayouts");
  const links = array(o.links, "workspace.links", MAX_LINKS).map((l, i) => link(l, `workspace.links[${i}]`));
  const dismissedMatches = array(o.dismissedMatches, "workspace.dismissedMatches", MAX_DISMISSED_MATCHES).map((d, i) => dismissedMatch(d, `workspace.dismissedMatches[${i}]`));
  const fxRates = array(o.fxRates, "workspace.fxRates", MAX_FX_RATES).map((r, i) => fxRate(r, `workspace.fxRates[${i}]`));
  unique(links, "workspace.links");
  unique(fxRates, "workspace.fxRates");
  const categories = array(o.categories, "workspace.categories", MAX_CATEGORIES).map((c, i) => category(c, `workspace.categories[${i}]`));
  const rules = array(o.rules, "workspace.rules", MAX_RULES).map((r, i) => rule(r, `workspace.rules[${i}]`));
  const beneficiaries = array(o.beneficiaries, "workspace.beneficiaries", MAX_BENEFICIARIES).map((b, i) => beneficiary(b, `workspace.beneficiaries[${i}]`));
  const budgets = array(o.budgets, "workspace.budgets", MAX_BUDGETS).map((b, i) => budget(b, `workspace.budgets[${i}]`));
  unique(categories, "workspace.categories");
  unique(rules, "workspace.rules");
  unique(beneficiaries, "workspace.beneficiaries");
  unique(budgets, "workspace.budgets");
  const recurring = array(o.recurring, "workspace.recurring", MAX_RECURRING).map((r, i) => recurringSeries(r, `workspace.recurring[${i}]`));
  const spendingTypeRules = array(o.spendingTypeRules, "workspace.spendingTypeRules", MAX_TAG_RULES).map((r, i) => spendingTypeRule(r, `workspace.spendingTypeRules[${i}]`));
  unique(recurring, "workspace.recurring");
  unique(spendingTypeRules, "workspace.spendingTypeRules");
  const cashflow = cashflowSettings(o.cashflow, "workspace.cashflow");
  const assets = array(o.assets, "workspace.assets", MAX_ASSETS).map((a, i) => assetRecord(a, `workspace.assets[${i}]`));
  const liabilities = array(o.liabilities, "workspace.liabilities", MAX_LIABILITIES).map((l, i) => liabilityRecord(l, `workspace.liabilities[${i}]`));
  const valuations = array(o.valuations, "workspace.valuations", MAX_VALUATIONS).map((v, i) => valuationRecord(v, `workspace.valuations[${i}]`));
  const earmarks = array(o.earmarks, "workspace.earmarks", MAX_EARMARKS).map((e, i) => earmarkRecord(e, `workspace.earmarks[${i}]`));
  unique(assets, "workspace.assets");
  unique(liabilities, "workspace.liabilities");
  unique(valuations, "workspace.valuations");
  unique(earmarks, "workspace.earmarks");
  const planning = planningSettings(o.planning, "workspace.planning");
  const children = array(o.children, "workspace.children", MAX_CHILDREN).map((c, i) => childRecord(c, `workspace.children[${i}]`));
  const goals = array(o.goals, "workspace.goals", MAX_GOALS).map((g, i) => goalRecord(g, `workspace.goals[${i}]`));
  const milestones = array(o.milestones, "workspace.milestones", MAX_MILESTONES).map((m, i) => milestoneRecord(m, `workspace.milestones[${i}]`));
  const allocations = array(o.allocations, "workspace.allocations", MAX_ALLOCATIONS).map((a, i) => allocationRecord(a, `workspace.allocations[${i}]`));
  const plannedItems = array(o.plannedItems, "workspace.plannedItems", MAX_PLANNED_ITEMS).map((p, i) => plannedItemRecord(p, `workspace.plannedItems[${i}]`));
  unique(children, "workspace.children");
  unique(goals, "workspace.goals");
  unique(milestones, "workspace.milestones");
  unique(allocations, "workspace.allocations");
  unique(plannedItems, "workspace.plannedItems");
  const scenarios = array(o.scenarios, "workspace.scenarios", MAX_SCENARIOS).map((s, i) => scenarioRecord(s, `workspace.scenarios[${i}]`));
  const assumptionPacks = array(o.assumptionPacks, "workspace.assumptionPacks", MAX_PACKS).map((p, i) => assumptionPack(p, `workspace.assumptionPacks[${i}]`));
  const decisions = array(o.decisions, "workspace.decisions", MAX_DECISIONS).map((d, i) => decisionRecord(d, `workspace.decisions[${i}]`));
  const planSnapshots = array(o.planSnapshots, "workspace.planSnapshots", MAX_PLAN_SNAPSHOTS).map((p, i) => planSnapshot(p, `workspace.planSnapshots[${i}]`));
  unique(scenarios, "workspace.scenarios");
  unique(assumptionPacks, "workspace.assumptionPacks");
  unique(decisions, "workspace.decisions");
  unique(planSnapshots, "workspace.planSnapshots");
  if (new Set(assumptionPacks.map((p) => `${p.packKey}|${p.version}`)).size !== assumptionPacks.length) fail("workspace.assumptionPacks", "the same pack version is recorded twice");
  const jobs = array(o.jobs, "workspace.jobs", MAX_JOBS).map((j, i) => jobRecord(j, `workspace.jobs[${i}]`));
  const taxProfiles = array(o.taxProfiles, "workspace.taxProfiles", MAX_PERSONS).map((p, i) => taxProfile(p, `workspace.taxProfiles[${i}]`));
  const pensionIncomes = array(o.pensionIncomes, "workspace.pensionIncomes", MAX_PENSION_INCOMES).map((p, i) => pensionIncome(p, `workspace.pensionIncomes[${i}]`));
  const pensionPots = array(o.pensionPots, "workspace.pensionPots", MAX_ASSETS).map((p, i) => pensionPot(p, `workspace.pensionPots[${i}]`));
  const retirement = o.retirement === null ? null : retirementPlan(o.retirement, "workspace.retirement");
  const taxYears = array(o.taxYears, "workspace.taxYears", MAX_TAX_YEARS).map((t, i) => taxYearFigures(t, `workspace.taxYears[${i}]`));
  unique(jobs, "workspace.jobs");
  unique(pensionIncomes, "workspace.pensionIncomes");
  unique(taxYears, "workspace.taxYears");
  const result = {
    schema: WORKSPACE_SCHEMA,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    createdAt: instant(o.createdAt, "workspace.createdAt"),
    savedAt: o.savedAt === null ? null : instant(o.savedAt, "workspace.savedAt"),
    saveCount: integer(o.saveCount, "workspace.saveCount", 0, Number.MAX_SAFE_INTEGER),
    appVersion: text(o.appVersion, "workspace.appVersion", 40),
    household: household(o.household, "workspace.household"),
    persons,
    settings: settings(o.settings, "workspace.settings"),
    accountKey: hex64(o.accountKey, "workspace.accountKey"),
    accounts,
    statements,
    transactions,
    csvLayouts,
    pdfLayouts,
    links,
    dismissedMatches,
    fxRates,
    categories,
    rules,
    beneficiaries,
    budgets,
    recurring,
    spendingTypeRules,
    cashflow,
    assets,
    liabilities,
    valuations,
    earmarks,
    planning,
    children,
    goals,
    milestones,
    allocations,
    plannedItems,
    scenarios,
    assumptionPacks,
    decisions,
    planSnapshots,
    jobs,
    taxProfiles,
    pensionIncomes,
    pensionPots,
    retirement,
    taxYears,
    audit,
  } satisfies WorkspaceDocument;
  checkRelations(result);
  checkHoldingRelations(result);
  checkPlanningRelations(result);
  checkPayRelations(result);
  return result;
}
