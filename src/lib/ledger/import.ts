/**
 * Statement import (PRD §4.1, §4.4): read files, identify the account, add
 * usable rows, and report a result per file. One bad file never blocks the
 * others. Exact re-imports add nothing; overlapping files don't multiply rows
 * (see ./duplicates.ts).
 *
 * Reading is split from applying so that "Review before import" can show the
 * outcome first, and so the async steps (hashing, account fingerprints) happen
 * before the pure, synchronous change to the workspace.
 */
import { sha256Hex, toBytes } from "../bytes";
import { CsvFormatError, MAX_CSV_BYTES, parseCsv, type CsvRow } from "../csv/parse";
import { decodeText, NotTextError } from "../csv/decode";
import { newId, type Id } from "../ids";
import { appendAudit } from "../workspace";
import type { Account, AccountIdentity, AccountMatch, Statement, Transaction, WorkspaceDocument } from "../workspace/schema";
import { accountLabel, addAccount } from "./accounts";
import { recomputeDuplicates } from "./duplicates";
import { accountIdentity, maskedNumber } from "./identity";
import { parseWithLayout, previewCsv, recogniseLayout, type CsvPreview, type KnownLayout } from "./layouts";
import { StatementFileError, type ParsedStatement } from "./parsed";
import { looksLikeTemplate, parseTemplate } from "./template";
import { ValueError } from "./values";

export const MAX_FILES_PER_BATCH = 100;
export const ACCEPTED_EXTENSIONS = [".csv", ".txt"] as const;

/** Result of reading one file, before anything is added to the workspace. */
export type ReadOutcome =
  | { readonly kind: "parsed"; readonly parsed: ParsedStatement; readonly layout: KnownLayout | null }
  | { readonly kind: "blank-template" }
  | { readonly kind: "needs-layout"; readonly preview: CsvPreview; readonly rows: readonly CsvRow[] }
  | { readonly kind: "unreadable"; readonly message: string };

export interface ReadFile {
  readonly fileName: string;
  readonly sha256: string;
  readonly outcome: ReadOutcome;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF

/** Read one file's bytes. Never throws for bad content: returns "unreadable" with a plain message. */
export async function readStatementFile(
  doc: WorkspaceDocument,
  fileName: string,
  bytes: Uint8Array,
  layoutOverride: KnownLayout | null = null,
): Promise<ReadFile> {
  const sha256 = await sha256Hex(toBytes(bytes));
  const outcome = readOutcome(doc, bytes, layoutOverride);
  return { fileName, sha256, outcome };
}

function readOutcome(doc: WorkspaceDocument, bytes: Uint8Array, layoutOverride: KnownLayout | null): ReadOutcome {
  if (bytes.length === 0) return { kind: "unreadable", message: "The file is empty." };
  if (bytes.length > MAX_CSV_BYTES) return { kind: "unreadable", message: "The file is larger than 20 MB. Export a shorter date range." };
  if (PDF_MAGIC.every((b, i) => bytes[i] === b)) {
    return { kind: "unreadable", message: "This is a PDF. Reading PDF statements comes in the next build; for now use the bank's CSV export or the blank statement-data template." };
  }
  try {
    const { text } = decodeText(bytes);
    const { rows } = parseCsv(text);
    if (rows.length === 0) return { kind: "unreadable", message: "The file has no rows." };
    if (layoutOverride) return { kind: "parsed", parsed: parseWithLayout(layoutOverride, rows), layout: layoutOverride };
    const header = rows[0]?.cells ?? [];
    if (looksLikeTemplate(header)) {
      const parsed = parseTemplate(rows);
      return parsed === "blank" ? { kind: "blank-template" } : { kind: "parsed", parsed, layout: null };
    }
    const layout = recogniseLayout(doc, rows);
    if (layout) return { kind: "parsed", parsed: parseWithLayout(layout, rows), layout };
    return { kind: "needs-layout", preview: previewCsv(rows), rows };
  } catch (error) {
    if (error instanceof NotTextError) return { kind: "unreadable", message: "This isn't a CSV text file. Choose a CSV export from your bank or the statement-data template." };
    if (error instanceof CsvFormatError) return { kind: "unreadable", message: `The CSV file is damaged or incomplete (${error.message}).` };
    if (error instanceof StatementFileError) return { kind: "unreadable", message: error.message };
    throw error;
  }
}

// ── Planning ────────────────────────────────────────────────────────────────

export interface ImportRequest {
  readonly fileName: string;
  readonly sha256: string;
  readonly parsed: ParsedStatement;
  /** Account fingerprint from the file's account number, computed beforehand. */
  readonly identity: AccountIdentity | null;
  /** Account the owner chose for this file, if any. */
  readonly chosenAccountId: Id<"account"> | null;
}

/** Compute identity for a parsed file (async, before the pure import step). */
export async function identityFor(doc: WorkspaceDocument, parsed: ParsedStatement): Promise<AccountIdentity | null> {
  if (!parsed.hint.accountNumber) return null;
  try {
    return await accountIdentity(doc.accountKey, parsed.hint.accountNumber);
  } catch (error) {
    if (error instanceof ValueError) return null;
    throw error;
  }
}

type AccountDecision =
  | { readonly kind: "existing"; readonly account: Account; readonly match: AccountMatch }
  | { readonly kind: "new"; readonly match: "created-from-number" | "created-from-template" }
  | { readonly kind: "unassigned"; readonly reason: string };

function decideAccount(doc: WorkspaceDocument, request: ImportRequest): AccountDecision {
  const { parsed, identity } = request;
  if (request.chosenAccountId) {
    const account = doc.accounts.find((a) => a.id === request.chosenAccountId);
    if (!account) return { kind: "unassigned", reason: "The chosen account is no longer in this workspace." };
    if (account.currency !== parsed.currency) {
      return { kind: "unassigned", reason: `The file is in ${parsed.currency} but "${account.nickname}" is a ${account.currency} account.` };
    }
    return { kind: "existing", account, match: "chosen" };
  }
  if (identity) {
    const account = doc.accounts.find((a) => a.identity?.fingerprint === identity.fingerprint);
    if (account) {
      if (account.currency !== parsed.currency) {
        return { kind: "unassigned", reason: `The account number matches "${account.nickname}", but the file is in ${parsed.currency} and the account is in ${account.currency}.` };
      }
      return { kind: "existing", account, match: "account-number" };
    }
  }
  if (parsed.hint.nickname) {
    const name = parsed.hint.nickname.toLowerCase();
    const provider = parsed.hint.provider?.toLowerCase() ?? null;
    const matches = doc.accounts.filter((a) => a.nickname.toLowerCase() === name && (provider === null || a.provider?.toLowerCase() === provider) && a.currency === parsed.currency);
    if (matches.length === 1 && matches[0]) {
      const account = matches[0];
      // A different account number means a different account, even with the same nickname.
      if (!(identity && account.identity && account.identity.fingerprint !== identity.fingerprint)) {
        return { kind: "existing", account, match: "nickname" };
      }
    }
    if (matches.length > 1) return { kind: "unassigned", reason: `More than one account is called "${parsed.hint.nickname}". Choose which one this file belongs to.` };
  }
  if (identity) return { kind: "new", match: "created-from-number" };
  if (parsed.hint.nickname) return { kind: "new", match: "created-from-template" };
  return { kind: "unassigned", reason: "The file doesn't say which account it is for. Choose the account." };
}

function uniqueNickname(doc: WorkspaceDocument, wanted: string): string {
  const taken = new Set(doc.accounts.map((a) => a.nickname.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; ; n++) {
    const candidate = `${wanted} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

// ── Applying ────────────────────────────────────────────────────────────────

export type ImportResult =
  | {
      readonly kind: "imported";
      readonly fileName: string;
      readonly statementId: Id<"statement">;
      readonly accountId: Id<"account"> | null;
      readonly accountText: string;
      readonly accountCreated: boolean;
      readonly unassignedReason: string | null;
      readonly added: number;
      readonly duplicates: number;
      readonly skipped: number;
    }
  | { readonly kind: "already-imported"; readonly fileName: string; readonly statementId: Id<"statement">; readonly earlierFileName: string }
  | { readonly kind: "failed"; readonly fileName: string; readonly message: string };

function importOne(doc: WorkspaceDocument, request: ImportRequest, now: Date): { doc: WorkspaceDocument; result: ImportResult } {
  const earlier = doc.statements.find((s) => s.fileSha256 === request.sha256);
  if (earlier) {
    return { doc, result: { kind: "already-imported", fileName: request.fileName, statementId: earlier.id, earlierFileName: earlier.fileName } };
  }
  const { parsed } = request;
  let next = doc;
  const decision = decideAccount(doc, request);
  let account: Account | null = null;
  let match: AccountMatch = "unassigned";
  let created = false;
  if (decision.kind === "existing") {
    account = decision.account;
    match = decision.match;
  } else if (decision.kind === "new") {
    const base = parsed.hint.nickname ?? `${parsed.hint.provider ?? "Account"} ${maskedNumber(request.identity) ?? ""}`.trim();
    const added = addAccount(
      next,
      {
        nickname: uniqueNickname(next, base),
        provider: parsed.hint.provider ?? "",
        type: parsed.hint.type ?? "unknown",
        currency: parsed.currency,
        ownerIds: [],
        inHousehold: true,
        status: "unknown",
        openedOn: null,
        closedOn: null,
        identity: request.identity,
      },
      now,
      "import",
    );
    next = added.doc;
    account = added.account;
    match = decision.match;
    created = true;
  }

  const statement: Statement = {
    id: newId("statement"),
    accountId: account?.id ?? null,
    accountMatch: account ? match : "unassigned",
    fileName: request.fileName.slice(0, 255) || "statement.csv",
    fileSha256: request.sha256,
    format: parsed.format,
    layoutId: parsed.layoutId,
    parserVersion: parsed.parserVersion,
    currency: parsed.currency,
    importedAt: now.toISOString(),
    reported: parsed.reported,
    rowsRead: parsed.rowsRead,
    skippedRows: parsed.skipped,
    skippedRowCount: parsed.skippedCount,
  };
  const createdAt = now.toISOString();
  const transactions: Transaction[] = parsed.rows.map((row) => ({
    id: newId("transaction"),
    accountId: statement.accountId,
    statementId: statement.id,
    origin: "import",
    sourceRow: row.sourceRow,
    sourcePage: row.sourcePage,
    date: row.date,
    postedDate: row.postedDate,
    dateBasis: row.dateBasis,
    description: row.description,
    amount: row.amount,
    currency: parsed.currency,
    balance: row.balance,
    typeCode: row.typeCode,
    reference: row.reference,
    duplicateOf: null,
    createdAt,
  }));
  next = { ...next, statements: [...next.statements, statement], transactions: [...next.transactions, ...transactions] };
  if (account) next = recomputeDuplicates(next, new Set([account.id]));
  const ids = new Set(transactions.map((t) => t.id));
  const duplicates = next.transactions.filter((t) => ids.has(t.id) && t.duplicateOf !== null).length;
  next = appendAudit(
    next,
    "statement.imported",
    `Imported ${statement.fileName}: ${transactions.length - duplicates} new transaction(s), ${duplicates} already recorded, ${parsed.skippedCount} unreadable row(s).`,
    now,
  );
  return {
    doc: next,
    result: {
      kind: "imported",
      fileName: statement.fileName,
      statementId: statement.id,
      accountId: account?.id ?? null,
      accountText: account ? accountLabel(account) : "Unassigned",
      accountCreated: created,
      unassignedReason: decision.kind === "unassigned" ? decision.reason : null,
      added: transactions.length - duplicates,
      duplicates,
      skipped: parsed.skippedCount,
    },
  };
}

/**
 * Import several files as one change. Files are applied in order, so a later
 * file can match an account created by an earlier one. A file that fails is
 * reported and skipped; the others still import.
 */
export function importStatements(
  doc: WorkspaceDocument,
  requests: readonly ImportRequest[],
  now: Date = new Date(),
): { doc: WorkspaceDocument; results: ImportResult[] } {
  let current = doc;
  const results: ImportResult[] = [];
  const seenInBatch = new Map<string, string>();
  for (const request of requests) {
    const twin = seenInBatch.get(request.sha256);
    if (twin) {
      results.push({ kind: "failed", fileName: request.fileName, message: `This is the same file as ${twin} in this batch, so it was skipped.` });
      continue;
    }
    seenInBatch.set(request.sha256, request.fileName);
    try {
      const { doc: next, result } = importOne(current, request, now);
      current = next;
      results.push(result);
    } catch (error) {
      if (error instanceof Error && error.name === "ChangeError") {
        results.push({ kind: "failed", fileName: request.fileName, message: error.message });
        continue;
      }
      throw error;
    }
  }
  return { doc: current, results };
}

/** Plain-English one-line summary of a result (PRD §14.1 message style). */
export function describeResult(result: ImportResult): string {
  switch (result.kind) {
    case "already-imported":
      return result.earlierFileName === result.fileName
        ? `${result.fileName} has already been uploaded. No new transactions were added.`
        : `${result.fileName} is identical to ${result.earlierFileName}, which has already been uploaded. No new transactions were added.`;
    case "failed":
      return `${result.fileName}: ${result.message}`;
    case "imported": {
      const parts = [`${result.added} new transaction${result.added === 1 ? "" : "s"}`];
      if (result.duplicates) parts.push(`${result.duplicates} already in your records (not counted twice)`);
      if (result.skipped) parts.push(`${result.skipped} row${result.skipped === 1 ? "" : "s"} could not be read`);
      const where = result.accountId
        ? `${result.accountCreated ? "new account " : ""}${result.accountText}`
        : `no account yet${result.unassignedReason ? `: ${result.unassignedReason}` : ""}`;
      return `${result.fileName}: ${parts.join(", ")}. Account: ${where}.`;
    }
  }
}
