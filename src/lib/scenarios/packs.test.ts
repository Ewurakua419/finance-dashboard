/**
 * Assumption packs (PRD §13 and R9-H): templates that round-trip, checks on
 * every row, versions, hostile files, and what a pack does to a scenario.
 * SYNTHETIC figures only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, must, T0 } from "../../../tests/support/ledger";
import { scenarioHousehold, TODAY, type ScenarioHousehold } from "../../../tests/synthetic/scenarios";
import { utf8Encode } from "../bytes";
import type { LocalDate } from "../dates";
import { writeXlsx, type XlsxCell } from "../export/xlsx";
import { readXlsx } from "../export/xlsx-read";
import { newId } from "../ids";
import { setPlanningSettings } from "../planning";
import { MAX_PACK_ROWS, MAX_PACKS, PACK_MEASURES, type WorkspaceDocument } from "../workspace/schema";
import { evaluateScenario, exportPackCsv, exportPackXlsx, importPack, MAX_PACK_BYTES, MEASURE_LABELS, PACK_COLUMNS, packChanges, packGuide, packScenarioNames, packTemplateCsv, packTemplateXlsx, readPack, referenceOnly, removePack, scenarioContext, setPackEnabled, type PackPreview } from "./index";

const d = (s: string) => s as LocalDate;
let h: ScenarioHousehold;
beforeAll(async () => {
  h = await scenarioHousehold();
});

const HEAD = PACK_COLUMNS.map((c) => c.header).join(",");
type Cells = Partial<Record<"id" | "name" | "version" | "row" | "scenario" | "measure" | "value" | "unit" | "currency" | "place" | "from" | "until" | "type" | "basis" | "source" | "link" | "sourceDate" | "notes", string>>;
let n = 0;
const line = (c: Cells) => [c.id ?? "synthetic-pack", c.name ?? "SYNTHETIC pack", c.version ?? "1", c.row ?? String((n += 1)), c.scenario ?? "Cautious", c.measure ?? "Household inflation", c.value ?? "4", c.unit ?? "% a year", c.currency ?? "", c.place ?? "", c.from ?? "", c.until ?? "", c.type ?? "What-if", c.basis ?? "", c.source ?? "", c.link ?? "", c.sourceDate ?? "", c.notes ?? ""].join(",");
const csv = (...rows: Cells[]) => [HEAD, ...rows.map(line)].join("\r\n");
const read = (text: string, doc: WorkspaceDocument = h.doc, name = "pack.csv") => readPack(doc, utf8Encode(text), name, TODAY);
const only = (p: PackPreview) => must(p.rows[0]);
const load = async (...rows: Cells[]) => {
  const { doc, pack } = importPack(h.doc, await read(csv(...rows)), T0);
  return setPackEnabled(doc, pack.id, true, T0);
};
const use = async (scenario: string, ...rows: Cells[]) => {
  const doc = await load(...rows);
  return packChanges(doc, must(doc.assumptionPacks[0]), scenario, TODAY);
};

describe("templates and the guide", () => {
  it("are empty, and say so when imported unfilled", async () => {
    expect(packTemplateCsv().trim().split("\r\n")).toHaveLength(1);
    expect((await read(packTemplateCsv())).refused).toContain("no rows yet");
    const sheets = await readXlsx(packTemplateXlsx(T0));
    expect(sheets.map((s) => s.name)).toEqual(["Instructions", "Assumptions", "Lists"]);
    expect((await readPack(h.doc, packTemplateXlsx(T0), "template.xlsx", TODAY)).refused).toContain("no rows yet");
  });

  it("describe every column and measure, and ask for no personal data", () => {
    const guide = packGuide();
    for (const c of PACK_COLUMNS) expect(guide).toContain(c.header);
    for (const m of PACK_MEASURES) expect(guide).toContain(MEASURE_LABELS[m]);
    expect(guide).toContain("no personal data and no formulas");
  });

  it("round-trip through CSV and Excel without losing or repeating anything", async () => {
    const p = await read(csv({ value: "3.5", from: "2027-01-01", until: "31/12/2027", type: "Forecast", basis: "Nominal", source: "'=SYNTHETIC source", link: "https://example.invalid/a", sourceDate: "2026-11-01", place: "UK" }, { measure: "Investment return", value: "-12.5", notes: "stress" }, { measure: "Exchange rate change", value: "+10", unit: "% change", currency: "ghs" }, { measure: "Property price growth", value: "0.000001", unit: "" + "index" }));
    expect(p.refused).toBeNull();
    const { doc, pack } = importPack(h.doc, p, T0);
    expectValid(doc);
    expect(pack.enabled).toBe(false);
    expect(pack.rows[0]).toMatchObject({ value: "3.5", until: "2027-12-31", source: "=SYNTHETIC source" });
    for (const bytes of [utf8Encode(exportPackCsv(pack)), exportPackXlsx(pack, T0)]) {
      const again = await readPack(h.doc, bytes, "again", TODAY);
      expect(again.rows.map((r) => r.data)).toEqual(pack.rows);
      expect((await readPack(doc, bytes, "again", TODAY)).refused).toContain("already imported this version");
    }
  });
});

describe("checking a file", () => {
  it.each<[string, Cells, RegExp]>([
    ["no value", { value: "" }, /Value is missing/],
    ["words for a value", { value: "high" }, /plain number/],
    ["an unknown measure", { measure: "Luck" }, /isn't a measure/],
    ["an unknown kind", { type: "Guess" }, /kind of figure/],
    ["an unknown basis", { basis: "Maybe" }, /isn't a basis/],
    ["an unknown currency", { currency: "ZZZZ" }, /currency/i],
    ["a decimal where the unit is wrong", { unit: "decimal" }, /Unit must be "% a year"/],
    ["an impossible date", { from: "30/02/2027" }, /From isn't a date/],
    ["dates the wrong way round", { from: "2027-02-01", until: "2027-01-01" }, /Until is before From/],
    ["an exchange rate with no currency", { measure: "Exchange rate change", unit: "% change" }, /say which currency moves/],
    ["an exchange rate the wrong way round", { measure: "Exchange rate change", unit: "% change", currency: "GBP" }, /Use the other currency/],
    ["a fall of more than everything", { measure: "Change in regular income", unit: "% change", value: "-101" }, /between −100/],
    ["too many decimals in a change", { measure: "Change in regular income", unit: "% change", value: "1.234" }, /2 decimals/],
    ["negative inflation", { value: "-1" }, /negative rate/],
    ["a rate of thousands", { value: "1000" }, /under 1,000/],
    ["losing more than everything", { measure: "Investment return", value: "-100" }, /above −100/],
    ["a second pack in the file", { id: "other" }, /one pack in each file|None of the rows/i],
  ])("leaves out a row with %s", async (_what, cells, message) => {
    const p = await read(csv({}, cells));
    const row = must(p.rows[1]);
    expect(row.status).toBe("error");
    expect(row.messages.join(" ")).toMatch(message);
    expect(p.refused).toBeNull();
    expect(importPack(h.doc, p, T0).pack.rows).toHaveLength(1);
  });

  it("points out figures to check without refusing them", async () => {
    const note = async (c: Cells) => only(await read(csv(c))).messages.join(" ");
    expect(await note({ value: "0.035" })).toContain("0.035 is read as 0.035%, not 3.5%");
    expect(await note({ type: "Forecast" })).toContain("No source is given");
    expect(await note({ type: "Forecast", source: "S", sourceDate: "2024-01-01" })).toContain("Look for a newer one");
    expect(await note({ sourceDate: "2027-06-01" })).toContain("in the future");
    expect(await note({ until: "2026-01-01" })).toContain("It ended on 01/01/2026");
    expect(await note({ measure: "Exchange rate", unit: "rate", currency: "GHS", value: "16" })).toContain("which way round");
    expect(await note({ unit: "percent per year", value: "3.50%" })).toBe("");
  });

  it("finds repeated row IDs and overlapping dates", async () => {
    const p = await read(csv({ row: "a", until: "2027-12-31" }, { row: "a" }, { row: "b", from: "2027-06-01" }, { row: "c", from: "2028-01-01" }, { row: "d", scenario: "Hopeful" }));
    expect(p.rows.map((r) => r.status)).toEqual(["new", "error", "conflict", "new", "new"]);
    expect(p.rows[2]?.messages[0]).toContain("overlap row 2");
    expect(p.counts).toEqual({ new: 3, changed: 0, unchanged: 0, conflict: 1, error: 1 });
  });

  it("says which figures are for reference only", async () => {
    const p = await read(csv({ measure: "Tax rate or threshold", value: "12570", unit: "GBP" }, { type: "Published fact" }, { basis: "Real (after inflation)", scenario: "B" }, { scenario: "C" }));
    expect(p.rows.map((r) => r.use?.split(":")[0])).toEqual(["Reference only", "Reference only", "Reference only", "Everyday spending, and plans that grow with household inflation"]);
    expect(referenceOnly({ measure: "income-change", type: "forecast", valueBasis: "real" })).toBeNull();
  });

  it("compares a new version with the last one, and keeps both", async () => {
    const first = importPack(h.doc, await read(csv({ row: "1" }, { row: "2", measure: "Mortgage rate", value: "5" })), T0).doc;
    const second = await read(csv({ row: "1", version: "2" }, { row: "2", version: "2", measure: "Mortgage rate", value: "6" }, { row: "3", version: "2", measure: "Investment return" }), first);
    expect(second.rows.map((r) => r.status)).toEqual(["unchanged", "changed", "new"]);
    expect(expectValid(importPack(first, second, T0).doc).assumptionPacks.map((p) => p.version)).toEqual(["1", "2"]);
    const changed = await read(csv({ row: "1", value: "9" }), first);
    expect(changed.refused).toContain("Give this file a new version");
    expect(() => importPack(first, changed, T0)).toThrow("new version");
    const stale = await read(csv({ row: "1" }));
    expect(() => importPack(first, stale, T0)).toThrow("already imported this version");
    expect(() => importPack({ ...h.doc, assumptionPacks: Array.from({ length: MAX_PACKS }, () => ({ ...must(first.assumptionPacks[0]), id: newId("assumptionPack"), version: newId("assumptionPack") })) }, stale, T0)).toThrow(`Up to ${MAX_PACKS}`);
  });

  it("refuses files that aren't packs", async () => {
    expect((await read("a,b,c\r\n1,2,3")).refused).toContain("headings weren't found");
    expect((await read(`${HEAD.replace(",Unit", "")}\r\nx`)).refused).toBe("Required column missing: Unit.");
    expect((await read(`${HEAD},Value\r\nx`)).refused).toContain("appears twice");
    expect((await read(csv({ version: "20270101" }))).refused).toContain("6 or more digits");
    expect((await read(csv({ id: "" }))).refused).toContain("Pack ID is missing");
    expect((await read(csv({ name: "x".repeat(201) }))).refused).toContain("longer than 200");
    expect((await read(csv({ value: "x" }))).refused).toContain("None of the rows");
    expect((await read(csv(...Array.from({ length: MAX_PACK_ROWS + 1 }, () => ({}))))).refused).toContain("up to 2,000 rows");
    expect((await readPack(h.doc, new Uint8Array(MAX_PACK_BYTES + 1), "big.csv", TODAY)).refused).toContain("larger than 10 MB");
    expect((await readPack(h.doc, new Uint8Array([0, 1, 2, 0]), "x.csv", TODAY)).refused).not.toBeNull();
    expect((await readPack(h.doc, packTemplateXlsx(T0), "macros.xlsm", TODAY)).refused).toContain("macros");
    expect((await readPack(h.doc, new Uint8Array([0x50, 0x4b, 3, 4, 0]), "broken.xlsx", TODAY)).refused).not.toBeNull();
    const other = writeXlsx([{ name: "Other", columns: [{ header: "A", width: 5 }], rows: [] }], { title: "x", createdAt: T0 });
    expect((await readPack(h.doc, other, "other.xlsx", TODAY)).refused).toContain('no "Assumptions" sheet');
  });

  it("treats hostile text as text, refuses formulas and ignores extra columns", async () => {
    const hostile = await read(`${HEAD},Run\r\n${line({ notes: '"<script>alert(1)</script>"', source: "'=HYPERLINK(1)" })},=1+1`);
    expect(hostile.warnings).toEqual(['The column "Run" isn\'t part of the format, so it was ignored.']);
    expect(only(hostile).data).toMatchObject({ notes: "<script>alert(1)</script>", source: "=HYPERLINK(1)" });
    expect(exportPackCsv(importPack(h.doc, hostile, T0).pack)).toContain("'=HYPERLINK(1)");
    const cells = (value: XlsxCell): XlsxCell[] => PACK_COLUMNS.map((c): XlsxCell => (c.key === "value" ? value : ({ packKey: { text: "p" }, packName: { text: "P" }, packVersion: { text: "1" }, rowKey: { text: String((n += 1)) }, scenario: { text: `S${n}` }, measure: { text: "Household inflation" }, unit: { text: "% a year" }, type: { text: "What-if" }, from: { date: d("2027-03-01") } } as Partial<Record<string, XlsxCell>>)[c.key] ?? null));
    const book = writeXlsx([{ name: "Assumptions", columns: PACK_COLUMNS.map((c) => ({ header: c.header, width: 10 })), rows: [cells({ number: "3.5" }), cells({ formula: "1+1", format: "number", cached: "2" })] }], { title: "x", createdAt: T0 });
    const p = await readPack(h.doc, book, "p.xlsx", TODAY);
    expect(p.rows.map((r) => r.status)).toEqual(["new", "error"]);
    expect(p.rows[0]?.data).toMatchObject({ value: "3.5", from: "2027-03-01" });
    expect(p.rows[1]?.messages[0]).toBe("Value has a formula. Type the value instead.");
  });
});

describe("using a pack", () => {
  it("does nothing until it's switched on, and can be removed", async () => {
    const { doc, pack } = importPack(h.doc, await read(csv({})), T0);
    expect({ ...doc, assumptionPacks: [], audit: [] }).toEqual({ ...h.doc, audit: [] });
    expect(() => packChanges(doc, pack, "Cautious", TODAY)).toThrow("Switch the pack on");
    expect(removePack(doc, pack.id, T0).assumptionPacks).toEqual([]);
    expect(() => removePack(h.doc, pack.id, T0)).toThrow("has been removed");
    expect(() => setPackEnabled(h.doc, pack.id, true, T0)).toThrow("has been removed");
  });

  it("turns each supported measure into changes the owner can see", async () => {
    const u = await use(
      "Cautious",
      { value: "5", until: "2027-12-31" },
      { value: "3", from: "2028-01-01" },
      { measure: "Education cost inflation", value: "7" },
      { measure: "Investment return", value: "-5" },
      { measure: "Change in regular income", value: "-50", unit: "% change", from: "2027-03-01", until: "2027-08-31" },
      { measure: "Change in everyday spending", value: "4.5", unit: "% change" },
      { measure: "Mortgage rate", value: "6.5", from: "2027-06-01" },
      { measure: "Exchange rate change", value: "10", unit: "% change", currency: "GHS" },
      { measure: "Wage growth", value: "3" },
      { scenario: "Hopeful", value: "1" },
    );
    const goal = { kind: "goal", goalId: h.school, costPercent: 0, shiftMonths: 0, monthlySaving: null };
    expect(u.changes).toEqual([
      { kind: "inflation", rate: "5", periods: [{ from: "2028-01-01", rate: "3" }] },
      { ...goal, assumedReturn: null, inflationRate: "7" },
      { ...goal, assumedReturn: "-5", inflationRate: null },
      { kind: "income", seriesId: null, percent: -50, from: "2027-03-01", until: "2027-08-31" },
      { kind: "everyday", percent: 4.5, from: "2026-12-11", until: null },
      // The 4% fix is a fact until 31 December 2027.
      { kind: "loan-rate", debtId: h.mortgage, from: "2028-01-01", rate: "6.5" },
      { kind: "fx", currency: "GHS", percent: 10 },
    ]);
    expect(u.unused.map((x) => x.row.measure)).toEqual(["wage-growth"]);
    expect(u.pack).toEqual({ packKey: "synthetic-pack", name: "SYNTHETIC pack", version: "1" });
    const r = evaluateScenario(h.doc, u.changes, scenarioContext(h.doc, TODAY));
    expect(r.issues).toEqual([]);
    expect(r.outcome).not.toEqual(r.plan);
  });

  it("uses the plan's own inflation outside the pack's dates", async () => {
    const doc = setPlanningSettings(await load({ value: "9", from: "2027-06-01", until: "2027-12-31" }), { ...h.doc.planning, inflationRate: "2" }, T0);
    expect(packChanges(doc, must(doc.assumptionPacks[0]), "Cautious", TODAY).changes).toEqual([{ kind: "inflation", rate: "2", periods: [{ from: "2027-06-01", rate: "9" }, { from: "2028-01-01", rate: "2" }] }]);
    const u = await use("Cautious", { value: "9", from: "2027-06-01" });
    expect(u.changes).toEqual([{ kind: "inflation", rate: "9", periods: [] }]);
  });

  it("says why a row can't be used here", async () => {
    const u = await use(
      "Cautious",
      { value: "5", place: "UK" },
      { value: "20", place: "Ghana" },
      { measure: "Mortgage rate", value: "6", currency: "EUR" },
      { measure: "Mortgage rate", value: "6", from: "2027-01-01", until: "2027-06-30" },
      { measure: "Mortgage rate", value: "7", from: "2027-07-01" },
      { measure: "Exchange rate change", value: "10", unit: "% change", currency: "USD" },
      { measure: "Change in regular income", value: "0", unit: "% change" },
      { measure: "Change in everyday spending", value: "5", unit: "% change", until: "2026-12-01" },
    );
    expect(u.changes.map((c) => c.kind)).toEqual(["loan-rate"]);
    expect(u.unused.map((x) => x.reason).join(" | ")).toMatch(/It ended on 01\/12\/2026.*more than one place.*more than one place.*makes no change.*no mortgage in EUR.*changes a mortgage's rate once.*no exchange rate for USD/);
    const bare: WorkspaceDocument = { ...(await load({ measure: "Education cost inflation" }, { measure: "Investment return" }, { measure: "Mortgage rate" })), goals: [], allocations: [], liabilities: [] };
    expect(packChanges(bare, must(bare.assumptionPacks[0]), "Cautious", TODAY).unused.map((x) => x.reason)).toEqual(["You have no active education goals.", "None of your goals has an assumed return to change.", "You have no active mortgage with its terms entered."]);
  });

  it("lists its scenarios, each independent of the other", async () => {
    const doc = await load({ scenario: "Cautious", value: "6" }, { scenario: "Hopeful", value: "2" });
    const pack = must(doc.assumptionPacks[0]);
    expect(packScenarioNames(pack)).toEqual(["Cautious", "Hopeful"]);
    expect(packChanges(doc, pack, "Hopeful", TODAY).changes).toEqual([{ kind: "inflation", rate: "2", periods: [] }]);
  });
});
