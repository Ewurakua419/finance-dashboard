/**
 * The `test` every browser test uses. It stands in for "repeat this with the
 * network off": anything that isn't this computer is refused, as if the cable
 * were out, and the test fails if the app even tried (PRD §3.1, T12).
 */
import { test as base } from "@playwright/test";

export { expect, type Page } from "@playwright/test";

const LOCAL = new Set(["127.0.0.1", "localhost"]);
const isLocal = (address: string) => {
  const url = new URL(address);
  return LOCAL.has(url.hostname) || url.protocol === "data:" || url.protocol === "blob:";
};

export const test = base.extend<{ triesTheInternet: boolean; staysLocal: void }>({
  /** Only for the tests that check that an attempt is refused. */
  triesTheInternet: [false, { option: true }],
  staysLocal: [
    async ({ context, triesTheInternet }, use) => {
      const attempts: string[] = [];
      if (!triesTheInternet) {
        context.on("request", (request) => {
          if (!isLocal(request.url())) attempts.push(request.url());
        });
        await context.route((url) => !isLocal(url.href), (route) => route.abort("internetdisconnected"));
      }
      await use();
      base.expect(attempts, "the app asks for nothing outside this computer").toEqual([]);
    },
    { auto: true },
  ],
});
