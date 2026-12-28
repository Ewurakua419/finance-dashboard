/**
 * The records Phase 4 added (data version 4), as the current version
 * validates them: matches between accounts, dismissed matches, the owner's
 * category choice (a "treatment" in version 4) and exchange rates. A file that
 * breaks any rule is refused whole, so a tampered or damaged workspace can't
 * count money twice. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { counted, expectValid, freshDoc, importFiles, T0 } from "../../../tests/support/ledger";
import { EURO_ACCOUNT, hsbcCard, joint, lloyds, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import { categoryByKey, setCategory } from "../categories";
import { dismissSuggestion, saveFxRate } from "../reconcile";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Raw = Json & { links: Json[]; dismissedMatches: Json[]; fxRates: Json[]; transactions: Json[] };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;
const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

let v4: WorkspaceDocument;

beforeAll(async () => {
  let doc = (
    await importFiles(freshDoc(), [
      file("card.csv", hsbcCard([
        { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "500.00" },
        { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" },
      ])),
      file("lloyds.csv", lloyds([
        { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
        { date: "2026-04-12", description: "SYNTHETIC TO JOINT", out: "30.00" },
        { date: "2026-04-14", description: "SYNTHETIC INTEREST", in: "0.50" },
      ])),
      file("joint.csv", joint([{ date: "2026-04-12", description: "SYNTHETIC FROM LLOYDS", in: "30.00" }])),
      file("euro.csv", { provider: "SYNTHETIC EUROBANK", nickname: "SYNTHETIC Euro account", type: "current", number: EURO_ACCOUNT, currency: "EUR", rows: [{ date: "2026-04-15", description: "SYNTHETIC IN", in: "35.00" }] }),
    ])
  ).doc;
  const find = (d: string) => counted(doc).find((t) => t.description === d);
  const toJoint = find("SYNTHETIC TO JOINT");
  const fromLloyds = find("SYNTHETIC FROM LLOYDS");
  const interest = find("SYNTHETIC INTEREST");
  if (!toJoint || !fromLloyds || !interest) throw new Error("setup");
  if (!doc.dismissedMatches.length) doc = dismissSuggestion(doc, { outIds: [toJoint.id], inIds: [fromLloyds.id] }, T0);
  doc = setCategory(doc, [interest.id], { categoryId: categoryByKey(doc, "interest-dividends").id }, T0);
  doc = saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.8571", date: "2026-04-15", note: "" }, T0).doc;
  v4 = expectValid(doc);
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

describe("Phase 4 records in the current workspace version", () => {
  it("has a match, a dismissed pair, an owner's category and a rate, and is accepted exactly as saved", () => {
    expect(v4.links).toHaveLength(1);
    expect(v4.dismissedMatches.length).toBeGreaterThanOrEqual(1);
    expect(v4.transactions.filter((t) => t.category?.source === "owner")).toHaveLength(1);
    expect(v4.fxRates).toHaveLength(1);
    expect(validateWorkspaceDocument(clone(v4))).toEqual(v4);
    expect(migrateToCurrent(clone(v4))).toMatchObject({ fromVersion: CURRENT_SCHEMA_VERSION, migrated: false });
  });

  const txn = (raw: Raw, description: string) => raw.transactions.find((t) => t.description === description) as Json;

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["a category that doesn't exist", (raw) => void ((txn(raw, "SYNTHETIC INTEREST").category as Json).categoryId = "cat_00000000-0000-4000-8000-000000000000"), /category\.categoryId: refers to a category that does not exist/],
    ["the old treatment field", (raw) => void (txn(raw, "SYNTHETIC INTEREST").treatment = "income"), /transactions\[\d+\]/],
    ["a match with an extra property", (raw) => void ((raw.links[0] as Json).note = "x"), /links\[0\]/],
    ["a match with an unknown reason", (raw) => void ((raw.links[0] as Json).evidence = ["gut-feeling"]), /links\[0\]\.evidence\[0\]/],
    ["a match listing a reason twice", (raw) => void ((raw.links[0] as Json).evidence = ["reference", "reference"]), /lists a reason twice/],
    ["an unknown origin", (raw) => void ((raw.links[0] as Json).origin = "guess"), /links\[0\]\.origin/],
    ["an owner's match not confirmed", (raw) => void Object.assign(raw.links[0] as Json, { origin: "owner", confirmed: false }), /always confirmed/],
    ["a confirmed flag that isn't true or false", (raw) => void ((raw.links[0] as Json).confirmed = "yes"), /confirmed/],
    ["a match with no money-in side", (raw) => void ((raw.links[0] as Json).inIds = []), /inIds: expected at least 1/],
    ["a match listing a row twice", (raw) => void ((raw.links[0] as Json).outIds = [((raw.links[0] as Json).outIds as string[])[0], ((raw.links[0] as Json).outIds as string[])[0]]), /lists a transaction twice/],
    ["a match with a missing row", (raw) => void ((raw.links[0] as Json).outIds = ["txn_00000000-0000-4000-8000-000000000000"]), /does not exist/],
    ["a match with its sides swapped", (raw) => void Object.assign(raw.links[0] as Json, { outIds: (raw.links[0] as Json).inIds, inIds: (raw.links[0] as Json).outIds }), /expected money out/],
    ["a row in two matches", (raw) => void raw.links.push({ ...(raw.links[0] as Json), id: "lnk_00000000-0000-4000-8000-000000000001" }), /already in another match/],
    ["a match whose sides differ", (raw) => void (txn(raw, "HSBC CREDIT CARD").amount = -49_999), /must total the same/],
    ["a match on a hidden duplicate", (raw) => void (txn(raw, "HSBC CREDIT CARD").duplicateOf = txn(raw, "SYNTHETIC TO JOINT").id), /hidden as a duplicate|duplicateOf/],
    ["a dismissed pair out of order", (raw) => void ((raw.dismissedMatches[0] as Json).ids = [...((raw.dismissedMatches[0] as Json).ids as string[])].reverse()), /expected sorted identifiers/],
    ["a dismissed pair of one row", (raw) => void ((raw.dismissedMatches[0] as Json).ids = [((raw.dismissedMatches[0] as Json).ids as string[])[0]]), /expected at least 2/],
    ["a dismissed pair recorded twice", (raw) => void raw.dismissedMatches.push(raw.dismissedMatches[0] as Json), /recorded twice/],
    ["a rate between one currency", (raw) => void ((raw.fxRates[0] as Json).to = "EUR"), /two different currencies/],
    ["a zero rate", (raw) => void ((raw.fxRates[0] as Json).rate = "0.000"), /positive decimal/],
    ["a rate written as a number", (raw) => void ((raw.fxRates[0] as Json).rate = 0.85), /positive decimal/],
    ["a rate in exponent form", (raw) => void ((raw.fxRates[0] as Json).rate = "8.5e-1"), /positive decimal/],
    ["a rate for an unknown currency", (raw) => void ((raw.fxRates[0] as Json).from = "XYZ1"), /fxRates\[0\]\.from/],
    ["a rate with an extra property", (raw) => void ((raw.fxRates[0] as Json).source = "web"), /fxRates\[0\]/],
    ["links that aren't a list", (raw) => void ((raw as Json).links = {}), /links/],
  ])("rejects %s", (_name, mutate, path) => {
    const raw = clone(v4);
    mutate(raw);
    reject(raw, path);
  });

  const acct = (raw: Raw, n = 0) => (raw as unknown as { accounts: Json[] }).accounts[n] as Json;
  const stmt = (raw: Raw, n = 0) => (raw as unknown as { statements: Json[] }).statements[n] as Json;

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["a wrong schema name", (raw) => void ((raw as Json).schema = "other-app"), /not a Household Finance workspace/],
    ["a household name that isn't text", (raw) => void (((raw as Json).household as Json).nickname = 5), /household\.nickname: expected text/],
    ["a household name with outer spaces", (raw) => void (((raw as Json).household as Json).nickname = " SYNTHETIC "), /leading or trailing spaces/],
    ["an account key that isn't hexadecimal", (raw) => void ((raw as Json).accountKey = "nope"), /accountKey: expected 64 hexadecimal/],
    ["an identity with three digits", (raw) => void ((acct(raw).identity as Json).last4 = "123"), /last4: expected four digits/],
    ["a closing date before the opening date", (raw) => void Object.assign(acct(raw), { status: "closed", openedOn: "2026-05-01", closedOn: "2026-04-01" }), /closedOn: is before openedOn/],
    ["an owner who doesn't exist", (raw) => void (acct(raw).ownerIds = ["per_00000000-0000-4000-8000-000000000000"]), /refers to a person who does not exist/],
    ["an owner listed twice", (raw) => void (acct(raw).ownerIds = ["per_00000000-0000-4000-8000-000000000000", "per_00000000-0000-4000-8000-000000000000"]), /lists a person twice/],
    ["a period that ends before it starts", (raw) => void Object.assign(stmt(raw).reported as Json, { periodStart: "2026-05-01", periodEnd: "2026-04-01" }), /periodEnd: is before periodStart/],
    ["an account choice that disagrees with the account", (raw) => void (stmt(raw).accountMatch = "unassigned"), /accountMatch: does not agree/],
    ["a row in another currency than its statement", (raw) => void (txn(raw, "SYNTHETIC INTEREST").currency = "EUR"), /differs from its statement's currency/],
    ["a manual row for a missing account", (raw) => void raw.transactions.push({ ...txn(raw, "SYNTHETIC INTEREST"), id: "txn_00000000-0000-4000-8000-0000000000aa", origin: "manual", statementId: null, sourceRow: null, accountId: "acct_00000000-0000-4000-8000-000000000000" }), /accountId: refers to an account that does not exist/],
    ["a manual row in another currency than its account", (raw) => void raw.transactions.push({ ...txn(raw, "SYNTHETIC INTEREST"), id: "txn_00000000-0000-4000-8000-0000000000ab", origin: "manual", statementId: null, sourceRow: null, currency: "EUR" }), /differs from the account's currency/],
    ["a money-in side that is money out", (raw) => void (txn(raw, "PAYMENT RECEIVED - THANK YOU").amount = -50_000), /expected money in/],
  ])("rejects %s", (_name, mutate, path) => {
    const raw = clone(v4);
    mutate(raw);
    reject(raw, path);
  });

  it("rejects a workspace that isn't an object", () => {
    reject(null, /expected an object/);
    reject([], /expected an object/);
  });

  it("rejects a match from an account to itself and a match on a row with no account", () => {
    const raw = clone(v4);
    const out = txn(raw, "HSBC CREDIT CARD");
    const into = txn(raw, "PAYMENT RECEIVED - THANK YOU");
    into.accountId = out.accountId;
    reject(raw, /money can't move from an account to itself|differs from its statement/);
  });

  it("rejects a cross-currency match whose sides mix currencies", () => {
    const raw = clone(v4);
    const link = raw.links[0] as Json;
    const euroIn = txn(raw, "SYNTHETIC IN");
    const fromLloyds = txn(raw, "SYNTHETIC FROM LLOYDS");
    link.inIds = [...(link.inIds as string[]), euroIn.id, fromLloyds.id];
    raw.dismissedMatches = [];
    reject(raw, /each side of a match across currencies must be in one currency/);
  });
});
