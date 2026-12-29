/**
 * Cash flow CSV (PRD §8.1 "every export shares the same classification and
 * calculations", §2.3): use of income with its gaps, the bridge to bank cash,
 * and the regular payments list. Formula-safe; no account numbers; amounts
 * as plain decimals with their currency, never added across currencies.
 */
import { numberCell, textCell, writeCsv } from "../csv/write";
import { money, toDecimalString, type CurrencyCode } from "../money";
import { maskIdentifiers } from "../reconcile/report";
import { FREQUENCY_LABELS, STATUS_TEXT, type SeriesView } from "./recurring";
import type { CashBridge, UseOfIncome } from "./use-of-income";

const amount = (minor: number, currency: CurrencyCode) => numberCell(toDecimalString(money(minor, currency)));

export function cashflowFileName(generatedAt: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `CashFlow_${generatedAt.getFullYear()}-${pad(generatedAt.getMonth() + 1)}-${pad(generatedAt.getDate())}.csv`;
}

export function cashflowCsv(uses: readonly UseOfIncome[], bridges: readonly CashBridge[], series: readonly SeriesView[]): string {
  const rows = [["Section", "Currency", "Item", "Amount", "Count or detail"].map(textCell)];
  const line = (section: string, currency: CurrencyCode, item: string, minor: number | null, detail: string | number = "") =>
    rows.push([textCell(section), textCell(currency), textCell(item), minor === null ? null : amount(minor, currency), typeof detail === "number" ? numberCell(String(detail)) : textCell(detail)]);
  for (const u of uses) {
    const s = "Use of income";
    const c = u.currency;
    line(s, c, "Period", null, `${u.range.from} to ${u.range.to}`);
    line(s, c, "Actual net income", u.income, u.counts.income);
    line(s, c, "Living costs and other spending (net of refunds)", u.spending.net, u.counts.spending);
    line(s, c, "  of which giving and support", u.spending.giving);
    line(s, c, "  of which interest and fees", u.spending.interestFees);
    line(s, c, "  of which tax", u.spending.tax);
    line(s, c, "  of which not categorised yet", u.spending.noCategory);
    line(s, c, "Debt repayments — principal", u.requiredPrincipal, u.counts["required-principal"]);
    line(s, c, "Loan or mortgage payments, split not known", u.unsplitInstalments, u.counts["unsplit-instalment"]);
    line(s, c, "Total spending and required debt payments", u.totalSpendingAndRequired);
    line(s, c, "Cash available to allocate", u.capacity, u.complete ? "" : "Recorded subtotal: see gaps");
    line(s, c, "Cash saved", u.saved, u.counts.saved);
    line(s, c, "Cash invested", u.invested, u.counts.invested + u.counts.pension);
    line(s, c, "  of which pension contributions from cash", u.pension, u.counts.pension);
    line(s, c, "Additional debt repayments", u.additionalPrincipal, u.counts["additional-principal"]);
    line(s, c, "Other allocations", u.otherAllocations, u.counts["other-allocation"]);
    line(s, c, "Cash left after allocations", u.cashLeft, u.complete ? "" : "Recorded subtotal: see gaps");
    line(s, c, "Cash invested as % of income", null, u.investedShare.value ?? u.investedShare.reason ?? "");
    line(s, c, "Money received that isn't income", u.receipts, u.counts.receipt);
    line(s, c, "Taken out of savings or investments", u.withdrawals, u.counts.withdrawal);
    line(s, c, "Cash taken out", u.cash, u.counts.cash);
    line(s, c, "Money in, purpose not chosen", u.unclassifiedIn, u.counts["unclassified-in"]);
    line(s, c, "Money out, purpose not chosen", u.unclassifiedOut, u.counts["unclassified-out"]);
    line(s, c, "Transfers in, other side not found", u.unresolvedIn, u.counts["unresolved-in"]);
    line(s, c, "Transfers out, other side not found", u.unresolvedOut, u.counts["unresolved-out"]);
    for (const g of u.gaps) line("Gaps", c, g.kind, null, maskIdentifiers(g.text));
  }
  for (const b of bridges) {
    line("Bridge to bank cash", b.currency, "Cash left after allocations", b.cashLeft);
    for (const l of b.lines) line("Bridge to bank cash", b.currency, l.label, l.amount, l.count);
    line("Bridge to bank cash", b.currency, "Actual change in cash on your accounts", b.bankChange);
  }
  for (const s of series.filter((x) => x.status !== "stopped")) {
    line(
      "Regular payments",
      s.currency,
      maskIdentifiers(s.name),
      s.typical,
      `${STATUS_TEXT[s.status]}; ${s.direction === "in" ? "money in" : "money out"}; ${s.frequency ? FREQUENCY_LABELS[s.frequency] : "no rhythm"}; ${s.occurrences.length} seen${s.expectedNext ? `; next about ${s.expectedNext} (estimated)` : ""}`,
    );
  }
  return writeCsv(rows);
}
