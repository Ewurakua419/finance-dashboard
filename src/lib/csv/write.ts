/**
 * CSV writer for templates and exports (PRD §2.3 "Protect spreadsheet exports
 * against formula injection from transaction text"; threat model A05).
 *
 * A text cell that a spreadsheet would treat as a formula (starting with
 * =, +, -, @, tab or carriage return) is prefixed with an apostrophe, the
 * OWASP-recommended neutralisation. Numeric cells are written as plain
 * numbers and are never prefixed, so "-12.34" stays a number.
 */

export type CsvCell = { readonly text: string } | { readonly number: string } | null;

const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

export function neutraliseFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function quote(value: string): string {
  return /[",\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
}

export const textCell = (text: string): CsvCell => ({ text });
export function numberCell(value: string): CsvCell {
  if (!PLAIN_NUMBER.test(value)) throw new RangeError(`"${value}" is not a plain decimal number`);
  return { number: value };
}

function render(cell: CsvCell | string): string {
  if (cell === null) return "";
  if (typeof cell === "string") return quote(neutraliseFormula(cell));
  if ("number" in cell) return cell.number;
  return quote(neutraliseFormula(cell.text));
}

/** CRLF line endings and a UTF-8 byte-order mark, so Excel opens "£" correctly. */
export function writeCsv(rows: readonly (readonly (CsvCell | string)[])[]): string {
  return "\uFEFF" + rows.map((row) => row.map(render).join(",")).join("\r\n") + "\r\n";
}
