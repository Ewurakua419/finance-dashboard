/**
 * Group positioned text into lines and cells (PRD §4.2 "using layout/column
 * structure as well as text").
 *
 * - Items whose vertical centres are close belong to the same line.
 * - Within a line, items separated by a gap wider than about one character
 *   height start a new cell: statement columns are separated by wide gaps,
 *   words within a description by narrow ones.
 */
import type { Cell, Line, PageText, TextItem } from "./model";

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

export { median };

/** Gap (as a fraction of text height) above which two items are separate cells. */
export const CELL_GAP_RATIO = 0.8;

function joinItems(items: readonly TextItem[]): Cell {
  let text = "";
  let previous: TextItem | null = null;
  for (const item of items) {
    if (previous) {
      const gap = item.x - (previous.x + previous.width);
      // pdf.js sometimes splits a word into touching pieces (no space); a visible gap, or
      // pieces that overlap noticeably (separately positioned words), mean a word break.
      const wordBreak = gap > previous.height * 0.15 || gap < -previous.height * 0.3;
      if (wordBreak && !text.endsWith(" ") && !item.text.startsWith(" ")) text += " ";
    }
    text += item.text;
    previous = item;
  }
  const confidences = items.map((i) => i.confidence).filter((c): c is number => c !== null);
  return {
    text: text.replace(/\s+/g, " ").trim(),
    x0: Math.min(...items.map((i) => i.x)),
    x1: Math.max(...items.map((i) => i.x + i.width)),
    top: Math.min(...items.map((i) => i.y)),
    bottom: Math.max(...items.map((i) => i.y + i.height)),
    confidence: confidences.length ? Math.min(...confidences) : null,
  };
}

/** Split one line's items (sorted by x) into cells. */
export function splitCells(items: readonly TextItem[]): Cell[] {
  const cells: Cell[] = [];
  let run: TextItem[] = [];
  for (const item of items) {
    const last = run.at(-1);
    if (last) {
      const gap = item.x - (last.x + last.width);
      const height = Math.max(Math.min(last.height, item.height), 1);
      if (gap > height * CELL_GAP_RATIO) {
        cells.push(joinItems(run));
        run = [];
      }
    }
    run.push(item);
  }
  if (run.length) cells.push(joinItems(run));
  return cells.filter((c) => c.text !== "");
}

/** Group a page's items into lines, top to bottom. */
export function pageLines(page: PageText): Line[] {
  const items = page.items.filter((i) => i.text.trim() !== "" && i.height > 0).slice().sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x);
  const groups: { centre: number; height: number; items: TextItem[] }[] = [];
  for (const item of items) {
    const centre = item.y + item.height / 2;
    const group = groups.at(-1);
    if (group && Math.abs(centre - group.centre) <= Math.min(group.height, item.height) * 0.5) {
      group.items.push(item);
      // Running mean keeps a slightly sloped scanned line together.
      group.centre = (group.centre * (group.items.length - 1) + centre) / group.items.length;
      group.height = median(group.items.map((i) => i.height));
    } else {
      groups.push({ centre, height: item.height, items: [item] });
    }
  }
  return groups.map((group, index) => {
    const sorted = group.items.slice().sort((a, b) => a.x - b.x);
    const cells = splitCells(sorted);
    return {
      page: page.page,
      index: index + 1,
      top: Math.min(...sorted.map((i) => i.y)),
      bottom: Math.max(...sorted.map((i) => i.y + i.height)),
      height: group.height,
      cells,
      text: cells.map((c) => c.text).join(" "),
    };
  }).filter((line) => line.cells.length > 0);
}

/** Lines of every page, in reading order. */
export function documentLines(pages: readonly PageText[]): Line[] {
  return pages.flatMap((page) => pageLines(page));
}
