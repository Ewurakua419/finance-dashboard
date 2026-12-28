/**
 * Acceptance test I-4 (PRD §5, §5.1, §15.2): card settlement and transfers
 * between household accounts are never double-counted, with SYNTHETIC
 * statements only.
 */
import { clearCategory, setCategory } from "../categories";
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey, T0 } from "../../../tests/support/ledger";
import { EURO_ACCOUNT, hsbcCard, joint, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { Id } from "../ids";
import { addManualTransaction, deleteStatements, reassignStatements, updateAccount } from "../ledger";
import type { LocalDate } from "../dates";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import {
  accountCashFlow,
  alternativesFor,
  automaticPairs,
  classifyAll,
  clearDismissedMatches,
  confirmMatches,
  convertAtRate,
  dismissSuggestion,
  householdTotals,
  linkTransactions,
  matchSuggestions,
  rateFor,
  refreshMatches,
  relinkMatch,
  removeFxRate,
  saveFxRate,
  unlinkMatch,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });

async function load(...files: { name: string; text: string }[]): Promise<WorkspaceDocument> {
  let doc = freshDoc();
  for (const f of files) doc = (await importFiles(doc, [f])).doc;
  return expectValid(doc);
}

const row = (doc: WorkspaceDocument, description: string): Transaction => {
  const found = counted(doc).filter((t) => t.description === description);
  if (found.length !== 1) throw new Error(`expected one row "${description}", found ${found.length}`);
  return found[0] as Transaction;
};

const gbp = (doc: WorkspaceDocument) => householdTotals(doc, null).find((t) => t.currency === "GBP");

const CARD_PURCHASES = hsbcCard([
  { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "300.00" },
  { date: "2026-03-09", description: "SYNTHETIC BOOKSHOP", out: "200.00" },
  { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" },
]);
const LLOYDS_REPAYMENT = lloyds([
  { date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" },
  { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00", type: "DD" },
]);

describe("I-4: £500 of card purchases settled by a £500 Lloyds debit", () => {
  it("counts exactly £500 of spending, no extra income, and keeps the Lloyds cash movement", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    expect(doc.links).toHaveLength(1);
    const link = doc.links[0];
    expect(link).toMatchObject({ origin: "automatic", confirmed: false });
    expect(link?.evidence).toEqual(expect.arrayContaining(["amount-and-dates", "card-payment-words", "names-other-account"]));
    expect(link?.outIds).toEqual([row(doc, "HSBC CREDIT CARD").id]);
    expect(link?.inIds).toEqual([row(doc, "PAYMENT RECEIVED - THANK YOU").id]);

    const totals = gbp(doc);
    expect(totals).toMatchObject({ spending: 50_000, netSpending: 50_000, income: 0, refunds: 0, unresolvedIn: 0, unresolvedOut: 0, unclassifiedOut: 0 });
    // The salary is money in (not classified yet): the card credit is not income.
    expect(totals?.unclassifiedIn).toBe(200_000);
    expect(totals?.internal["card-repayment"]).toBe(50_000);

    const classes = classifyAll(doc);
    expect(classes.get(row(doc, "HSBC CREDIT CARD").id)).toMatchObject({ treatment: "card-repayment", basis: "matched" });
    expect(classes.get(row(doc, "PAYMENT RECEIVED - THANK YOU").id)).toMatchObject({ treatment: "card-repayment", basis: "matched" });

    // Account cash flow still shows the £500 leaving Lloyds and arriving on the card.
    const flows = accountCashFlow(doc, null);
    const lloydsFlow = flows.find((f) => f.account.provider === "Lloyds");
    const cardFlow = flows.find((f) => f.account.type === "credit-card");
    expect(lloydsFlow).toMatchObject({ moneyIn: 200_000, moneyOut: 50_000, internalOut: 50_000, internalIn: 0 });
    expect(cardFlow).toMatchObject({ moneyIn: 50_000, moneyOut: 50_000, internalIn: 50_000, internalOut: 0 });
    expect(doc.audit.some((a) => a.action === "match.linked" && a.detail === "1 payment(s) matched automatically between your accounts.")).toBe(true);
  });

  it("reports the automatic match to the importer so the owner can be told", async () => {
    let doc = (await importFiles(freshDoc(), [file("card.csv", CARD_PURCHASES)])).doc;
    const second = await importFiles(doc, [file("lloyds.csv", LLOYDS_REPAYMENT)], later(5));
    expect(second.matched).toHaveLength(1);
    doc = second.doc;
    // Keeping it ("go ahead") confirms it; nothing else changes.
    const kept = expectValid(confirmMatches(doc, [doc.links[0]?.id as Id<"link">], later(6)));
    expect(kept.links[0]?.confirmed).toBe(true);
    expect(gbp(kept)).toEqual(gbp(doc));
    expect(confirmMatches(kept, [kept.links[0]?.id as Id<"link">], later(7))).toBe(kept);
    expect(() => confirmMatches(kept, ["lnk_00000000-0000-4000-8000-000000000000" as Id<"link">])).toThrow(/no longer/);
  });

  it("matches the counterpart that arrives later and refreshes the earlier month", async () => {
    let doc = await load(file("lloyds.csv", LLOYDS_REPAYMENT));
    // Only the bank side: a probable card repayment, shown separately, never spending.
    expect(classifyAll(doc).get(row(doc, "HSBC CREDIT CARD").id)).toMatchObject({ treatment: "card-repayment", basis: "unresolved" });
    expect(gbp(doc)).toMatchObject({ spending: 0, unresolvedOut: 50_000, unresolvedCount: 1, unclassifiedOut: 0 });
    doc = (await importFiles(doc, [file("card.csv", CARD_PURCHASES)], later(10))).doc;
    expect(doc.links).toHaveLength(1);
    expect(gbp(doc)).toMatchObject({ spending: 50_000, unresolvedOut: 0, unresolvedIn: 0, income: 0 });
    // The March spending month is refreshed by the April settlement arriving.
    const march = householdTotals(doc, { from: "2026-03-01" as LocalDate, to: "2026-03-31" as LocalDate }).find((t) => t.currency === "GBP");
    expect(march).toMatchObject({ spending: 50_000, income: 0 });
  });

  it("matches across statement months and years, with each side on its own actual date", async () => {
    const doc = await load(
      file("card.csv", hsbcCard([{ date: "2025-12-20", description: "SYNTHETIC GIFTS", out: "120.00" }, { date: "2026-01-02", description: "PAYMENT RECEIVED - THANK YOU", in: "120.00" }])),
      file("lloyds.csv", lloyds([{ date: "2025-12-31", description: "HSBC CREDIT CARD", out: "120.00" }])),
    );
    expect(doc.links).toHaveLength(1);
    const december = householdTotals(doc, { from: "2025-12-01" as LocalDate, to: "2025-12-31" as LocalDate })[0];
    expect(december).toMatchObject({ spending: 12_000 });
    expect(december?.internal["card-repayment"]).toBe(12_000);
    const january = householdTotals(doc, { from: "2026-01-01" as LocalDate, to: "2026-01-31" as LocalDate })[0];
    expect(january).toMatchObject({ spending: 0, income: 0, refunds: 0, unresolvedIn: 0 });
  });
});

describe("I-4: partial and multiple payments, refunds, unrelated and ambiguous debits", () => {
  it("links each part of a debt paid in two payments", async () => {
    const doc = await load(
      file("card.csv", hsbcCard([
        { date: "2026-03-03", description: "SYNTHETIC GROCER", out: "500.00" },
        { date: "2026-04-11", description: "PAYMENT RECEIVED - THANK YOU", in: "200.00" },
        { date: "2026-04-21", description: "PAYMENT RECEIVED - THANK YOU", in: "300.00" },
      ])),
      file("lloyds.csv", lloyds([
        { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "200.00" },
        { date: "2026-04-20", description: "HSBC CREDIT CARD", out: "300.00" },
      ])),
    );
    expect(doc.links).toHaveLength(2);
    expect(gbp(doc)).toMatchObject({ spending: 50_000, income: 0, unresolvedIn: 0, unresolvedOut: 0 });
    expect(gbp(doc)?.internal["card-repayment"]).toBe(50_000);
  });

  it("treats a merchant refund as a refund that reduces spending, never as a payment or income", async () => {
    const doc = await load(
      file("card.csv", hsbcCard([
        { date: "2026-03-03", description: "SYNTHETIC SHOES", out: "80.00" },
        { date: "2026-03-08", description: "SYNTHETIC SHOES REFUND", in: "80.00" },
        { date: "2026-03-09", description: "SYNTHETIC LAMP", out: "40.00" },
      ])),
      file("lloyds.csv", lloyds([{ date: "2026-03-07", description: "SYNTHETIC CHEMIST", out: "80.00" }])),
    );
    expect(doc.links).toHaveLength(0);
    // The chemist is a health purchase on the bank account (recognised by the built-in classifier),
    // not the other side of the card refund.
    expect(gbp(doc)).toMatchObject({ spending: 20_000, refunds: 8_000, netSpending: 12_000, income: 0, unresolvedIn: 0 });
    expect(classifyAll(doc).get(row(doc, "SYNTHETIC SHOES REFUND").id)?.treatment).toBe("refund");
  });

  it("never links a genuine unrelated debit of the same amount", async () => {
    const doc = await load(
      file("card.csv", CARD_PURCHASES),
      file("lloyds.csv", lloyds([
        { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00" },
        { date: "2026-04-10", description: "SYNTHETIC LANDLORD RENT", out: "500.00" },
      ])),
    );
    expect(doc.links).toHaveLength(1);
    expect(doc.links[0]?.outIds).toEqual([row(doc, "HSBC CREDIT CARD").id]);
    expect(classifyAll(doc).get(row(doc, "SYNTHETIC LANDLORD RENT").id)).toMatchObject({ treatment: "money-out", basis: "automatic" });
    expect(gbp(doc)).toMatchObject({ spending: 50_000, unclassifiedOut: 50_000 });
  });

  it("does not resolve equal-amount candidates automatically; it suggests them", async () => {
    const doc = await load(
      file("card.csv", CARD_PURCHASES),
      file("lloyds.csv", lloyds([
        { date: "2026-04-09", description: "HSBC CREDIT CARD", out: "500.00" },
        { date: "2026-04-12", description: "HSBC CREDIT CARD PAYMENT", out: "500.00" },
      ])),
    );
    expect(doc.links).toHaveLength(0);
    const suggestions = matchSuggestions(doc);
    expect(suggestions).toHaveLength(2);
    expect(suggestions.every((s) => s.reason === "ambiguous")).toBe(true);
    // Both bank rows and the card credit stay out of spending and income until the owner decides.
    expect(gbp(doc)).toMatchObject({ spending: 50_000, income: 0, unresolvedOut: 100_000, unresolvedIn: 50_000 });

    // The owner picks one; the other becomes an ordinary unresolved row.
    const chosen = suggestions.find((s) => s.outIds[0] === row(doc, "HSBC CREDIT CARD PAYMENT").id);
    const linked = linkTransactions(doc, [...(chosen?.outIds ?? []), ...(chosen?.inIds ?? [])], later(3));
    expect(expectValid(linked.doc).links[0]).toMatchObject({ origin: "owner", confirmed: true });
    expect(linked.link.evidence).toContain("owner");
    expect(matchSuggestions(linked.doc)).toHaveLength(0);
  });

  it("does not treat family support or a payment to a person as a transfer", async () => {
    const doc = await load(
      file("lloyds.csv", lloyds([
        { date: "2026-04-10", description: "SYNTHETIC FAMILY SUPPORT AUNTIE", out: "500.00" },
        { date: "2026-04-11", description: "TRANSFER TO SYNTHETIC J SMITH", out: "150.00" },
      ])),
      file("card.csv", CARD_PURCHASES),
    );
    expect(doc.links).toHaveLength(0);
    const classes = classifyAll(doc);
    expect(classes.get(row(doc, "SYNTHETIC FAMILY SUPPORT AUNTIE").id)).toMatchObject({ treatment: "money-out", basis: "automatic" });
    expect(classes.get(row(doc, "TRANSFER TO SYNTHETIC J SMITH").id)).toMatchObject({ treatment: "money-out", basis: "automatic" });
    // The card payment's bank side isn't imported, so it is shown as unresolved, not income.
    expect(gbp(doc)).toMatchObject({ income: 0, unresolvedIn: 50_000, unclassifiedOut: 65_000 });
    // A weak pairing may be suggested, but is never made automatically.
    expect(automaticPairs(doc)).toEqual([]);
    expect(matchSuggestions(doc).map((s) => s.reason)).toEqual(["weak"]);
  });
});

describe("I-4: transfers between household accounts and savings", () => {
  const TRANSFERS = [
    file("lloyds.csv", lloyds([
      { date: "2026-04-02", description: "TFR TO 99990002", out: "1000.00" },
      { date: "2026-04-03", description: "TO SAVINGS 99990003", out: "250.00" },
      { date: "2026-04-20", description: "FROM SAVINGS 99990003", in: "100.00" },
    ])),
    file("joint.csv", joint([{ date: "2026-04-02", description: "TFR FROM 99990001", in: "1000.00" }])),
    file("savings.csv", savings([
      { date: "2026-04-04", description: "DEPOSIT FROM 99990001", in: "250.00" },
      { date: "2026-04-20", description: "WITHDRAWAL TO 99990001", out: "100.00" },
      { date: "2026-04-30", description: "GROSS INTEREST", in: "1.25" },
    ])),
  ];

  it("links each transfer and names it by the account types", async () => {
    const doc = await load(...TRANSFERS);
    expect(doc.links).toHaveLength(3);
    const totals = gbp(doc);
    expect(totals?.internal).toEqual({ transfer: 100_000, "card-repayment": 0, "loan-repayment": 0, "savings-contribution": 25_000, "savings-withdrawal": 10_000 });
    expect(totals).toMatchObject({ spending: 0, income: 125, unclassifiedIn: 0, unclassifiedOut: 0, unresolvedIn: 0, unresolvedOut: 0 });
  });

  it("takes an account out of the household boundary: its matches are removed and its rows leave the household totals", async () => {
    const doc = await load(...TRANSFERS);
    const savingsAccount = doc.accounts.find((a) => a.type === "savings");
    if (!savingsAccount) throw new Error("setup");
    const outside = expectValid(
      updateAccount(doc, savingsAccount.id, { ...savingsAccount, provider: savingsAccount.provider ?? "", inHousehold: false }, later(1)),
    );
    expect(outside.links).toHaveLength(1);
    // Money paid to or received from an account outside the household is money leaving or entering it.
    expect(gbp(outside)).toMatchObject({ unclassifiedOut: 25_000, unclassifiedIn: 10_000, unresolvedIn: 0, unresolvedOut: 0, income: 0 });
    expect(gbp(outside)?.internal.transfer).toBe(100_000);
    expect(outside.audit.at(-1)?.action).toBe("match.unlinked");
  });
});

describe("I-4: mixed currencies", () => {
  const EUR = (rows: StatementSpec["rows"]): StatementSpec => ({ provider: "SYNTHETIC Euro Bank", nickname: "SYNTHETIC Euro account", type: "current", number: EURO_ACCOUNT, currency: "EUR", rows });
  const files = [
    file("eur.csv", EUR([{ date: "2026-04-02", description: "TRANSFER TO 99990001", out: "580.00" }])),
    file("lloyds.csv", lloyds([{ date: "2026-04-03", description: "TRANSFER FROM 99990005", in: "500.00" }])),
  ];

  it("never links across currencies automatically, and needs the owner's rate to suggest", async () => {
    let doc = await load(...files);
    expect(doc.links).toHaveLength(0);
    expect(matchSuggestions(doc)).toEqual([]);
    doc = saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.862", date: "2026-04-02", note: "SYNTHETIC rate" }, later(1)).doc;
    expect(refreshMatches(doc, later(2)).made).toEqual([]);
    const [suggestion] = matchSuggestions(doc);
    expect(suggestion).toMatchObject({ reason: "currency", fx: { converted: 49_996, differencePercent: "0.01" } });
    expect(suggestion?.evidence).toContain("exchange-rate");
    const linked = expectValid(linkTransactions(doc, [...(suggestion?.outIds ?? []), ...(suggestion?.inIds ?? [])], later(3)).doc);
    // Each currency is totalled on its own; nothing is converted.
    expect(householdTotals(linked, null).map((t) => [t.currency, t.internal.transfer, t.unclassifiedIn, t.unresolvedIn])).toEqual([
      ["EUR", 58_000, 0, 0],
      ["GBP", 0, 0, 0],
    ]);
  });

  it("uses a rate entered the other way round, and the nearest dated rate", async () => {
    let doc = await load(...files);
    doc = saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.16", date: "", note: "" }, later(1)).doc;
    doc = saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.2", date: "2026-01-01", note: "" }, later(1)).doc;
    const chosen = rateFor(doc, "EUR", "GBP", "2026-04-02");
    expect(chosen).toMatchObject({ inverted: true, rate: { rate: "1.2" } });
    expect(convertAtRate(58_000, "EUR", "GBP", { rate: doc.fxRates[0] as never, inverted: true })).toBe(50_000);
    expect(matchSuggestions(doc)).toHaveLength(0); // 580 / 1.2 = 483.33: more than 3% away
    doc = removeFxRate(doc, doc.fxRates[1]?.id as Id<"fxRate">, later(2));
    expect(matchSuggestions(doc)[0]?.fx?.converted).toBe(50_000);
    expect(() => saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.16", date: "", note: "" })).toThrow(/already a rate/);
    expect(() => saveFxRate(doc, { from: "GBP", to: "GBP", rate: "1", date: "", note: "" })).toThrow(/two different/);
    expect(() => saveFxRate(doc, { from: "GBP", to: "EUR", rate: "0", date: "", note: "" })).toThrow(/positive number/);
    expect(() => saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.1", date: "2026-02-30", note: "" })).toThrow(/calendar date/);
    expect(() => saveFxRate(doc, { from: "XXX", to: "EUR", rate: "1.1", date: "", note: "" })).toThrow(/both currencies/);
    expect(() => saveFxRate(doc, { from: "GBP", to: "USD", rate: "1.1", date: "", note: "x".repeat(201) })).toThrow(/200 characters/);
    expect(() => removeFxRate(doc, "fx_00000000-0000-4000-8000-000000000000" as Id<"fxRate">)).toThrow(/no longer/);
  });
});

describe("correcting matches: unlink, relink, dismiss, reclassify", () => {
  it("unlinks and never makes the same match again automatically", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const unlinked = expectValid(unlinkMatch(doc, doc.links[0]?.id as Id<"link">, later(1)));
    expect(unlinked.links).toEqual([]);
    expect(unlinked.dismissedMatches).toHaveLength(1);
    expect(refreshMatches(unlinked, later(2)).made).toEqual([]);
    expect(matchSuggestions(unlinked)).toEqual([]);
    // Both sides are shown as unresolved, never as spending or income.
    expect(gbp(unlinked)).toMatchObject({ spending: 50_000, income: 0, unresolvedOut: 50_000, unresolvedIn: 50_000 });
    // Forgetting dismissals lets the match be made again.
    const again = refreshMatches(clearDismissedMatches(unlinked, later(3)), later(4));
    expect(again.made).toHaveLength(1);
    expect(clearDismissedMatches(again.doc)).toBe(again.doc);
    expect(() => unlinkMatch(again.doc, "lnk_00000000-0000-4000-8000-000000000000" as Id<"link">)).toThrow(/no longer/);
  });

  it("relinks an automatic match to a different payment", async () => {
    const doc = await load(
      file("card.csv", CARD_PURCHASES),
      file("lloyds.csv", lloyds([
        { date: "2026-04-10", description: "HSBC CREDIT CARD", out: "500.00" },
        { date: "2026-04-10", description: "SYNTHETIC LANDLORD RENT", out: "500.00" },
      ])),
    );
    const link = doc.links[0];
    const alternatives = alternativesFor(doc, link?.id as Id<"link">);
    expect(alternatives.map((a) => a.outIds[0])).toEqual([row(doc, "SYNTHETIC LANDLORD RENT").id]);
    const relinked = relinkMatch(doc, link?.id as Id<"link">, [row(doc, "SYNTHETIC LANDLORD RENT").id, row(doc, "PAYMENT RECEIVED - THANK YOU").id], later(1));
    expectValid(relinked.doc);
    expect(relinked.doc.links).toHaveLength(1);
    expect(relinked.link.outIds).toEqual([row(doc, "SYNTHETIC LANDLORD RENT").id]);
    expect(alternativesFor(doc, "lnk_00000000-0000-4000-8000-000000000000" as Id<"link">)).toEqual([]);
  });

  it("dismisses a suggestion so it isn't shown again", async () => {
    const doc = await load(
      file("card.csv", CARD_PURCHASES),
      file("lloyds.csv", lloyds([{ date: "2026-04-09", description: "HSBC CREDIT CARD", out: "500.00" }, { date: "2026-04-12", description: "HSBC CARD PAYMENT", out: "500.00" }])),
    );
    const [first, second] = matchSuggestions(doc);
    const dismissed = expectValid(dismissSuggestion(doc, first as never, later(1)));
    // With only one candidate left, the remaining pair is unique and strong: it is no longer a
    // suggestion, and is linked automatically (and reported to the owner) on the next refresh.
    expect(matchSuggestions(dismissed)).toHaveLength(0);
    const refreshed = refreshMatches(dismissed, later(2));
    expect(refreshed.made.map((l) => l.outIds[0])).toEqual(second?.outIds);
    expect(() => dismissSuggestion(doc, { outIds: [], inIds: [] })).toThrow(/no longer available/);
  });

  it("an owner category wins over automatic matching, and undoes a match it contradicts", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const debit = row(doc, "HSBC CREDIT CARD");
    const spent = expectValid(setKey(doc, [debit.id], "general-spending", later(1)));
    expect(spent.links).toEqual([]);
    expect(classifyAll(spent).get(debit.id)).toMatchObject({ treatment: "spending", basis: "owner", status: "accepted" });
    expect(refreshMatches(spent).made).toEqual([]);
    expect(spent.audit.find((a) => a.action === "category.changed")?.detail).toBe("1 transaction(s) given a category by you (Living costs). 1 match(es) undone.");
    // Back to automatic restores the default; a transfer-type category keeps the row matchable.
    const back = clearCategory(spent, [debit.id], later(2));
    expect(classifyAll(back).get(debit.id)?.basis).toBe("unresolved");
    expect(clearCategory(back, [debit.id])).toBe(back);
    const ownerInternal = setKey(doc, [debit.id], "card-repayment", later(3));
    expect(ownerInternal.links).toHaveLength(1);
    expect(classifyAll(ownerInternal).get(debit.id)).toMatchObject({ basis: "matched", categoryId: catId(doc, "card-repayment") });
    expect(() => setKey(doc, [], "general-spending")).toThrow(/Select/);
    expect(() => setKey(doc, ["txn_00000000-0000-4000-8000-000000000000" as Id<"transaction">], "general-spending")).toThrow(/no longer/);
    expect(() => setCategory(doc, [debit.id], { categoryId: "cat_00000000-0000-4000-8000-000000000000" as Id<"category"> })).toThrow(/no longer in this workspace/);
  });

  it("removes a match when a statement is deleted; the surviving side is unmatched again", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const lloydsStatement = doc.statements.find((s) => s.fileName === "lloyds.csv");
    const after = expectValid(deleteStatements(doc, [lloydsStatement?.id as Id<"statement">], later(1)));
    expect(after.links).toEqual([]);
    expect(classifyAll(after).get(row(after, "PAYMENT RECEIVED - THANK YOU").id)?.basis).toBe("unresolved");
    expect(after.audit.some((a) => a.action === "match.unlinked")).toBe(true);
  });

  it("removes a match when a statement moves to the other side's account, and re-matches after it moves back", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const card = doc.accounts.find((a) => a.type === "credit-card");
    const lloydsStatement = doc.statements.find((s) => s.fileName === "lloyds.csv");
    const moved = expectValid(reassignStatements(doc, [lloydsStatement?.id as Id<"statement">], card?.id ?? null, later(1)));
    expect(moved.links).toEqual([]);
    const lloydsAccount = doc.accounts.find((a) => a.provider === "Lloyds");
    const back = expectValid(reassignStatements(moved, [lloydsStatement?.id as Id<"statement">], lloydsAccount?.id ?? null, later(2)));
    expect(back.links).toHaveLength(1);
  });

  it("re-importing the same files adds no match and no rows", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const again = await importFiles(doc, [file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT)], later(9));
    expect(again.matched).toEqual([]);
    expect(again.doc.links).toEqual(doc.links);
    expect(again.doc.transactions).toHaveLength(doc.transactions.length);
  });

  it("matches a manual entry for the side that has no statement", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES));
    const lloydsAccount = await importFiles(doc, [file("lloyds-salary.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC EMPLOYER SALARY", in: "2000.00" }]))]);
    const account = lloydsAccount.doc.accounts.find((a) => a.provider === "Lloyds");
    const added = addManualTransaction(lloydsAccount.doc, { accountId: account?.id ?? null, date: "2026-04-10", description: "HSBC CREDIT CARD", direction: "out", amount: "500.00" }, later(1));
    expect(expectValid(added.doc).links).toHaveLength(1);
  });
});

describe("linking by hand: rules", () => {
  it("refuses links that would double count, cross the household boundary or be lopsided", async () => {
    const doc = await load(file("card.csv", CARD_PURCHASES), file("lloyds.csv", LLOYDS_REPAYMENT));
    const linkedDebit = row(doc, "HSBC CREDIT CARD");
    const salary = row(doc, "SYNTHETIC EMPLOYER SALARY");
    const grocer = row(doc, "SYNTHETIC GROCER");
    const bookshop = row(doc, "SYNTHETIC BOOKSHOP");
    expect(() => linkTransactions(doc, [salary.id])).toThrow(/two sides/);
    expect(() => linkTransactions(doc, [linkedDebit.id, salary.id])).toThrow(/already matched/);
    expect(() => linkTransactions(doc, [grocer.id, bookshop.id])).toThrow(/Money out row and one Money in/);
    expect(() => linkTransactions(doc, [grocer.id, salary.id])).toThrow(/don't total the same/);
    expect(() => linkTransactions(doc, ["txn_00000000-0000-4000-8000-000000000000" as Id<"transaction">, salary.id])).toThrow(/no longer/);
    expect(() => linkTransactions(doc, Array.from({ length: 21 }, (_, i) => `txn_00000000-0000-4000-8000-${String(i).padStart(12, "0")}` as Id<"transaction">))).toThrow(/up to 20/);
    const spentGrocer = setKey(doc, [grocer.id], "general-spending");
    expect(() => linkTransactions(spentGrocer, [grocer.id, salary.id])).toThrow(/don't total|spending or income/);
    const card = doc.accounts.find((a) => a.type === "credit-card");
    if (!card) throw new Error("setup");
    const outside = updateAccount(doc, card.id, { ...card, provider: card.provider ?? "", inHousehold: false });
    expect(() => linkTransactions(outside, [grocer.id, salary.id])).toThrow(/inside the household/);
  });

  it("links one payment split over two rows when the owner chooses both parts", async () => {
    const doc = await load(
      file("card.csv", hsbcCard([{ date: "2026-03-03", description: "SYNTHETIC GROCER", out: "500.00" }, { date: "2026-04-12", description: "PAYMENT RECEIVED - THANK YOU", in: "500.00" }])),
      file("lloyds.csv", lloyds([{ date: "2026-04-10", description: "HSBC CREDIT CARD", out: "300.00" }, { date: "2026-04-11", description: "HSBC CREDIT CARD", out: "200.00" }].map((r, i) => ({ ...r, description: `${r.description} ${i + 1}` })))),
    );
    expect(doc.links).toEqual([]);
    const [split] = matchSuggestions(doc);
    expect(split).toMatchObject({ reason: "split" });
    expect(split?.outIds).toHaveLength(2);
    const linked = expectValid(linkTransactions(doc, [...(split?.outIds ?? []), ...(split?.inIds ?? [])]).doc);
    expect(gbp(linked)).toMatchObject({ spending: 50_000, unresolvedIn: 0, unresolvedOut: 0 });
    expect(gbp(linked)?.internal["card-repayment"]).toBe(50_000);
    // Turning the split down removes it for good.
    expect(matchSuggestions(dismissSuggestion(doc, split as never))).toEqual([]);
  });
});

it("keeps T0 as the synthetic clock", () => {
  expect(T0.toISOString()).toBe("2026-12-26T10:00:00.000Z");
});
