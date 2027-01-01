/**
 * Money set aside (PRD §9.3): dated earmarks of accessible cash for a goal,
 * an obligation or the owner's own reserve. One record serves both the cash
 * measures (§9.3) and essential spending cover (§8.6), so money set aside is
 * never recorded twice. An earmark reduces uncommitted cash, never
 * accessible cash or net worth; releasing or using it keeps its history.
 */
import type { LocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { formatMoney, money, type CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import { MAX_EARMARKS, type Earmark, type EarmarkKind, type EarmarkStatus, type WorkspaceDocument } from "../workspace/schema";

export const EARMARK_KIND_LABELS: Record<EarmarkKind, string> = {
  goal: "For a goal",
  obligation: "For a bill or obligation",
  reserve: "Your own reserve",
  other: "Other",
};

export const EARMARK_STATUS_LABELS: Record<EarmarkStatus, string> = {
  active: "Set aside",
  released: "Released",
  fulfilled: "Used for its purpose",
};

export interface EarmarkInput {
  readonly accountId: Id<"account"> | null;
  readonly currency: CurrencyCode;
  readonly amount: number;
  readonly purpose: string;
  readonly kind: EarmarkKind;
  readonly from: LocalDate;
  readonly until: LocalDate | null;
}

function check(doc: WorkspaceDocument, input: EarmarkInput): EarmarkInput {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ChangeError("Enter the amount set aside as a positive number.");
  const purpose = input.purpose.trim();
  if (purpose === "") throw new ChangeError("Say what the money is set aside for.");
  if (purpose.length > 200) throw new ChangeError("Keep the purpose to 200 characters.");
  if (/\d{6,}/.test(purpose)) throw new ChangeError("Don't put account or phone numbers in the purpose.");
  if (input.until !== null && input.until < input.from) throw new ChangeError("The release date can't be before the date it was set aside.");
  if (input.accountId !== null) {
    const account = doc.accounts.find((a) => a.id === input.accountId);
    if (!account) throw new ChangeError("That account no longer exists.");
    if (account.currency !== input.currency) throw new ChangeError(`That account is in ${account.currency}.`);
  }
  return { ...input, purpose };
}

export function addEarmark(doc: WorkspaceDocument, input: EarmarkInput, now: Date = new Date()): { doc: WorkspaceDocument; earmark: Earmark } {
  if (doc.earmarks.length >= MAX_EARMARKS) throw new ChangeError(`Up to ${MAX_EARMARKS} amounts can be set aside.`);
  const clean = check(doc, input);
  const earmark: Earmark = { id: newId("earmark"), ...clean, status: "active", statusDate: null, createdAt: now.toISOString() as Earmark["createdAt"] };
  return { doc: appendAudit({ ...doc, earmarks: [...doc.earmarks, earmark] }, "earmark.saved", "Money set aside recorded.", now), earmark };
}

export function updateEarmark(doc: WorkspaceDocument, id: Id<"earmark">, input: EarmarkInput, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.earmarks.find((e) => e.id === id);
  if (!existing) throw new ChangeError("That amount set aside no longer exists.");
  const clean = check(doc, input);
  if (existing.statusDate !== null && existing.statusDate < clean.from) throw new ChangeError("It was released before that date.");
  const allocated = doc.allocations.filter((a) => a.earmarkId === id).reduce((n, a) => n + a.amount, 0);
  if (clean.amount < allocated) throw new ChangeError(`${formatMoney(money(allocated, existing.currency))} of it is allocated to goals. Lower those allocations first.`);
  return appendAudit({ ...doc, earmarks: doc.earmarks.map((e) => (e.id === id ? { ...e, ...clean } : e)) }, "earmark.saved", "Money set aside changed.", now);
}

/** Release the money (it's available again) or record that it was used for its purpose, from a date; or reopen it. */
export function setEarmarkStatus(doc: WorkspaceDocument, id: Id<"earmark">, status: EarmarkStatus, on: LocalDate | null, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.earmarks.find((e) => e.id === id);
  if (!existing) throw new ChangeError("That amount set aside no longer exists.");
  if (status !== "active" && on === null) throw new ChangeError("Choose the date.");
  if (on !== null && on < existing.from) throw new ChangeError("That date is before the money was set aside.");
  const statusDate = status === "active" ? null : on;
  const detail = status === "active" ? "Money set aside again." : status === "released" ? "Money set aside released." : "Money set aside used for its purpose.";
  return appendAudit({ ...doc, earmarks: doc.earmarks.map((e) => (e.id === id ? { ...e, status, statusDate } : e)) }, "earmark.saved", detail, now);
}

export function removeEarmark(doc: WorkspaceDocument, id: Id<"earmark">, now: Date = new Date()): WorkspaceDocument {
  if (!doc.earmarks.some((e) => e.id === id)) throw new ChangeError("That amount set aside no longer exists.");
  const ended = doc.allocations.filter((a) => a.earmarkId === id).length;
  const next = { ...doc, earmarks: doc.earmarks.filter((e) => e.id !== id), allocations: doc.allocations.filter((a) => a.earmarkId !== id) };
  return appendAudit(next, "earmark.removed", `Money set aside removed${ended ? `; ${ended} goal allocation${ended === 1 ? "" : "s"} ended` : ""}.`, now);
}

/** Earmarks in force at the end of a date: set aside on or before it and not yet released or used. */
export function earmarksAt(doc: WorkspaceDocument, date: LocalDate): Earmark[] {
  return doc.earmarks.filter((e) => e.from <= date && (e.statusDate === null || e.statusDate > date));
}
