import { describe, expect, it } from "vitest";
import { ID_KINDS, InvalidIdError, isId, newId, parseId } from "./ids";

describe("stable IDs", () => {
  it("generates prefixed UUID v4 identifiers", () => {
    const id = newId("account");
    expect(id).toMatch(/^acct_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isId("account", id)).toBe(true);
  });

  it("does not accept an ID of a different kind", () => {
    const txn = newId("transaction");
    expect(isId("account", txn)).toBe(false);
    expect(() => parseId("account", txn)).toThrow(InvalidIdError);
  });

  it("rejects malformed or non-string values", () => {
    for (const bad of [null, 42, "", "acct_", "acct_not-a-uuid", "acct_00000000-0000-1000-8000-000000000000"]) {
      expect(isId("account", bad)).toBe(false);
    }
  });

  it("is unique across many generations", () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newId("transaction")));
    expect(ids.size).toBe(10_000);
  });

  it("has unique prefixes for every kind", () => {
    const prefixes = Object.values(ID_KINDS);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("parses valid stored IDs back unchanged", () => {
    const id = newId("goal");
    expect(parseId("goal", id)).toBe(id);
  });
});
