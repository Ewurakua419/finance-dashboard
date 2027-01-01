/** Tax years, official ages and tax-year files (PRD §11.3, T09 "tax year boundary and missing inputs"). */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, must, T0 } from "../../../tests/support/ledger";
import { parseCsv, textCell, writeCsv } from "../csv";
import type { LocalDate } from "../dates";
import { writeXlsx } from "../export/xlsx";
import { TAX_KEYS } from "../workspace/schema";
import { exportTaxYearCsv, exportTaxYearXlsx, importTaxYear, readTaxYear, removeTaxYear, taxYearTemplateCsv, taxYearTemplateXlsx } from "./files";
import { TAX_PARAMETERS } from "./parameters";
import { ageOn, BUILT_IN_YEARS, endOfAge, figure, knownYears, normalAccessDate, raiseThresholds, ratesFor, ratesNote, statePensionAge, statePensionDate, taxYearDates, taxYearLabel, taxYearStart } from "./years";

const d = (s: string) => s as LocalDate;
const TODAY = d("2027-01-01");
const bytes = (text: string) => new TextEncoder().encode(text);
const NONE = { taxYears: [] };

describe("tax years", () => {
  it("change on 6 April", () => {
    expect(taxYearStart(d("2026-04-05"))).toBe(2025);
    expect(taxYearStart(d("2026-04-06"))).toBe(2026);
    expect(taxYearStart(d("2027-01-01"))).toBe(2026);
    expect(taxYearLabel(2099)).toBe("2099/00");
    expect(taxYearDates(2026)).toEqual({ from: "2026-04-06", to: "2027-04-05" });
  });

  it("describes every figure once, and has all but the optional ones built in", () => {
    expect(TAX_PARAMETERS.map((p) => p.key)).toEqual([...TAX_KEYS]);
    for (const y of BUILT_IN_YEARS) expect(TAX_PARAMETERS.filter((p) => !p.optional && y.values[p.key] === undefined)).toEqual([]);
  });

  it("uses a year's own figures, or the latest earlier ones and says so", () => {
    expect(ratesNote(must(ratesFor(NONE, 2026)))).toBeNull();
    const later = must(ratesFor(NONE, 2028));
    expect([later.year, later.basedOn]).toEqual(["2028/29", "2026/27"]);
    expect(ratesNote(later)).toContain("There are no figures for 2028/29 yet, so 2026/27 ones are used.");
    expect(ratesFor(NONE, 2024)).toBeNull();
  });

  it("adds the 2029 salary sacrifice limit only from 2029, and names it", () => {
    expect(must(ratesFor(NONE, 2028)).values.has("sacrifice-ni-limit")).toBe(false);
    const r = must(ratesFor(NONE, 2029));
    expect(figure(r, "sacrifice-ni-limit")).toBe(200_000);
    expect(ratesNote(r)).toContain("From 6 April 2029");
  });

  it("raises thresholds but never percentages or pension limits", () => {
    const r = must(ratesFor(NONE, 2026));
    const up = raiseThresholds(r, 1.1);
    expect(figure(up, "personal-allowance")).toBe(1_382_700);
    expect(figure(up, "uk-basic-rate")).toBe(figure(r, "uk-basic-rate"));
    expect(figure(up, "annual-allowance")).toBe(figure(r, "annual-allowance"));
    expect(raiseThresholds(r, 1)).toBe(r);
  });
});

describe("official ages", () => {
  it("follows the State Pension age timetable, using the later age in a month a step falls in", () => {
    expect(statePensionAge("1958-02")).toEqual({ years: 66, months: 0 });
    expect(statePensionAge("1960-03")).toEqual({ years: 66, months: 0 });
    expect(statePensionAge("1960-04")).toEqual({ years: 66, months: 1 });
    expect(statePensionAge("1961-02")).toEqual({ years: 66, months: 11 });
    expect(statePensionAge("1961-03")).toEqual({ years: 67, months: 0 });
    expect(statePensionAge("1977-03")).toEqual({ years: 67, months: 0 });
    expect(statePensionAge("1977-04")).toEqual({ years: 67, months: 1 });
    expect(statePensionAge("1978-04")).toEqual({ years: 68, months: 0 });
    expect(statePensionDate("1990-06")).toBe("2058-07-01");
  });

  it("raises the minimum pension age to 57 from April 2028, never counting money too early", () => {
    expect(normalAccessDate("1968-05")).toBe("2023-06-01");
    expect(normalAccessDate("1971-02")).toBe("2026-03-01");
    expect(normalAccessDate("1972-06")).toBe("2029-07-01"); // 55 before the change, 57 after it
    expect(normalAccessDate("1985-01")).toBe("2042-02-01");
  });

  it("works out ages from the month of birth", () => {
    expect(ageOn("1980-06", d("2027-05-31"))).toBe(46);
    expect(ageOn("1980-06", d("2027-06-01"))).toBe(47);
    expect(endOfAge("1980-02", 48)).toBe("2028-02-29");
  });
});

describe("tax-year files", () => {
  /** The app's own export of 2026/27, turned into a 2027/28 file with some figures changed. */
  const filled = (changes: Record<string, string> = {}, facts: Record<string, string> = {}) => {
    const top: Record<string, string> = { "Tax year": "2027/28", Status: "Announced, not final", Source: "SYNTHETIC source", "Checked on": "2027-01-01", ...facts };
    return writeCsv(
      parseCsv(exportTaxYearCsv(freshDoc(), "2026/27")).rows.map(({ cells }) => {
        const value = top[cells[0] ?? ""] ?? changes[cells[5] ?? ""] ?? cells[2] ?? "";
        return cells.map((c, i) => textCell(i === 2 ? value : c));
      }),
    );
  };

  it("reads a filled-in template, compares it with the year before, and uses it", async () => {
    const doc = freshDoc();
    const preview = await readTaxYear(doc, bytes(filled({ "minimum-wage": "13.21", "student-5": "" })), "2027.csv", TODAY);
    expect(preview.refused).toBeNull();
    expect(preview.facts).toEqual({ year: "2027/28", status: "announced", source: "SYNTHETIC source", checkedOn: "2027-01-01" });
    expect(preview.comparedWith).toBe("2026/27");
    expect(must(preview.rows.find((r) => r.key === "minimum-wage"))).toMatchObject({ value: "13.21", before: "12.71", problem: null, check: null });
    const next = importTaxYear(doc, preview, T0).doc;
    expectValid(next);
    const r = must(ratesFor(next, 2027));
    expect([r.basedOn, r.status, figure(r, "minimum-wage")]).toEqual(["2027/28", "announced", 1_321]);
    expect(ratesNote(r)).toContain("may change");
    expect(() => figure(r, "student-5")).toThrow("plan 5 threshold");
    expect(knownYears(next).map((y) => [y.year, y.own !== null, y.builtIn !== null])).toEqual([["2027/28", true, false], ["2026/27", false, true], ["2025/26", false, true]]);
  });

  it("gives back exactly what was exported, in both formats", async () => {
    const doc = freshDoc();
    for (const file of [bytes(exportTaxYearCsv(doc, "2026/27")), exportTaxYearXlsx(doc, "2026/27", T0)]) {
      const p = await readTaxYear(doc, file, "x", TODAY);
      expect(p.refused).toBeNull();
      expect(p.rows.filter((r) => r.value !== r.before)).toEqual([]);
      expect(p.warnings).toContain("This is used instead of the built-in 2026/27 figures. Remove it to go back to them.");
    }
  });

  it("replaces an earlier import of the same year, and goes back to the built-in figures when removed", async () => {
    const read = async (doc: ReturnType<typeof freshDoc>, wage: string) => importTaxYear(doc, await readTaxYear(doc, bytes(filled({ "minimum-wage": wage }, { "Tax year": "2026/27" })), "x.csv", TODAY), T0).doc;
    const twice = await read(await read(freshDoc(), "1"), "2");
    expect(twice.taxYears).toHaveLength(1);
    expect(figure(must(ratesFor(twice, 2026)), "minimum-wage")).toBe(200);
    expect(figure(must(ratesFor(removeTaxYear(twice, "2026/27", T0), 2026)), "minimum-wage")).toBe(1_271);
    expect(() => removeTaxYear(freshDoc(), "2026/27")).toThrow("haven't imported");
  });

  it("refuses blank templates, wrong years, statuses and figures, with plain reasons", async () => {
    const doc = freshDoc();
    const reason = async (text: string | Uint8Array, name = "x.csv") => (await readTaxYear(doc, typeof text === "string" ? bytes(text) : text, name, TODAY)).refused;
    expect(await reason(taxYearTemplateCsv())).toContain("Enter the tax year");
    expect(await reason(taxYearTemplateXlsx(T0), "x.xlsx")).toContain("Enter the tax year");
    expect(await reason(filled({}, { "Tax year": "2027/29" }))).toContain("Enter the tax year");
    expect(await reason(filled({}, { Status: "Maybe" }))).toContain("Enter the status");
    expect(await reason(filled({ "uk-higher-to": "30000" }))).toBe("The income tax limits must go up from one band to the next.");
    expect(await reason("hello,world")).toContain("Key and Value columns weren't found");
    expect(await reason(new Uint8Array(0))).not.toBeNull();
    expect(await reason(writeXlsx([{ name: "Other", columns: [{ header: "a", width: 9 }], rows: [] }], { title: "t", createdAt: T0 }), "x.xlsx")).toContain('no "Tax year" sheet');
    expect(await reason(taxYearTemplateXlsx(T0), "x.xlsm")).toContain("macros");
    const bad = await readTaxYear(doc, bytes(filled({ "ni-main-rate": "abc", "student-1": "12.345", "uk-basic-rate": "150" })), "x.csv", TODAY);
    expect(bad.refused).toContain("Fix the figures");
    expect(bad.rows.filter((r) => r.problem).map((r) => [r.key, r.problem])).toEqual([["uk-basic-rate", "is more than 100%."], ["ni-main-rate", "isn't a plain number."], ["student-1", "has more than 2 decimals."]]);
    expect(() => importTaxYear(doc, bad)).toThrow("Fix the figures");
  });

  it("points at figures worth a second look", async () => {
    const p = await readTaxYear(freshDoc(), bytes(filled({ "uk-basic-rate": "0.2", "ni-primary-month": "12570", "annual-allowance": "" })), "x.csv", TODAY);
    const note = (key: string) => must(p.rows.find((r) => r.key === key)).check;
    expect(note("uk-basic-rate")).toBe("Read as 0.2%. Is that right?");
    expect(note("ni-primary-month")).toContain("Very different from before");
    expect(note("annual-allowance")).toContain("Blank");
  });
});
