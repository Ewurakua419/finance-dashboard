/** Every numbered Windows check is either done by a test that really exists, or is on the guided list. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { must } from "../support/ledger";

const at = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const list = JSON.parse(at("tests/manual/windows-checks.json")) as {
  automatic: Record<string, { file: string; test: string }[]>;
  byHand: { id: string; places: string[]; covers: number[]; steps: string[]; expect: string }[];
};

it("names tests that exist", () => {
  const missing = Object.entries(list.automatic).flatMap(([n, refs]) => refs.filter((r) => !at(r.file).includes(r.test)).map((r) => `${n}: ${r.file} "${r.test}"`));
  expect(missing).toEqual([]);
});

it("leaves no check out", () => {
  const numbers = [...at("docs/windows-validation.md").matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1]));
  const covered = new Set([...Object.keys(list.automatic).map(Number), ...list.byHand.flatMap((s) => s.covers)]);
  expect(numbers.length).toBeGreaterThan(100);
  expect(numbers.filter((n) => !covered.has(n))).toEqual([]);
});

it("gives every guided step something to do and something to expect", () => {
  expect(new Set(list.byHand.map((s) => s.id)).size).toBe(list.byHand.length);
  for (const s of list.byHand) expect([must(s.steps[0]).length > 0, s.expect.length > 0, s.places.every((p) => ["edge", "chrome", "app"].includes(p))]).toEqual([true, true, true]);
});

it("gives the passphrase of the sample file it hands out", () => {
  const version = must(/workspace-v(\d+)\.hfw/.exec(at("tests/synthetic/write-pdfs.test.ts")))[1];
  const given = [...JSON.stringify(list).matchAll(/SYNTHETIC fixture passphrase v(\d+)/g)].map((m) => m[1]);
  expect(given.length).toBeGreaterThan(0);
  expect(new Set(given)).toEqual(new Set([version]));
});
