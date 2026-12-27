import { describe, expect, it } from "vitest";
import { expectValid, freshDoc, importFiles, T0 } from "../../../tests/support/ledger";
import { statement, templateCsv } from "../../../tests/synthetic/csv-statements";
import type { LocalDate } from "../dates";
import type { Id } from "../ids";
import type { WorkspaceDocument } from "../workspace/schema";
import {
  accountIdentity,
  accountLabel,
  addAccount,
  addPerson,
  ChangeError,
  ownerLabel,
  PERSON_ROLE_LABELS,
  previewAccountRemoval,
  removeAccount,
  removePerson,
  updateAccount,
  updatePerson,
  usesAmountOwed,
  type AccountInput,
} from "./index";

const input = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  nickname: "SYNTHETIC Joint current",
  provider: "SYNTHETIC BANK A",
  type: "current",
  currency: "GBP",
  ownerIds: [],
  inHousehold: true,
  status: "active",
  openedOn: null,
  closedOn: null,
  ...overrides,
});

function withPeople() {
  let doc = freshDoc();
  const a = addPerson(doc, { nickname: "SYNTHETIC Sam", role: "adult" }, T0);
  doc = a.doc;
  const b = addPerson(doc, { nickname: "SYNTHETIC Alex", role: "adult" }, T0);
  doc = b.doc;
  const c = addPerson(doc, { nickname: "SYNTHETIC Gran", role: "beneficiary" }, T0);
  return { doc: c.doc, sam: a.person, alex: b.person, gran: c.person };
}

describe("people", () => {
  it("adds people with roles; beneficiaries are outside the household", () => {
    const { doc, sam, gran } = withPeople();
    expectValid(doc);
    expect(sam).toMatchObject({ nickname: "SYNTHETIC Sam", role: "adult", inHousehold: true });
    expect(gran.inHousehold).toBe(false);
    expect(doc.audit.filter((e) => e.action === "person.added")).toHaveLength(3);
    expect(Object.keys(PERSON_ROLE_LABELS)).toEqual(["adult", "dependent", "beneficiary"]);
  });

  it("refuses duplicate, empty and unknown-role people", () => {
    const { doc } = withPeople();
    expect(() => addPerson(doc, { nickname: "synthetic sam", role: "adult" })).toThrow(/already someone called/);
    expect(() => addPerson(doc, { nickname: "  ", role: "adult" })).toThrow(ChangeError);
    expect(() => addPerson(doc, { nickname: "x".repeat(81), role: "adult" })).toThrow("Enter a name of up to 80 characters.");
    expect(() => addPerson(doc, { nickname: "New", role: "boss" as never })).toThrow("Choose who this person is.");
  });

  it("updates a person, and returns the same document when nothing changed", () => {
    const { doc, sam, alex } = withPeople();
    expect(updatePerson(doc, sam.id, { nickname: sam.nickname, role: "adult" })).toBe(doc);
    const next = expectValid(updatePerson(doc, sam.id, { nickname: "SYNTHETIC Samuel", role: "dependent" }, T0));
    expect(next.persons.find((p) => p.id === sam.id)).toMatchObject({ nickname: "SYNTHETIC Samuel", role: "dependent", inHousehold: true });
    expect(() => updatePerson(doc, sam.id, { nickname: alex.nickname, role: "adult" })).toThrow(/already someone called/);
    expect(() => updatePerson(doc, "per_missing" as Id<"person">, { nickname: "x", role: "adult" })).toThrow(/no longer in this workspace/);
  });

  it("refuses to remove an account owner, otherwise removes", () => {
    const { doc, sam, alex } = withPeople();
    const owned = addAccount(doc, input({ ownerIds: [sam.id] }), T0).doc;
    expect(() => removePerson(owned, sam.id)).toThrow(/SYNTHETIC Sam is an owner of 1 account \(SYNTHETIC Joint current\)/);
    const removed = expectValid(removePerson(owned, alex.id, T0));
    expect(removed.persons.map((p) => p.nickname)).not.toContain("SYNTHETIC Alex");
    expect(() => removePerson(removed, alex.id)).toThrow(/no longer in this workspace/);
  });

  it("lists up to three owned accounts in the refusal", () => {
    const people = withPeople();
    const { sam } = people;
    let { doc } = people;
    for (const n of [1, 2, 3, 4]) doc = addAccount(doc, input({ nickname: `SYNTHETIC ${n}`, ownerIds: [sam.id] }), T0).doc;
    expect(() => removePerson(doc, sam.id)).toThrow("SYNTHETIC Sam is an owner of 4 accounts (SYNTHETIC 1, SYNTHETIC 2, SYNTHETIC 3, …). Change the owners of those accounts first.");
  });
});

describe("accounts", () => {
  it("adds a manual account with sole, joint or no owner", () => {
    const { doc, sam, alex } = withPeople();
    const sole = addAccount(doc, input({ nickname: "Sole", ownerIds: [sam.id] }), T0);
    const joint = addAccount(sole.doc, input({ nickname: "Joint", ownerIds: [sam.id, alex.id] }), T0);
    const none = addAccount(joint.doc, input({ nickname: "Nobody", provider: "" }), T0);
    expectValid(none.doc);
    expect(ownerLabel(none.doc, sole.account)).toBe("SYNTHETIC Sam");
    expect(ownerLabel(none.doc, joint.account)).toBe("Joint: SYNTHETIC Sam and SYNTHETIC Alex");
    expect(ownerLabel(none.doc, none.account)).toBe("Owner not set yet");
    expect(none.account).toMatchObject({ provider: null, origin: "manual", identity: null, status: "active" });
    expect(accountLabel(none.account)).toBe("Nobody");
    expect(accountLabel(sole.account)).toBe("Sole (SYNTHETIC BANK A)");
  });

  it("shows an owner removed from the document as unknown", () => {
    const { doc, sam } = withPeople();
    const { account } = addAccount(doc, input({ ownerIds: [sam.id] }), T0);
    const orphan = { ...doc, persons: [] } satisfies WorkspaceDocument;
    expect(ownerLabel(orphan, account)).toBe("Unknown person");
  });

  it("stores only a fingerprint and last four digits", async () => {
    const doc = freshDoc();
    const identity = await accountIdentity(doc.accountKey, "99990001");
    const { doc: next, account } = addAccount(doc, input({ identity }), T0);
    expectValid(next);
    expect(accountLabel(account)).toBe("SYNTHETIC Joint current (SYNTHETIC BANK A ••0001)");
    expect(JSON.stringify(next)).not.toContain("99990001");
  });

  it("checks every field", async () => {
    const { doc, sam } = withPeople();
    const identity = await accountIdentity(doc.accountKey, "99990001");
    const first = addAccount(doc, input({ identity }), T0).doc;
    expect(() => addAccount(first, input({ nickname: "Other", identity }))).toThrow('The account "SYNTHETIC Joint current" already has that account number.');
    expect(() => addAccount(doc, input({ type: "piggy" as never }))).toThrow("Choose the type of account.");
    expect(() => addAccount(doc, input({ status: "lost" as never }))).toThrow("Choose the account's status.");
    expect(() => addAccount(doc, input({ currency: "XXX" }))).toThrow("Choose the account's currency.");
    expect(() => addAccount(doc, input({ ownerIds: ["per_gone" as Id<"person">] }))).toThrow(/no longer in this workspace/);
    expect(() => addAccount(doc, input({ ownerIds: [sam.id, sam.id] }))).toThrow("An owner is listed twice.");
    expect(() => addAccount(doc, input({ status: "closed", openedOn: "2026-02-01" as LocalDate, closedOn: "2026-01-01" as LocalDate }))).toThrow(/before the opening date/);
    expect(() => addAccount(doc, input({ status: "active", closedOn: "2026-01-01" as LocalDate }))).toThrow(/only used for a closed account/);
    expect(() => addAccount(doc, input({ nickname: "" }))).toThrow("Enter an account nickname of up to 80 characters.");
    expect(() => addAccount(doc, input({ provider: "p".repeat(81) }))).toThrow(/80 characters or fewer/);
    expect(expectValid(addAccount(doc, input({ status: "closed", openedOn: "2020-01-01" as LocalDate, closedOn: "2026-01-01" as LocalDate }), T0).doc)).toBeTruthy();
  });

  it("updates, keeping or removing the stored number", async () => {
    const doc = freshDoc();
    const identity = await accountIdentity(doc.accountKey, "99990001");
    const { doc: d1, account } = addAccount(doc, input({ identity }), T0);
    const kept = expectValid(updateAccount(d1, account.id, input({ nickname: "Renamed" }), T0));
    expect(kept.accounts[0]).toMatchObject({ nickname: "Renamed", identity });
    const removed = expectValid(updateAccount(kept, account.id, input({ identity: null }), T0));
    expect(removed.accounts[0]?.identity).toBeNull();
    expect(removed.audit.at(-1)?.action).toBe("account.updated");
    expect(() => updateAccount(d1, "acc_gone" as Id<"account">, input())).toThrow(/no longer in this workspace/);
  });

  it("refuses a currency change once statements use the account", async () => {
    let doc = freshDoc();
    const imported = await importFiles(doc, [{ name: "a.csv", text: templateCsv(statement({ seed: 1 })) }]);
    doc = imported.doc;
    const account = doc.accounts[0];
    if (!account) throw new Error("no account");
    expect(() => updateAccount(doc, account.id, input({ currency: "USD" }))).toThrow(/currency/i);
    const empty = addAccount(freshDoc(), input(), T0);
    expect(expectValid(updateAccount(empty.doc, empty.account.id, input({ currency: "USD" }), T0)).accounts[0]?.currency).toBe("USD");
  });

  it("removes an account with its statements and transactions, after a preview", async () => {
    const imported = await importFiles(freshDoc(), [{ name: "a.csv", text: templateCsv(statement({ seed: 2 })) }]);
    const account = imported.doc.accounts[0];
    if (!account) throw new Error("no account");
    expect(previewAccountRemoval(imported.doc, account.id)).toEqual({ statements: 1, transactions: 12, manualTransactions: 0 });
    const next = expectValid(removeAccount(imported.doc, account.id, T0));
    expect(next.accounts).toEqual([]);
    expect(next.statements).toEqual([]);
    expect(next.transactions).toEqual([]);
    expect(next.audit.at(-1)?.detail).toBe("Account removed with 1 statement(s) and 12 transaction(s).");
    expect(() => removeAccount(next, account.id)).toThrow(/no longer in this workspace/);
  });

  it("uses the amount-owed convention for credit cards, loans and mortgages", () => {
    expect(["credit-card", "loan", "mortgage"].every((t) => usesAmountOwed(t as never))).toBe(true);
    expect(["current", "savings", "unknown"].some((t) => usesAmountOwed(t as never))).toBe(false);
  });
});
