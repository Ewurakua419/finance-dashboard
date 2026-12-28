"use client";

import { useMemo, useState } from "react";
import { categoryReportFileName, givingCsv, givingReport, possibleGiving } from "@/lib/categories";
import { formatMonthLabel, type LocalDate } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatDate, formatMagnitude, formatMinor, plural } from "@/components/common/format";
import { CategoryDialog } from "./CategoryDialog";
import { exportCsv, MonthPicker, rangeOf, type OpenSnapshot } from "./common";

/**
 * Giving and support (PRD §6.7): charity, faith giving, gifts and family
 * support, by category, by person or organisation and by month, with the
 * share of income. Giving is spending, counted once; this view shows it on
 * its own. Payments that MIGHT be giving are listed for the owner to decide;
 * they are never counted until the owner says so.
 */
export function GivingTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [period, setPeriod] = useState("all");
  const [message, setMessage] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<readonly Id<"transaction">[] | null>(null);
  const range = rangeOf(period);
  const reports = useMemo(() => givingReport(doc, range), [doc, range]);
  const maybe = useMemo(() => possibleGiving(doc, range), [doc, range]);
  const byId = useMemo(() => new Map(doc.transactions.map((t) => [t.id as string, t])), [doc.transactions]);

  return (
    <section aria-labelledby="giving-heading">
      <h2 id="giving-heading">Giving and support</h2>
      <div className="toolbar">
        <MonthPicker doc={doc} value={period} onChange={setPeriod} testId="giving-period" />
        <button type="button" className="button button-secondary" disabled={reports.length === 0} onClick={() => setMessage(exportCsv(controller, categoryReportFileName("GivingAndSupport", new Date()), givingCsv(reports), "giving and support"))} data-testid="export-giving">
          Download CSV
        </button>
      </div>
      <p className="field-note">Giving is part of your spending and is counted once. Only payments you or your rules put in a giving category, or that the app recognised with certainty (a registered charity, a church), are included.</p>
      {message && <p className="field-note" role="status">{message}</p>}
      {reports.length === 0 && <p className="muted" data-testid="no-giving">No giving or support in this period.</p>}
      {reports.map((g) => (
        <div key={g.currency} data-testid="giving-report">
          <dl className="facts">
            <dt>{g.currency} giving and support</dt>
            <dd data-testid="giving-total">{formatMinor(g.net, g.currency)}</dd>
            <dt>Share of income</dt>
            <dd data-testid="giving-share">{g.shareOfIncome ?? "No confirmed income in this period"}</dd>
            <dt>How these were categorised</dt>
            <dd>
              {plural(g.chosen, "by you or your rules", "by you or your rules")}; {plural(g.automatic, "automatically", "automatically")}
            </dd>
          </dl>
          <div className="table-wrap">
            <table className="table table-compact" data-testid="giving-by-category">
              <caption>By category</caption>
              <tbody>
                {g.byCategory.map((l) => (
                  <tr key={l.categoryId ?? "none"}>
                    <th scope="row" className={l.depth ? "indent-1" : undefined}>{l.name}</th>
                    <td className="num">{formatMinor(l.net, g.currency)}</td>
                    <td className="num">{plural(l.count, "payment")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="table table-compact" data-testid="giving-by-person">
              <caption>By person or organisation</caption>
              <tbody>
                {g.byBeneficiary.map((b) => (
                  <tr key={b.beneficiaryId ?? "none"}>
                    <th scope="row">{b.name}</th>
                    <td className="num">{formatMinor(b.net, g.currency)}</td>
                    <td className="num">{plural(b.count, "payment")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="table table-compact" data-testid="giving-by-month">
              <caption>By month</caption>
              <tbody>
                {g.byMonth.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{formatMonthLabel(`${m.month}-01` as LocalDate)}</th>
                    <td className="num">{formatMinor(m.net, g.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <h3>Might be giving or support</h3>
      {maybe.length === 0 ? (
        <p className="muted" data-testid="no-maybe-giving">Nothing to check.</p>
      ) : (
        <>
          <p className="field-note">
            Sent through a money-transfer or mobile-money service, or suggested as giving. A transfer service says how money moved, not why: it may be support, a payment, or money to your own account. They are not counted as giving until you choose.
          </p>
          {maybe.map((m) => (
            <div key={m.currency} className="table-wrap">
              <p>
                {m.currency}: {plural(m.ids.length, "payment")}, {formatMinor(m.amount, m.currency)}
              </p>
              <table className="table table-compact" data-testid="maybe-giving">
                <tbody>
                  {m.ids.map((id) => {
                    const t = byId.get(id);
                    if (!t) return null;
                    return (
                      <tr key={id}>
                        <td>{formatDate(t.date)}</td>
                        <td className="cell-wrap">{t.description}</td>
                        <td className="num">{formatMagnitude(t.amount, t.currency)}</td>
                        <td>
                          <button type="button" className="button button-secondary" onClick={() => setChoosing([t.id])} aria-label={`Choose what ${t.description} was for`}>
                            Choose…
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
      {choosing && (
        <CategoryDialog
          doc={doc}
          ids={choosing}
          onClose={() => setChoosing(null)}
          onDone={(text) => {
            setChoosing(null);
            setMessage(text);
          }}
        />
      )}
    </section>
  );
}
