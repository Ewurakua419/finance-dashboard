/**
 * Edge cases of matching, cash flow and coverage (PRD §4.3, §5, §7): the
 * owner's link is refused with a plain reason whenever it would count money
 * wrongly, links that stop being true are removed, and coverage says exactly
 * which dates are missing. SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later, setKey, T0 } from "../../../tests/support/ledger";
import { EURO_ACCOUNT, hsbcCard, joint, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { LocalDate } from "../dates";
import { addAccount, addManualTransaction, deleteManualTransactions, updateAccount } from "../ledger";
import type { Transaction, WorkspaceDocument } from "../workspace/schema";
import {
  accountCashFlow,
  accountCoverage,
  confirmMatches,
  householdTotals,
  linkTransactions,
  matchSuggestions,
  periodCoverage,
  rateFor,
  refreshMatches,
  saveFxRate,
} from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const d = (s: string) => s as LocalDate;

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

describe("linking by hand: every refusal has a reason", () => {
  it("refuses rows that would count money wrongly", async () => {
    let doc = await load(
      file("lloyds.csv", lloyds([
        { date: "2026-04-01", description: "SYNTHETIC OUT 10", out: "10.00" },
        { date: "2026-04-02", description: "SYNTHETIC OUT 20", out: "20.00" },
        { date: "2026-04-03", description: "SYNTHETIC IN SAME ACCOUNT", in: "10.00" },
      ])),
      file("joint.csv", joint([
        { date: "2026-04-01", description: "SYNTHETIC IN 15", in: "15.00" },
        { date: "2026-04-02", description: "SYNTHETIC IN 20", in: "20.00" },
      ])),
      file("eur.csv", { provider: "SYNTHETIC Euro Bank", nickname: "SYNTHETIC Euro account", type: "current", number: EURO_ACCOUNT, currency: "EUR", rows: [{ date: "2026-04-02", description: "SYNTHETIC EUR IN", in: "12.00" }] }),
    );
    const id = (s: string) => row(doc, s).id;
    const refuse = (ids: string[], message: RegExp) => expect(() => linkTransactions(doc, ids.map(id), T0)).toThrow(message);
    refuse(["SYNTHETIC OUT 10"], /Choose the money-out row and the money-in row/);
    refuse(["SYNTHETIC OUT 10", "SYNTHETIC OUT 20"], /at least one Money out row and one Money in row/);
    refuse(["SYNTHETIC OUT 10", "SYNTHETIC IN SAME ACCOUNT"], /from an account to itself/);
    refuse(["SYNTHETIC OUT 10", "SYNTHETIC IN 15"], /don't total the same/);
    refuse(["SYNTHETIC OUT 10", "SYNTHETIC IN 15", "SYNTHETIC EUR IN"], /each side of a match must be in one currency/);
    expect(() => linkTransactions(doc, [id("SYNTHETIC OUT 10"), "txn_00000000-0000-4000-8000-000000000000" as never], T0)).toThrow(/no longer in this workspace/);
    expect(() => linkTransactions(doc, Array.from({ length: 21 }, (_, i) => `txn_00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}` as never), T0)).toThrow(/up to 20 rows/);

    const marked = setKey(doc, [id("SYNTHETIC OUT 20")], "general-spending", T0);
    expect(() => linkTransactions(marked, [id("SYNTHETIC OUT 20"), id("SYNTHETIC IN 20")], T0)).toThrow(/spending or income category/);

    // Across currencies, any amounts are allowed (the owner knows the rate).
    // With no rate entered, the link says only that the owner made it.
    expect(linkTransactions(doc, [id("SYNTHETIC OUT 10"), id("SYNTHETIC EUR IN")], T0).link.evidence).toEqual(["owner"]);
    // With a rate that brings £10.00 within 3% of €12.00, it also says so.
    const rated = saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.19", date: "", note: "" }, T0).doc;
    const cross = linkTransactions(rated, [id("SYNTHETIC OUT 10"), id("SYNTHETIC EUR IN")], T0);
    expect(cross.link.evidence).toEqual(["owner", "exchange-rate"]);
    // A rate that doesn't is not claimed as evidence.
    const far = saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.5", date: "", note: "" }, T0).doc;
    expect(linkTransactions(far, [id("SYNTHETIC OUT 10"), id("SYNTHETIC EUR IN")], T0).link.evidence).toEqual(["owner"]);
    doc = cross.doc;
    expect(() => linkTransactions(doc, [id("SYNTHETIC OUT 10"), id("SYNTHETIC IN 20")], T0)).toThrow(/already matched/);

    // An account outside the household can't be one side.
    const outside = doc.accounts.find((a) => a.nickname === "SYNTHETIC Joint household");
    if (!outside) throw new Error("setup");
    const moved = updateAccount(doc, outside.id, { ...outside, provider: outside.provider ?? "", inHousehold: false }, later(1));
    expect(() => linkTransactions(moved, [id("SYNTHETIC OUT 20"), id("SYNTHETIC IN 20")], T0)).toThrow(/only between accounts inside the household/);
  });

  it("removes a link that stops being true: a row set to spending, or a row deleted", async () => {
    let doc = await load(file("lloyds.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC OUT 20", out: "20.00" }])));
    const manual = doc.accounts.find((a) => a.provider === "Lloyds");
    if (!manual) throw new Error("setup");
    const second = addAccount(doc, { nickname: "SYNTHETIC Pot", provider: "", type: "savings", currency: "GBP", ownerIds: [], inHousehold: true, status: "active", openedOn: null, closedOn: null, identity: null }, T0);
    doc = addManualTransaction(second.doc, { accountId: second.account.id, date: "2026-04-01", description: "SYNTHETIC POT IN", direction: "in", amount: "20.00" }, T0).doc;
    doc = linkTransactions(doc, [row(doc, "SYNTHETIC OUT 20").id, row(doc, "SYNTHETIC POT IN").id], T0).doc;
    expect(householdTotals(doc, null)[0]?.internal["savings-contribution"]).toBe(2_000);
    doc = confirmMatches(doc, [], T0);
    expect(doc.links).toHaveLength(1);
    // Setting one side as an ordinary payment removes the link.
    const reclassified = setKey(doc, [row(doc, "SYNTHETIC POT IN").id], "unclassified", later(1));
    expect(reclassified.links).toHaveLength(0);
    // Deleting the manual side removes it too.
    const deleted = deleteManualTransactions(doc, [row(doc, "SYNTHETIC POT IN").id], later(2));
    expect(deleted.links).toHaveLength(0);
    expect(expectValid(deleted).audit.some((a) => a.action === "match.unlinked")).toBe(true);
    // A refresh with nothing to do changes nothing.
    expect(refreshMatches(doc, later(3)).doc).toBe(doc);
  });
});

describe("rates and suggestions across currencies", () => {
  it("picks the nearest dated rate, then an undated one, and nothing for other currencies", () => {
    let doc = freshDoc();
    doc = saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.80", date: "2026-01-01", note: "" }, T0).doc;
    doc = saveFxRate(doc, { from: "EUR", to: "GBP", rate: "0.90", date: "2026-06-01", note: "" }, T0).doc;
    expect(rateFor(doc, "EUR", "GBP", "2026-05-20")?.rate.rate).toBe("0.90");
    expect(rateFor(doc, "EUR", "GBP", "2026-01-20")?.rate.rate).toBe("0.80");
    expect(rateFor(doc, "USD", "GBP", "2026-01-20")).toBeNull();
    doc = saveFxRate(doc, { from: "USD", to: "GBP", rate: "0.75", date: "", note: "" }, T0).doc;
    expect(rateFor(doc, "GBP", "USD", "2026-01-20")).toMatchObject({ inverted: true, rate: { rate: "0.75" } });
  });

  it("doesn't suggest a cross-currency pair outside the tolerance or the dates", async () => {
    let doc = await load(
      file("lloyds.csv", lloyds([{ date: "2026-04-02", description: "SYNTHETIC TO EURO", out: "100.00" }])),
      file("eur.csv", { provider: "SYNTHETIC Euro Bank", nickname: "SYNTHETIC Euro account", type: "current", number: EURO_ACCOUNT, currency: "EUR", rows: [
        { date: "2026-04-03", description: "SYNTHETIC FROM LLOYDS", in: "150.00" },
        { date: "2026-05-30", description: "SYNTHETIC LATE", in: "116.00" },
      ] }),
    );
    doc = saveFxRate(doc, { from: "GBP", to: "EUR", rate: "1.16", date: "", note: "" }, T0).doc;
    expect(matchSuggestions(doc).filter((s) => s.reason === "currency")).toEqual([]);
  });
});

describe("account cash flow on the posting date", () => {
  it("dates each row by its posting date, falling back to the transaction date, and counts the fallbacks", async () => {
    const doc = await load(
      file("lloyds.csv", lloyds([
        { date: "2026-03-30", posted: "2026-04-01", description: "SYNTHETIC LATE POST", out: "5.00" },
        { date: "2026-04-03", description: "SYNTHETIC NO POST DATE", out: "7.00" },
      ])),
    );
    const april = { from: d("2026-04-01"), to: d("2026-04-30") };
    expect(accountCashFlow(doc, april, "transaction")[0]).toMatchObject({ moneyOut: 700, count: 1, postingFallback: 0 });
    expect(accountCashFlow(doc, april, "posting")[0]).toMatchObject({ moneyOut: 1_200, count: 2, postingFallback: 1 });
    expect(accountCashFlow(doc, { from: d("2026-05-01"), to: d("2026-05-31") }, "posting")[0]).toMatchObject({ count: 0 });
  });

  it("totals each currency apart, sorted, and leaves unassigned rows out", async () => {
    const loose = templateStatement({ provider: "", nickname: "", type: "current", number: "", rows: [{ date: "2026-04-02", description: "SYNTHETIC LOOSE", out: "9.00" }] });
    const doc = await load(
      file("lloyds.csv", lloyds([{ date: "2026-04-02", description: "SYNTHETIC GBP", out: "1.00" }])),
      file("eur.csv", { provider: "SYNTHETIC Euro Bank", nickname: "SYNTHETIC Euro account", type: "current", number: EURO_ACCOUNT, currency: "EUR", rows: [{ date: "2026-04-02", description: "SYNTHETIC EUR", out: "2.00" }] }),
      { name: "loose.csv", text: loose },
    );
    expect(householdTotals(doc, null).map((t) => [t.currency, t.unclassifiedOut])).toEqual([["EUR", 200], ["GBP", 100]]);
    expect(accountCashFlow(doc, null).map((f) => f.moneyOut).sort()).toEqual([100, 200]);
  });
});

describe("coverage Comments", () => {
  it("lists gaps, staleness on a dormant account, statements without dates and transaction-only statements", async () => {
    const months = ["01", "03", "05", "07", "09", "11"];
    const files = months.map((m) => file(`s${m}.csv`, savings([{ date: `2025-${m}-10`, description: `SYNTHETIC ${m}`, in: "1.00" }], { start: `2025-${m}-01`, end: `2025-${m}-28` })));
    files.unshift(file("s-2024.csv", savings([{ date: "2024-11-10", description: "SYNTHETIC 2024", in: "1.00" }], { start: "2024-11-01", end: "2024-11-28" })));
    files.push(file("s-2026.csv", savings([{ date: "2026-01-10", description: "SYNTHETIC JAN", in: "1.00" }], { start: "2026-01-01", end: "2026-01-28" })));
    files.push(file("s-nodates.csv", savings([{ date: "2026-01-12", description: "SYNTHETIC UNDATED", in: "1.00" }])));
    let doc = await load(...files);
    const account = doc.accounts.find((a) => a.type === "savings");
    if (!account) throw new Error("setup");
    doc = updateAccount(doc, account.id, { ...account, provider: account.provider ?? "", status: "dormant" }, later(1));
    const [c] = accountCoverage(doc, d("2026-12-28"));
    const comments = c?.comments ?? [];
    expect(comments.filter((x) => x.startsWith("No statement for"))).toHaveLength(6);
    expect(comments).toContain("1 more gap between statements");
    expect(comments.some((x) => x.startsWith("No statement since 29 January 2026") && x.includes("may not be in use"))).toBe(true);
    // The statement without a printed period covers only its own rows' dates, so the gap before it still shows.
    expect(c?.gaps.map((g) => g.from)).toContain("2025-11-29");
    expect(comments).toContain("Transactions read; balance not supplied");
  });

  it("reports a period with only hand-added rows, one before the account opened, and more than three gaps", async () => {
    let doc = await load(
      ...["01", "03", "05", "07", "09"].map((m) => file(`l${m}.csv`, lloyds([{ date: `2026-${m}-10`, description: `SYNTHETIC ${m}`, out: "1.00" }], { start: `2026-${m}-01`, end: `2026-${m}-28` }))),
    );
    const account = doc.accounts[0];
    if (!account) throw new Error("setup");
    const year = { from: d("2026-01-01"), to: d("2026-12-31") };
    const [gaps] = periodCoverage(doc, year);
    expect(gaps?.status).toBe("partial");
    expect(gaps?.note).toMatch(/; and \d+ more gaps?$/);

    const pot = addAccount(doc, { nickname: "SYNTHETIC Pot", provider: "", type: "savings", currency: "GBP", ownerIds: [], inHousehold: true, status: "closed", openedOn: d("2026-02-01"), closedOn: d("2026-11-30"), identity: null }, T0);
    doc = addManualTransaction(pot.doc, { accountId: pot.account.id, date: "2026-03-01", description: "SYNTHETIC HAND", direction: "in", amount: "1.00" }, T0).doc;
    const potCoverage = periodCoverage(doc, year).find((p) => p.account.id === pot.account.id);
    expect(potCoverage).toMatchObject({ status: "none", note: "No statement for 1 February to 30 November 2026 (only transactions added by hand)" });
    const before = periodCoverage(doc, { from: d("2026-01-01"), to: d("2026-01-31") }).find((p) => p.account.id === pot.account.id);
    expect(before).toBeUndefined();
    const closedAfter = periodCoverage(doc, { from: d("2026-12-01"), to: d("2026-12-31") });
    expect(closedAfter.find((p) => p.account.id === pot.account.id)).toBeUndefined();
    expect(accountCoverage(doc, d("2026-12-28")).find((c) => c.account.id === pot.account.id)?.comments).toEqual(["No statements uploaded yet"]);
  });

  it("a card account with statements named only by the card", async () => {
    const doc = await load(file("card.csv", hsbcCard([{ date: "2026-04-02", description: "SYNTHETIC SHOP", out: "1.00" }], { start: "2026-04-01", end: "2026-04-30", opening: "0.00", closing: "1.00" })));
    const [c] = accountCoverage(doc, d("2026-05-10"));
    expect(c?.comments[0]).toBe("All statements available from 1 April 2026 to 30 April 2026");
  });
});
