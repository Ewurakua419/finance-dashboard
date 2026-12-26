/**
 * Format-compatibility regression (PRD §2.3): a synthetic workspace written by
 * format v1 / data version 1 is committed under tests/fixtures. Every future
 * build must still open it with the production key settings, so a change to
 * the cipher, header or schema can never silently strand existing files.
 *
 * The fixture is SYNTHETIC: no real household data. To regenerate it (only
 * when deliberately starting a new fixture generation, never to "fix" a
 * failing test) run:
 *   UPDATE_WORKSPACE_FIXTURE=1 npx vitest run tests/unit/workspace-fixture.test.ts
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toBytes } from "@/lib/bytes";
import {
  FORMAT_VERSION,
  KDF_ITERATIONS,
  decryptWithPassphrase,
  deriveMasterKey,
  encryptWorkspace,
  newKdfParams,
  parseHeader,
} from "@/lib/crypto/workspace-cipher";
import { createWorkspaceDocument, decodeDocument, encodeDocument, renameHousehold, setAutoLockMinutes } from "@/lib/workspace";

const FIXTURE = fileURLToPath(new URL("../fixtures/workspace-v1.hfw", import.meta.url));
/** Synthetic passphrase for the synthetic fixture. Not a secret. */
const FIXTURE_PASSPHRASE = "SYNTHETIC fixture passphrase v1";

function fixtureDocument() {
  const created = createWorkspaceDocument("SYNTHETIC Fixture household", new Date("2026-12-26T09:00:00.000Z"));
  const renamed = renameHousehold(created, "SYNTHETIC Fixture household (v1)", new Date("2026-12-26T09:05:00.000Z"));
  return setAutoLockMinutes(renamed, 15, new Date("2026-12-26T09:06:00.000Z"));
}

describe("committed v1 workspace fixture", () => {
  it.runIf(process.env.UPDATE_WORKSPACE_FIXTURE === "1")("regenerates the fixture", async () => {
    const master = await deriveMasterKey(FIXTURE_PASSPHRASE, newKdfParams(KDF_ITERATIONS));
    await writeFile(FIXTURE, await encryptWorkspace(encodeDocument(fixtureDocument()), master));
  });

  it("exists", () => {
    expect(existsSync(FIXTURE)).toBe(true);
  });

  it("has a v1 header with production key settings", async () => {
    const header = parseHeader(toBytes(await readFile(FIXTURE)), { minIterations: KDF_ITERATIONS });
    expect(header.formatVersion).toBe(1);
    expect(FORMAT_VERSION).toBeGreaterThanOrEqual(1);
    expect(header.kdf.iterations).toBe(KDF_ITERATIONS);
  });

  it("still opens with this build and contains exactly the synthetic content", async () => {
    const { plaintext } = await decryptWithPassphrase(toBytes(await readFile(FIXTURE)), FIXTURE_PASSPHRASE, {
      minIterations: KDF_ITERATIONS,
    });
    const decoded = decodeDocument(plaintext);
    expect(decoded.fromVersion).toBe(1);
    const expected = fixtureDocument();
    const actual = decoded.document;
    // IDs are random per generation; everything else is fixed.
    expect(actual.household.id).toMatch(/^hh_/);
    expect({ ...actual.household, id: "" }).toEqual({ ...expected.household, id: "" });
    expect(actual.audit.map(({ at, action, detail }) => ({ at, action, detail }))).toEqual(
      expected.audit.map(({ at, action, detail }) => ({ at, action, detail })),
    );
    // appVersion records the build that wrote the fixture, not this build.
    expect(actual.appVersion.length).toBeGreaterThan(0);
    expect({ ...actual, household: null, audit: null, appVersion: "" }).toEqual({
      ...expected,
      household: null,
      audit: null,
      appVersion: "",
    });
    expect(actual.household.nickname).toMatch(/^SYNTHETIC /);
    expect(actual.settings.autoLockMinutes).toBe(15);
  });
});
