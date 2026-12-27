/**
 * Format-compatibility regression (PRD §2.3): synthetic workspaces written by
 * earlier builds are committed under tests/fixtures. Every future build must
 * still open them with the production key settings, so a change to the
 * cipher, header, schema or migrations can never strand existing files.
 *
 *  - workspace-v1.hfw: data version 1 (Phase 1 format). FROZEN: current
 *    builds write version 2, so there is no regenerator for it. It must open
 *    through the v1 → v2 migration.
 *  - workspace-v2.hfw: data version 2 (Phase 2), with synthetic people,
 *    accounts, an imported statement and a manual transaction. To regenerate
 *    it (only when deliberately starting a new fixture generation, never to
 *    "fix" a failing test):
 *      UPDATE_WORKSPACE_FIXTURE=1 npx vitest run tests/unit/workspace-fixture.test.ts
 *
 * Both fixtures are SYNTHETIC: no real household data.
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
import { createWorkspaceDocument, decodeDocument, encodeDocument, setAutoLockMinutes } from "@/lib/workspace";

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
/** Synthetic passphrases for the synthetic fixtures. Not secrets. */
const V1_PASSPHRASE = "SYNTHETIC fixture passphrase v1";
const V2_PASSPHRASE = "SYNTHETIC fixture passphrase v2";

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

  it("opens through the v1 → v2 upgrade with its synthetic content unchanged", async () => {
    const { decoded } = await open("workspace-v1.hfw", V1_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 1, migrated: true });
    const doc = decoded.document;
    expect(doc.schemaVersion).toBe(2);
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

async function buildV2Document() {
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

describe("committed v2 workspace fixture", () => {
  it.runIf(process.env.UPDATE_WORKSPACE_FIXTURE === "1")("regenerates the v2 fixture", async () => {
    const master = await deriveMasterKey(V2_PASSPHRASE, newKdfParams(KDF_ITERATIONS));
    await writeFile(fixture("workspace-v2.hfw"), await encryptWorkspace(encodeDocument(await buildV2Document()), master));
  });

  it("exists and has production key settings", async () => {
    expect(existsSync(fixture("workspace-v2.hfw"))).toBe(true);
    const { header } = await open("workspace-v2.hfw", V2_PASSPHRASE);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("still opens with this build with its synthetic records intact", async () => {
    const { decoded } = await open("workspace-v2.hfw", V2_PASSPHRASE);
    expect(decoded).toMatchObject({ fromVersion: 2, migrated: false });
    const doc = decoded.document;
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
