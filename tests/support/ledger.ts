/**
 * Shared helpers for ledger tests: a fresh synthetic workspace, a one-call
 * file import that goes through the same read → identity → import steps as
 * the Statements screen, and a strict validity check used after every change.
 */
import { expect } from "vitest";
import { categoryByKey, setCategory } from "../../src/lib/categories";
import type { Id } from "../../src/lib/ids";
import { identityFor, importStatements, readStatementFile, type KnownLayout } from "../../src/lib/ledger";
import { createWorkspaceDocument, validateWorkspaceDocument, type WorkspaceDocument } from "../../src/lib/workspace";
import { bytes } from "../synthetic/csv-statements";

export const T0 = new Date("2026-12-26T10:00:00.000Z");
export const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

export function freshDoc(): WorkspaceDocument {
  return createWorkspaceDocument("SYNTHETIC test household", T0);
}

/** The document must pass the strict validator exactly as it would be saved. */
export function expectValid(doc: WorkspaceDocument): WorkspaceDocument {
  const reread = validateWorkspaceDocument(JSON.parse(JSON.stringify(doc)));
  expect(reread).toEqual(doc);
  return doc;
}

export interface ImportFile {
  readonly name: string;
  readonly text: string;
  readonly chosen?: Id<"account"> | null;
  readonly layout?: KnownLayout;
}

/** Read one file into an import request, as the Statements screen does. */
export async function readRequest(doc: WorkspaceDocument, file: ImportFile) {
  const read = await readStatementFile(doc, file.name, bytes(file.text), { layout: file.layout ?? null });
  if (read.outcome.kind !== "parsed") throw new Error(`${file.name} was not parsed: ${read.outcome.kind} ${"message" in read.outcome ? read.outcome.message : ""}`);
  return { fileName: file.name, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: file.chosen ?? null };
}

/** Read and import files as one batch, as the Statements screen does. */
export async function importFiles(doc: WorkspaceDocument, files: readonly ImportFile[], now = T0): Promise<ReturnType<typeof importStatements>> {
  const requests = [];
  for (const file of files) requests.push(await readRequest(doc, file));
  const result = importStatements(doc, requests, now);
  expectValid(result.doc);
  return result;
}

export function counted(doc: WorkspaceDocument) {
  return doc.transactions.filter((t) => t.duplicateOf === null);
}

/** Put rows in the built-in category with `key`, as the owner. */
export function setKey(doc: WorkspaceDocument, ids: readonly Id<"transaction">[], key: string, now = T0): WorkspaceDocument {
  return setCategory(doc, ids, { categoryId: categoryByKey(doc, key).id }, now);
}

/** The ID of the built-in category with `key`. */
export const catId = (doc: WorkspaceDocument, key: string) => categoryByKey(doc, key).id;

/** The value, or a failed test saying what was missing (instead of a non-null assertion). */
export function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`expected a ${what}`);
  return value;
}
