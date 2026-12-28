"use client";

import { useMemo, useState } from "react";
import { budgetsVsActual, categoryReportFileName, spendingByCategory, spendingCsv } from "@/lib/categories";
import { localToday, monthKey } from "@/lib/dates";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatMinor, plural } from "@/components/common/format";
import { exportCsv, MonthPicker, rangeOf, type OpenSnapshot } from "./common";

/**
 * Spending by category (PRD §6.4): purchases, fees and refunds against them,
 * by category and subcategory, per currency, on the actual transaction date.
 * Transfers between your accounts never appear. Beside it, the owner's own
 * monthly amounts, compared in neutral words.
 */
export function SpendingTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [period, setPeriod] = useState("all");
  const [month, setMonth] = useState(() => monthKey(localToday()));
  const [message, setMessage] = useState<string | null>(null);
  const list = useMemo(() => spendingByCategory(doc, rangeOf(period)), [doc, period]);
  const budgets = useMemo(() => budgetsVsActual(doc, month), [doc, month]);

  return (
    <>
      <section aria-labelledby="spending-heading">
        <h2 id="spending-heading">Spending by category</h2>
        <div className="toolbar">
          <MonthPicker doc={doc} value={period} onChange={setPeriod} testId="spending-period" />
          <button type="button" className="button button-secondary" disabled={list.length === 0} onClick={() => setMessage(exportCsv(controller, categoryReportFileName("SpendingByCategory", new Date()), spendingCsv(list), "spending by category"))} data-testid="export-spending">
            Download CSV
          </button>
        </div>
        <p className="field-note">Purchases, bills, giving, tax and charges, less refunds against them. Transfers between your accounts, savings, investments and cash withdrawals are not spending and aren&apos;t listed. Subcategories are included in their category&apos;s figures.</p>
        {message && <p className="field-note" role="status">{message}</p>}
        {list.length === 0 ? (
          <p className="muted" data-testid="no-spending">No spending in this period.</p>
        ) : (
          list.map((b) => (
            <div key={b.currency} className="table-wrap">
              <table className="table" data-testid="spending-table">
                <caption>{b.currency}</caption>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col" className="num">Spent</th>
                    <th scope="col" className="num">Refunded</th>
                    <th scope="col" className="num">Net</th>
                    <th scope="col" className="num">Transactions</th>
                  </tr>
                </thead>
                <tbody>
                  {b.lines.map((l) => (
                    <tr key={l.categoryId ?? "none"} data-testid="spending-line">
                      <th scope="row" className={l.depth ? "indent-1" : undefined}>{l.name}</th>
                      <td className="num">{formatMinor(l.spent, b.currency)}</td>
                      <td className="num">{l.refunded ? formatMinor(l.refunded, b.currency) : ""}</td>
                      <td className="num">{formatMinor(l.net, b.currency)}</td>
                      <td className="num">{l.count.toLocaleString("en-GB")}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td className="num">{formatMinor(b.spent, b.currency)}</td>
                    <td className="num">{formatMinor(b.refunded, b.currency)}</td>
                    <td className="num" data-testid="spending-total">{formatMinor(b.net, b.currency)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          ))
        )}
        {list.length > 1 && <p className="field-note">Each currency is shown separately and never added together.</p>}
      </section>

      <section aria-labelledby="budgets-heading">
        <h2 id="budgets-heading">Monthly amounts</h2>
        <div className="toolbar">
          <MonthPicker doc={doc} value={month} onChange={setMonth} testId="budget-month" allowAll={false} />
        </div>
        {doc.budgets.length === 0 ? (
          <p className="muted">You haven&apos;t set any monthly amounts. You can set one for any spending category under Categories &amp; rules. They are your own figures, shown beside what was spent.</p>
        ) : budgets.length === 0 ? (
          <p className="muted">None of your monthly amounts apply to this month yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="budget-table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col" className="num">Your monthly amount</th>
                  <th scope="col" className="num">Spent</th>
                  <th scope="col">Compared</th>
                </tr>
              </thead>
              <tbody>
                {budgets.map((l) => (
                  <tr key={l.budgetId} data-testid="budget-line">
                    <th scope="row">{l.name}</th>
                    <td className="num">{formatMinor(l.monthlyAmount, l.currency)}</td>
                    <td className="num">{formatMinor(l.actual, l.currency)}</td>
                    <td>{l.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="field-note">{plural(budgets.length, "monthly amount")} for this month.</p>
          </div>
        )}
      </section>
    </>
  );
}
