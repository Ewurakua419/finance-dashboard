/**
 * PRD §9.2, §13.4 and I-9: the household valuation workbook and the blank
 * entry template, written, read back and re-imported. SYNTHETIC data only
 * (fake 9999xxxx numbers).
 */
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later, must, T0 } from "../../../tests/support/ledger";
import { monthlyStatements, ordinaryMonth } from "../../../tests/synthetic/cashflow";
import { LLOYDS_CURRENT, lloyds, templateStatement } from "../../../tests/synthetic/household";
import { utf8Encode } from "../bytes";
import type { LocalDate } from "../dates";
import { writeXlsx, type XlsxCell } from "../export/xlsx";
import { columnIndex, dateFromSerial, readXlsx, readZipText, XlsxReadError, xmlUnescape, type ReadCell, type ReadSheet } from "../export/xlsx-read";
import { crc32, writeZip } from "../export/zip";
import { addPerson } from "../ledger/people";
import { saveFxRate } from "../reconcile/fx";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  addAsset,
  addDebt,
  addDebtEvent,
  addEarmark,
  addPropertyWithMortgages,
  applyImport,
  blankTemplate,
  correctValue,
  effectiveValuations,
  exportWorkbook,
  parseSheets,
  parseWorkbook,
  positionAt,
  positionContext,
  previewImport,
  recordValue,
  setRates,
  updateAsset,
  WORKBOOK_FORMAT,
  WORKBOOK_SHEETS,
  workbookFileName,
  type AssetInput,
  type DebtInput,
} from "./index";

const d = (s: string) => s as LocalDate;
const AS_OF = d("2026-03-31");
const MADE = new Date("2026-12-26T10:30:00.000Z");

const asset = (over: Partial<AssetInput> = {}): AssetInput => ({ type: "easy-access", nickname: "SYNTHETIC saver", provider: "SYNTHETIC bank", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, access: "instant", accessNote: "", allocation: [], noMortgage: false, ...over });
const debt = (over: Partial<DebtInput> = {}): DebtInput => ({
  type: "mortgage",
  nickname: "SYNTHETIC mortgage",
  provider: "SYNTHETIC lender",
  currency: "GBP",
  ownerIds: [],
  accountId: null,
  inHousehold: true,
  status: "active",
  openedOn: null,
  closedOn: null,
  propertyId: null,
  terms: { repayment: "repayment", interestOnlyPart: null, instalment: 150_000, paymentDay: 28, firstPaymentDate: null, maturityDate: d("2046-01-28"), interestMethod: "monthly", overpaymentAllowance: "10", earlyRepaymentCharge: "3", earlyRepaymentUntil: d("2027-12-31"), paymentSeriesId: null },
  ...over,
});
const value = (date: string, amount: number, source: "owner" | "lender" | "valuer" | "provider" = "owner") => ({ date: d(date), amount, source, note: "" });

/** A household with a statement account, savings, a property with a mortgage, a pension in cedis, a correction and money set aside. */
async function household(): Promise<WorkspaceDocument> {
  const statements = monthlyStatements(lloyds, ["2026-01", "2026-02", "2026-03"].map((m) => ordinaryMonth(m)), "500.00");
  let doc = (await importFiles(freshDoc(), statements.map((s, i) => ({ name: `m${i}.csv`, text: templateStatement(s) })))).doc;
  doc = addPerson(doc, { nickname: "SYNTHETIC Ama", role: "adult" }, T0).doc;
  const ama = must(doc.persons[0]).id;
  const saver = addAsset(doc, asset({ ownerIds: [ama] }), value("2026-01-31", 1_000_000), T0);
  doc = recordValue(saver.doc, saver.asset.id, value("2026-03-31", 1_050_000), T0).doc;
  doc = correctValue(doc, must(effectiveValuations(doc, saver.asset.id)[0]).id, value("2026-01-31", 1_010_000), later(1)).doc;
  doc = setRates(doc, saver.asset.id, [{ from: d("2026-01-01"), until: null, kind: "variable", annualRate: "4.1", source: "supplied", note: "" }], T0);
  const home = addPropertyWithMortgages(doc, { property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }), value: value("2026-01-15", 45_000_000, "valuer"), mortgages: [{ debt: debt(), balance: value("2026-01-28", 25_000_000, "lender") }] }, T0);
  doc = setRates(home.doc, must(home.mortgages[0]).id, [{ from: d("2024-01-01"), until: d("2027-12-31"), kind: "fixed", annualRate: "4", source: "supplied", note: "5-year fix" }], T0);
  doc = addDebtEvent(doc, must(home.mortgages[0]).id, { date: d("2026-03-10"), kind: "overpayment", amount: 100_000, note: "" }, T0);
  doc = addAsset(doc, asset({ type: "pension", nickname: "SYNTHETIC cedi pension", currency: "GHS", access: "locked", allocation: [{ assetClass: "global-shares", percent: 70 }, { assetClass: "bonds", percent: 30 }] }), value("2026-02-01", 2_000_000, "provider"), T0).doc;
  doc = addAsset(doc, asset({ type: "vehicle", nickname: "SYNTHETIC car", access: "unknown" }), null, T0).doc;
  doc = addDebt(doc, debt({ nickname: "SYNTHETIC family loan", type: "family-loan", terms: null }), value("2026-02-01", 300_000), T0).doc;
  const current = must(doc.accounts.find((a) => a.nickname === "SYNTHETIC Lloyds current"));
  doc = addEarmark(doc, { accountId: current.id, currency: "GBP" as never, amount: 50_000, purpose: "SYNTHETIC boiler", kind: "reserve", from: d("2026-01-01"), until: null }, T0).doc;
  return expectValid(doc);
}

const exportOf = (doc: WorkspaceDocument) => exportWorkbook(doc, { asOf: AS_OF, context: positionContext(doc, d("2026-12-31")), now: MADE });
const sheet = (sheets: readonly ReadSheet[], name: string) => must(sheets.find((s) => s.name === name), name);
const text = (c: ReadCell | undefined) => (c === undefined ? "" : c.kind === "text" ? c.text : c.kind === "number" ? c.raw : c.kind === "formula" ? c.cached : c.kind === "bool" ? String(c.value) : c.text);
/** The data rows of a sheet keyed by the first cell (an ID), with cells by header. */
function table(s: ReadSheet): { header: number; rows: { row: number; cells: Map<number, ReadCell> }[]; col: (h: string) => number } {
  const entries = [...s.rows.entries()].sort((a, b) => a[0] - b[0]);
  const headerEntry = must(entries.find(([, cells]) => [...cells.values()].some((c) => text(c) === "Name *" || text(c) === "Asset or debt ID *" || text(c) === "Item" || text(c) === "Loan ID" || text(c) === "For *")));
  const headers = new Map([...headerEntry[1].entries()].map(([i, c]) => [text(c).replace(/ \*$/, ""), i]));
  return { header: headerEntry[0], rows: entries.filter(([r]) => r > headerEntry[0]).map(([row, cells]) => ({ row, cells: cells as Map<number, ReadCell> })), col: (h) => must(headers.get(h), h) };
}
const tx = (t: string): ReadCell => ({ kind: "text", text: t });
const num = (n: number, percent = false): ReadCell => ({ kind: "number", value: n, raw: String(n), date: false, percent });

describe("the household valuation workbook (§9.2)", () => {
  it("is a formatted workbook with every sheet, real formulas, masked accounts and explicit missing values", async () => {
    const doc = await household();
    const bytes = exportOf(doc);
    expect(workbookFileName("export", MADE)).toBe("HouseholdValuations_2026-12-26.xlsx");
    const sheets = await readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(["Instructions", "Summary", "Assets", "Liabilities", "Valuation history", "Interest rates", "Money set aside", "Mortgage schedule", "Lists"]);

    // Masked account numbers only.
    const everything = sheets.flatMap((s) => [...s.rows.values()].flatMap((r) => [...r.values()].map(text))).join("\n");
    expect(everything).not.toContain(LLOYDS_CURRENT);
    expect(everything).toContain("••0001");
    expect(everything).toContain(WORKBOOK_FORMAT);

    // Summary: totals are formulas whose cached values are the app's figures.
    const position = positionAt(doc, AS_OF, positionContext(doc, d("2026-12-31")));
    const summary = table(sheet(sheets, "Summary"));
    const line = (item: string) => must(summary.rows.find((r) => text(r.cells.get(0)) === item), item).cells.get(1);
    expect(line("Total assets")).toMatchObject({ kind: "formula", formula: "SUM('Assets'!$X:$X)" });
    expect(text(line("Total assets"))).toBe((position.totalAssets / 100).toFixed(2));
    expect(text(line("Total liabilities"))).toBe((position.totalLiabilities / 100).toFixed(2));
    expect(line("Net position")).toMatchObject({ kind: "formula" });
    expect(text(line("Difference (workbook − app)"))).toBe("0");
    expect(line("Assets without a value")).toMatchObject({ kind: "formula", cached: "1" }); // the car
    expect(must(summary.rows.find((r) => text(r.cells.get(0)) === "Left out: SYNTHETIC cedi pension")).cells.get(5)).toMatchObject({ text: "No exchange rate from GHS to GBP" });
    const equityRow = must(summary.rows.find((r) => text(r.cells.get(0)) === "SYNTHETIC home"));
    expect(equityRow.cells.get(1)).toMatchObject({ kind: "formula", formula: expect.stringContaining("INDEX(") });
    expect(equityRow.cells.get(2)).toMatchObject({ kind: "formula", formula: expect.stringContaining("SUMIF(") });
    expect(text(equityRow.cells.get(3))).toBe(((must(position.property[0]).equity as number) / 100).toFixed(2));
    expect(equityRow.cells.get(4)).toMatchObject({ kind: "formula" });

    // Assets: inputs, the value the app uses, and MISSING (never zero) for the car.
    const assets = table(sheet(sheets, "Assets"));
    const car = must(assets.rows.find((r) => text(r.cells.get(assets.col("Name"))) === "SYNTHETIC car"));
    expect(text(car.cells.get(assets.col("Missing?")))).toBe("MISSING - not counted");
    expect(car.cells.get(assets.col("Value on date"))).toBeUndefined();
    const saver = must(assets.rows.find((r) => text(r.cells.get(assets.col("Name"))) === "SYNTHETIC saver"));
    expect(text(saver.cells.get(assets.col("Owners")))).toBe("SYNTHETIC Ama");
    expect(text(saver.cells.get(assets.col("Value on date")))).toBe("10500.00");
    expect(saver.cells.get(assets.col("Value (reporting currency)"))).toMatchObject({ kind: "formula", cached: "10500.00" });
    const pension = must(assets.rows.find((r) => text(r.cells.get(assets.col("Name"))) === "SYNTHETIC cedi pension"));
    expect(text(pension.cells.get(assets.col("Investment split")))).toBe("Global shares 70; Bonds 30");
    expect(text(pension.cells.get(assets.col("Exchange basis")))).toBe("No exchange rate from GHS to GBP");
    expect(assets.rows.some((r) => text(r.cells.get(0)) === "(statement account)" && text(r.cells.get(assets.col("Statement account"))).includes("••0001"))).toBe(true);

    // Liabilities: terms, rates written exactly, the estimate and its basis.
    const debts = table(sheet(sheets, "Liabilities"));
    const mortgage = must(debts.rows.find((r) => text(r.cells.get(debts.col("Name"))) === "SYNTHETIC mortgage"));
    expect(text(mortgage.cells.get(debts.col("Monthly payment")))).toBe("1500.00");
    expect(text(mortgage.cells.get(debts.col("Early repayment charge %")))).toBe("3");
    expect(text(mortgage.cells.get(debts.col("Repayment")))).toBe("Repayment");
    expect(text(mortgage.cells.get(debts.col("How it's known")))).toContain("Calculated estimate");
    expect(text(mortgage.cells.get(debts.col("Secured on (property ID)")))).toMatch(/^asset_/);

    // History keeps the corrected value, marked.
    const history = table(sheet(sheets, "Valuation history"));
    expect(history.rows.map((r) => text(r.cells.get(history.col("In use?"))))).toEqual(expect.arrayContaining(["Corrected", "In use"]));
    expect(history.rows).toHaveLength(doc.valuations.length);

    // Rates and the mortgage schedule with formulas beside the app's figures.
    const rates = table(sheet(sheets, "Interest rates"));
    expect(rates.rows.map((r) => text(r.cells.get(rates.col("Rate % a year"))))).toEqual(expect.arrayContaining(["4.1", "4"]));
    const sched = table(sheet(sheets, "Mortgage schedule"));
    const first = must(sched.rows[0]);
    expect(first.cells.get(sched.col("Interest"))).toMatchObject({ kind: "formula", formula: `ROUND(D${first.row}*E${first.row}/1200,2)`, cached: "833.33" });
    expect(text(first.cells.get(sched.col("Closing (app)")))).toBe("249333.33");
    expect(must(sched.rows[1]).cells.get(sched.col("Opening balance"))).toMatchObject({ kind: "formula", formula: `J${first.row}` });
    expect(sched.rows.every((r) => !r.cells.get(sched.col("Difference")) || text(r.cells.get(sched.col("Difference"))) === "0.00" || text(r.cells.get(sched.col("Note"))).includes("Re-anchored"))).toBe(true);
    expect(sched.rows.some((r) => text(r.cells.get(sched.col("Overpayment"))) === "1000.00")).toBe(true);

    // Every sheet's drop-downs point at the Lists sheet.
    const raw = await readZipText(bytes, ["xl/worksheets/sheet3.xml", "xl/workbook.xml"]);
    expect(raw.get("xl/worksheets/sheet3.xml")).toContain("<formula1>Lists!$A$");
    expect(raw.get("xl/workbook.xml")).toContain('fullCalcOnLoad="1"');
  });

  it("re-imports its own export with no changes, and the same file twice changes nothing", async () => {
    const doc = await household();
    const parsed = await parseWorkbook(exportOf(doc), "HouseholdValuations_2026-12-26.xlsx");
    expect(parsed.refused).toBeNull();
    const preview = previewImport(doc, parsed, later(10));
    expect(preview.counts).toMatchObject({ add: 0, update: 0, conflict: 0, error: 0 });
    expect(preview.counts.unchanged).toBeGreaterThan(5);
    expect(preview.warnings).toEqual([]);
    const applied = applyImport(doc, parsed, later(10));
    expect(applied.doc).toBe(doc); // nothing to do: not even an audit entry
  });

  it("previews and applies edits by stable ID: details, a new value, a correction, rates, money set aside and new records", async () => {
    const doc = await household();
    const sheets = await readXlsx(exportOf(doc));
    const assets = table(sheet(sheets, "Assets"));
    const saver = must(assets.rows.find((r) => text(r.cells.get(assets.col("Name"))) === "SYNTHETIC saver"));
    saver.cells.set(assets.col("Name"), tx("SYNTHETIC rainy day"));
    saver.cells.set(assets.col("New value"), num(10_600));
    saver.cells.set(assets.col("New value date"), num(46_142)); // 30 April 2026 as a spreadsheet date
    // A brand-new asset (blank ID), and a new loan secured on a new property by name.
    const blankRow = (cols: readonly { key: string }[], values: Record<string, ReadCell>) => new Map(cols.map((c, i) => [i, values[c.key]] as const).filter((e): e is [number, ReadCell] => e[1] !== undefined));
    const nextRow = Math.max(...sheet(sheets, "Assets").rows.keys()) + 1;
    (sheet(sheets, "Assets").rows as Map<number, Map<number, ReadCell>>).set(nextRow, blankRow(WORKBOOK_SHEETS.assets.cols, { name: tx("SYNTHETIC flat"), type: tx("Property"), currency: tx("gbp"), access: tx("locked"), status: tx("Active"), inHousehold: tx("Yes"), newValue: tx("£200,000.00"), newValueDate: tx("01/04/2026"), newValueSource: tx("From a valuer or estate agent") }));
    const debts = sheet(sheets, "Liabilities");
    (debts.rows as Map<number, Map<number, ReadCell>>).set(Math.max(...debts.rows.keys()) + 1, blankRow(WORKBOOK_SHEETS.debts.cols, { name: tx("SYNTHETIC buy to let"), type: tx("Mortgage"), currency: tx("GBP"), status: tx("Active"), inHousehold: tx("Yes"), propertyId: tx("SYNTHETIC flat"), repayment: tx("Interest-only"), maturityDate: tx("2040-04-01"), interestMethod: tx("Daily"), overpaymentAllowance: num(0.1, true), newValue: num(150_000), newValueDate: tx("2026-04-01") }));
    // Correct a value in the history; change a rate; release the money set aside.
    const history = table(sheet(sheets, "Valuation history"));
    const inUse = must(history.rows.find((r) => text(r.cells.get(history.col("Asset or debt"))) === "SYNTHETIC family loan"));
    inUse.cells.set(history.col("Amount"), num(2_900));
    const rates = table(sheet(sheets, "Interest rates"));
    const saverRate = must(rates.rows.find((r) => text(r.cells.get(rates.col("Rate % a year"))) === "4.1"));
    saverRate.cells.set(rates.col("Rate % a year"), tx("4.25%"));
    const earmarks = table(sheet(sheets, "Money set aside"));
    const boiler = must(earmarks.rows[0]);
    boiler.cells.set(earmarks.col("Status"), tx("Used for its purpose"));
    boiler.cells.set(earmarks.col("Status date"), tx("2026-03-20"));
    (sheet(sheets, "Money set aside").rows as Map<number, Map<number, ReadCell>>).set(boiler.row + 1, blankRow(WORKBOOK_SHEETS.earmarks.cols, { purpose: tx("SYNTHETIC school trip"), kind: tx("goal"), currency: tx("GBP"), amount: num(300), from: tx("2026-03-01"), status: tx("Set aside") }));

    const parsed = parseSheets(sheets, "edited.xlsx");
    const preview = previewImport(doc, parsed, later(20));
    expect(preview.rows.filter((r) => r.action === "error" || r.action === "conflict")).toEqual([]);
    expect(preview.counts).toMatchObject({ add: 3, update: 4 });
    expect(preview.rows.find((r) => r.sheet === "Valuation history" && r.action === "update")?.label).toBe("SYNTHETIC family loan on 2026-02-01");
    expect(preview.rows.find((r) => r.label === "SYNTHETIC rainy day")?.messages).toEqual(["Changes: Name", "Value 10600.00 on 30/04/2026"]);
    expect(preview.rows.find((r) => r.sheet === "Valuation history" && r.action === "update")?.messages[0]).toContain("(the original is kept)");

    const { doc: next } = applyImport(doc, parsed, later(20));
    expectValid(next);
    expect(next.audit.at(-1)).toMatchObject({ action: "workbook.imported", detail: "Valuation workbook imported: 3 new, 4 updated." });
    const flat = must(next.assets.find((a) => a.nickname === "SYNTHETIC flat"));
    const btl = must(next.liabilities.find((l) => l.nickname === "SYNTHETIC buy to let"));
    expect(btl).toMatchObject({ propertyId: flat.id, terms: expect.objectContaining({ repayment: "interest-only", interestMethod: "daily", overpaymentAllowance: "10" }) });
    expect(effectiveValuations(next, flat.id)).toEqual([expect.objectContaining({ amount: 20_000_000, date: "2026-04-01", source: "valuer" })]);
    expect(effectiveValuations(next, btl.id)).toEqual([expect.objectContaining({ amount: 15_000_000, source: "workbook" })]);
    expect(next.valuations.length).toBe(doc.valuations.length + 4); // nothing lost: corrections add
    expect(must(next.assets.find((a) => a.nickname === "SYNTHETIC rainy day")).rates[0]?.annualRate).toBe("4.25");
    expect(next.earmarks.find((e) => e.purpose === "SYNTHETIC boiler")).toMatchObject({ status: "fulfilled", statusDate: "2026-03-20" });
    expect(next.earmarks).toHaveLength(2);

    // The same edited file again: nothing new, and no duplicate holdings.
    const again = previewImport(next, parseSheets(sheets, "edited.xlsx"), later(30));
    expect(again.counts.add).toBe(0);
    expect(again.rows.filter((r) => r.action === "conflict").map((r) => r.label)).toEqual(["SYNTHETIC flat", "SYNTHETIC buy to let", "SYNTHETIC school trip"]);
    expect(again.counts.error).toBe(0);
  });

  it("explains every row it can't import, and refuses files that aren't this workbook", async () => {
    let doc = await household();
    const sheets = await readXlsx(exportOf(doc));
    const assets = table(sheet(sheets, "Assets"));
    const rows = assets.rows.filter((r) => text(r.cells.get(0)).startsWith("asset_"));
    const set = (i: number, header: string, cell: ReadCell) => must(rows[i]).cells.set(assets.col(header), cell);
    set(0, "Opened", tx("31/02/2026"));
    set(1, "Type", tx("Spaceship"));
    set(2, "Provider", { kind: "formula", formula: "HYPERLINK(\"http://x\")", cached: "x" });
    set(3, "New value", num(12.345));
    const extra = Math.max(...sheet(sheets, "Assets").rows.keys()) + 1;
    (sheet(sheets, "Assets").rows as Map<number, Map<number, ReadCell>>).set(extra, new Map([[0, tx("asset_00000000-0000-4000-8000-000000000000")], [1, tx("SYNTHETIC ghost")], [2, tx("Vehicle")], [4, tx("GBP")], [6, tx("Not stated")], [8, tx("Active")], [11, tx("Yes")]]));
    const preview = previewImport(doc, parseSheets(sheets, "bad.xlsx"), later(5));
    const messages = preview.rows.filter((r) => r.action === "error").map((r) => r.messages[0]);
    expect(messages).toEqual(expect.arrayContaining([
      expect.stringContaining('Opened: "31/02/2026" isn\'t a date'),
      expect.stringContaining('Type: "Spaceship" isn\'t one of the choices'),
      expect.stringContaining("Provider: the cell holds a formula"),
      expect.stringContaining("New value: 12.345 has more than 2 decimal places"),
      expect.stringContaining("No asset in this workspace has this ID"),
    ]));

    // Changed in the app after the workbook was made: a conflict, not an overwrite.
    const saverId = must(doc.assets.find((a) => a.nickname === "SYNTHETIC saver")).id;
    doc = updateAsset(doc, saverId, asset({ nickname: "SYNTHETIC renamed in app" }), new Date("2026-12-27T09:00:00.000Z"));
    const fresh = await readXlsx(exportOf({ ...doc }));
    const t = table(sheet(fresh, "Assets"));
    must(t.rows.find((r) => text(r.cells.get(0)) === saverId)).cells.set(t.col("Access note"), tx("SYNTHETIC note"));
    // Pretend this workbook was made before the app change.
    const instructions = sheet(fresh, "Instructions");
    for (const cells of instructions.rows.values()) if (text(cells.get(0)) === "Made") (cells as Map<number, ReadCell>).set(1, tx("2026-12-26T10:30:00.000Z"));
    const conflict = previewImport(doc, parseSheets(fresh, "old.xlsx"), later(5));
    expect(conflict.rows.find((r) => r.action === "conflict")?.messages[0]).toContain("Changed in the app after this workbook was made (Access note differ)");

    // Another workspace, another format, not a workbook at all.
    const otherDoc = freshDoc();
    expect(previewImport(otherDoc, parseSheets(fresh, "x.xlsx")).refused).toContain("different workspace");
    const foreign = writeXlsx([{ name: "Instructions", columns: [{ header: "Item", width: 10 }, { header: "Details", width: 10 }], rows: [[{ text: "Workbook format" }, { text: "Something else v9" }]] }], { title: "x", createdAt: MADE });
    expect((await parseWorkbook(foreign, "x.xlsx")).refused).toContain('"Something else v9"');
    const noFormat = writeXlsx([{ name: "Sheet", columns: [{ header: "A", width: 10 }], rows: [] }], { title: "x", createdAt: MADE });
    expect((await parseWorkbook(noFormat, "x.xlsx")).refused).toContain("isn't a household valuation workbook");
    expect((await parseWorkbook(utf8Encode("name,amount\n"), "x.csv")).refused).toContain("isn't an Excel workbook");
    expect(() => applyImport(otherDoc, parseSheets(fresh, "x.xlsx"))).toThrow("different workspace");
  });
});

describe("the blank entry template (§13.4)", () => {
  it("has every sheet and column, no data rows, and imports as no rows", async () => {
    const bytes = blankTemplate(MADE);
    expect(workbookFileName("template", MADE)).toBe("HouseholdValuations_BlankTemplate.xlsx");
    const sheets = await readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(["Instructions", "Assets", "Liabilities", "Valuation history", "Interest rates", "Money set aside", "Lists"]);
    for (const key of ["assets", "debts", "values", "rates", "earmarks"] as const) {
      const s = sheet(sheets, WORKBOOK_SHEETS[key].name);
      const headerCells = [...must([...s.rows.values()].at(-1)).values()].map(text);
      expect(headerCells).toEqual(WORKBOOK_SHEETS[key].cols.map((c) => (c.required ? `${c.header} *` : c.header)));
    }
    const parsed = await parseWorkbook(bytes, "HouseholdValuations_BlankTemplate.xlsx");
    expect(parsed).toMatchObject({ refused: null, made: null, household: null });
    const preview = previewImport(freshDoc(), parsed);
    expect(preview.rows).toEqual([]);
    expect(preview.warnings).toEqual(["The workbook has no rows to import."]);
  });

  it("adds a filled-in template to a new workspace, rejecting missing required cells row by row", async () => {
    const t = blankTemplate(MADE);
    const sheets = await readXlsx(t);
    const put = (name: string, row: number, values: Record<string, ReadCell>) => {
      const cols = must(Object.values(WORKBOOK_SHEETS).find((s) => s.name === name)).cols;
      (sheet(sheets, name).rows as Map<number, Map<number, ReadCell>>).set(row, new Map(cols.map((c, i) => [i, values[c.key]] as const).filter((e): e is [number, ReadCell] => e[1] !== undefined)));
    };
    put("Assets", 10, { name: tx("SYNTHETIC ISA"), type: tx("stocks-isa"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes"), allocation: tx("Global shares 60; UK shares 40"), newValue: num(5_000), newValueDate: tx("2026-03-31") });
    put("Assets", 11, { name: tx("SYNTHETIC missing type"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes") });
    put("Assets", 12, { name: tx("SYNTHETIC bad split"), type: tx("Stocks & Shares ISA"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes"), allocation: tx("Crypto 100") });
    put("Assets", 13, { name: tx("SYNTHETIC half value"), type: tx("Cash ISA"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes"), newValue: num(1) });
    put("Assets", 14, { name: tx("SYNTHETIC owned"), type: tx("Cash ISA"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes"), owners: tx("Nobody") });
    put("Liabilities", 10, { name: tx("SYNTHETIC card"), type: tx("Credit card"), currency: tx("GBP"), status: tx("Active"), inHousehold: tx("Yes"), instalment: num(50) });
    put("Interest rates", 10, { holdingId: tx("SYNTHETIC ISA"), from: tx("2026-01-01"), kind: tx("Variable"), rate: tx("high"), source: tx("My assumption") });
    put("Valuation history", 10, { holdingId: tx("SYNTHETIC ISA"), date: tx("2025-12-31"), amount: num(4_800), note: tx("SYNTHETIC year end") });
    put("Money set aside", 10, { purpose: tx("SYNTHETIC tax"), kind: tx("For a bill or obligation"), currency: tx("XYZ"), amount: num(10), from: tx("2026-01-01"), status: tx("Set aside") });
    put("Money set aside", 11, { purpose: tx("SYNTHETIC used"), kind: tx("Other"), currency: tx("GBP"), amount: num(10), from: tx("2026-01-01"), status: tx("Released") });
    const parsed = parseSheets(sheets, "filled.xlsx");
    const { doc, preview } = applyImport(freshDoc(), parsed, MADE);
    const byLabel = new Map(preview.rows.filter((r) => r.sheet !== "Interest rates" && r.sheet !== "Valuation history").map((r) => [r.label, r]));
    expect(byLabel.get("SYNTHETIC ISA")).toMatchObject({ action: "add" });
    expect(byLabel.get("SYNTHETIC missing type")?.messages).toEqual(["Type is required."]);
    expect(byLabel.get("SYNTHETIC bad split")?.messages[0]).toContain('Investment split: "Crypto 100"');
    expect(byLabel.get("SYNTHETIC half value")?.messages[0]).toBe("Fill both New value and New value date, or neither.");
    expect(byLabel.get("SYNTHETIC owned")?.messages[0]).toContain('no one called "Nobody"');
    expect(byLabel.get("SYNTHETIC card")?.messages[0]).toBe("Choose the Repayment type to record the loan's terms.");
    expect(preview.rows.find((r) => r.sheet === "Interest rates")?.messages[0]).toContain('"high" isn\'t a percentage');
    expect(preview.rows.find((r) => r.sheet === "Valuation history")).toMatchObject({ action: "add" });
    expect(byLabel.get("SYNTHETIC tax")?.messages[0]).toContain('"XYZ" isn\'t a currency code');
    expect(byLabel.get("SYNTHETIC used")?.messages[0]).toContain("Status date is needed");
    expect(doc.assets.map((a) => a.nickname)).toEqual(["SYNTHETIC ISA"]);
    expect(doc.assets[0]?.allocation).toEqual([{ assetClass: "global-shares", percent: 60 }, { assetClass: "uk-shares", percent: 40 }]);
    expect(effectiveValuations(doc, must(doc.assets[0]).id).map((v) => v.amount)).toEqual([480_000, 500_000]);
    expectValid(doc);
  });
});

describe("reading .xlsx files safely", () => {
  /** A ZIP with deflated entries, as Excel writes it. */
  function deflatedZip(files: Record<string, string>, tamper?: (name: string, data: Uint8Array) => Uint8Array): Uint8Array {
    const locals: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const [name, content] of Object.entries(files)) {
      const raw = utf8Encode(content);
      const deflated = new Uint8Array(deflateRawSync(raw));
      const data = tamper ? tamper(name, deflated) : deflated;
      const nameBytes = utf8Encode(name);
      const header = (sig: number, size: number) => {
        const b = new Uint8Array(size);
        const v = new DataView(b.buffer);
        v.setUint32(0, sig, true);
        return { b, v };
      };
      const l = header(0x04034b50, 30);
      l.v.setUint16(4, 20, true);
      l.v.setUint16(8, 8, true);
      l.v.setUint32(14, crc32(raw), true);
      l.v.setUint32(18, data.length, true);
      l.v.setUint32(22, raw.length, true);
      l.v.setUint16(26, nameBytes.length, true);
      const c = header(0x02014b50, 46);
      c.v.setUint16(10, 8, true);
      c.v.setUint32(16, crc32(raw), true);
      c.v.setUint32(20, data.length, true);
      c.v.setUint32(24, raw.length, true);
      c.v.setUint16(28, nameBytes.length, true);
      c.v.setUint32(42, offset, true);
      locals.push(l.b, nameBytes, data);
      central.push(c.b, nameBytes);
      offset += 30 + nameBytes.length + data.length;
    }
    const dirSize = central.reduce((n, b) => n + b.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, Object.keys(files).length, true);
    ev.setUint16(10, Object.keys(files).length, true);
    ev.setUint32(12, dirSize, true);
    ev.setUint32(16, offset, true);
    const all = [...locals, ...central, end];
    const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
    let p = 0;
    for (const b of all) {
      out.set(b, p);
      p += b.length;
    }
    return out;
  }

  const excelLike = {
    "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Evil" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="../../etc/passwd"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst><si><t>Name</t></si><si><r><t>SYNTHETIC </t></r><r><t xml:space="preserve">rich &amp; text</t></r><rPh><t>ignored</t></rPh></si><si/></sst>`,
    "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-809]dd mmmm yyyy"/><numFmt numFmtId="171" formatCode="0.0%"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>46112</v></c><c r="B2" s="2"><v>46113</v></c><c r="C2" s="3"><v>0.045</v></c><c r="D2" t="b"><v>1</v></c><c r="E2" t="e"><v>#REF!</v></c><c r="F2"><f>SUM(A1:A2)</f><v>3</v></c><c r="G2" t="str"><f>A1&amp;"x"</f><v>Namex</v></c><c r="H2" t="inlineStr"><is><t>&lt;b&gt;&#x41;&#66;</t></is></c><c r="I2"/><c><v>7</v></c></row><row><c r="A3" s="4"><v>0.5</v></c></row></sheetData></worksheet>`,
  };

  it("reads deflated parts, shared and rich strings, dates, percents, booleans, errors and formulas without evaluating them", async () => {
    const sheets = await readXlsx(deflatedZip(excelLike));
    expect(sheets.map((s) => s.name)).toEqual(["Data"]); // the part outside xl/worksheets is ignored
    const rows = must(sheets[0]).rows;
    expect([...must(rows.get(1)).values()].map((c) => c)).toEqual([{ kind: "text", text: "Name" }, { kind: "text", text: "SYNTHETIC rich & text" }]);
    const r2 = must(rows.get(2));
    expect(r2.get(0)).toMatchObject({ kind: "number", value: 46_112, date: true, percent: false });
    expect(r2.get(1)).toMatchObject({ date: true });
    expect(r2.get(2)).toMatchObject({ value: 0.045, percent: true });
    expect(r2.get(3)).toEqual({ kind: "bool", value: true });
    expect(r2.get(4)).toEqual({ kind: "error", text: "#REF!" });
    expect(r2.get(5)).toEqual({ kind: "formula", formula: "SUM(A1:A2)", cached: "3" });
    expect(r2.get(6)).toEqual({ kind: "formula", formula: 'A1&"x"', cached: "Namex" });
    expect(r2.get(7)).toEqual({ kind: "text", text: "<b>AB" });
    expect(r2.has(8)).toBe(false);
    expect(r2.get(9)).toMatchObject({ value: 7 }); // a cell with no reference follows the one before it
    expect(must(rows.get(3)).get(0)).toMatchObject({ value: 0.5, percent: true });
    expect(dateFromSerial(46_112)).toBe("2026-03-31");
    expect(dateFromSerial(0)).toBeNull();
    expect(columnIndex("AB12")).toBe(27);
    expect(columnIndex("12")).toBe(-1);
    expect(xmlUnescape("&#0;&quot;&apos;&gt;")).toBe("\"'>");
  });

  it("refuses damaged, encrypted, oversized and unsupported files with plain reasons", async () => {
    const tampered = deflatedZip(excelLike, (name, data) => (name === "xl/workbook.xml" ? data.map((b, i) => (i === 3 ? b ^ 0xff : b)) : data));
    await expect(readXlsx(tampered)).rejects.toThrow(XlsxReadError);
    const encrypted = deflatedZip(excelLike);
    const view = new DataView(encrypted.buffer);
    const dir = view.getUint32(encrypted.length - 6, true);
    view.setUint16(dir + 8, 1, true);
    await expect(readXlsx(encrypted)).rejects.toThrow("password-protected");
    const stored = writeZip([{ name: "a.txt", data: utf8Encode("x") }], MADE);
    const method = new Uint8Array(stored);
    const mv = new DataView(method.buffer);
    mv.setUint16(mv.getUint32(method.length - 6, true) + 10, 12, true); // bzip2
    await expect(readZipText(method, ["a.txt"])).rejects.toThrow("compression method");
    await expect(readZipText(new Uint8Array(11 * 1024 * 1024), [])).rejects.toThrow("larger than 10 MB");
    await expect(readZipText(new Uint8Array(30), [])).rejects.toThrow("isn't an Excel workbook");
    await expect(readZipText(utf8Encode("x".repeat(10)), [])).rejects.toThrow("isn't an Excel workbook");
    // A zip bomb: a small part that claims to be small but inflates hugely.
    const bomb = deflatedZip({ "xl/workbook.xml": "a".repeat(5_000_000) });
    const bv = new DataView(bomb.buffer);
    bv.setUint32(bv.getUint32(bomb.length - 6, true) + 24, 1000, true);
    await expect(readZipText(bomb, ["xl/workbook.xml"])).rejects.toThrow("too large once unpacked");
    await expect(readXlsx(writeZip([{ name: "x", data: utf8Encode("") }], MADE))).rejects.toThrow("isn't an Excel workbook");
    const rowsBomb = deflatedZip({ ...excelLike, "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="60001"><c r="A60001"><v>1</v></c></row></sheetData></worksheet>` });
    await expect(readXlsx(rowsBomb)).rejects.toThrow("more than 60,000 rows");
  });

  it("writes formulas only from the app's own safe characters, and inputs and calculated cells with their own styles", async () => {
    const cell = (c: XlsxCell) => writeXlsx([{ name: "S", columns: [{ header: "A", width: 5 }], rows: [[c]] }], { title: "t", createdAt: MADE });
    expect(() => cell({ formula: "A1|calc", format: "money" })).toThrow("characters the app never writes");
    expect(() => cell({ formula: "A1", format: "money", cached: "abc" })).toThrow("plain decimal");
    expect(() => cell({ number: "1e5" })).toThrow("plain decimal");
    const parts = await readZipText(cell({ formula: "A1", format: "text" }), ["xl/worksheets/sheet1.xml", "xl/workbook.xml"]);
    expect(parts.get("xl/worksheets/sheet1.xml")).toContain('t="str" s="13"><f>A1</f></c>');
    const plain = await readZipText(cell({ text: "x" }), ["xl/workbook.xml"]);
    expect(plain.get("xl/workbook.xml")).not.toContain("calcPr");
    const input = await readZipText(cell({ count: 3, role: "input" }), ["xl/worksheets/sheet1.xml"]);
    expect(input.get("xl/worksheets/sheet1.xml")).toContain('s="10"><v>3</v>');
    const fx = await readXlsx(cell({ number: "4.29", role: "input" }));
    expect(must(must(fx[0]).rows.get(2)).get(0)).toMatchObject({ kind: "number", raw: "4.29" });
  });
});

describe("FX in the workbook", () => {
  it("states the exchange basis and the app's exact conversion", async () => {
    let doc = await household();
    doc = saveFxRate(doc, { from: "GHS", to: "GBP", rate: "0.05", date: "2026-02-01", note: "" }, T0).doc;
    const sheets = await readXlsx(exportOf(doc));
    const assets = table(sheet(sheets, "Assets"));
    const pension = must(assets.rows.find((r) => text(r.cells.get(assets.col("Name"))) === "SYNTHETIC cedi pension"));
    expect(text(pension.cells.get(assets.col("Exchange basis")))).toBe("0.05 GBP per GHS (rate dated 2026-02-01)");
    expect(pension.cells.get(assets.col("Value (reporting currency)"))).toMatchObject({ kind: "number", raw: "1000.00" });
    const summary = table(sheet(sheets, "Summary"));
    expect(text(must(summary.rows.find((r) => text(r.cells.get(0)) === "Pensions (included above)")).cells.get(1))).toBe("1000.00");
  });
});
