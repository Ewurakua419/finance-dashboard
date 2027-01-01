/** The page files must have the same names whichever system builds the app. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "hf-segments-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const fix = async () => ((await import(/* @vite-ignore */ new URL("../../scripts/segment-files.mjs", import.meta.url).href)) as { fixSegmentFiles: (dir: string) => Promise<number> }).fixSegmentFiles(root);
const file = (path: string, text = path) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};

it("renames what a Windows build writes, at any depth", async () => {
  file("accounts/__next.accounts/__PAGE__.txt", "page");
  file("accounts/__next.accounts.txt");
  file("a/__next.a/b/__PAGE__.txt", "deep");
  file("_next/static/keep.js");
  expect(await fix()).toBeGreaterThan(0);
  expect(readdirSync(join(root, "accounts")).sort()).toEqual(["__next.accounts.__PAGE__.txt", "__next.accounts.txt"]);
  expect(readFileSync(join(root, "accounts/__next.accounts.__PAGE__.txt"), "utf8")).toBe("page");
  expect(readdirSync(join(root, "a"))).toEqual(["__next.a.b.__PAGE__.txt"]);
  expect(await fix()).toBe(0);
});

it("never overwrites a file", async () => {
  file("x/__next.x/__PAGE__.txt");
  file("x/__next.x.__PAGE__.txt");
  await expect(fix()).rejects.toThrow("already exists");
});
