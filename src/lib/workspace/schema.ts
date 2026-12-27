/**
 * Workspace document (PRD Appendix A).
 *  - Data version 1 (Phase 1): household, persons, settings, audit trail.
 *  - Data version 2 (Phase 2): accounts, statements, transactions, saved CSV
 *    layouts, the account-fingerprint key and the import-mode setting.
 * Each version is reached from the previous one by a numbered migration
 * (./migrate.ts), never by silently changing an existing version.
 */
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import type { CurrencyCode } from "../money";

export const WORKSPACE_SCHEMA = "household-finance/workspace";
export const CURRENT_SCHEMA_VERSION = 2;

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
export const MAX_SKIPPED_ROWS_KEPT = 500;
export const DESCRIPTION_MAX_LENGTH = 500;
export const PROVIDER_MAX_LENGTH = 80;
export const FILE_NAME_MAX_LENGTH = 255;
export const SHORT_TEXT_MAX_LENGTH = 80;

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
  readonly origin: AccountOrigin;
  readonly createdAt: IsoInstant;
}

// ── Statements (Appendix A "Imports/statements", A.2 "Statement + checks") ───

export type StatementFormat = "csv-template" | "csv-layout";
export const STATEMENT_FORMATS: readonly StatementFormat[] = ["csv-template", "csv-layout"];

/** How the statement's account was decided, shown to the owner. */
export type AccountMatch =
  | "chosen"
  | "account-number"
  | "nickname"
  | "created-from-number"
  | "created-from-template"
  | "unassigned";
export const ACCOUNT_MATCHES: readonly AccountMatch[] = [
  "chosen",
  "account-number",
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
  /** Saved or built-in CSV layout used, if any. */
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
  readonly audit: readonly AuditEntry[];
}
