import { fmt } from "@/components/plans/common";
import type { Id } from "@/lib/ids";
import { currentVersion } from "@/lib/scenarios";
import { localToday } from "@/lib/dates";
import type { Decision, PackRow, Scenario, ScenarioChange, ScenarioPackRef, ScenarioVersion } from "@/lib/workspace/schema";

export interface Draft {
  readonly name: string;
  readonly note: string;
  readonly changes: readonly ScenarioChange[];
  readonly packs: readonly ScenarioPackRef[];
}

/** The scenario on screen. Nothing in it is saved until the owner saves it. */
export interface Working {
  /** The saved scenario it came from, or null for a new one. */
  readonly id: Id<"scenario"> | null;
  /** What "Undo unsaved edits" goes back to. */
  readonly start: Draft;
  readonly draft: Draft;
  /** Rows of a pack that made no change, and why. */
  readonly unused: readonly { readonly row: PackRow; readonly reason: string }[];
}

const EMPTY: Draft = { name: "", note: "", changes: [], packs: [] };

export function newWorking(draft: Partial<Draft> = {}, unused: Working["unused"] = []): Working {
  const start = { ...EMPTY, ...draft };
  return { id: null, start, draft: start, unused };
}

export function openSaved(s: Scenario, version: ScenarioVersion = currentVersion(s)): Working {
  const draft: Draft = { name: s.name, note: "", changes: version.changes, packs: version.packs };
  return { id: s.id, start: draft, draft, unused: [] };
}

/** Unsaved work worth asking about: edits to a saved scenario, or any changes in a new one. */
export const isDirty = (w: Working): boolean => JSON.stringify(w.draft) !== JSON.stringify(w.start) || (w.id === null && w.draft.changes.length > 0);

/** A decision whose review date has come, with nothing recorded about how it turned out. */
export const isReviewDue = (d: Decision): boolean => d.reviewDate !== null && d.reviewDate <= localToday() && d.result === "";

/** A difference with its sign, in the same style as every other amount: +£5.00 or -£5.00. */
export const signedMoney = (n: number, currency: string) => `${n > 0 ? "+" : ""}${fmt(n, currency)}`;
