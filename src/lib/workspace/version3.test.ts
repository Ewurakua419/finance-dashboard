/**
 * Data version 3 (Phase 3): the v2 → v3 migration, and strict validation of
 * everything version 3 adds (remembered identities, statement fields, PDF
 * facts, expected repayments, saved PDF layouts).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { expectValid, freshDoc, T0 } from "../../../tests/support/ledger";
import { layoutFromPreview, nodePdfReader } from "../../../tests/support/pdf";
import { bytes, lloydsStyleCsv, statement } from "../../../tests/synthetic/csv-statements";
import { foreignHeadingPdf, hsbcStyleCardPdf, type CardSpec } from "../../../tests/synthetic/pdf-statements";
import type { LocalDate } from "../dates";
import { newId } from "../ids";
import { identityFor, importStatements, readStatementFile } from "../ledger";
import { savePdfLayout } from "../pdf";
import { CURRENT_SCHEMA_VERSION, InvalidWorkspaceContentError, migrateToCurrent, migrateV2ToV3, validateWorkspaceDocument, type WorkspaceDocument } from "./index";

type Json = Record<string, unknown>;
const clone = (doc: WorkspaceDocument) => JSON.parse(JSON.stringify(doc)) as Json & { accounts: Json[]; statements: Json[]; transactions: Json[]; pdfLayouts: Json[] };

const omit = (record: Json, keys: readonly string[]): Json => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

let v3: WorkspaceDocument;

/** A workspace with a card PDF statement, a CSV statement, a saved PDF layout and a remembered identity. */
beforeAll(async () => {
  let doc = freshDoc();
  const spec: CardSpec = {
    statementDate: "2026-01-15" as LocalDate,
    dueDate: "2026-02-10" as LocalDate,
    debitDate: "2026-02-10" as LocalDate,
    previousBalance: 45_000,
    directDebit: "full",
    transactions: [{ received: "2026-01-05" as LocalDate, date: "2026-01-04" as LocalDate, description: "SYNTHETIC CAFE", amount: 450 }],
  };
  const cardRead = await readStatementFile(doc, "card.pdf", hsbcStyleCardPdf(spec), { pdfReader: nodePdfReader });
  if (cardRead.outcome.kind !== "parsed") throw new Error(cardRead.outcome.kind);
  doc = importStatements(doc, [{ fileName: "card.pdf", sha256: cardRead.sha256, parsed: cardRead.outcome.parsed, identity: await identityFor(doc, cardRead.outcome.parsed), chosenAccountId: null }], T0).doc;

  const s = statement({ seed: 7, transactionCount: 4 });
  const csvRead = await readStatementFile(doc, "current.csv", bytes(lloydsStyleCsv(s, "99990001")));
  if (csvRead.outcome.kind !== "parsed") throw new Error(csvRead.outcome.kind);
  doc = importStatements(doc, [{ fileName: "current.csv", sha256: csvRead.sha256, parsed: csvRead.outcome.parsed, identity: await identityFor(doc, csvRead.outcome.parsed), chosenAccountId: null }], T0).doc;

  const foreign = foreignHeadingPdf(statement({ seed: 8, transactionCount: 3 }), "99996060");
  const first = await readStatementFile(doc, "kredit.pdf", foreign, { pdfReader: nodePdfReader });
  if (first.outcome.kind !== "needs-pdf-layout") throw new Error(first.outcome.kind);
  const layout = layoutFromPreview(first.outcome.preview, { name: "SYNTHETIC Kreditbank" }, T0);
  doc = savePdfLayout(doc, layout, T0);
  const read = await readStatementFile(doc, "kredit.pdf", foreign, { pdfPages: first.outcome.pdf.pages, pdfLayout: layout });
  if (read.outcome.kind !== "parsed") throw new Error(read.outcome.kind);
  const current = doc.accounts.find((a) => a.identity?.last4 === "0001");
  doc = importStatements(doc, [{ fileName: "kredit.pdf", sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: current?.id ?? null }], T0).doc;
  v3 = expectValid(doc);
});

describe("the version 3 workspace used here", () => {
  it("has every version 3 addition populated", () => {
    expect(v3.pdfLayouts).toHaveLength(1);
    expect(v3.accounts.flatMap((a) => a.identityAliases).map((a) => a.last4)).toEqual(["6060"]);
    const card = v3.statements.find((s) => s.fileName === "card.pdf");
    expect(card?.fields.length).toBeGreaterThan(5);
    expect(card?.pdf?.kind).toBe("card");
    expect(card?.expectedRepayment?.basis).toBe("full");
    expect(v3.statements.find((s) => s.fileName === "current.csv")).toMatchObject({ pdf: null, fields: [], expectedRepayment: null });
  });
});

describe("migrating version 2 to version 3", () => {
  /** The same workspace as version 2 wrote it. */
  const asV2 = (doc: WorkspaceDocument): Json => {
    const raw = clone(doc);
    for (const key of ["pdfLayouts", "links", "dismissedMatches", "fxRates", "categories", "rules", "beneficiaries", "budgets"]) delete (raw as Json)[key];
    raw.schemaVersion = 2;
    raw.accounts = raw.accounts.map((a) => omit(a, ["identityAliases"]));
    raw.statements = raw.statements.filter((s) => s.format !== "pdf").map((s) => omit(s, ["identity", "fields", "pdf", "expectedRepayment"]));
    raw.transactions = (raw.transactions as Json[])
      .filter((t) => (raw.statements as Json[]).some((s) => s.id === t.statementId) || t.statementId === null)
      .map((t) => omit(t, ["category", "suggestion", "splits"]));
    return raw;
  };

  it("adds empty version 3 fields and changes nothing else", () => {
    const v2 = asV2(v3);
    const result = migrateToCurrent(v2);
    expect(result).toMatchObject({ fromVersion: 2, migrated: true });
    const upgraded = validateWorkspaceDocument(result.document);
    expect(upgraded.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(upgraded.pdfLayouts).toEqual([]);
    expect(upgraded.accounts.every((a) => a.identityAliases.length === 0)).toBe(true);
    expect(upgraded.statements.every((s) => s.identity === null && s.fields.length === 0 && s.pdf === null && s.expectedRepayment === null)).toBe(true);
    // Later versions add their fields empty: no category is invented by an upgrade.
    expect(upgraded.transactions).toEqual((v2.transactions as Json[]).map((t) => ({ ...t, category: null, suggestion: null, splits: null })));
    expect(upgraded.household).toEqual(v3.household);
  });

  it("leaves malformed collections for the validator to reject, never inventing records", () => {
    const migrated = migrateV2ToV3({ schemaVersion: 2, accounts: "nope", statements: 7 });
    expect(migrated).toMatchObject({ schemaVersion: 3, accounts: "nope", statements: 7, pdfLayouts: [] });
    expect(() => validateWorkspaceDocument({ ...clone(v3), accounts: "nope" })).toThrow(InvalidWorkspaceContentError);
  });
});

describe("strict validation of version 3 records", () => {
  const card = () => {
    const raw = clone(v3);
    const index = raw.statements.findIndex((s) => s.fileName === "card.pdf");
    return { raw, st: raw.statements[index] as Json & { fields: Json[]; pdf: Json; expectedRepayment: Json } };
  };
  const reject = (raw: Json, path: RegExp) => {
    let error: unknown = null;
    try {
      validateWorkspaceDocument(raw);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidWorkspaceContentError);
    expect(String((error as Error).message)).toMatch(path);
  };

  it("accepts the workspace exactly as saved", () => {
    expect(validateWorkspaceDocument(clone(v3))).toEqual(v3);
  });

  it.each<[string, (st: ReturnType<typeof card>["st"]) => void, RegExp]>([
    ["a field with an unknown key", (st) => void ((st.fields[0] as Json).key = "net-worth"), /fields\[0\]\.key/],
    ["a field with a negative amount", (st) => void ((st.fields[0] as Json).value = { type: "money", minor: -1, marker: null }), /fields\[0\]\.value\.minor/],
    ["a field with a bad marker", (st) => void ((st.fields[0] as Json).value = { type: "money", minor: 1, marker: "XX" }), /marker/],
    ["a field with a bad rate", (st) => void ((st.fields[0] as Json).value = { type: "rate", percent: "lots" }), /percent/],
    ["a field with a bad date", (st) => void ((st.fields[0] as Json).value = { type: "date", date: "2026-02-30" }), /value\.date/],
    ["a conflict of one value", (st) => void ((st.fields[0] as Json).value = { type: "conflict", count: 1 }), /count/],
    ["a field of unknown type", (st) => void ((st.fields[0] as Json).value = { type: "html" }), /value\.type/],
    ["a field that isn't an object", (st) => void ((st.fields[0] as Json).value = "£1"), /value/],
    ["a field with page 0", (st) => void ((st.fields[0] as Json).page = 0), /fields\[0\]\.page/],
    ["too many fields", (st) => void (st.fields = Array.from({ length: 61 }, () => st.fields[0] as Json)), /fields/],
    ["a full number as the masked number", (st) => void (st.pdf.maskedNumber = "99990042"), /maskedNumber/],
    ["more recognised pages than pages", (st) => void (st.pdf.ocrPages = 5), /ocrPages/],
    ["a confidence over 100", (st) => void (st.pdf.ocrConfidence = 101), /ocrConfidence/],
    ["an unknown statement kind", (st) => void (st.pdf.kind = "mortgage"), /pdf\.kind/],
    ["an extra PDF property", (st) => void (st.pdf.raw = "x"), /pdf/],
    ["PDF facts missing on a PDF statement", (st) => void (st.pdf = null as never), /PDF facts/],
    ["a repayment from a full account number", (st) => void (st.expectedRepayment.fromAccountLast4 = "99991234"), /fromAccountLast4/],
    ["a repayment with an unknown basis", (st) => void (st.expectedRepayment.basis = "whatever"), /basis/],
    ["a negative repayment", (st) => void (st.expectedRepayment.amount = -5), /amount/],
  ])("rejects %s", (_name, mutate, path) => {
    const { raw, st } = card();
    mutate(st);
    reject(raw, path);
  });

  it("rejects PDF facts on a CSV statement", () => {
    const raw = clone(v3);
    const csv = raw.statements.find((s) => s.format !== "pdf");
    if (!csv) throw new Error("setup");
    csv.pdf = { pages: 1, ocrPages: 0, ocrConfidence: null, kind: "deposit", provider: null, maskedNumber: null };
    reject(raw, /PDF facts/);
  });

  it("rejects an alias that is another account's number, a malformed alias, and too many aliases", () => {
    const raw = clone(v3);
    const withAlias = raw.accounts.find((a) => (a.identityAliases as unknown[]).length > 0) as Json & { identityAliases: Json[] };
    const other = raw.accounts.find((a) => a !== withAlias && a.identity !== null) as Json;
    withAlias.identityAliases = [other.identity as Json];
    reject(raw, /same account number/);

    const raw2 = clone(v3);
    const acc2 = raw2.accounts.find((a) => (a.identityAliases as unknown[]).length > 0) as Json & { identityAliases: unknown[] };
    acc2.identityAliases = [null];
    reject(raw2, /identityAliases\[0\]/);

    const raw3 = clone(v3);
    const acc3 = raw3.accounts.find((a) => (a.identityAliases as unknown[]).length > 0) as Json & { identityAliases: unknown[] };
    acc3.identityAliases = Array.from({ length: 51 }, () => acc3.identityAliases[0]);
    reject(raw3, /identityAliases/);
  });

  it.each<[string, (l: Json & { columns: Json[] }) => void, RegExp]>([
    ["a column role used twice", (l) => void ((l.columns[2] as Json).role = "date"), /role twice/],
    ["no description column", (l) => void ((l.columns[1] as Json).role = "ignore"), /date and a description/],
    ["both amount and money in", (l) => void l.columns.push({ role: "moneyIn", from: 9990, to: 10_000 }), /either an amount column/],
    ["overlapping columns", (l) => void ((l.columns[1] as Json).from = 0), /overlaps/],
    ["a column ending before it starts", (l) => void ((l.columns[0] as Json).to = 0), /must be after from/],
    ["a column beyond the page", (l) => void ((l.columns[3] as Json).to = 10_001), /columns\[3\]\.to/],
    ["an unknown role", (l) => void ((l.columns[0] as Json).role = "script"), /role/],
    ["a bad decimal separator", (l) => void (l.decimalSeparator = ";"), /decimalSeparator/],
    ["an unknown kind", (l) => void (l.kind = "unknown"), /kind/],
    ["a bad date order", (l) => void (l.dateOrder = "ydm"), /dateOrder/],
    ["a wrong id kind", (l) => void (l.id = newId("account")), /id/],
    ["too many columns", (l) => void (l.columns = Array.from({ length: 13 }, (_, i) => ({ role: "ignore", from: i * 700, to: i * 700 + 100 }))), /columns/],
  ])("rejects a saved PDF layout with %s", (_name, mutate, path) => {
    const raw = clone(v3);
    mutate(raw.pdfLayouts[0] as Json & { columns: Json[] });
    reject(raw, path);
  });

  it("rejects duplicate layout ids", () => {
    const raw = clone(v3);
    const first = raw.pdfLayouts[0] as Json;
    raw.pdfLayouts = [first, first];
    reject(raw, /pdfLayouts/);
  });
});

describe("cross-record rules (Appendix A)", () => {
  type Rows = Json & { statements: Json[]; transactions: Json[]; accounts: Json[] };
  const base = () => clone(v3) as Rows;
  const imported = (raw: Rows) => raw.transactions.find((t) => t.origin === "import") as Json;
  const reject = (raw: Json, message: RegExp) => expect(() => validateWorkspaceDocument(raw)).toThrow(message);

  it.each<[string, (raw: Rows) => void, RegExp]>([
    ["the same file recorded twice", (raw) => void ((raw.statements[1] as Json).fileSha256 = (raw.statements[0] as Json).fileSha256), /same file is recorded twice/],
    ["a statement for a missing account", (raw) => void ((raw.statements[0] as Json).accountId = newId("account")), /account that does not exist/],
    ["a statement in another currency than its account", (raw) => void ((raw.statements[0] as Json).currency = "EUR"), /currency/],
    ["an imported row without its statement", (raw) => void (imported(raw).statementId = null), /needs its statement/],
    ["an imported row for a missing statement", (raw) => void (imported(raw).statementId = newId("statement")), /statement that does not exist/],
    ["an imported row in another account than its statement", (raw) => void (imported(raw).accountId = raw.accounts.find((a) => a.id !== imported(raw).accountId)?.id), /differs from its statement's account/],
    ["an imported row without its source row", (raw) => void (imported(raw).sourceRow = null), /source row/],
    ["a manual row with a statement", (raw) => void (imported(raw).origin = "manual"), /manual transaction has no statement/],
    ["a duplicate of a missing row", (raw) => void (imported(raw).duplicateOf = newId("transaction")), /does not exist/],
    ["a row that duplicates itself", (raw) => void (imported(raw).duplicateOf = imported(raw).id), /does not exist/],
  ])("rejects %s", (_name, mutate, message) => {
    const raw = base();
    mutate(raw);
    reject(raw, message);
  });

  it("rejects a manual row without an account or marked as a duplicate, and duplicates of duplicates or across accounts", () => {
    const manual = (over: Json): Rows => {
      const raw = base();
      const account = raw.accounts.find((a) => a.currency === "GBP") as Json;
      raw.transactions = [...raw.transactions, { ...imported(raw), id: newId("transaction"), origin: "manual", statementId: null, sourceRow: null, sourcePage: null, accountId: account.id, duplicateOf: null, ...over }];
      return raw;
    };
    reject(manual({ accountId: null }), /needs an account/);
    reject(manual({ duplicateOf: imported(base()).id }), /never marked as duplicates/);

    const rows = base();
    const busiest = rows.accounts.map((acc) => rows.transactions.filter((t) => t.accountId === acc.id)).sort((x, y) => y.length - x.length)[0] ?? [];
    const sameAccount = busiest.filter((t) => t.origin === "import");
    const [a, b, c] = sameAccount as [Json, Json, Json];
    b.duplicateOf = a.id;
    c.duplicateOf = b.id;
    reject(rows, /itself a duplicate/);

    const across = base();
    const first = imported(across);
    const elsewhere = across.transactions.find((t) => t.origin === "import" && t.accountId !== first.accountId && t.currency === first.currency) as Json;
    elsewhere.duplicateOf = first.id;
    reject(across, /another account/);
  });
});
