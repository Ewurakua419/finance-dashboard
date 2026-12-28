/**
 * Exchange rates typed by the owner (PRD §2.2 "store the rate's date and
 * source"). They are used only to suggest matches between accounts in
 * different currencies; totals are never converted or added across
 * currencies, and nothing is linked automatically across currencies.
 */
import { isLocalDate } from "../dates";
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import { cleanText } from "../ledger/values";
import { isCurrencyCode, type CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import { FX_NOTE_MAX_LENGTH, MAX_FX_RATES, type FxRate, type WorkspaceDocument } from "../workspace/schema";

export interface FxRateInput {
  readonly from: string;
  readonly to: string;
  /** Units of `to` per one unit of `from`. */
  readonly rate: string;
  /** Optional date the rate applies to (YYYY-MM-DD), or "". */
  readonly date: string;
  readonly note: string;
}

const RATE = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,12})?$/;

function check(input: FxRateInput): Omit<FxRate, "id" | "createdAt"> {
  if (!isCurrencyCode(input.from) || !isCurrencyCode(input.to)) throw new ChangeError("Choose both currencies.");
  if (input.from === input.to) throw new ChangeError("Choose two different currencies.");
  const rate = input.rate.trim().replace(/,/g, "");
  if (!RATE.test(rate) || !/[1-9]/.test(rate)) throw new ChangeError("Enter the rate as a positive number with up to 12 decimal places, for example 0.0625.");
  const date = input.date.trim();
  if (date !== "" && !isLocalDate(date)) throw new ChangeError("Enter the date as a real calendar date, or leave it empty.");
  const note = cleanText(input.note, FX_NOTE_MAX_LENGTH + 1);
  if (note.length > FX_NOTE_MAX_LENGTH) throw new ChangeError(`Use ${FX_NOTE_MAX_LENGTH} characters or fewer for the note.`);
  return { from: input.from as CurrencyCode, to: input.to as CurrencyCode, rate, date: date === "" ? null : date, note } as Omit<FxRate, "id" | "createdAt">;
}

export function saveFxRate(doc: WorkspaceDocument, input: FxRateInput, now: Date = new Date()): { doc: WorkspaceDocument; rate: FxRate } {
  const fields = check(input);
  if (doc.fxRates.length >= MAX_FX_RATES) throw new ChangeError(`Up to ${MAX_FX_RATES} exchange rates can be kept. Remove some old ones first.`);
  const clash = doc.fxRates.find((r) => r.from === fields.from && r.to === fields.to && r.date === fields.date);
  if (clash) throw new ChangeError("There is already a rate for those currencies and that date. Remove it first to change it.");
  const rate: FxRate = { id: newId("fxRate"), ...fields, createdAt: now.toISOString() };
  return { doc: appendAudit({ ...doc, fxRates: [...doc.fxRates, rate] }, "fx-rate.saved", `Exchange rate ${rate.from} to ${rate.to} saved.`, now), rate };
}

export function removeFxRate(doc: WorkspaceDocument, id: Id<"fxRate">, now: Date = new Date()): WorkspaceDocument {
  const rate = doc.fxRates.find((r) => r.id === id);
  if (!rate) throw new ChangeError("That exchange rate is no longer in this workspace.");
  return appendAudit({ ...doc, fxRates: doc.fxRates.filter((r) => r.id !== id) }, "fx-rate.removed", `Exchange rate ${rate.from} to ${rate.to} removed.`, now);
}
