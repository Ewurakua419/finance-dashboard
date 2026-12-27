/**
 * The format-neutral result of reading one statement file. CSV readers
 * produce it now; the PDF reader (next phase) will produce the same shape,
 * so matching, de-duplication, checks and the ledger don't depend on the
 * file format (PRD §4.2 "a single canonical record schema").
 */
import type { LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { AccountType, DateBasis, ReportedFigures, SkippedRow, StatementFormat } from "../workspace/schema";

export interface ParsedRow {
  readonly sourceRow: number;
  readonly sourcePage: number | null;
  readonly date: LocalDate;
  readonly postedDate: LocalDate | null;
  readonly dateBasis: DateBasis;
  readonly description: string;
  /** Signed minor units: + money in, − money out. */
  readonly amount: number;
  readonly balance: number | null;
  readonly typeCode: string | null;
  readonly reference: string | null;
}

/** What the file says about its account. The account number is held in memory only. */
export interface AccountHint {
  readonly provider: string | null;
  readonly nickname: string | null;
  readonly type: AccountType | null;
  readonly accountNumber: string | null;
}

export interface ParsedStatement {
  readonly format: StatementFormat;
  readonly layoutId: string | null;
  readonly layoutName: string;
  readonly parserVersion: number;
  readonly currency: CurrencyCode;
  readonly hint: AccountHint;
  readonly reported: ReportedFigures;
  readonly rows: readonly ParsedRow[];
  /** Data rows read (used + skipped). */
  readonly rowsRead: number;
  /** First rows that couldn't be used, with reasons (at most 500 kept). */
  readonly skipped: readonly SkippedRow[];
  /** All rows that couldn't be used. */
  readonly skippedCount: number;
}

export const EMPTY_REPORTED: ReportedFigures = {
  periodStart: null,
  periodEnd: null,
  issueDate: null,
  openingBalance: null,
  closingBalance: null,
  moneyIn: null,
  moneyOut: null,
};

/** Thrown when a whole file can't be used. The message is shown to the owner. */
export class StatementFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatementFileError";
  }
}
