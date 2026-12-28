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
 *    said was wrong, and an exchange rate. To regenerate it (only when
 *    deliberately starting a new fixture generation, never to "fix" a failing
 *    test):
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
import { confirmMatches, dismissSuggestion, saveFxRate, setTreatment } from "@/lib/reconcile";
import { savePdfLayout } from "@/lib/pdf";
import { CURRENT_SCHEMA_VERSION, createWorkspaceDocument, decodeDocument, encodeDocument, setAutoLockMinutes } from "@/lib/workspace";
import { layoutFromPreview, nodePdfReader } from "../support/pdf";
import { statement } from "../synthetic/csv-statements";
import { foreignHeadingPdf } from "../synthetic/pdf-statements";

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
/** Synthetic passphrases for the synthetic fixtures. Not secrets. */
const V1_PASSPHRASE = "SYNTHETIC fixture passphrase v1";
const V2_PASSPHRASE = "SYNTHETIC fixture passphrase v2";
const V3_PASSPHRASE = "SYNTHETIC fixture passphrase v3";
const V4_PASSPHRASE = "SYNTHETIC fixture passphrase v4";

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
    expect(doc.settings).toEqual({ autoLockMinutes: 15, importMode: "automatic" });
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
    // Version 4 additions start empty: no treatment is invented and nothing is matched during the upgrade.
    expect(doc.links).toEqual([]);
    expect(doc.dismissedMatches).toEqual([]);
    expect(doc.fxRates).toEqual([]);
    expect(doc.transactions.every((t) => t.treatment === null)).toBe(true);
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

/** Phase 4 additions on top of the Phase 3 content. */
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
  doc = setTreatment(doc, [interest.id], "income", T0);
  doc = dismissSuggestion(doc, { outIds: [toSavings.id], inIds: [savingsIn.id] }, T0);
  return saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.85", date: "2026-03-31", note: "SYNTHETIC rate" }, T0).doc;
}

describe("committed v4 workspace fixture", () => {
  it.runIf(process.env.UPDATE_WORKSPACE_FIXTURE === "1")("regenerates the v4 fixture", async () => {
    const master = await deriveMasterKey(V4_PASSPHRASE, newKdfParams(KDF_ITERATIONS));
    await writeFile(fixture("workspace-v4.hfw"), await encryptWorkspace(encodeDocument(await buildV4Document()), master));
  });

  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v4.hfw"))).toBe(true);
    const { header } = await open("workspace-v4.hfw", V4_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("still opens with this build with its matches, choices and exchange rate intact", async () => {
    const { decoded } = await open("workspace-v4.hfw", V4_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 4, migrated: false });
    const doc = decoded.document;
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const byId = new Map(doc.transactions.map((t) => [t.id as string, t]));
    expect(doc.links).toHaveLength(1);
    const link = doc.links[0];
    expect(link).toMatchObject({ origin: "automatic", confirmed: true });
    expect(link?.outIds.map((id) => byId.get(id)?.description)).toEqual(["SYNTHETIC CARD CO PAYMENT"]);
    expect(link?.inIds.map((id) => byId.get(id)?.description)).toEqual(["PAYMENT RECEIVED - THANK YOU"]);
    expect(doc.transactions.filter((t) => t.treatment !== null).map((t) => [t.description, t.treatment])).toEqual([["SYNTHETIC INTEREST", "income"]]);
    expect(doc.dismissedMatches).toHaveLength(1);
    expect(doc.dismissedMatches[0]?.ids.map((id) => byId.get(id)?.description).sort()).toEqual(["SYNTHETIC TO SAVINGS", "SYNTHETIC transfer in"]);
    expect(doc.fxRates).toEqual([expect.objectContaining({ from: "EUR", to: "GBP", rate: "0.85", date: "2026-03-31", note: "SYNTHETIC rate" })]);
    expect(doc.pdfLayouts).toHaveLength(1);
    const json = JSON.stringify(doc);
    expect(json).not.toContain("99994321");
    expect(json).not.toContain("99990001");
  });
});
