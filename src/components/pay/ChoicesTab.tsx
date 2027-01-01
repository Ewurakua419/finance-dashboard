"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { Id } from "@/lib/ids";
import { saveScenario } from "@/lib/scenarios";
import { CHOICE_LABELS, choiceChanges, compareChoices, taxYearLabel, taxYearStart, type Choice, type ChoiceComparison, type ChoiceInput } from "@/lib/tax";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { Feedback, today, useRun } from "@/components/plans/common";
import { signedMoney } from "@/components/scenarios/working";
import { Box, gbp, messageOf, nameOf, Notes, pence, Pick, useValues, wholeNumber } from "./fields";

const signed = (n: number) => signedMoney(n, "GBP");

/** §11.4: the same slice of pay used five ways, over the same years. */
export function ChoicesTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error, setMessage } = useRun();
  const loans = doc.liabilities.filter((l) => l.status === "active" && l.terms !== null);
  const now = taxYearStart(today());
  const v = useValues({
    jobId: doc.jobs[0]?.id ?? "",
    monthly: "",
    bonus: "",
    repeat: "every",
    years: "10",
    cashReturn: "",
    investmentReturn: "",
    pensionReturn: "",
    laterTax: "20",
    debtId: ([...loans].sort((a, b) => Number(b.type === "mortgage") - Number(a.type === "mortgage"))[0]?.id as string | undefined) ?? "",
    taxYear: String(now),
  });
  const [result, setResult] = useState<{ input: ChoiceInput; c: ChoiceComparison } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const t = "choice";
  const job = doc.jobs.find((j) => j.id === v.f("jobId"));

  function compare(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    try {
      for (const [key, what] of [["cashReturn", "the interest on cash"], ["investmentReturn", "the return on investments"], ["pensionReturn", "the return on the pension"]] as const) if (v.f(key).trim() === "") throw new Error(`Enter ${what}. It's your assumption, so the app doesn't guess it.`);
      const input: ChoiceInput = {
        jobId: v.f("jobId") as Id<"job">,
        monthly: pence(v, "monthly", "the pay each month"),
        bonus: pence(v, "bonus", "the part of the bonus"),
        everyYear: v.f("repeat") === "every",
        years: wholeNumber(v.f("years"), "how many years to look ahead"),
        cashReturn: v.f("cashReturn"),
        investmentReturn: v.f("investmentReturn"),
        pensionReturn: v.f("pensionReturn"),
        laterTax: v.f("laterTax"),
        debtId: (v.f("debtId") || null) as Id<"liability"> | null,
        taxYear: Number(v.f("taxYear")),
      };
      setResult({ input, c: compareChoices(doc, input, today()) });
      setProblem(null);
    } catch (e) {
      setResult(null);
      setProblem(messageOf(e));
    }
  }

  function save(choice: Choice) {
    if (!result) return;
    const { input, c } = result;
    const label = CHOICE_LABELS[choice.key];
    const amount = [input.monthly > 0 ? `${gbp(input.monthly)} a month` : null, input.bonus > 0 ? `${gbp(input.bonus)} of bonus` : null].filter(Boolean).join(" and ");
    const base = `${{ cash: "Keep as cash", sacrifice: "Salary sacrifice", "top-up": "Another pension", debt: "Pay off debt", invest: "Invest" }[choice.key]}: ${amount}`;
    run(
      "Save scenario",
      (d, at) => {
        const taken = new Set(d.scenarios.map((s) => s.name.toLowerCase()));
        let name = base;
        for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} (${n})`;
        return { doc: saveScenario(d, { id: null, name, note: `From Pension choices: ${label.toLowerCase()}.`, changes: choiceChanges(d, input, choice.key, c, today()), packs: [] }, today(), at).doc, value: null };
      },
      `Saved as a scenario, "${base}". Your plan hasn't changed.`,
    );
  }

  if (doc.jobs.length === 0) {
    return (
      <section aria-labelledby="choices-heading">
        <h2 id="choices-heading">Pension choices</h2>
        <p className="callout" data-testid="choices-no-job">Add a job in Pay and tax first. The comparison starts from its salary and pension.</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="choices-heading">
      <h2 id="choices-heading">Pension choices</h2>
      <p>Take one slice of your pay, before tax, and compare five things you could do with it over the same number of years.</p>
      <Feedback message={message} error={error} testId="choices" />
      {message && <p><Link href="/scenarios/">See it in Compare decisions</Link></p>}
      <form className="card" onSubmit={compare} noValidate data-testid="choice-form">
        {problem && <p className="form-error" role="alert" data-testid="choice-error">{problem}</p>}
        <Pick v={v} name="jobId" label="Pay from" options={doc.jobs.map((j) => [j.id as string, `${j.name} (${nameOf(doc, j.personId)})`] as const)} testId={t} />
        <Box v={v} name="monthly" label="Pay before tax each month (£)" kind="amount" testId={t} />
        {(job?.bonus ?? 0) > 0 && <Box v={v} name="bonus" label="Part of the yearly bonus, before tax (£)" kind="amount" note={`The bonus is ${gbp(job?.bonus ?? 0)}.`} testId={t} />}
        <Pick v={v} name="repeat" label="How long for" options={[["every", "Every year"], ["once", "The first year only"]]} testId={t} />
        <Box v={v} name="years" label="Look ahead (years)" kind="short" testId={t} />
        <fieldset className="field">
          <legend>Your assumptions (% a year, after charges)</legend>
          <Box v={v} name="cashReturn" label="Interest on cash" kind="short" testId={t} />
          <Box v={v} name="investmentReturn" label="Return on investments" kind="short" note="Returns aren't certain and can be negative." testId={t} />
          <Box v={v} name="pensionReturn" label="Return on the pension" kind="short" testId={t} />
          <Box v={v} name="laterTax" label="Tax you expect on your pension when you take it (%)" kind="short" note="After the tax-free part. Most people pay the basic rate, 20%." testId={t} />
        </fieldset>
        <Pick v={v} name="debtId" label="Mortgage or loan to pay off" options={[["", "Don't compare this"], ...loans.map((l) => [l.id as string, l.nickname] as const)]} testId={t} />
        <Pick v={v} name="taxYear" label="Tax rules from" options={[now, now + 1].map((y) => [String(y), taxYearLabel(y)] as const)} testId={t} />
        <div className="button-row">
          <button type="submit" className="button" data-testid="choice-compare">Compare</button>
        </div>
      </form>
      {result && <Results {...result} onSave={save} />}
    </section>
  );
}

function Results({ input, c, onSave }: { input: ChoiceInput; c: ChoiceComparison; onSave: (choice: Choice) => void }) {
  const years = `${input.years} year${input.years === 1 ? "" : "s"}`;
  return (
    <div data-testid="choice-results">
      <h3>After {years}</h3>
      <p data-testid="choice-summary">
        {gbp(c.gross)} a year before tax is worth <strong className="nowrap">{gbp(c.net)}</strong> as take-home pay{input.monthly > 0 && input.bonus === 0 && <>, or <strong className="nowrap">{gbp(Math.round(c.netMonthly))}</strong> a month</>}.
        {c.accessFrom && ` The pension can be used from ${formatDate(c.accessFrom)}.`}
      </p>
      <div className="table-wrap">
        <table className="table table-compact" data-testid="choice-table">
          <thead>
            <tr>
              <th scope="col">What you do with it</th>
              <th scope="col" className="num">You can use</th>
              <th scope="col" className="num">Debt paid off</th>
              <th scope="col" className="num wrap-text">In the pension, after later tax</th>
              <th scope="col" className="num">In all</th>
            </tr>
          </thead>
          <tbody>
            {c.choices.map((x) => (
              <tr key={x.key} data-testid="choice-row" data-key={x.key}>
                <th scope="row" className="result-name">
                  {CHOICE_LABELS[x.key]}
                  {x.takeHomeChange !== 0 && (
                    <div className="field-note">
                      Each year: take-home pay <span className="nowrap">{signed(x.takeHomeChange)}</span>, {gbp(x.taxSaved)} less tax and National Insurance, and {gbp(x.pensionAdded)} reaches a pension
                      {x.employerAdded > 0 && `, ${gbp(x.employerAdded)} of it from your employer`}.
                    </div>
                  )}
                  {x.key !== "cash" && <div><button type="button" className="button button-secondary" onClick={() => onSave(x)} data-testid="choice-save" aria-label={`Save as a scenario: ${CHOICE_LABELS[x.key]}`}>Save as a scenario</button></div>}
                </th>
                <td className="num">{gbp(x.accessible)}</td>
                <td className="num">{x.debtCleared === 0 ? "—" : gbp(x.debtCleared)}</td>
                <td className="num">{x.pension === 0 ? "—" : gbp(x.pensionAfterTax)}</td>
                <td className="num">
                  <strong data-testid="choice-total">{gbp(x.total)}</strong>
                  <div className="field-note">{x.low === x.high ? "the same either way" : `${gbp(x.low)} to ${gbp(x.high)}`}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="field-note">The range under each total is what it would be if every return were 2 points lower or higher.</p>
      <h4>Before you decide</h4>
      <ul data-testid="choice-notes">
        {c.choices.flatMap((x) => x.notes.map((n) => <li key={`${x.key}-${n}`}><strong>{CHOICE_LABELS[x.key]}:</strong> {n}</li>))}
        {c.notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <Notes items={c.leftOut} testId="choice-left-out" />
      <p className="field-note">The largest total isn&apos;t always the best choice. Keep enough cash for emergencies first, and remember when each kind of money can be used. This isn&apos;t advice.</p>
    </div>
  );
}
