"use client";

import { useMemo, useState } from "react";
import { cashBridge, cashflowCsv, cashflowFileName, monthlyReport, type MonthlyBasis, type UseOfIncome } from "@/lib/cashflow";
import type { CurrencyCode } from "@/lib/money";
import { useSessionController } from "@/components/session/SessionProvider";
import { exportCsv, type OpenSnapshot } from "@/components/categories/common";
import { plural } from "@/components/common/format";
import { fmt, PeriodPicker, useFlow, usePeriod } from "./common";

function Row({ label, minor, currency, strong, note, testId }: { label: string; minor: number; currency: CurrencyCode; strong?: boolean; note?: string | undefined; testId?: string }) {
  return (
    <tr data-testid={testId}>
      <th scope="row" className={strong ? undefined : "indent-1"}>
        {strong ? <strong>{label}</strong> : label}
        {note && <div className="field-note">{note}</div>}
      </th>
      <td className="num">{strong ? <strong>{fmt(minor, currency)}</strong> : fmt(minor, currency)}</td>
    </tr>
  );
}

/** The §8.1 "Household spending and use of income" table for one currency and period. */
export function UseTable({ u, testId = "use-table" }: { u: UseOfIncome; testId?: string }) {
  const c = u.currency;
  const partial = u.complete ? undefined : "Recorded subtotal: some figures are missing (see below)";
  return (
    <div className="table-wrap">
      <table className="table table-compact" data-testid={testId}>
        <tbody>
          <Row label="Actual net income" minor={u.income} currency={c} strong testId="use-income" note={`${plural(u.counts.income, "payment")} you or your rules call income`} />
          <Row label="Living costs and other spending" minor={u.spending.net} currency={c} testId="use-spending" note={u.spending.refunds > 0 ? `Net of ${fmt(u.spending.refunds, c)} refunds` : undefined} />
          {u.spending.giving !== 0 && <Row label="… of which giving and support" minor={u.spending.giving} currency={c} />}
          {u.spending.interestFees !== 0 && <Row label="… of which interest and fees" minor={u.spending.interestFees} currency={c} />}
          {u.spending.tax !== 0 && <Row label="… of which tax" minor={u.spending.tax} currency={c} />}
          {u.spending.noCategory !== 0 && <Row label="… of which not categorised yet" minor={u.spending.noCategory} currency={c} />}
          <Row label="Debt repayments — principal" minor={u.requiredPrincipal} currency={c} />
          {u.unsplitInstalments !== 0 && <Row label="Loan or mortgage payments, split not known" minor={u.unsplitInstalments} currency={c} note="Counted once as a required payment; not split by the app" />}
          <Row label="Total spending and required debt payments" minor={u.totalSpendingAndRequired} currency={c} strong />
          <Row label="Cash available to allocate" minor={u.capacity} currency={c} strong testId="use-capacity" note={partial} />
          <Row label="Cash saved" minor={u.saved} currency={c} testId="use-saved" />
          <Row label="Cash invested" minor={u.invested} currency={c} testId="use-invested" note={u.pension ? `Including ${fmt(u.pension, c)} pension contributions from cash` : undefined} />
          <Row label="Additional debt repayments" minor={u.additionalPrincipal} currency={c} />
          <Row label="Other allocations" minor={u.otherAllocations} currency={c} />
          <Row label="Cash left after allocations" minor={u.cashLeft} currency={c} strong testId="use-left" note={partial ?? "Not the same as the change in your bank balance: see the bridge below"} />
          <tr>
            <th scope="row">Cash invested as a share of income</th>
            <td className="num" data-testid="use-invested-share">{u.investedShare.value ?? u.investedShare.reason}</td>
          </tr>
          <tr>
            <th scope="row">Saved and invested as a share of income</th>
            <td className="num">{u.savedAndInvestedShare.value ?? u.savedAndInvestedShare.reason}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function OtherMovements({ u }: { u: UseOfIncome }) {
  const c = u.currency;
  const items: [string, number, number][] = [
    ["Money received that isn't income", u.receipts, u.counts.receipt],
    ["Taken out of savings or investments", u.withdrawals, u.counts.withdrawal],
    ["Cash taken out (not yet allocated)", u.cash, u.counts.cash],
    ["Money in, purpose not chosen", u.unclassifiedIn, u.counts["unclassified-in"]],
    ["Money out, purpose not chosen", u.unclassifiedOut, u.counts["unclassified-out"]],
    ["Transfers in, other side not found", u.unresolvedIn, u.counts["unresolved-in"]],
    ["Transfers out, other side not found", u.unresolvedOut, u.counts["unresolved-out"]],
  ];
  const shown = items.filter(([, amount]) => amount !== 0);
  if (shown.length === 0) return null;
  return (
    <>
      <h3>Other movements, not income or spending</h3>
      <ul className="comments-list" data-testid="use-other">
        {shown.map(([label, amount, count]) => (
          <li key={label}>
            {label}: {fmt(amount, c)} ({plural(count, "row")})
          </li>
        ))}
      </ul>
    </>
  );
}

export function MonthlyCards({ m }: { m: MonthlyBasis }) {
  const c = m.currency;
  if (!m.average) return <p className="callout" data-testid="monthly-none">No whole months with statements for every account in this period, so there are no monthly figures. Period totals are below.</p>;
  const a = m.average;
  return (
    <>
      <p className="field-note">
        Average of {plural(m.months, "complete month")} with statements for every account. Every monthly figure uses the same months.
        {m.provisional && " Provisional: some purposes, transfers or loan splits in these months are still open."}
      </p>
      <div className="totals-grid" data-testid="monthly-cards">
        <div className="total-tile" data-testid="monthly-capacity"><span className="muted">Monthly cash available to allocate</span><strong>{fmt(a.capacity, c)}</strong></div>
        <div className="total-tile"><span className="muted">Monthly cash saved</span><strong>{fmt(a.saved, c)}</strong></div>
        <div className="total-tile" data-testid="monthly-invested">
          <span className="muted">Monthly cash invested</span>
          <strong>{fmt(a.invested, c)}</strong>
          <span className="field-note">{m.investedShare.value ? `${m.investedShare.value} of income` : m.investedShare.reason}</span>
        </div>
        <div className="total-tile"><span className="muted">Monthly additional debt repayments</span><strong>{fmt(a.additionalPrincipal, c)}</strong></div>
        <div className="total-tile" data-testid="monthly-left"><span className="muted">Monthly cash left after allocations</span><strong>{fmt(a.cashLeft, c)}</strong></div>
      </div>
    </>
  );
}

/** §8.1 view 2, §8.2 and §8.3: what income was used for, month by month and for the period, with the bridge to bank cash. */
export function UseOfIncomeTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const controller = useSessionController();
  const flow = useFlow(doc);
  const period = usePeriod(doc);
  const [message, setMessage] = useState<string | null>(null);
  const report = useMemo(() => (period.range ? monthlyReport(doc, flow.parts, period.range, flow.reconciliations, fmt) : null), [doc, flow, period.range]);
  const bridges = useMemo(() => (period.range ? cashBridge(flow.parts, period.range) : []), [flow, period.range]);
  if (!report || !period.range) return <p className="muted" data-testid="use-empty">No transactions yet. Upload statements on Statements &amp; accounts.</p>;
  const uses = report.currencies.map((c) => c.period).filter((u): u is UseOfIncome => u !== null);

  return (
    <>
      <div className="toolbar">
        <PeriodPicker period={period} testId="use-period" />
        <button type="button" className="button button-secondary" onClick={() => setMessage(exportCsv(controller, cashflowFileName(new Date()), cashflowCsv(uses, bridges, flow.series), "cash flow"))} data-testid="export-cashflow">
          Export CSV
        </button>
      </div>
      {message && <p className="field-note" role="status" data-testid="use-message">{message}</p>}
      <p className="field-note">
        Income counts only when you, your rules or a sure match say so. Card repayments and transfers between your accounts are never spending. Giving, interest and fees are spending, counted once.
      </p>
      {report.currencies.map((m) => (
        <section key={m.currency} aria-label={`Use of income in ${m.currency}`} data-testid={`use-${m.currency}`}>
          {report.currencies.length > 1 && <h2>{m.currency}</h2>}
          <h3>Per month</h3>
          <MonthlyCards m={m} />
          <h3>For the whole period</h3>
          {m.period ? (
            <>
              <UseTable u={m.period} />
              {m.period.gaps.length > 0 && (
                <ul className="callout" data-testid="use-gaps">
                  {m.period.gaps.map((g) => (
                    <li key={g.text}>{g.text}</li>
                  ))}
                </ul>
              )}
              <OtherMovements u={m.period} />
            </>
          ) : (
            <p className="muted">No transactions in {m.currency} in this period.</p>
          )}
        </section>
      ))}
      <h3>Months in this period</h3>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="use-months">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Used for monthly figures?</th>
              {report.currencies.map((m) => (
                <th key={m.currency} scope="col" className="num">Cash left ({m.currency})</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.key} data-testid="use-month">
                <th scope="row">{r.label}</th>
                <td>{r.reason ?? "Yes"}</td>
                {report.currencies.map((m) => {
                  const u = r.figures.find((x) => x.currency === m.currency);
                  return (
                    <td key={m.currency} className="num">
                      {r.status === "missing-statements" ? "No statement" : u ? fmt(u.cashLeft, m.currency) : fmt(0, m.currency)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>From cash left to the change in your bank balances</h3>
      <p className="field-note">Cash left after allocations isn&apos;t the same as how much your current and savings accounts went up or down. Each line below is made of real transactions; nothing is invented to make it balance.</p>
      {bridges.map((b) => (
        <div className="table-wrap" key={b.currency}>
          <table className="table table-compact" data-testid="bridge-table">
            <tbody>
              <tr>
                <th scope="row"><strong>Cash left after allocations</strong></th>
                <td className="num">{fmt(b.cashLeft, b.currency)}</td>
              </tr>
              {b.lines.map((l) => (
                <tr key={l.kind} data-testid="bridge-line">
                  <th scope="row" className="indent-1">{l.amount > 0 ? "+ " : "− "}{l.label} ({plural(l.count, "row")})</th>
                  <td className="num">{fmt(l.amount, b.currency)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row"><strong>Change in cash on {b.accounts.map((a) => a.nickname).join(", ") || "your accounts"}</strong></th>
                <td className="num" data-testid="bridge-bank"><strong>{fmt(b.bankChange, b.currency)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}
