/**
 * Statement import (PRD §4.1, §4.4): read PDF and CSV files, identify the account, add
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
import { accountLabel, accountWithFingerprint, addAccount, rememberIdentities } from "./accounts";
import { recomputeDuplicates } from "./duplicates";
import { accountIdentity, maskedNumber } from "./identity";
import { parseWithLayout, previewCsv, recogniseLayout, type CsvPreview, type KnownLayout } from "./layouts";
import { StatementFileError, type ParsedStatement } from "./parsed";
import { looksLikeTemplate, parseTemplate } from "./template";
import { ValueError } from "./values";
import type { ExtractOptions, ExtractResult } from "../pdf/engine";
import { MAX_PDF_BYTES, type PageText } from "../pdf/model";
import type { PdfPreview } from "../pdf/pdf-layouts";
import { readPdfStatement, type PdfDiagnostics } from "../pdf/statement";
import type { Link, PdfLayout } from "../workspace/schema";
import { categoriseNew } from "../classify/auto";
import { refreshMatches } from "../reconcile/match";

export const MAX_FILES_PER_BATCH = 100;
export const ACCEPTED_EXTENSIONS = [".pdf", ".csv", ".txt"] as const;

/** The PDF text kept in memory while a file is staged (for corrections and the layout report). Never saved. */
export interface PdfText {
  readonly pages: readonly PageText[];
  readonly diagnostics: PdfDiagnostics;
}

/** Result of reading one file, before anything is added to the workspace. */
export type ReadOutcome =
  | { readonly kind: "parsed"; readonly parsed: ParsedStatement; readonly layout: KnownLayout | null; readonly pdf: PdfText | null }
  | { readonly kind: "blank-template" }
  | { readonly kind: "needs-layout"; readonly preview: CsvPreview; readonly rows: readonly CsvRow[] }
  | { readonly kind: "needs-pdf-layout"; readonly preview: PdfPreview; readonly reason: string; readonly provider: string | null; readonly pdf: PdfText }
  | { readonly kind: "needs-password"; readonly incorrect: boolean }
  | { readonly kind: "unreadable"; readonly message: string };

export interface ReadFile {
  readonly fileName: string;
  readonly sha256: string;
  readonly outcome: ReadOutcome;
}

/** Extracts positioned text from PDF bytes (pdf.js + local OCR in the app; the Node build in tests). */
export type PdfReader = (bytes: Uint8Array, options: Pick<ExtractOptions, "password" | "onProgress">) => Promise<ExtractResult>;

export interface ReadOptions {
  /** CSV: read with this layout instead of recognising one. */
  readonly layout?: KnownLayout | null;
  /** PDF: how to extract text. Without it, PDFs are reported as unreadable. */
  readonly pdfReader?: PdfReader | null;
  /** PDF: password typed by the owner for this file only; never stored. */
  readonly password?: string;
  /** PDF: read with this saved layout regardless of recognition. */
  readonly pdfLayout?: PdfLayout | null;
  /** PDF: text already extracted (re-reading after a correction without re-running OCR). */
  readonly pdfPages?: readonly PageText[];
  readonly onProgress?: (message: string) => void;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF

/** True when the bytes start like a PDF (within the first 1 KB, as the PDF spec allows). */
export function isPdf(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 1024);
  for (let i = 0; i <= limit; i++) {
    if (PDF_MAGIC.every((b, k) => bytes[i + k] === b)) return true;
  }
  return false;
}

/** Read one file's bytes. Never throws for bad content: returns "unreadable" with a plain message. */
export async function readStatementFile(doc: WorkspaceDocument, fileName: string, bytes: Uint8Array, options: ReadOptions = {}): Promise<ReadFile> {
  const sha256 = await sha256Hex(toBytes(bytes));
  if (bytes.length > 0 && isPdf(bytes)) return { fileName, sha256, outcome: await readPdfOutcome(doc, bytes, options) };
  const outcome = readOutcome(doc, bytes, options.layout ?? null);
  return { fileName, sha256, outcome };
}

async function readPdfOutcome(doc: WorkspaceDocument, bytes: Uint8Array, options: ReadOptions): Promise<ReadOutcome> {
  if (bytes.length > MAX_PDF_BYTES) return { kind: "unreadable", message: `The PDF is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.` };
  let pages = options.pdfPages;
  if (!pages) {
    if (!options.pdfReader) return { kind: "unreadable", message: "PDF statements can't be read here." };
    const extracted = await options.pdfReader(bytes, { password: options.password, ...(options.onProgress ? { onProgress: options.onProgress } : {}) });
    if (extracted.kind === "needs-password") return extracted;
    if (extracted.kind === "unreadable") return extracted;
    pages = extracted.pages;
  }
  const result = readPdfStatement(pages, { layouts: doc.pdfLayouts, forceLayout: options.pdfLayout ?? null });
  switch (result.kind) {
    case "parsed":
      return { kind: "parsed", parsed: result.parsed, layout: null, pdf: { pages, diagnostics: result.diagnostics } };
    case "needs-layout":
      return { kind: "needs-pdf-layout", preview: result.preview, reason: result.reason, provider: result.provider, pdf: { pages, diagnostics: result.diagnostics } };
    case "unreadable":
      return result;
  }
}

function readOutcome(doc: WorkspaceDocument, bytes: Uint8Array, layoutOverride: KnownLayout | null): ReadOutcome {
  if (bytes.length === 0) return { kind: "unreadable", message: "The file is empty." };
  if (bytes.length > MAX_CSV_BYTES) return { kind: "unreadable", message: "The file is larger than 20 MB. Export a shorter date range." };
  try {
    const { text } = decodeText(bytes);
    const { rows } = parseCsv(text);
    if (rows.length === 0) return { kind: "unreadable", message: "The file has no rows." };
    if (layoutOverride) return { kind: "parsed", parsed: parseWithLayout(layoutOverride, rows), layout: layoutOverride, pdf: null };
    const header = rows[0]?.cells ?? [];
    if (looksLikeTemplate(header)) {
      const parsed = parseTemplate(rows);
      return parsed === "blank" ? { kind: "blank-template" } : { kind: "parsed", parsed, layout: null, pdf: null };
    }
    const layout = recogniseLayout(doc, rows);
    if (layout) return { kind: "parsed", parsed: parseWithLayout(layout, rows), layout, pdf: null };
    return { kind: "needs-layout", preview: previewCsv(rows), rows };
  } catch (error) {
    if (error instanceof NotTextError) return { kind: "unreadable", message: "This isn't a PDF or CSV statement. Choose a PDF or CSV statement from your bank, or the statement-data template." };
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
    const owner = accountWithFingerprint(doc, identity.fingerprint);
    if (owner) {
      const { account } = owner;
      if (account.currency !== parsed.currency) {
        return { kind: "unassigned", reason: `The account number matches "${account.nickname}", but the file is in ${parsed.currency} and the account is in ${account.currency}.` };
      }
      return { kind: "existing", account, match: owner.via === "identity" ? "account-number" : "remembered" };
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
    match = decision.match;
    // An account the owner chose is a confirmed mapping (PRD §4.1): remember its number.
    if (match === "chosen") next = rememberIdentities(next, decision.account.id, [{ identity: request.identity }]).doc;
    account = next.accounts.find((a) => a.id === decision.account.id) ?? decision.account;
  } else if (decision.kind === "new") {
    const base = parsed.hint.nickname ?? (parsed.hint.productName ? `${parsed.hint.productName} ${maskedNumber(request.identity) ?? ""}` : `${parsed.hint.provider ?? "Account"} ${maskedNumber(request.identity) ?? ""}`).trim();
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
    identity: request.identity,
    fields: parsed.fields,
    pdf: parsed.pdf,
    expectedRepayment: parsed.expectedRepayment,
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
    category: null,
    suggestion: null,
    splits: null,
    spendingType: null,
    createdAt,
  }));
  next = { ...next, statements: [...next.statements, statement], transactions: [...next.transactions, ...transactions] };
  if (account) next = recomputeDuplicates(next, new Set([account.id]));
  const ids = new Set(transactions.map((t) => t.id));
  const duplicates = next.transactions.filter((t) => ids.has(t.id) && t.duplicateOf !== null).length;
  // Rules for future statements first, then the built-in classifier and suggestions (PRD §6.2, §6.3).
  next = categoriseNew(next, ids, now).doc;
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
): { doc: WorkspaceDocument; results: ImportResult[]; matched: readonly Link[] } {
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
  // Match transfers and card repayments across everything now recorded, so a
  // statement whose other side arrived earlier (or later) is linked (PRD §5).
  const refreshed = refreshMatches(current, now);
  return { doc: refreshed.doc, results, matched: refreshed.made };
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
      return `${result.fileName}: ${parts.join(", ")}. Account: ${where.replace(/[.!?]$/, "")}.`;
    }
  }
}

// ── Replacing a statement with a corrected file (PRD §7.3) ──────────────────

export type ReplaceResult =
  | { readonly kind: "replaced"; readonly statementId: Id<"statement">; readonly kept: number; readonly carried: number; readonly linksKept: number; readonly linksDropped: number; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

/**
 * Replace a statement with a corrected or re-read file "without losing
 * original evidence or confirmed classifications": the new file is imported
 * to the same account, the owner's choices on the old rows (how each counts,
 * matches made or kept by the owner) move to the identical rows of the new
 * file (same date, amount and description, in order), and then the old
 * statement is deleted. Choices for rows that no longer exist are dropped and
 * their matched counterparts become unmatched. One change: undo restores all.
 */
export function replaceStatement(doc: WorkspaceDocument, oldId: Id<"statement">, request: Omit<ImportRequest, "chosenAccountId">, now: Date = new Date()): { doc: WorkspaceDocument; result: ReplaceResult } {
  const old = doc.statements.find((s) => s.id === oldId);
  if (!old) return { doc, result: { kind: "failed", message: "That statement is no longer in this workspace." } };
  if (old.fileSha256 === request.sha256) return { doc, result: { kind: "failed", message: "This is the same file as the statement it would replace, so nothing changed." } };
  const twin = doc.statements.find((s) => s.fileSha256 === request.sha256);
  if (twin) return { doc, result: { kind: "failed", message: `This file is already uploaded as ${twin.fileName}.` } };
  // The corrected file must be for the same account: its own account number decides, not the old statement's account.
  const account = old.accountId ? doc.accounts.find((a) => a.id === old.accountId) : undefined;
  if (account && request.identity) {
    const owner = accountWithFingerprint(doc, request.identity.fingerprint);
    if (owner && owner.account.id !== account.id) {
      return { doc, result: { kind: "failed", message: `This file is for "${owner.account.nickname}", not "${account.nickname}". Upload it as a new statement instead.` } };
    }
    if (!owner && account.identity) {
      return { doc, result: { kind: "failed", message: `The account number in this file (ending ${request.identity.last4}) isn't the one for "${account.nickname}". Upload it as a new statement instead.` } };
    }
  }
  // Import first, while the old rows still exist, so nothing is lost if the new file fails.
  const { doc: imported, results } = importStatements(doc, [{ ...request, chosenAccountId: old.accountId }], now);
  const result = results[0];
  if (!result || result.kind !== "imported") return { doc, result: { kind: "failed", message: result && "message" in result ? result.message : "The corrected file couldn't be imported." } };
  if (old.accountId !== null && result.accountId !== old.accountId) return { doc, result: { kind: "failed", message: result.unassignedReason ?? "The corrected file is for a different account or currency." } };

  // Map old rows to new rows with the same key, in source order.
  const key = (t: Transaction) => `${t.date}|${t.amount}|${t.description.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()}`;
  const oldRows = imported.transactions.filter((t) => t.statementId === old.id).sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
  const newRows = imported.transactions.filter((t) => t.statementId === result.statementId).sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
  const pool = new Map<string, Transaction[]>();
  for (const t of newRows) pool.set(key(t), [...(pool.get(key(t)) ?? []), t]);
  const map = new Map<string, Id<"transaction">>();
  for (const t of oldRows) {
    const candidates = pool.get(key(t));
    const next = candidates?.shift();
    if (next) map.set(t.id, next.id);
  }
  // The owner's own categories, rule categories, splits and spending-type tags move to the identical new rows.
  type Carried = Partial<Pick<Transaction, "category" | "suggestion" | "splits" | "spendingType">>;
  const treatments = new Map<string, Carried>();
  for (const t of oldRows) {
    if (!map.has(t.id)) continue;
    const carried: Carried = {
      ...(t.splits !== null || (t.category !== null && t.category.source !== "automatic") ? { category: t.category, suggestion: null, splits: t.splits } : {}),
      ...(t.spendingType !== null ? { spendingType: t.spendingType } : {}),
    };
    if (Object.keys(carried).length > 0) treatments.set(map.get(t.id) as string, carried);
  }
  // Owner links (and kept automatic ones) move with their rows; the rest go, and matching runs again.
  const oldIds = new Set<string>(oldRows.map((t) => t.id));
  let linksKept = 0;
  let linksDropped = 0;
  const links: Link[] = [];
  for (const l of imported.links) {
    const legs = [...l.outIds, ...l.inIds];
    if (!legs.some((id) => oldIds.has(id))) {
      links.push(l);
      continue;
    }
    const keep = l.origin === "owner" || l.confirmed;
    if (keep && legs.every((id) => !oldIds.has(id) || map.has(id))) {
      links.push({ ...l, outIds: l.outIds.map((id) => map.get(id) ?? id), inIds: l.inIds.map((id) => map.get(id) ?? id) });
      linksKept += 1;
    } else {
      linksDropped += 1;
    }
  }
  let next: WorkspaceDocument = {
    ...imported,
    links,
    transactions: imported.transactions
      .filter((t) => t.statementId !== old.id)
      .map((t) => (treatments.has(t.id) ? { ...t, ...treatments.get(t.id) } : t)),
    statements: imported.statements.filter((s) => s.id !== old.id),
    dismissedMatches: imported.dismissedMatches.map((d) => ({ ...d, ids: d.ids.map((id) => map.get(id) ?? id).sort() as Id<"transaction">[] })),
  };
  // An automatic link the import just made to a new row loses to the owner's carried-over
  // link, which comes earlier in the list: keep the first link that lists each row.
  const claimed = new Set<string>();
  next = {
    ...next,
    links: next.links.filter((l) => {
      const legs = [...l.outIds, ...l.inIds];
      if (legs.some((id) => claimed.has(id))) return false;
      for (const id of legs) claimed.add(id);
      return true;
    }),
  };
  next = recomputeDuplicates(next, old.accountId ? new Set([old.accountId]) : undefined);
  next = appendAudit(next, "statement.deleted", `${old.fileName} replaced by a corrected file; ${treatments.size} choice(s) and ${linksKept} match(es) carried over.`, now);
  next = refreshMatches(next, now).doc;
  const kept = map.size;
  const message = `${old.fileName} was replaced by ${request.fileName}. ${kept} of ${oldRows.length} rows are the same in both files; ${treatments.size} of your choices and ${linksKept} match(es) were kept${linksDropped ? `, and ${linksDropped} match(es) whose rows changed were removed` : ""}.`;
  return { doc: next, result: { kind: "replaced", statementId: result.statementId, kept, carried: treatments.size, linksKept, linksDropped, message } };
}
