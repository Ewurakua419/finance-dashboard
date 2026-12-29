/**
 * Flow roles and the pure cash-flow sums (PRD §8.1–8.2), one rule at a time:
 * every treatment and direction lands on exactly one role, every role lands
 * in the right place in use of income, and every kind of difference lands on
 * the right bridge line. Hand-built SYNTHETIC parts; no documents needed.
 */
import { describe, expect, it } from "vitest";
import type { DateRange, LocalDate } from "../dates";
import type { CurrencyCode } from "../money";
import type { Account, Category, Transaction, Treatment } from "../workspace/schema";
import { allocationEffect, dataRange, inRange, isCashAccount, roleFor, type FlowPart, type FlowRole } from "./roles";
import { allocationSummary, cashBridge, dayBefore } from "./use-of-income";

const GBP = "GBP" as CurrencyCode;
const d = (s: string) => s as LocalDate;
const range: DateRange = { from: d("2026-03-01"), to: d("2026-03-31") };
const fmt = (minor: number) => `£${(minor / 100).toFixed(2)}`;

const account = (id: string, type: Account["type"], inHousehold = true) => ({ id, type, inHousehold, currency: GBP }) as unknown as Account;
const category = (key: string, group: Category["group"] = "living", essential: Category["essential"] = "undecided") => ({ id: `cat_${key}`, key, group, essential, parentId: null, name: key }) as unknown as Category;

const current = account("acc_current", "current");
const card = account("acc_card", "credit-card");
const loan = account("acc_loan", "mortgage");
const isa = account("acc_isa", "savings");

let n = 0;
function part(role: FlowRole, amount: number, extra: Partial<FlowPart> = {}): FlowPart {
  n += 1;
  return {
    transaction: { id: `txn_${n}` } as unknown as Transaction,
    account: current,
    partIndex: null,
    amount,
    currency: GBP,
    treatment: "spending",
    basis: "owner",
    role,
    category: null,
    topCategory: null,
    group: null,
    essential: "undecided",
    date: d("2026-03-10"),
    postedDate: d("2026-03-10"),
    ...extra,
  };
}

describe("roleFor: every treatment has one role", () => {
  const cases: [Treatment, number, string | null, Account[], FlowRole][] = [
    ["income", 100, null, [], "income"],
    ["spending", -100, null, [], "spending"],
    ["fees-interest", -5, null, [], "spending"],
    ["refund", 20, null, [], "spending"],
    ["receipt", 50, null, [], "receipt"],
    ["savings-withdrawal", 70, null, [], "withdrawal"],
    ["savings-withdrawal", -70, null, [], "own-accounts"],
    ["investment-withdrawal", 70, null, [], "withdrawal"],
    ["cash-withdrawal", -40, null, [], "cash"],
    ["cash-advance", -40, null, [], "cash"],
    ["money-in", 10, null, [], "unclassified-in"],
    ["money-out", -10, null, [], "unclassified-out"],
    ["transfer", -10, null, [], "own-accounts"],
    ["card-repayment", -300, null, [], "card-repayment"],
    ["loan-repayment", 300, null, [], "own-accounts"],
    ["loan-repayment", -300, "debt-overpayment", [], "additional-principal"],
    ["loan-repayment", -900, "mortgage-payment", [], "unsplit-instalment"],
    ["loan-repayment", -200, "loan-principal", [], "required-principal"],
    ["savings-contribution", 300, null, [], "own-accounts"],
    ["savings-contribution", -300, "pension-contribution", [], "pension"],
    ["savings-contribution", -300, null, [account("acc_pension", "pension")], "pension"],
    ["savings-contribution", -300, "asset-purchase", [], "other-allocation"],
    ["savings-contribution", -300, null, [account("acc_inv", "investment")], "invested"],
    ["savings-contribution", -300, null, [isa], "saved"],
    ["investment-contribution", -300, "pension-contribution", [], "pension"],
    ["investment-contribution", -300, "asset-purchase", [], "other-allocation"],
    ["investment-contribution", -300, null, [], "invested"],
  ];
  it.each(cases)("%s of %i (%s) → %s", (treatment, amount, key, destinations, role) => {
    expect(roleFor(treatment, "owner", amount, key ? category(key) : null, destinations)).toBe(role);
  });

  it("a saving into an investments-group category is invested", () => {
    expect(roleFor("savings-contribution", "owner", -100, category("stocks-isa", "investments"), [])).toBe("invested");
  });

  it("a transfer whose other side isn't imported is unresolved, whichever treatment it would have had", () => {
    expect(roleFor("transfer", "unresolved", 100, null, [])).toBe("unresolved-in");
    expect(roleFor("card-repayment", "unresolved", -100, null, [])).toBe("unresolved-out");
  });
});

describe("small helpers", () => {
  it("dataRange is null with no parts, otherwise first and last date", () => {
    expect(dataRange([])).toBeNull();
    expect(dataRange([part("income", 1, { date: d("2026-02-03") }), part("spending", -1, { date: d("2026-01-09") }), part("spending", -1, { date: d("2026-04-30") })])).toEqual({ from: "2026-01-09", to: "2026-04-30" });
  });
  it("inRange with no range is always true; dayBefore crosses months", () => {
    expect(inRange(d("1999-01-01"), null)).toBe(true);
    expect(inRange(d("2026-04-01"), range)).toBe(false);
    expect(dayBefore(range)).toBe("2026-02-28");
  });
  it("cash accounts exclude cards, loans, investments, pensions and accounts outside the household", () => {
    expect([current, isa, card, loan, account("a", "investment"), account("b", "pension"), account("c", "current", false)].map(isCashAccount)).toEqual([true, true, false, false, false, false, false]);
  });
  it("allocationEffect counts only allocation roles", () => {
    expect(allocationEffect({ role: "saved", amount: -5 })).toBe(-5);
    expect(allocationEffect({ role: "receipt", amount: 5 })).toBe(0);
  });
});

describe("allocationSummary: every role lands in its place", () => {
  const parts = [
    part("income", 500_000),
    part("spending", -10_000, { group: "giving", essential: "flexible" }),
    part("spending", -20_000, { group: "tax", essential: "essential" }),
    part("spending", -3_000, { group: "debt-costs" }),
    part("spending", -40_000, { group: "living", essential: "essential" }),
    part("spending", -5_000), // no category
    part("spending", 1_000, { group: "living" }), // a refund
    part("required-principal", -30_000),
    part("unsplit-instalment", -90_000),
    part("saved", -25_000),
    part("pension", -15_000),
    part("invested", -10_000),
    part("additional-principal", -7_000),
    part("other-allocation", -2_000),
    part("receipt", 6_000),
    part("withdrawal", 4_000),
    part("cash", -1_500),
    part("unclassified-in", 800),
    part("unclassified-out", -900),
    part("unresolved-in", 700),
    part("unresolved-out", -600),
    part("own-accounts", -50_000),
    part("card-repayment", -12_000),
    part("income", 1_000, { currency: "EUR" as CurrencyCode }),
    part("income", 1, { date: d("2026-04-01") }), // outside the range
  ];
  const [eur, gbp] = allocationSummary(parts, range, ["SYNTHETIC current: no statement for 1–9 March"], fmt);

  it("splits spending by group, by essential flag and counts refunds", () => {
    expect(gbp?.spending).toMatchObject({ net: 77_000, giving: 10_000, tax: 20_000, interestFees: 3_000, living: 39_000, noCategory: 5_000, refunds: 1_000, essential: 60_000, flexible: 10_000, undecided: 7_000 });
  });

  it("works capacity and cash left from the roles, pension inside invested", () => {
    expect(gbp).toMatchObject({
      income: 500_000,
      requiredPrincipal: 30_000,
      unsplitInstalments: 90_000,
      totalSpendingAndRequired: 197_000,
      capacity: 303_000,
      saved: 25_000,
      pension: 15_000,
      invested: 25_000,
      additionalPrincipal: 7_000,
      otherAllocations: 2_000,
      cashLeft: 244_000,
      receipts: 6_000,
      withdrawals: 4_000,
      cash: 1_500,
      unclassifiedIn: 800,
      unclassifiedOut: 900,
      unresolvedIn: 700,
      unresolvedOut: 600,
    });
  });

  it("lists every gap, and shares are not available while coverage is incomplete", () => {
    expect(gbp?.gaps.map((g) => g.kind)).toEqual(["coverage", "unclassified", "unresolved", "unsplit"]);
    expect(gbp?.complete).toBe(false);
    expect(gbp?.investedShare.value).toBeNull();
  });

  it("keeps each currency apart, sorted", () => {
    expect(eur).toMatchObject({ currency: "EUR", income: 1_000, cashLeft: 1_000 });
  });
});

describe("cashBridge: every difference lands on one line", () => {
  it("labels each kind of difference and adds up exactly", () => {
    const parts = [
      part("income", 300_000),
      part("spending", -1_000, { account: card }), // card spending: in cash left, not in the bank
      part("required-principal", -500, { account: loan }), // loan side
      part("spending", -2_000, { account: account("acc_other", "current", true), postedDate: d("2026-03-11") }),
      part("receipt", 3_000),
      part("withdrawal", 4_000),
      part("cash", -1_000),
      part("unclassified-in", 100),
      part("unresolved-out", -200),
      part("card-repayment", -1_500),
      part("own-accounts", -6_000),
      part("spending", -700, { date: d("2026-02-27"), postedDate: d("2026-03-02") }), // posted in range, spent before it
    ];
    const ids = new Set([current.id]);
    const [b] = cashBridge(parts, range, ids);
    const lines = Object.fromEntries((b?.lines ?? []).map((l) => [l.kind, l.amount]));
    expect(lines).toEqual({
      timing: -700,
      cards: 1_000 - 1_500,
      loans: 500,
      "outside-view": 2_000,
      receipts: 3_000,
      withdrawals: 4_000,
      cash: -1_000,
      unclassified: 100,
      unresolved: -200,
      "own-accounts": -6_000,
    });
    expect(b?.bankChange).toBe((b?.cashLeft ?? 0) + (b?.lines ?? []).reduce((s, l) => s + l.amount, 0));
    expect(b?.accounts.map((a) => a.id)).toEqual(["acc_current"]);
  });

  it("defaults to the household cash accounts and skips parts outside both dates", () => {
    const [b] = cashBridge([part("income", 100), part("income", 100, { date: d("2026-05-01"), postedDate: d("2026-05-01") })], range);
    expect(b).toMatchObject({ bankChange: 100, cashLeft: 100, lines: [] });
  });
});
