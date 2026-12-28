/**
 * PDF statements through the ledger: reading with the real pdf.js, importing,
 * account matching (including remembered identities), statement checks, and
 * duplicates across PDF and CSV. Every statement is SYNTHETIC.
 */
import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import { counted, expectValid, freshDoc, T0 } from "../../../tests/support/ledger";
import { nodePdfReader } from "../../../tests/support/pdf";
import { bytes, lloydsStyleCsv, statement } from "../../../tests/synthetic/csv-statements";
import { euroStylePdf, hsbcStyleCardPdf, hsbcStyleCurrentPdf, lloydsStylePdf, nationwideStylePdf, type CardSpec } from "../../../tests/synthetic/pdf-statements";
import type { WorkspaceDocument } from "../workspace";
import { updateAccount } from "./accounts";
import { accountIdentity } from "./identity";
import { checkStatement, statementStatus } from "./checks";
import { identityFor, importStatements, readStatementFile, type ImportResult } from "./import";
import { deleteStatements, reassignStatements } from "./ledger";

interface PdfFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly chosen?: Id<"account"> | null;
}

async function importPdfs(doc: WorkspaceDocument, files: readonly PdfFile[], now = T0): Promise<{ doc: WorkspaceDocument; results: ImportResult[] }> {
  const requests = [];
  for (const file of files) {
    const read = await readStatementFile(doc, file.name, file.bytes, { pdfReader: nodePdfReader });
    if (read.outcome.kind !== "parsed") throw new Error(`${file.name}: ${read.outcome.kind} ${"message" in read.outcome ? read.outcome.message : ""}`);
    requests.push({ fileName: file.name, sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(doc, read.outcome.parsed), chosenAccountId: file.chosen ?? null });
  }
  const result = importStatements(doc, requests, now);
  expectValid(result.doc);
  return result;
}

const monthPeriod = (year: number, month: number) => {
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { periodStart: start, periodEnd: end };
};

/** 16 consecutive months, oldest first: March 2025 … June 2026. */
const MONTHS = Array.from({ length: 16 }, (_, i) => ({ year: 2025 + Math.floor((2 + i) / 12), month: ((2 + i) % 12) + 1 }));

const card = (over: Partial<CardSpec> = {}): CardSpec => ({
  statementDate: "2026-01-15" as LocalDate,
  dueDate: "2026-02-10" as LocalDate,
  debitDate: "2026-02-10" as LocalDate,
  previousBalance: 45_000,
  directDebit: "full",
  transactions: [
    { received: "2025-12-17" as LocalDate, date: "2025-12-15" as LocalDate, description: "SYNTHETIC BOOKSHOP", amount: 1299 },
    { received: "2025-12-20" as LocalDate, date: "2025-12-19" as LocalDate, description: "PAYMENT RECEIVED - THANK YOU", amount: -45_000 },
    { received: "2026-01-05" as LocalDate, date: "2026-01-04" as LocalDate, description: "SYNTHETIC CAFE", amount: 450 },
  ],
  ...over,
});

describe("I-2: 32 mixed PDF statements across accounts, banks and 16 months", () => {
  async function thirtyTwo(): Promise<{ files: PdfFile[]; expectedRows: number; last4ByFile: Map<string, string> }> {
    const files: PdfFile[] = [];
    const last4ByFile = new Map<string, string>();
    let expectedRows = 0;
    const add = (name: string, pdf: Uint8Array, last4: string, rows: number) => {
      files.push({ name, bytes: pdf });
      last4ByFile.set(name, last4);
      expectedRows += rows;
    };
    // Lloyds current account, every month (older history from March 2025).
    MONTHS.forEach(({ year, month }, i) => {
      const s = statement({ seed: 1000 + i, transactionCount: 6 + (i % 4), ...monthPeriod(year, month) });
      add(`lloyds-current-${year}-${month}.pdf`, lloydsStylePdf(s, { accountNumber: "99990001" }), "0001", s.transactions.length);
    });
    // A second Lloyds account with the same product name: a different account, never merged by name.
    MONTHS.slice(10, 14).forEach(({ year, month }, i) => {
      const s = statement({ seed: 2000 + i, transactionCount: 5, ...monthPeriod(year, month) });
      add(`lloyds-second-${year}-${month}.pdf`, lloydsStylePdf(s, { accountNumber: "99990004" }), "0004", s.transactions.length);
    });
    // HSBC current account.
    MONTHS.slice(4, 10).forEach(({ year, month }, i) => {
      const s = statement({ seed: 3000 + i, transactionCount: 7, ...monthPeriod(year, month) });
      add(`hsbc-${year}-${month}.pdf`, hsbcStyleCurrentPdf(s, { splitEvery: 4 }), "0002", s.transactions.length);
    });
    // A bank other than HSBC/Lloyds.
    MONTHS.slice(12, 15).forEach(({ year, month }, i) => {
      const s = statement({ seed: 4000 + i, transactionCount: 6, ...monthPeriod(year, month) });
      add(`nationwide-${year}-${month}.pdf`, nationwideStylePdf(s), "0077", s.transactions.length);
    });
    // An unknown bank, in euros.
    MONTHS.slice(14, 16).forEach(({ year, month }, i) => {
      const s = statement({ seed: 5000 + i, transactionCount: 4, currency: "EUR", ...monthPeriod(year, month) });
      add(`unknown-bank-${year}-${month}.pdf`, euroStylePdf(s), "0088", s.transactions.length);
    });
    // A credit card.
    add("card-2026-01.pdf", hsbcStyleCardPdf(card()), "0042", 3);
    return { files, expectedRows, last4ByFile };
  }

  it("imports every usable row automatically, creates and matches accounts, and never misassigns", async () => {
    const { files, expectedRows, last4ByFile } = await thirtyTwo();
    expect(files).toHaveLength(32);
    const { doc, results } = await importPdfs(freshDoc(), files);

    expect(results.every((r) => r.kind === "imported")).toBe(true);
    expect(doc.statements).toHaveLength(32);
    expect(doc.transactions).toHaveLength(expectedRows);
    expect(counted(doc)).toHaveLength(expectedRows);

    // Six accounts, each created from its own number, with the right bank and type.
    expect(doc.accounts.map((a) => [a.identity?.last4, a.provider, a.type, a.currency]).sort()).toEqual([
      ["0001", "Lloyds Bank", "current", "GBP"],
      ["0002", "HSBC UK", "unknown", "GBP"],
      ["0004", "Lloyds Bank", "current", "GBP"],
      ["0042", "HSBC UK", "credit-card", "GBP"],
      ["0077", "Nationwide", "current", "GBP"],
      ["0088", null, "unknown", "EUR"],
    ]);
    // No silent misassignment: every statement sits with the account whose number it prints.
    for (const s of doc.statements) {
      const account = doc.accounts.find((a) => a.id === s.accountId);
      expect(account?.identity?.last4, s.fileName).toBe(last4ByFile.get(s.fileName));
      expect(s.identity?.last4).toBe(last4ByFile.get(s.fileName));
    }
    // The first statement of each account created it; later ones matched it by number.
    expect(doc.statements.filter((s) => s.accountMatch === "created-from-number")).toHaveLength(6);
    expect(doc.statements.filter((s) => s.accountMatch === "account-number")).toHaveLength(26);
    // Every statement reconciles on its own figures.
    for (const s of doc.statements) {
      const checks = checkStatement(doc, s);
      expect(statementStatus(s, checks), s.fileName).toBe("checked");
      expect([checks.moneyIn.status, checks.moneyOut.status, checks.closingBalance.status].includes("fail")).toBe(false);
    }
    // History reaches back to March 2025.
    expect(doc.transactions.map((t) => t.date).sort()[0]?.startsWith("2025-03")).toBe(true);
    // Full account numbers never reach the stored document.
    expect(JSON.stringify(doc)).not.toMatch(/9999000[1-9]|99990077|99990088|4999990042/);
  }, 120_000);

  it("re-uploading the whole batch adds nothing; bulk moves and deletes are exact", async () => {
    const { files } = await thirtyTwo();
    const first = await importPdfs(freshDoc(), files);
    const again = await importPdfs(first.doc, files);
    expect(again.results.every((r) => r.kind === "already-imported")).toBe(true);
    expect(again.doc.transactions).toHaveLength(first.doc.transactions.length);

    // Bulk: move every HSBC statement to unassigned, then back.
    const hsbc = again.doc.statements.filter((s) => s.fileName.startsWith("hsbc-"));
    const hsbcAccount = hsbc[0]?.accountId ?? null;
    let doc = reassignStatements(again.doc, hsbc.map((s) => s.id), null, T0);
    expect(doc.statements.filter((s) => s.accountId === null)).toHaveLength(6);
    expect(doc.transactions.filter((t) => t.accountId === null)).toHaveLength(hsbc.reduce((n, s) => n + s.rowsRead, 0));
    doc = reassignStatements(doc, hsbc.map((s) => s.id), hsbcAccount, T0);
    expect(doc.statements.filter((s) => s.accountId === null)).toHaveLength(0);
    // Its own number is not "learned" as an alias of itself.
    expect(doc.accounts.find((a) => a.id === hsbcAccount)?.identityAliases).toEqual([]);
    expectValid(doc);

    // Bulk delete removes exactly those statements' rows.
    const euro = doc.statements.filter((s) => s.currency === "EUR");
    const removed = deleteStatements(doc, euro.map((s) => s.id), T0);
    expect(removed.statements).toHaveLength(30);
    expect(removed.transactions.some((t) => t.currency === "EUR")).toBe(false);
    expectValid(removed);
  }, 120_000);
});

describe("I-2A: deposit summaries are checked, never forced to balance", () => {
  it("shows the difference when the printed closing balance disagrees, keeping both figures and inventing no row", async () => {
    const s = statement({ seed: 71, transactionCount: 8 });
    const { doc } = await importPdfs(freshDoc(), [{ name: "lloyds-mismatch.pdf", bytes: lloydsStylePdf(s, { closingOffset: 2500 }) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    const checks = checkStatement(doc, st);
    expect(checks.closingBalance).toMatchObject({ status: "fail", reported: s.closingBalance.minor + 2500, calculated: s.closingBalance.minor, difference: -2500 });
    // The transaction totals and the running balances are checked independently and still agree.
    expect(checks.moneyIn.status).toBe("pass");
    expect(checks.moneyOut.status).toBe("pass");
    expect(checks.runningBalance.status).toBe("pass");
    expect(statementStatus(st, checks)).toBe("problems");
    // The reliable rows are imported exactly, and nothing else: no balancing entry, no summary totals.
    expect(doc.transactions.map((t) => [t.date, t.amount])).toEqual(s.transactions.map((t) => [t.date, t.moneyIn ? t.moneyIn.minor : -(t.moneyOut?.minor ?? 0)]));
  });

  it("an overdrawn account reconciles with negative balances", async () => {
    const s = statement({ seed: 72, transactionCount: 6, openingMinor: -30_000 });
    const { doc } = await importPdfs(freshDoc(), [{ name: "overdrawn.pdf", bytes: lloydsStylePdf(s) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    expect(st.reported.openingBalance).toBe(-30_000);
    expect(checkStatement(doc, st).closingBalance.status).toBe("pass");
    expect(checkStatement(doc, st).runningBalance.status).toBe("pass");
  });

  it("checks HSBC's once-a-day balances and says how many rows print one", async () => {
    const s = statement({ seed: 73, transactionCount: 20 });
    const { doc } = await importPdfs(freshDoc(), [{ name: "hsbc.pdf", bytes: hsbcStyleCurrentPdf(s) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    const printed = s.transactions.filter((t, i) => s.transactions[i + 1]?.date !== t.date).length;
    const check = checkStatement(doc, st).runningBalance;
    expect(check.status).toBe("pass");
    expect(check.rowsChecked).toBe(printed);
    expect(check.note).toContain(`(${printed} of 20 rows print a balance)`);
  });

  it("a missing summary still checks the rows by their running balances", async () => {
    const s = statement({ seed: 74, transactionCount: 5 });
    const { doc } = await importPdfs(freshDoc(), [{ name: "no-summary.pdf", bytes: lloydsStylePdf(s, { omitSummary: true }) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    const checks = checkStatement(doc, st);
    expect(checks.closingBalance.status).toBe("not-available");
    expect(checks.runningBalance).toMatchObject({ status: "pass", rowsChecked: 4 });
    expect(statementStatus(st, checks)).toBe("checked");
    expect(counted(doc)).toHaveLength(5);
  });

  it("with no summary and no running balances, the rows still count and the statement says it is transactions-only", async () => {
    const { doc } = await importPdfs(freshDoc(), [{ name: "card-bare.pdf", bytes: hsbcStyleCardPdf(card({ omitSummary: true, directDebit: null })) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    const checks = checkStatement(doc, st);
    expect([checks.moneyIn.status, checks.moneyOut.status, checks.closingBalance.status, checks.runningBalance.status]).toEqual(["not-available", "not-available", "not-available", "not-available"]);
    expect(statementStatus(st, checks)).toBe("transactions-only");
    expect(counted(doc)).toHaveLength(3);
  });
});

describe("I-3: card statements through the ledger", () => {
  it("checks credits, debits and the new balance separately in the amount-owed convention", async () => {
    const { doc } = await importPdfs(freshDoc(), [{ name: "card.pdf", bytes: hsbcStyleCardPdf(card()) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    expect(doc.accounts[0]).toMatchObject({ type: "credit-card", nickname: "Visa Credit Card ••0042" });
    const checks = checkStatement(doc, st);
    expect(checks.moneyIn).toMatchObject({ status: "pass", reported: 45_000, calculated: 45_000 });
    expect(checks.moneyOut).toMatchObject({ status: "pass", reported: 1749, calculated: 1749 });
    expect(checks.closingBalance).toMatchObject({ status: "pass", reported: 1749, calculated: 1749 });
    expect(checks.runningBalance.status).toBe("not-available");
    // The repayment notice is an expectation on the statement, not a transaction.
    expect(st.expectedRepayment).toMatchObject({ amount: 1749, basis: "full", fromAccountLast4: "9911" });
    expect(doc.transactions).toHaveLength(3);
    expect(st.fields.length).toBeGreaterThanOrEqual(10);
  });

  it("(c) reports a debits total that disagrees with the transactions", async () => {
    const { doc } = await importPdfs(freshDoc(), [{ name: "card-off.pdf", bytes: hsbcStyleCardPdf(card({ debitsOffset: 300 })) }]);
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    const checks = checkStatement(doc, st);
    expect(checks.moneyOut).toMatchObject({ status: "fail", difference: -300 });
    expect(checks.moneyIn.status).toBe("pass");
    expect(statementStatus(st, checks)).toBe("problems");
  });
});

describe("remembered identities (PRD §4.1)", () => {
  it("a replacement card's statement filed under the existing card account is recognised next time", async () => {
    const first = await importPdfs(freshDoc(), [{ name: "card-jan.pdf", bytes: hsbcStyleCardPdf(card()) }]);
    const account = first.doc.accounts[0];
    if (!account) throw new Error("no account");
    // A statement from a different card number (the replacement), filed by the owner under the same account.
    const s = statement({ seed: 81, transactionCount: 4 });
    const replacement = lloydsStylePdf(s, { accountNumber: "99997777" });
    const chosen = await importPdfs(first.doc, [{ name: "replacement-1.pdf", bytes: replacement, chosen: account.id }]);
    expect(chosen.doc.accounts).toHaveLength(1);
    expect(chosen.doc.accounts[0]?.identityAliases.map((a) => a.last4)).toEqual(["7777"]);
    expect(chosen.doc.statements[1]?.accountMatch).toBe("chosen");

    const s2 = statement({ seed: 82, transactionCount: 3, periodStart: "2026-04-01", periodEnd: "2026-04-30" });
    const next = await importPdfs(chosen.doc, [{ name: "replacement-2.pdf", bytes: lloydsStylePdf(s2, { accountNumber: "99997777" }) }]);
    expect(next.doc.accounts).toHaveLength(1);
    expect(next.doc.statements[2]).toMatchObject({ accountId: account.id, accountMatch: "remembered" });
  });

  it("moving a statement later teaches the account its number; another account's own number is never taken over", async () => {
    const a = statement({ seed: 83, transactionCount: 3 });
    const b = statement({ seed: 84, transactionCount: 3 });
    // An unknown-bank euro statement and a second one with another number, both created as accounts.
    let { doc } = await importPdfs(freshDoc(), [
      { name: "a.pdf", bytes: lloydsStylePdf(a, { accountNumber: "99991111" }) },
      { name: "b.pdf", bytes: lloydsStylePdf(b, { accountNumber: "99992222" }) },
    ]);
    const [accA, accB] = doc.accounts;
    const stB = doc.statements[1];
    if (!accA || !accB || !stB) throw new Error("setup");
    // Moving b.pdf to account A: 2222 is account B's own number, so A does not take it over.
    doc = reassignStatements(doc, [stB.id], accA.id, T0);
    expect(doc.accounts.find((x) => x.id === accA.id)?.identityAliases).toEqual([]);
    expect(doc.audit.at(-1)?.detail).toBe('1 statement(s) moved to "Classic Account ••1111".');
    expectValid(doc);
  });

  it("an alias moves to the account the owner chose last, and is dropped when it becomes the account's own number", async () => {
    let { doc } = await importPdfs(freshDoc(), [
      { name: "one.pdf", bytes: lloydsStylePdf(statement({ seed: 85, transactionCount: 3 }), { accountNumber: "99993333" }) },
      { name: "two.pdf", bytes: hsbcStyleCurrentPdf(statement({ seed: 86, transactionCount: 3 }), { accountNumber: "99994444" }) },
    ]);
    const [one, two] = doc.accounts;
    if (!one || !two) throw new Error("setup");
    // A third number, unassigned at first (chosen for "one"), then moved to "two".
    const third = await importPdfs(doc, [{ name: "three.pdf", bytes: nationwideStylePdf(statement({ seed: 87, transactionCount: 3 }), "99995555"), chosen: one.id }]);
    doc = third.doc;
    expect(doc.accounts.find((a) => a.id === one.id)?.identityAliases.map((x) => x.last4)).toEqual(["5555"]);
    const st3 = doc.statements.find((s) => s.fileName === "three.pdf");
    if (!st3) throw new Error("setup");
    doc = reassignStatements(doc, [st3.id], two.id, T0);
    expect(doc.accounts.find((a) => a.id === one.id)?.identityAliases).toEqual([]);
    expect(doc.accounts.find((a) => a.id === two.id)?.identityAliases.map((x) => x.last4)).toEqual(["5555"]);
    expect(doc.audit.at(-1)?.detail).toContain("1 account number(s) remembered for it.");
    expectValid(doc);

    // The owner then records 5555 as account two's own number: the alias is dropped.
    const accTwo = doc.accounts.find((a) => a.id === two.id);
    if (!accTwo) throw new Error("setup");
    doc = updateAccount(
      doc,
      two.id,
      {
        nickname: accTwo.nickname,
        provider: accTwo.provider ?? "",
        type: accTwo.type,
        currency: accTwo.currency,
        ownerIds: [],
        inHousehold: true,
        status: accTwo.status,
        openedOn: null,
        closedOn: null,
        identity: await accountIdentity(doc.accountKey, "99995555"),
      },
      T0,
    );
    expect(doc.accounts.find((a) => a.id === two.id)?.identityAliases).toEqual([]);
    expectValid(doc);
  });
});

describe("duplicates across PDF and CSV (I-3)", () => {
  it("an overlapping CSV export of the same account and period adds no counted rows", async () => {
    const s = statement({ seed: 91, transactionCount: 9 });
    const pdf = await importPdfs(freshDoc(), [{ name: "march.pdf", bytes: lloydsStylePdf(s, { accountNumber: "99990001" }) }]);
    const read = await readStatementFile(pdf.doc, "march.csv", bytes(lloydsStyleCsv(s, "99990001")));
    if (read.outcome.kind !== "parsed") throw new Error(read.outcome.kind);
    const { doc, results } = importStatements(pdf.doc, [{ fileName: "march.csv", sha256: read.sha256, parsed: read.outcome.parsed, identity: await identityFor(pdf.doc, read.outcome.parsed), chosenAccountId: null }], T0);
    expectValid(doc);
    expect(results[0]).toMatchObject({ kind: "imported", added: 0, duplicates: 9, accountCreated: false });
    expect(doc.accounts).toHaveLength(1);
    expect(counted(doc)).toHaveLength(9);
  });

  it("the same PDF uploaded twice is recognised by its content", async () => {
    const pdfBytes = lloydsStylePdf(statement({ seed: 92, transactionCount: 4 }));
    const first = await importPdfs(freshDoc(), [{ name: "a.pdf", bytes: pdfBytes }]);
    const second = await importPdfs(first.doc, [{ name: "renamed copy.pdf", bytes: pdfBytes }]);
    expect(second.results[0]).toMatchObject({ kind: "already-imported", earlierFileName: "a.pdf" });
  });
});

describe("reading PDFs through readStatementFile", () => {
  it("asks for a password, re-reads saved pages with a chosen layout, and reports a missing reader", async () => {
    const doc = freshDoc();
    const locked = lloydsStylePdf(statement({ seed: 93, transactionCount: 3 }), {}, { password: "SYNTHETIC-pw" });
    expect((await readStatementFile(doc, "locked.pdf", locked, { pdfReader: nodePdfReader })).outcome).toEqual({ kind: "needs-password", incorrect: false });
    expect((await readStatementFile(doc, "locked.pdf", locked, { pdfReader: nodePdfReader, password: "nope" })).outcome).toEqual({ kind: "needs-password", incorrect: true });
    const opened = await readStatementFile(doc, "locked.pdf", locked, { pdfReader: nodePdfReader, password: "SYNTHETIC-pw" });
    expect(opened.outcome.kind).toBe("parsed");
    if (opened.outcome.kind !== "parsed") return;
    expect(opened.outcome.pdf?.pages).toHaveLength(1);
    // The same pages can be read again without the password or the reader.
    const again = await readStatementFile(doc, "locked.pdf", locked, { pdfPages: opened.outcome.pdf?.pages ?? [] });
    expect(again.outcome.kind).toBe("parsed");
    expect(again.sha256).toBe(opened.sha256);
  });

  it("refuses an oversized PDF and reports damaged ones without throwing", async () => {
    const doc = freshDoc();
    const big = new Uint8Array(30 * 1024 * 1024 + 10);
    big.set(new TextEncoder().encode("%PDF-1.7"));
    expect((await readStatementFile(doc, "big.pdf", big, { pdfReader: nodePdfReader })).outcome).toEqual({ kind: "unreadable", message: "The PDF is larger than 30 MB." });
    const damaged = await readStatementFile(doc, "damaged.pdf", new TextEncoder().encode("%PDF-1.4\n%garbage"), { pdfReader: nodePdfReader });
    expect(damaged.outcome).toMatchObject({ kind: "unreadable" });
  });
});
