import { describe, expect, it } from "vitest";
import { decodeText, NotTextError } from "./decode";
import { CsvFormatError, detectDelimiter, MAX_CSV_CELL_CHARS, MAX_CSV_COLUMNS, MAX_CSV_ROWS, parseCsv } from "./parse";
import { neutraliseFormula, numberCell, textCell, writeCsv } from "./write";

const cells = (text: string) => parseCsv(text).rows.map((r) => r.cells);

describe("parseCsv", () => {
  it("reads plain rows with LF, CRLF and CR line endings", () => {
    expect(cells("a,b\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(cells("a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(cells("a,b\r1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("keeps record numbers, drops blank rows and trims cells", () => {
    const { rows } = parseCsv("a , b\n\n , \n 1,2 \n");
    expect(rows).toEqual([
      { row: 1, cells: ["a", "b"] },
      { row: 4, cells: ["1", "2"] },
    ]);
  });

  it("handles quoted cells with delimiters, doubled quotes and line breaks", () => {
    expect(cells('"SYNTHETIC, LTD","say ""hi""","two\nlines"')).toEqual([["SYNTHETIC, LTD", 'say "hi"', "two\nlines"]]);
  });

  it("keeps a quote inside an unquoted cell literally", () => {
    expect(cells('5" PIPE,1')).toEqual([['5" PIPE', "1"]]);
  });

  it("allows spaces after a closing quote but refuses other text", () => {
    expect(cells('"a"  ,b')).toEqual([["a", "b"]]);
    expect(() => parseCsv('"a"x,b')).toThrow(CsvFormatError);
    expect(() => parseCsv('"a""b"c"')).toThrow(/closing quote/);
  });

  it("refuses an unclosed quote with the row number", () => {
    expect(() => parseCsv('a,b\n"open,1\n')).toThrow("Row 2: a quoted cell is never closed");
  });

  it("strips a UTF-8 byte-order mark", () => {
    expect(cells("\uFEFFDate,Amount\n")).toEqual([["Date", "Amount"]]);
  });

  it("keeps formula-looking text as plain text (never evaluated)", () => {
    expect(cells('=HYPERLINK("x"),@SUM(1)')).toEqual([['=HYPERLINK("x")', "@SUM(1)"]]);
  });

  it("enforces cell, column and row limits", () => {
    expect(() => parseCsv("x".repeat(MAX_CSV_CELL_CHARS + 1))).toThrow(/longer than/);
    expect(() => parseCsv(`"${"x".repeat(MAX_CSV_CELL_CHARS + 1)}"`)).toThrow(/longer than/);
    expect(() => parseCsv(Array(MAX_CSV_COLUMNS + 2).fill("a").join(","))).toThrow(/columns/);
    expect(parseCsv("a\n".repeat(MAX_CSV_ROWS)).rows).toHaveLength(MAX_CSV_ROWS);
    expect(parseCsv("a\n".repeat(MAX_CSV_ROWS - 1) + "a").rows).toHaveLength(MAX_CSV_ROWS);
    expect(() => parseCsv("a\n".repeat(MAX_CSV_ROWS + 1))).toThrow("the file has more than 200,000 rows");
    expect(() => parseCsv("a\n".repeat(MAX_CSV_ROWS) + "a")).toThrow("the file has more than 200,000 rows");
  });

  it("refuses text larger than 20 MB", () => {
    expect(() => parseCsv("a".repeat(20 * 1024 * 1024 + 1))).toThrow("the file is larger than 20 MB");
  });

  it("CsvFormatError without a row has the bare reason", () => {
    expect(new CsvFormatError(null, "bad").message).toBe("bad");
  });
});

describe("detectDelimiter", () => {
  it("chooses comma, semicolon or tab by consistency", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("a;b;c\n1,5;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(parseCsv("a;b\n1;2").delimiter).toBe(";");
  });

  it("falls back to comma for single-column text or empty input", () => {
    expect(detectDelimiter("one\ntwo")).toBe(",");
    expect(detectDelimiter("")).toBe(",");
  });

  it("copes with an unclosed quote in the sample", () => {
    expect(detectDelimiter('a,b\n"unclosed,1')).toBe(",");
  });
});

describe("decodeText", () => {
  it("reads UTF-8 with and without a byte-order mark", () => {
    expect(decodeText(new TextEncoder().encode("£5"))).toEqual({ text: "£5", encoding: "utf-8" });
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).text).toBe("A");
  });

  it("falls back to Windows-1252 for invalid UTF-8 (a lone £ byte)", () => {
    expect(decodeText(new Uint8Array([0xa3, 0x35]))).toEqual({ text: "£5", encoding: "windows-1252" });
  });

  it("reads UTF-16 with a byte-order mark", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toEqual({ text: "A", encoding: "utf-16le" });
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x41]))).toEqual({ text: "A", encoding: "utf-16be" });
  });

  it("refuses binary content", () => {
    expect(() => decodeText(new Uint8Array([0x41, 0x00, 0x42]))).toThrow(NotTextError);
  });
});

describe("writeCsv", () => {
  it("neutralises formula starts in text cells (OWASP CSV injection)", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) expect(neutraliseFormula(`${start}1`)).toBe(`'${start}1`);
    expect(neutraliseFormula("SYNTHETIC")).toBe("SYNTHETIC");
  });

  it("writes numbers unprefixed and quotes text that needs it", () => {
    const out = writeCsv([
      ["Name", textCell("=cmd"), numberCell("-12.34"), null],
      ['a "q"', "x,y", " pad", "two\nlines"],
    ]);
    expect(out).toBe('\uFEFFName,\'=cmd,-12.34,\r\n"a ""q""","x,y"," pad","two\nlines"\r\n');
  });

  it("refuses a number cell that isn't a plain decimal", () => {
    expect(() => numberCell("=1+1")).toThrow(RangeError);
    expect(() => numberCell("1,000")).toThrow(RangeError);
  });

  it("round-trips through the parser", () => {
    const text = writeCsv([["a", "b,c", 'd"e']]);
    expect(cells(text)).toEqual([["a", "b,c", 'd"e']]);
  });
});
