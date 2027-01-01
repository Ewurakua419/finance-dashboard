/**
 * Saved scenarios and decision records (PRD §12). Saving keeps the changes
 * and the results they gave on that day; a later version never alters an
 * earlier one, and nothing is recalculated unless the owner asks. Scenarios
 * never touch the plan: only ./adopt does, after a review.
 */
import { isLocalDate, type LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { appendAudit } from "../workspace/document";
import {
  DECISION_TEXT_MAX,
  MAX_DECISIONS,
  MAX_SCENARIO_CHANGES,
  MAX_SCENARIO_VERSIONS,
  MAX_SCENARIOS,
  type Decision,
  type DecisionOutcome,
  type Scenario,
  type ScenarioChange,
  type ScenarioPackRef,
  type ScenarioStatus,
  type ScenarioVersion,
  type WorkspaceDocument,
} from "../workspace/schema";
import { checkChange } from "./changes";
import { evaluateScenario, scenarioContext, type ScenarioContext } from "./evaluate";

const LONG_NUMBER = /\d{6,}/;
const iso = (now: Date) => now.toISOString();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function text(value: string, what: string, max = 80, allowEmpty = false): string {
  const t = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!allowEmpty && t === "") throw new ChangeError(`Enter ${what}.`);
  if ([...t].length > max) throw new ChangeError(`Keep ${what} to ${max} characters.`);
  if (LONG_NUMBER.test(t)) throw new ChangeError(`Don't put account or phone numbers in ${what}.`);
  return t;
}

/** The version in use: the last one saved. */
export const currentVersion = (s: Scenario): ScenarioVersion => s.versions[s.versions.length - 1] as ScenarioVersion;

function uniqueName(doc: WorkspaceDocument, name: string, self: Id<"scenario"> | null): string {
  const clean = text(name, "a name for the scenario");
  if (doc.scenarios.some((s) => s.id !== self && s.name.toLowerCase() === clean.toLowerCase())) throw new ChangeError(`There is already a scenario called "${clean}".`);
  return clean;
}

export interface ScenarioInput {
  /** Null saves a new scenario; otherwise a new version of this one. */
  readonly id: Id<"scenario"> | null;
  readonly name: string;
  readonly note: string;
  readonly changes: readonly ScenarioChange[];
  readonly packs: readonly ScenarioPackRef[];
}

/** Save the changes with today's results, as a new scenario or the next version. */
export function saveScenario(doc: WorkspaceDocument, input: ScenarioInput, today: LocalDate, now: Date = new Date(), ctx: ScenarioContext = scenarioContext(doc, today)): { doc: WorkspaceDocument; scenario: Scenario } {
  const existing = input.id === null ? null : doc.scenarios.find((s) => s.id === input.id);
  if (existing === undefined) throw new ChangeError("That scenario has been removed. Save this as a new one.");
  const name = uniqueName(doc, input.name, input.id);
  if (input.changes.length === 0) throw new ChangeError("Add at least one change before saving.");
  if (input.changes.length > MAX_SCENARIO_CHANGES) throw new ChangeError(`Up to ${MAX_SCENARIO_CHANGES} changes in one scenario.`);
  const changes = input.changes.map((c, i) => {
    try {
      return checkChange(doc, c);
    } catch (e) {
      throw e instanceof ChangeError ? new ChangeError(`Change ${i + 1}: ${e.message}`) : e;
    }
  });
  const { basis, plan, outcome } = evaluateScenario(doc, changes, ctx);
  const last = existing ? currentVersion(existing) : null;
  const version: ScenarioVersion = { version: (last?.version ?? 0) + 1, savedAt: iso(now), note: text(input.note, "the note", 200, true), changes, packs: input.packs, basis, plan, outcome };
  if (existing && last) {
    if (existing.name === name && same([last.changes, last.packs, last.basis, last.plan, last.outcome], [changes, version.packs, basis, plan, outcome])) throw new ChangeError(`Nothing has changed since version ${last.version}.`);
    if (existing.versions.length >= MAX_SCENARIO_VERSIONS) throw new ChangeError(`This scenario has ${MAX_SCENARIO_VERSIONS} versions. Save it as a new scenario to keep going.`);
    const scenario: Scenario = { ...existing, name, versions: [...existing.versions, version], updatedAt: iso(now) };
    return { doc: appendAudit({ ...doc, scenarios: doc.scenarios.map((s) => (s.id === scenario.id ? scenario : s)) }, "scenario.saved", `A scenario changed (version ${version.version}).`, now), scenario };
  }
  if (doc.scenarios.length >= MAX_SCENARIOS) throw new ChangeError(`Up to ${MAX_SCENARIOS} scenarios. Remove some you no longer need.`);
  const scenario: Scenario = { id: newId("scenario"), name, status: "active", versions: [version], adoptedAt: null, createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, scenarios: [...doc.scenarios, scenario] }, "scenario.saved", "A scenario saved.", now), scenario };
}

/** Recalculate with today's figures: a new version with the same changes. Ones already up to date are left alone. */
export function recalculateScenarios(doc: WorkspaceDocument, ids: readonly Id<"scenario">[], today: LocalDate, now: Date = new Date(), ctx: ScenarioContext = scenarioContext(doc, today)): { doc: WorkspaceDocument; updated: number } {
  let next = doc;
  let updated = 0;
  for (const s of pick(doc, ids)) {
    const v = currentVersion(s);
    const r = evaluateScenario(doc, v.changes, ctx);
    if (same([v.basis, v.plan, v.outcome], [r.basis, r.plan, r.outcome])) continue;
    // `doc` and `next` differ only in their scenarios, so the context still fits.
    next = saveScenario(next, { id: s.id, name: s.name, note: "Recalculated with that day's figures", changes: v.changes, packs: v.packs }, today, now, ctx).doc;
    updated += 1;
  }
  return { doc: next, updated };
}

function pick(doc: WorkspaceDocument, ids: readonly Id<"scenario">[]): Scenario[] {
  const wanted = new Set<string>(ids);
  const found = doc.scenarios.filter((s) => wanted.has(s.id));
  if (found.length === 0) throw new ChangeError("Choose at least one scenario.");
  if (found.length !== wanted.size) throw new ChangeError("One of those scenarios has been removed.");
  return found;
}

/** Copies start at version 1 with the latest version's changes and results. */
export function duplicateScenarios(doc: WorkspaceDocument, ids: readonly Id<"scenario">[], now: Date = new Date()): { doc: WorkspaceDocument; copies: Scenario[] } {
  const originals = pick(doc, ids);
  if (doc.scenarios.length + originals.length > MAX_SCENARIOS) throw new ChangeError(`Up to ${MAX_SCENARIOS} scenarios.`);
  const names = new Set(doc.scenarios.map((s) => s.name.toLowerCase()));
  const copies = originals.map((s): Scenario => {
    let name = "";
    for (let n = 1; name === "" || names.has(name.toLowerCase()); n += 1) {
      const suffix = n === 1 ? " (copy)" : ` (copy ${n})`;
      name = `${[...s.name].slice(0, 80 - suffix.length).join("").trimEnd()}${suffix}`;
    }
    names.add(name.toLowerCase());
    return { id: newId("scenario"), name, status: "active", versions: [{ ...currentVersion(s), version: 1 }], adoptedAt: null, createdAt: iso(now), updatedAt: iso(now) };
  });
  return { doc: appendAudit({ ...doc, scenarios: [...doc.scenarios, ...copies] }, "scenario.saved", `${plural(copies.length, "scenario")} duplicated.`, now), copies };
}

export function setScenarioStatus(doc: WorkspaceDocument, ids: readonly Id<"scenario">[], status: ScenarioStatus, now: Date = new Date()): WorkspaceDocument {
  const chosen = new Set<string>(pick(doc, ids).map((s) => s.id));
  return appendAudit({ ...doc, scenarios: doc.scenarios.map((s) => (chosen.has(s.id) ? { ...s, status, updatedAt: iso(now) } : s)) }, "scenario.saved", `${plural(chosen.size, "scenario")} ${status === "archived" ? "archived" : "brought back"}.`, now);
}

export function removeScenarios(doc: WorkspaceDocument, ids: readonly Id<"scenario">[], now: Date = new Date()): WorkspaceDocument {
  const chosen = new Set<string>(pick(doc, ids).map((s) => s.id));
  return appendAudit({ ...doc, scenarios: doc.scenarios.filter((s) => !chosen.has(s.id)) }, "scenario.removed", `${plural(chosen.size, "scenario")} removed.`, now);
}

// ── Decision records ────────────────────────────────────────────────────────

export const DECISION_LABELS: Record<DecisionOutcome, string> = { chosen: "Chosen", adopted: "Chosen, and my plan was updated", deferred: "Put off for now", rejected: "Decided against" };

export type DecisionInput = Omit<Decision, "id" | "createdAt" | "updatedAt">;

function checkDecision(input: DecisionInput): DecisionInput {
  if (!isLocalDate(input.date)) throw new ChangeError("Enter the date of the decision.");
  if (input.reviewDate !== null && (!isLocalDate(input.reviewDate) || input.reviewDate < input.date)) throw new ChangeError("The review date can't be before the decision.");
  if (input.options.length > 20) throw new ChangeError("Up to 20 options.");
  const long = (value: string, what: string) => text(value, what, DECISION_TEXT_MAX, true);
  const title = text(input.title, "what the decision is about");
  const options = input.options.map((o) => text(o, "each option"));
  const picked = input.decision === "chosen" || input.decision === "adopted";
  // With one option there is nothing to ask; with several, the record must say which one.
  const choice = !picked || options.length === 0 ? null : options.length === 1 ? (options[0] ?? null) : (options.find((o) => o === input.choice?.trim()) ?? null);
  if (picked && options.length > 0 && choice === null) throw new ChangeError("Choose which option you picked.");
  return {
    date: input.date,
    title,
    options,
    decision: input.decision,
    choice,
    reason: long(input.reason, "the reason"),
    uncertainties: long(input.uncertainties, "what you're unsure of"),
    action: long(input.action, "the next step"),
    reviewDate: input.reviewDate,
    result: long(input.result, "what happened"),
  };
}

export function addDecision(doc: WorkspaceDocument, input: DecisionInput, now: Date = new Date()): { doc: WorkspaceDocument; decision: Decision } {
  if (doc.decisions.length >= MAX_DECISIONS) throw new ChangeError(`Up to ${MAX_DECISIONS} decisions.`);
  const decision: Decision = { id: newId("decision"), ...checkDecision(input), createdAt: iso(now), updatedAt: iso(now) };
  return { doc: appendAudit({ ...doc, decisions: [...doc.decisions, decision] }, "decision.saved", "A decision recorded.", now), decision };
}

export function updateDecision(doc: WorkspaceDocument, id: Id<"decision">, input: DecisionInput, now: Date = new Date()): WorkspaceDocument {
  if (!doc.decisions.some((d) => d.id === id)) throw new ChangeError("That decision no longer exists.");
  const clean = checkDecision(input);
  return appendAudit({ ...doc, decisions: doc.decisions.map((d) => (d.id === id ? { ...d, ...clean, updatedAt: iso(now) } : d)) }, "decision.saved", "A decision changed.", now);
}

export function removeDecision(doc: WorkspaceDocument, id: Id<"decision">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.decisions.some((d) => d.id === id)) throw new ChangeError("That decision no longer exists.");
  return appendAudit({ ...doc, decisions: doc.decisions.filter((d) => d.id !== id) }, "decision.removed", "A decision removed.", now);
}

export function removePlanSnapshot(doc: WorkspaceDocument, id: Id<"planSnapshot">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.planSnapshots.some((s) => s.id === id)) throw new ChangeError("That earlier plan no longer exists.");
  return appendAudit({ ...doc, planSnapshots: doc.planSnapshots.filter((s) => s.id !== id) }, "plan.removed", "A kept copy of an earlier plan removed.", now);
}
