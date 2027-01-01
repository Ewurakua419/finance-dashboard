/** The guided checks page: answers come only from the page itself, and results can be shared safely. */
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const HOST = "127.0.0.1:4174";
const load = async (path: string): Promise<Record<string, unknown>> => (await import(/* @vite-ignore */ new URL(`../../scripts/checks/${path}`, import.meta.url).href)) as Record<string, unknown>;
const open = { edge: vi.fn() };
const state = { computer: {}, source: "", automatic: { a: { title: "SYNTHETIC check", ok: false, seconds: 1, detail: "", tail: `at ${homedir()}/x`, at: "2027-01-01T10:00:00Z" } }, byHand: {} as Record<string, { result: string | null; note: string }> };
let server: Server;
let text: (s: unknown) => string;

beforeAll(async () => {
  const { guideServer } = (await load("guide-server.mjs")) as { guideServer: (s: unknown, o: unknown) => Server };
  text = ((await load("results.mjs")) as { report: (s: unknown) => string }).report;
  server = guideServer(state, { token: "secret", open });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(() => void server.close());

const call = (method: string, path: string, headers: Record<string, string> = {}, body = "") =>
  new Promise<number>((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, method, path, headers: { host: HOST, ...headers } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    r.on("error", reject);
    r.end(body);
  });
const mine = { origin: `http://${HOST}`, "x-token": "secret" };

it("serves only its own three files, and only at its own address", async () => {
  expect(await call("GET", "/")).toBe(200);
  expect(await call("GET", "/../../package.json")).toBe(404);
  expect(await call("GET", "/", { host: "evil.invalid" })).toBe(403);
});

it("refuses anything from another page or without the one-time code", async () => {
  expect(await call("POST", "/state", { ...mine, origin: "http://evil.invalid" })).toBe(403);
  expect(await call("POST", "/state", { origin: mine.origin })).toBe(403);
  expect(await call("POST", "/open", mine, '{"what":"calc"}')).toBe(400);
  expect(await call("POST", "/open", mine, '{"what":"constructor"}')).toBe(400);
  expect(await call("POST", "/open", mine, '{"what":"edge"}')).toBe(200);
  expect(open.edge).toHaveBeenCalledOnce();
  expect(await call("POST", "/answer", mine, '{"key":"nothing:edge","result":"pass","note":""}')).toBe(400);
  expect(await call("POST", "/answer", mine, "not json")).toBe(400);
});

it("writes one report that says what isn't done, without the owner's folder", () => {
  const r = text({ ...state, byHand: { "save:edge": { result: "fail", note: "a | b\nc" } } });
  expect(r).toContain("**FAIL** | a \\| b c |");
  expect(r).toContain("Not done yet");
  expect(r).toContain("[home]/x");
  expect(r).not.toContain(homedir());
});
