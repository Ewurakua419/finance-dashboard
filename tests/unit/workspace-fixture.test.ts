/**
 * Format-compatibility regression (PRD §2.3): synthetic workspaces written by
 * earlier builds are committed under tests/fixtures. Every future build must
 * still open them with the production key settings, so a change to the
 * cipher, header, schema or migrations can never strand existing files.
 *
 *  - workspace-v1.hfw: data version 1 (Phase 1 format). FROZEN. It must open
 *    through the v1 → v2 → v3 migrations.
 *  - workspace-v2.hfw: data version 2 (Phase 2), with synthetic people,
 *    accounts, an imported CSV statement and a manual transaction. FROZEN
 *    since Phase 3 (current builds write version 3). It must open through the
 *    v2 → v3 migration with every record intact.
 *  - workspace-v3.hfw: data version 3 (Phase 3): the v2 content plus an
 *    imported PDF statement read through a saved PDF layout, and an account
 *    that remembers a second identity. FROZEN since Phase 4. It must open
 *    through the v3 → v4 migration.
 *  - workspace-v4.hfw: data version 4 (Phase 4): the v3 content plus a card
 *    statement and its repayment from the current account matched and
 *    confirmed, an owner's choice of how a row counts, a match the owner
 *    said was wrong, and an exchange rate. FROZEN since Phase 5. It must
 *    open through the v4 → v5 migration, the owner's choice becoming an
 *    owner category.
 *  - workspace-v5.hfw: data version 5 (Phase 5): the Phase 4 content plus a
 *    custom category, a beneficiary, an owner category with a note, a rule
 *    applied to history and future, a split row, an accepted suggestion and
 *    a monthly amount. FROZEN since Phase 6. It must open through the v5 → v6
 *    migration with every record intact and the new built-in category added.
 *  - workspace-v6.hfw: data version 6 (Phase 6): the Phase 5 content built
 *    with this build, plus a confirmed regular payment marked essential (with
 *    a merged payee wording and an amount range), a stopped one, a row tagged
 *    exceptional, a payee tag, an account left out of essential cover, a
 *    reserve, an own monthly essential amount and a change threshold. FROZEN
 *    since Phase 7. It must open through the v6 → v7 migration, its reserve
 *    becoming an earmark (money set aside).
 *  - workspace-v7.hfw: data version 7 (Phase 7): the Phase 6 content built
 *    with this build, plus a person-owned Stocks & Shares ISA with an
 *    optional investment split and a corrected value, the current account's
 *    details (access), a property with a part-and-part mortgage (dated rate
 *    periods, a payment holiday, a fee added, a linked regular payment), a
 *    credit-card debt, and money set aside (one used for its purpose).
 *    FROZEN since Phase 8. It must open through the v7 → v8 migration with
 *    empty planning records and the default planning assumptions.
 *  - workspace-v8.hfw: data version 8 (Phase 8): the Phase 7 content built
 *    with this build, plus household inflation with a later change, the
 *    forecast basis and normal-month choice, a child linked to a beneficiary,
 *    an education goal with planned saving and termly milestones, a household
 *    goal, an unlinked milestone, money set aside shared between two goals,
 *    and planned items (one ending a regular payment).
 *    FROZEN since Phase 9. It must open through the v8 → v9 migration with no
 *    scenarios, packs, decisions or kept plans.
 *  - workspace-v9.hfw: data version 9 (Phase 9): the Phase 8 content built
 *    with this build, plus an imported assumption pack (switched on), a
 *    scenario started from it with two versions, an archived one, a decision
 *    record, and a scenario adopted into the plan with the old plan kept.
 *    FROZEN since Phase 10. It must open through the v9 → v10 migration with
 *    no jobs, pensions, retirement plan or tax figures of its own, and its
 *    saved results saying they have no pay or retirement figures.
 *  - workspace-v10.hfw: data version 10 (Phase 10): the Phase 9 content built
 *    with this build, plus two jobs (one linked to the salary in the
 *    statements, paying into a pension in Assets & debts), tax details for
 *    two people, a pension pot, a final salary pension, a retirement plan,
 *    the owner's own figures for a tax year, and a scenario with every kind
 *    of pay and retirement change. FROZEN since data version 11. It must open
 *    through the v10 → v11 migration, its display matching the computer.
 *  - workspace-v11.hfw: data version 11: the version 10 content built with
 *    this build, with the display set to light.
 *    CURRENT. To regenerate it (only when deliberately starting a new fixture
 *    generation, never to "fix" a failing test):
 *      UPDATE_WORKSPACE_FIXTURE=1 npx vitest run tests/unit/workspace-fixture.test.ts
 *
 * Every fixture is SYNTHETIC: no real household data.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toBytes, utf8Encode } from "@/lib/bytes";
import type { LocalDate } from "@/lib/dates";
import {
  KDF_ITERATIONS,
  decryptWithPassphrase,
  deriveMasterKey,
  encryptWorkspace,
  newKdfParams,
  parseHeader,
} from "@/lib/crypto/workspace-cipher";
import { accountIdentity, addAccount, addManualTransaction, addPerson, identityFor, importStatements, readStatementFile } from "@/lib/ledger";
import { addBeneficiary, addCategory, categoryByKey, draftFromTransaction, saveRule, setBudget, setCategory, splitTransaction } from "@/lib/categories";
import { confirmMatches, dismissSuggestion, saveFxRate } from "@/lib/reconcile";
import { decideSeries, saveTagRule, setChangeThreshold, setCoverAccount, setEssentialMonthly, setSpendingType } from "@/lib/cashflow";
import { addAsset, addDebtEvent, addEarmark, addPropertyWithMortgages, correctValue, effectiveValuations, holdingForAccount, setEarmarkStatus, setRates } from "@/lib/holdings";
import { addPlannedItem, addMilestone, createGuidedPlan, addGoal, setAllocation, setPlanningSettings } from "@/lib/planning";
import { savePdfLayout } from "@/lib/pdf";
import { saveRetirementPlan } from "@/lib/retirement";
import { addDecision, adoptScenario, importPack, packChanges, PACK_COLUMNS, readPack, saveScenario, scenarioContext, setPackEnabled, setScenarioStatus } from "@/lib/scenarios";
import { CURRENT_SCHEMA_VERSION, createWorkspaceDocument, decodeDocument, encodeDocument, setAutoLockMinutes, setDisplayMode, type WorkspaceDocument } from "@/lib/workspace";
import { addJob, addPensionIncome, EMPTY_PROFILE, exportTaxYearCsv, importTaxYear, readTaxYear, savePensionPot, saveTaxProfile } from "@/lib/tax";
import { layoutFromPreview, nodePdfReader } from "../support/pdf";
import { statement } from "../synthetic/csv-statements";
import { foreignHeadingPdf } from "../synthetic/pdf-statements";

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
/** Synthetic passphrases for the synthetic fixtures. Not secrets. */
const V1_PASSPHRASE = "SYNTHETIC fixture passphrase v1";
const V2_PASSPHRASE = "SYNTHETIC fixture passphrase v2";
const V3_PASSPHRASE = "SYNTHETIC fixture passphrase v3";
const V4_PASSPHRASE = "SYNTHETIC fixture passphrase v4";
const V5_PASSPHRASE = "SYNTHETIC fixture passphrase v5";
const V6_PASSPHRASE = "SYNTHETIC fixture passphrase v6";
const V7_PASSPHRASE = "SYNTHETIC fixture passphrase v7";
const V8_PASSPHRASE = "SYNTHETIC fixture passphrase v8";
const V9_PASSPHRASE = "SYNTHETIC fixture passphrase v9";
const V10_PASSPHRASE = "SYNTHETIC fixture passphrase v10";
const V11_PASSPHRASE = "SYNTHETIC fixture passphrase v11";

async function open(name: string, passphrase: string) {
  const bytes = toBytes(await readFile(fixture(name)));
  const header = parseHeader(bytes, { minIterations: KDF_ITERATIONS });
  const { plaintext } = await decryptWithPassphrase(bytes, passphrase, { minIterations: KDF_ITERATIONS });
  return { header, decoded: decodeDocument(plaintext) };
}

describe("committed v1 workspace fixture (frozen)", () => {
  it("exists and has a v1 header with production key settings", async () => {
    expect(existsSync(fixture("workspace-v1.hfw"))).toBe(true);
    const { header } = await open("workspace-v1.hfw", V1_PASSPHRASE);
    expect(header.formatVersion).toBe(1);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v1 → v2 → v3 upgrades with its synthetic content unchanged", async () => {
    const { decoded } = await open("workspace-v1.hfw", V1_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 1, migrated: true });
    const doc = decoded.document;
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(doc.pdfLayouts).toEqual([]);
    expect(doc.household.id).toMatch(/^hh_/);
    expect(doc.household.nickname).toBe("SYNTHETIC Fixture household (v1)");
    expect(doc.household.createdAt).toBe("2026-12-26T09:00:00.000Z");
    expect(doc.settings).toEqual({ autoLockMinutes: 15, importMode: "automatic", display: "system" });
    expect(doc.audit.map(({ at, action }) => ({ at, action }))).toEqual([
      { at: "2026-12-26T09:00:00.000Z", action: "workspace.created" },
      { at: "2026-12-26T09:05:00.000Z", action: "household.updated" },
      { at: "2026-12-26T09:06:00.000Z", action: "settings.changed" },
    ]);
    expect(doc.accounts).toEqual([]);
    expect(doc.transactions).toEqual([]);
  });
});

const T0 = new Date("2026-12-26T10:00:00.000Z");
const V2_STATEMENT_CSV = [
  "Bank or provider,Account nickname,Account type,Currency,Account or card number,Statement start date,Statement end date,Statement issue date,Opening balance,Closing balance,Total money in,Total money out,Transaction date,Posting date,Description,Money in,Money out,Running balance,Type code,Reference,Page",
  "SYNTHETIC BANK A,SYNTHETIC Joint current,current,GBP,99990001,01/03/2026,31/03/2026,01/04/2026,1000.00,1950.50,1500.00,549.50,02/03/2026,,SYNTHETIC EMPLOYER PAYROLL,1500.00,,2500.00,CR,,1",
  ",,,,,,,,,,,,05/03/2026,06/03/2026,SYNTHETIC GROCER 01,,49.50,2450.50,DEB,,1",
  ",,,,,,,,,,,,20/03/2026,,SYNTHETIC ENERGY LTD,,500.00,1950.50,DD,,2",
].join("\r\n");

/** The Phase 2 content: people, an imported CSV statement, a manual account and transaction. */
async function buildBaseDocument() {
  let doc = createWorkspaceDocument("SYNTHETIC Fixture household (v2)", T0);
  doc = setAutoLockMinutes(doc, 20, T0);
  const a = addPerson(doc, { nickname: "SYNTHETIC Adult A", role: "adult" }, T0);
  const b = addPerson(a.doc, { nickname: "SYNTHETIC Adult B", role: "adult" }, T0);
  doc = b.doc;
  const read = await readStatementFile(doc, "SYNTHETIC-statement-2026-03.csv", utf8Encode(V2_STATEMENT_CSV));
  if (read.outcome.kind !== "parsed") throw new Error(`fixture statement did not parse: ${read.outcome.kind}`);
  const imported = importStatements(
    doc,
    [{ fileName: read.fileName, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: null }],
    T0,
  );
  doc = imported.doc;
  const savings = addAccount(
    doc,
    {
      nickname: "SYNTHETIC Savings",
      provider: "SYNTHETIC BANK B",
      type: "savings",
      currency: "GBP",
      ownerIds: [a.person.id],
      inHousehold: true,
      status: "active",
      openedOn: "2025-01-01" as LocalDate,
      closedOn: null,
      identity: await accountIdentity(doc.accountKey, "99990002"),
    },
    T0,
  );
  const manual = { accountId: savings.account.id, date: "2026-03-15", description: "SYNTHETIC transfer in", direction: "in" as const, amount: "250.00" };
  return addManualTransaction(savings.doc, manual, T0).doc;
}

describe("committed v2 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v2.hfw"))).toBe(true);
    const { header } = await open("workspace-v2.hfw", V2_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v2 → v3 upgrade with its synthetic records intact", async () => {
    const { decoded } = await open("workspace-v2.hfw", V2_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 2, migrated: true });
    const doc = decoded.document;
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    // Version 3 additions start empty: nothing is invented for old records.
    expect(doc.pdfLayouts).toEqual([]);
    expect(doc.accounts.map((a) => a.identityAliases)).toEqual([[], []]);
    expect(doc.statements[0]).toMatchObject({ identity: null, fields: [], pdf: null, expectedRepayment: null });
    expect(doc.household.nickname).toBe("SYNTHETIC Fixture household (v2)");
    expect(doc.persons.map((p) => p.nickname)).toEqual(["SYNTHETIC Adult A", "SYNTHETIC Adult B"]);
    expect(doc.accounts.map((a) => [a.nickname, a.type, a.identity?.last4, a.origin])).toEqual([
      ["SYNTHETIC Joint current", "current", "0001", "import"],
      ["SYNTHETIC Savings", "savings", "0002", "manual"],
    ]);
    expect(doc.statements).toHaveLength(1);
    expect(doc.statements[0]).toMatchObject({
      fileName: "SYNTHETIC-statement-2026-03.csv",
      format: "csv-template",
      accountMatch: "created-from-number",
      reported: { openingBalance: 100000, closingBalance: 195050, moneyIn: 150000, moneyOut: 54950, periodStart: "2026-03-01", periodEnd: "2026-03-31" },
    });
    expect(doc.transactions.map((t) => [t.date, t.amount, t.origin, t.description])).toEqual([
      ["2026-03-02", 150000, "import", "SYNTHETIC EMPLOYER PAYROLL"],
      ["2026-03-05", -4950, "import", "SYNTHETIC GROCER 01"],
      ["2026-03-20", -50000, "import", "SYNTHETIC ENERGY LTD"],
      ["2026-03-15", 25000, "manual", "SYNTHETIC transfer in"],
    ]);
    // The full account numbers are not anywhere in the stored document.
    const json = JSON.stringify(doc);
    expect(json).not.toContain("99990001");
    expect(json).not.toContain("99990002");
  });
});

/** Phase 3 additions on top of the Phase 2 content. */
async function buildV3Document() {
  let doc = await buildBaseDocument();
  const s = statement({ seed: 404, transactionCount: 6 });
  const bytes = foreignHeadingPdf(s, "99993517");
  const first = await readStatementFile(doc, "SYNTHETIC-kredit-2026.pdf", bytes, { pdfReader: nodePdfReader });
  if (first.outcome.kind !== "needs-pdf-layout") throw new Error(`expected the layout screen, got ${first.outcome.kind}`);
  const layout = layoutFromPreview(first.outcome.preview, { name: "SYNTHETIC Kreditbank" }, T0);
  doc = savePdfLayout(doc, layout, T0);
  const read = await readStatementFile(doc, first.fileName, bytes, { pdfPages: first.outcome.pdf.pages, pdfLayout: layout });
  if (read.outcome.kind !== "parsed") throw new Error(`fixture PDF did not parse: ${read.outcome.kind}`);
  const parsed = read.outcome.parsed;
  // The owner files it under the savings account, which then remembers ••3517.
  const savings = doc.accounts.find((a) => a.nickname === "SYNTHETIC Savings");
  if (!savings) throw new Error("fixture setup failed");
  return importStatements(doc, [{ fileName: read.fileName, sha256: read.sha256, parsed, identity: await identityFor(doc, parsed), chosenAccountId: savings.id }], T0).doc;
}

describe("committed v3 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v3.hfw"))).toBe(true);
    const { header } = await open("workspace-v3.hfw", V3_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("still opens with this build with its PDF statement, saved layout and remembered identity intact", async () => {
    const { decoded } = await open("workspace-v3.hfw", V3_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 3, migrated: true });
    const doc = decoded.document;
    // Later additions start empty: no category is invented and nothing is matched during the upgrade.
    expect(doc.links).toEqual([]);
    expect(doc.dismissedMatches).toEqual([]);
    expect(doc.fxRates).toEqual([]);
    expect(doc.transactions.every((t) => t.category === null && t.suggestion === null && t.splits === null)).toBe(true);
    expect(doc.rules).toEqual([]);
    expect(doc.pdfLayouts).toHaveLength(1);
    const layout = doc.pdfLayouts[0];
    expect(layout).toMatchObject({ name: "SYNTHETIC Kreditbank", kind: "deposit", decimalSeparator: "." });
    expect(layout?.headerSignature).toContain("buchungstag");
    expect(layout?.columns.map((c) => c.role)).toEqual(["date", "description", "amount", "balance"]);

    const savings = doc.accounts.find((a) => a.nickname === "SYNTHETIC Savings");
    expect(savings?.identityAliases.map((a) => a.last4)).toEqual(["3517"]);
    const pdfStatement = doc.statements.find((st) => st.format === "pdf");
    expect(pdfStatement).toMatchObject({
      fileName: "SYNTHETIC-kredit-2026.pdf",
      layoutId: layout?.id,
      accountId: savings?.id,
      accountMatch: "chosen",
      pdf: { pages: 1, ocrPages: 0, ocrConfidence: null, kind: "deposit", maskedNumber: "••3517" },
    });
    expect(pdfStatement?.identity?.last4).toBe("3517");
    expect(doc.transactions.filter((t) => t.statementId === pdfStatement?.id)).toHaveLength(6);
    expect(JSON.stringify(doc)).not.toContain("99993517");
  });
});

const V4_CARD_CSV = [
  "Bank or provider,Account nickname,Account type,Currency,Account or card number,Statement start date,Statement end date,Statement issue date,Opening balance,Closing balance,Total money in,Total money out,Transaction date,Posting date,Description,Money in,Money out,Running balance,Type code,Reference,Page",
  "SYNTHETIC CARD CO,SYNTHETIC Card,credit card,GBP,99994321,01/03/2026,31/03/2026,,,,,,04/03/2026,,SYNTHETIC BOOKSHOP,,120.00,,,,1",
  ",,,,,,,,,,,,28/03/2026,,PAYMENT RECEIVED - THANK YOU,120.00,,,,,1",
].join("\r\n");
const V4_CURRENT_CSV = [
  "Bank or provider,Account nickname,Account type,Currency,Account or card number,Statement start date,Statement end date,Statement issue date,Opening balance,Closing balance,Total money in,Total money out,Transaction date,Posting date,Description,Money in,Money out,Running balance,Type code,Reference,Page",
  "SYNTHETIC BANK A,SYNTHETIC Joint current,current,GBP,99990001,01/04/2026,30/04/2026,,,,,,26/03/2026,,SYNTHETIC CARD CO PAYMENT,,120.00,,DD,,1",
  ",,,,,,,,,,,,02/04/2026,,SYNTHETIC INTEREST,1.25,,,,,1",
  ",,,,,,,,,,,,10/04/2026,,SYNTHETIC TO SAVINGS,,40.00,,,,1",
].join("\r\n");

/** Phase 4 additions on top of the Phase 3 content (built with this build, so in the current version). */
async function buildV4Document() {
  let doc = await buildV3Document();
  const requests = [];
  for (const [name, text] of [["SYNTHETIC-card-2026-03.csv", V4_CARD_CSV], ["SYNTHETIC-current-2026-04.csv", V4_CURRENT_CSV]] as const) {
    const read = await readStatementFile(doc, name, utf8Encode(text));
    if (read.outcome.kind !== "parsed") throw new Error(`fixture statement did not parse: ${read.outcome.kind}`);
    requests.push({ fileName: read.fileName, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: null });
  }
  doc = importStatements(doc, requests, T0).doc;
  doc = confirmMatches(doc, doc.links.map((l) => l.id), T0);
  const interest = doc.transactions.find((t) => t.description === "SYNTHETIC INTEREST");
  const toSavings = doc.transactions.find((t) => t.description === "SYNTHETIC TO SAVINGS");
  const savingsIn = doc.transactions.find((t) => t.description === "SYNTHETIC transfer in");
  if (!interest || !toSavings || !savingsIn) throw new Error("fixture setup failed");
  doc = setCategory(doc, [interest.id], { categoryId: categoryByKey(doc, "other-income").id }, T0);
  doc = dismissSuggestion(doc, { outIds: [toSavings.id], inIds: [savingsIn.id] }, T0);
  return saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.85", date: "2026-03-31", note: "SYNTHETIC rate" }, T0).doc;
}

describe("committed v4 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v4.hfw"))).toBe(true);
    const { header } = await open("workspace-v4.hfw", V4_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v4 → v5 upgrade with its matches, choices and exchange rate intact", async () => {
    const { decoded } = await open("workspace-v4.hfw", V4_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 4, migrated: true });
    const doc = decoded.document;
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const byId = new Map(doc.transactions.map((t) => [t.id as string, t]));
    expect(doc.links).toHaveLength(1);
    const link = doc.links[0];
    expect(link).toMatchObject({ origin: "automatic", confirmed: true });
    expect(link?.outIds.map((id) => byId.get(id)?.description)).toEqual(["SYNTHETIC CARD CO PAYMENT"]);
    expect(link?.inIds.map((id) => byId.get(id)?.description)).toEqual(["PAYMENT RECEIVED - THANK YOU"]);
    // The owner's "income" choice becomes an owner category; nothing else is categorised by the upgrade.
    const otherIncome = categoryByKey(doc, "other-income");
    expect(doc.transactions.filter((t) => t.category !== null).map((t) => [t.description, t.category?.categoryId, t.category?.source])).toEqual([["SYNTHETIC INTEREST", otherIncome.id, "owner"]]);
    expect(doc.transactions.find((t) => t.description === "SYNTHETIC INTEREST")?.category?.evidence).toBe("Chosen by you before categories were added");
    expect(doc.transactions.every((t) => t.suggestion === null && t.splits === null)).toBe(true);
    expect(doc.categories.length).toBeGreaterThan(60);
    expect([doc.rules, doc.beneficiaries, doc.budgets]).toEqual([[], [], []]);
    expect(doc.dismissedMatches).toHaveLength(1);
    expect(doc.dismissedMatches[0]?.ids.map((id) => byId.get(id)?.description).sort()).toEqual(["SYNTHETIC TO SAVINGS", "SYNTHETIC transfer in"]);
    expect(doc.fxRates).toEqual([expect.objectContaining({ from: "EUR", to: "GBP", rate: "0.85", date: "2026-03-31", note: "SYNTHETIC rate" })]);
    expect(doc.pdfLayouts).toHaveLength(1);
    const json = JSON.stringify(doc);
    expect(json).not.toContain("99994321");
    expect(json).not.toContain("99990001");
  });
});

const V5_CURRENT_CSV = [
  "Bank or provider,Account nickname,Account type,Currency,Account or card number,Statement start date,Statement end date,Statement issue date,Opening balance,Closing balance,Total money in,Total money out,Transaction date,Posting date,Description,Money in,Money out,Running balance,Type code,Reference,Page",
  "SYNTHETIC BANK A,SYNTHETIC Joint current,current,GBP,99990001,01/05/2026,31/05/2026,,,,,,02/05/2026,,SOUTH EAST WATER,,32.10,,DD,,1",
  ",,,,,,,,,,,,05/05/2026,,SYNTHETIC CHURCH TITHE,,50.00,,SO,,1",
  ",,,,,,,,,,,,09/05/2026,,WORLDREMIT SYNTHETIC AUNTIE,,80.00,,DEB,,1",
  ",,,,,,,,,,,,12/05/2026,,AMAZON SYNTHETIC ORDER,,45.00,,DEB,,1",
  ",,,,,,,,,,,,20/05/2026,,TESCO STORES 9999,,64.00,,DEB,,1",
].join("\r\n");

/** Phase 5 additions on top of the Phase 4 content. */
async function buildV5Document() {
  let doc = await buildV4Document();
  const read = await readStatementFile(doc, "SYNTHETIC-current-2026-05.csv", utf8Encode(V5_CURRENT_CSV));
  if (read.outcome.kind !== "parsed") throw new Error("fixture statement did not parse");
  doc = importStatements(doc, [{ fileName: read.fileName, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: null }], T0).doc;
  const find = (d: string) => {
    const t = doc.transactions.find((x) => x.description === d);
    if (!t) throw new Error(`fixture setup failed: ${d}`);
    return t;
  };
  const auntie = addBeneficiary(doc, { nickname: "SYNTHETIC Auntie", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
  doc = auntie.doc;
  const custom = addCategory(doc, { name: "SYNTHETIC Books", group: "living", parentId: categoryByKey(doc, "shopping").id }, T0);
  doc = custom.doc;
  const remit = find("WORLDREMIT SYNTHETIC AUNTIE");
  const ghana = categoryByKey(doc, "family-support-ghana").id;
  doc = setCategory(doc, [remit.id], { categoryId: ghana, beneficiaryId: auntie.beneficiary.id, note: "SYNTHETIC monthly support" }, T0);
  doc = saveRule(doc, { ...draftFromTransaction(remit, ghana), beneficiaryId: auntie.beneficiary.id }, T0).doc;
  const amazon = find("AMAZON SYNTHETIC ORDER");
  doc = splitTransaction(doc, amazon.id, [{ amount: -3000, categoryId: custom.category.id }, { amount: -1500, categoryId: categoryByKey(doc, "gifts").id }], T0);
  doc = setBudget(doc, { categoryId: categoryByKey(doc, "groceries").id, currency: "GBP", monthlyAmount: 40000, fromMonth: "2026-05", note: "" }, T0).doc;
  return doc;
}

describe("committed v5 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v5.hfw"))).toBe(true);
    const { header } = await open("workspace-v5.hfw", V5_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v5 → v6 upgrade with its categories, rule, split, beneficiary and monthly amount intact", async () => {
    const { decoded } = await open("workspace-v5.hfw", V5_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 5, migrated: true });
    const doc = decoded.document;
    const row = (d: string) => doc.transactions.find((t) => t.description === d);
    expect(row("SOUTH EAST WATER")?.category).toMatchObject({ categoryId: categoryByKey(doc, "water").id, source: "automatic", classifierVersion: 1 });
    expect(row("SYNTHETIC CHURCH TITHE")?.category).toMatchObject({ categoryId: categoryByKey(doc, "giving-church").id, source: "automatic" });
    expect(row("TESCO STORES 9999")?.category).toMatchObject({ categoryId: categoryByKey(doc, "groceries").id, source: "automatic" });
    expect(row("WORLDREMIT SYNTHETIC AUNTIE")?.category).toMatchObject({ source: "owner", note: "SYNTHETIC monthly support", categoryId: categoryByKey(doc, "family-support-ghana").id });
    expect(doc.beneficiaries).toEqual([expect.objectContaining({ nickname: "SYNTHETIC Auntie", kind: "family", country: "GH" })]);
    expect(doc.rules).toEqual([expect.objectContaining({ match: expect.objectContaining({ payee: "WORLDREMIT SYNTHETIC AUNTIE", direction: "out" }), future: true, enabled: true, version: 1 })]);
    expect(row("AMAZON SYNTHETIC ORDER")?.splits?.map((p) => p.amount)).toEqual([-3000, -1500]);
    expect(doc.categories.find((c) => c.key === null)).toMatchObject({ name: "SYNTHETIC Books", group: "living", parentId: categoryByKey(doc, "shopping").id });
    expect(doc.budgets).toEqual([expect.objectContaining({ monthlyAmount: 40000, fromMonth: "2026-05", currency: "GBP" })]);
    // The Phase 4 content is still there.
    expect(doc.links).toHaveLength(1);
    expect(doc.fxRates).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toContain("99990001");
    // The upgrade adds the new built-in category, no tags and default cash-flow settings, and nothing else.
    expect(categoryByKey(doc, "debt-overpayment")).toMatchObject({ group: "debt-principal", parentId: null });
    expect(doc.transactions.every((t) => t.spendingType === null)).toBe(true);
    expect([doc.recurring, doc.spendingTypeRules]).toEqual([[], []]);
    expect(doc.cashflow).toEqual({ changeThresholdPercent: 10, coverExcludedAccountIds: [], essentialMonthly: null });
  });
});

const V6_CURRENT_CSV = [
  "Bank or provider,Account nickname,Account type,Currency,Account or card number,Statement start date,Statement end date,Statement issue date,Opening balance,Closing balance,Total money in,Total money out,Transaction date,Posting date,Description,Money in,Money out,Running balance,Type code,Reference,Page",
  "SYNTHETIC BANK A,SYNTHETIC Joint current,current,GBP,99990001,01/06/2026,30/06/2026,,,,,,02/06/2026,,SOUTH EAST WATER,,33.40,,DD,,1",
  ",,,,,,,,,,,,05/06/2026,,SYNTHETIC CHURCH TITHE,,50.00,,SO,,1",
  ",,,,,,,,,,,,18/06/2026,,SYNTHETIC SOFA SHOP,,900.00,,DEB,,1",
  ",,,,,,,,,,,,20/06/2026,,TESCO STORES 9999,,61.00,,DEB,,1",
].join("\r\n");

/** Phase 6 additions on top of the Phase 5 content. */
async function buildV6Document() {
  let doc = await buildV5Document();
  const read = await readStatementFile(doc, "SYNTHETIC-current-2026-06.csv", utf8Encode(V6_CURRENT_CSV));
  if (read.outcome.kind !== "parsed") throw new Error("fixture statement did not parse");
  doc = importStatements(doc, [{ fileName: read.fileName, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: null }], T0).doc;
  const sofa = doc.transactions.find((t) => t.description === "SYNTHETIC SOFA SHOP");
  if (!sofa) throw new Error("fixture setup failed: sofa");
  doc = setSpendingType(doc, [sofa.id], "exceptional", T0);
  doc = saveTagRule(doc, "SOUTH EAST WATER", "out", "routine", T0).doc;
  const current = doc.accounts.find((a) => a.type === "current");
  if (!current) throw new Error("fixture setup failed: account");
  doc = decideSeries(doc, { payeeKey: "SYNTHETIC CHURCH TITHE", mergedKeys: ["SYNTHETIC CHURCH OFFERING"], direction: "out", currency: "GBP", accountId: current.id, amountMin: 4000, amountMax: 6000, name: "SYNTHETIC Tithe", frequency: "monthly", essential: true }, "confirmed", T0).doc;
  doc = decideSeries(doc, { payeeKey: "TESCO STORES", direction: "out", currency: "GBP", accountId: null, amountMin: null, amountMax: null, name: "SYNTHETIC Groceries", frequency: null, essential: false }, "stopped", T0).doc;
  const savingsAccount = doc.accounts.find((a) => a.type === "savings") ?? current;
  doc = setCoverAccount(doc, savingsAccount.id, false, T0);
  doc = addEarmark(doc, { accountId: current.id, currency: "GBP", amount: 50000, purpose: "SYNTHETIC holiday", kind: "reserve", from: "2026-06-01" as LocalDate, until: null }, T0).doc;
  doc = setEssentialMonthly(doc, { currency: "GBP", amount: 180000 }, T0);
  doc = setChangeThreshold(doc, 15, T0);
  return doc;
}

describe("committed v6 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v6.hfw"))).toBe(true);
    const { header } = await open("workspace-v6.hfw", V6_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v6 → v7 upgrade with its regular payments, tags and cover settings intact, its reserve now an earmark", async () => {
    const { decoded } = await open("workspace-v6.hfw", V6_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 6, migrated: true });
    const doc = decoded.document;
    expect(doc.transactions.find((t) => t.description === "SYNTHETIC SOFA SHOP")?.spendingType).toBe("exceptional");
    expect(doc.spendingTypeRules).toEqual([expect.objectContaining({ payeeKey: "SOUTH EAST WATER", direction: "out", type: "routine" })]);
    expect(doc.recurring).toEqual([
      expect.objectContaining({ name: "SYNTHETIC Tithe", state: "confirmed", essential: true, frequency: "monthly", mergedKeys: ["SYNTHETIC CHURCH OFFERING"], amountMin: 4000, amountMax: 6000 }),
      expect.objectContaining({ name: "SYNTHETIC Groceries", state: "stopped", frequency: null, accountId: null }),
    ]);
    expect(doc.cashflow).toMatchObject({ changeThresholdPercent: 15, essentialMonthly: { currency: "GBP", amount: 180000 }, coverExcludedAccountIds: [expect.any(String)] });
    expect(doc.cashflow).not.toHaveProperty("coverReserves");
    expect(doc.earmarks).toEqual([
      expect.objectContaining({ id: expect.stringMatching(/^ear_/), amount: 50000, currency: "GBP", purpose: "SYNTHETIC holiday", kind: "reserve", status: "active", statusDate: null, until: null, from: doc.createdAt.slice(0, 10) }),
    ]);
    expect(doc.earmarks[0]?.accountId).toBe(doc.accounts.find((a) => a.type === "current")?.id);
    expect([doc.assets, doc.liabilities, doc.valuations]).toEqual([[], [], []]);
    // Earlier content is still there.
    expect(doc.rules).toHaveLength(1);
    expect(doc.links).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toContain("99990001");
  });
});

/** Phase 7 additions on top of the Phase 6 content. */
async function buildV7Document() {
  let doc = await buildV6Document();
  const d = (x: string) => x as LocalDate;
  const person = doc.persons[0];
  const current = doc.accounts.find((a) => a.type === "current");
  const tithe = doc.recurring.find((r) => r.name === "SYNTHETIC Tithe");
  if (!person || !current || !tithe) throw new Error("fixture setup failed: Phase 6 content");
  const base = { provider: "SYNTHETIC provider", currency: "GBP", ownerIds: [person.id], accountId: null, inHousehold: true, status: "active" as const, openedOn: null, closedOn: null };
  const isa = addAsset(doc, { ...base, type: "stocks-isa", nickname: "SYNTHETIC ISA", access: "instant", accessNote: "", allocation: [{ assetClass: "global-shares", percent: 80 }, { assetClass: "bonds", percent: 20 }], noMortgage: false }, { date: d("2026-06-30"), amount: 1_200_000, source: "provider", note: "" }, T0);
  doc = isa.doc;
  const first = effectiveValuations(doc, isa.asset.id)[0];
  if (!first) throw new Error("fixture setup failed: value");
  doc = correctValue(doc, first.id, { date: d("2026-06-30"), amount: 1_210_000, source: "provider", note: "SYNTHETIC corrected" }, T0).doc;
  doc = holdingForAccount(doc, current.id, T0).doc;
  const home = addPropertyWithMortgages(
    doc,
    {
      property: { ...base, type: "property", nickname: "SYNTHETIC home", access: "locked", accessNote: "", allocation: [], noMortgage: false },
      value: { date: d("2026-01-15"), amount: 45_000_000, source: "valuer", note: "" },
      mortgages: [{ debt: { ...base, type: "mortgage", nickname: "SYNTHETIC mortgage", terms: { repayment: "mixed", interestOnlyPart: 5_000_000, instalment: 150_000, paymentDay: 28, firstPaymentDate: d("2021-02-28"), maturityDate: d("2046-01-28"), interestMethod: "monthly", overpaymentAllowance: "10", earlyRepaymentCharge: "3", earlyRepaymentUntil: d("2027-12-31"), paymentSeriesId: tithe.id } }, balance: { date: d("2026-01-28"), amount: 25_000_000, source: "lender", note: "" } }],
    },
    T0,
  );
  const mortgage = home.mortgages[0];
  if (!mortgage) throw new Error("fixture setup failed: mortgage");
  doc = setRates(home.doc, mortgage.id, [{ from: d("2023-01-01"), until: d("2027-12-31"), kind: "fixed", annualRate: "4.29", source: "supplied", note: "" }, { from: d("2028-01-01"), until: null, kind: "variable", annualRate: "6.5", source: "assumed", note: "SYNTHETIC assumption" }], T0);
  doc = addDebtEvent(doc, mortgage.id, { date: d("2026-04-28"), kind: "payment-holiday", amount: null, note: "" }, T0);
  doc = addDebtEvent(doc, mortgage.id, { date: d("2026-05-02"), kind: "fee-added", amount: 99_900, note: "" }, T0);
  const set = addEarmark(doc, { accountId: current.id, currency: "GBP", amount: 30_000, purpose: "SYNTHETIC school trip", kind: "goal", from: d("2026-06-01"), until: d("2026-09-01") }, T0);
  doc = setEarmarkStatus(set.doc, set.earmark.id, "fulfilled", d("2026-06-20"), T0);
  return doc;
}

describe("committed v7 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v7.hfw"))).toBe(true);
    const { header } = await open("workspace-v7.hfw", V7_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v7 → v8 upgrade with its holdings, terms, corrected value and money set aside intact", async () => {
    const { decoded } = await open("workspace-v7.hfw", V7_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 7, migrated: true });
    const doc = decoded.document;
    expect([doc.children, doc.goals, doc.milestones, doc.allocations, doc.plannedItems]).toEqual([[], [], [], [], []]);
    expect(doc.planning).toEqual({ inflationRate: null, inflationBaseDate: null, inflationPeriods: [], forecastBasis: "normal-month", normalMonths: null, normalMethod: null, horizonMonths: 24 });
    const isa = doc.assets.find((a) => a.nickname === "SYNTHETIC ISA");
    expect(isa).toMatchObject({ type: "stocks-isa", allocation: [{ assetClass: "global-shares", percent: 80 }, { assetClass: "bonds", percent: 20 }], ownerIds: [doc.persons[0]?.id] });
    expect(doc.valuations.filter((v) => v.holdingId === isa?.id).map((v) => [v.amount, v.corrects === null])).toEqual([[1_200_000, true], [1_210_000, false]]);
    expect(doc.assets.find((a) => a.type === "current")).toMatchObject({ accountId: doc.accounts.find((a) => a.type === "current")?.id, access: "instant" });
    const home = doc.assets.find((a) => a.type === "property");
    const mortgage = doc.liabilities.find((l) => l.type === "mortgage");
    expect(mortgage).toMatchObject({ propertyId: home?.id, terms: expect.objectContaining({ repayment: "mixed", interestOnlyPart: 5_000_000, instalment: 150_000, earlyRepaymentCharge: "3", paymentSeriesId: doc.recurring.find((r) => r.name === "SYNTHETIC Tithe")?.id }) });
    expect(mortgage?.terms?.ratePeriods.map((r) => [r.from, r.annualRate, r.source])).toEqual([["2023-01-01", "4.29", "supplied"], ["2028-01-01", "6.5", "assumed"]]);
    expect(mortgage?.terms?.events.map((e) => e.kind)).toEqual(["payment-holiday", "fee-added"]);
    expect(doc.earmarks.map((e) => [e.purpose, e.status])).toEqual([["SYNTHETIC holiday", "active"], ["SYNTHETIC school trip", "fulfilled"]]);
    // Earlier content is still there.
    expect(doc.recurring).toHaveLength(2);
    expect(doc.rules).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toContain("99990001");
  });
});

/** Phase 8 additions on top of the Phase 7 content. */
async function buildV8Document() {
  let doc = await buildV7Document();
  const d = (x: string) => x as LocalDate;
  const beneficiary = addBeneficiary(doc, { nickname: "SYNTHETIC Ama", kind: "family", country: "GH", recurrence: "recurring", commitment: "committed", note: "" }, T0);
  doc = beneficiary.doc;
  const person = doc.persons[0];
  const tithe = doc.recurring.find((r) => r.name === "SYNTHETIC Groceries");
  if (!person || !tithe) throw new Error("fixture setup failed: Phase 7 content");
  doc = setPlanningSettings(doc, { inflationRate: "3", inflationBaseDate: d("2026-12-01"), inflationPeriods: [{ from: d("2028-01-01"), rate: "2.5" }], forecastBasis: "normal-month", normalMonths: 6, normalMethod: "median", horizonMonths: 36 }, T0);
  const household = { kind: "education" as const, currency: "GBP", target: null, targetDate: null, priceBasis: "today" as const, priceDate: d("2026-12-26"), inflation: { mode: "household" as const, rate: null }, savingFrom: null, savingUntil: null, note: "" };
  const plan = createGuidedPlan(
    doc,
    {
      child: { create: { nickname: "SYNTHETIC Ama", birthYear: 2016, beneficiaryId: beneficiary.beneficiary.id, note: "" } },
      goal: { ...household, name: "SYNTHETIC secondary school", monthlySaving: 25_000, assumedReturn: "3.5" },
      milestones: [
        { name: "SYNTHETIC enrolment fee", currency: "GBP", amount: 150_000, frequency: "once", date: d("2027-06-01"), until: null, priceBasis: "quoted", priceDate: d("2026-12-26"), inflation: { mode: "none", rate: null }, verification: "confirmed", note: "" },
        { name: "SYNTHETIC term fees", currency: "GBP", amount: 600_000, frequency: "termly", date: d("2027-09-01"), until: d("2034-07-31"), priceBasis: "today", priceDate: d("2026-12-26"), inflation: { mode: "own", rate: "5" }, verification: "estimate", note: "" },
      ],
    },
    T0,
  );
  doc = plan.doc;
  const home = addGoal(doc, { ...household, name: "SYNTHETIC house deposit", childId: null, kind: "home", target: 3_000_000, targetDate: d("2030-01-01"), monthlySaving: null, assumedReturn: null }, T0);
  doc = home.doc;
  doc = addMilestone(doc, { goalId: null, name: "SYNTHETIC wedding gift", currency: "GHS", amount: 500_000, frequency: "once", date: d("2027-08-01"), until: null, priceBasis: "quoted", priceDate: d("2026-12-26"), inflation: { mode: "none", rate: null }, verification: "estimate", note: "" }, T0).doc;
  const pot = addEarmark(doc, { accountId: null, currency: "GBP", amount: 800_000, purpose: "SYNTHETIC family pot", kind: "goal", from: d("2026-12-01"), until: null }, T0);
  doc = setAllocation(pot.doc, pot.earmark.id, plan.goal.id, 500_000, T0);
  doc = setAllocation(doc, pot.earmark.id, home.goal.id, 200_000, T0);
  const base = { currency: "GBP", priceBasis: "quoted" as const, priceDate: d("2026-12-26"), inflation: { mode: "household" as const, rate: null }, note: "" };
  doc = addPlannedItem(doc, { ...base, name: "SYNTHETIC car replacement", direction: "out", amount: 1_200_000, frequency: "once", start: d("2028-03-01"), end: null, flexibility: "flexible", personId: person.id, replacesSeriesId: null }, T0).doc;
  doc = addPlannedItem(doc, { ...base, name: "SYNTHETIC groceries move", direction: "out", amount: 0, frequency: "once", start: d("2027-04-01"), end: null, flexibility: "essential", personId: null, replacesSeriesId: tithe.id }, T0).doc;
  return doc;
}

describe("committed v8 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v8.hfw"))).toBe(true);
    const { header } = await open("workspace-v8.hfw", V8_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v8 → v9 upgrade with its assumptions, child, goals, milestones, allocations and planned items intact", async () => {
    const { decoded } = await open("workspace-v8.hfw", V8_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 8, migrated: true });
    const doc = decoded.document;
    expect([doc.scenarios, doc.assumptionPacks, doc.decisions, doc.planSnapshots]).toEqual([[], [], [], []]);
    expect(doc.planning).toEqual({ inflationRate: "3", inflationBaseDate: "2026-12-01", inflationPeriods: [{ from: "2028-01-01", rate: "2.5" }], forecastBasis: "normal-month", normalMonths: 6, normalMethod: "median", horizonMonths: 36 });
    const ama = doc.children[0];
    expect(ama).toMatchObject({ nickname: "SYNTHETIC Ama", birthYear: 2016, beneficiaryId: doc.beneficiaries.find((b) => b.nickname === "SYNTHETIC Ama")?.id });
    const school = doc.goals.find((g) => g.name === "SYNTHETIC secondary school");
    expect(school).toMatchObject({ childId: ama?.id, kind: "education", monthlySaving: 25_000, assumedReturn: "3.5", status: "active" });
    expect(doc.goals.find((g) => g.kind === "home")).toMatchObject({ childId: null, target: 3_000_000, targetDate: "2030-01-01" });
    expect(doc.milestones.map((m) => [m.name, m.goalId === school?.id, m.frequency, m.inflation.mode])).toEqual([
      ["SYNTHETIC enrolment fee", true, "once", "none"],
      ["SYNTHETIC term fees", true, "termly", "own"],
      ["SYNTHETIC wedding gift", false, "once", "none"],
    ]);
    expect(doc.allocations.map((a) => a.amount)).toEqual([500_000, 200_000]);
    expect(new Set(doc.allocations.map((a) => a.earmarkId)).size).toBe(1);
    expect(doc.plannedItems.map((p) => [p.name, p.amount, p.replacesSeriesId === doc.recurring.find((r) => r.name === "SYNTHETIC Groceries")?.id, p.personId === doc.persons[0]?.id])).toEqual([
      ["SYNTHETIC car replacement", 1_200_000, false, true],
      ["SYNTHETIC groceries move", 0, true, false],
    ]);
    // Earlier content is still there.
    expect(doc.liabilities.find((l) => l.type === "mortgage")?.terms?.ratePeriods).toHaveLength(2);
    expect(doc.earmarks).toHaveLength(3);
    expect(JSON.stringify(doc)).not.toContain("99990001");
  });
});

const V9_PACK_CSV = [
  PACK_COLUMNS.map((c) => c.header).join(","),
  "synthetic-outlook,SYNTHETIC outlook,2027-01,1,Cautious,Household inflation,5,% a year,,UK,,2028-12-31,What-if,Nominal,,,,",
  "synthetic-outlook,SYNTHETIC outlook,2027-01,2,Cautious,Exchange rate change,10,% change,EUR,,,,What-if,,,,,",
  "synthetic-outlook,SYNTHETIC outlook,2027-01,3,Cautious,Property price growth,2,% a year,,UK,,,Forecast,Nominal,SYNTHETIC publisher,https://example.invalid/,2026-11-01,SYNTHETIC note",
].join("\r\n");

/** Phase 9 additions on top of the Phase 8 content. */
async function buildV9Document() {
  let doc = await buildV8Document();
  const d = (x: string) => x as LocalDate;
  const today = d("2026-12-26");
  const imported = importPack(doc, await readPack(doc, utf8Encode(V9_PACK_CSV), "SYNTHETIC-pack.csv", today), T0);
  doc = setPackEnabled(imported.doc, imported.pack.id, true, T0);
  const pack = doc.assumptionPacks[0];
  const mortgage = doc.liabilities.find((l) => l.type === "mortgage");
  const car = doc.plannedItems.find((p) => p.name === "SYNTHETIC car replacement");
  if (!pack || !mortgage || !car) throw new Error("fixture setup failed: Phase 8 content");
  const use = packChanges(doc, pack, "Cautious", today);
  const cautious = saveScenario(doc, { id: null, name: "SYNTHETIC cautious", note: "", changes: use.changes, packs: [use.pack] }, today, T0);
  doc = saveScenario(cautious.doc, { id: cautious.scenario.id, name: "SYNTHETIC cautious", note: "SYNTHETIC with overpaying", changes: [...use.changes, { kind: "overpay", debtId: mortgage.id, monthly: 10_000, from: d("2027-02-01"), lump: 0, lumpDate: null }], packs: [use.pack] }, today, T0).doc;
  const later = saveScenario(doc, { id: null, name: "SYNTHETIC car later", note: "", changes: [{ kind: "planned", itemId: car.id, skip: false, amount: 1_000_000, shiftMonths: 6 }], packs: [] }, today, T0);
  doc = adoptScenario(later.doc, later.scenario.id, scenarioContext(later.doc, today).series, today, T0).doc;
  doc = setScenarioStatus(doc, [later.scenario.id], "archived", T0);
  return addDecision(doc, { date: today, title: "SYNTHETIC car", options: ["SYNTHETIC car later", "Your plan"], decision: "adopted", choice: "SYNTHETIC car later", reason: "SYNTHETIC reason", uncertainties: "", action: "", reviewDate: d("2027-06-01"), result: "" }, T0).doc;
}

describe("committed v9 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v9.hfw"))).toBe(true);
    const { header } = await open("workspace-v9.hfw", V9_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v9 → v10 upgrade with its pack, scenario versions, decision and kept plan intact", async () => {
    const { decoded } = await open("workspace-v9.hfw", V9_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 9, migrated: true });
    const doc = decoded.document;
    expect([doc.jobs, doc.taxProfiles, doc.pensionIncomes, doc.pensionPots, doc.taxYears, doc.retirement]).toEqual([[], [], [], [], [], null]);
    expect(doc.scenarios[0]?.versions[0]?.outcome).toMatchObject({ pay: null, retirement: null });
    expect(doc.planSnapshots[0]?.retirement).toBeNull();
    expect(doc.assumptionPacks).toEqual([expect.objectContaining({ packKey: "synthetic-outlook", version: "2027-01", enabled: true, fileName: "SYNTHETIC-pack.csv" })]);
    expect(doc.assumptionPacks[0]?.rows.map((r) => [r.measure, r.value])).toEqual([["household-inflation", "5"], ["fx-change", "10"], ["property-growth", "2"]]);
    const [cautious, later] = doc.scenarios;
    expect(cautious?.versions.map((v) => [v.version, v.changes.map((c) => c.kind), v.packs.length])).toEqual([[1, ["inflation", "fx"], 1], [2, ["inflation", "fx", "overpay"], 1]]);
    expect(cautious?.versions[0]?.changes[0]).toEqual({ kind: "inflation", rate: "5", periods: [{ from: "2029-01-01", rate: "3" }] });
    expect(cautious?.versions[1]?.outcome.closings).toHaveLength(37);
    expect(later).toMatchObject({ status: "archived", adoptedAt: "2026-12-26T10:00:00.000Z" });
    expect(doc.plannedItems.find((p) => p.name === "SYNTHETIC car replacement")).toMatchObject({ amount: 1_000_000, start: "2028-09-01" });
    expect(doc.planSnapshots[0]?.plannedItems.find((p) => p.name === "SYNTHETIC car replacement")).toMatchObject({ amount: 1_200_000, start: "2028-03-01" });
    expect(doc.decisions).toEqual([expect.objectContaining({ title: "SYNTHETIC car", decision: "adopted", reviewDate: "2027-06-01" })]);
    // Earlier content is still there.
    expect(doc.goals).toHaveLength(2);
    expect(doc.liabilities.find((l) => l.type === "mortgage")?.terms?.ratePeriods).toHaveLength(2);
    expect(JSON.stringify(doc)).not.toContain("99990001");
  });
});

/** The owner's own figures for a later year, as they'd come from the template. */
async function ownYear(doc: WorkspaceDocument) {
  const csv = exportTaxYearCsv(doc, "2026/27").replaceAll("2026/27", "2027/28");
  return importTaxYear(doc, await readTaxYear(doc, utf8Encode(csv), "SYNTHETIC-tax-year.csv", "2026-12-26" as LocalDate), T0).doc;
}

/** Phase 10 additions on top of the Phase 9 content. */
async function buildV10Document() {
  let doc = await buildV9Document();
  const d = (x: string) => x as LocalDate;
  const today = d("2026-12-26");
  const [a, b] = doc.persons;
  const salary = doc.recurring.find((r) => r.direction === "in");
  if (!a || !b) throw new Error("fixture setup failed: people");
  doc = saveTaxProfile(doc, { ...EMPTY_PROFILE(a.id), birthMonth: "1975-04", statePensionWeekly: 23_000, otherIncome: 60_000 }, T0);
  doc = saveTaxProfile(doc, { ...EMPTY_PROFILE(b.id), region: "scotland", birthMonth: "1978-11", unusedAllowance: [{ year: "2024/25", amount: 1_500_000 }], flexibleAccess: true }, T0);
  const pot = addAsset(doc, { nickname: "SYNTHETIC workplace pension", provider: "", currency: "GBP", ownerIds: [a.id], accountId: null, inHousehold: true, status: "active", openedOn: null, closedOn: null, type: "pension", access: "locked", accessNote: "", allocation: [], noMortgage: false }, { date: d("2026-12-01"), amount: 15_000_000, source: "provider", note: "" }, T0);
  doc = savePensionPot(pot.doc, { assetId: pot.asset.id, personId: a.id, accessDate: null, taxFreePercent: "25" }, T0);
  const job = { frequency: "monthly" as const, bonus: 0, bonusMonth: null, niCategory: "A" as const, studentPlan: null, postgraduateLoan: false, weeklyHours: "37.5", benefits: 0, deductions: 0, ownTakeHome: null, seriesId: null, deadline: null, note: "" };
  const main = addJob(doc, { ...job, personId: a.id, name: "SYNTHETIC main job", annualSalary: 5_200_000, bonus: 300_000, bonusMonth: 3, seriesId: salary?.id ?? null, deadline: d("2027-02-28"), pension: { method: "sacrifice", employeePercent: "5", employerPercent: "5", matchUpTo: "7", bonusPercent: "0", pensionable: "salary", niSharePercent: "50", assetId: pot.asset.id } }, T0);
  doc = addJob(main.doc, { ...job, personId: b.id, name: "SYNTHETIC part-time job", annualSalary: 1_800_000, frequency: "weekly", studentPlan: "4", pension: { method: "relief-at-source", employeePercent: "5", employerPercent: "3", matchUpTo: null, bonusPercent: "0", pensionable: "qualifying", niSharePercent: "0", assetId: null } }, T0).doc;
  doc = addPensionIncome(doc, { personId: b.id, kind: "defined-benefit", name: "SYNTHETIC final salary pension", currency: "GBP", annualAmount: 700_000, lumpSum: 0, priceBasis: "today", priceDate: d("2026-12-01"), inflation: { mode: "household", rate: null }, from: d("2043-12-01"), until: null, taxable: true, survivorPercent: "50", assetId: null, note: "" }, T0).doc;
  doc = saveRetirementPlan(doc, { people: [{ personId: a.id, workEnds: d("2037-05-01"), reducedFrom: d("2035-05-01"), reducedPercent: 60 }, { personId: b.id, workEnds: d("2040-12-01"), reducedFrom: null, reducedPercent: 100 }], untilAge: 92, livingBasis: "entered", essentialCosts: 2_000_000, flexibleCosts: 800_000, livingCurrency: "GBP", cashReturn: "1.5", investmentReturn: "4", pensionReturn: "4", payGrowth: "3", drawOrder: ["cash", "investments", "pensions"], cashBuffer: 500_000, taxFree: "each", bandsGrowFrom: 2031, survivorCostsPercent: 70, poorReturn: "-10", poorYears: 3, extraInflation: "2" }, T0);
  doc = await ownYear(doc);
  return saveScenario(doc, { id: null, name: "SYNTHETIC stop sooner", note: "", packs: [], changes: [
    { kind: "sacrifice", jobId: main.job.id, method: "sacrifice", monthly: 10_000, bonus: 50_000, from: d("2027-02-01"), until: null },
    { kind: "pay", jobId: main.job.id, annualSalary: 5_500_000, from: d("2027-06-01") },
    { kind: "retire", personId: a.id, workEnds: d("2035-05-01"), reducedFrom: null, reducedPercent: 100 },
    { kind: "later-life", livingCosts: 2_500_000, investmentReturn: "3", pensionReturn: null, untilAge: 95 },
  ] }, today, T0).doc;
}

describe("committed v11 workspace fixture (current)", () => {
  it.runIf(process.env.UPDATE_WORKSPACE_FIXTURE === "1")("regenerates the v11 fixture", async () => {
    const master = await deriveMasterKey(V11_PASSPHRASE, newKdfParams(KDF_ITERATIONS));
    const doc = setDisplayMode(await buildV10Document(), "light", T0);
    await writeFile(fixture("workspace-v11.hfw"), await encryptWorkspace(encodeDocument(doc), master));
  });

  it("exists, has production key settings and opens with this build with its display choice intact", async () => {
    expect(existsSync(fixture("workspace-v11.hfw"))).toBe(true);
    const { header, decoded } = await open("workspace-v11.hfw", V11_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
    expect(decoded).toMatchObject({ fromVersion: 11, migrated: false });
    expect(CURRENT_SCHEMA_VERSION).toBe(11);
    expect(decoded.document.settings.display).toBe("light");
    expect(decoded.document.jobs).toHaveLength(2);
    expect(decoded.document.scenarios).toHaveLength(3);
    expect(JSON.stringify(decoded.document)).not.toContain("99990001");
  });
});

describe("committed v10 workspace fixture (frozen)", () => {
  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v10.hfw"))).toBe(true);
    const { header } = await open("workspace-v10.hfw", V10_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("opens through the v10 → v11 upgrade with its jobs, pensions, retirement plan, tax figures and scenario intact", async () => {
    const { decoded } = await open("workspace-v10.hfw", V10_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 10, migrated: true });
    const doc = decoded.document;
    expect(doc.settings.display).toBe("system");
    const pot = doc.assets.find((x) => x.type === "pension");
    expect(doc.jobs).toMatchObject([
      { name: "SYNTHETIC main job", annualSalary: 5_200_000, bonusMonth: 3, pension: { method: "sacrifice", matchUpTo: "7", niSharePercent: "50", assetId: pot?.id } },
      { name: "SYNTHETIC part-time job", frequency: "weekly", studentPlan: "4", pension: { method: "relief-at-source", pensionable: "qualifying" } },
    ]);
    expect(doc.taxProfiles.map((t) => [t.region, t.birthMonth, t.flexibleAccess])).toEqual([["ruk", "1975-04", false], ["scotland", "1978-11", true]]);
    expect(doc.pensionPots).toEqual([{ assetId: pot?.id, personId: doc.persons[0]?.id, accessDate: null, taxFreePercent: "25" }]);
    expect(doc.pensionIncomes).toMatchObject([{ annualAmount: 700_000, from: "2043-12-01", survivorPercent: "50" }]);
    expect(doc.retirement).toMatchObject({ untilAge: 92, essentialCosts: 2_000_000, people: [{ workEnds: "2037-05-01", reducedPercent: 60 }, { workEnds: "2040-12-01" }] });
    expect(doc.taxYears).toMatchObject([{ year: "2027/28", fileName: "SYNTHETIC-tax-year.csv" }]);
    const sooner = doc.scenarios.find((x) => x.name === "SYNTHETIC stop sooner")?.versions[0];
    expect(sooner?.changes.map((c) => c.kind)).toEqual(["sacrifice", "pay", "retire", "later-life"]);
    expect(sooner?.outcome.pay?.year).toBe("2026/27");
    expect(sooner?.outcome.retirement).not.toBeNull();
    expect(sooner?.outcome.retirement).not.toEqual(sooner?.plan.retirement);
    // Earlier content is still there.
    expect(doc.scenarios).toHaveLength(3);
    expect(doc.goals).toHaveLength(2);
    expect(JSON.stringify(doc)).not.toContain("99990001");
  });
});
