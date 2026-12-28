/**
 * Replacing a statement with a corrected file (PRD §7.3): the owner's
 * choices and confirmed matches survive, nothing is counted twice, and a
 * file that can't stand in for the old one changes nothing. SYNTHETIC data.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, readRequest, setKey, T0 } from "../../../tests/support/ledger";
import { hsbcCard, joint, lloyds, templateStatement, type Row, type StatementSpec } from "../../../tests/synthetic/household";
import type { Id } from "../ids";
import { confirmMatches, dismissSuggestion, linkTransactions, unlinkMatch } from "../reconcile";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import { describeResult, replaceStatement } from "./import";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

const CARD = hsbcCard([
  { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "500.00" },
  { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" },
]);
const LLOYDS_ROWS: Row[] = [
  { date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" },
  { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
  { date: "2026-04-12", description: "SYNTHETIC CAFE", out: "4.50" },
];

const row = (doc: WorkspaceDocument, description: string): Transaction => {
  const found = counted(doc).filter((t) => t.description === description);
  if (found.length !== 1) throw new Error(`expected one row "${description}", found ${found.length}`);
  return found[0] as Transaction;
};

async function setUp() {
  const doc = (await importFiles(freshDoc(), [file("card.csv", CARD), file("lloyds.csv", lloyds(LLOYDS_ROWS))])).doc;
  const statement = doc.statements.find((s) => s.fileName === "lloyds.csv");
  if (!statement) throw new Error("no statement");
  return { doc, oldId: statement.id };
}

describe("replaceStatement", () => {
  it("swaps in the corrected file and carries the owner's choices and confirmed matches", async () => {
    const setup = await setUp();
    const oldId = setup.oldId;
    let doc = setup.doc;
    const link = doc.links[0];
    if (!link) throw new Error("expected an automatic match");
    doc = confirmMatches(doc, [link.id], later(1));
    doc = setKey(doc, [row(doc, "SYNTHETIC EMPLOYER SALARY").id], "salary", later(2));

    const corrected = file("lloyds-corrected.csv", lloyds([...LLOYDS_ROWS, { date: "2026-04-20", description: "SYNTHETIC BAKERY", out: "3.20" }]));
    const { doc: next, result } = replaceStatement(doc, oldId, await readRequest(doc, corrected), later(3));
    expectValid(next);
    expect(result).toMatchObject({ kind: "replaced", kept: 3, carried: 1, linksKept: 1, linksDropped: 0 });
    if (result.kind !== "replaced") throw new Error("not replaced");
    expect(result.message).toBe("lloyds.csv was replaced by lloyds-corrected.csv. 3 of 3 rows are the same in both files; 1 of your choices and 1 match(es) were kept.");

    expect(next.statements.map((s) => s.fileName).sort()).toEqual(["card.csv", "lloyds-corrected.csv"]);
    expect(next.transactions.some((t) => t.statementId === oldId)).toBe(false);
    expect(counted(next)).toHaveLength(6);
    expect(row(next, "SYNTHETIC EMPLOYER SALARY")).toMatchObject({ category: { source: "owner", categoryId: catId(next, "salary") }, statementId: result.statementId });
    expect(next.links).toHaveLength(1);
    expect(next.links[0]).toMatchObject({ confirmed: true, outIds: [row(next, "HSBC CREDIT CARD").id], inIds: [row(next, "PAYMENT RECEIVED - THANK YOU").id] });
    expect(next.audit.some((a) => a.action === "statement.deleted" && a.detail.includes("replaced by a corrected file; 1 choice(s) and 1 match(es) carried over"))).toBe(true);
  });

  it("drops a kept match whose row changed in the corrected file, and says so", async () => {
    const setup = await setUp();
    const oldId = setup.oldId;
    let doc = setup.doc;
    doc = confirmMatches(doc, doc.links.map((l) => l.id), later(1));
    const changed = LLOYDS_ROWS.map((r) => (r.description === "HSBC CREDIT CARD" ? { ...r, out: "499.00" } : r));
    const { doc: next, result } = replaceStatement(doc, oldId, await readRequest(doc, file("fixed.csv", lloyds(changed))), later(2));
    expectValid(next);
    expect(result).toMatchObject({ kind: "replaced", kept: 2, carried: 0, linksKept: 0, linksDropped: 1 });
    if (result.kind !== "replaced") throw new Error("not replaced");
    expect(result.message).toContain(", and 1 match(es) whose rows changed were removed.");
    expect(next.links).toHaveLength(0);
  });

  it("lets an automatic match be made again from the new rows", async () => {
    const { doc, oldId } = await setUp();
    const corrected = file("again.csv", lloyds([...LLOYDS_ROWS, { date: "2026-04-21", description: "SYNTHETIC LIBRARY", out: "1.00" }]));
    const { doc: next, result } = replaceStatement(doc, oldId, await readRequest(doc, corrected), later(1));
    expect(result).toMatchObject({ kind: "replaced", linksKept: 0, linksDropped: 1 });
    expect(next.links).toHaveLength(1);
    expect(next.links[0]?.outIds).toEqual([row(next, "HSBC CREDIT CARD").id]);
  });

  it("keeps an owner's link, and the first link wins when the import also matched the same row", async () => {
    const setup = await setUp();
    const oldId = setup.oldId;
    let doc = setup.doc;
    const link = doc.links[0];
    if (!link) throw new Error("expected a match");
    doc = unlinkMatch(doc, link.id, later(1));
    doc = linkTransactions(doc, [row(doc, "HSBC CREDIT CARD").id, row(doc, "PAYMENT RECEIVED - THANK YOU").id], later(2)).doc;
    expect(doc.links[0]?.origin).toBe("owner");
    const corrected = file("owner.csv", lloyds([...LLOYDS_ROWS, { date: "2026-04-22", description: "SYNTHETIC MUSEUM", out: "2.00" }]));
    const { doc: next, result } = replaceStatement(doc, oldId, await readRequest(doc, corrected), later(3));
    expectValid(next);
    expect(result).toMatchObject({ kind: "replaced", linksKept: 1 });
    expect(next.links).toHaveLength(1);
    expect(next.links[0]?.origin).toBe("owner");
  });

  it("moves dismissed pairs to the new rows so they stay dismissed", async () => {
    // Two same-amount candidates: the owner says one is not a match.
    let doc = (
      await importFiles(freshDoc(), [
        file("lloyds.csv", lloyds([{ date: "2026-04-10", description: "SYNTHETIC TRANSFER OUT", out: "75.00" }])),
        file("joint.csv", joint([{ date: "2026-04-11", description: "SYNTHETIC TRANSFER IN", in: "75.00" }])),
      ])
    ).doc;
    const out = row(doc, "SYNTHETIC TRANSFER OUT").id;
    const inn = row(doc, "SYNTHETIC TRANSFER IN").id;
    const existing = doc.links[0];
    doc = existing ? unlinkMatch(doc, existing.id, later(1)) : dismissSuggestion(doc, { outIds: [out], inIds: [inn] }, later(1));
    expect(doc.dismissedMatches).toHaveLength(1);
    const oldId = doc.statements.find((s) => s.fileName === "lloyds.csv")?.id as Id<"statement">;
    const corrected = file("lloyds2.csv", lloyds([{ date: "2026-04-10", description: "SYNTHETIC TRANSFER OUT", out: "75.00" }, { date: "2026-04-15", description: "SYNTHETIC SHOP", out: "1.00" }]));
    const { doc: next } = replaceStatement(doc, oldId, await readRequest(doc, corrected), later(2));
    expectValid(next);
    const newOut = row(next, "SYNTHETIC TRANSFER OUT").id;
    expect(next.dismissedMatches[0]?.ids).toEqual([newOut, inn].sort());
    expect(next.links).toHaveLength(0);
  });

  it("refuses a missing statement, the same file, a file already uploaded and a file for another account", async () => {
    const { doc, oldId } = await setUp();
    const same = await readRequest(doc, file("lloyds.csv", lloyds(LLOYDS_ROWS)));
    expect(replaceStatement(doc, "stm_00000000-0000-4000-8000-000000000000" as Id<"statement">, same, T0)).toEqual({
      doc,
      result: { kind: "failed", message: "That statement is no longer in this workspace." },
    });
    expect(replaceStatement(doc, oldId, same, T0).result).toEqual({ kind: "failed", message: "This is the same file as the statement it would replace, so nothing changed." });
    const card = await readRequest(doc, file("card-again.csv", CARD));
    expect(replaceStatement(doc, oldId, card, T0).result).toEqual({ kind: "failed", message: "This file is already uploaded as card.csv." });
    // A file whose account number is another household account's.
    const withJoint = (await importFiles(doc, [file("joint.csv", joint([{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }]))])).doc;
    const jointAgain = await readRequest(withJoint, file("joint-2.csv", joint([{ date: "2026-04-03", description: "SYNTHETIC GAS", out: "60.00" }])));
    const refused = replaceStatement(withJoint, oldId, jointAgain, T0);
    expect(refused.doc).toBe(withJoint);
    expect(refused.result).toEqual({ kind: "failed", message: 'This file is for "SYNTHETIC Joint household", not "SYNTHETIC Lloyds current". Upload it as a new statement instead.' });
    // A file whose account number isn't in the workspace at all.
    const unknown = await readRequest(doc, file("other.csv", lloyds([{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }], { number: "99998888" })));
    expect(replaceStatement(doc, oldId, unknown, T0).result).toEqual({
      kind: "failed",
      message: 'The account number in this file (ending 8888) isn\'t the one for "SYNTHETIC Lloyds current". Upload it as a new statement instead.',
    });
    // A file in another currency.
    const euro = await readRequest(doc, file("euro.csv", lloyds([{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }], { currency: "EUR" })));
    const euroResult = replaceStatement(doc, oldId, euro, T0);
    expect(euroResult.doc).toBe(doc);
    expect(euroResult.result).toMatchObject({ kind: "failed" });
  });

  it("replaces a statement that has no account yet", async () => {
    const text = templateStatement({ provider: "", nickname: "", type: "current", number: "", rows: [{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }] });
    const doc = (await importFiles(freshDoc(), [{ name: "loose.csv", text }])).doc;
    const old = doc.statements[0];
    if (!old) throw new Error("no statement");
    expect(old.accountId).toBeNull();
    const fixedText = templateStatement({ provider: "", nickname: "", type: "current", number: "", rows: [{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }, { date: "2026-04-03", description: "SYNTHETIC GAS", out: "60.00" }] });
    const { doc: next, result } = replaceStatement(doc, old.id, await readRequest(doc, { name: "loose-2.csv", text: fixedText }), later(1));
    expectValid(next);
    expect(result).toMatchObject({ kind: "replaced", kept: 1 });
    expect(next.statements).toHaveLength(1);
    expect(counted(next)).toHaveLength(2);
  });

  it("describes each import result in one plain line", () => {
    const base = { kind: "imported" as const, fileName: "a.csv", statementId: "stmt_x" as Id<"statement">, accountId: "acct_x" as never, accountText: "SYNTHETIC current", accountCreated: true, unassignedReason: null };
    expect(describeResult({ ...base, added: 1, duplicates: 2, skipped: 1 })).toBe("a.csv: 1 new transaction, 2 already in your records (not counted twice), 1 row could not be read. Account: new account SYNTHETIC current.");
    expect(describeResult({ ...base, accountCreated: false, added: 3, duplicates: 0, skipped: 2 })).toBe("a.csv: 3 new transactions, 2 rows could not be read. Account: SYNTHETIC current.");
    expect(describeResult({ ...base, accountId: null, unassignedReason: "Choose the account.", added: 0, duplicates: 0, skipped: 0 })).toBe("a.csv: 0 new transactions. Account: no account yet: Choose the account.");
    expect(describeResult({ ...base, accountId: null, added: 1, duplicates: 0, skipped: 0 })).toBe("a.csv: 1 new transaction. Account: no account yet.");
    expect(describeResult({ kind: "already-imported", fileName: "b.csv", statementId: base.statementId, earlierFileName: "b.csv" })).toBe("b.csv has already been uploaded. No new transactions were added.");
    expect(describeResult({ kind: "already-imported", fileName: "c.csv", statementId: base.statementId, earlierFileName: "b.csv" })).toBe("c.csv is identical to b.csv, which has already been uploaded. No new transactions were added.");
    expect(describeResult({ kind: "failed", fileName: "d.csv", message: "No." })).toBe("d.csv: No.");
  });
});
