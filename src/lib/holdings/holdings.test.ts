/**
 * PRD §9 and §10.1: assets, debts, dated values and corrections, money set
 * aside, the as-of position, the three cash measures and property equity.
 * SYNTHETIC data only (fake 9999xxxx numbers).
 */
import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, later, must, setKey, T0 } from "../../../tests/support/ledger";
import { monthlyStatements, ordinaryMonth } from "../../../tests/synthetic/cashflow";
import { lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { decideSeries, draftOf } from "../cashflow";
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { addPerson } from "../ledger/people";
import { saveFxRate } from "../reconcile/fx";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  addAsset,
  addDebt,
  addDebtEvent,
  addEarmark,
  addPropertyWithMortgages,
  correctValue,
  defaultAccess,
  earmarksAt,
  effectiveValuations,
  holdingForAccount,
  holdingTypeForAccount,
  instalmentSuggestions,
  positionAt,
  positionChange,
  positionContext,
  recordValue,
  removeDebtEvent,
  removeEarmark,
  removeHolding,
  seriesViews,
  setEarmarkStatus,
  setInvestmentLines,
  setNoMortgage,
  setRates,
  updateAsset,
  updateDebt,
  updateEarmark,
  type AssetInput,
  type DebtInput,
  type DebtTermsInput,
} from "./index";

const d = (s: string) => s as LocalDate;
const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

const asset = (over: Partial<AssetInput> = {}): AssetInput => ({
  type: "easy-access",
  nickname: "SYNTHETIC saver",
  provider: "SYNTHETIC bank",
  currency: "GBP",
  ownerIds: [],
  accountId: null,
  inHousehold: true,
  status: "active",
  openedOn: null,
  closedOn: null,
  access: "instant",
  accessNote: "",
  allocation: [],
  noMortgage: false,
  ...over,
});

const terms = (over: Partial<DebtTermsInput> = {}): DebtTermsInput => ({
  repayment: "repayment",
  interestOnlyPart: null,
  instalment: null,
  paymentDay: 1,
  firstPaymentDate: null,
  maturityDate: d("2051-01-01"),
  interestMethod: "monthly",
  overpaymentAllowance: "10",
  earlyRepaymentCharge: null,
  earlyRepaymentUntil: null,
  paymentSeriesId: null,
  ...over,
});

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
  terms: terms(),
  ...over,
});

const value = (date: string, amount: number, source: "owner" | "lender" | "valuer" | "provider" = "owner", note = "") => ({ date: d(date), amount, source, note });
const ctx = (doc: WorkspaceDocument, today = "2026-12-31") => positionContext(doc, d(today));

describe("assets, debts and dated values (§9.1, §9.2)", () => {
  it("adds an asset with its first value, keeps every value, and corrects without losing the original", () => {
    const first = addAsset(freshDoc(), asset(), value("2026-01-31", 500_000), T0);

    let doc = first.doc;

    const a = first.asset;
    doc = recordValue(doc, a.id, value("2026-02-28", 520_000), later(1)).doc;
    expect(() => recordValue(doc, a.id, value("2026-02-28", 1), later(2))).toThrow("Use Correct");
    const feb = must(effectiveValuations(doc, a.id).at(-1));
    const fixed = correctValue(doc, feb.id, value("2026-02-28", 521_000, "owner", "typo"), later(3));
    doc = fixed.doc;
    expect(effectiveValuations(doc, a.id).map((v) => v.amount)).toEqual([500_000, 521_000]);
    expect(doc.valuations).toHaveLength(3); // the original is kept
    expect(fixed.valuation.corrects).toBe(feb.id);
    expect(() => correctValue(doc, feb.id, value("2026-02-28", 1), later(4))).toThrow("already corrected");
    expect(() => correctValue(doc, must(effectiveValuations(doc, a.id)[1]).id, value("2026-01-31", 1), later(4))).toThrow("already a value for that date");
    expect(() => correctValue(doc, "val_missing" as never, value("2026-01-31", 1), later(4))).toThrow("no longer exists");
    expect(() => recordValue(doc, a.id, value("2026-03-31", -1), later(4))).toThrow("isn't negative");
    expect(() => recordValue(doc, a.id, value("2026-03-31", 1, "owner", "acct 12345678"), later(4))).toThrow("account or phone numbers");
    expect(() => recordValue(doc, "asset_missing" as never, value("2026-03-31", 1), later(4))).toThrow("no longer exists");
    expect(doc.audit.map((e) => e.action)).toEqual(expect.arrayContaining(["holding.saved", "valuation.saved", "valuation.corrected"]));
    expectValid(doc);
  });

  it("checks details: names, owners, dates, account links, allocation and the no-mortgage flag", () => {
    let doc = freshDoc();
    const person = addPerson(doc, { nickname: "SYNTHETIC Ama", role: "adult" }, T0);
    doc = person.doc;
    const owned = addAsset(doc, asset({ ownerIds: [person.person.id], allocation: [{ assetClass: "global-shares", percent: 80 }, { assetClass: "bonds", percent: 20 }, { assetClass: "cash", percent: 0 }], type: "stocks-isa", access: "instant" }), null, T0);
    expect(owned.asset.allocation).toEqual([{ assetClass: "global-shares", percent: 80 }, { assetClass: "bonds", percent: 20 }]);
    expect(owned.asset.provider).toBe("SYNTHETIC bank");
    expect(addAsset(doc, asset({ provider: "  " }), null, T0).asset.provider).toBeNull();
    const bad: [Partial<AssetInput>, string][] = [
      [{ nickname: "" }, "short name"],
      [{ provider: "x".repeat(200) }, "provider"],
      [{ currency: "XX" }, "currency"],
      [{ ownerIds: ["person_nobody" as never] }, "owners no longer exists"],
      [{ ownerIds: [person.person.id, person.person.id] }, "listed twice"],
      [{ openedOn: d("2026-02-01"), closedOn: d("2026-01-01") }, "before the opening"],
      [{ accountId: "account_missing" as never }, "no longer exists"],
      [{ allocation: [{ assetClass: "cash", percent: 50 }] }, "add up to 100"],
      [{ allocation: [{ assetClass: "cash", percent: 50 }, { assetClass: "cash", percent: 50 }] }, "appears once"],
      [{ allocation: [{ assetClass: "cash", percent: 50.5 }, { assetClass: "bonds", percent: 49.5 }] }, "whole percentages"],
      [{ noMortgage: true }, "Only a property"],
      [{ type: "nope" as never }, "what kind of asset"],
      [{ access: "nope" as never }, "how soon"],
      [{ accessNote: "call 07700900123" }, "phone numbers"],
      [{ accessNote: "x".repeat(201) }, "200 characters"],
    ];
    for (const [over, message] of bad) expect(() => addAsset(doc, asset(over), null, T0), message).toThrow(message);
    expect(() => updateAsset(doc, "asset_missing" as never, asset(), T0)).toThrow("no longer exists");
    const renamed = updateAsset(owned.doc, owned.asset.id, asset({ nickname: "SYNTHETIC ISA", type: "stocks-isa" }), later(1));
    expect(renamed.assets[0]).toMatchObject({ nickname: "SYNTHETIC ISA", allocation: [] });
  });

  it("checks loan terms and keeps rate periods and loan changes when details change", () => {
    const first = addDebt(freshDoc(), debt(), value("2026-01-01", 20_000_000, "lender"), T0);

    let doc = first.doc;

    const liability = first.liability;
    const bad: [Partial<DebtTermsInput>, string][] = [
      [{ repayment: "mixed" }, "how much of the balance is interest-only"],
      [{ interestOnlyPart: 100 }, "part-and-part"],
      [{ repayment: "mixed", interestOnlyPart: -1 }, "positive amount"],
      [{ instalment: 0 }, "monthly payment"],
      [{ paymentDay: 32 }, "payment day"],
      [{ firstPaymentDate: d("2030-01-01"), maturityDate: d("2029-01-01") }, "before the first payment"],
      [{ paymentSeriesId: "recurring_missing" as never }, "no longer exists"],
      [{ overpaymentAllowance: "ten" }, "percentage"],
    ];
    for (const [over, message] of bad) expect(() => addDebt(doc, debt({ terms: terms(over) }), null, T0), message).toThrow(message);
    expect(() => addDebt(doc, debt({ type: "nope" as never }), null, T0)).toThrow("what kind of debt");
    expect(() => addDebt(doc, debt({ propertyId: "asset_missing" as never }), null, T0)).toThrow("property this is secured on");
    expect(addDebt(doc, debt({ terms: terms({ overpaymentAllowance: " " }) }), null, T0).liability.terms?.overpaymentAllowance).toBeNull();

    doc = setRates(doc, liability.id, [{ from: d("2026-06-01"), until: null, kind: "variable", annualRate: null, source: "supplied", note: "" }, { from: d("2021-06-01"), until: d("2026-05-31"), kind: "fixed", annualRate: "4.5", source: "supplied", note: "5-year fix" }], later(1));
    expect(doc.liabilities[0]?.terms?.ratePeriods.map((r) => r.from)).toEqual(["2021-06-01", "2026-06-01"]);
    expect(() => setRates(doc, liability.id, [{ from: d("2026-01-01"), until: null, kind: "fixed", annualRate: "4", source: "supplied", note: "" }, { from: d("2026-06-01"), until: null, kind: "fixed", annualRate: "4", source: "supplied", note: "" }], later(2))).toThrow("overlap");
    expect(() => setRates(doc, liability.id, [{ from: d("2026-06-01"), until: d("2026-01-01"), kind: "fixed", annualRate: "4", source: "supplied", note: "" }], later(2))).toThrow("ends before it starts");
    expect(() => setRates(doc, liability.id, Array.from({ length: 101 }, () => ({ from: d("2026-01-01"), until: null, kind: "fixed" as const, annualRate: "4", source: "supplied" as const, note: "" })), later(2))).toThrow("Up to 100");
    expect(() => setRates(doc, "debt_missing" as never, [], later(2))).toThrow("no longer exists");
    const noTerms = addDebt(doc, debt({ nickname: "SYNTHETIC family loan", type: "family-loan", terms: null }), null, T0);
    expect(() => setRates(noTerms.doc, noTerms.liability.id, [], later(2))).toThrow("terms first");
    expect(() => addDebtEvent(noTerms.doc, noTerms.liability.id, { date: d("2026-02-01"), kind: "overpayment", amount: 1, note: "" }, later(2))).toThrow("terms first");

    doc = addDebtEvent(doc, liability.id, { date: d("2026-03-01"), kind: "payment-holiday", amount: null, note: "" }, later(3));
    doc = addDebtEvent(doc, liability.id, { date: d("2026-02-10"), kind: "overpayment", amount: 100_000, note: "" }, later(4));
    expect(() => addDebtEvent(doc, liability.id, { date: d("2026-03-20"), kind: "payment-holiday", amount: null, note: "" }, later(5))).toThrow("already a payment holiday");
    expect(() => addDebtEvent(doc, liability.id, { date: d("2026-04-01"), kind: "payment-holiday", amount: 5, note: "" }, later(5))).toThrow("no amount");
    expect(() => addDebtEvent(doc, liability.id, { date: d("2026-04-01"), kind: "fee-added", amount: null, note: "" }, later(5))).toThrow("positive number");
    expect(doc.liabilities[0]?.terms?.events.map((e) => e.kind)).toEqual(["overpayment", "payment-holiday"]);

    // Editing the details keeps rates and loan changes.
    doc = updateDebt(doc, liability.id, debt({ nickname: "SYNTHETIC home loan", terms: terms({ instalment: 111_166 }) }), later(6));
    expect(doc.liabilities[0]).toMatchObject({ nickname: "SYNTHETIC home loan", terms: expect.objectContaining({ instalment: 111_166 }) });
    expect(doc.liabilities[0]?.terms?.ratePeriods).toHaveLength(2);
    expect(doc.liabilities[0]?.terms?.events).toHaveLength(2);
    doc = removeDebtEvent(doc, liability.id, must(must(must(doc.liabilities[0]).terms).events[0]).id, later(7));
    expect(doc.liabilities[0]?.terms?.events).toHaveLength(1);
    expect(() => removeDebtEvent(doc, liability.id, "dev_missing" as never, later(8))).toThrow("no longer exists");
    expect(() => updateDebt(doc, "debt_missing" as never, debt(), later(8))).toThrow("no longer exists");
    expectValid(doc);
  });

  it("adds a property and its mortgages together, links them, and never assumes there is no mortgage", () => {
    const result = addPropertyWithMortgages(
      freshDoc(),
      {
        property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }),
        value: value("2026-01-15", 40_000_000, "valuer"),
        mortgages: [
          { debt: debt({ nickname: "SYNTHETIC first charge" }), balance: value("2026-01-01", 20_000_000, "lender") },
          { debt: debt({ nickname: "SYNTHETIC further advance", type: "secured-loan", terms: null }), balance: value("2026-01-01", 2_000_000, "lender") },
        ],
      },
      T0,
    );
    let doc = expectValid(result.doc);
    expect(result.mortgages.map((m) => m.propertyId)).toEqual([result.property.id, result.property.id]);
    expect(() => addPropertyWithMortgages(freshDoc(), { property: asset(), value: null, mortgages: [] }, T0)).toThrow("Choose Property");
    expect(() => addPropertyWithMortgages(freshDoc(), { property: asset({ type: "property", noMortgage: true }), value: null, mortgages: [{ debt: debt(), balance: null }] }, T0)).toThrow("said there is no mortgage");
    expect(() => setNoMortgage(doc, result.property.id, true, T0)).toThrow("A mortgage is recorded");
    expect(() => updateAsset(doc, result.property.id, asset({ type: "property", noMortgage: true }), T0)).toThrow("Remove the link first");
    expect(() => updateAsset(doc, result.property.id, asset({ type: "other-asset" }), T0)).toThrow("must stay a property");
    expect(() => setNoMortgage(doc, "asset_missing" as never, true, T0)).toThrow("no longer exists");

    // Removing the property keeps the mortgages, unlinked; removing a debt removes its balance history.
    const without = removeHolding(doc, result.property.id, later(1));
    expect(without.liabilities.map((l) => l.propertyId)).toEqual([null, null]);
    expect(without.valuations).toHaveLength(2);
    doc = removeHolding(doc, must(result.mortgages[1]).id, later(2));
    expect(doc.valuations).toHaveLength(2);
    expect(() => removeHolding(doc, "debt_missing" as never, later(3))).toThrow("no longer exists");

    // A property with no mortgage must be confirmed as such.
    const free = addPropertyWithMortgages(freshDoc(), { property: asset({ type: "property", nickname: "SYNTHETIC flat" }), value: null, mortgages: [] }, T0);
    const confirmed = setNoMortgage(free.doc, free.property.id, true, later(1));
    expect(confirmed.assets[0]?.noMortgage).toBe(true);
    expect(() => addDebt(confirmed, debt({ propertyId: free.property.id }), null, T0)).toThrow("marked as having no mortgage");
    expect(setNoMortgage(confirmed, free.property.id, false, later(2)).assets[0]?.noMortgage).toBe(false);
  });

  it("records optional investment lines whose total is the account's value on that date", () => {
    const first = addAsset(freshDoc(), asset({ type: "stocks-isa", nickname: "SYNTHETIC ISA" }), null, T0);

    let doc = first.doc;

    const isa = first.asset;
    doc = setInvestmentLines(doc, isa.id, d("2026-03-31"), [{ name: "SYNTHETIC global tracker", assetClass: "global-shares", units: "12.345", value: 1_000_000 }, { name: "SYNTHETIC gilt fund", assetClass: "bonds", units: null, value: 250_000 }], later(1));
    expect(effectiveValuations(doc, isa.id)).toEqual([expect.objectContaining({ date: "2026-03-31", amount: 1_250_000, note: "Total of 2 lines" })]);
    // Same lines again: no new value. Changed lines on that date correct it.
    doc = setInvestmentLines(doc, isa.id, d("2026-03-31"), [{ name: "SYNTHETIC global tracker", assetClass: "global-shares", units: "12.345", value: 1_000_000 }, { name: "SYNTHETIC gilt fund", assetClass: "bonds", units: "", value: 250_000 }], later(2));
    expect(doc.valuations).toHaveLength(1);
    doc = setInvestmentLines(doc, isa.id, d("2026-03-31"), [{ name: "SYNTHETIC global tracker", assetClass: "global-shares", units: null, value: 1_100_000 }], later(3));
    expect(effectiveValuations(doc, isa.id).map((v) => v.amount)).toEqual([1_100_000]);
    expect(doc.assets[0]?.lines).toHaveLength(1);
    expect(() => setInvestmentLines(doc, isa.id, d("2026-03-31"), [{ name: "x", assetClass: "cash", units: "1e5", value: 1 }], later(4))).toThrow("units");
    expect(() => setInvestmentLines(doc, isa.id, d("2026-03-31"), [{ name: "x", assetClass: "cash", units: null, value: -1 }], later(4))).toThrow("isn't negative");
    expect(() => setInvestmentLines(doc, "asset_missing" as never, d("2026-03-31"), [], later(4))).toThrow("no longer exists");
    expect(() => setInvestmentLines(doc, isa.id, d("2026-03-31"), Array.from({ length: 501 }, () => ({ name: "x", assetClass: "cash" as const, units: null, value: 1 })), later(4))).toThrow("Up to 500");
    // Savings rates live on the asset.
    doc = setRates(doc, isa.id, [{ from: d("2026-01-01"), until: null, kind: "variable", annualRate: "4.1", source: "supplied", note: "" }], later(5));
    expect(doc.assets[0]?.rates[0]?.annualRate).toBe("4.1");
    expectValid(doc);
  });

  it("maps statement account types to holding types and access", () => {
    expect(holdingTypeForAccount("current")).toEqual({ side: "asset", type: "current" });
    expect(holdingTypeForAccount("savings")).toEqual({ side: "asset", type: "easy-access" });
    expect(holdingTypeForAccount("credit-card")).toEqual({ side: "debt", type: "credit-card" });
    expect(holdingTypeForAccount("mortgage")).toEqual({ side: "debt", type: "mortgage" });
    expect(holdingTypeForAccount("loan")).toEqual({ side: "debt", type: "personal-loan" });
    expect(holdingTypeForAccount("pension")).toEqual({ side: "asset", type: "pension" });
    expect(holdingTypeForAccount("investment")).toEqual({ side: "asset", type: "general-investment" });
    expect(holdingTypeForAccount("unknown")).toEqual({ side: "asset", type: "other-asset" });
    expect(defaultAccess("current")).toBe("instant");
    expect(defaultAccess("notice")).toBe("notice");
    expect(defaultAccess("fixed-term")).toBe("fixed-term");
    expect(defaultAccess("pension")).toBe("locked");
    expect(defaultAccess("property")).toBe("locked");
    expect(defaultAccess("other-asset")).toBe("unknown");
  });
});

describe("money set aside (§9.3 earmarks)", () => {
  it("is dated, can be released or used from a date, and is in force only between those dates", () => {
    const first = addEarmark(freshDoc(), { accountId: null, currency: "GBP" as never, amount: 100_000, purpose: " SYNTHETIC boiler fund ", kind: "goal", from: d("2026-02-01"), until: null }, T0);

    let doc = first.doc;

    const earmark = first.earmark;
    expect(earmark).toMatchObject({ purpose: "SYNTHETIC boiler fund", status: "active", statusDate: null });
    expect(earmarksAt(doc, d("2026-01-31"))).toHaveLength(0);
    expect(earmarksAt(doc, d("2026-02-01"))).toHaveLength(1);
    doc = setEarmarkStatus(doc, earmark.id, "fulfilled", d("2026-05-10"), later(1));
    expect(earmarksAt(doc, d("2026-05-09"))).toHaveLength(1);
    expect(earmarksAt(doc, d("2026-05-10"))).toHaveLength(0);
    expect(() => setEarmarkStatus(doc, earmark.id, "released", null, later(2))).toThrow("Choose the date");
    expect(() => setEarmarkStatus(doc, earmark.id, "released", d("2026-01-01"), later(2))).toThrow("before the money was set aside");
    expect(() => updateEarmark(doc, earmark.id, { accountId: null, currency: "GBP" as never, amount: 1, purpose: "x", kind: "goal", from: d("2026-06-01"), until: null }, later(2))).toThrow("released before that date");
    doc = setEarmarkStatus(doc, earmark.id, "active", null, later(3));
    expect(doc.earmarks[0]).toMatchObject({ status: "active", statusDate: null });
    doc = updateEarmark(doc, earmark.id, { accountId: null, currency: "GBP" as never, amount: 120_000, purpose: "SYNTHETIC boiler", kind: "obligation", from: d("2026-02-01"), until: d("2026-12-31") }, later(4));
    expect(doc.earmarks[0]).toMatchObject({ amount: 120_000, kind: "obligation" });
    expectValid(doc);
    doc = removeEarmark(doc, earmark.id, later(5));
    expect(doc.earmarks).toHaveLength(0);
    for (const fn of [() => removeEarmark(doc, earmark.id), () => setEarmarkStatus(doc, earmark.id, "active", null), () => updateEarmark(doc, earmark.id, { accountId: null, currency: "GBP" as never, amount: 1, purpose: "x", kind: "goal", from: d("2026-01-01"), until: null })]) expect(fn).toThrow(ChangeError);
  });

  it("rejects amounts, purposes and dates that don't make sense", () => {
    const doc = freshDoc();
    const base = { accountId: null, currency: "GBP" as never, amount: 100, purpose: "SYNTHETIC", kind: "reserve" as const, from: d("2026-02-01"), until: null };
    expect(() => addEarmark(doc, { ...base, amount: 0 })).toThrow("positive");
    expect(() => addEarmark(doc, { ...base, purpose: " " })).toThrow("what the money is set aside for");
    expect(() => addEarmark(doc, { ...base, purpose: "x".repeat(201) })).toThrow("200 characters");
    expect(() => addEarmark(doc, { ...base, purpose: "sort 12345678" })).toThrow("account or phone numbers");
    expect(() => addEarmark(doc, { ...base, until: d("2026-01-01") })).toThrow("release date");
    expect(() => addEarmark(doc, { ...base, accountId: "account_missing" as never })).toThrow("no longer exists");
  });
});

/** Four months of an ordinary household on the current account, plus a savings account, all reconciled. */
async function household(): Promise<WorkspaceDocument> {
  const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
  const current = monthlyStatements(lloyds, months.map((m) => ordinaryMonth(m)), "500.00");
  const saver = monthlyStatements(savings, months.map((m) => ({ month: m, rows: [{ date: `${m}-20`, description: "SYNTHETIC INTEREST", in: "10.00", type: "INT" }] })), "10000.00");
  let doc = (await importFiles(freshDoc(), [...current.map((s, i) => file(`c${i}.csv`, s)), ...saver.map((s, i) => file(`s${i}.csv`, s))])).doc;
  const mortgageRows = doc.transactions.filter((t) => t.description === "SYNTHETIC MORTGAGE CO").map((t) => t.id);
  doc = setKey(doc, mortgageRows, "mortgage-payment");
  return expectValid(doc);
}

const accountNamed = (doc: WorkspaceDocument, nickname: string) => must(doc.accounts.find((a) => a.nickname === nickname));

describe("the position on a date (§9.4)", () => {
  it("takes statement balances as printed, calculates between statements only when they cover every day, and never back-fills", async () => {
    const doc = await household();
    const current = accountNamed(doc, "SYNTHETIC Lloyds current");
    const item = (date: string) => must(positionAt(doc, d(date), ctx(doc)).items.find((i) => i.account?.id === current.id));
    // 500 + 3,000 − 1,610.99 = 1,889.01 at the end of January.
    expect(item("2026-01-31")).toMatchObject({ amount: 188_901, basis: "printed", verification: "Matches statement", valueDate: "2026-01-31", accessible: true });
    expect(item("2025-12-31")).toMatchObject({ amount: 50_000, basis: "printed", source: expect.stringContaining("Opening balance") });
    // 10 February: 1,889.01 − 900 − 400 − 10.99 = 578.02.
    expect(item("2026-02-10")).toMatchObject({ amount: 57_802, basis: "calculated", verification: "Calculated estimate", source: expect.stringContaining("3 posted transactions") });
    expect(item("2025-11-30")).toMatchObject({ amount: null, basis: "missing", note: expect.stringContaining("the first recorded value is on 2025-12-31") });
    const after = item("2026-05-20");
    expect(after).toMatchObject({ basis: "latest-known", valueDate: "2026-04-30", verification: "Earlier balance — not exact for this date" });
    expect(after.note).toContain("so this is the balance on 2026-04-30");
    const p = positionAt(doc, d("2025-11-30"), ctx(doc));
    expect(p.complete).toBe(false);
    expect(p.exclusions.map((e) => e.name)).toEqual(expect.arrayContaining([expect.stringContaining("SYNTHETIC")]));
    expect(p.netWorth).toBe(0);
  });

  it("works out the three cash measures: accessible, set aside and uncommitted (PRD example £25,000 − £10,000 − £5,000 − £3,000 = £7,000)", () => {
    let { doc } = addAsset(freshDoc(), asset({ nickname: "SYNTHETIC easy saver" }), value("2026-03-31", 2_500_000), T0);
    for (const [amount, purpose] of [[1_000_000, "SYNTHETIC emergency fund"], [500_000, "SYNTHETIC school fees"], [300_000, "SYNTHETIC tax bill"]] as const) {
      doc = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount, purpose, kind: "obligation", from: d("2026-03-01"), until: null }, T0).doc;
    }
    const cash = positionAt(doc, d("2026-03-31"), ctx(doc)).cash;
    expect(cash).toMatchObject({ accessible: 2_500_000, setAside: 1_800_000, uncommitted: 700_000, shortfall: null, missing: [] });
    // More set aside than held: a shortfall, never a negative "uncommitted".
    doc = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 1_000_000, purpose: "SYNTHETIC deposit", kind: "goal", from: d("2026-03-01"), until: null }, T0).doc;
    expect(positionAt(doc, d("2026-03-31"), ctx(doc)).cash).toMatchObject({ uncommitted: null, shortfall: 300_000 });
  });

  it("counts only money you can use now, and explains set-aside money it can't deduct", async () => {
    let doc = await household();
    const saver = accountNamed(doc, "SYNTHETIC Rainy day saver");
    const current = accountNamed(doc, "SYNTHETIC Lloyds current");
    // The saver's access isn't stated yet: counted, with a note.
    let p = positionAt(doc, d("2026-04-30"), ctx(doc));
    const saverItem = must(p.items.find((i) => i.account?.id === saver.id));
    expect(saverItem).toMatchObject({ accessible: true, note: expect.stringContaining("Access not stated") });
    // Give it 95 days' notice: no longer accessible cash.
    const linked = holdingForAccount(doc, saver.id, T0);
    expect(holdingForAccount(linked.doc, saver.id, T0).doc).toBe(linked.doc);
    doc = updateAsset(linked.doc, linked.holding.id as Id<"asset">, asset({ type: "notice", nickname: "SYNTHETIC Rainy day saver", provider: "Nationwide", accountId: saver.id, access: "notice", accessNote: "95 days" }), T0);
    doc = addEarmark(doc, { accountId: saver.id, currency: "GBP" as never, amount: 50_000, purpose: "SYNTHETIC car repair", kind: "reserve", from: d("2026-01-01"), until: null }, T0).doc;
    doc = addEarmark(doc, { accountId: current.id, currency: "GBP" as never, amount: 999_999_00, purpose: "SYNTHETIC too much", kind: "reserve", from: d("2026-01-01"), until: null }, T0).doc;
    doc = addEarmark(doc, { accountId: null, currency: "EUR" as never, amount: 10_000, purpose: "SYNTHETIC euro trip", kind: "goal", from: d("2026-01-01"), until: null }, T0).doc;
    p = positionAt(doc, d("2026-04-30"), ctx(doc));
    expect(p.items.find((i) => i.account?.id === saver.id)).toMatchObject({ accessible: false, group: "savings-restricted" });
    const uses = new Map(p.cash.earmarks.map((u) => [u.earmark.purpose, u]));
    expect(uses.get("SYNTHETIC car repair")).toMatchObject({ counted: false, reason: expect.stringContaining("isn't cash you can use now") });
    expect(uses.get("SYNTHETIC euro trip")).toMatchObject({ counted: false, reason: "No exchange rate from EUR to GBP" });
    expect(p.cash.notes).toEqual(expect.arrayContaining([expect.stringContaining("More is set aside in"), expect.stringContaining("no exchange rate to GBP")]));
    // Before the current account has any balance, money set aside in it can't be checked.
    const early = positionAt(doc, d("2025-11-30"), ctx(doc));
    expect(early.cash.missing).toEqual(["SYNTHETIC Lloyds current (Lloyds ••0001)"]);
    expect(early.cash.notes.at(-1)).toContain("Partial: no balance on this date");
  });

  it("estimates a mortgage balance from the lender's figure, the payments seen and the rate, and works out equity and loan-to-value", async () => {
    let doc = await household();
    const views = seriesViews(doc, d("2026-04-30"));
    const suggestions = instalmentSuggestions(doc, views);
    expect(suggestions[0]).toMatchObject({ amount: 90_000, paymentDay: 1, confidence: "high", evidence: expect.stringContaining("monthly payments to") });
    const series = decideSeries(doc, { ...draftOf(must(suggestions[0]).series), name: "SYNTHETIC mortgage payment" }, "confirmed", T0);
    doc = series.doc;
    const added = addPropertyWithMortgages(
      doc,
      {
        property: asset({ type: "property", nickname: "SYNTHETIC home", access: "locked" }),
        value: value("2026-01-10", 25_000_000, "valuer"),
        mortgages: [{ debt: debt({ terms: terms({ instalment: 90_000, paymentSeriesId: series.series.id, maturityDate: d("2045-01-01") }) }), balance: value("2026-01-01", 15_000_000, "lender") }],
      },
      T0,
    );
    doc = setRates(added.doc, must(added.mortgages[0]).id, [{ from: d("2025-01-01"), until: null, kind: "fixed", annualRate: "4.8", source: "supplied", note: "" }], T0);
    expect(instalmentSuggestions(doc, seriesViews(doc, d("2026-04-30")))).toHaveLength(0); // already linked
    expect(() => addDebt(doc, debt({ nickname: "SYNTHETIC second", terms: terms({ paymentSeriesId: series.series.id }) }), null, T0)).toThrow("One payment can't pay two debts");
    expectValid(doc);

    const context = ctx(doc, "2026-04-30");
    expect(context.payments?.get(must(added.mortgages[0]).id)).toMatchObject({ coverUntil: "2026-04-30", seen: expect.arrayContaining([{ date: "2026-02-01", amount: 90_000 }]) });
    const p = positionAt(doc, d("2026-04-30"), context);
    const mortgage = must(p.items.find((i) => i.liability?.id === must(added.mortgages[0]).id));
    // From the lender's £150,000 on 1 Jan: 0.4% interest a month, £900 paid on 1 Feb, 1 Mar and 1 Apr:
    // 149,700.00 → 149,398.80 → 149,096.40.
    expect(mortgage).toMatchObject({ basis: "estimate", amount: 14_909_640, verification: "Calculated estimate", valueDate: "2026-04-30" });
    const home = must(p.property[0]);
    expect(home.equity).toBe(25_000_000 - 14_909_640);
    expect(home.ltv).toBe("59.6%");
    expect(home.note).toContain("Property valued on 2026-01-10");
    expect(p.items.find((i) => i.asset?.id === added.property.id)?.note).toContain("carried forward, not a current market appraisal");
    expect(p.totalLiabilities).toBe(14_909_640);
    expect(p.netWorth).toBe(p.totalAssets - p.totalLiabilities);

    // Without a rate after the fix, the last lender figure is shown with the reason.
    const noRate = setRates(doc, must(added.mortgages[0]).id, [{ from: d("2025-01-01"), until: d("2026-02-28"), kind: "fixed", annualRate: "4.8", source: "supplied", note: "" }], T0);
    const stuck = must(positionAt(noRate, d("2026-04-30"), ctx(noRate, "2026-04-30")).items.find((i) => i.liability));
    expect(stuck).toMatchObject({ amount: 15_000_000, valueDate: "2026-01-01", note: expect.stringContaining("Showing the balance on 2026-01-01") });
  });

  it("can't confirm equity without a mortgage or a 'no mortgage' answer, and explains each gap", () => {
    const added = addPropertyWithMortgages(freshDoc(), { property: asset({ type: "property", nickname: "SYNTHETIC flat", access: "locked" }), value: value("2026-01-10", 20_000_000, "owner"), mortgages: [] }, T0);
    let doc = added.doc;
    const at = (date: string) => must(positionAt(doc, d(date), ctx(doc)).property[0]);
    expect(at("2026-02-01")).toMatchObject({ equity: null, note: expect.stringContaining("equity can't be confirmed") });
    expect(at("2026-01-01")).toMatchObject({ equity: null, note: "No value for the property on this date." });
    doc = setNoMortgage(doc, added.property.id, true, T0);
    expect(at("2026-02-01")).toMatchObject({ equity: 20_000_000, ltv: "0.0%", note: null });
    // A mortgage with no balance yet.
    doc = setNoMortgage(doc, added.property.id, false, T0);
    doc = addDebt(doc, debt({ propertyId: added.property.id }), null, T0).doc;
    expect(at("2026-02-01")).toMatchObject({ equity: null, note: "A mortgage on this property has no balance on this date." });
  });

  it("converts other currencies with a recorded rate, or leaves the holding out with the reason", () => {
    let doc = addAsset(freshDoc(), asset({ nickname: "SYNTHETIC cedi account", currency: "GHS" }), value("2026-03-01", 1_000_000), T0).doc;
    doc = addAsset(doc, asset({ nickname: "SYNTHETIC pension", type: "pension", access: "locked" }), value("2026-03-01", 5_000_000, "provider"), T0).doc;
    doc = addDebt(doc, debt({ nickname: "SYNTHETIC car loan", type: "car-finance", terms: null }), value("2026-03-01", 800_000, "lender"), T0).doc;
    doc = addAsset(doc, asset({ nickname: "SYNTHETIC old account", openedOn: d("2020-01-01"), closedOn: d("2025-01-01") }), value("2024-06-01", 1), T0).doc;
    doc = addAsset(doc, asset({ nickname: "SYNTHETIC elsewhere", inHousehold: false }), value("2026-03-01", 1), T0).doc;
    let p = positionAt(doc, d("2026-03-31"), ctx(doc));
    expect(p.items.map((i) => i.name)).toEqual(["SYNTHETIC cedi account", "SYNTHETIC pension", "SYNTHETIC car loan"]);
    expect(p.exclusions).toEqual([{ name: "SYNTHETIC cedi account", reason: "No exchange rate from GHS to GBP" }]);
    expect(p.items[0]?.note).toContain("No exchange rate from GHS to GBP");
    expect(p).toMatchObject({ totalAssets: 5_000_000, pensions: 5_000_000, totalLiabilities: 800_000, netWorth: 4_200_000, complete: false });
    expect(p.items[2]).toMatchObject({ group: "loans", verification: "From your lender, 2026-03-01" });
    expect(p.items[1]).toMatchObject({ verification: "From the provider, 2026-03-01", group: "pensions", accessible: false });
    doc = saveFxRate(doc, { from: "GHS", to: "GBP", rate: "0.05", date: "", note: "" }, T0).doc;
    p = positionAt(doc, d("2026-03-31"), ctx(doc));
    expect(p.items[0]?.converted).toBe(50_000);
    expect(p.complete).toBe(true);
    expect(p.cash.accessible).toBe(50_000);
    // Stale: a cash value older than 45 days is flagged, with its date shown.
    expect(positionAt(doc, d("2026-06-30"), ctx(doc)).items[0]).toMatchObject({ stale: true, valueDate: "2026-03-01" });
  });

  it("compares two dates like for like, and never counts a first recorded value as a gain", () => {
    const first = addAsset(freshDoc(), asset(), value("2026-01-01", 1_000_000), T0);

    let doc = first.doc;

    const saver = first.asset;
    doc = recordValue(doc, saver.id, value("2026-03-31", 1_200_000), T0).doc;
    const loan = addDebt(doc, debt({ nickname: "SYNTHETIC loan", type: "personal-loan", terms: null }), value("2026-01-01", 500_000, "lender"), T0);
    doc = recordValue(loan.doc, loan.liability.id, value("2026-03-31", 400_000, "lender"), T0).doc;
    let change = positionChange(doc, d("2026-01-02"), d("2026-03-31"), ctx(doc));
    expect(change).toMatchObject({ change: 300_000, reason: null, added: [], removed: [] });
    expect(change.likeForLike.change).toBe(300_000);
    expect(change.drivers).toEqual([{ label: "Cash and savings you can use", amount: 200_000 }, { label: "Loans paid down (or increased)", amount: 100_000 }]);

    doc = addAsset(doc, asset({ nickname: "SYNTHETIC new ISA", type: "stocks-isa" }), value("2026-03-01", 2_000_000), T0).doc;
    change = positionChange(doc, d("2026-01-02"), d("2026-03-31"), ctx(doc));
    expect(change).toMatchObject({ change: null, likeForLike: { change: 300_000 } });
    expect(change.reason).toContain("a first recorded value isn't a gain");
    expect(change.added).toEqual([]); // valued later, so present but excluded at the start
    expect(change.excluded).toEqual(["SYNTHETIC new ISA"]);
    expect(change.reason).toContain("Some holdings have no value on one of the dates");

    doc = addAsset(doc, asset({ nickname: "SYNTHETIC opened later", openedOn: d("2026-02-01") }), value("2026-02-01", 100), T0).doc;
    doc = addAsset(doc, asset({ nickname: "SYNTHETIC closed", closedOn: d("2026-02-01") }), value("2025-12-01", 100), T0).doc;
    change = positionChange(doc, d("2026-01-02"), d("2026-03-31"), ctx(doc));
    expect(change.added).toEqual(["SYNTHETIC opened later"]);
    expect(change.removed).toEqual(["SYNTHETIC closed"]);
    expect(change.reason).toContain("No longer held: SYNTHETIC closed");
  });
});
