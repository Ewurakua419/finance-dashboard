/**
 * Minimal Office Open XML workbook writer (ECMA-376, SpreadsheetML) for
 * exports. Text is written as inline strings, which spreadsheets never
 * evaluate as formulas, so transaction text can't inject one (threat model
 * A05). Numbers are exact decimal strings from minor units (never binary
 * floating point arithmetic in the app); dates are real spreadsheet dates.
 *
 * Formulas are only ever written by the app itself (fixed templates over
 * cell references, Excel 2016 functions only); text from the workspace never
 * becomes a formula. Cells can be marked as an input the owner may edit or
 * as calculated, and columns can carry a drop-down list.
 */
import { utf8Encode } from "../bytes";
import { toParts, type LocalDate } from "../dates";
import { writeZip } from "./zip";

/** Input: the owner may edit it (shaded). Calc: worked out (grey, italic): edits there aren't read back. */
export type XlsxRole = "input" | "calc";

export type XlsxCell =
  | { readonly text: string; readonly wrap?: boolean; readonly role?: XlsxRole }
  /** An exact decimal such as "-1234.56"; shown with two decimals and thousands separators. */
  | { readonly money: string; readonly role?: XlsxRole }
  | { readonly count: number; readonly role?: XlsxRole }
  | { readonly date: LocalDate; readonly role?: XlsxRole }
  /** An exact decimal shown as written (rates such as "4.29"). */
  | { readonly number: string; readonly role?: XlsxRole }
  /**
   * A formula written by the app (without the leading "="), with the value
   * it has now so viewers that don't recalculate still show it.
   */
  | { readonly formula: string; readonly format: "money" | "count" | "percent" | "number" | "text"; readonly cached?: string | null }
  | null;

export interface XlsxColumn {
  readonly header: string;
  /** Approximate width in characters. */
  readonly width: number;
}

export interface XlsxSheet {
  /** Up to 31 characters, no []:*?/\ . */
  readonly name: string;
  readonly columns: readonly XlsxColumn[];
  readonly rows: readonly (readonly XlsxCell[])[];
  /** Lines written above the header (title, privacy note). */
  readonly preamble?: readonly string[];
  /** Drop-down lists: a column index and a range such as Lists!$A$2:$A$9. */
  readonly lists?: readonly { readonly column: number; readonly range: string }[];
}

export interface XlsxOptions {
  readonly title: string;
  readonly createdAt: Date;
}

// XML 1.0 forbids most control characters; they are dropped from cell text.
const XML_INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

export function xmlEscape(value: string): string {
  return value.replace(XML_INVALID, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Column letters for a zero-based index: 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** Days since 30 December 1899 (the spreadsheet date system), for a calendar date. */
export function serialDate(date: LocalDate): number {
  const { year, month, day } = toParts(date);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

// Style indexes in styles.xml cellXfs. 0–6 are the plain styles; each
// format then has an input variant (7–12) and a calculated variant (13–18).
const STYLE = { normal: 0, header: 1, money: 2, date: 3, wrap: 4, title: 5, count: 6 } as const;
type Format = "text" | "wrap" | "money" | "date" | "count" | "number" | "percent";
const FORMATS: readonly Format[] = ["text", "money", "date", "count", "number", "percent"];
const PLAIN: Record<Format, number> = { text: STYLE.normal, wrap: STYLE.wrap, money: STYLE.money, date: STYLE.date, count: STYLE.count, number: 19, percent: 20 };

function styleOf(format: Format, role: XlsxRole | undefined): number {
  if (!role) return PLAIN[format];
  const f = format === "wrap" ? "text" : format;
  return (role === "input" ? 7 : 13) + FORMATS.indexOf(f);
}

const s = (n: number) => (n === 0 ? "" : ` s="${n}"`);

/** Formulas are the app's own fixed templates: references, numbers, quoted sheet names and plain function names only. */
const FORMULA_SAFE = /^[A-Za-z0-9_$:!.,+\-*/()<>=&" ']*$/;

function cellXml(cell: XlsxCell, ref: string): string {
  if (cell === null) return "";
  if ("text" in cell) {
    return `<c r="${ref}" t="inlineStr"${s(styleOf(cell.wrap ? "wrap" : "text", cell.role))}><is><t xml:space="preserve">${xmlEscape(cell.text)}</t></is></c>`;
  }
  if ("money" in cell) {
    if (!DECIMAL.test(cell.money)) throw new RangeError(`"${cell.money}" is not a plain decimal number`);
    return `<c r="${ref}"${s(styleOf("money", cell.role))}><v>${cell.money}</v></c>`;
  }
  if ("number" in cell) {
    if (!DECIMAL.test(cell.number)) throw new RangeError(`"${cell.number}" is not a plain decimal number`);
    return `<c r="${ref}"${s(styleOf("number", cell.role))}><v>${cell.number}</v></c>`;
  }
  if ("count" in cell) {
    if (!Number.isSafeInteger(cell.count)) throw new RangeError("count must be a whole number");
    return `<c r="${ref}"${s(styleOf("count", cell.role))}><v>${cell.count}</v></c>`;
  }
  if ("formula" in cell) {
    if (!FORMULA_SAFE.test(cell.formula)) throw new RangeError("formula contains characters the app never writes");
    const style = s(styleOf(cell.format, "calc"));
    const cached = cell.format !== "text" && cell.cached === "" ? null : (cell.cached ?? null);
    if (cell.format === "text") return `<c r="${ref}" t="str"${style}><f>${xmlEscape(cell.formula)}</f>${cached === null ? "" : `<v>${xmlEscape(cached)}</v>`}</c>`;
    if (cached !== null && !DECIMAL.test(cached)) throw new RangeError(`"${cached}" is not a plain decimal number`);
    return `<c r="${ref}"${style}><f>${xmlEscape(cell.formula)}</f>${cached === null ? "" : `<v>${cached}</v>`}</c>`;
  }
  return `<c r="${ref}"${s(styleOf("date", cell.role))}><v>${serialDate(cell.date)}</v></c>`;
}

/** The worksheet row of the header, given the sheet's preamble (1-based). */
export function headerRowOf(sheet: Pick<XlsxSheet, "preamble">): number {
  const preamble = sheet.preamble ?? [];
  return preamble.length + (preamble.length ? 2 : 1);
}

function textRow(index: number, text: string, style: number): string {
  return `<row r="${index}"><c r="A${index}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c></row>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const preamble = sheet.preamble ?? [];
  const headerRow = headerRowOf(sheet);
  const rows: string[] = [];
  preamble.forEach((line, i) => rows.push(textRow(i + 1, line, i === 0 ? STYLE.title : STYLE.normal)));
  rows.push(
    `<row r="${headerRow}">${sheet.columns.map((c, i) => `<c r="${columnName(i)}${headerRow}" t="inlineStr" s="${STYLE.header}"><is><t xml:space="preserve">${xmlEscape(c.header)}</t></is></c>`).join("")}</row>`,
  );
  sheet.rows.forEach((row, r) => {
    const index = headerRow + 1 + r;
    rows.push(`<row r="${index}">${row.map((cell, c) => cellXml(cell, `${columnName(c)}${index}`)).join("")}</row>`);
  });
  const lastColumn = columnName(Math.max(sheet.columns.length - 1, 0));
  const lastRow = headerRow + sheet.rows.length;
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.min(c.width, 120))}" customWidth="1"/>`).join("");
  const pane = `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
  const filter = sheet.columns.length ? `<autoFilter ref="A${headerRow}:${lastColumn}${Math.max(lastRow, headerRow)}"/>` : "";
  // Lists apply to the data rows and room for 2,000 more.
  const lists = sheet.lists?.length
    ? `<dataValidations count="${sheet.lists.length}">${sheet.lists
        .map((l) => {
          const col = columnName(l.column);
          return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Choose from the list" error="Choose one of the listed values." sqref="${col}${headerRow + 1}:${col}${lastRow + 2000}"><formula1>${xmlEscape(l.range)}</formula1></dataValidation>`;
        })
        .join("")}</dataValidations>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}<cols>${cols}</cols><sheetData>${rows.join("")}</sheetData>${filter}${lists}</worksheet>`;
}

// Fonts: 0 normal, 1 bold, 2 title, 3 italic grey (calculated). Fills: 2 header blue, 3 input yellow, 4 calculated grey.
// numFmts: 164 money, 165 date, 166 rate; 1 = whole number, 10 = 0.00%.
const XF = (numFmt: number, font: number, fill: number) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`;
const ROLE_XFS = (font: number, fill: number) => [XF(0, font, fill), XF(164, font, fill), XF(165, font, fill), XF(1, font, fill), XF(166, font, fill), XF(10, font, fill)].join("");
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.00##"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="11"/><color rgb="FF44546A"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7ECF3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF8D6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F0F0"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="21"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${ROLE_XFS(0, 3)}${ROLE_XFS(3, 4)}<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const SHEET_NAME_BAD = /[[\]:*?/\\]/g;

export function writeXlsx(sheets: readonly XlsxSheet[], options: XlsxOptions): Uint8Array {
  if (sheets.length === 0) throw new RangeError("a workbook needs at least one sheet");
  const names = sheets.map((s, i) => (s.name.replace(SHEET_NAME_BAD, " ").trim().slice(0, 31) || `Sheet${i + 1}`));
  const created = options.createdAt.toISOString().replace(/\.\d{3}Z$/, "Z");
  const files: { name: string; text: string }[] = [
    {
      name: "[Content_Types].xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    },
    {
      name: "docProps/core.xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(options.title)}</dc:title><dc:creator>Household Finance</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created></cp:coreProperties>`,
    },
    {
      name: "docProps/app.xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Household Finance</Application></Properties>`,
    },
    {
      name: "xl/workbook.xml",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${sheetFilters(sheets, names)}${hasFormulas(sheets) ? `<calcPr calcId="0" fullCalcOnLoad="1"/>` : ""}</workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", text: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s) })),
  ];
  return writeZip(files.map((f) => ({ name: f.name, data: utf8Encode(f.text) })), options.createdAt);
}

/** Workbooks with formulas ask the spreadsheet to recalculate them when opened. */
function hasFormulas(sheets: readonly XlsxSheet[]): boolean {
  return sheets.some((sh) => sh.rows.some((row) => row.some((c) => c !== null && "formula" in c)));
}

/** The hidden _FilterDatabase names spreadsheets expect for each sheet's auto-filter. */
function sheetFilters(sheets: readonly XlsxSheet[], names: readonly string[]): string {
  const defined = sheets
    .map((s, i) => {
      if (s.columns.length === 0) return "";
      const preamble = s.preamble ?? [];
      const header = preamble.length + (preamble.length ? 2 : 1);
      const last = header + s.rows.length;
      const quoted = `'${(names[i] ?? "").replace(/'/g, "''")}'`;
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEscape(`${quoted}!$A$${header}:$${columnName(s.columns.length - 1)}$${Math.max(last, header)}`)}</definedName>`;
    })
    .join("");
  return defined ? `<definedNames>${defined}</definedNames>` : "";
}
