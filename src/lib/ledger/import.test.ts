import { describe, expect, it } from "vitest";
import { counted, expectValid, freshDoc, importFiles, later, T0 } from "../../../tests/support/ledger";
import {
  bytes,
  FAKE_ACCOUNT_A,
  FAKE_ACCOUNT_B,
  hsbcStyleCsv,
  lloydsStyleCsv,
  statement,
  TEMPLATE_HEADER,
  templateCsv,
  unknownLayoutCsv,
} from "../../../tests/synthetic/csv-statements";
import { parseCsv } from "../csv/parse";
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import {
  addAccount,
  addManualTransaction,
  allLayouts,
  BUILT_IN_LAYOUTS,
  blankTemplateCsv,
  buildLayout,
  checkStatement,
  deleteManualTransactions,
  deleteStatements,
  describeResult,
  filterTransactions,
  findLayout,
  isCounted,
  layoutMatches,
  looksLikeTemplate,
  monthsWithTransactions,
  NO_FILTER,
  parseTemplate,
  parseWithLayout,
  possibleDuplicates,
  previewCsv,
  previewStatementDeletion,
  readStatementFile,
  reassignStatements,
  removeLayout,
  saveLayout,
  statementPeriod,
  statementStatus,
  templateGuide,
  totalsByCurrency,
  type KnownLayout,
} from "./index";

const rows = (text: string) => parseCsv(text).rows;
const header = TEMPLATE_HEADER.join(",");
const tpl = (...lines: string[]) => [header, ...lines].join("\n");
/** A template data row: only the transaction columns filled. */
const txRow = (date: string, desc: string, moneyIn: string, moneyOut: string, extra: Partial<Record<number, string>> = {}) => {
  const cells: string[] = Array(21).fill("");
  cells[12] = date;
  cells[14] = desc;
  cells[15] = moneyIn;
  cells[16] = moneyOut;
  for (const [i, v] of Object.entries(extra)) cells[Number(i)] = v ?? "";
  return cells.join(",");
};

describe("statement-data template", () => {
  it("the blank template has headers only and imports nothing", async () => {
    const blank = blankTemplateCsv();
    expect(parseCsv(blank).rows).toHaveLength(1);
    expect(looksLikeTemplate(parseCsv(blank).rows[0]?.cells ?? [])).toBe(true);
    const read = await readStatementFile(freshDoc(), "t.csv", bytes(blank));
    expect(read.outcome.kind).toBe("blank-template");
    expect(templateGuide()).toContain("Two-digit years are refused");
  });

  it("reads statement figures and transactions from a synthetic statement", () => {
    const s = statement({ seed: 7 });
    const parsed = parseTemplate(rows(templateCsv(s)));
    if (parsed === "blank") throw new Error("blank");
    expect(parsed.reported).toMatchObject({ periodStart: "2026-03-01", periodEnd: "2026-03-31", openingBalance: s.openingBalance.minor, closingBalance: s.closingBalance.minor, moneyIn: s.totalIn.minor, moneyOut: s.totalOut.minor });
    expect(parsed.rows).toHaveLength(12);
    expect(parsed.hint).toMatchObject({ provider: "SYNTHETIC BANK A", type: "current", accountNumber: FAKE_ACCOUNT_A });
    expect(parsed.rows[0]?.sourcePage).toBe(1);
  });

  it("skips bad rows with reasons and keeps good ones", () => {
    const parsed = parseTemplate(
      rows(tpl(txRow("01/03/2026", "OK", "1.00", ""), txRow("", "No date", "1.00", ""), txRow("02/03/2026", "Both", "1.00", "2.00"), txRow("02/03/2026", "Neither", "", ""), txRow("02/03/2026", "Bad page", "1", "", { 20: "x" }), txRow("31/02/2026", "Bad date", "1", ""))),
    );
    if (parsed === "blank") throw new Error("blank");
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.skippedCount).toBe(5);
    expect(parsed.skipped.map((s) => s.reason)).toEqual([
      "Transaction date is empty",
      "fill only one of Money in and Money out",
      "fill Money in or Money out",
      'Page: "x" is not a page number',
      'Transaction date: "31/02/2026" is not a real date',
    ]);
  });

  it("uses the posting date when there is no transaction date, and says so", () => {
    const parsed = parseTemplate(rows(tpl(txRow("", "Posted only", "", "5.00", { 13: "03/03/2026" }))));
    if (parsed === "blank") throw new Error("blank");
    expect(parsed.rows[0]).toMatchObject({ date: "2026-03-03", postedDate: "2026-03-03", dateBasis: "posting", amount: -500 });
  });

  it("refuses whole-file problems with plain messages", () => {
    expect(() => parseTemplate([])).toThrow("The file is empty.");
    expect(() => parseTemplate(rows(`${header},Extra`))).toThrow('The column "Extra" isn\'t part of the statement template.');
    expect(() => parseTemplate(rows(`${header},Description`))).toThrow('The column "Description" appears twice.');
    expect(() => parseTemplate(rows(header.replace("Money in,", "")))).toThrow(/"Money in" is missing/);
    expect(() => parseTemplate(rows(header.replace("Transaction date,Posting date,", "")))).toThrow(/"Transaction date" is missing/);
    const conflict = tpl(txRow("01/03/2026", "a", "1", "", { 3: "GBP" }), txRow("01/03/2026", "b", "1", "", { 3: "USD" }));
    expect(() => parseTemplate(rows(conflict))).toThrow(/"Currency" is "GBP" on row 2 but "USD" on row 3/);
    expect(() => parseTemplate(rows(tpl(txRow("01/03/2026", "a", "1", "", { 3: "ZZZ" }))))).toThrow(/isn't a currency code/);
    expect(() => parseTemplate(rows(tpl(txRow("01/03/2026", "a", "1", "", { 2: "piggy bank" }))))).toThrow(/isn't an account type/);
    expect(() => parseTemplate(rows(tpl(txRow("01/03/2026", "a", "1", "", { 5: "02/03/2026", 6: "01/03/2026" }))))).toThrow(/end date is before the start date/);
    expect(() => parseTemplate(rows(tpl(txRow("01/03/2026", "a", "1", "", { 8: "abc" }))))).toThrow(/Opening balance: "abc" is not a valid amount/);
  });

  it("accepts account type words, other currencies and an empty template with only details", () => {
    const parsed = parseTemplate(rows(tpl(txRow("01/03/2026", "a", "1", "", { 2: "Credit Card", 3: "usd" }))));
    if (parsed === "blank") throw new Error("blank");
    expect(parsed).toMatchObject({ currency: "USD", hint: { type: "credit-card" } });
    const detailsOnly = parseTemplate(rows(tpl(",SYNTHETIC only details" + ",".repeat(19))));
    expect(detailsOnly).not.toBe("blank");
  });
});

describe("bank CSV layouts", () => {
  const lloyds = BUILT_IN_LAYOUTS[0] as KnownLayout;
  const hsbc = BUILT_IN_LAYOUTS[1] as KnownLayout;

  it("built-in starter layouts are marked unverified", () => {
    expect(BUILT_IN_LAYOUTS.every((k) => k.builtIn && !k.verified)).toBe(true);
    expect(findLayout(freshDoc(), "builtin-hsbc-csv-v1")).toBe(hsbc);
    expect(findLayout(freshDoc(), null)).toBeNull();
  });

  it("reads a Lloyds-style export, including the account number for matching only", () => {
    const s = statement({ seed: 3 });
    const r = rows(lloydsStyleCsv(s));
    expect(layoutMatches(lloyds.layout, r)).toBe(true);
    const parsed = parseWithLayout(lloyds, r);
    expect(parsed.rows).toHaveLength(12);
    expect(parsed.hint.accountNumber).toBe(FAKE_ACCOUNT_A);
    const inTotal = parsed.rows.filter((x) => x.amount > 0).reduce((a, x) => a + x.amount, 0);
    expect(inTotal).toBe(s.totalIn.minor);
  });

  it("reads an HSBC-style headerless export by shape", () => {
    const r = rows(hsbcStyleCsv(statement({ seed: 4 })));
    expect(layoutMatches(lloyds.layout, r)).toBe(false);
    expect(layoutMatches(hsbc.layout, r)).toBe(true);
    expect(parseWithLayout(hsbc, r).rows).toHaveLength(12);
    expect(layoutMatches(hsbc.layout, [])).toBe(false);
    expect(layoutMatches(hsbc.layout, rows("Date,Desc,Amount"))).toBe(false);
  });

  it("handles CR/DR markers, overdrawn balances and unreadable rows", () => {
    const r = rows(["01/03/2026,PAY,5.00 CR", "02/03/2026,SPEND,5.00 DR", "bad,ROW,1.00"].join("\n"));
    const parsed = parseWithLayout(hsbc, r);
    expect(parsed.rows.map((x) => x.amount)).toEqual([500, -500]);
    expect(parsed.skipped[0]?.reason).toMatch(/^Row 3 date:/);
    const withBalance = parseWithLayout(lloyds, rows([lloyds.layout.headers.join(","), "01/03/2026,DEB,,,X,1.00,,5.00 DR", "01/03/2026,DEB,,,X,1.00,,(4.00)", "01/03/2026,DEB,,,X,,,1", "01/03/2026,DEB,,,X,1,1,1", "01/03/2026,DEB"].join("\n")));
    expect(withBalance.rows.map((x) => x.balance)).toEqual([-500, -400]);
    expect(withBalance.skipped.map((s) => s.reason)).toEqual(["Row 4 has no amount", "Row 5 has both money in and money out", "Row 6 has 2 columns; this layout expects 8"]);
  });

  it("refuses a file with two account numbers or with no readable rows", () => {
    const two = [lloyds.layout.headers.join(","), `01/03/2026,DEB,,${FAKE_ACCOUNT_A},X,1.00,,`, `01/03/2026,DEB,,${FAKE_ACCOUNT_B},X,1.00,,`].join("\n");
    expect(() => parseWithLayout(lloyds, rows(two))).toThrow(/more than one account/);
    expect(() => parseWithLayout(hsbc, rows("x,y,z"))).toThrow(/None of the 1 rows could be read/);
  });

  it("saves an owner layout from column matching and recognises it next time", async () => {
    const source = statement({ seed: 5 });
    const text = unknownLayoutCsv(source);
    let doc = freshDoc();
    const read = await readStatementFile(doc, "u.csv", bytes(text));
    expect(read.outcome.kind).toBe("needs-layout");
    const r = rows(text);
    const preview = previewCsv(r);
    expect(preview).toMatchObject({ columnCount: 4, firstRowLooksLikeHeader: true });
    const map = { date: 0, postedDate: null, description: 1, amount: 2, moneyIn: null, moneyOut: null, balance: null, typeCode: null, reference: 3, accountNumber: null };
    const base = { name: "SYNTHETIC bank CSV", provider: "SYNTHETIC BANK C", hasHeader: true, columns: map, dateOrder: "ymd" as const, amountSign: "positive-out" as const, decimalSeparator: "." as const, currency: "GBP" as const };
    const layout = buildLayout(base, r[0] as never, T0);
    doc = expectValid(saveLayout(doc, layout, T0));
    expect(allLayouts(doc)[0]?.layout.id).toBe(layout.id);
    const again = await readStatementFile(doc, "u2.csv", bytes(text));
    expect(again.outcome.kind).toBe("parsed");
    if (again.outcome.kind !== "parsed") throw new Error("not parsed");
    // "positive-out": positive values are money out, so the signed sum is in − out.
    expect(again.outcome.parsed.rows.reduce((a, x) => a + x.amount, 0)).toBe(source.totalIn.minor - source.totalOut.minor);
    expect(again.outcome.parsed.rows[0]?.reference).toBe("SYNTHETIC");
    // Re-mapping the same header replaces it; removing works once.
    const replaced = saveLayout(doc, buildLayout({ ...base, name: "Renamed" }, r[0] as never, T0), T0);
    expect(replaced.csvLayouts).toHaveLength(1);
    expect(replaced.csvLayouts[0]).toMatchObject({ id: layout.id, name: "Renamed" });
    expect(removeLayout(replaced, layout.id, T0).csvLayouts).toEqual([]);
    expect(() => removeLayout(freshDoc(), layout.id)).toThrow(/no longer saved/);
    expect(() => buildLayout({ ...base, name: " " }, r[0] as never)).toThrow(/Give this layout a name/);
    expect(() => buildLayout({ ...base, columns: { ...map, reference: 9 } }, r[0] as never)).toThrow(/not in this file/);
    expect(() => buildLayout({ ...base, columns: { ...map, reference: 0 } }, r[0] as never)).toThrow(/same column/);
    expect(() => buildLayout({ ...base, columns: { ...map, amount: null } }, r[0] as never)).toThrow(/Choose the amount column/);
    expect(() => buildLayout({ ...base, columns: { ...map, moneyIn: 3, reference: null } }, r[0] as never)).toThrow(/not both/);
    expect(buildLayout({ ...base, hasHeader: false, provider: "" }, r[0] as never)).toMatchObject({ headers: [], provider: null });
  });
});

describe("reading files", () => {
  it("reports unreadable files plainly and never throws", async () => {
    const doc = freshDoc();
    const msg = async (b: Uint8Array) => {
      const r = await readStatementFile(doc, "f", b);
      return r.outcome.kind === "unreadable" ? r.outcome.message : r.outcome.kind;
    };
    expect(await msg(new Uint8Array())).toBe("The file is empty.");
    // Without a PDF reader (CSV-only callers) a PDF is reported, never misread as CSV.
    expect(await msg(bytes("%PDF-1.7"))).toMatch(/PDF statements can't be read here/);
    expect(await msg(new Uint8Array([1, 0, 2]))).toMatch(/isn't a PDF or CSV statement/);
    expect(await msg(bytes('a,"b'))).toMatch(/damaged or incomplete/);
    expect(await msg(bytes("\n\n"))).toBe("The file has no rows.");
    expect(await msg(bytes(`${header},Oops\n`))).toMatch(/isn't part of the statement template/);
    expect(await msg(new Uint8Array(20 * 1024 * 1024 + 1))).toMatch(/larger than 20 MB/);
  });
});

describe("importing statements", () => {
  it("I-2: imports a template, creating the account from its number, with checks passing", async () => {
    const { doc, results } = await importFiles(freshDoc(), [{ name: "march.csv", text: templateCsv(statement({ seed: 11 })) }]);
    expect(results[0]).toMatchObject({ kind: "imported", added: 12, duplicates: 0, accountCreated: true });
    const account = doc.accounts[0];
    expect(account).toMatchObject({ origin: "import", status: "unknown", type: "current", ownerIds: [], identity: { last4: "0001" } });
    const st = doc.statements[0];
    if (!st) throw new Error("no statement");
    expect(st.accountMatch).toBe("created-from-number");
    const checks = checkStatement(doc, st);
    expect([checks.moneyIn.status, checks.moneyOut.status, checks.closingBalance.status, checks.runningBalance.status]).toEqual(["pass", "pass", "pass", "pass"]);
    expect(statementStatus(st, checks)).toBe("checked");
    expect(statementPeriod(doc, st)).toEqual({ from: "2026-03-01", to: "2026-03-31", reported: true });
    expect(describeResult(results[0] as never)).toMatch(/^march\.csv: 12 new transactions\. Account: new account SYNTHETIC CURRENT ACCOUNT \(SYNTHETIC BANK A ••0001\)\.$/);
    expect(JSON.stringify(doc)).not.toContain(FAKE_ACCOUNT_A);
  });

  it("I-2A: re-uploading the same file adds nothing, in a later batch or the same batch", async () => {
    const text = templateCsv(statement({ seed: 12 }));
    const first = await importFiles(freshDoc(), [{ name: "a.csv", text }]);
    const again = await importFiles(first.doc, [{ name: "a.csv", text }, { name: "copy.csv", text }], later(1));
    expect(again.results.map((r) => r.kind)).toEqual(["already-imported", "failed"]);
    expect(describeResult(again.results[0] as never)).toBe("a.csv has already been uploaded. No new transactions were added.");
    expect(describeResult(again.results[1] as never)).toBe("copy.csv: This is the same file as a.csv in this batch, so it was skipped.");
    expect(again.doc.transactions).toHaveLength(12);
    const renamed = await importFiles(first.doc, [{ name: "renamed.csv", text }], later(2));
    expect(describeResult(renamed.results[0] as never)).toBe("renamed.csv is identical to a.csv, which has already been uploaded. No new transactions were added.");
  });

  it("T03: overlapping files don't double count, genuine same-day twins are kept, and deletion restores", async () => {
    const s = statement({ seed: 13 });
    // Two identical genuine payments in one statement.
    const twin = templateCsv(s, { omitFigures: true }).trimEnd() + "\r\n" + txRow("15/03/2026", "SYNTHETIC CAFE", "", "3.00") + "\r\n" + txRow("15/03/2026", "SYNTHETIC CAFE", "", "3.00") + "\r\n";
    const csv = lloydsStyleCsv(s);
    const first = await importFiles(freshDoc(), [{ name: "template.csv", text: twin }]);
    expect(counted(first.doc)).toHaveLength(14);
    const second = await importFiles(first.doc, [{ name: "bank.csv", text: csv }], later(1));
    expect(second.results[0]).toMatchObject({ kind: "imported", added: 0, duplicates: 12 });
    expect(counted(second.doc)).toHaveLength(14);
    expect(second.doc.transactions).toHaveLength(26);
    expect(describeResult(second.results[0] as never)).toContain("12 already in your records (not counted twice)");
    const firstId = first.doc.statements[0]?.id as Id<"statement">;
    expect(previewStatementDeletion(second.doc, [firstId])).toEqual({ statements: 1, transactions: 14, restoredFromOtherStatements: 12 });
    const deleted = expectValid(deleteStatements(second.doc, [firstId], later(2)));
    expect(counted(deleted)).toHaveLength(12);
    expect(deleted.transactions.every(isCounted)).toBe(true);
  });

  it("matches later files by account number and by nickname", async () => {
    const one = await importFiles(freshDoc(), [{ name: "1.csv", text: templateCsv(statement({ seed: 14 })) }]);
    const byNumber = await importFiles(one.doc, [{ name: "2.csv", text: lloydsStyleCsv(statement({ seed: 15, periodStart: "2026-04-01", periodEnd: "2026-04-30" })) }], later(1));
    expect(byNumber.doc.accounts).toHaveLength(1);
    expect(byNumber.doc.statements[1]?.accountMatch).toBe("account-number");
    const byName = await importFiles(byNumber.doc, [{ name: "3.csv", text: templateCsv(statement({ seed: 16, periodStart: "2026-05-01", periodEnd: "2026-05-31" }), { accountNumber: null }) }], later(2));
    expect(byName.doc.statements[2]?.accountMatch).toBe("nickname");
    // Same nickname, different number → a separate account with a unique name.
    const other = await importFiles(byName.doc, [{ name: "4.csv", text: templateCsv(statement({ seed: 17 }), { accountNumber: FAKE_ACCOUNT_B }) }], later(3));
    expect(other.doc.accounts.map((a) => a.nickname)).toEqual(["SYNTHETIC CURRENT ACCOUNT", "SYNTHETIC CURRENT ACCOUNT (2)"]);
    // Two accounts now share the nickname, so a file with only the nickname stays unassigned.
    const ambiguous = await importFiles(other.doc, [{ name: "5.csv", text: templateCsv(statement({ seed: 18 }), { accountNumber: null, nickname: "SYNTHETIC CURRENT ACCOUNT (2)" }) }], later(4));
    expect(ambiguous.doc.statements.at(-1)?.accountMatch).toBe("nickname");
  });

  it("creates from a template nickname, leaves an HSBC file unassigned, and moves it", async () => {
    const named = await importFiles(freshDoc(), [{ name: "n.csv", text: templateCsv(statement({ seed: 19 }), { accountNumber: null, nickname: "SYNTHETIC Savings" }) }]);
    expect(named.doc.statements[0]?.accountMatch).toBe("created-from-template");
    const h = await importFiles(named.doc, [{ name: "hsbc.csv", text: hsbcStyleCsv(statement({ seed: 20 })) }], later(1));
    expect(h.results[0]).toMatchObject({ kind: "imported", accountId: null });
    expect(describeResult(h.results[0] as never)).toMatch(/Account: no account yet: The file doesn't say which account/);
    const st = h.doc.statements[1];
    if (!st) throw new Error("no statement");
    expect(statementStatus(st, checkStatement(h.doc, st))).toBe("unassigned");
    expect(statementPeriod(h.doc, st).reported).toBe(false);
    const target = h.doc.accounts[0]?.id as Id<"account">;
    const moved = expectValid(reassignStatements(h.doc, [st.id], target, later(2)));
    expect(moved.statements[1]).toMatchObject({ accountId: target, accountMatch: "chosen" });
    expect(moved.transactions.filter((t) => t.statementId === st.id).every((t) => t.accountId === target)).toBe(true);
    expect(reassignStatements(moved, [st.id], target)).toBe(moved);
    const back = expectValid(reassignStatements(moved, [st.id], null, later(3)));
    expect(back.statements[1]?.accountMatch).toBe("unassigned");
    expect(() => reassignStatements(moved, [], null)).toThrow(/Select the statements/);
    expect(() => reassignStatements(moved, ["sta_x" as Id<"statement">], null)).toThrow(/no longer in this workspace/);
    expect(() => reassignStatements(moved, [st.id], "acc_x" as Id<"account">)).toThrow(/no longer in this workspace/);
    const usd = addAccount(moved, { nickname: "USD", provider: "", type: "current", currency: "USD", ownerIds: [], inHousehold: true, status: "active", openedOn: null, closedOn: null }, T0);
    expect(() => reassignStatements(usd.doc, [st.id], usd.account.id)).toThrow(/is in GBP, but "USD" is a USD account/);
  });

  it("honours a chosen account, and refuses a chosen account in another currency", async () => {
    const base = addAccount(freshDoc(), { nickname: "Chosen", provider: "", type: "current", currency: "GBP", ownerIds: [], inHousehold: true, status: "active", openedOn: null, closedOn: null }, T0);
    const usd = addAccount(base.doc, { nickname: "Dollars", provider: "", type: "current", currency: "USD", ownerIds: [], inHousehold: true, status: "active", openedOn: null, closedOn: null }, T0);
    const r = await importFiles(usd.doc, [
      { name: "a.csv", text: templateCsv(statement({ seed: 21 })), chosen: base.account.id },
      { name: "b.csv", text: templateCsv(statement({ seed: 22 })), chosen: usd.account.id },
      { name: "c.csv", text: templateCsv(statement({ seed: 23 })), chosen: "acc_gone" as Id<"account"> },
    ]);
    expect(r.doc.statements.map((s) => s.accountMatch)).toEqual(["chosen", "unassigned", "unassigned"]);
    expect(r.results[1]).toMatchObject({ unassignedReason: 'The file is in GBP but "Dollars" is a USD account.' });
    expect(r.results[2]).toMatchObject({ unassignedReason: "The chosen account is no longer in this workspace." });
  });

  it("flags statements whose totals don't add up, checking money in and out separately", async () => {
    const s = statement({ seed: 24 });
    // Move £50 from one out-row to another in-row: closing balance agrees, both totals fail.
    const text = templateCsv(s).replace(`,${(s.totalIn.minor / 100).toFixed(2)},${(s.totalOut.minor / 100).toFixed(2)},`, `,${((s.totalIn.minor + 5000) / 100).toFixed(2)},${((s.totalOut.minor + 5000) / 100).toFixed(2)},`);
    const r = await importFiles(freshDoc(), [{ name: "off.csv", text }]);
    const st = r.doc.statements[0];
    if (!st) throw new Error("no statement");
    const c = checkStatement(r.doc, st);
    expect(c.moneyIn).toMatchObject({ status: "fail", difference: -5000 });
    expect(c.moneyOut).toMatchObject({ status: "fail", difference: -5000 });
    expect(c.closingBalance.status).toBe("pass");
    expect(statementStatus(st, c)).toBe("problems");
  });

  it("reports transactions-only statements and running balances for amount-owed accounts", async () => {
    const r = await importFiles(freshDoc(), [{ name: "plain.csv", text: templateCsv(statement({ seed: 25 }), { omitFigures: true }) }]);
    const st = r.doc.statements[0];
    if (!st) throw new Error("no statement");
    const c = checkStatement(r.doc, st);
    expect(statementStatus(st, c)).toBe("transactions-only");
    expect(c.runningBalance.note).toBe("The statement doesn't print running balances next to its transactions.");
    const card = tpl(
      txRow("01/03/2026", "SYNTHETIC SHOP", "", "10.00", { 2: "credit card", 1: "SYNTHETIC Card", 8: "100.00", 9: "105.00", 17: "110.00" }),
      txRow("02/03/2026", "SYNTHETIC PAYMENT", "5.00", "", { 17: "105.00" }),
    );
    const cr = await importFiles(freshDoc(), [{ name: "card.csv", text: card }]);
    const cst = cr.doc.statements[0];
    if (!cst) throw new Error("no statement");
    const cc = checkStatement(cr.doc, cst);
    expect([cc.closingBalance.status, cc.runningBalance.status]).toEqual(["pass", "pass"]);
    const broken = await importFiles(freshDoc(), [{ name: "broken.csv", text: card.replace(/105\.00,,,$/m, "999.00,,,") }]);
    const bst = broken.doc.statements[0];
    if (!bst) throw new Error("no statement");
    expect(checkStatement(broken.doc, bst).runningBalance).toMatchObject({ status: "fail", mismatches: 1, firstMismatchRow: 3 });
  });
});

describe("ledger", () => {
  async function ledgerDoc() {
    const r = await importFiles(freshDoc(), [
      { name: "mar.csv", text: templateCsv(statement({ seed: 31 })) },
      { name: "apr.csv", text: templateCsv(statement({ seed: 32, periodStart: "2026-04-01", periodEnd: "2026-04-30" })) },
    ]);
    return r.doc;
  }

  it("filters by account, dates and search, newest first", async () => {
    const doc = await ledgerDoc();
    const all = filterTransactions(doc, NO_FILTER);
    expect(all).toHaveLength(24);
    expect((all[0]?.date ?? "") >= (all.at(-1)?.date ?? "")).toBe(true);
    expect(monthsWithTransactions(doc)).toEqual(["2026-04", "2026-03"]);
    expect(filterTransactions(doc, { ...NO_FILTER, from: "2026-04-01" as LocalDate, to: "2026-04-30" as LocalDate })).toHaveLength(12);
    expect(filterTransactions(doc, { ...NO_FILTER, account: "unassigned" })).toHaveLength(0);
    expect(filterTransactions(doc, { ...NO_FILTER, account: doc.accounts[0]?.id ?? null })).toHaveLength(24);
    expect(filterTransactions(doc, { ...NO_FILTER, search: "synthetic" })).toHaveLength(24);
    expect(filterTransactions(doc, { ...NO_FILTER, search: "nothing like this" })).toHaveLength(0);
  });

  it("totals never mix currencies and exclude hidden duplicates", async () => {
    const doc = await ledgerDoc();
    const totals = totalsByCurrency(doc.transactions);
    expect(totals).toHaveLength(1);
    expect(totals[0]?.count).toBe(24);
    const fake = [{ ...doc.transactions[0], currency: "USD" }, { ...doc.transactions[1], duplicateOf: doc.transactions[0]?.id }] as never;
    expect(totalsByCurrency(fake).map((t) => t.currency)).toEqual(["USD"]);
  });

  it("adds manual transactions with a duplicate warning, and deletes only manual rows", async () => {
    const doc = await ledgerDoc();
    const accountId = doc.accounts[0]?.id as Id<"account">;
    const existing = doc.transactions[0];
    if (!existing) throw new Error("none");
    const dupInput = { accountId, date: existing.date, description: "Cash", direction: existing.amount > 0 ? ("in" as const) : ("out" as const), amount: (Math.abs(existing.amount) / 100).toFixed(2) };
    expect(possibleDuplicates(doc, dupInput)).toHaveLength(1);
    expect(possibleDuplicates(doc, { ...dupInput, amount: "bad" })).toEqual([]);
    const { doc: next, transaction } = addManualTransaction(doc, dupInput, T0);
    expectValid(next);
    expect(transaction).toMatchObject({ origin: "manual", statementId: null, duplicateOf: null });
    expect(() => deleteManualTransactions(next, [existing.id])).toThrow(/Delete the whole statement instead/);
    expect(() => deleteManualTransactions(next, [])).toThrow(/Select the transactions/);
    expect(() => deleteManualTransactions(next, ["txn_x" as Id<"transaction">])).toThrow(/no longer in this workspace/);
    expect(expectValid(deleteManualTransactions(next, [transaction.id], T0)).transactions).toHaveLength(24);
    const bad = (o: Partial<typeof dupInput>) => () => addManualTransaction(doc, { ...dupInput, ...o } as never);
    expect(bad({ accountId: null as never })).toThrow(/Choose the account/);
    expect(bad({ date: "2026-13-01" as LocalDate })).toThrow(/Enter the date/);
    expect(bad({ description: " " })).toThrow(/short description/);
    expect(bad({ direction: "sideways" as never })).toThrow(/Money in or Money out/);
    expect(bad({ amount: "-5" })).toThrow(/Amount: .* Enter a positive amount/);
    expect(bad({ amount: "0" })).toThrow(/greater than zero/);
  });

  it("deleteStatements refuses empty or stale selections", async () => {
    const doc = await ledgerDoc();
    expect(() => deleteStatements(doc, [])).toThrow(/Select the statements/);
    expect(() => deleteStatements(doc, ["sta_x" as Id<"statement">])).toThrow(/no longer in this workspace/);
  });
});
