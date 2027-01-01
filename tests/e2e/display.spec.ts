/**
 * Light and dark display (D92): follows the computer, can be picked on every
 * page, is kept only in the workspace, prints light, and every word stays
 * readable in both. SYNTHETIC data only.
 */
import { expect, test, type Page } from "./support/test";
import { nav, newWorkspace, openSaved, PASS, unlockFile } from "./support/workspace";

const LIGHT = "rgb(247, 247, 245)";
const DARK = "rgb(22, 23, 25)";
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const pick = (page: Page, mode: "system" | "light" | "dark") => page.getByTestId("display-mode").selectOption(mode);

test("matches the computer until a choice is made, on the passphrase screen too", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.getByTestId("display-mode")).toHaveValue("system");
  expect(await background(page)).toBe(DARK);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background(page)).toBe(LIGHT);
  await pick(page, "dark");
  expect(await background(page)).toBe(DARK);
  await page.emulateMedia({ colorScheme: "dark" });
  await pick(page, "light");
  expect(await background(page)).toBe(LIGHT);
  // Nothing is kept outside the workspace file, so a reload starts again.
  await page.reload();
  expect(await background(page)).toBe(DARK);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
});

test("the choice is saved in the workspace and comes back when it is opened", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await newWorkspace(page);
  await pick(page, "dark");
  await expect(page.getByTestId("save-status")).toContainText(/unsaved|not saved/i);
  await page.getByTestId("save-workspace").click();
  await expect(page.getByTestId("save-status")).toContainText("Saved at");
  await nav(page, "Goals & plans");
  expect(await background(page)).toBe(DARK);
  await page.getByTestId("lock-workspace").click();
  await expect(page.getByTestId("lock-workspace")).toBeHidden();
  expect(await background(page)).toBe(DARK);

  const saved = await page.evaluate(() => Array.from(window.__fsa.files.get("household.hfw")?.bytes ?? []));
  await page.goto("/");
  expect(await background(page)).toBe(LIGHT);
  await page.evaluate((bytes) => window.__fsa.files.set("household.hfw", { bytes: Uint8Array.from(bytes), lastModified: 1 }), saved);
  await unlockFile(page, PASS);
  await expect(page.getByTestId("display-mode")).toHaveValue("dark");
  expect(await background(page)).toBe(DARK);
});

test("prints light from a dark screen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await pick(page, "dark");
  expect(await background(page)).toBe(DARK);
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  expect(await background(page)).toBe(LIGHT);
  expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe("rgb(28, 28, 26)");
});

/** Words whose colour is too close to what is behind them (WCAG AA: 4.5, or 3 for large text). */
const unreadable = (page: Page) =>
  page.evaluate(() => {
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = ([r = 0, g = 0, b = 0]: number[]) => {
      const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const behind = (start: Element): number[] => {
      for (let e: Element | null = start; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c[3] !== 0) return c;
      }
      return [255, 255, 255];
    };
    const found = new Set<string>();
    let checked = 0;
    for (const element of document.querySelectorAll("body *")) {
      const own = [...element.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!own && !(element instanceof HTMLInputElement)) continue;
      if (!element.checkVisibility({ visibilityProperty: true }) || element.closest(":disabled, option, .chart-dim")) continue;
      const style = getComputedStyle(element);
      const text = luminance(parse(element instanceof SVGElement ? style.fill : style.color));
      const back = luminance(behind(element));
      const ratio = (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      checked += 1;
      if (ratio < (large ? 3 : 4.5)) found.add(`${element.tagName}.${element.getAttribute("class") ?? ""} ${ratio.toFixed(2)}: ${(element.textContent ?? "").slice(0, 40)}`);
    }
    return { checked, found: [...found] };
  });

const PAGES = ["Overview", "Statements & accounts", "Income & spending", "Cash flow", "Assets & debts", "Goals & plans", "Pay & retirement", "Compare decisions", "Reconciliation", "Security, privacy and release information"];

for (const mode of ["light", "dark"] as const) {
  test(`every word can be read in ${mode}, on every page and tab`, async ({ page }) => {
    await openSaved(page, 11);
    await pick(page, mode);
    for (const name of PAGES) {
      await nav(page, name);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const tabs = page.getByRole("tab");
      for (let i = 0; i < Math.max(1, await tabs.count()); i += 1) {
        if ((await tabs.count()) > 0) await tabs.nth(i).click();
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        const result = await unreadable(page);
        expect(result.checked).toBeGreaterThan(10);
        expect(result.found, `${name}, tab ${i + 1}`).toEqual([]);
      }
    }
  });
}
