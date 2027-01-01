/**
 * Data version 7 (Phase 7): strict validation of assets, debts, loan terms,
 * dated values and corrections, and money set aside, and the v6 → v7
 * upgrade (reserves become money set aside). A file that breaks any rule is
 * refused whole. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, must, T0 } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, templateStatement } from "../../../tests/synthetic/household";
import { decideSeries } from "../cashflow";
import type { LocalDate } from "../dates";
import { addAsset, addDebt, addDebtEvent, addEarmark, addPropertyWithMortgages, correctValue, effectiveValuations, setEarmarkStatus, setInvestmentLines, setRates } from "../holdings";
import { newId } from "../ids";
import { addPerson } from "../ledger/people";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV6ToV7, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Raw = Json & { assets: Json[]; liabilities: (Json & { terms: Json | null })[]; valuations: Json[]; earmarks: Json[]; accounts: Json[] };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
const d = (s: string) => s as LocalDate;

let v7: WorkspaceDocument;

beforeAll(async () => {
  let doc = (
    await importFiles(freshDoc(), [
      { name: "lloyds.csv", text: templateStatement(lloyds([{ date: "2026-04-01", description: "SYNTHETIC MORTGAGE CO", out: "900.00", type: "DD" }])) },
      { name: "card.csv", text: templateStatement(hsbcCard([{ date: "2026-04-03", description: "TESCO STORES 9999", out: "20.00" }])) },
    ])
  ).doc;
  doc = addPerson(doc, { nickname: "SYNTHETIC Kofi", role: "adult" }, T0).doc;
  const current = must(doc.accounts.find((a) => a.type === "current"));
  const series = decideSeries(doc, { payeeKey: "SYNTHETIC MORTGAGE CO", direction: "out", currency: "GBP", accountId: current.id, amountMin: null, amountMax: null, name: "SYNTHETIC mortgage", frequency: "monthly", essential: true }, "confirmed", T0);
  doc = series.doc;
  const base = { provider: "", currency: "GBP", ownerIds: [must(doc.persons[0]).id], accountId: null, inHousehold: true, status: "active" as const, openedOn: null, closedOn: null };
  const isa = addAsset(doc, { ...base, type: "stocks-isa", nickname: "SYNTHETIC ISA", access: "instant", accessNote: "", allocation: [{ assetClass: "global-shares", percent: 100 }], noMortgage: false }, { date: d("2026-03-31"), amount: 1_000_000, source: "provider", note: "" }, T0);
  doc = setInvestmentLines(isa.doc, isa.asset.id, d("2026-04-30"), [{ name: "SYNTHETIC tracker", assetClass: "global-shares", units: "10.5", value: 1_050_000 }], T0);
  doc = correctValue(doc, must(effectiveValuations(doc, isa.asset.id)[0]).id, { date: d("2026-03-31"), amount: 990_000, source: "provider", note: "" }, T0).doc;
  doc = addAsset(doc, { ...base, accountId: current.id, type: "current", nickname: "SYNTHETIC current", access: "instant", accessNote: "", allocation: [], noMortgage: false }, null, T0).doc;
  const home = addPropertyWithMortgages(
    doc,
    {
      property: { ...base, type: "property", nickname: "SYNTHETIC home", access: "locked", accessNote: "", allocation: [], noMortgage: false },
      value: { date: d("2026-01-01"), amount: 30_000_000, source: "valuer", note: "" },
      mortgages: [{ debt: { ...base, type: "mortgage", nickname: "SYNTHETIC mortgage", terms: { repayment: "mixed", interestOnlyPart: 5_000_000, instalment: 90_000, paymentDay: 1, firstPaymentDate: d("2020-02-01"), maturityDate: d("2045-01-01"), interestMethod: "daily", overpaymentAllowance: "10", earlyRepaymentCharge: "2.5", earlyRepaymentUntil: d("2027-01-31"), paymentSeriesId: series.series.id } }, balance: { date: d("2026-01-01"), amount: 15_000_000, source: "lender", note: "" } }],
    },
    T0,
  );
  const mortgage = must(home.mortgages[0]).id;
  doc = setRates(home.doc, mortgage, [{ from: d("2022-02-01"), until: d("2027-01-31"), kind: "fixed", annualRate: "4.29", source: "supplied", note: "" }, { from: d("2027-02-01"), until: null, kind: "tracker", annualRate: null, source: "supplied", note: "" }], T0);
  doc = addDebtEvent(doc, mortgage, { date: d("2026-02-01"), kind: "payment-holiday", amount: null, note: "" }, T0);
  doc = addDebtEvent(doc, mortgage, { date: d("2026-03-05"), kind: "fee-added", amount: 99_900, note: "" }, T0);
  const card = must(doc.accounts.find((a) => a.type === "credit-card"));
  doc = addDebt(doc, { ...base, accountId: card.id, type: "credit-card", nickname: "SYNTHETIC card", propertyId: null, terms: null }, null, T0).doc;
  const e = addEarmark(doc, { accountId: current.id, currency: "GBP" as never, amount: 20_000, purpose: "SYNTHETIC repairs", kind: "obligation", from: d("2026-01-01"), until: d("2026-12-31") }, T0);
  doc = setEarmarkStatus(e.doc, e.earmark.id, "fulfilled", d("2026-04-10"), T0);
  doc = addEarmark(doc, { accountId: null, currency: "GBP" as never, amount: 30_000, purpose: "SYNTHETIC general", kind: "goal", from: d("2026-01-01"), until: null }, T0).doc;
  v7 = expectValid(doc);
});

const reject = (raw: unknown, path: RegExp) => {
  let error: unknown = null;
  try {
    validateWorkspaceDocument(raw);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(InvalidWorkspaceContentError);
  expect(String((error as Error).message)).toMatch(path);
};

const mortgageOf = (raw: Raw) => must(raw.liabilities.find((l) => l.type === "mortgage"));
const termsOf = (raw: Raw) => must(mortgageOf(raw).terms);
const isaOf = (raw: Raw) => must(raw.assets.find((a) => a.type === "stocks-isa"));
const propertyOf = (raw: Raw) => must(raw.assets.find((a) => a.type === "property"));

describe("version 7 workspace", () => {
  it("has assets, debts with terms, values with a correction, and money set aside, and is accepted exactly as saved", () => {
    expect(v7.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(7);
    expect(validateWorkspaceDocument(clone(v7))).toEqual(clone(v7));
    expect(v7.assets).toHaveLength(3);
    expect(v7.liabilities).toHaveLength(2);
    expect(v7.valuations.some((v) => v.corrects !== null)).toBe(true);
    expect(v7.earmarks.map((e) => e.status)).toEqual(["fulfilled", "active"]);
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["an unknown asset type", (r) => (isaOf(r).type = "crypto"), /assets\[\d\]\.type/],
    ["an unknown access", (r) => (isaOf(r).access = "soon"), /assets\[\d\]\.access/],
    ["a split not adding to 100", (r) => (isaOf(r).allocation = [{ assetClass: "cash", percent: 50 }]), /add up to 100/],
    ["a class twice in the split", (r) => (isaOf(r).allocation = [{ assetClass: "cash", percent: 50 }, { assetClass: "cash", percent: 50 }]), /appears twice/],
    ["odd units", (r) => (must((isaOf(r).lines as Json[])[0]).units = "1e3"), /units/],
    ["no mortgage on a non-property", (r) => (isaOf(r).noMortgage = true), /only a property/],
    ["closed before opened", (r) => Object.assign(isaOf(r), { openedOn: "2026-02-01", closedOn: "2026-01-01" }), /closedOn/],
    ["an owner who doesn't exist", (r) => (isaOf(r).ownerIds = [newId("person")]), /person who does not exist/],
    ["a link to a missing account", (r) => (must(r.assets.find((a) => a.type === "current")).accountId = newId("account")), /account that does not exist/],
    ["an account linked twice", (r) => (isaOf(r).accountId = must(r.assets.find((a) => a.type === "current")).accountId), /already linked|can't be this kind/],
    ["a card account as an asset", (r) => (isaOf(r).accountId = must(r.liabilities.find((l) => l.type === "credit-card")).accountId), /can't be this kind of holding|already linked/],
    ["a currency unlike the account's", (r) => (must(r.assets.find((a) => a.type === "current")).currency = "EUR"), /must match the linked account's currency/],
    ["overlapping rate periods", (r) => (must((termsOf(r).ratePeriods as Json[])[0]).until = null), /rate periods overlap/],
    ["a rate period ending before it starts", (r) => (must((termsOf(r).ratePeriods as Json[])[0]).until = "2021-01-01"), /before the start of the period/],
    ["a rate that isn't a percentage", (r) => (must((termsOf(r).ratePeriods as Json[])[0]).annualRate = "4.2.9"), /annualRate/],
    ["a part-and-part loan without its interest-only part", (r) => (termsOf(r).interestOnlyPart = null), /interestOnlyPart/],
    ["an end date before the first payment", (r) => (termsOf(r).maturityDate = "2019-01-01"), /before the first payment/],
    ["a payment holiday with an amount", (r) => (must((termsOf(r).events as Json[]).find((e) => e.kind === "payment-holiday")).amount = 100), /payment holiday has no amount/],
    ["a fee without an amount", (r) => (must((termsOf(r).events as Json[]).find((e) => e.kind === "fee-added")).amount = null), /needs an amount/],
    ["a missing regular payment", (r) => (termsOf(r).paymentSeriesId = newId("recurring")), /regular payment that does not exist/],
    ["a mortgage on a missing property", (r) => (mortgageOf(r).propertyId = newId("asset")), /property that does not exist/],
    ["a mortgage on a non-property", (r) => (mortgageOf(r).propertyId = isaOf(r).id), /only be secured on a property/],
    ["a mortgage on a property marked mortgage-free", (r) => (propertyOf(r).noMortgage = true), /marked as having no mortgage/],
    ["a negative value", (r) => (must(r.valuations[0]).amount = -1), /valuations\[0\]\.amount/],
    ["a value of nothing", (r) => (must(r.valuations[0]).holdingId = newId("asset")), /asset or debt that does not exist/],
    ["a correction of another holding", (r) => (must(r.valuations.find((v) => v.corrects !== null)).corrects = must(r.valuations.find((v) => v.holdingId === propertyOf(r).id)).id), /different holding/],
    ["a correction of nothing", (r) => (must(r.valuations.find((v) => v.corrects !== null)).corrects = newId("valuation")), /observation that does not exist/],
    ["a value correcting itself", (r) => { const v = must(r.valuations.find((x) => x.corrects !== null)); v.corrects = v.id; }, /correct itself|already corrected/],
    ["a value corrected twice", (r) => { const c = must(r.valuations.find((x) => x.corrects !== null)); r.valuations.push({ ...c, id: newId("valuation") }); }, /already corrected/],
    ["money set aside with a status date while active", (r) => (must(r.earmarks[1]).statusDate = "2026-05-01"), /statusDate/],
    ["money set aside released before it was set aside", (r) => (must(r.earmarks[0]).statusDate = "2025-01-01"), /statusDate/],
    ["money set aside with a release before its start", (r) => (must(r.earmarks[0]).until = "2025-01-01"), /until/],
    ["money set aside with an account number in its purpose", (r) => (must(r.earmarks[1]).purpose = "acct 12345678"), /account or phone numbers/],
    ["money set aside in a missing account", (r) => (must(r.earmarks[0]).accountId = newId("account")), /account that does not exist/],
    ["money set aside in another currency than its account", (r) => (must(r.earmarks[0]).currency = "EUR"), /must match the account's currency/],
    ["money set aside of nothing", (r) => (must(r.earmarks[1]).amount = 0), /earmarks\[1\]\.amount/],
  ])("refuses %s", (_name, mutate, path) => {
    const raw = clone(v7);
    mutate(raw);
    reject(raw, path);
  });

  it("refuses a regular payment paying two debts and a correction loop", () => {
    const raw = clone(v7);
    const card = must(raw.liabilities.find((l) => l.type === "credit-card"));
    card.terms = { ...termsOf(raw), ratePeriods: [], events: [] };
    reject(raw, /one regular payment can't pay two debts/);
    const loop = clone(v7);
    const ids = loop.valuations.filter((v) => v.holdingId === isaOf(loop).id);
    const [a, b] = [must(ids[0]), must(ids[1])];
    a.corrects = b.id;
    b.corrects = a.id;
    reject(loop, /loop|already corrected|different holding/);
  });
});

describe("migrating version 6 to version 7", () => {
  const v6 = (reserves: unknown[]) => ({ schemaVersion: 6, createdAt: "2026-05-04T08:00:00.000Z", cashflow: { changeThresholdPercent: 10, coverExcludedAccountIds: [], essentialMonthly: null, coverReserves: reserves } });

  it("turns each reserve into money set aside from the workspace's creation date, and adds empty holdings", () => {
    const out = migrateV6ToV7(v6([{ id: "rsv_11111111-1111-4111-8111-111111111111", accountId: "account_x", currency: "GBP", amount: 5000, note: "SYNTHETIC roof" }, { id: "rsv_22222222-2222-4222-8222-222222222222", accountId: null, currency: "GBP", amount: 100, note: "" }]));
    expect(out.cashflow).toEqual({ changeThresholdPercent: 10, coverExcludedAccountIds: [], essentialMonthly: null });
    expect(out.earmarks).toEqual([
      { id: "ear_11111111-1111-4111-8111-111111111111", accountId: "account_x", currency: "GBP", amount: 5000, purpose: "SYNTHETIC roof", kind: "reserve", from: "2026-05-04", until: null, status: "active", statusDate: null, createdAt: "2026-05-04T08:00:00.000Z" },
      expect.objectContaining({ id: "ear_22222222-2222-4222-8222-222222222222", purpose: "Money set aside", accountId: null }),
    ]);
    expect([out.assets, out.liabilities, out.valuations]).toEqual([[], [], []]);
    expect(out.schemaVersion).toBe(7);
  });

  it("leaves odd values for the validator, and opens a version 6 document through the upgrade", () => {
    expect(migrateV6ToV7(v6(["junk"])).earmarks).toEqual(["junk"]);
    expect(migrateV6ToV7({ schemaVersion: 6, cashflow: "odd" }).earmarks).toEqual([]);
    const back = clone(v7) as Json;
    back.schemaVersion = 6;
    back.cashflow = { ...(back.cashflow as Json), coverReserves: [] };
    delete back.assets;
    delete back.liabilities;
    delete back.valuations;
    delete back.earmarks;
    const migrated = migrateToCurrent(back);
    expect(migrated).toMatchObject({ fromVersion: 6, migrated: true });
    expect(validateWorkspaceDocument(migrated.document)).toMatchObject({ schemaVersion: CURRENT_SCHEMA_VERSION, assets: [], earmarks: [] });
  });
});
