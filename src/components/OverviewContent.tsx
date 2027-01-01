"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { checkStatement, statementStatus, accountLabel, monthsWithTransactions } from "@/lib/ledger";
import { addMonths, endOfMonth, formatMonthLabel, localToday, monthKey, type DateRange, type LocalDate } from "@/lib/dates";
import {
  accountCashFlow,
  householdTotals,
  needsAttention,
  periodCoverage,
  reconcileStatements,
  repaymentViews,
  upcomingCommitments,
  type DateBasisChoice,
} from "@/lib/reconcile";
import { ATTENTION_TEXT, budgetsVsActual, givingReport, needsAttention as rowsNeedingAttention, spendingByCategory } from "@/lib/categories";
import type { WorkspaceDocument } from "@/lib/workspace/schema";
import { dataRange, monthlyReport } from "@/lib/cashflow";
import { positionAt, positionContext } from "@/lib/holdings";
import { forwardCashFlow, planningPatterns, planOverview, startingCashOn } from "@/lib/planning";
import { retirementContext, retirementOutcome } from "@/lib/retirement";
import { householdPay } from "@/lib/tax";
import { isReviewDue } from "@/components/scenarios/working";
import { fmt, useFlow } from "@/components/cashflow/common";
import { MonthlyCards } from "@/components/cashflow/UseOfIncomeTab";
import { useSession, useSessionController } from "@/components/session/SessionProvider";
import { Fold } from "@/components/common/Fold";
import { formatDate, formatMinor, plural } from "@/components/common/format";

function HouseholdCard() {
  const controller = useSessionController();
  const session = useSession();
  const currentName = session.kind === "open" ? session.document.household.nickname : "";
  const [name, setName] = useState(currentName);
  const [message, setMessage] = useState<string | null>(null);
  if (session.kind !== "open" || !controller) return null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const result = controller.renameHousehold(name);
    setMessage(result.ok ? "Name changed. Choose Save workspace to keep it in your file." : result.message);
  }

  return (
    <section className="card" aria-labelledby="household-heading" data-testid="household-card">
      <Fold level={2} id="household-heading" title={session.document.household.nickname} testId="household-fold" summary="Household name, people and currency">
      <dl className="facts">
        <dt>Reporting currency</dt>
        <dd>Pounds sterling (GBP)</dd>
        <dt>People</dt>
        <dd data-testid="people-count">
          {session.document.persons.length === 0 ? "None added yet" : session.document.persons.map((p) => p.nickname).join(", ")}
        </dd>
      </dl>
      <form onSubmit={submit} className="form inline-form">
        <div className="field">
          <label htmlFor="household-name">Household name</label>
          <input id="household-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" />
          <p className="field-note">A nickname for your own reference. It is stored only inside your encrypted workspace.</p>
        </div>
        <button type="submit" className="button button-secondary" disabled={session.busy !== null}>
          Change name
        </button>
      </form>
      {message && (
        <p className="field-note" role="status" data-testid="household-message">
          {message}
        </p>
      )}
      </Fold>
    </section>
  );
}

function RecordsCard({ doc }: { doc: WorkspaceDocument }) {
  if (doc.statements.length === 0 && doc.transactions.length === 0 && doc.accounts.length === 0) {
    return (
      <section className="card" aria-labelledby="records-heading" data-testid="no-records">
        <h2 id="records-heading">No financial records yet</h2>
        <p>
          Your workspace is empty. Start on <Link href="/accounts/">Statements &amp; accounts</Link> by uploading a statement file or the
          filled-in statement-data template.
        </p>
      </section>
    );
  }
  const statuses = doc.statements.map((s) => statementStatus(s, checkStatement(doc, s)));
  const problems = statuses.filter((s) => s === "problems").length;
  const unassigned = statuses.filter((s) => s === "unassigned").length;
  const counted = doc.transactions.filter((t) => t.duplicateOf === null).length;
  return (
    <section className="card" aria-labelledby="records-heading" data-testid="records-summary">
      <Fold level={2} id="records-heading" title="Records" testId="records-fold" summary={`${plural(doc.accounts.length, "account")}, ${plural(doc.statements.length, "statement")}, ${plural(counted, "transaction")}`}>
      <dl className="facts">
        <dt>Accounts</dt>
        <dd>{plural(doc.accounts.length, "account")}</dd>
        <dt>Statements</dt>
        <dd>{plural(doc.statements.length, "statement")} uploaded</dd>
        <dt>Transactions</dt>
        <dd>{plural(counted, "transaction")}</dd>
      </dl>
      <p>
        <Link href="/accounts/">Statements &amp; accounts</Link> · <Link href="/transactions/">Income &amp; spending</Link>
      </p>
      </Fold>
      {(problems > 0 || unassigned > 0) && (
        <p className="callout" data-testid="records-attention">
          {problems > 0 && `${plural(problems, "statement")} imported with problems. `}
          {unassigned > 0 && `${plural(unassigned, "statement")} still need an account. `}
          <Link href="/accounts/">Review them</Link>
        </p>
      )}
    </section>
  );
}

function Tile({ label, value, note, testId }: { label: string; value: string; note?: string | undefined; testId: string }) {
  return (
    <div className="total-tile" data-testid={testId}>
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {note && <span className="field-note">{note}</span>}
    </div>
  );
}

/**
 * Household money for a period (PRD §5, I-4): spending counted once, card
 * repayments and transfers shown apart, one-sided transfers held as unresolved.
 */
function MoneyCard({ doc }: { doc: WorkspaceDocument }) {
  const months = useMemo(() => monthsWithTransactions(doc), [doc]);
  const [period, setPeriod] = useState<string>("all");
  const [basis, setBasis] = useState<DateBasisChoice>("transaction");
  const range: DateRange | null = useMemo(() => {
    if (period === "all" || !months.includes(period)) return null;
    const from = `${period}-01` as LocalDate;
    return { from, to: endOfMonth(from) };
  }, [period, months]);
  const reconciliations = useMemo(() => reconcileStatements(doc), [doc]);
  const totals = useMemo(() => householdTotals(doc, range), [doc, range]);
  const coverage = useMemo(() => (range ? periodCoverage(doc, range, reconciliations).filter((c) => c.status !== "complete") : []), [doc, range, reconciliations]);
  const flows = useMemo(() => accountCashFlow(doc, range, basis).filter((f) => f.count > 0), [doc, range, basis]);
  const commitments = useMemo(() => upcomingCommitments(repaymentViews(doc, localToday(), reconciliations)), [doc, reconciliations]);
  const attention = reconciliations.filter(needsAttention).length;
  const undecided = useMemo(() => rowsNeedingAttention(doc, range), [doc, range]);
  const waiting = undecided.reduce((n, g) => n + g.ids.length, 0);
  const unresolvedLinks = totals.reduce((n, t) => n + t.unresolvedCount, 0);
  if (doc.transactions.length === 0) return null;

  return (
    <section className="card" aria-labelledby="money-heading" data-testid="money-card">
      <Fold level={2} id="money-heading" title="Household money" testId="money-fold" summary={`${range ? formatMonthLabel(range.from) : "All dates"}: ` + totals.map((t) => `spending ${formatMinor(t.netSpending, t.currency)}, income ${formatMinor(t.income, t.currency)}`).join("; ")}>
      <div className="toolbar">
        <label className="inline-select">
          Period{" "}
          <select value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="money-period">
            <option value="all">All dates</option>
            {months.map((m) => (
              <option key={m} value={m}>{formatMonthLabel(`${m}-01` as LocalDate)}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="field-note">
        Card purchases count as spending when they happen. Paying the card from your bank is money moved between your own accounts, so it
        isn&apos;t counted again, and it isn&apos;t income on the card.
      </p>
      {totals.map((t) => {
        const moved = t.internal.transfer + t.internal["card-repayment"] + t.internal["loan-repayment"] + t.internal["savings-contribution"] + t.internal["savings-withdrawal"];
        return (
          <div key={t.currency} data-testid={`money-${t.currency}`}>
            {totals.length > 1 && <h3>{t.currency}</h3>}
            <div className="totals-grid">
              <Tile testId="total-spending" label="Spending" value={formatMinor(t.spending, t.currency)} note={t.refunds > 0 ? `Net of refunds: ${formatMinor(t.netSpending, t.currency)}` : undefined} />
              <Tile testId="total-refunds" label="Refunds" value={formatMinor(t.refunds, t.currency)} />
              <Tile testId="total-fees" label="Fees and interest" value={formatMinor(t.feesInterest, t.currency)} />
              {t.cashAdvance > 0 && <Tile testId="total-cash" label="Card cash withdrawals" value={formatMinor(t.cashAdvance, t.currency)} />}
              {t.cashWithdrawal > 0 && <Tile testId="total-cash-withdrawal" label="Cash taken out" value={formatMinor(t.cashWithdrawal, t.currency)} note="Kept apart until you say what it was for" />}
              <Tile testId="total-income" label="Income" value={formatMinor(t.income, t.currency)} />
              {t.receipts > 0 && <Tile testId="total-receipts" label="Other money received" value={formatMinor(t.receipts, t.currency)} note="Reimbursements, gifts, sales and loans received: not income" />}
              {t.giving !== 0 && <Tile testId="total-giving" label="Giving and support" value={formatMinor(t.giving, t.currency)} note="Already inside spending" />}
              {(t.investmentsIn > 0 || t.investmentsOut > 0) && (
                <Tile testId="total-investments" label="Investments and pensions" value={`${formatMinor(t.investmentsIn, t.currency)} in / ${formatMinor(t.investmentsOut, t.currency)} out`} note="Not spending" />
              )}
              {(t.unclassifiedIn > 0 || t.unclassifiedOut > 0) && (
                <Tile testId="total-unclassified" label="Purpose not chosen yet" value={`${formatMinor(t.unclassifiedIn, t.currency)} in / ${formatMinor(t.unclassifiedOut, t.currency)} out`} note="Not counted as income or spending" />
              )}
              <Tile
                testId="total-moved"
                label="Moved between your accounts"
                value={formatMinor(moved, t.currency)}
                note={t.internal["card-repayment"] > 0 ? `Card repayments: ${formatMinor(t.internal["card-repayment"], t.currency)}` : undefined}
              />
              {t.unresolvedCount > 0 && (
                <Tile
                  testId="total-unresolved"
                  label="Other side not found yet"
                  value={`${formatMinor(t.unresolvedIn, t.currency)} in / ${formatMinor(t.unresolvedOut, t.currency)} out`}
                  note={`${plural(t.unresolvedCount, "transaction")}, not counted as spending or income`}
                />
              )}
            </div>
          </div>
        );
      })}
      <CategoriesSummary doc={doc} range={range} month={range ? period : monthKey(localToday())} />
      {coverage.length > 0 && (
        <ul className="comments-list" data-testid="money-coverage">
          {coverage.map((c) => (
            <li key={c.account.id}>
              {accountLabel(c.account)}: {c.note}
            </li>
          ))}
        </ul>
      )}
      {commitments.length > 0 && (
        <>
          <h3>Card repayments still to come</h3>
          <ul className="comments-list" data-testid="money-commitments">
            {commitments.map((c) => (
              <li key={c.currency}>
                {formatMinor(c.total, c.currency)} scheduled:{" "}
                {c.items.map((i) => `${i.card ? accountLabel(i.card) : "a card"}${i.repayment.date ? ` on ${formatDate(i.repayment.date)}` : ""}`).join(", ")}. A
                commitment of money you already spent, not new spending. <Link href="/reconciliation/#repayments">Details</Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {flows.length > 0 && (
        <>
          <h3>By account</h3>
          <div className="toolbar">
            <label className="inline-select">
              Date by{" "}
              <select value={basis} onChange={(e) => setBasis(e.target.value as DateBasisChoice)} data-testid="money-basis">
                <option value="transaction">Transaction date</option>
                <option value="posting">Posting date</option>
              </select>
            </label>
          </div>
          <div className="table-wrap">
            <table className="table" data-testid="money-accounts">
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col" className="num">Money in</th>
                  <th scope="col" className="num">Money out</th>
                  <th scope="col" className="num">Of which between your accounts</th>
                  <th scope="col" className="num">Transactions</th>
                </tr>
              </thead>
              <tbody>
                {flows.map((f) => (
                  <tr key={f.account.id}>
                    <td>
                      {accountLabel(f.account)}
                      {f.postingFallback > 0 && <div className="field-note">{plural(f.postingFallback, "row")} without a posting date, dated by transaction date</div>}
                    </td>
                    <td className="num">{formatMinor(f.moneyIn, f.currency)}</td>
                    <td className="num">{formatMinor(f.moneyOut, f.currency)}</td>
                    <td className="num">
                      {formatMinor(f.internalIn, f.currency)} in / {formatMinor(f.internalOut, f.currency)} out
                    </td>
                    <td className="num">{f.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </Fold>
      {(attention > 0 || unresolvedLinks > 0) && (
        <p className="callout" data-testid="money-attention">
          {attention > 0 && (
            <>
              {plural(attention, "statement")} need reconciliation. <Link href="/reconciliation/">View details</Link>.{" "}
            </>
          )}
          {unresolvedLinks > 0 && (
            <>
              {plural(unresolvedLinks, "transaction")} look like transfers or repayments whose other side isn&apos;t imported.{" "}
              <Link href="/reconciliation/#matches">Review matches</Link>.
            </>
          )}
        </p>
      )}
      {waiting > 0 && (
        <p className="callout" data-testid="overview-needs-attention">
          {plural(waiting, "transaction")} need a decision: {undecided.map((g) => `${ATTENTION_TEXT[g.reason].title.toLowerCase()} (${g.ids.length})`).join("; ")}.{" "}
          <Link href="/transactions/#attention">Review them</Link>.
        </p>
      )}
    </section>
  );
}

/** Where the money went (PRD §6.4, §6.6, §6.8): top categories, giving, what needs a decision, and monthly amounts. */
function CategoriesSummary({ doc, range, month }: { doc: WorkspaceDocument; range: DateRange | null; month: string }) {
  const spending = useMemo(() => spendingByCategory(doc, range), [doc, range]);
  const giving = useMemo(() => givingReport(doc, range).filter((g) => g.net !== 0), [doc, range]);
  const budgets = useMemo(() => budgetsVsActual(doc, month), [doc, month]);
  if (spending.length === 0 && giving.length === 0 && budgets.length === 0) return null;
  return (
    <div data-testid="overview-categories">
      {spending.map((b) => {
        const top = b.lines.filter((l) => l.depth === 0 && l.net > 0).sort((x, y) => y.net - x.net).slice(0, 5);
        if (top.length === 0) return null;
        return (
          <div key={b.currency}>
            <h3>Where the money went{spending.length > 1 ? ` (${b.currency})` : ""}</h3>
            <ol className="comments-list" data-testid="overview-top-categories">
              {top.map((l) => (
                <li key={l.categoryId ?? "none"}>
                  {l.name}: {formatMinor(l.net, b.currency)}
                </li>
              ))}
            </ol>
          </div>
        );
      })}
      {giving.map((g) => (
        <p key={g.currency} data-testid="overview-giving">
          Giving and support: {formatMinor(g.net, g.currency)}
          {g.shareOfIncome && `, ${g.shareOfIncome} of income`}. <Link href="/transactions/#giving">Details</Link>
        </p>
      ))}
      {budgets.length > 0 && (
        <>
          <h3>Monthly amounts, {formatMonthLabel(`${month}-01` as LocalDate)}</h3>
          <ul className="comments-list" data-testid="overview-budgets">
            {budgets.map((b) => (
              <li key={b.budgetId}>
                {b.name}: {formatMinor(b.actual, b.currency)} spent. {b.text}.
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** §8.3 headline monthly figures over every month with statements; details on the Cash flow page. */
function CashflowCard({ doc }: { doc: WorkspaceDocument }) {
  const flow = useFlow(doc);
  const report = useMemo(() => {
    const range = dataRange(flow.parts);
    return range ? monthlyReport(doc, flow.parts, range, flow.reconciliations, fmt) : null;
  }, [doc, flow]);
  if (!report || report.currencies.length === 0) return null;
  return (
    <section className="card" aria-labelledby="cashflow-heading" data-testid="overview-cashflow">
      <h2 id="cashflow-heading">Cash flow each month</h2>
      {report.currencies.map((m) => (
        <div key={m.currency}>
          {report.currencies.length > 1 && <h3>{m.currency}</h3>}
          <MonthlyCards m={m} />
        </div>
      ))}
      <p>
        <Link href="/cashflow/">Where income went, regular payments and spending patterns</Link> ·{" "}
        <Link href="/cashflow/#cover">How many months your cash covers essentials</Link>
      </p>
    </section>
  );
}

/** §9.3 headline position today: net worth and the three cash measures; details on the Assets & debts page. */
function PositionCard({ doc }: { doc: WorkspaceDocument }) {
  const p = useMemo(() => {
    const today = localToday();
    return positionAt(doc, today, positionContext(doc, today));
  }, [doc]);
  if (doc.accounts.length + doc.assets.length + doc.liabilities.length === 0) return null;
  const c = p.currency;
  return (
    <section className="card" aria-labelledby="position-overview-heading" data-testid="overview-position">
      <h2 id="position-overview-heading">Net worth and cash today</h2>
      <div className="totals-grid">
        <Tile testId="overview-net-worth" label="Net worth" value={formatMinor(p.netWorth, c)} note={p.complete ? "Everything recorded has a value" : `Partial: ${plural(p.exclusions.length, "item")} left out`} />
        <Tile testId="overview-accessible" label="Accessible cash" value={formatMinor(p.cash.accessible, c)} note={p.cash.missing.length > 0 ? `${plural(p.cash.missing.length, "account")} without a balance` : undefined} />
        <Tile testId="overview-set-aside" label="Set aside" value={formatMinor(p.cash.setAside, c)} />
        {p.cash.shortfall !== null ? (
          <Tile testId="overview-shortfall" label="Shortfall" value={formatMinor(p.cash.shortfall, c)} note="More is set aside than is held" />
        ) : (
          <Tile testId="overview-uncommitted" label="Uncommitted cash" value={formatMinor(p.cash.uncommitted ?? 0, c)} />
        )}
      </div>
      <p>
        <Link href="/holdings/">Assets, debts and net position</Link> · <Link href="/holdings/#set-aside">Money set aside</Link> ·{" "}
        <Link href="/holdings/#mortgages">Mortgages and loans</Link>
      </p>
    </section>
  );
}

/** Goals still needed and the forward cash flow's low point (§11), when the owner has planned anything. */
function PlansCard({ doc }: { doc: WorkspaceDocument }) {
  const flow = useFlow(doc);
  const figures = useMemo(() => {
    const today = localToday();
    const overview = planOverview(doc, today);
    const forecast = forwardCashFlow(doc, { today, startingCash: startingCashOn(doc, today).amount, series: flow.series, parts: flow.parts, reconciliations: flow.reconciliations, patterns: planningPatterns(doc, flow, today), overview });
    return { overview, forecast };
  }, [doc, flow]);
  const reviews = doc.decisions.filter(isReviewDue).length;
  if (doc.goals.length + doc.plannedItems.length + doc.milestones.length + reviews === 0) return null;
  const { overview, forecast } = figures;
  const c = overview.currency;
  return (
    <section className="card" aria-labelledby="plans-overview-heading" data-testid="overview-plans">
      <Fold level={2} id="plans-overview-heading" title="Goals and the months ahead" testId="plans-fold" summary={`${formatMinor(overview.total.stillNeeded, c)} still needed`}>
      <div className="totals-grid">
        {overview.education.goals > 0 && <Tile testId="overview-education-needed" label="Education funds still needed" value={formatMinor(overview.education.stillNeeded, c)} note={`${formatMinor(overview.education.saved, c)} set aside`} />}
        <Tile testId="overview-goals-needed" label="All goals: still needed" value={formatMinor(overview.total.stillNeeded, c)} note={plural(overview.total.goals, "active goal")} />
        <Tile testId="overview-forecast-lowest" label="Lowest point ahead" value={forecast.lowest ? formatMinor(forecast.lowest.closing, c) : "—"} note={forecast.lowest ? formatMonthLabel(`${forecast.lowest.month}-01` as LocalDate) : undefined} />
        <Tile testId="overview-forecast-shortfall" label="First month below zero" value={forecast.firstShortfall ? formatMonthLabel(`${forecast.firstShortfall}-01` as LocalDate) : "None"} />
      </div>
      <p>
        <Link href="/plans/">Children and goals</Link> · <Link href="/plans/#forecast">Forward cash flow</Link> · <Link href="/plans/#assumptions">Assumptions</Link> ·{" "}
        <Link href="/scenarios/">Compare decisions</Link>
      </p>
      </Fold>
      {forecast.firstShortfall && (
        <p className="callout" data-testid="overview-forecast-warning">
          Cash goes below zero in {formatMonthLabel(`${forecast.firstShortfall}-01` as LocalDate)} on your current plans. <Link href="/plans/#forecast">See the forecast</Link>.
        </p>
      )}
      {reviews > 0 && (
        <p className="callout" data-testid="overview-decisions-due">
          {plural(reviews, "decision")} to look at again. <Link href="/scenarios/#decisions">See {reviews === 1 ? "it" : "them"}</Link>.
        </p>
      )}
    </section>
  );
}

/** Take-home pay, whether the retirement plan is covered, and any pension deadline coming up (§11.3, §11.7). */
function PayCard({ doc }: { doc: WorkspaceDocument }) {
  const figures = useMemo(() => {
    const today = localToday();
    return { today, pay: householdPay(doc, today), retirement: doc.retirement ? retirementOutcome(doc, retirementContext(doc, today)) : null };
  }, [doc]);
  if (doc.jobs.length === 0 && !doc.retirement) return null;
  const { today, pay, retirement } = figures;
  const soon = doc.jobs.filter((j) => j.deadline !== null && j.deadline >= today && j.deadline <= addMonths(today, DEADLINE_MONTHS));
  return (
    <section className="card" aria-labelledby="pay-overview-heading" data-testid="overview-pay">
      <Fold level={2} id="pay-overview-heading" title="Pay and retirement" testId="pay-fold" summary={pay ? `${formatMinor(pay.takeHome, "GBP")} take-home a year` : undefined}>
      <div className="totals-grid">
        {pay && <Tile testId="overview-take-home" label="Take-home pay a year" value={formatMinor(pay.takeHome, "GBP")} note={`Estimated on ${pay.year} tax rules`} />}
        {retirement && <Tile testId="overview-retirement" label="Retirement: first year not covered" value={retirement.firstShortfall ?? "None"} note="On your own assumptions" />}
      </div>
      <p>
        <Link href="/pay/">Pay and tax</Link> · <Link href="/pay/#choices">Pension choices</Link> · <Link href="/pay/#retirement">Retirement</Link>
      </p>
      </Fold>
      {retirement?.firstShortfall && (
        <p className="callout" data-testid="overview-retirement-warning">
          Your retirement plan doesn&apos;t cover every cost from {retirement.firstShortfall}. <Link href="/pay/#retirement">See the plan</Link>.
        </p>
      )}
      {soon.map((j) => (
        <p className="callout" key={j.id} data-testid="overview-pension-deadline">
          The deadline for changing pension contributions at &quot;{j.name}&quot; is {formatDate(j.deadline)}.
        </p>
      ))}
    </section>
  );
}
const DEADLINE_MONTHS = 3;

export function OverviewContent() {
  const session = useSession();

  if (session.kind === "no-workspace") {
    return (
      <section className="card" aria-labelledby="empty-heading" data-testid="empty-state">
        <h2 id="empty-heading">No workspace is open</h2>
        <p>
          The app starts with no financial data: no example accounts, transactions, balances or goals. Use{" "}
          <strong>New workspace</strong> to start an empty one, or <strong>Open workspace</strong> to continue with a file you
          saved before.
        </p>
        <p className="muted">Nothing is shown until a workspace is created or unlocked.</p>
      </section>
    );
  }

  return (
    <>
      {session.kind === "open" && (
        <>
          <PositionCard doc={session.document} />
          <CashflowCard doc={session.document} />
          <MoneyCard doc={session.document} />
          <PlansCard doc={session.document} />
          <PayCard doc={session.document} />
          <RecordsCard doc={session.document} />
        </>
      )}
      <HouseholdCard key={session.kind === "open" ? session.document.household.id : "none"} />
    </>
  );
}
