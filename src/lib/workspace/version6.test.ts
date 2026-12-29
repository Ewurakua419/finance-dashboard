/**
 * Data version 6 (Phase 6): strict validation of spending-type tags, regular
 * payment decisions, payee tags and cash-flow settings, and the v5 → v6
 * upgrade. A file that breaks any rule is refused whole. SYNTHETIC data only.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { counted, expectValid, freshDoc, importFiles, T0 } from "../../../tests/support/ledger";
import { lloyds, templateStatement } from "../../../tests/synthetic/household";
import { decideSeries, saveTagRule, setCoverAccount, setEssentialMonthly, setSpendingType } from "../cashflow";
import { addEarmark } from "../holdings/earmarks";
import { builtInCategories } from "../categories/taxonomy";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV5ToV6, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
type Raw = Json & { transactions: Json[]; recurring: Json[]; spendingTypeRules: Json[]; cashflow: Json & { coverExcludedAccountIds: unknown[] } };
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Raw;

let v6: WorkspaceDocument;

beforeAll(async () => {
  let doc = (
    await importFiles(freshDoc(), [
      {
        name: "lloyds.csv",
        text: templateStatement(
          lloyds([
            { date: "2026-04-01", description: "SYNTHETIC GYM", out: "40.00", type: "DD" },
            { date: "2026-04-18", description: "SYNTHETIC SOFA SHOP", out: "900.00", type: "DEB" },
          ]),
        ),
      },
    ])
  ).doc;
  const account = doc.accounts[0];
  if (!account) throw new Error("no account");
  doc = setSpendingType(doc, counted(doc).filter((t) => t.description === "SYNTHETIC SOFA SHOP").map((t) => t.id), "exceptional", T0);
  doc = saveTagRule(doc, "SYNTHETIC GYM", "out", "routine", T0).doc;
  doc = decideSeries(doc, { payeeKey: "SYNTHETIC GYM", mergedKeys: ["SYNTHETIC LEISURE"], direction: "out", currency: "GBP", accountId: account.id, amountMin: 3000, amountMax: 5000, name: "Gym", frequency: "monthly", essential: false }, "confirmed", T0).doc;
  doc = setCoverAccount(doc, account.id, false, T0);
  doc = addEarmark(doc, { accountId: account.id, currency: "GBP", amount: 10_000, purpose: "SYNTHETIC", kind: "reserve", from: "2026-01-01" as never, until: null }, T0).doc;
  doc = setEssentialMonthly(doc, { currency: "GBP", amount: 150_000 }, T0);
  v6 = expectValid(doc);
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

const series = (raw: Raw) => raw.recurring[0] as Json;
const sofa = (raw: Raw) => raw.transactions.find((t) => t.description === "SYNTHETIC SOFA SHOP") as Json;

describe("version 6 workspace", () => {
  it("has a tag, a payee tag, a regular payment and cover settings, and is accepted exactly as saved", () => {
    // Version 6 content, held in the current version (7 adds holdings; see version7.test.ts).
    expect(v6.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(validateWorkspaceDocument(clone(v6))).toEqual(v6);
    expect(migrateToCurrent(clone(v6))).toMatchObject({ fromVersion: CURRENT_SCHEMA_VERSION, migrated: false });
  });

  it.each<[string, (raw: Raw) => void, RegExp]>([
    ["an unknown spending type", (raw) => void (sofa(raw).spendingType = "luxury"), /spendingType/],
    ["a row without a spending type field", (raw) => void delete sofa(raw).spendingType, /spendingType/],
    ["regular payments that aren't a list", (raw) => void ((raw as Json).recurring = {}), /recurring/],
    ["payee words in lower case", (raw) => void (series(raw).payeeKey = "synthetic gym"), /payee words in capitals/],
    ["payee words with double spaces", (raw) => void (series(raw).payeeKey = "SYNTHETIC  GYM"), /payee words in capitals/],
    ["a merged wording repeated", (raw) => void (series(raw).mergedKeys = ["SYNTHETIC GYM"]), /each payee wording appears once/],
    ["an upside-down amount range", (raw) => void Object.assign(series(raw), { amountMin: 6000, amountMax: 5000 }), /largest amount can't be below/],
    ["a zero amount bound", (raw) => void (series(raw).amountMin = 0), /amountMin/],
    ["an unknown state", (raw) => void (series(raw).state = "paused"), /state/],
    ["an unknown frequency", (raw) => void (series(raw).frequency = "daily"), /frequency/],
    ["an unknown direction", (raw) => void (series(raw).direction = "sideways"), /direction/],
    ["a regular payment for a missing account", (raw) => void (series(raw).accountId = "acct_00000000-0000-4000-8000-000000000000"), /recurring\[0\]\.accountId: refers to an account/],
    ["the same payments in two regular payments", (raw) => void raw.recurring.push({ ...series(raw), id: "rec_00000000-0000-4000-8000-000000000001", mergedKeys: [] }), /already in another regular payment/],
    ["a regular payment ID used twice", (raw) => void raw.recurring.push({ ...series(raw), payeeKey: "SYNTHETIC OTHER", mergedKeys: [] }), /duplicate identifier/],
    ["an empty name", (raw) => void (series(raw).name = ""), /name/],
    ["a payee tag recorded twice", (raw) => void raw.spendingTypeRules.push({ ...(raw.spendingTypeRules[0] as Json), id: "tag_00000000-0000-4000-8000-000000000001" }), /spendingTypeRules\[1\]: recorded twice/],
    ["a payee tag of an unknown type", (raw) => void ((raw.spendingTypeRules[0] as Json).type = "luxury"), /type/],
    ["a threshold of 0", (raw) => void (raw.cashflow.changeThresholdPercent = 0), /changeThresholdPercent/],
    ["a threshold over 100", (raw) => void (raw.cashflow.changeThresholdPercent = 101), /changeThresholdPercent/],
    ["an excluded account listed twice", (raw) => void raw.cashflow.coverExcludedAccountIds.push(raw.cashflow.coverExcludedAccountIds[0]), /listed twice/],
    ["an excluded account that doesn't exist", (raw) => void (raw.cashflow.coverExcludedAccountIds = ["acct_00000000-0000-4000-8000-000000000000"]), /coverExcludedAccountIds\[0\]: refers to an account/],
    ["an own monthly amount of zero", (raw) => void (raw.cashflow.essentialMonthly = { currency: "GBP", amount: 0 }), /essentialMonthly\.amount/],
    ["an own monthly amount in an unknown currency", (raw) => void (raw.cashflow.essentialMonthly = { currency: "XYZ", amount: 1 }), /essentialMonthly\.currency/],
    ["cash-flow settings with an extra field", (raw) => void (raw.cashflow.target = 1), /cashflow/],
    ["no cash-flow settings", (raw) => void delete (raw as Json).cashflow, /cashflow/],
  ])("rejects %s", (_name, mutate, path) => {
    const raw = clone(v6);
    mutate(raw);
    reject(raw, path);
  });
});

describe("migrating version 5 to version 6", () => {
  it("adds built-in categories that are new, no tags, no regular payments and default settings, and changes nothing else", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const categories = builtInCategories(at).filter((c) => c.key !== "debt-overpayment");
    const out = migrateV5ToV6({ schemaVersion: 5, createdAt: at, categories, transactions: [{ id: "txn_x", amount: -1 }] }) as Json & { categories: Json[]; transactions: Json[] };
    expect(out).toMatchObject({ schemaVersion: 6, recurring: [], spendingTypeRules: [], cashflow: { changeThresholdPercent: 10, coverExcludedAccountIds: [], coverReserves: [], essentialMonthly: null } });
    expect(out.categories).toHaveLength(categories.length + 1);
    expect(out.categories.slice(0, categories.length)).toEqual(categories);
    expect(out.categories.at(-1)).toMatchObject({ key: "debt-overpayment", group: "debt-principal", parentId: null, createdAt: at });
    expect(out.transactions).toEqual([{ id: "txn_x", amount: -1, spendingType: null }]);
  });

  it("keeps a subcategory's parent when a new built-in subcategory is added, and leaves odd values for the validator", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const all = builtInCategories(at);
    const withoutWater = all.filter((c) => c.key !== "water");
    const out = migrateV5ToV6({ schemaVersion: 5, createdAt: at, categories: withoutWater, transactions: [] }) as Json & { categories: Json[] };
    const bills = withoutWater.find((c) => c.key === "bills");
    expect(out.categories.find((c) => c.key === "water")).toMatchObject({ parentId: bills?.id });
    const odd = migrateV5ToV6({ schemaVersion: 5, categories: "nope", transactions: "nope" }) as Json;
    expect(odd).toMatchObject({ categories: "nope", transactions: "nope", schemaVersion: 6 });
  });

  it("opens a version 5 document through the upgrade", () => {
    const raw = clone(v6) as Json;
    const rest: Json = { ...raw };
    for (const key of ["recurring", "spendingTypeRules", "cashflow"]) delete rest[key];
    const v5 = { ...rest, schemaVersion: 5, transactions: (raw.transactions as Json[]).map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "spendingType"))), categories: (raw.categories as Json[]).filter((c) => c.key !== "debt-overpayment") };
    const { document, fromVersion, migrated } = migrateToCurrent(v5);
    expect({ fromVersion, migrated }).toEqual({ fromVersion: 5, migrated: true });
    const doc = validateWorkspaceDocument(document);
    expect(doc.recurring).toEqual([]);
    expect(doc.transactions.every((t) => t.spendingType === null)).toBe(true);
  });
});
