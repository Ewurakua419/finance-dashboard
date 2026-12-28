/**
 * Transaction tables in PDF statements (PRD §4.1, §4.2): find the column
 * headings, place each value in its column by position, and assemble rows,
 * handling repeated headers on every page, wrapped descriptions, carried
 * dates (a date printed only on the first row of a day), separate or single
 * amount columns, balance/total rows (never transactions), and page furniture.
 *
 * Two layouts of wrapped rows exist and are told apart by evidence:
 *  - amount first: the amount is on the first line, extra description lines
 *    follow it (common);
 *  - amount last: description lines come first, the amount is on the last
 *    line (HSBC style). Detected when a dated line has text but no amount.
 */
import type { CsvDateOrder, PdfColumnRole } from "../workspace/schema";
import type { Cell, Line } from "./model";
import { median } from "./lines";
import { isAmountText, readPartialDate, type PartialDate } from "./tokens";
import { BALANCE_ROW, headerRole, isBoilerplate, LABEL_RULES, normaliseLabel, TOTAL_ROW } from "./vocabulary";

export type Role = Exclude<PdfColumnRole, "ignore">;
const NUMERIC_ROLES: ReadonlySet<PdfColumnRole> = new Set(["moneyIn", "moneyOut", "amount", "balance"]);
const DATE_ROLES: ReadonlySet<PdfColumnRole> = new Set(["date", "postedDate"]);

export interface Column {
  readonly role: PdfColumnRole;
  readonly x0: number;
  readonly x1: number;
}

export interface TableColumns {
  readonly columns: readonly Column[];
  /** Zones (saved layouts) contain their values; headings (detected) are matched by alignment. */
  readonly zones: boolean;
}

export interface HeaderMatch {
  readonly line: Line;
  /** Second line of a two-line heading, if any. */
  readonly second: Line | null;
  readonly columns: readonly Column[];
  readonly signature: string;
}

/** Normalised heading text used to recognise a saved layout. */
export function headerSignature(cells: readonly { readonly text: string }[]): string {
  return cells.map((c) => normaliseLabel(c.text)).filter(Boolean).join("|").slice(0, 400);
}

function overlaps(a: { x0: number; x1: number }, b: { x0: number; x1: number }): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1;
}

/** Merge a two-line heading ("Money" over "in") into one set of cells. */
function mergeHeading(first: Line, second: Line): Cell[] {
  const cells = first.cells.map((c) => ({ ...c }));
  const extra: Cell[] = [];
  for (const cell of second.cells) {
    const target = cells.findIndex((c) => overlaps(c, cell));
    if (target >= 0) {
      const t = cells[target] as Cell;
      cells[target] = { ...t, text: `${t.text} ${cell.text}`, x0: Math.min(t.x0, cell.x0), x1: Math.max(t.x1, cell.x1), bottom: cell.bottom };
    } else {
      extra.push(cell);
    }
  }
  return [...cells, ...extra].sort((a, b) => a.x0 - b.x0);
}

/**
 * Headings printed close together can arrive as one cell ("Received by us
 * Transaction date"). Split such a cell into known headings, sharing its
 * width in proportion to the characters.
 */
function splitHeadingCell(cell: Cell): Cell[] {
  if (headerRole(cell.text) !== null) return [cell];
  const words = cell.text.split(/\s+/);
  const pieces: string[] = [];
  let i = 0;
  while (i < words.length) {
    let matched = 0;
    for (let n = Math.min(5, words.length - i); n >= 1; n--) {
      if (headerRole(words.slice(i, i + n).join(" ")) !== null) {
        matched = n;
        break;
      }
    }
    if (matched === 0) return [cell];
    pieces.push(words.slice(i, i + matched).join(" "));
    i += matched;
  }
  if (pieces.length < 2) return [cell];
  const total = cell.text.length;
  let offset = 0;
  return pieces.map((text) => {
    const start = cell.text.indexOf(text, offset);
    offset = start + text.length;
    const x0 = cell.x0 + ((cell.x1 - cell.x0) * start) / total;
    const x1 = cell.x0 + ((cell.x1 - cell.x0) * offset) / total;
    return { ...cell, text, x0, x1 };
  });
}

function columnsFromHeading(raw: readonly Cell[]): Column[] | null {
  const cells = raw.flatMap(splitHeadingCell);
  const columns: Column[] = [];
  const used = new Set<PdfColumnRole>();
  for (const cell of cells) {
    let role: PdfColumnRole | null = headerRole(cell.text);
    if (role === null) {
      columns.push({ role: "ignore", x0: cell.x0, x1: cell.x1 });
      continue;
    }
    // Two plain "Date" columns: the first is when it happened, the second when it was posted.
    if (role === "date" && used.has("date")) role = used.has("postedDate") ? "ignore" : "postedDate";
    if (role !== "ignore" && used.has(role)) role = "ignore";
    used.add(role);
    columns.push({ role, x0: cell.x0, x1: cell.x1 });
  }
  const known = columns.filter((c) => c.role !== "ignore");
  const hasDate = known.some((c) => DATE_ROLES.has(c.role));
  const hasAmount = known.some((c) => c.role === "amount" || c.role === "moneyIn" || c.role === "moneyOut");
  if (!hasDate || !hasAmount || known.length < 3) return null;
  // A table needs a description column; if the heading omits it, text goes to the widest gap later.
  return columns;
}

/** Find a column-heading line starting at `from`. */
export function findHeader(lines: readonly Line[], from = 0): { index: number; match: HeaderMatch } | null {
  for (let i = from; i < lines.length; i++) {
    const line = lines[i] as Line;
    if (line.cells.length < 3 && !(line.cells.length >= 1 && lines[i + 1])) continue;
    const single = columnsFromHeading(line.cells);
    if (single) return { index: i, match: { line, second: null, columns: single, signature: headerSignature(line.cells) } };
    const next = lines[i + 1];
    if (next && next.page === line.page && next.top - line.bottom < line.height * 1.2) {
      const merged = mergeHeading(line, next);
      const columns = columnsFromHeading(merged);
      if (columns) return { index: i, match: { line, second: next, columns, signature: headerSignature(merged) } };
    }
  }
  return null;
}

// ── Placing values in columns ────────────────────────────────────────────────

export interface Placed {
  readonly date: Cell | null;
  readonly postedDate: Cell | null;
  readonly description: string[];
  readonly typeCode: string | null;
  readonly moneyIn: Cell | null;
  readonly moneyOut: Cell | null;
  readonly amount: Cell | null;
  readonly balance: Cell | null;
  /** Leftmost x of text placed in the description column, or null. */
  readonly textX0: number | null;
}

const centre = (c: { x0: number; x1: number }) => (c.x0 + c.x1) / 2;

function numericColumn(cell: Cell, table: TableColumns): Column | null {
  const numeric = table.columns.filter((c) => NUMERIC_ROLES.has(c.role));
  if (table.zones) return numeric.find((c) => cell.x1 > c.x0 && cell.x1 <= c.x1 + 1) ?? null;
  let best: Column | null = null;
  let bestDistance = Infinity;
  for (const column of numeric) {
    const distance = Math.min(Math.abs(cell.x1 - column.x1), Math.abs(centre(cell) - centre(column)));
    if (distance < bestDistance) {
      best = column;
      bestDistance = distance;
    }
  }
  const width = best ? Math.max(best.x1 - best.x0, 30) : 0;
  return best && bestDistance <= width * 1.6 + 12 ? best : null;
}

function textColumn(cell: Cell, table: TableColumns, isDate: boolean): PdfColumnRole {
  const columns = table.columns;
  if (table.zones) {
    const zone = columns.find((c) => cell.x0 >= c.x0 - 1 && cell.x0 < c.x1);
    if (zone && !NUMERIC_ROLES.has(zone.role)) return zone.role;
    return zone && NUMERIC_ROLES.has(zone.role) ? "ignore" : "description";
  }
  if (isDate) {
    const dates = columns.filter((c) => DATE_ROLES.has(c.role));
    let best: Column | null = null;
    for (const column of dates) {
      if (!best || Math.abs(cell.x0 - column.x0) < Math.abs(cell.x0 - best.x0)) best = column;
    }
    if (best && Math.abs(cell.x0 - best.x0) < Math.max(40, best.x1 - best.x0 + 20)) return best.role;
  }
  const textual = columns.filter((c) => !NUMERIC_ROLES.has(c.role) && !DATE_ROLES.has(c.role)).sort((a, b) => a.x0 - b.x0);
  let chosen: Column | null = null;
  for (const column of textual) {
    if (column.x0 <= cell.x0 + 8) chosen = column;
  }
  if (!chosen) return "description";
  if (chosen.role === "typeCode" && cell.text.length > 6) {
    const description = textual.find((c) => c.role === "description");
    if (description && cell.x1 > description.x0) return "description";
  }
  return chosen.role === "ignore" && !textual.some((c) => c.role === "description") ? "description" : chosen.role;
}

/** Put each cell of a line in its column. */
export function placeCells(line: Line, table: TableColumns, decimal: "." | ",", order: CsvDateOrder): Placed {
  const placed = { date: null as Cell | null, postedDate: null as Cell | null, description: [] as string[], typeCode: null as string | null, moneyIn: null as Cell | null, moneyOut: null as Cell | null, amount: null as Cell | null, balance: null as Cell | null, textX0: null as number | null };
  for (const raw of line.cells) {
    for (const cell of splitDateLead(raw, order)) {
      if (isAmountText(cell.text, decimal)) {
        const column = numericColumn(cell, table);
        if (column) {
          const key = column.role as "moneyIn" | "moneyOut" | "amount" | "balance";
          if (placed[key] === null) {
            placed[key] = cell;
            continue;
          }
        }
      }
      const isDate = readPartialDate(cell.text, order) !== null;
      const role = textColumn(cell, table, isDate);
      if ((role === "date" || role === "postedDate") && isDate && placed[role] === null) {
        placed[role] = cell;
      } else if (role === "typeCode" && placed.typeCode === null && cell.text.length <= 6) {
        placed.typeCode = cell.text;
      } else if (role !== "ignore" && !NUMERIC_ROLES.has(role)) {
        placed.description.push(cell.text);
        placed.textX0 = placed.textX0 === null ? cell.x0 : Math.min(placed.textX0, cell.x0);
      }
    }
  }
  return placed;
}

/**
 * pdf.js sometimes delivers "05 Mar 25 DD BRITISH GAS" as one run when the
 * gap is small. Split a leading date off a text cell so it lands in the date column.
 */
function splitDateLead(cell: Cell, order: CsvDateOrder): Cell[] {
  if (readPartialDate(cell.text, order)) return [cell];
  const match = /^(\d{1,2}[\s\-./]?[A-Za-z]{3,9}\.?(?:[\s\-./]?\d{2,4})?|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})\s+(.+)$/.exec(cell.text);
  if (!match) return [cell];
  const head = match[1] ?? "";
  if (!readPartialDate(head, order)) {
    // "05 Mar DD ..." – try without the trailing year-like token.
    return [cell];
  }
  const share = head.length / Math.max(cell.text.length, 1);
  const split = cell.x0 + (cell.x1 - cell.x0) * share;
  return [
    { ...cell, text: head, x1: split },
    { ...cell, text: (match[2] ?? "").trim(), x0: split + 1 },
  ];
}

// ── Assembling rows ──────────────────────────────────────────────────────────

export interface RawRow {
  readonly page: number;
  readonly line: number;
  readonly date: PartialDate | null;
  readonly dateText: string | null;
  readonly postedDate: PartialDate | null;
  /** The date came from an earlier row (printed once per day). */
  readonly carriedDate: boolean;
  readonly description: string;
  readonly typeCode: string | null;
  readonly moneyIn: Cell | null;
  readonly moneyOut: Cell | null;
  readonly amount: Cell | null;
  readonly balance: Cell | null;
  readonly lines: number;
  /** Read by local text recognition (scanned page). */
  readonly ocr: boolean;
}

export interface BalanceEvidence {
  readonly kind: "opening" | "closing";
  readonly label: string;
  readonly cell: Cell;
  readonly page: number;
}

export interface TotalEvidence {
  readonly label: string;
  readonly moneyIn: Cell | null;
  readonly moneyOut: Cell | null;
  readonly page: number;
}

export interface TableResult {
  readonly rows: RawRow[];
  readonly balances: BalanceEvidence[];
  readonly totals: TotalEvidence[];
  /** Lines that belong to the table (header, rows, balance rows), by page:index. */
  readonly tableLines: ReadonlySet<string>;
  /** Dated lines without any amount (kept for skipped-row reporting). */
  readonly orphans: { page: number; line: number; text: string }[];
  readonly headerSignature: string | null;
  readonly amountLast: boolean;
}

export const lineKey = (line: Line) => `${line.page}:${line.index}`;

const isSummaryLabel = (text: string) => {
  const label = normaliseLabel(text);
  return LABEL_RULES.some((r) => r.pattern.test(label)) && !/^(credit|debit|payment|interest)\b/.test(label);
};

interface Assigned {
  readonly line: Line;
  readonly placed: Placed;
  readonly hasAmount: boolean;
  readonly hasDate: boolean;
  readonly text: string;
}

/**
 * Read every table in the document. `findColumns` returns the columns for a
 * heading found at a line index (detected or from a saved layout).
 */
export function readTables(
  lines: readonly Line[],
  locate: (lines: readonly Line[], from: number) => { index: number; skip: number; table: TableColumns; signature: string } | null,
  decimal: "." | ",",
  order: CsvDateOrder,
): TableResult {
  const tableLines = new Set<string>();
  const sections: Assigned[][] = [];
  const balances: BalanceEvidence[] = [];
  const totals: TotalEvidence[] = [];
  let signature: string | null = null;
  let i = 0;
  let current: TableColumns | null = null as TableColumns | null;
  let section: Assigned[] = [];
  let lastLine: Line | null = null;
  const typicalGap: number[] = [];

  const close = () => {
    if (section.length) sections.push(section);
    section = [];
  };

  const start = (found: { index: number; skip: number; table: TableColumns; signature: string }) => {
    close();
    current = found.table;
    if (found.skip > 0) signature ??= found.signature;
    for (let k = 0; k < found.skip; k++) {
      const l = lines[found.index + k];
      if (l) tableLines.add(lineKey(l));
    }
    lastLine = found.skip > 0 ? (lines[found.index + found.skip - 1] ?? null) : null;
    i = found.index + found.skip;
  };

  while (i < lines.length) {
    if (!current) {
      const found = locate(lines, i);
      if (!found) break;
      start(found);
      continue;
    }
    // A table is open. A repeated heading (e.g. on the next page) restarts it; headerless layouts never restart.
    const found = locate(lines, i);
    const nextHeader = found && found.skip > 0 ? found.index : Infinity;
    if (found && found.skip > 0 && found.index === i) {
      start(found);
      continue;
    }
    const table: TableColumns = current;
    const end = Math.min(nextHeader, lines.length);
    let started = section.length > 0;
    let ended = false;
    for (; i < end; i++) {
      const line = lines[i] as Line;
      if (isBoilerplate(line.text)) continue;
      const placed = placeCells(line, table, decimal, order);
      const hasAmount = placed.moneyIn !== null || placed.moneyOut !== null || placed.amount !== null;
      const hasDate = placed.date !== null || placed.postedDate !== null;
      const text = placed.description.join(" ");
      const pageChanged = lastLine !== null && lastLine.page !== line.page;
      if (pageChanged) {
        close();
        started = false;
      }
      if (BALANCE_ROW.test(text) && (placed.balance || placed.amount || placed.moneyIn || placed.moneyOut)) {
        const cell = placed.balance ?? placed.amount ?? placed.moneyIn ?? placed.moneyOut;
        if (cell) balances.push({ kind: /brought|opening|start|previous|b ?\/ ?f/i.test(text) ? "opening" : "closing", label: text.slice(0, 80), cell, page: line.page });
        tableLines.add(lineKey(line));
        lastLine = line;
        started = true;
        continue;
      }
      if (TOTAL_ROW.test(text)) {
        totals.push({ label: text.slice(0, 80), moneyIn: placed.moneyIn, moneyOut: placed.moneyOut, page: line.page });
        tableLines.add(lineKey(line));
        lastLine = line;
        continue;
      }
      if (isSummaryLabel(text) && !hasDate) {
        ended = true; // A summary label inside the table area ends the table.
        break;
      }
      const gap = lastLine && lastLine.page === line.page ? line.top - lastLine.bottom : 0;
      const spacing = typicalGap.length ? median(typicalGap) : line.height;
      const heightOk = lastLine ? line.height < lastLine.height * 1.35 && line.height > lastLine.height * 0.7 : true;
      const row = hasAmount || hasDate;
      const balanceOnly = !row && placed.balance !== null && placed.description.length === 0;
      const continuation =
        !row && started && heightOk && gap <= Math.max(spacing * 2.2, line.height * 1.6) && (balanceOnly || (placed.textX0 !== null && isUnderText(placed.textX0, table)));
      if (!started && !row) continue; // page furniture above the first row of a continued page
      if (!row && !continuation) {
        if (section.length === 0) continue;
        ended = true;
        break;
      }
      if (row && started && gap > Math.max(spacing * 4, line.height * 4)) {
        ended = true; // A large gap means the table ended; this line is something else.
        break;
      }
      if (lastLine && lastLine.page === line.page && gap > 0) typicalGap.push(gap);
      section.push({ line, placed, hasAmount, hasDate, text });
      tableLines.add(lineKey(line));
      lastLine = line;
      started = true;
    }
    if (ended) {
      close();
      current = null;
      // Don't re-read the line that ended the table as a heading for a headerless layout.
      if (found && found.skip === 0) i += 1;
    }
  }
  close();

  // Amount-last layouts show a dated line of text followed by its amount on a later, undated line.
  let lastEvidence = 0;
  let firstEvidence = 0;
  for (const s of sections) {
    for (let k = 0; k < s.length; k++) {
      const a = s[k] as Assigned;
      if (!a.hasDate || a.hasAmount || a.text === "" || BALANCE_ROW.test(a.text)) continue;
      const next = s.slice(k + 1).find((n) => n.hasAmount || n.hasDate);
      if (next && next.hasAmount && !next.hasDate) lastEvidence += 1;
      else firstEvidence += 1;
    }
  }
  const amountLast = lastEvidence > 0 && lastEvidence >= firstEvidence;
  const rows: RawRow[] = [];
  const orphans: { page: number; line: number; text: string }[] = [];
  let carried: { date: PartialDate; text: string } | null = null;
  for (const s of sections) {
    const built = amountLast ? assembleAmountLast(s, order) : assembleAmountFirst(s, order);
    for (const row of built.rows) {
      if (row.date) carried = { date: row.date, text: row.dateText ?? "" };
      else if (carried) {
        rows.push({ ...row, date: carried.date, dateText: carried.text, carriedDate: true });
        continue;
      }
      rows.push(row);
    }
    orphans.push(...built.orphans);
  }
  return { rows, balances, totals, tableLines, orphans, headerSignature: signature, amountLast };
}

function isUnderText(x0: number, table: TableColumns): boolean {
  const description = table.columns.find((c) => c.role === "description");
  const firstNumeric = table.columns.filter((c) => NUMERIC_ROLES.has(c.role)).sort((a, b) => a.x0 - b.x0)[0];
  const left = description ? description.x0 - (table.zones ? 1 : 24) : -Infinity;
  const right = firstNumeric ? (table.zones ? firstNumeric.x0 : firstNumeric.x0 - 4) : Infinity;
  const typeColumn = table.columns.find((c) => c.role === "typeCode");
  const typeLeft = typeColumn ? typeColumn.x0 - 4 : Infinity;
  return (x0 >= left || x0 >= typeLeft) && x0 < right;
}

function emptyRow(a: Assigned, order: CsvDateOrder): RawRow {
  const p = a.placed;
  return {
    page: a.line.page,
    line: a.line.index,
    date: p.date ? readPartialDate(p.date.text, order) : null,
    dateText: p.date?.text ?? null,
    postedDate: p.postedDate ? readPartialDate(p.postedDate.text, order) : null,
    carriedDate: false,
    description: a.text,
    typeCode: p.typeCode,
    moneyIn: p.moneyIn,
    moneyOut: p.moneyOut,
    amount: p.amount,
    balance: p.balance,
    lines: 1,
    ocr: a.line.cells.some((c) => c.confidence !== null),
  };
}

function absorb(row: RawRow, a: Assigned, order: CsvDateOrder): RawRow {
  const p = a.placed;
  return {
    ...row,
    date: row.date ?? (p.date ? readPartialDate(p.date.text, order) : null),
    dateText: row.dateText ?? p.date?.text ?? null,
    postedDate: row.postedDate ?? (p.postedDate ? readPartialDate(p.postedDate.text, order) : null),
    description: [row.description, a.text].filter(Boolean).join(" "),
    typeCode: row.typeCode ?? p.typeCode,
    moneyIn: row.moneyIn ?? p.moneyIn,
    moneyOut: row.moneyOut ?? p.moneyOut,
    amount: row.amount ?? p.amount,
    balance: row.balance ?? p.balance,
    lines: row.lines + 1,
  };
}

function assembleAmountFirst(section: readonly Assigned[], order: CsvDateOrder) {
  const rows: RawRow[] = [];
  const orphans: { page: number; line: number; text: string }[] = [];
  let open: RawRow | null = null;
  for (const a of section) {
    if (a.hasAmount || a.hasDate) {
      if (open) rows.push(open);
      open = emptyRow(a, order);
      continue;
    }
    if (!open) continue;
    // A balance-only line belongs to the row above it.
    if (a.text === "" && a.placed.balance) {
      if (open.balance === null) open = { ...open, balance: a.placed.balance };
      continue;
    }
    open = absorb(open, a, order);
  }
  if (open) rows.push(open);
  // Rows without any amount can't be used; report them.
  const kept: RawRow[] = [];
  for (const row of rows) {
    if (row.moneyIn || row.moneyOut || row.amount) kept.push(row);
    else orphans.push({ page: row.page, line: row.line, text: row.description });
  }
  return { rows: kept, orphans };
}

function assembleAmountLast(section: readonly Assigned[], order: CsvDateOrder) {
  const rows: RawRow[] = [];
  const orphans: { page: number; line: number; text: string }[] = [];
  let pending: RawRow | null = null;
  for (const a of section) {
    if (a.hasAmount) {
      const row: RawRow = pending ? absorb(pending, a, order) : emptyRow(a, order);
      rows.push({ ...row, page: pending?.page ?? row.page, line: pending?.line ?? row.line });
      pending = null;
      continue;
    }
    if (a.hasDate && pending && (pending.date || pending.description)) {
      // A new dated line while text is pending: the pending text had no amount.
      orphans.push({ page: pending.page, line: pending.line, text: pending.description });
      pending = emptyRow(a, order);
      continue;
    }
    if (!a.hasDate && !a.text && a.placed.balance && rows.length) {
      const last = rows[rows.length - 1] as RawRow;
      if (last.balance === null) rows[rows.length - 1] = { ...last, balance: a.placed.balance };
      continue;
    }
    pending = pending ? absorb(pending, a, order) : emptyRow(a, order);
  }
  if (pending) {
    const last = rows.at(-1);
    if (!pending.date && last && pending.description) {
      rows[rows.length - 1] = { ...last, description: `${last.description} ${pending.description}`.trim(), lines: last.lines + pending.lines };
    } else if (pending.date || pending.description) {
      orphans.push({ page: pending.page, line: pending.line, text: pending.description });
    }
  }
  return { rows, orphans };
}

export { NUMERIC_ROLES, DATE_ROLES };
