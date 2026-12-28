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
 * Each version is reached from the previous one by a numbered migration
 * (./migrate.ts), never by silently changing an existing version.
 */
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";

export const WORKSPACE_SCHEMA = "household-finance/workspace";
export const CURRENT_SCHEMA_VERSION = 4;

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

export interface WorkspaceSettings {
  readonly autoLockMinutes: number;
  readonly importMode: ImportMode;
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
   * How the owner said this transaction counts (PRD §5, §5.1). Null = worked
   * out automatically from the account type, matched links and the row itself
   * (see src/lib/reconcile/treatment.ts). An owner's choice is never replaced
   * by an automatic one, including when the other side of a transfer arrives.
   */
  readonly treatment: Treatment | null;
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
  | "refund"
  | "income"
  | "money-in"
  | "money-out"
  | "transfer"
  | "card-repayment"
  | "loan-repayment"
  | "savings-contribution"
  | "savings-withdrawal";
export const TREATMENTS: readonly Treatment[] = [
  "spending",
  "fees-interest",
  "cash-advance",
  "refund",
  "income",
  "money-in",
  "money-out",
  "transfer",
  "card-repayment",
  "loan-repayment",
  "savings-contribution",
  "savings-withdrawal",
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
  | "fx-rate.saved"
  | "fx-rate.removed"
  | "report.exported"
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
  "fx-rate.saved",
  "fx-rate.removed",
  "report.exported",
  "change.undone",
];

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
  readonly audit: readonly AuditEntry[];
}
