/**
 * Workspace document (PRD Appendix A).
 *  - Data version 1 (Phase 1): household, persons, settings, audit trail.
 *  - Data version 2 (Phase 2): accounts, statements, transactions, saved CSV
 *    layouts, the account-fingerprint key and the import-mode setting.
 *  - Data version 3 (Phase 3): PDF statements: the identity read from each
 *    statement, remembered account links (identity aliases), statement
 *    summary fields with their source labels, PDF reading facts (pages,
 *    scanned pages), expected card repayments, and saved PDF layouts.
 *  - Data version 4 (Phase 4, reconciliation): how each transaction counts
 *    when the owner has said so (treatment), links between the two sides of a
 *    transfer or card repayment, suggestions the owner turned down, and
 *    exchange rates the owner entered for matching across currencies.
 *  - Data version 5 (Phase 5, categorisation): the category list (built-in
 *    categories with stable keys, renamable and hideable, plus the owner's
 *    own), each transaction's category with where it came from (the owner, a
 *    rule, or the built-in classifier) and its evidence, suggestions, splits
 *    into parts, the owner's matching rules, beneficiaries of giving and
 *    support, and optional monthly amounts per category. The owner's
 *    "counts as" choice from version 4 becomes an owner category.
 * - Data version 6 (Phase 6, cash flow): spending-type tags, regular
 *    payments the owner decided about, payee tags and cash-flow settings.
 *  - Data version 7 (Phase 7, holdings and property): assets and debts with
 *    their details (linked to a statement account when there is one), dated
 *    valuation observations that are never overwritten, dated rate periods,
 *    mortgage terms and events, optional investment lines and asset-class
 *    split, and earmarks (money set aside), which replace the version 6
 *    cover reserves.
 *  - Data version 8 (Phase 8, planning): children, goals and milestones as
 *    three separate records, explicit allocations of money set aside to
 *    goals, planned future costs and income for the forward cash flow, and
 *    the household planning assumptions (inflation and forecast settings).
 *  - Data version 9 (Phase 9, scenarios): named what-if scenarios with their
 *    saved versions and frozen results, imported assumption packs, decision
 *    records, and dated snapshots of the plan taken before a scenario was
 *    adopted.
 *  - Data version 11 (light and dark display): the display setting.
 * Each version is reached from the previous one by a numbered migration
 * (./migrate.ts), never by silently changing an existing version.
 */
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";

export const WORKSPACE_SCHEMA = "household-finance/workspace";
export const CURRENT_SCHEMA_VERSION = 11;

export const AUTO_LOCK_DEFAULT_MINUTES = 10;
export const AUTO_LOCK_MIN_MINUTES = 1;
export const AUTO_LOCK_MAX_MINUTES = 120;
export const NICKNAME_MAX_LENGTH = 80;
export const AUDIT_DETAIL_MAX_LENGTH = 500;
export const MAX_PERSONS = 1_000;
export const MAX_AUDIT_ENTRIES = 1_000_000;
export const MAX_ACCOUNTS = 2_000;
export const MAX_STATEMENTS = 50_000;
export const MAX_TRANSACTIONS = 2_000_000;
export const MAX_CSV_LAYOUTS = 500;
export const MAX_PDF_LAYOUTS = 500;
export const MAX_IDENTITY_ALIASES = 50;
export const MAX_STATEMENT_FIELDS = 60;
export const MAX_PDF_LAYOUT_COLUMNS = 12;
export const MAX_SKIPPED_ROWS_KEPT = 500;
export const DESCRIPTION_MAX_LENGTH = 500;
export const PROVIDER_MAX_LENGTH = 80;
export const FILE_NAME_MAX_LENGTH = 255;
export const SHORT_TEXT_MAX_LENGTH = 80;
export const MAX_LINKS = 1_000_000;
export const MAX_LINK_LEGS = 20;
export const MAX_DISMISSED_MATCHES = 100_000;
export const MAX_FX_RATES = 5_000;
export const FX_NOTE_MAX_LENGTH = 200;
export const MAX_CATEGORIES = 1_000;
export const MAX_RULES = 10_000;
export const MAX_BENEFICIARIES = 2_000;
export const MAX_BUDGETS = 2_000;
export const MAX_SPLIT_PARTS = 20;
export const NOTE_MAX_LENGTH = 200;
export const EVIDENCE_MAX_LENGTH = 300;
/** A rule's payee is at most this many words (whole words only, never a pattern). */
export const RULE_PAYEE_MAX_TOKENS = 8;

/** ISO-8601 UTC instant, e.g. "2026-12-26T15:42:07.123Z". */
export type IsoInstant = string;

export interface Household {
  readonly id: Id<"household">;
  readonly nickname: string;
  readonly reportingCurrency: CurrencyCode;
  readonly createdAt: IsoInstant;
}

export type PersonRole = "adult" | "dependent" | "beneficiary";
export const PERSON_ROLES: readonly PersonRole[] = ["adult", "dependent", "beneficiary"];

export interface Person {
  readonly id: Id<"person">;
  readonly nickname: string;
  readonly role: PersonRole;
  /** Inside the consolidated household boundary (PRD §2.2). */
  readonly inHousehold: boolean;
  readonly activeFrom: LocalDate | null;
  readonly activeTo: LocalDate | null;
}

/** Automatic import is the PRD default (§4.4); review before import is optional. */
export type ImportMode = "automatic" | "review";
export const IMPORT_MODES: readonly ImportMode[] = ["automatic", "review"];

/** How the app looks on screen. "system" follows the computer's own setting. */
export type DisplayMode = "system" | "light" | "dark";
export const DISPLAY_MODES: readonly DisplayMode[] = ["system", "light", "dark"];

export interface WorkspaceSettings {
  readonly autoLockMinutes: number;
  readonly importMode: ImportMode;
  readonly display: DisplayMode;
}

// ── Accounts (Appendix A "Accounts", A.2 "Account lifecycle") ────────────────

export type AccountType =
  | "current"
  | "savings"
  | "credit-card"
  | "loan"
  | "mortgage"
  | "investment"
  | "pension"
  | "other"
  /** Not stated by the owner or the source. Never guessed (§4.1). */
  | "unknown";
export const ACCOUNT_TYPES: readonly AccountType[] = [
  "current",
  "savings",
  "credit-card",
  "loan",
  "mortgage",
  "investment",
  "pension",
  "other",
  "unknown",
];

export type AccountStatus = "active" | "dormant" | "closed" | "unknown";
export const ACCOUNT_STATUSES: readonly AccountStatus[] = ["active", "dormant", "closed", "unknown"];

export type AccountOrigin = "manual" | "import";
export const ACCOUNT_ORIGINS: readonly AccountOrigin[] = ["manual", "import"];

/**
 * Account identity without the account number (§4.1): a keyed HMAC-SHA256
 * fingerprint of the number's digits (key: WorkspaceDocument.accountKey) and
 * the last four digits for masked display. The full number is never stored.
 */
export interface AccountIdentity {
  readonly fingerprint: string;
  readonly last4: string;
}

export interface Account {
  readonly id: Id<"account">;
  readonly nickname: string;
  /** Bank or provider name as the owner or source gives it; null if unknown. */
  readonly provider: string | null;
  readonly type: AccountType;
  readonly currency: CurrencyCode;
  /** Owners (person IDs). Empty = owner not set yet; two or more = joint. */
  readonly ownerIds: readonly Id<"person">[];
  /** Inside the consolidated household boundary (§2.2). */
  readonly inHousehold: boolean;
  readonly status: AccountStatus;
  readonly openedOn: LocalDate | null;
  readonly closedOn: LocalDate | null;
  readonly identity: AccountIdentity | null;
  /**
   * Other identities confirmed by the owner as this account (PRD §4.1
   * "remember confirmed identity mappings"): e.g. a card statement that only
   * prints a masked number, moved here once by the owner. Never shown in full.
   */
  readonly identityAliases: readonly AccountIdentity[];
  readonly origin: AccountOrigin;
  readonly createdAt: IsoInstant;
}

// ── Statements (Appendix A "Imports/statements", A.2 "Statement + checks") ───

export type StatementFormat = "csv-template" | "csv-layout" | "pdf";
export const STATEMENT_FORMATS: readonly StatementFormat[] = ["csv-template", "csv-layout", "pdf"];

/** What kind of statement a PDF is, from its own evidence; "unknown" is never guessed. */
export type StatementKind = "deposit" | "card" | "unknown";
export const STATEMENT_KINDS: readonly StatementKind[] = ["deposit", "card", "unknown"];

/**
 * A figure or date read from a statement's header or summary (PRD §4.2:
 * "preserve original labels, date associations, signs, currency, source and
 * confidence"). The label is the statement's own wording, e.g. "Balance on
 * 01 March 2025" or "Payment to be credited by".
 */
export type StatementFieldKey =
  | "period-start"
  | "period-end"
  | "statement-date"
  | "opening-balance"
  | "closing-balance"
  | "money-in"
  | "money-out"
  | "previous-balance"
  | "new-balance"
  | "debits"
  | "credits"
  | "transaction-balance"
  | "apr"
  | "minimum-payment"
  | "payment-due-date"
  | "credit-limit"
  | "available-credit"
  | "scheduled-payment";
export const STATEMENT_FIELD_KEYS: readonly StatementFieldKey[] = [
  "period-start",
  "period-end",
  "statement-date",
  "opening-balance",
  "closing-balance",
  "money-in",
  "money-out",
  "previous-balance",
  "new-balance",
  "debits",
  "credits",
  "transaction-balance",
  "apr",
  "minimum-payment",
  "payment-due-date",
  "credit-limit",
  "available-credit",
  "scheduled-payment",
];

export type StatementFieldValue =
  /** Minor units as printed (magnitude), with the printed sign marker. */
  | { readonly type: "money"; readonly minor: number; readonly marker: "CR" | "DR" | "minus" | null }
  | { readonly type: "date"; readonly date: LocalDate }
  /** A percentage as printed, e.g. "24.9". */
  | { readonly type: "rate"; readonly percent: string }
  /** Two or more different values were printed for the same label: none is chosen. */
  | { readonly type: "conflict"; readonly count: number };

export interface StatementField {
  readonly key: StatementFieldKey;
  readonly label: string;
  readonly page: number | null;
  readonly value: StatementFieldValue;
}

/** How a PDF statement was read (provenance and confidence, PRD §4.1). */
export interface PdfFacts {
  readonly pages: number;
  /** Pages with no text layer that were read with local text recognition. */
  readonly ocrPages: number;
  /** Mean recognition confidence (0–100) over recognised words, or null. */
  readonly ocrConfidence: number | null;
  readonly kind: StatementKind;
  /** Bank or provider named by the statement, or null if not recognised. */
  readonly provider: string | null;
  /** Masked account evidence as printed, e.g. "••1234" (never the full number). */
  readonly maskedNumber: string | null;
}

/** How a card repayment is described by the issuer (PRD §5). */
export type RepaymentBasis = "full" | "minimum" | "fixed" | "unknown";
export const REPAYMENT_BASES: readonly RepaymentBasis[] = ["full", "minimum", "fixed", "unknown"];

/**
 * A card statement's notice of a scheduled direct debit from a nominated
 * account. Recorded as anticipated only: never a ledger transaction, never
 * repeated when the statement is re-imported. Matching to the actual payment
 * comes with reconciliation.
 */
export interface ExpectedRepayment {
  readonly amount: number;
  readonly date: LocalDate | null;
  /** Last four digits of the paying account if the statement prints them. */
  readonly fromAccountLast4: string | null;
  readonly basis: RepaymentBasis;
  readonly label: string;
}

/** How the statement's account was decided, shown to the owner. */
export type AccountMatch =
  | "chosen"
  | "account-number"
  | "nickname"
  | "created-from-number"
  | "created-from-template"
  | "remembered"
  | "unassigned";
export const ACCOUNT_MATCHES: readonly AccountMatch[] = [
  "chosen",
  "account-number",
  "remembered",
  "nickname",
  "created-from-number",
  "created-from-template",
  "unassigned",
];

export interface SkippedRow {
  /** 1-based row number in the source file. */
  readonly row: number;
  readonly reason: string;
}

/** Figures printed by the source. Null = not supplied (never zero by default). */
export interface ReportedFigures {
  readonly periodStart: LocalDate | null;
  readonly periodEnd: LocalDate | null;
  readonly issueDate: LocalDate | null;
  /** Signed minor units in the account's balance convention (see checks.ts). */
  readonly openingBalance: number | null;
  readonly closingBalance: number | null;
  /** Positive minor units. */
  readonly moneyIn: number | null;
  readonly moneyOut: number | null;
}

export interface Statement {
  readonly id: Id<"statement">;
  /** Null while unassigned (§4.1: never silently pick an account). */
  readonly accountId: Id<"account"> | null;
  readonly accountMatch: AccountMatch;
  readonly fileName: string;
  /** SHA-256 of the exact file bytes; the same file is never imported twice. */
  readonly fileSha256: string;
  readonly format: StatementFormat;
  /** Saved or built-in CSV or PDF layout used, if any. */
  readonly layoutId: string | null;
  readonly parserVersion: number;
  readonly currency: CurrencyCode;
  readonly importedAt: IsoInstant;
  readonly reported: ReportedFigures;
  /** Data rows read from the file (excluding headers and blank lines). */
  readonly rowsRead: number;
  /** Rows that could not be used, with plain reasons (first 500 kept). */
  readonly skippedRows: readonly SkippedRow[];
  readonly skippedRowCount: number;
  /** Identity read from the file (keyed fingerprint + last four), used to remember account links. */
  readonly identity: AccountIdentity | null;
  /** Header and summary figures with their source labels (PDF statements). */
  readonly fields: readonly StatementField[];
  /** PDF reading facts; null for CSV files. */
  readonly pdf: PdfFacts | null;
  readonly expectedRepayment: ExpectedRepayment | null;
}

// ── Transactions (Appendix A "Transaction ledger", A.2 "Transaction + parts") ─

export type TransactionOrigin = "import" | "manual";
export const TRANSACTION_ORIGINS: readonly TransactionOrigin[] = ["import", "manual"];

/** Which date `date` is: the actual transaction date, or posting date as a documented fallback (§4.3). */
export type DateBasis = "transaction" | "posting";
export const DATE_BASES: readonly DateBasis[] = ["transaction", "posting"];

export interface Transaction {
  readonly id: Id<"transaction">;
  readonly accountId: Id<"account"> | null;
  readonly statementId: Id<"statement"> | null;
  readonly origin: TransactionOrigin;
  /** 1-based source row and optional page (provenance). */
  readonly sourceRow: number | null;
  readonly sourcePage: number | null;
  /** Date used for attribution: actual transaction date where available. */
  readonly date: LocalDate;
  readonly postedDate: LocalDate | null;
  readonly dateBasis: DateBasis;
  /** Exact source description (raw, never rewritten). */
  readonly description: string;
  /** Signed minor units from the account holder's view: + money in, − money out. */
  readonly amount: number;
  readonly currency: CurrencyCode;
  /** Running balance printed on the row, if any, in the account's balance convention. */
  readonly balance: number | null;
  readonly typeCode: string | null;
  readonly reference: string | null;
  /**
   * Set when this row repeats a row already recorded from another statement
   * (overlapping files). Kept as evidence, hidden from totals (§4.4).
   */
  readonly duplicateOf: Id<"transaction"> | null;
  /**
   * The transaction's category and where it came from (PRD §6): chosen by the
   * owner, given by one of the owner's rules, or given automatically by the
   * built-in classifier with its evidence. Null = no category yet. The
   * category's group decides how the row counts (spending, income, savings,
   * between your accounts…), so renaming a category never changes a total.
   */
  readonly category: CategoryAssignment | null;
  /** A category the classifier or the owner's history suggests, not applied (§6.2 (e)). */
  readonly suggestion: CategorySuggestion | null;
  /** The owner's split into parts that add up exactly to `amount` (§8.1), or null. */
  readonly splits: readonly SplitPart[] | null;
  /**
   * The owner's tag for the kind of spending (§8.5): routine, predictable
   * irregular or exceptional. A second dimension that never changes the
   * category or the amounts. Null = not tagged by the owner (the app may
   * still infer one from regular payments or history).
   */
  readonly spendingType: SpendingType | null;
  readonly createdAt: IsoInstant;
}

/**
 * How a transaction counts in household totals (PRD §5, §5.1 "explicit
 * user-facing category and clear distinction between repayment/settlement,
 * purchases, interest and fees, cash advances, transfers, refunds, debt
 * principal and income"). Full spending categories come in a later phase;
 * these treatments are what keeps a payment from being counted twice.
 */
export type Treatment =
  | "spending"
  | "fees-interest"
  | "cash-advance"
  | "cash-withdrawal"
  | "refund"
  | "income"
  | "receipt"
  | "money-in"
  | "money-out"
  | "transfer"
  | "card-repayment"
  | "loan-repayment"
  | "savings-contribution"
  | "savings-withdrawal"
  | "investment-contribution"
  | "investment-withdrawal";
export const TREATMENTS: readonly Treatment[] = [
  "spending",
  "fees-interest",
  "cash-advance",
  "cash-withdrawal",
  "refund",
  "income",
  "receipt",
  "money-in",
  "money-out",
  "transfer",
  "card-repayment",
  "loan-repayment",
  "savings-contribution",
  "savings-withdrawal",
  "investment-contribution",
  "investment-withdrawal",
];
/** Treatments that move money between the household's own accounts: never spending or income. */
export const INTERNAL_TREATMENTS: readonly Treatment[] = ["transfer", "card-repayment", "loan-repayment", "savings-contribution", "savings-withdrawal"];

// ── Matched transfers and card repayments (PRD §4.3, §5, §5.1) ───────────────

/** Why two transactions were matched, in plain categories (no amounts or names). */
export type MatchEvidence =
  | "amount-and-dates"
  | "names-other-account"
  | "card-payment-words"
  | "transfer-words"
  | "reference"
  | "expected-repayment"
  | "exchange-rate"
  | "owner";
export const MATCH_EVIDENCE: readonly MatchEvidence[] = [
  "amount-and-dates",
  "names-other-account",
  "card-payment-words",
  "transfer-words",
  "reference",
  "expected-repayment",
  "exchange-rate",
  "owner",
];

export type LinkOrigin = "automatic" | "owner";
export const LINK_ORIGINS: readonly LinkOrigin[] = ["automatic", "owner"];

/**
 * The two sides of one movement between household accounts: the money
 * leaving one account (outIds, negative amounts) and arriving in another
 * (inIds, positive amounts). Usually one of each; several on a side for a
 * payment split or combined across statements. In one currency the two sides
 * total the same; across currencies each side has one currency and no
 * converted amount is stored.
 */
export interface Link {
  readonly id: Id<"link">;
  readonly outIds: readonly Id<"transaction">[];
  readonly inIds: readonly Id<"transaction">[];
  readonly origin: LinkOrigin;
  /** The owner has seen an automatic match and kept it. Links the owner made are always confirmed. */
  readonly confirmed: boolean;
  readonly evidence: readonly MatchEvidence[];
  readonly createdAt: IsoInstant;
}

/** A suggested pairing the owner said is not a match, or a match the owner undid: never suggested or made again. */
export interface DismissedMatch {
  /** The transactions concerned, sorted. */
  readonly ids: readonly Id<"transaction">[];
  readonly at: IsoInstant;
}

/**
 * An exchange rate typed by the owner (PRD §2.2: "store the rate's date and
 * source"). Used only to SUGGEST matches across currencies; never to convert
 * totals, and never to link anything automatically.
 */
export interface FxRate {
  readonly id: Id<"fxRate">;
  readonly from: CurrencyCode;
  readonly to: CurrencyCode;
  /** Units of `to` per one unit of `from`, as typed, e.g. "0.0625". */
  readonly rate: string;
  readonly date: LocalDate | null;
  readonly note: string;
  readonly createdAt: IsoInstant;
}

// ── Saved CSV layouts (§4.2 "local configurable mappings") ───────────────────

export type CsvDateOrder = "dmy" | "ymd" | "mdy";
export const CSV_DATE_ORDERS: readonly CsvDateOrder[] = ["dmy", "ymd", "mdy"];

/** For a single amount column: which sign means money in. */
export type CsvAmountSign = "positive-in" | "positive-out";
export const CSV_AMOUNT_SIGNS: readonly CsvAmountSign[] = ["positive-in", "positive-out"];

/** Zero-based column indexes; null = not in this layout. */
export interface CsvColumnMap {
  readonly date: number;
  readonly postedDate: number | null;
  readonly description: number;
  /** Either `amount`, or `moneyIn` and/or `moneyOut`. */
  readonly amount: number | null;
  readonly moneyIn: number | null;
  readonly moneyOut: number | null;
  readonly balance: number | null;
  readonly typeCode: number | null;
  readonly reference: number | null;
  readonly accountNumber: number | null;
}

export interface CsvLayout {
  readonly id: string;
  readonly name: string;
  readonly provider: string | null;
  readonly hasHeader: boolean;
  /** Normalised header row (when hasHeader) used to recognise the layout. */
  readonly headers: readonly string[];
  readonly columnCount: number;
  readonly columns: CsvColumnMap;
  readonly dateOrder: CsvDateOrder;
  readonly amountSign: CsvAmountSign;
  readonly decimalSeparator: "." | ",";
  readonly currency: CurrencyCode;
  readonly createdAt: IsoInstant;
}

// ── Saved PDF layouts (§4.1 "configurable/adaptive local layouts") ───────────

export type PdfColumnRole = "date" | "postedDate" | "description" | "typeCode" | "moneyIn" | "moneyOut" | "amount" | "balance" | "ignore";
export const PDF_COLUMN_ROLES: readonly PdfColumnRole[] = ["date", "postedDate", "description", "typeCode", "moneyIn", "moneyOut", "amount", "balance", "ignore"];

/** A column band across the page, in ten-thousandths of the page width (exact integers). */
export interface PdfLayoutColumn {
  readonly role: PdfColumnRole;
  readonly from: number;
  readonly to: number;
}

export interface PdfLayout {
  readonly id: string;
  readonly name: string;
  readonly provider: string | null;
  /** Normalised text of the column-heading line, used to recognise the layout; "" when there is none. */
  readonly headerSignature: string;
  readonly columns: readonly PdfLayoutColumn[];
  readonly kind: Exclude<StatementKind, "unknown">;
  readonly amountSign: CsvAmountSign;
  readonly dateOrder: CsvDateOrder;
  readonly decimalSeparator: "." | ",";
  readonly createdAt: IsoInstant;
}

export type AuditAction =
  | "workspace.created"
  | "workspace.opened"
  | "workspace.saved"
  | "workspace.copy-saved"
  | "workspace.migrated"
  | "passphrase.changed"
  | "household.updated"
  | "settings.changed"
  | "person.added"
  | "person.updated"
  | "person.removed"
  | "account.added"
  | "account.updated"
  | "account.removed"
  | "statement.imported"
  | "statement.reassigned"
  | "statement.deleted"
  | "transaction.added"
  | "transaction.deleted"
  | "layout.saved"
  | "layout.removed"
  | "match.linked"
  | "match.unlinked"
  | "match.confirmed"
  | "match.dismissed"
  | "treatment.changed"
  | "category.changed"
  | "category.saved"
  | "category.removed"
  | "transaction.split"
  | "rule.saved"
  | "rule.removed"
  | "beneficiary.saved"
  | "beneficiary.removed"
  | "budget.saved"
  | "budget.removed"
  | "classification.rerun"
  | "fx-rate.saved"
  | "fx-rate.removed"
  | "report.exported"
  | "recurring.saved"
  | "recurring.removed"
  | "spending-type.changed"
  | "cashflow.settings"
  | "holding.saved"
  | "holding.removed"
  | "valuation.saved"
  | "valuation.corrected"
  | "valuation.removed"
  | "earmark.saved"
  | "earmark.removed"
  | "workbook.imported"
  | "plan.saved"
  | "plan.removed"
  | "scenario.saved"
  | "scenario.removed"
  | "scenario.adopted"
  | "pack.imported"
  | "pack.changed"
  | "pack.removed"
  | "decision.saved"
  | "decision.removed"
  | "pay.saved"
  | "pay.removed"
  | "retirement.saved"
  | "retirement.removed"
  | "tax-year.imported"
  | "tax-year.removed"
  | "change.undone";

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  "workspace.created",
  "workspace.opened",
  "workspace.saved",
  "workspace.copy-saved",
  "workspace.migrated",
  "passphrase.changed",
  "household.updated",
  "settings.changed",
  "person.added",
  "person.updated",
  "person.removed",
  "account.added",
  "account.updated",
  "account.removed",
  "statement.imported",
  "statement.reassigned",
  "statement.deleted",
  "transaction.added",
  "transaction.deleted",
  "layout.saved",
  "layout.removed",
  "match.linked",
  "match.unlinked",
  "match.confirmed",
  "match.dismissed",
  "treatment.changed",
  "category.changed",
  "category.saved",
  "category.removed",
  "transaction.split",
  "rule.saved",
  "rule.removed",
  "beneficiary.saved",
  "beneficiary.removed",
  "budget.saved",
  "budget.removed",
  "classification.rerun",
  "fx-rate.saved",
  "fx-rate.removed",
  "report.exported",
  "recurring.saved",
  "recurring.removed",
  "spending-type.changed",
  "cashflow.settings",
  "holding.saved",
  "holding.removed",
  "valuation.saved",
  "valuation.corrected",
  "valuation.removed",
  "earmark.saved",
  "earmark.removed",
  "workbook.imported",
  "plan.saved",
  "plan.removed",
  "scenario.saved",
  "scenario.removed",
  "scenario.adopted",
  "pack.imported",
  "pack.changed",
  "pack.removed",
  "decision.saved",
  "decision.removed",
  "pay.saved",
  "pay.removed",
  "retirement.saved",
  "retirement.removed",
  "tax-year.imported",
  "tax-year.removed",
  "change.undone",
];

// ── Categories, rules, giving and monthly amounts (PRD §6, Phase 5) ─────────

/**
 * What a category means for the totals. The group, not the name, decides how
 * a row counts, so a renamed or custom category keeps the calculation logic
 * (§6.1 "custom categories and renamed labels preserve calculation logic").
 */
export type CategoryGroup =
  | "income"
  | "receipts"
  | "refunds"
  | "living"
  | "giving"
  | "tax"
  | "debt-costs"
  | "debt-principal"
  | "savings"
  | "investments"
  | "cash"
  | "internal"
  | "unclassified";
export const CATEGORY_GROUPS: readonly CategoryGroup[] = [
  "income",
  "receipts",
  "refunds",
  "living",
  "giving",
  "tax",
  "debt-costs",
  "debt-principal",
  "savings",
  "investments",
  "cash",
  "internal",
  "unclassified",
];

/** The owner decides which costs are essential (§6.1); built-in categories start undecided unless obvious. */
export type EssentialFlag = "essential" | "flexible" | "undecided";
export const ESSENTIAL_FLAGS: readonly EssentialFlag[] = ["essential", "flexible", "undecided"];

export interface Category {
  readonly id: Id<"category">;
  /** Stable key of a built-in category (the classifier refers to it); null for the owner's own. */
  readonly key: string | null;
  readonly name: string;
  readonly group: CategoryGroup;
  /** One level of subcategories: a parent in the same group, or null. */
  readonly parentId: Id<"category"> | null;
  readonly essential: EssentialFlag;
  /** Hidden from menus; rows already in it keep it. */
  readonly hidden: boolean;
  readonly createdAt: IsoInstant;
}

export type AssignmentSource = "owner" | "rule" | "automatic";
export const ASSIGNMENT_SOURCES: readonly AssignmentSource[] = ["owner", "rule", "automatic"];

export interface CategoryAssignment {
  readonly categoryId: Id<"category">;
  readonly source: AssignmentSource;
  /** The rule that gave it (source "rule"); null when that rule was later removed. */
  readonly ruleId: Id<"rule"> | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  /** The owner's purpose note, e.g. "school fees for J". */
  readonly note: string;
  /** Plain-English reason, e.g. 'Matched "SOUTH EAST WATER" and a direct debit'. */
  readonly evidence: string;
  /** Built-in classifier version for automatic categories (re-run is explicit), else null. */
  readonly classifierVersion: number | null;
  readonly at: IsoInstant;
}

export interface CategorySuggestion {
  readonly categoryId: Id<"category">;
  readonly evidence: string;
  readonly classifierVersion: number;
}

export interface SplitPart {
  readonly id: Id<"transactionPart">;
  /** Same sign as the transaction; the parts add up exactly to its amount. */
  readonly amount: number;
  readonly categoryId: Id<"category"> | null;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  readonly note: string;
}

export type RuleDirection = "in" | "out" | "any";
export const RULE_DIRECTIONS: readonly RuleDirection[] = ["in", "out", "any"];

/**
 * What a rule matches (§6.3, §6.5): whole words of the payee as the app
 * normalises it, never a free pattern, optionally narrowed by direction,
 * account, type code and a reference word.
 */
export interface RuleMatch {
  readonly payee: string;
  readonly direction: RuleDirection;
  readonly accountId: Id<"account"> | null;
  readonly typeCode: string | null;
  readonly reference: string | null;
}

export interface Rule {
  readonly id: Id<"rule">;
  readonly match: RuleMatch;
  readonly categoryId: Id<"category">;
  readonly beneficiaryId: Id<"beneficiary"> | null;
  /** Used for statements uploaded from now on. */
  readonly future: boolean;
  readonly enabled: boolean;
  /** The transaction the owner was categorising when they made the rule (provenance). */
  readonly createdFrom: Id<"transaction"> | null;
  /** Goes up by one at each edit. */
  readonly version: number;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type BeneficiaryKind = "charity" | "church" | "family" | "friend" | "organisation" | "other";
export const BENEFICIARY_KINDS: readonly BeneficiaryKind[] = ["charity", "church", "family", "friend", "organisation", "other"];
export type Recurrence = "recurring" | "one-off" | "undecided";
export const RECURRENCES: readonly Recurrence[] = ["recurring", "one-off", "undecided"];
export type Commitment = "committed" | "discretionary" | "undecided";
export const COMMITMENTS: readonly Commitment[] = ["committed", "discretionary", "undecided"];

/** Someone the household gives to or supports (§6.7). A nickname only; never an account number. */
export interface Beneficiary {
  readonly id: Id<"beneficiary">;
  readonly nickname: string;
  readonly kind: BeneficiaryKind;
  /** ISO 3166-1 alpha-2, e.g. "GB", "GH"; null if not said. */
  readonly country: string | null;
  readonly recurrence: Recurrence;
  readonly commitment: Commitment;
  readonly note: string;
  readonly createdAt: IsoInstant;
}

/** An optional monthly amount for a category (owner's choice; descriptive, never a judgement). */
export interface Budget {
  readonly id: Id<"budget">;
  readonly categoryId: Id<"category">;
  readonly currency: CurrencyCode;
  /** Positive minor units per calendar month. */
  readonly monthlyAmount: number;
  /** First month it applies to, "YYYY-MM". */
  readonly fromMonth: string;
  readonly note: string;
  readonly createdAt: IsoInstant;
}

// ── Cash flow, regular payments and resilience (PRD §8, Phase 6) ─────────────

/** The second, analytical dimension of spending (§8.5). */
export type SpendingType = "routine" | "irregular" | "exceptional";
export const SPENDING_TYPES: readonly SpendingType[] = ["routine", "irregular", "exceptional"];

export type Frequency = "weekly" | "fortnightly" | "four-weekly" | "monthly" | "quarterly" | "yearly";
export const FREQUENCIES: readonly Frequency[] = ["weekly", "fortnightly", "four-weekly", "monthly", "quarterly", "yearly"];

export type RecurringState = "confirmed" | "stopped" | "one-off";
export const RECURRING_STATES: readonly RecurringState[] = ["confirmed", "stopped", "one-off"];

export type FlowDirection = "in" | "out";
export const FLOW_DIRECTIONS: readonly FlowDirection[] = ["in", "out"];

/**
 * The owner's decision about a regular payment or receipt (§8.4). The app
 * detects likely series from the ledger; nothing is stored until the owner
 * confirms one, stops monitoring it or marks it one-off. A series is
 * identified by normalised payee words, direction and currency, optionally
 * narrowed to one account and an amount range (to tell apart two
 * subscriptions from one payee), and can absorb other payee wordings
 * (merge). It never creates ledger rows or changes amounts.
 */
export interface RecurringSeries {
  readonly id: Id<"recurring">;
  readonly payeeKey: string;
  /** Other payee wordings the owner merged into this series. */
  readonly mergedKeys: readonly string[];
  readonly direction: FlowDirection;
  readonly currency: CurrencyCode;
  readonly accountId: Id<"account"> | null;
  /** Positive minor units; both null = any amount. */
  readonly amountMin: number | null;
  readonly amountMax: number | null;
  readonly state: RecurringState;
  /** The owner's name for it, e.g. "Gym". */
  readonly name: string;
  /** The owner's frequency, or null to use the detected one. */
  readonly frequency: Frequency | null;
  /** A required cash commitment, counted in essential spending cover (§8.6) unless its category is already essential. */
  readonly essential: boolean;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

/** "Tag every payment to this payee as …" (§8.5 "bulk apply to a pattern"). */
export interface SpendingTypeRule {
  readonly id: Id<"tagRule">;
  readonly payeeKey: string;
  readonly direction: FlowDirection;
  readonly type: SpendingType;
  readonly createdAt: IsoInstant;
}

export interface CashflowSettings {
  /** A regular payment's amount counts as changed when it moves by more than this (whole percent, 1–100). */
  readonly changeThresholdPercent: number;
  /** Accounts the owner says can't be used now (notice, restricted, someone else's money). */
  readonly coverExcludedAccountIds: readonly Id<"account">[];
  /** The owner's own monthly essential amount, used instead of the history when set. */
  readonly essentialMonthly: { readonly currency: CurrencyCode; readonly amount: number } | null;
}

export const DEFAULT_CASHFLOW_SETTINGS: CashflowSettings = { changeThresholdPercent: 10, coverExcludedAccountIds: [], essentialMonthly: null };
export const MAX_RECURRING = 2_000;
export const MAX_TAG_RULES = 2_000;
export const MAX_MERGED_KEYS = 20;


// ── Holdings, valuations and money set aside (PRD §9, §10; data version 7) ──

/** What an asset is (PRD §9.1 "proper investment breakdowns … extensible other types"). */
export type AssetType =
  | "current"
  | "easy-access"
  | "notice"
  | "fixed-term"
  | "cash-isa"
  | "lifetime-isa"
  | "stocks-isa"
  | "general-investment"
  | "funds-shares-bonds"
  | "pension"
  | "property"
  | "vehicle"
  | "business"
  | "other-asset";
export const ASSET_TYPES: readonly AssetType[] = [
  "current",
  "easy-access",
  "notice",
  "fixed-term",
  "cash-isa",
  "lifetime-isa",
  "stocks-isa",
  "general-investment",
  "funds-shares-bonds",
  "pension",
  "property",
  "vehicle",
  "business",
  "other-asset",
];

export type DebtType = "mortgage" | "secured-loan" | "personal-loan" | "car-finance" | "credit-card" | "overdraft" | "student-loan" | "family-loan" | "other-debt";
export const DEBT_TYPES: readonly DebtType[] = ["mortgage", "secured-loan", "personal-loan", "car-finance", "credit-card", "overdraft", "student-loan", "family-loan", "other-debt"];

/** How soon the money can be used (§9.3 "currently accessible cash"). */
export type Access = "instant" | "notice" | "fixed-term" | "locked" | "unknown";
export const ACCESS_LEVELS: readonly Access[] = ["instant", "notice", "fixed-term", "locked", "unknown"];

export type AssetClass = "cash" | "bonds" | "uk-shares" | "global-shares" | "property-funds" | "multi-asset" | "other";
export const ASSET_CLASSES: readonly AssetClass[] = ["cash", "bonds", "uk-shares", "global-shares", "property-funds", "multi-asset", "other"];

export type HoldingStatus = "active" | "closed";
export const HOLDING_STATUSES: readonly HoldingStatus[] = ["active", "closed"];

/** Part of an investment's underlying exposure, in whole percent (the slices add up to 100). */
export interface AllocationSlice {
  readonly assetClass: AssetClass;
  readonly percent: number;
}

/** An optional individual fund, share or bond line inside an investment account (owner's choice). */
export interface InvestmentLine {
  readonly id: Id<"holdingLine">;
  readonly name: string;
  readonly assetClass: AssetClass;
  /** Units held as an exact decimal, or null when not recorded. */
  readonly units: string | null;
  /** Value in the holding's currency (minor units, not negative) on `date`. */
  readonly value: number;
  readonly date: LocalDate;
}

export type RateKind = "fixed" | "variable" | "tracker";
export const RATE_KINDS: readonly RateKind[] = ["fixed", "variable", "tracker"];
/** Supplied = a contractual or quoted rate; assumed = the owner's assumption for planning (never shown as actual). */
export type RateSource = "supplied" | "assumed";
export const RATE_SOURCES: readonly RateSource[] = ["supplied", "assumed"];

/**
 * A dated interest rate (§9.2 "contractual quoted annual rate and basis",
 * §10.2 "several rate periods … never replace historical rates"). The rate is
 * an exact annual percentage ("4.29"), or null when the period is known but
 * its rate isn't (e.g. the rate after a fix ends).
 */
export interface RatePeriod {
  readonly id: Id<"ratePeriod">;
  readonly from: LocalDate;
  /** Last day of the period, or null when open-ended. */
  readonly until: LocalDate | null;
  readonly kind: RateKind;
  readonly annualRate: string | null;
  readonly source: RateSource;
  readonly note: string;
}

export interface Asset {
  readonly id: Id<"asset">;
  readonly type: AssetType;
  readonly nickname: string;
  readonly provider: string | null;
  readonly currency: CurrencyCode;
  readonly ownerIds: readonly Id<"person">[];
  /** The statement account this is (balances then come from statements); null for a holding with no statements. */
  readonly accountId: Id<"account"> | null;
  readonly inHousehold: boolean;
  readonly access: Access;
  /** Notice period, penalties or restrictions, in the owner's words. */
  readonly accessNote: string;
  readonly status: HoldingStatus;
  readonly openedOn: LocalDate | null;
  readonly closedOn: LocalDate | null;
  /** Savings rate history (optional). */
  readonly rates: readonly RatePeriod[];
  readonly allocation: readonly AllocationSlice[];
  readonly lines: readonly InvestmentLine[];
  /** Property only: the owner confirmed there is no mortgage (§10.1 "do not infer absence of debt"). */
  readonly noMortgage: boolean;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type RepaymentType = "repayment" | "interest-only" | "mixed";
export const REPAYMENT_TYPES: readonly RepaymentType[] = ["repayment", "interest-only", "mixed"];
export type InterestMethod = "monthly" | "daily" | "unknown";
export const INTEREST_METHODS: readonly InterestMethod[] = ["monthly", "daily", "unknown"];

export type DebtEventKind = "overpayment" | "payment-holiday" | "instalment-change" | "fee-paid" | "fee-added";
export const DEBT_EVENT_KINDS: readonly DebtEventKind[] = ["overpayment", "payment-holiday", "instalment-change", "fee-paid", "fee-added"];

/** A dated change to a loan: lump sum, holiday month, new instalment, or a fee paid or added to the balance. */
export interface DebtEvent {
  readonly id: Id<"debtEvent">;
  readonly date: LocalDate;
  readonly kind: DebtEventKind;
  /** Positive minor units; null only for a payment holiday. */
  readonly amount: number | null;
  readonly note: string;
}

/** Contractual terms of a mortgage or loan, as far as the owner knows them (§10.1, §10.2). */
export interface DebtTerms {
  readonly repayment: RepaymentType;
  /** Mixed: the part of the balance on interest only. */
  readonly interestOnlyPart: number | null;
  /** The monthly instalment, or null to calculate it from balance, rate and term. */
  readonly instalment: number | null;
  readonly paymentDay: number | null;
  readonly firstPaymentDate: LocalDate | null;
  readonly maturityDate: LocalDate | null;
  readonly interestMethod: InterestMethod;
  readonly ratePeriods: readonly RatePeriod[];
  /** Overpayments allowed each year without a charge, as a percentage of the balance. */
  readonly overpaymentAllowance: string | null;
  /** Early repayment charge percentage and the date it ends. */
  readonly earlyRepaymentCharge: string | null;
  readonly earlyRepaymentUntil: LocalDate | null;
  readonly events: readonly DebtEvent[];
  /** The confirmed regular payment that pays this loan (links bank instalments; never a second expense). */
  readonly paymentSeriesId: Id<"recurring"> | null;
}

export interface Liability {
  readonly id: Id<"liability">;
  readonly type: DebtType;
  readonly nickname: string;
  readonly provider: string | null;
  readonly currency: CurrencyCode;
  readonly ownerIds: readonly Id<"person">[];
  readonly accountId: Id<"account"> | null;
  readonly inHousehold: boolean;
  readonly status: HoldingStatus;
  readonly openedOn: LocalDate | null;
  readonly closedOn: LocalDate | null;
  /** The property this mortgage or secured loan is on. */
  readonly propertyId: Id<"asset"> | null;
  readonly terms: DebtTerms | null;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type ValuationSource = "owner" | "lender" | "provider" | "valuer" | "workbook";
export const VALUATION_SOURCES: readonly ValuationSource[] = ["owner", "lender", "provider", "valuer", "workbook"];

/**
 * A dated value of an asset or outstanding balance of a debt (§9.1 "preserve
 * the historical observations"). Never edited in place: a correction is a new
 * observation that names the one it corrects, so the history stays visible.
 */
export interface Valuation {
  readonly id: Id<"valuation">;
  readonly holdingId: Id<"asset"> | Id<"liability">;
  readonly date: LocalDate;
  /** Minor units: an asset's value, or the amount owed on a debt (not negative). */
  readonly amount: number;
  readonly source: ValuationSource;
  readonly note: string;
  /** The observation this one corrects, or null. */
  readonly corrects: Id<"valuation"> | null;
  readonly createdAt: IsoInstant;
}

export type EarmarkKind = "goal" | "obligation" | "reserve" | "other";
export const EARMARK_KINDS: readonly EarmarkKind[] = ["goal", "obligation", "reserve", "other"];
export type EarmarkStatus = "active" | "released" | "fulfilled";
export const EARMARK_STATUSES: readonly EarmarkStatus[] = ["active", "released", "fulfilled"];

/**
 * Money set aside from accessible cash (§9.3): reduces uncommitted cash and
 * essential spending cover, never net worth. Dated, so historical positions
 * use the earmarks of their own date.
 */
export interface Earmark {
  readonly id: Id<"earmark">;
  /** The account it's held in, or null for the shared pool of accessible cash in that currency. */
  readonly accountId: Id<"account"> | null;
  readonly currency: CurrencyCode;
  readonly amount: number;
  readonly purpose: string;
  readonly kind: EarmarkKind;
  readonly from: LocalDate;
  /** Optional planned release date. */
  readonly until: LocalDate | null;
  readonly status: EarmarkStatus;
  /** When it was released or fulfilled. */
  readonly statusDate: LocalDate | null;
  readonly createdAt: IsoInstant;
}

// ── Planning: children, goals, milestones and the forward cash flow (PRD §11, Phase 8) ──

/**
 * How an amount grows with prices: the household rate, the owner's own rate
 * for this item, or not at all (a fixed amount, or a quote already in future
 * money). "own" carries the rate; the others carry null.
 */
export type InflationMode = "household" | "own" | "none";
export const INFLATION_MODES: readonly InflationMode[] = ["household", "own", "none"];
export interface InflationChoice {
  readonly mode: InflationMode;
  readonly rate: string | null;
}

/** A change to the household inflation rate from a date (e.g. 4% from 2027, then 2.5% from 2029). */
export interface InflationPeriod {
  readonly from: LocalDate;
  readonly rate: string;
}

export type ForecastBasis = "normal-month" | "entered";
export const FORECAST_BASES: readonly ForecastBasis[] = ["normal-month", "entered"];

export interface PlanningSettings {
  /** The household's default annual inflation (%), or null when not set. Never filled in for the owner. */
  readonly inflationRate: string | null;
  /** The date that rate is quoted from ("prices as at"), or null. */
  readonly inflationBaseDate: LocalDate | null;
  /** Later changes to the household rate, in date order. */
  readonly inflationPeriods: readonly InflationPeriod[];
  /** Plans + confirmed regular payments + the chosen normal month, or only what the owner enters (plus confirmed regulars). */
  readonly forecastBasis: ForecastBasis;
  /** The owner's choice of months and method for everyday spending; null until chosen (no default). */
  readonly normalMonths: 3 | 6 | 12 | null;
  readonly normalMethod: "median" | "mean" | null;
  /** How far ahead the forward cash flow runs, in months. */
  readonly horizonMonths: number;
}

export const DEFAULT_PLANNING_SETTINGS: PlanningSettings = {
  inflationRate: null,
  inflationBaseDate: null,
  inflationPeriods: [],
  forecastBasis: "normal-month",
  normalMonths: null,
  normalMethod: null,
  horizonMonths: 24,
};

/** A child or other beneficiary of goals. A nickname is enough. */
export interface Child {
  readonly id: Id<"child">;
  readonly nickname: string;
  readonly birthYear: number | null;
  /** The same person in Giving & support, if the owner links them. */
  readonly beneficiaryId: Id<"beneficiary"> | null;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type GoalKind = "education" | "home" | "emergency" | "travel" | "family" | "retirement" | "other";
export const GOAL_KINDS: readonly GoalKind[] = ["education", "home", "emergency", "travel", "family", "retirement", "other"];
export type GoalStatus = "active" | "achieved" | "archived";
export const GOAL_STATUSES: readonly GoalStatus[] = ["active", "achieved", "archived"];
export type PriceBasis = "today" | "quoted";
export const PRICE_BASES: readonly PriceBasis[] = ["today", "quoted"];

/** An outcome (school education, a house deposit). Its milestones are the dated steps and costs. */
export interface Goal {
  readonly id: Id<"goal">;
  readonly name: string;
  /** The child it's for, or null for a household or personal goal. */
  readonly childId: Id<"child"> | null;
  readonly kind: GoalKind;
  readonly currency: CurrencyCode;
  /** An overall target, used only when the goal has no milestones. */
  readonly target: number | null;
  readonly targetDate: LocalDate | null;
  /** "today": the target is in prices as at priceDate and grows with inflation; "quoted": already in money of the target date. */
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  /** Planned saving towards the goal each month, with its dates. */
  readonly monthlySaving: number | null;
  readonly savingFrom: LocalDate | null;
  readonly savingUntil: LocalDate | null;
  /** Assumed annual return on the goal's savings, net of fees (an assumption, not a forecast); null = no growth. */
  readonly assumedReturn: string | null;
  readonly status: GoalStatus;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type MilestoneFrequency = "once" | "monthly" | "quarterly" | "termly" | "yearly";
export const MILESTONE_FREQUENCIES: readonly MilestoneFrequency[] = ["once", "monthly", "quarterly", "termly", "yearly"];
export type Verification = "confirmed" | "estimate";
export const VERIFICATIONS: readonly Verification[] = ["confirmed", "estimate"];

/** A dated step or cost of a goal (term fees, enrolment, a deposit date). */
export interface Milestone {
  readonly id: Id<"milestone">;
  /** The goal it belongs to, or null while not linked. */
  readonly goalId: Id<"goal"> | null;
  readonly name: string;
  readonly currency: CurrencyCode;
  /** Each payment, positive minor units. */
  readonly amount: number;
  readonly frequency: MilestoneFrequency;
  /** The first (or only) payment date. */
  readonly date: LocalDate;
  /** The last payment on or before this date; null for a one-off. */
  readonly until: LocalDate | null;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly verification: Verification;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

/** Part of an amount set aside, allocated to one goal. An earmark's allocations never add up to more than it. */
export interface Allocation {
  readonly id: Id<"allocation">;
  readonly earmarkId: Id<"earmark">;
  readonly goalId: Id<"goal">;
  /** In the earmark's currency. */
  readonly amount: number;
  readonly createdAt: IsoInstant;
}

export type PlanDirection = "in" | "out";
export const PLAN_DIRECTIONS: readonly PlanDirection[] = ["in", "out"];
export type PlanFrequency = "once" | "monthly" | "quarterly" | "yearly";
export const PLAN_FREQUENCIES: readonly PlanFrequency[] = ["once", "monthly", "quarterly", "yearly"];
export type Flexibility = "essential" | "flexible";
export const FLEXIBILITIES: readonly Flexibility[] = ["essential", "flexible"];

/** A planned future cost or income for the forward cash flow (§11.1). */
export interface PlannedItem {
  readonly id: Id<"commitment">;
  readonly name: string;
  readonly direction: PlanDirection;
  /** Each payment, minor units; 0 only when it ends a regular payment. */
  readonly amount: number;
  readonly currency: CurrencyCode;
  readonly frequency: PlanFrequency;
  readonly start: LocalDate;
  readonly end: LocalDate | null;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly flexibility: Flexibility;
  /** Who is responsible, if said. */
  readonly personId: Id<"person"> | null;
  /** From its start date this replaces (or, at 0, ends) a confirmed regular payment. */
  readonly replacesSeriesId: Id<"recurring"> | null;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export const MAX_CHILDREN = 100;
export const MAX_GOALS = 500;
export const MAX_MILESTONES = 2_000;
export const MAX_ALLOCATIONS = 2_000;
export const MAX_PLANNED_ITEMS = 1_000;
export const MAX_INFLATION_PERIODS = 50;
export const MIN_HORIZON_MONTHS = 12;
export const MAX_HORIZON_MONTHS = 600;

// ── Scenarios, assumption packs and decisions (PRD §12 and §13, Phase 9) ────

/**
 * One change a scenario makes to the owner's plan. Changes never touch the
 * real records: they are laid over a copy when the scenario is worked out.
 * Percentage changes are numbers with up to 2 decimals and may be negative;
 * an assumed return may be negative too (a stress test).
 */
export type ScenarioChange =
  /** A different household inflation rate, with optional later changes. */
  | { readonly kind: "inflation"; readonly rate: string; readonly periods: readonly InflationPeriod[] }
  /** One unit of `currency` costs this much more (or less) of the reporting currency. */
  | { readonly kind: "fx"; readonly currency: CurrencyCode; readonly percent: number }
  /** Regular income (one payment, or all of it) changes by a percentage between two dates; −100 stops it. */
  | { readonly kind: "income"; readonly seriesId: Id<"recurring"> | null; readonly percent: number; readonly from: LocalDate; readonly until: LocalDate | null }
  /** Everyday spending changes by a percentage between two dates. */
  | { readonly kind: "everyday"; readonly percent: number; readonly from: LocalDate; readonly until: LocalDate | null }
  /** An extra cost or income that isn't in the plan. */
  | { readonly kind: "item"; readonly name: string; readonly direction: PlanDirection; readonly amount: number; readonly currency: CurrencyCode; readonly frequency: PlanFrequency; readonly start: LocalDate; readonly end: LocalDate | null; readonly inflated: boolean }
  /** A planned cost or income left out, at another amount, or moved by whole months. */
  | { readonly kind: "planned"; readonly itemId: Id<"commitment">; readonly skip: boolean; readonly amount: number | null; readonly shiftMonths: number }
  /** A goal's costs, dates, monthly saving, assumed return or own inflation. Null keeps the plan's. */
  | { readonly kind: "goal"; readonly goalId: Id<"goal">; readonly costPercent: number; readonly shiftMonths: number; readonly monthlySaving: number | null; readonly assumedReturn: string | null; readonly inflationRate: string | null }
  /** Money set aside allocated to a goal (the whole amount for that goal; 0 ends it). */
  | { readonly kind: "allocation"; readonly earmarkId: Id<"earmark">; readonly goalId: Id<"goal">; readonly amount: number }
  /** Money set aside that the scenario frees up as cash. */
  | { readonly kind: "release"; readonly earmarkId: Id<"earmark">; readonly amount: number }
  /** Extra mortgage or loan payments. */
  | { readonly kind: "overpay"; readonly debtId: Id<"liability">; readonly monthly: number; readonly from: LocalDate; readonly lump: number; readonly lumpDate: LocalDate | null }
  | { readonly kind: "refinance"; readonly debtId: Id<"liability">; readonly from: LocalDate; readonly rate: string; readonly termMonths: number | null; readonly fee: number; readonly feeAdded: boolean }
  /** A different rate from a date. */
  | { readonly kind: "loan-rate"; readonly debtId: Id<"liability">; readonly from: LocalDate; readonly rate: string }
  /** Money invested instead, in the reporting currency, at a return the owner assumes. */
  | { readonly kind: "invest"; readonly monthly: number; readonly lump: number; readonly from: LocalDate; readonly annualReturn: string }
  /** More gross pay put into pensions (PRD §11.4), in pounds sterling: part of each month's pay, part of each bonus between the dates, or both. */
  | { readonly kind: "sacrifice"; readonly jobId: Id<"job">; readonly method: ExtraPensionMethod; readonly monthly: number; readonly bonus: number; readonly from: LocalDate; readonly until: LocalDate | null }
  /** A different gross salary for a job from a date. */
  | { readonly kind: "pay"; readonly jobId: Id<"job">; readonly annualSalary: number; readonly from: LocalDate }
  /** When someone stops work, and any part-time stage before it. */
  | { readonly kind: "retire"; readonly personId: Id<"person">; readonly workEnds: LocalDate; readonly reducedFrom: LocalDate | null; readonly reducedPercent: number }
  /** Other retirement assumptions. Null keeps the plan's. */
  | { readonly kind: "later-life"; readonly livingCosts: number | null; readonly investmentReturn: string | null; readonly pensionReturn: string | null; readonly untilAge: number | null };
export type ScenarioChangeKind = ScenarioChange["kind"];
export const SCENARIO_CHANGE_KINDS: readonly ScenarioChangeKind[] = ["inflation", "fx", "income", "everyday", "item", "planned", "goal", "allocation", "release", "overpay", "refinance", "loan-rate", "invest", "sacrifice", "pay", "retire", "later-life"];

/** The results kept with a saved scenario, in the reporting currency. */
export interface ScenarioOutcome {
  /** Each month's closing cash, from the month of the basis date. */
  readonly closings: readonly number[];
  readonly totalIn: number;
  readonly totalOut: number;
  readonly lowest: number;
  /** "YYYY-MM". */
  readonly lowestMonth: string;
  readonly firstShortfall: string | null;
  /** Closing cash in today's money, or null when household inflation isn't set. */
  readonly endToday: number | null;
  readonly goalsStillNeeded: number;
  /** Interest still to pay on loans with terms (up to 50 years), or null when it can't be worked out. */
  readonly loanInterest: number | null;
  /** Fees and early repayment charges. */
  readonly loanCharges: number;
  readonly loanBalanceAtEnd: number | null;
  /** When the last loan is paid off, or null when it isn't within reach. */
  readonly loanPayoff: LocalDate | null;
  /** What the scenario's own investments would be worth at the end, at the assumed return. */
  readonly invested: number;
  /** Pay worked out for a full tax year, or null when no job has been entered (or its tax year has no figures). */
  readonly pay: PayOutcome | null;
  /** The retirement plan worked out, or null when there isn't one (or something it needs is missing). */
  readonly retirement: RetirementOutcome | null;
}

/** Everyone's jobs added up after each person's own tax, for the tax year of `year`. */
export interface PayOutcome {
  /** e.g. "2026/27". */
  readonly year: string;
  readonly takeHome: number;
  readonly taxAndNi: number;
  /** Everything going into pensions: yours, your employer's and tax relief. */
  readonly pensionAdded: number;
}

export interface RetirementOutcome {
  /** The first tax year with costs nothing can pay for, or null. */
  readonly firstShortfall: string | null;
  /** All the unpaid costs, in today's money. */
  readonly shortfallToday: number;
  /** Cash, investments and pension pots at the end, in today's money. */
  readonly assetsAtEndToday: number;
  /** Cash and investments short in the gap before pensions can be used, in today's money. */
  readonly bridgeShort: number;
}

/** What a saved version was worked out from, so results on different bases are never mixed up silently. */
export interface ScenarioBasis {
  readonly date: LocalDate;
  readonly startingCash: number;
  readonly currency: CurrencyCode;
  readonly horizonMonths: number;
}

export interface ScenarioPackRef {
  readonly packKey: string;
  readonly name: string;
  readonly version: string;
}

export interface ScenarioVersion {
  readonly version: number;
  readonly savedAt: IsoInstant;
  readonly note: string;
  readonly changes: readonly ScenarioChange[];
  /** Packs the changes came from. */
  readonly packs: readonly ScenarioPackRef[];
  readonly basis: ScenarioBasis;
  /** The plan as it was, worked out on the same basis. */
  readonly plan: ScenarioOutcome;
  readonly outcome: ScenarioOutcome;
}

export type ScenarioStatus = "active" | "archived";
export const SCENARIO_STATUSES: readonly ScenarioStatus[] = ["active", "archived"];

export interface Scenario {
  readonly id: Id<"scenario">;
  readonly name: string;
  readonly status: ScenarioStatus;
  /** Oldest first; the last one is current. Never empty. */
  readonly versions: readonly ScenarioVersion[];
  readonly adoptedAt: IsoInstant | null;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

/** What a pack row measures. Only some have a calculation that can use them; the rest are kept for reference. */
export type PackMeasure =
  | "household-inflation"
  | "education-inflation"
  | "income-change"
  | "everyday-change"
  | "investment-return"
  | "mortgage-rate"
  | "fx-change"
  | "fx-rate"
  | "property-growth"
  | "wage-growth"
  | "price-index"
  | "tax-parameter"
  | "other";
export const PACK_MEASURES: readonly PackMeasure[] = ["household-inflation", "education-inflation", "income-change", "everyday-change", "investment-return", "mortgage-rate", "fx-change", "fx-rate", "property-growth", "wage-growth", "price-index", "tax-parameter", "other"];
export type PackRowType = "reference" | "forecast" | "hypothetical";
export const PACK_ROW_TYPES: readonly PackRowType[] = ["reference", "forecast", "hypothetical"];
export type PackValueBasis = "nominal" | "real" | "gross" | "net" | "not-stated";
export const PACK_VALUE_BASES: readonly PackValueBasis[] = ["nominal", "real", "gross", "net", "not-stated"];

export interface PackRow {
  readonly rowKey: string;
  /** e.g. "Cautious"; rows with the same name are used together. */
  readonly scenario: string;
  readonly measure: PackMeasure;
  /** An exact decimal as typed, e.g. "3.5" or "-10". */
  readonly value: string;
  readonly unit: string;
  readonly currency: CurrencyCode | null;
  readonly place: string;
  readonly from: LocalDate | null;
  readonly until: LocalDate | null;
  readonly type: PackRowType;
  readonly valueBasis: PackValueBasis;
  /** Source text is shown as plain text only: never opened, never run. */
  readonly source: string;
  readonly reference: string;
  readonly sourceDate: LocalDate | null;
  readonly notes: string;
}

export interface AssumptionPack {
  readonly id: Id<"assumptionPack">;
  /** The pack's own ID from the file; with the version it identifies the pack. */
  readonly packKey: string;
  readonly name: string;
  readonly version: string;
  readonly fileName: string;
  readonly importedAt: IsoInstant;
  /** Switched off packs are kept but can't be used in new scenarios. */
  readonly enabled: boolean;
  readonly rows: readonly PackRow[];
}

export type DecisionOutcome = "adopted" | "chosen" | "deferred" | "rejected";
export const DECISION_OUTCOMES: readonly DecisionOutcome[] = ["adopted", "chosen", "deferred", "rejected"];

/** A short record of a decision (§12). */
export interface Decision {
  readonly id: Id<"decision">;
  readonly date: LocalDate;
  readonly title: string;
  /** The scenarios compared, by name as they were (a scenario can be removed later). */
  readonly options: readonly string[];
  readonly decision: DecisionOutcome;
  /** Which of the options was chosen. Null when none was, or nothing was compared. */
  readonly choice: string | null;
  readonly reason: string;
  readonly uncertainties: string;
  readonly action: string;
  readonly reviewDate: LocalDate | null;
  /** What actually happened, added later. */
  readonly result: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

/** The plan as it was just before a scenario was adopted. Kept for reference, never changed. */
export interface PlanSnapshot {
  readonly id: Id<"planSnapshot">;
  readonly takenAt: IsoInstant;
  readonly reason: string;
  readonly planning: PlanningSettings;
  readonly goals: readonly Goal[];
  readonly milestones: readonly Milestone[];
  readonly allocations: readonly Allocation[];
  readonly plannedItems: readonly PlannedItem[];
  readonly earmarks: readonly Earmark[];
  readonly retirement: RetirementPlan | null;
}

export const MAX_SCENARIOS = 200;
export const MAX_SCENARIO_VERSIONS = 50;
export const MAX_SCENARIO_CHANGES = 100;
export const MAX_PACKS = 100;
export const MAX_PACK_ROWS = 2_000;
export const MAX_DECISIONS = 1_000;
export const MAX_PLAN_SNAPSHOTS = 50;
export const MAX_CHANGE_PERCENT = 1_000;
export const DECISION_TEXT_MAX = 500;
export const MAX_SHIFT_MONTHS = 240;
/** An exact decimal, at most 6 places, possibly negative. */
/** An annual return a scenario may assume: like PERCENT_TEXT, but it can be a loss (more than −100). */
export const RETURN_TEXT = /^-?(0|[1-9]\d{0,2})(\.\d{1,4})?$/;
export const PACK_VALUE_TEXT = /^-?(0|[1-9]\d{0,8})(\.\d{1,6})?$/;

// ── Pay, tax and retirement (PRD §11.3, §11.4 and §11.7, data version 10) ───

export type PayFrequency = "weekly" | "fortnightly" | "four-weekly" | "monthly";
export const PAY_FREQUENCIES: readonly PayFrequency[] = ["monthly", "four-weekly", "fortnightly", "weekly"];
/** National Insurance category letters the calculator covers. */
export type NiCategory = "A" | "C" | "H" | "J" | "M";
export const NI_CATEGORIES: readonly NiCategory[] = ["A", "C", "H", "J", "M"];
export type StudentPlan = "1" | "2" | "4" | "5";
export const STUDENT_PLANS: readonly StudentPlan[] = ["1", "2", "4", "5"];
/** How employee contributions are taken: each is taxed differently. */
export type PensionMethod = "none" | "sacrifice" | "net-pay" | "relief-at-source";
export const PENSION_METHODS: readonly PensionMethod[] = ["none", "sacrifice", "net-pay", "relief-at-source"];
/** Given up before tax through the employer, or paid from take-home pay into another pension with relief at source. */
export type ExtraPensionMethod = "sacrifice" | "top-up";
export const EXTRA_PENSION_METHODS: readonly ExtraPensionMethod[] = ["sacrifice", "top-up"];
export type PensionablePay = "salary" | "salary-bonus" | "qualifying";
export const PENSIONABLE_PAY: readonly PensionablePay[] = ["salary", "salary-bonus", "qualifying"];

/** The pension terms of one job, as the owner confirmed them with the employer. */
export interface JobPension {
  readonly method: PensionMethod;
  /** Percent of pensionable pay. */
  readonly employeePercent: string;
  readonly employerPercent: string;
  /** The employer matches extra contributions until it pays this much in all, or null when it doesn't. */
  readonly matchUpTo: string | null;
  /** Share of a bonus paid into the pension, on top of the percentages. */
  readonly bonusPercent: string;
  readonly pensionable: PensionablePay;
  /** Share of the National Insurance the employer saves from salary sacrifice that it adds to the pension. */
  readonly niSharePercent: string;
  /** The pension in Assets & debts the money goes into, or null. */
  readonly assetId: Id<"asset"> | null;
}

/** One UK job. Amounts are in pounds sterling, before tax, for a year. */
export interface Job {
  readonly id: Id<"job">;
  readonly personId: Id<"person">;
  readonly name: string;
  readonly annualSalary: number;
  readonly frequency: PayFrequency;
  /** A yearly bonus, or 0. */
  readonly bonus: number;
  /** 1–12, or null without a bonus. */
  readonly bonusMonth: number | null;
  readonly niCategory: NiCategory;
  readonly studentPlan: StudentPlan | null;
  readonly postgraduateLoan: boolean;
  /** For the minimum wage check, e.g. "37.5"; null when not known. */
  readonly weeklyHours: string | null;
  /** Taxable benefits such as a company car or medical cover, a year. */
  readonly benefits: number;
  /** Other amounts taken from pay after tax, a year. */
  readonly deductions: number;
  readonly pension: JobPension;
  /** The owner's own take-home figure for each pay day, used instead of the estimate when set. */
  readonly ownTakeHome: number | null;
  /** The confirmed regular income this job pays. */
  readonly seriesId: Id<"recurring"> | null;
  /** The employer's last date for changing contributions, or null. */
  readonly deadline: LocalDate | null;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

export type TaxRegion = "ruk" | "scotland";
export const TAX_REGIONS: readonly TaxRegion[] = ["ruk", "scotland"];

/** What one person's tax depends on besides their jobs. At most one for each person. Pounds sterling. */
export interface TaxProfile {
  readonly personId: Id<"person">;
  readonly region: TaxRegion;
  /** "YYYY-MM"; enough for State Pension age and pension access. */
  readonly birthMonth: string | null;
  /** Other taxable income a year that isn't pay, pension, savings interest or dividends, e.g. rent after costs. */
  readonly otherIncome: number;
  /** The owner's own correction to the year's tax, from HMRC or an adviser: positive adds tax. */
  readonly taxAdjustment: number;
  /** Money has been taken flexibly from a pension, so the lower allowance applies. */
  readonly flexibleAccess: boolean;
  /** Paid into other money purchase pensions this tax year, with tax relief. */
  readonly otherPensionInput: number;
  /** The pension input amount of any final salary or career average pension this tax year. */
  readonly dbInput: number;
  /** Unused annual allowance from earlier tax years, from their own statements. Oldest first. */
  readonly unusedAllowance: readonly { readonly year: string; readonly amount: number }[];
  /** From the person's own State Pension forecast, in today's money. */
  readonly statePensionWeekly: number | null;
  /** When it starts, or null to use the official timetable for their birth month. */
  readonly statePensionFrom: LocalDate | null;
  /** Tax-free lump sums already taken from pensions. */
  readonly lumpSumUsed: number;
}

export type PensionIncomeKind = "defined-benefit" | "annuity" | "overseas" | "other";
export const PENSION_INCOME_KINDS: readonly PensionIncomeKind[] = ["defined-benefit", "annuity", "overseas", "other"];

/** A pension or annuity that pays an income. Never also counted as a pot. */
export interface PensionIncome {
  readonly id: Id<"pensionIncome">;
  readonly personId: Id<"person">;
  readonly kind: PensionIncomeKind;
  readonly name: string;
  readonly currency: CurrencyCode;
  readonly annualAmount: number;
  /** A one-off tax-free amount paid when it starts. */
  readonly lumpSum: number;
  readonly priceBasis: PriceBasis;
  readonly priceDate: LocalDate;
  readonly inflation: InflationChoice;
  readonly from: LocalDate;
  readonly until: LocalDate | null;
  readonly taxable: boolean;
  /** Share that carries on to a partner. */
  readonly survivorPercent: string;
  /** The same pension in Assets & debts, left out as a pot so it isn't counted twice. */
  readonly assetId: Id<"asset"> | null;
  readonly note: string;
  readonly createdAt: IsoInstant;
  readonly updatedAt: IsoInstant;
}

/** Details of a pension pot in Assets & debts. Its value stays there. */
export interface PensionPot {
  readonly assetId: Id<"asset">;
  readonly personId: Id<"person">;
  /** The scheme's own date, or null for the normal minimum pension age. */
  readonly accessDate: LocalDate | null;
  readonly taxFreePercent: string;
}

export interface RetirementPerson {
  readonly personId: Id<"person">;
  /** The first day without work. */
  readonly workEnds: LocalDate;
  /** A part-time stage before that, or null. */
  readonly reducedFrom: LocalDate | null;
  /** Pay in the part-time stage, as a percentage of full pay. */
  readonly reducedPercent: number;
}

export type LivingCostBasis = "plan" | "entered";
export const LIVING_COST_BASES: readonly LivingCostBasis[] = ["plan", "entered"];
export type DrawSource = "cash" | "investments" | "pensions";
export const DRAW_SOURCES: readonly DrawSource[] = ["cash", "investments", "pensions"];
export type TaxFreeChoice = "each" | "upfront";
export const TAX_FREE_CHOICES: readonly TaxFreeChoice[] = ["each", "upfront"];

export interface RetirementPlan {
  readonly people: readonly RetirementPerson[];
  /** Follow the plan until the youngest person is this old. Not a prediction. */
  readonly untilAge: number;
  /** Living costs once everyone has stopped work: as in the plan, or the owner's figure. */
  readonly livingBasis: LivingCostBasis;
  /** A year, in today's money of `livingCurrency`; null unless entered. Without mortgages, goals and planned costs. */
  readonly essentialCosts: number | null;
  readonly flexibleCosts: number | null;
  readonly livingCurrency: CurrencyCode;
  /** Assumed yearly growth after charges. */
  readonly cashReturn: string;
  readonly investmentReturn: string;
  readonly pensionReturn: string;
  readonly payGrowth: string;
  /** Which money is used first. All three, in order. */
  readonly drawOrder: readonly DrawSource[];
  /** Cash kept back until everything else is used, in the reporting currency and today's money. */
  readonly cashBuffer: number;
  readonly taxFree: TaxFreeChoice;
  /** The first tax year (its April) in which tax bands are assumed to rise with household inflation. */
  readonly bandsGrowFrom: number;
  /** One person's share of the couple's living costs, for the "one of you alone" test. */
  readonly survivorCostsPercent: number;
  /** The tests: illustrative and the owner's to change. */
  readonly poorReturn: string;
  readonly poorYears: number;
  readonly extraInflation: string;
  readonly updatedAt: IsoInstant;
}

/**
 * Every figure a tax year needs, by name. Money is in pounds and rates are
 * percentages. One list drives the built-in years, templates, exports and
 * the reader (src/lib/tax/parameters.ts describes each one).
 */
export const TAX_KEYS = [
  "personal-allowance",
  "allowance-taper-from",
  "uk-basic-rate",
  "uk-basic-to",
  "uk-higher-rate",
  "uk-higher-to",
  "uk-additional-rate",
  "scot-starter-rate",
  "scot-starter-to",
  "scot-basic-rate",
  "scot-basic-to",
  "scot-intermediate-rate",
  "scot-intermediate-to",
  "scot-higher-rate",
  "scot-higher-to",
  "scot-advanced-rate",
  "scot-advanced-to",
  "scot-top-rate",
  "ni-primary-week",
  "ni-primary-month",
  "ni-upper-week",
  "ni-upper-month",
  "ni-secondary-week",
  "ni-secondary-month",
  "ni-main-rate",
  "ni-upper-rate",
  "ni-deferment-rate",
  "ni-employer-rate",
  "student-1",
  "student-2",
  "student-4",
  "student-5",
  "student-postgraduate",
  "student-rate",
  "postgraduate-rate",
  "annual-allowance",
  "flexible-access-allowance",
  "taper-threshold-income",
  "taper-adjusted-income",
  "taper-minimum",
  "relief-minimum",
  "lump-sum-allowance",
  "qualifying-from",
  "qualifying-to",
  "minimum-wage",
  "state-pension-week",
  "sacrifice-ni-limit",
  "pensions-tax-allowance",
  "pensions-tax-allowance-income",
] as const;
export type TaxKey = (typeof TAX_KEYS)[number];

export type TaxYearStatus = "official" | "announced" | "assumed";
export const TAX_YEAR_STATUSES: readonly TaxYearStatus[] = ["official", "announced", "assumed"];

/** A tax year's figures the owner imported. Used ahead of the built-in ones for that year. */
export interface TaxYearFigures {
  readonly id: Id<"taxYear">;
  /** e.g. "2027/28". One set for each year: importing again replaces it. */
  readonly year: string;
  readonly status: TaxYearStatus;
  readonly source: string;
  readonly checkedOn: LocalDate | null;
  readonly fileName: string;
  readonly importedAt: IsoInstant;
  /** Exact decimals as typed. A figure left blank in the file isn't listed: anything that needs it says so. */
  readonly values: readonly { readonly key: TaxKey; readonly value: string }[];
}

export const MAX_JOBS = 50;
export const MAX_PENSION_INCOMES = 100;
export const MAX_TAX_YEARS = 50;
export const MAX_UNUSED_YEARS = 3;
export const MIN_UNTIL_AGE = 60;
export const MAX_UNTIL_AGE = 120;
export const MAX_POOR_YEARS = 20;
/** Pounds with up to 2 decimals, or a percentage with up to 4. */
export const TAX_VALUE_TEXT = /^(0|[1-9]\d{0,8})(\.\d{1,4})?$/;
/** "2026/27". */
export const TAX_YEAR_TEXT = /^(20\d{2})\/(\d{2})$/;

export const MAX_ASSETS = 1_000;
export const MAX_LIABILITIES = 1_000;
export const MAX_VALUATIONS = 50_000;
export const MAX_EARMARKS = 500;
export const MAX_RATE_PERIODS = 100;
export const MAX_DEBT_EVENTS = 1_000;
export const MAX_INVESTMENT_LINES = 500;
/** An exact annual percentage: up to 3 digits and 4 decimals ("4.29", "0", "12.5"). */
export const PERCENT_TEXT = /^(0|[1-9]\d{0,2})(\.\d{1,4})?$/;

/** Audit entries never contain passphrases, file paths or financial values. */
export interface AuditEntry {
  readonly id: Id<"audit">;
  readonly at: IsoInstant;
  readonly action: AuditAction;
  readonly detail: string;
}

export interface WorkspaceDocument {
  readonly schema: typeof WORKSPACE_SCHEMA;
  readonly schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  readonly createdAt: IsoInstant;
  /** When the document was last successfully written to a file, or null if never. */
  readonly savedAt: IsoInstant | null;
  readonly saveCount: number;
  /** App version that last wrote the document. */
  readonly appVersion: string;
  readonly household: Household;
  readonly persons: readonly Person[];
  readonly settings: WorkspaceSettings;
  /** 32 random bytes (hex) keying account-number fingerprints. Never leaves the encrypted file. */
  readonly accountKey: string;
  readonly accounts: readonly Account[];
  readonly statements: readonly Statement[];
  readonly transactions: readonly Transaction[];
  readonly csvLayouts: readonly CsvLayout[];
  readonly pdfLayouts: readonly PdfLayout[];
  readonly links: readonly Link[];
  readonly dismissedMatches: readonly DismissedMatch[];
  readonly fxRates: readonly FxRate[];
  readonly categories: readonly Category[];
  readonly rules: readonly Rule[];
  readonly beneficiaries: readonly Beneficiary[];
  readonly budgets: readonly Budget[];
  readonly recurring: readonly RecurringSeries[];
  readonly spendingTypeRules: readonly SpendingTypeRule[];
  readonly cashflow: CashflowSettings;
  readonly assets: readonly Asset[];
  readonly liabilities: readonly Liability[];
  readonly valuations: readonly Valuation[];
  readonly earmarks: readonly Earmark[];
  readonly planning: PlanningSettings;
  readonly children: readonly Child[];
  readonly goals: readonly Goal[];
  readonly milestones: readonly Milestone[];
  readonly allocations: readonly Allocation[];
  readonly plannedItems: readonly PlannedItem[];
  readonly scenarios: readonly Scenario[];
  readonly assumptionPacks: readonly AssumptionPack[];
  readonly decisions: readonly Decision[];
  readonly planSnapshots: readonly PlanSnapshot[];
  readonly jobs: readonly Job[];
  readonly taxProfiles: readonly TaxProfile[];
  readonly pensionIncomes: readonly PensionIncome[];
  readonly pensionPots: readonly PensionPot[];
  readonly retirement: RetirementPlan | null;
  readonly taxYears: readonly TaxYearFigures[];
  readonly audit: readonly AuditEntry[];
}
