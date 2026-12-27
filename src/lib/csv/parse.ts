/**
 * Strict, bounded CSV reader (RFC 4180 plus the variations bank exports use).
 *
 * Imported files are untrusted (threat model, boundary 1): sizes are limited,
 * quoting errors are reported with a row number instead of guessed around,
 * and nothing in a cell is ever evaluated. Formula-looking text such as
 * "=HYPERLINK(...)" is kept as plain text; it is only dangerous when written
 * back to a spreadsheet, which ./write.ts neutralises.
 */

export const MAX_CSV_BYTES = 20 * 1024 * 1024;
export const MAX_CSV_ROWS = 200_000;
export const MAX_CSV_COLUMNS = 200;
export const MAX_CSV_CELL_CHARS = 10_000;

export type CsvDelimiter = "," | ";" | "\t";

export class CsvFormatError extends Error {
  constructor(readonly row: number | null, reason: string) {
    super(row === null ? reason : `Row ${row}: ${reason}`);
    this.name = "CsvFormatError";
  }
}

export interface ParsedCsv {
  readonly delimiter: CsvDelimiter;
  /** Rows with their 1-based line-of-record number. Blank rows are dropped. */
  readonly rows: readonly CsvRow[];
}

export interface CsvRow {
  readonly row: number;
  readonly cells: readonly string[];
}

/** Choose the delimiter that splits the first record most consistently. */
export function detectDelimiter(text: string): CsvDelimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: CsvDelimiter = ",";
  let bestScore = -1;
  // A delimiter that splits a row into too many columns is still the likely
  // one: remember it so the parser reports the limit instead of silently
  // reading each row as a single cell with another delimiter.
  let overflowing: CsvDelimiter | null = null;
  for (const delimiter of [",", ";", "\t"] as const) {
    let rows: string[][];
    try {
      rows = tokenize(sample, delimiter, 20, true);
    } catch {
      overflowing ??= delimiter;
      continue;
    }
    const counts = rows.filter((r) => r.some((c) => c !== "")).map((r) => r.length);
    if (counts.length === 0) continue;
    const first = counts[0] ?? 1;
    const consistent = counts.filter((n) => n === first).length;
    const score = first > 1 ? consistent * 1_000 + first : 0;
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return bestScore <= 0 && overflowing ? overflowing : best;
}

function tokenize(text: string, delimiter: CsvDelimiter, maxRows: number, partial: boolean): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let cellStarted = false;
  let afterQuote = false;
  let record = 1;
  const pushCell = () => {
    if (cell.length > MAX_CSV_CELL_CHARS) throw new CsvFormatError(record, `a cell is longer than ${MAX_CSV_CELL_CHARS} characters`);
    row.push(cell);
    if (row.length > MAX_CSV_COLUMNS) throw new CsvFormatError(record, `more than ${MAX_CSV_COLUMNS} columns`);
    cell = "";
    cellStarted = false;
    afterQuote = false;
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
    record += 1;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        cell += ch;
        if (cell.length > MAX_CSV_CELL_CHARS) throw new CsvFormatError(record, `a cell is longer than ${MAX_CSV_CELL_CHARS} characters`);
      }
      continue;
    }
    if (ch === '"') {
      if (cellStarted || afterQuote) {
        // A quote in the middle of an unquoted cell is kept literally (common in bank exports, e.g. 5" PIPE).
        if (afterQuote) throw new CsvFormatError(record, "text continues after a closing quote");
        cell += ch;
        continue;
      }
      quoted = true;
      cellStarted = true;
      continue;
    }
    if (ch === delimiter) {
      pushCell();
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      pushRow();
      if (partial && rows.length >= maxRows) return rows;
      if (rows.length > maxRows) throw new CsvFormatError(null, `the file has more than ${maxRows.toLocaleString("en-GB")} rows`);
      continue;
    }
    if (afterQuote) {
      if (ch === " " || ch === "\t") continue;
      throw new CsvFormatError(record, "text continues after a closing quote");
    }
    cell += ch;
    cellStarted = true;
  }
  if (quoted) {
    // Detection still counts the unfinished row, so the parser then reports the unclosed quote.
    if (partial) {
      pushRow();
      return rows;
    }
    throw new CsvFormatError(record, "a quoted cell is never closed");
  }
  if (cell !== "" || row.length > 0 || cellStarted) {
    pushRow();
    if (!partial && rows.length > maxRows) throw new CsvFormatError(null, `the file has more than ${maxRows.toLocaleString("en-GB")} rows`);
  }
  return rows;
}

/** Parse CSV text. Cells are trimmed of surrounding spaces; blank rows are dropped. */
export function parseCsv(text: string, delimiter: CsvDelimiter = detectDelimiter(text)): ParsedCsv {
  if (text.length > MAX_CSV_BYTES) throw new CsvFormatError(null, "the file is larger than 20 MB");
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const raw = tokenize(source, delimiter, MAX_CSV_ROWS, false);
  const rows: CsvRow[] = [];
  raw.forEach((cells, index) => {
    const trimmed = cells.map((c) => c.trim());
    if (trimmed.every((c) => c === "")) return;
    rows.push({ row: index + 1, cells: trimmed });
  });
  return { delimiter, rows };
}
