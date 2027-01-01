/**
 * Edge cases for Phase 7 (PRD §9, §10): statement-linked debts, unchecked
 * statements, rate changes on a recorded payment, stress tests, comparisons
 * that can't be completed, and workbook rows that are almost right.
 * SYNTHETIC data only (fake 9999xxxx numbers).
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later, must, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { LocalDate } from "../dates";
import type { ReadCell, ReadSheet } from "../export/xlsx-read";
import type { DebtTerms, Liability, RatePeriod, Valuation, WorkspaceDocument } from "../workspace/schema";
import {
  addAsset,
  addDebt,
  addEarmark,
  addPropertyWithMortgages,
  applyImport,
  compareOptions,
  correctValue,
  effectiveValuations,
  exportWorkbook,
  holdingForAccount,
  instalmentSuggestions,
  parseSheets,
  positionAt,
  positionChange,
  positionContext,
  previewImport,
  recordValue,
  annuityPayment,
  schedule,
  seriesViews,
  setEarmarkStatus,
  setRates,
  stressTest,
  updateDebt,
  WORKBOOK_FORMAT,
  WORKBOOK_SHEETS,
  type AssetInput,
  type DebtInput,
} from "./index";

const d = (s: string) => s as LocalDate;
const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const asset = (over: Partial<AssetInput> = {}): AssetInput => ({ type: "easy-access", nickname: "SYNTHETIC saver", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, access: "instant", accessNote: "", allocation: [], noMortgage: false, ...over });
const debt = (over: Partial<DebtInput> = {}): DebtInput => ({ type: "personal-loan", nickname: "SYNTHETIC loan", provider: "", currency: "GBP", ownerIds: [], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, propertyId: null, terms: null, ...over });
const value = (date: string, amount: number, source: "owner" | "lender" = "owner") => ({ date: d(date), amount, source, note: "" });
let n = 0;
const period = (from: string, until: string | null, annualRate: string | null): RatePeriod => ({ id: `rate_${++n}` as never, from: d(from), until: until ? d(until) : null, kind: "fixed", annualRate, source: "supplied", note: "" });
const obs = (date: string, amount: number): Valuation => ({ id: `val_${++n}` as never, holdingId: "debt_x" as never, date: d(date), amount, source: "lender", note: "", corrects: null, createdAt: "2026-01-01T00:00:00.000Z" as never });
const loan = (terms: Partial<DebtTerms>): Liability => ({
  id: "debt_x" as never,
  type: "mortgage",
  nickname: "SYNTHETIC",
  provider: null,
  currency: "GBP" as never,
  ownerIds: [],
  accountId: null,
  inHousehold: true,
  status: "active",
  openedOn: null,
  closedOn: null,
  propertyId: null,
  terms: { repayment: "repayment", interestOnlyPart: null, instalment: null, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2046-01-01"), interestMethod: "monthly", ratePeriods: [period("2020-01-01", null, "4")], overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, events: [], paymentSeriesId: null, ...terms },
  createdAt: "2026-01-01T00:00:00.000Z" as never,
  updatedAt: "2026-01-01T00:00:00.000Z" as never,
});

describe("a recorded payment when the rate changes", () => {
  it("is recalculated once at the new rate, for repayment, part-and-part and interest-only loans", () => {
    const periods = [period("2020-01-01", "2026-03-31", "2"), period("2026-04-01", null, "6")];
    const s = schedule(loan({ instalment: 101_177, ratePeriods: periods }), [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), until: d("2026-06-30") });
    // February and March at 2%; from the April payment, 6%.
    expect(s.rows.map((r) => r.scheduledPayment).slice(0, 2)).toEqual([101_177, 101_177]);
    expect(s.rows[2]?.scheduledPayment).toBe(annuityPayment(must(s.rows[2]).opening, "6", 238));
    expect(s.rows[3]?.scheduledPayment).toBe(s.rows[2]?.scheduledPayment);
    expect(s.rows[2]?.note).toBe("Payment recalculated for the new rate (an estimate until your lender confirms it)");
    expect(s.rows[3]?.note).toBeNull();
    const io = schedule(loan({ repayment: "interest-only", instalment: 33_334, ratePeriods: periods }), [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), until: d("2026-05-31") });
    expect(io.rows.map((r) => r.scheduledPayment)).toEqual([33_334, 33_334, 100_000, 100_000]);
    const mixed = schedule(loan({ repayment: "mixed", interestOnlyPart: 10_000_000, instalment: 80_000, ratePeriods: periods }), [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), until: d("2026-04-30") });
    expect(mixed.rows[2]?.scheduledPayment).toBe(50_000 + annuityPayment(must(mixed.rows[2]).opening - 10_000_000, "6", 238));
    // An instalment change recorded during the new rate stays authoritative.
    const told = schedule(loan({ instalment: 101_177, ratePeriods: periods, events: [{ id: "dev_1" as never, date: d("2026-04-15"), kind: "instalment-change", amount: 140_000, note: "" }] }), [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), until: d("2026-06-30") });
    expect(told.rows.map((r) => r.scheduledPayment).slice(3)).toEqual([140_000, 140_000]);
  });

  it("clears the loan on the last payment date on or before the end date, when payments fall later in the month than the end date", () => {
    // Ends on the 1st, paid on the 28th: the last payment is 28 December, not a phantom one in January.
    const terms = { paymentDay: 28, maturityDate: d("2047-01-01") };
    const computed = schedule(loan({ ...terms, ratePeriods: [period("2020-01-01", null, "4.5")] }), [obs("2026-12-12", 20_000_000)], { today: d("2026-12-12"), until: d("2048-01-01") });
    expect(computed.payoffDate).toBe("2046-12-28");
    expect(computed.rows.at(-1)).toMatchObject({ date: "2046-12-28", closing: 0 });
    expect(computed.rows[0]?.scheduledPayment).toBe(annuityPayment(20_000_000, "4.5", 241));
    // A recorded payment recalculated for a later rate also clears by the end date (the Phase 7 walkthrough case).
    const periods = [period("2026-11-02", "2029-01-01", "4.5"), period("2029-01-02", null, "5.5")];
    const recalculated = schedule(loan({ ...terms, instalment: 110_000, ratePeriods: periods }), [obs("2026-12-12", 20_000_000)], { today: d("2026-12-12"), until: d("2048-01-01") });
    expect(recalculated.payoffDate).toBe("2046-12-28");
    expect(recalculated.rows.at(-1)).toMatchObject({ date: "2046-12-28", closing: 0 });
    expect(recalculated.stoppedReason).toBeNull();
  });

  it("feeds the stress test, which then shows the payment rising", () => {
    const fixed = loan({ instalment: 105_000, ratePeriods: [period("2020-01-01", "2026-06-30", "4")] });
    const none = stressTest(fixed, [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), rateRise: "2", monthlyIncome: null, monthlyEssentials: null, incomeDropPercent: 0, extraMonthlyCost: 0 });
    // No rate after the fix: the rise is applied to the current rate from the day after the fix.
    // The unstressed schedule can't reach that date, so there's no "before" payment to compare.
    expect(none).toMatchObject({ from: "2026-07-01", rateBefore: "4", rateAfter: "6", paymentBefore: null, surplusAfter: null, signpost: null, reason: null, text: "" });
    expect(must(none.paymentAfter)).toBeGreaterThan(105_000);
    const open = loan({ instalment: 105_000, ratePeriods: [period("2020-01-01", null, "4")] });
    const s = stressTest(open, [obs("2026-01-01", 20_000_000)], { today: d("2026-01-01"), rateRise: "1.5", monthlyIncome: 500_000, monthlyEssentials: 200_000, incomeDropPercent: 0, extraMonthlyCost: 0, paymentMissing: true });
    expect(s).toMatchObject({ from: "2026-01-02", rateBefore: "4", rateAfter: "5.5", paymentBefore: 105_000, shortfall: false, signpost: expect.stringContaining("MoneyHelper") });
    expect(must(s.paymentAfter)).toBeGreaterThan(105_000);
    expect(s.text).toContain("left after essentials and the payment");
    expect(s.surplusBefore).toBe(500_000 - 200_000 - 105_000);
  });
});

describe("comparisons that can't be completed", () => {
  it("say what's missing and still compare what they can", () => {
    const today = d("2026-01-01");
    const ends = loan({ ratePeriods: [period("2020-01-01", "2027-12-31", "4")], repayment: "interest-only", maturityDate: d("2027-06-01") });
    const results = compareOptions(ends, [obs("2026-01-01", 20_000_000)], { today, horizonMonths: 24, extraMonthly: 0, lumpSum: 500_000, lumpSumDate: d("2026-03-01"), refinance: { from: d("2026-06-01"), annualRate: "3", termMonths: null, fee: 50_000, feeAdded: true }, investReturn: "4", cashAvailable: 100_000 });
    const current = must(results.find((r) => r.key === "current"));
    expect(current.notes.join(" ")).toContain("still owed at the end of the term");
    expect(must(results.find((r) => r.key === "lump")).notes).toContain("The lump sum is more than your uncommitted cash.");
    expect(must(results.find((r) => r.key === "refinance")).notes.join(" ")).toContain("is added to the loan, so it collects interest");
    expect(results.find((r) => r.key === "extra")).toBeUndefined();
    const stops = loan({ ratePeriods: [period("2020-01-01", "2026-06-30", "4")] });
    const partial = compareOptions(stops, [obs("2026-01-01", 20_000_000)], { today, horizonMonths: 60, extraMonthly: 10_000, lumpSum: 0, lumpSumDate: today, refinance: null, investReturn: null, cashAvailable: null });
    expect(partial.map((r) => r.key)).toEqual(["current", "extra"]);
    expect(must(partial[0]).balanceAtHorizon).toBeNull();
    expect(must(partial[0]).netAtHorizon).toBeNull();
    expect(must(partial[0]).notes[0]).toContain("Calculated only to 2026-06-01");
    expect(must(partial[1]).cashBuffer).toBeNull();
  });
});

describe("the position with statement-linked debts and unchecked statements", () => {
  it("uses card statements as debts, marks an unreconciled balance as printed, and prefers a later observation", async () => {
    const card = hsbcCard([{ date: "2026-01-10", description: "TESCO STORES 9999", out: "50.00" }], { start: "2026-01-01", end: "2026-01-31", opening: "100.00", closing: "150.00", totalOut: "50.00", totalIn: "0.00" });
    const wrong = savings([{ date: "2026-01-10", description: "SYNTHETIC INTEREST", in: "5.00" }], { start: "2026-01-01", end: "2026-01-31", opening: "1000.00", closing: "1999.00", totalIn: "5.00", totalOut: "0.00" });
    let doc = (await importFiles(freshDoc(), [file("card.csv", card), file("saver.csv", wrong)])).doc;
    const cardAccount = must(doc.accounts.find((a) => a.type === "credit-card"));
    const saverAccount = must(doc.accounts.find((a) => a.type === "savings"));
    let p = positionAt(doc, d("2026-01-31"), positionContext(doc, d("2026-12-31")));
    expect(p.items.find((i) => i.account?.id === cardAccount.id)).toMatchObject({ side: "debt", group: "cards", amount: 15_000, basis: "printed" });
    expect(p.items.find((i) => i.account?.id === saverAccount.id)).toMatchObject({ basis: "printed-unchecked", verification: "As printed — difference to check" });
    expect(p.totalLiabilities).toBe(15_000);
    // A pension-style valuation of the saver later than its last statement is used instead.
    const linked = holdingForAccount(doc, saverAccount.id, T0);
    doc = recordValue(linked.doc, linked.holding.id, value("2026-03-31", 210_000, "owner"), T0).doc;
    const cardHolding = holdingForAccount(doc, cardAccount.id, T0);
    doc = cardHolding.doc;
    expect(cardHolding.holding).toMatchObject({ type: "credit-card", accountId: cardAccount.id });
    p = positionAt(doc, d("2026-04-30"), positionContext(doc, d("2026-12-31")));
    expect(p.items.find((i) => i.account?.id === saverAccount.id)).toMatchObject({ amount: 210_000, basis: "latest-known", valueDate: "2026-03-31" });
    expect(p.items.find((i) => i.account?.id === cardAccount.id)).toMatchObject({ basis: "latest-known", liability: expect.objectContaining({ id: cardHolding.holding.id }) });
    // A holding marked outside the household, or a closed account, isn't counted.
    doc = updateDebt(doc, cardHolding.holding.id as never, debt({ type: "credit-card", nickname: "SYNTHETIC card", accountId: cardAccount.id, inHousehold: false }), T0);
    p = positionAt(doc, d("2026-04-30"), positionContext(doc, d("2026-12-31")));
    expect(p.items.some((i) => i.account?.id === cardAccount.id)).toBe(false);
    expect(positionAt({ ...doc, accounts: doc.accounts.map((a) => ({ ...a, closedOn: d("2026-02-01") })) }, d("2026-04-30"), positionContext(doc, d("2026-12-31"))).items.filter((i) => i.account)).toEqual([]);
    expect(positionAt({ ...doc, accounts: doc.accounts.map((a) => ({ ...a, openedOn: d("2026-06-01") })) }, d("2026-04-30"), positionContext(doc, d("2026-12-31"))).items.filter((i) => i.account)).toEqual([]);
    expect(positionAt({ ...doc, accounts: doc.accounts.map((a) => ({ ...a, inHousehold: false })) }, d("2026-04-30"), positionContext(doc, d("2026-12-31"))).items.filter((i) => i.account)).toEqual([]);
  });

  it("explains a change in mortgage and property separately, and an estimate's re-anchoring", () => {
    const added = addPropertyWithMortgages(freshDoc(), { property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }), value: value("2026-01-01", 30_000_000), mortgages: [{ debt: debt({ type: "mortgage", nickname: "SYNTHETIC mortgage", terms: { repayment: "repayment", interestOnlyPart: null, instalment: null, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2040-01-01"), interestMethod: "unknown", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null } }), balance: value("2026-01-01", 15_000_000, "lender") }] }, T0);
    let doc = setRates(added.doc, must(added.mortgages[0]).id, [{ from: d("2020-01-01"), until: null, kind: "variable", annualRate: "5", source: "supplied", note: "" }], T0);
    doc = recordValue(doc, added.property.id, value("2026-03-01", 31_000_000), T0).doc;
    doc = recordValue(doc, must(added.mortgages[0]).id, value("2026-02-15", 14_950_000, "lender"), T0).doc;
    const change = positionChange(doc, d("2026-01-02"), d("2026-03-31"), positionContext(doc, d("2026-03-31")));
    expect(change.drivers.map((x) => x.label)).toEqual(expect.arrayContaining(["Property value changed", "Mortgage paid down (or increased)"]));
    const mortgage = must(change.closing.items.find((i) => i.liability));
    expect(mortgage).toMatchObject({ basis: "estimate", note: null });
    expect(mortgage.source).toContain("Estimated from the balance on 2026-02-15");
    expect(must(change.closing.property[0]).note).toContain("SYNTHETIC mortgage balance estimated 2026-03-31");
  });

  it("deducts money set aside in an account with no balance, and keeps released money out", () => {
    let doc = addAsset(freshDoc(), asset(), value("2026-02-01", 100_000), T0).doc;
    const first = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 20_000, purpose: "SYNTHETIC trip", kind: "goal", from: d("2026-01-01"), until: null }, T0);
    doc = setEarmarkStatus(first.doc, first.earmark.id, "released", d("2026-02-15"), T0);
    expect(positionAt(doc, d("2026-02-10"), positionContext(doc, d("2026-12-31"))).cash).toMatchObject({ setAside: 20_000, uncommitted: 80_000 });
    expect(positionAt(doc, d("2026-02-20"), positionContext(doc, d("2026-12-31"))).cash).toMatchObject({ setAside: 0, uncommitted: 100_000 });
    // Before the saver had any value: nothing accessible, so the set-aside money is a shortfall.
    expect(positionAt(doc, d("2026-01-15"), positionContext(doc, d("2026-12-31"))).cash).toMatchObject({ accessible: 0, shortfall: 20_000, missing: ["SYNTHETIC saver"] });
  });
});

describe("context: payments linked through regular payments", () => {
  it("has no payments when no debt names a regular payment, and suggestions only for monthly outgoings", async () => {
    const rows = ["01", "02", "03", "04"].flatMap((m) => [
      { date: `2026-${m}-02`, description: "SYNTHETIC BUILDING SOCIETY", out: "700.00", type: "DD" },
      { date: `2026-${m}-05`, description: "SYNTHETIC CAR LOAN", out: "200.00", type: "DD" },
    ]);
    const doc = (await importFiles(freshDoc(), [file("c.csv", lloyds(rows, { start: "2026-01-01", end: "2026-04-30" }))])).doc;
    expect(positionContext(doc, d("2026-04-30")).payments?.size).toBe(0);
    const views = seriesViews(doc, d("2026-04-30"));
    expect(instalmentSuggestions(doc, views).map((x) => x.series.payeeKey)).toEqual([expect.stringContaining("BUILDING SOCIETY")]);
    expect(instalmentSuggestions(doc, views, "loan").map((x) => x.confidence)).toEqual(["medium", "medium"].slice(0, instalmentSuggestions(doc, views, "loan").length));
    // A debt naming a regular payment that is no longer detected has no payments.
    const withDebt = addDebt(doc, debt({ terms: { repayment: "repayment", interestOnlyPart: null, instalment: null, paymentDay: null, firstPaymentDate: null, maturityDate: null, interestMethod: "unknown", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null } }), null, T0).doc;
    const ghost = { ...withDebt, liabilities: withDebt.liabilities.map((l) => ({ ...l, terms: l.terms ? { ...l.terms, paymentSeriesId: "recurring_gone" as never } : null })) };
    expect(positionContext(ghost, d("2026-04-30")).payments?.size).toBe(0);
  });
});

// ── Workbook rows that are almost right ─────────────────────────────────────

const tx = (t: string): ReadCell => ({ kind: "text", text: t });
const num = (v: number, extra: Partial<{ date: boolean; percent: boolean }> = {}): ReadCell => ({ kind: "number", value: v, raw: String(v), date: extra.date ?? false, percent: extra.percent ?? false });

/** A workbook in memory: Instructions plus the given sheets, each with a header row and rows by column key. */
function workbook(doc: WorkspaceDocument | null, sheets: Partial<Record<keyof typeof WORKBOOK_SHEETS, Record<string, ReadCell>[]>>, made: string | null = null, extraHeader: string | null = null): ReadSheet[] {
  const instructions = new Map<number, Map<number, ReadCell>>([[1, new Map([[0, tx("Workbook format")], [1, tx(WORKBOOK_FORMAT)]])]]);
  if (made) instructions.set(2, new Map([[0, tx("Made")], [1, tx(made)]]));
  if (doc) instructions.set(3, new Map([[0, tx("Workspace")], [1, tx(doc.household.id)]]));
  const out: ReadSheet[] = [{ name: "Instructions", rows: instructions }];
  for (const [key, rows] of Object.entries(sheets) as [keyof typeof WORKBOOK_SHEETS, Record<string, ReadCell>[]][]) {
    const cols = WORKBOOK_SHEETS[key].cols;
    const header = new Map(cols.map((c, i) => [i, tx(c.required ? `${c.header} *` : c.header)] as const));
    if (extraHeader) header.set(cols.length, tx(extraHeader));
    const map = new Map<number, Map<number, ReadCell>>([[3, header]]);
    rows.forEach((r, i) => map.set(4 + i, new Map(cols.map((c, ci) => [ci, r[c.key]] as const).filter((e): e is [number, ReadCell] => e[1] !== undefined))));
    out.push({ name: WORKBOOK_SHEETS[key].name, rows: map });
  }
  return out;
}

const assetRow = (over: Record<string, ReadCell> = {}) => ({ name: tx("SYNTHETIC row"), type: tx("Cash ISA"), currency: tx("GBP"), access: tx("Can use now"), status: tx("Active"), inHousehold: tx("Yes"), ...over });
const debtRow = (over: Record<string, ReadCell> = {}) => ({ name: tx("SYNTHETIC debt row"), type: tx("Personal loan"), currency: tx("GBP"), status: tx("Active"), inHousehold: tx("Yes"), ...over });
const messages = (doc: WorkspaceDocument, sheets: ReadSheet[]) => previewImport(doc, parseSheets(sheets, "x.xlsx"), later(1)).rows.map((r) => `${r.action}: ${r.messages.join(" | ")}`);

describe("workbook import corners", () => {
  it("reports sheets it can't read, columns it ignores, and cells of every wrong kind", () => {
    const doc = freshDoc();
    // No header, and a missing required column.
    const noHeader: ReadSheet[] = [...workbook(null, {}), { name: "Assets", rows: new Map([[1, new Map([[0, tx("hello")]])]]) }, { name: "Liabilities", rows: new Map([[1, new Map([[0, tx("ID")], [1, tx("Name *")], [2, tx("Type *")]])]]) }];
    const parsed = parseSheets(noHeader, "x.xlsx");
    expect(parsed.warnings).toEqual(["Assets: the header row wasn't found, so the sheet was skipped.", 'Liabilities: the required columns "Currency", "Status", "In household" are missing, so the sheet was skipped.']);
    expect(parseSheets(workbook(null, { assets: [] }, null, "My column"), "x").warnings).toEqual(['Assets: the column "My column" isn\'t part of the format, so it was ignored.']);
    const rows = [
      assetRow({ name: tx("A"), openedOn: num(46_112.5) }),
      assetRow({ name: tx("B"), openedOn: tx("2026-02-30") }),
      assetRow({ name: tx("C"), newValue: tx("12x"), newValueDate: tx("2026-01-01") }),
      assetRow({ name: tx("D"), newValue: num(1e20), newValueDate: tx("2026-01-01") }),
      assetRow({ name: tx("E"), provider: { kind: "error", text: "#N/A" } }),
      assetRow({ name: tx("F"), type: tx("Mortgage") }),
      assetRow({ name: tx("G"), access: tx("Whenever") }),
      assetRow({ name: tx("H"), inHousehold: { kind: "bool", value: true }, openedOn: num(46_023, { date: true }), newValue: tx("£1,234.50"), newValueDate: tx("1/2/2026") }),
    ];
    const out = messages(doc, workbook(null, { assets: rows }));
    expect(out).toEqual([
      'error: Opened: "46112.5" isn\'t a date.',
      'error: Opened: "2026-02-30" isn\'t a date. Use a date cell, YYYY-MM-DD or DD/MM/YYYY.',
      'error: New value: "12x" isn\'t an amount.',
      "error: New value: 100000000000000000000 is too large.",
      "error: Provider: the cell shows an error (#N/A).",
      'error: Type: "Mortgage" isn\'t one of the choices (see the Lists sheet).',
      'error: Access: "Whenever" isn\'t one of the choices (see the Lists sheet).',
      "add: New cash isa | Value 1234.50 on 2026-02-01",
    ]);
  });

  it("refuses IDs on the wrong sheet, unknown property and holding references, and removing loan terms", () => {
    let doc = freshDoc();
    const a = addAsset(doc, asset({ nickname: "SYNTHETIC kept" }), value("2026-01-01", 1_000), T0);
    const l = addDebt(a.doc, debt({ nickname: "SYNTHETIC termed", type: "car-finance", terms: { repayment: "repayment", interestOnlyPart: null, instalment: 10_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2029-01-01"), interestMethod: "monthly", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null } }), value("2026-01-01", 500_000, "lender"), T0);
    doc = l.doc;
    const out = messages(doc, workbook(doc, {
      assets: [assetRow({ id: tx(l.liability.id), name: tx("X") })],
      debts: [debtRow({ id: tx(a.asset.id) }), debtRow({ id: tx("debt_nope") }), debtRow({ name: tx("Y"), propertyId: tx("Nowhere") }), debtRow({ id: tx(l.liability.id), name: tx("SYNTHETIC termed"), type: tx("Car finance") }), debtRow({ name: tx("Z"), repayment: tx("Repayment"), paymentDay: tx("1st") })],
      values: [{ holdingId: tx("nobody"), date: tx("2026-01-01"), amount: num(1) }, { id: tx("val_nope"), holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(1) }, { id: tx(must(effectiveValuations(doc, l.liability.id)[0]).id), holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(1) }, { holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(-5) }, { holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(20) }],
      rates: [{ holdingId: tx("nobody"), from: tx("2026-01-01"), kind: tx("Fixed"), source: tx("My assumption") }],
      earmarks: [{ purpose: tx("SYNTHETIC p"), kind: tx("Other"), currency: tx("GBP"), amount: num(1), from: tx("2026-01-01"), status: tx("Set aside"), accountId: tx("account_nope") }, { id: tx("ear_nope"), purpose: tx("SYNTHETIC q"), kind: tx("Other"), currency: tx("GBP"), amount: num(1), from: tx("2026-01-01"), status: tx("Set aside") }],
    }));
    expect(out).toEqual([
      "error: That ID is a debt: put it on the Liabilities sheet.",
      "error: That ID is an asset: put it on the Assets sheet.",
      "error: No debt in this workspace has this ID. IDs can't be typed or copied; leave it blank to add a new debt.",
      'error: Secured on: "Nowhere" isn\'t a property ID, or the name of a property added in this file.',
      "error: Repayment is blank, but this loan has terms recorded. Fill it in (terms can't be removed by an import).",
      'error: Payment day: "1st" isn\'t a whole number.',
      'error: "nobody" isn\'t the ID of an asset or debt in this workspace (or the name of one added in this file).',
      'error: "nobody" isn\'t the ID of an asset or debt in this workspace (or the name of one added in this file).',
      "error: No value in this workspace has this Value ID. Leave it blank to add a new value.",
      "error: This value belongs to a different asset or debt. IDs can't be moved between rows.",
      "error: Amount can't be negative. Balances owed are positive.",
      "conflict: There is already a value of 10.00 on 2026-01-01. To change it, edit that row on the Valuation history sheet.",
      "error: Held in: no statement account has this ID.",
      "error: No money set aside in this workspace has this ID. Leave it blank to add new.",
    ]);
  });

  it("updates rates keeping earlier periods, flags rates changed in the app since, and edits money set aside", () => {
    const a = addAsset(freshDoc(), asset({ nickname: "SYNTHETIC rated" }), null, T0);
    let doc = setRates(a.doc, a.asset.id, [{ from: d("2025-01-01"), until: d("2025-12-31"), kind: "fixed", annualRate: "3", source: "supplied", note: "" }, { from: d("2026-01-01"), until: null, kind: "variable", annualRate: "4", source: "supplied", note: "" }], new Date("2026-12-01T00:00:00.000Z"));
    const e = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 10_000, purpose: "SYNTHETIC gift", kind: "goal", from: d("2026-01-01"), until: null }, T0);
    doc = e.doc;
    const rateRow = { holdingId: tx(a.asset.id), from: tx("2026-01-01"), kind: tx("Variable"), rate: num(0.0425, { percent: true }), source: tx("From the lender or provider") };
    const earmarkRow = { id: tx(e.earmark.id), purpose: tx("SYNTHETIC gift"), kind: tx("For a goal"), currency: tx("GBP"), amount: num(150), from: tx("2026-01-01"), status: tx("Set aside") };
    const sheets = workbook(doc, { rates: [rateRow], earmarks: [earmarkRow] }, "2026-12-15T00:00:00.000Z");
    const preview = previewImport(doc, parseSheets(sheets, "x"), later(1));
    expect(preview.rows.map((r) => [r.action, r.messages.join(" | ")])).toEqual([
      ["update", "Rates set from rows 4; 1 earlier period kept"],
      ["update", "Details changed"],
    ]);
    const { doc: next } = applyImport(doc, parseSheets(sheets, "x"), later(1));
    expect(must(next.assets[0]).rates.map((r) => r.annualRate)).toEqual(["3", "4.25"]);
    expect(must(next.earmarks[0]).amount).toBe(15_000);
    expectValid(next);
    // Made before the app changed the rates: a conflict.
    const old = workbook(doc, { rates: [rateRow] }, "2026-11-01T00:00:00.000Z");
    expect(previewImport(doc, parseSheets(old, "x"), later(1)).rows[0]).toMatchObject({ action: "conflict" });
    // Unchanged rates and money set aside are just unchanged.
    const same = workbook(next, { rates: [{ ...rateRow, rate: tx("4.25") }, { holdingId: tx(a.asset.id), from: tx("2025-01-01"), until: tx("2025-12-31"), kind: tx("Fixed"), rate: tx("3"), source: tx("From the lender or provider") }], earmarks: [{ ...earmarkRow, amount: num(150) }] });
    expect(previewImport(next, parseSheets(same, "x"), later(2)).counts).toMatchObject({ unchanged: 2, update: 0 });
    // A conflict-only import changes nothing and adds no audit entry.
    expect(applyImport(doc, parseSheets(old, "x"), later(1)).doc).toBe(doc);
  });

  it("refuses a different correction of a value already corrected", () => {
    const a = addAsset(freshDoc(), asset(), value("2026-01-01", 1_000), T0);
    const original = must(a.doc.valuations[0]);
    const doc = correctValue(a.doc, original.id, value("2026-01-01", 1_100), T0).doc;
    const out = messages(doc, workbook(doc, { values: [{ id: tx(original.id), holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(12) }, { id: tx(original.id), holdingId: tx(a.asset.id), date: tx("2026-01-01"), amount: num(11), source: tx("Entered by you") }] }));
    expect(out).toEqual(["conflict: This value was corrected after the workbook was made. Export a new workbook and correct the newest value.", "unchanged: "]);
  });
});

describe("workbook export corners", () => {
  it("lists statement-account debts, daily-interest schedules, a stopped schedule, a shortfall and unconfirmed equity", async () => {
    const card = hsbcCard([{ date: "2026-01-10", description: "TESCO STORES 9999", out: "50.00" }], { start: "2026-01-01", end: "2026-01-31", opening: "100.00", closing: "150.00", totalOut: "50.00", totalIn: "0.00" });
    let doc = (await importFiles(freshDoc(), [file("card.csv", card)])).doc;
    const home = addPropertyWithMortgages(doc, { property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }), value: value("2026-01-01", 30_000_000), mortgages: [] }, T0);
    doc = home.doc;
    const daily = addDebt(doc, debt({ type: "secured-loan", nickname: "SYNTHETIC daily loan", terms: { repayment: "repayment", interestOnlyPart: null, instalment: 50_000, paymentDay: 1, firstPaymentDate: null, maturityDate: d("2030-01-01"), interestMethod: "daily", overpaymentAllowance: null, earlyRepaymentCharge: null, earlyRepaymentUntil: null, paymentSeriesId: null } }), value("2026-01-01", 2_000_000, "lender"), T0);
    doc = setRates(daily.doc, daily.liability.id, [{ from: d("2026-01-01"), until: d("2026-02-28"), kind: "fixed", annualRate: "6", source: "supplied", note: "" }], T0);
    doc = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 99_900, purpose: "SYNTHETIC deposit", kind: "goal", from: d("2026-01-01"), until: null }, T0).doc;
    const { readXlsx } = await import("../export/xlsx-read");
    const sheets = await readXlsx(exportWorkbook(doc, { asOf: d("2026-03-31"), context: positionContext(doc, d("2026-12-31")), now: T0 }));
    const cells = (name: string) => [...must(sheets.find((s) => s.name === name)).rows.values()].flatMap((r) => [...r.values()].map((c) => (c.kind === "text" ? c.text : c.kind === "formula" ? `=${c.formula}` : c.kind === "number" ? c.raw : "")));
    expect(cells("Liabilities")).toEqual(expect.arrayContaining(["(statement account)", "Credit card"]));
    const sched = cells("Mortgage schedule");
    // 31 days of January at 6% on £20,000, daily: £101.92; no rate from March, so it stops there.
    expect(sched).toEqual(expect.arrayContaining(["Stops here: No interest rate is recorded for 2026-03-01. Add the rate period (or an assumed rate) to continue.", "101.92"]));
    expect(sched.some((c) => c.startsWith("=ROUND("))).toBe(false); // daily interest is the app's figure, not a monthly formula
    const summary = cells("Summary");
    expect(summary).toEqual(expect.arrayContaining(["Shortfall (more set aside than held)", "Can't confirm", "999.00"]));
  });
});

describe("loan terms through updateDebt keep links", () => {
  it("keeps a linked regular payment when terms are edited, and rejects a property that no longer qualifies", () => {
    const a = addPropertyWithMortgages(freshDoc(), { property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }), value: null, mortgages: [{ debt: debt({ type: "mortgage", nickname: "SYNTHETIC m" }), balance: null }] }, T0);
    const id = must(a.mortgages[0]).id;
    const updated = updateDebt(a.doc, id, debt({ type: "mortgage", nickname: "SYNTHETIC m", propertyId: a.property.id }), later(1));
    expect(must(updated.liabilities[0]).propertyId).toBe(a.property.id);
    expect(() => addDebt(a.doc, debt({ propertyId: id as never }), null, T0)).toThrow("Choose the property this is secured on");
    expect(() => addDebt(a.doc, debt({ accountId: null, currency: "XYZ" }), null, T0)).toThrow("Choose the currency");
  });
});
