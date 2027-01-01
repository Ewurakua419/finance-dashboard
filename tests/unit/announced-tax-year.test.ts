/**
 * docs/tax-years/TaxYear_2027-28_announced.csv: the announced 2027/28 figures,
 * ready to import. Written by the app's own export from 2026/27 with the
 * figures the Autumn 2026 Budget changed, so the format can't drift.
 * Rewrite it with UPDATE_TAX_YEAR_FILE=1 after a deliberate change.
 */
import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseCsv, textCell, writeCsv } from "../../src/lib/csv";
import type { LocalDate } from "../../src/lib/dates";
import { BUILT_IN_YEARS, exportTaxYearCsv, figure, importTaxYear, ratesFor, ratesNote, readTaxYear } from "../../src/lib/tax";
import { expectValid, freshDoc, must, T0 } from "../support/ledger";

const FILE = new URL("../../docs/tax-years/TaxYear_2027-28_announced.csv", import.meta.url);
const TODAY = "2027-01-01" as LocalDate;
const FACTS: Record<string, string> = {
  "Tax year": "2027/28",
  Status: "Announced, not final",
  Source: "GOV.UK: Budget 2026 Annex A rates and allowances; Pensions Tax Allowance explainer; proposed benefit and pension rates 2027 to 2028; minimum wage rates",
  "Checked on": "2027-01-01",
};
const CHANGED: Record<string, string> = { "minimum-wage": "13.21", "state-pension-week": "250.7", "pensions-tax-allowance": "94", "pensions-tax-allowance-income": "13037" };
/** Not published, or not found on an official page, when this was written. */
const BLANK = /^(scot-|student-[1245]$|student-postgraduate$|qualifying-)/;

describe("the announced 2027/28 figures", () => {
  it.runIf(process.env.UPDATE_TAX_YEAR_FILE === "1")("are rewritten", async () => {
    const rows = parseCsv(exportTaxYearCsv(freshDoc(), "2026/27")).rows.map(({ cells }) => {
      const key = cells[5] ?? "";
      const value = FACTS[cells[0] ?? ""] ?? CHANGED[key] ?? (BLANK.test(key) ? "" : (cells[2] ?? ""));
      return cells.map((c, i) => textCell(i === 2 ? value : c));
    });
    await writeFile(FILE, writeCsv(rows));
  });

  it("import as they are, marked as not final, with only the announced changes", async () => {
    const doc = freshDoc();
    const p = await readTaxYear(doc, await readFile(FILE), "TaxYear_2027-28_announced.csv", TODAY);
    expect(p.refused).toBeNull();
    expect(p.warnings).toEqual([]);
    expect(p.facts).toMatchObject({ year: "2027/28", status: "announced", checkedOn: "2027-01-01" });
    expect(Object.fromEntries(p.rows.filter((r) => r.value !== null && r.value !== r.before).map((r) => [r.key, r.value]))).toEqual(CHANGED);
    const last = must(BUILT_IN_YEARS.find((y) => y.year === "2026/27")).values;
    expect(p.rows.filter((r) => r.value === null && last[r.key] !== undefined).every((r) => BLANK.test(r.key))).toBe(true);

    const rates = must(ratesFor(expectValid(importTaxYear(doc, p, T0).doc), 2027));
    expect(figure(rates, "state-pension-week")).toBe(25_070);
    expect(ratesNote(rates)).toContain("may change");
    expect(() => figure(rates, "scot-basic-to")).toThrow("Add it in Tax years");
  });
});
