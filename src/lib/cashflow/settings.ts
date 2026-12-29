/**
 * The owner's cash-flow settings (PRD §8.4 "optional thresholds editable",
 * §8.6 "editable essential-cost inclusion or explicitly provided planning
 * amount" and accounts not available now). Money set aside is an earmark
 * (../holdings/earmarks.ts).
 */
import { newId, type Id } from "../ids";
import { ChangeError } from "../ledger/errors";
import type { CurrencyCode } from "../money";
import { appendAudit } from "../workspace/document";
import type { CashflowSettings, WorkspaceDocument } from "../workspace/schema";

function save(doc: WorkspaceDocument, cashflow: CashflowSettings, detail: string, now: Date): WorkspaceDocument {
  return appendAudit({ ...doc, cashflow }, "cashflow.settings", detail, now);
}

export function setChangeThreshold(doc: WorkspaceDocument, percent: number, now: Date = new Date()): WorkspaceDocument {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new ChangeError("Enter a whole percentage from 1 to 100.");
  return save(doc, { ...doc.cashflow, changeThresholdPercent: percent }, "Regular payment change threshold set.", now);
}

/** Mark an account as available or not for essential spending cover. */
export function setCoverAccount(doc: WorkspaceDocument, accountId: Id<"account">, available: boolean, now: Date = new Date()): WorkspaceDocument {
  if (!doc.accounts.some((a) => a.id === accountId)) throw new ChangeError("That account no longer exists.");
  const others = doc.cashflow.coverExcludedAccountIds.filter((id) => id !== accountId);
  return save(doc, { ...doc.cashflow, coverExcludedAccountIds: available ? others : [...others, accountId] }, available ? "An account counted as available cash." : "An account marked as not available now.", now);
}

/** The owner's own monthly essential amount (null = use history). */
export function setEssentialMonthly(doc: WorkspaceDocument, value: { currency: CurrencyCode; amount: number } | null, now: Date = new Date()): WorkspaceDocument {
  if (value && (!Number.isInteger(value.amount) || value.amount <= 0)) throw new ChangeError("Enter the monthly amount as a positive number.");
  return save(doc, { ...doc.cashflow, essentialMonthly: value }, value ? "Own monthly essential amount set." : "Own monthly essential amount removed.", now);
}
