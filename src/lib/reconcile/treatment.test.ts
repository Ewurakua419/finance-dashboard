/**
 * How each row counts (PRD §5, §5.1): the automatic treatment from the
 * account type and wording, "probably internal" rows held as unresolved, and
 * the kind of a link from the accounts on each side. SYNTHETIC data only.
 */
import { describe, expect, it } from "vitest";
import { catId, counted, expectValid, freshDoc, importFiles, later } from "../../../tests/support/ledger";
import { hsbcCard, lloyds, savings, templateStatement, type StatementSpec } from "../../../tests/synthetic/household";
import type { Account, Transaction, WorkspaceDocument } from "../workspace/schema";
import { automaticTreatment, classify, classifyContext, householdTotals, isInternal, linkTransactions, linkTreatment, probableInternal, TREATMENT_LABELS, TREATMENT_SHORT } from "./index";

const file = (name: string, spec: StatementSpec) => ({ name, text: templateStatement(spec) });
const LOAN = "99990007";
const loan = (rows: StatementSpec["rows"]): StatementSpec => ({ provider: "Halifax", nickname: "SYNTHETIC Car loan", type: "loan", number: LOAN, rows });

async function household(): Promise<WorkspaceDocument> {
  return (
    await importFiles(freshDoc(), [
      file("lloyds.csv", lloyds([{ date: "2026-04-01", description: "SYNTHETIC SHOP", out: "1.00" }])),
      file("card.csv", hsbcCard([{ date: "2026-04-01", description: "SYNTHETIC SHOP", out: "1.00" }])),
      file("savings.csv", savings([{ date: "2026-04-01", description: "SYNTHETIC OPENING DEPOSIT", in: "1.00" }])),
      file("loan.csv", loan([{ date: "2026-04-01", description: "SYNTHETIC LOAN ADVANCE", out: "1.00" }])),
    ])
  ).doc;
}

function accountOf(doc: WorkspaceDocument, type: Account["type"]): Account {
  const found = doc.accounts.find((a) => a.type === type);
  if (!found) throw new Error(`no ${type} account`);
  return found;
}

const tx = (base: Transaction, description: string, amount: number): Transaction => ({ ...base, description, amount });

describe("automaticTreatment", () => {
  it("reads card rows as spending, fees, cash or refunds", async () => {
    const doc = await household();
    const card = accountOf(doc, "credit-card");
    const base = counted(doc)[0] as Transaction;
    expect(automaticTreatment(tx(base, "SYNTHETIC GROCER", -100), card)).toBe("spending");
    expect(automaticTreatment(tx(base, "INTEREST CHARGED", -100), card)).toBe("fees-interest");
    expect(automaticTreatment(tx(base, "LATE PAYMENT FEE", -100), card)).toBe("fees-interest");
    expect(automaticTreatment(tx(base, "CASH WITHDRAWAL ATM", -100), card)).toBe("cash-advance");
    expect(automaticTreatment(tx(base, "SYNTHETIC GROCER REFUND", 100), card)).toBe("refund");
  });

  it("reads loan rows as fees and interest or as money in and out", async () => {
    const doc = await household();
    const account = accountOf(doc, "loan");
    const base = counted(doc)[0] as Transaction;
    expect(automaticTreatment(tx(base, "INTEREST", -100), account)).toBe("fees-interest");
    expect(automaticTreatment(tx(base, "SYNTHETIC LOAN ADVANCE", -100), account)).toBe("money-out");
    expect(automaticTreatment(tx(base, "SYNTHETIC CREDIT", 100), account)).toBe("money-in");
  });

  it("reads bank rows as income only for interest, and fees unless they are transfers", async () => {
    const doc = await household();
    const bank = accountOf(doc, "current");
    const base = counted(doc)[0] as Transaction;
    expect(automaticTreatment(tx(base, "INTEREST PAID", 100), bank)).toBe("income");
    expect(automaticTreatment(tx(base, "SYNTHETIC EMPLOYER", 100), bank)).toBe("money-in");
    expect(automaticTreatment(tx(base, "MONTHLY ACCOUNT FEE", -100), bank)).toBe("fees-interest");
    expect(automaticTreatment(tx(base, "TRANSFER FEE REFUND TO SAVINGS", -100), bank)).toBe("money-out");
    expect(automaticTreatment(tx(base, "SYNTHETIC SHOP", -100), null)).toBe("money-out");
  });
});

describe("probableInternal", () => {
  it("holds one side of a card or loan repayment, or a row naming another household account", async () => {
    const doc = await household();
    const bank = accountOf(doc, "current");
    const card = accountOf(doc, "credit-card");
    const saver = accountOf(doc, "savings");
    const loanAccount = accountOf(doc, "loan");
    const all = doc.accounts.filter((a) => a.inHousehold);
    const base = counted(doc)[0] as Transaction;

    expect(probableInternal(tx(base, "PAYMENT RECEIVED - THANK YOU", 100), null, all)).toBeNull();
    expect(probableInternal(tx(base, "PAYMENT RECEIVED - THANK YOU", 100), card, all)).toBe("card-repayment");
    expect(probableInternal(tx(base, "SYNTHETIC GROCER", -100), card, all)).toBeNull();
    expect(probableInternal(tx(base, "PAYMENT RECEIVED - THANK YOU", 100), loanAccount, all)).toBe("loan-repayment");
    expect(probableInternal(tx(base, "SYNTHETIC LOAN ADVANCE", -100), loanAccount, all)).toBeNull();
    expect(probableInternal(tx(base, "HSBC CREDIT CARD", -100), bank, all)).toBe("card-repayment");

    // Naming another account by its last four digits.
    expect(probableInternal(tx(base, "TO 99994321", -100), bank, all)).toBe("card-repayment");
    expect(probableInternal(tx(base, "TO A/C 99990007", -100), bank, all)).toBe("loan-repayment");
    expect(probableInternal(tx(base, "TO A/C 99990003", -100), bank, all)).toBe("savings-contribution");
    expect(probableInternal(tx(base, "FROM A/C 99990003", 100), bank, all)).toBe("savings-withdrawal");
    expect(probableInternal(tx(base, "FROM A/C 99990001", 100), saver, all)).toBe("savings-contribution");
    expect(probableInternal(tx(base, "TO A/C 99990001", -100), saver, all)).toBe("transfer");
    // By a specific nickname.
    expect(probableInternal(tx(base, "TO SYNTHETIC RAINY DAY SAVER REF 1", -100), bank, all)).toBe("savings-contribution");
    // Transfer words alone are not enough.
    expect(probableInternal(tx(base, "TRANSFER TO J SMITH", -100), bank, all)).toBeNull();
  });
});

describe("linkTreatment and classify", () => {
  it("names a link by the accounts on each side", async () => {
    let doc = await household();
    const ids = (type: Account["type"]) => counted(doc).filter((t) => t.accountId === accountOf(doc, type).id);
    const extra = (
      await importFiles(doc, [
        file("lloyds-2.csv", lloyds([
          { date: "2026-05-01", description: "SYNTHETIC OUT A", out: "10.00" },
          { date: "2026-05-02", description: "SYNTHETIC OUT B", out: "20.00" },
          { date: "2026-05-03", description: "SYNTHETIC IN C", in: "30.00" },
        ])),
        file("savings-2.csv", savings([
          { date: "2026-05-01", description: "SYNTHETIC IN A", in: "10.00" },
          { date: "2026-05-03", description: "SYNTHETIC OUT C", out: "30.00" },
        ])),
        file("loan-2.csv", loan([{ date: "2026-05-02", description: "SYNTHETIC IN B", in: "20.00" }])),
      ], later(1))
    ).doc;
    doc = extra;
    const one = (d: string) => counted(doc).find((t) => t.description === d) as Transaction;
    doc = linkTransactions(doc, [one("SYNTHETIC OUT A").id, one("SYNTHETIC IN A").id], later(2)).doc;
    doc = linkTransactions(doc, [one("SYNTHETIC OUT B").id, one("SYNTHETIC IN B").id], later(3)).doc;
    doc = linkTransactions(doc, [one("SYNTHETIC OUT C").id, one("SYNTHETIC IN C").id], later(4)).doc;
    expectValid(doc);
    const context = classifyContext(doc);
    const kinds = doc.links.map((l) => linkTreatment(context.accounts, doc, l, context.byId));
    expect(kinds.sort()).toEqual(["loan-repayment", "savings-contribution", "savings-withdrawal"]);
    expect(classify(context, one("SYNTHETIC IN B"))).toMatchObject({ treatment: "loan-repayment", basis: "matched" });
    expect(ids("loan").length).toBeGreaterThan(0);
    const totals = householdTotals(doc, { from: "2026-05-01" as never, to: "2026-05-31" as never })[0];
    expect(totals?.internal).toMatchObject({ "loan-repayment": 2_000, "savings-contribution": 1_000, "savings-withdrawal": 3_000 });
  });

  it("classifies an unassigned row by its words alone", async () => {
    const text = templateStatement({ provider: "", nickname: "", type: "current", number: "", rows: [{ date: "2026-04-02", description: "SYNTHETIC RENT", out: "900.00" }] });
    const doc = (await importFiles(freshDoc(), [{ name: "loose.csv", text }])).doc;
    const t = counted(doc)[0] as Transaction;
    expect(classify(classifyContext(doc), t)).toEqual({ treatment: "money-out", basis: "automatic", status: "suggested", linkId: null, categoryId: null, beneficiaryId: null, parts: null });
    expect(t.suggestion?.categoryId).toBe(catId(doc, "rent"));
  });

  it("has a label for every treatment", () => {
    for (const key of Object.keys(TREATMENT_LABELS) as (keyof typeof TREATMENT_LABELS)[]) {
      expect(TREATMENT_LABELS[key].length).toBeGreaterThan(3);
      expect(TREATMENT_SHORT[key].length).toBeGreaterThan(2);
    }
    expect(isInternal("card-repayment")).toBe(true);
    expect(isInternal("spending")).toBe(false);
  });
});
