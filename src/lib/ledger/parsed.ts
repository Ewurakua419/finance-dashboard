/**
 * The format-neutral result of reading one statement file. The CSV and PDF
 * readers both produce this shape,
 * so matching, de-duplication, checks and the ledger don't depend on the
 * file format (PRD §4.2 "a single canonical record schema").
 */
import type { LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { AccountType, DateBasis, ExpectedRepayment, PdfFacts, ReportedFigures, SkippedRow, StatementField, StatementFormat } from "../workspace/schema";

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
  /** Nickname the owner wrote in the template: used to match accounts. */
  readonly nickname: string | null;
  /**
   * Product name printed on a statement (e.g. "Classic Account"): used only to
   * name a newly created account, never to match one (PRD §4.2 "never use the
   * displayed product name alone as account identity").
   */
  readonly productName: string | null;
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
  /** Header and summary figures with their source labels (PDF). */
  readonly fields: readonly StatementField[];
  /** PDF reading facts; null for CSV. */
  readonly pdf: PdfFacts | null;
  readonly expectedRepayment: ExpectedRepayment | null;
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
