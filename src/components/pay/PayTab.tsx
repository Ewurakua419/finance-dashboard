"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { Id } from "@/lib/ids";
import {
  addJob,
  BUILT_IN_YEARS,
  knownYears,
  NI_CATEGORY_LABELS,
  PAY_FREQUENCY_LABELS,
  PENSION_METHOD_HELP,
  PENSION_METHOD_LABELS,
  PENSIONABLE_LABELS,
  personPay,
  profileOf,
  REGION_LABELS,
  removeJob,
  saveTaxProfile,
  startOfLabel,
  statePensionStart,
  STUDENT_PLAN_LABELS,
  taxYearLabel,
  taxYearStart,
  updateJob,
  type JobInput,
  type PersonPay,
} from "@/lib/tax";
import type { Job, NiCategory, PayFrequency, PensionablePay, PensionMethod, Person, StudentPlan, TaxRegion, WorkspaceDocument } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { useFlow } from "@/components/cashflow/common";
import { formatDate } from "@/components/common/format";
import { dateOrNull, Feedback, toInput, today, useRun, type Run } from "@/components/plans/common";
import { Box, gbp, messageOf, Notes, pence, penceOrNull, personOptions, Pick, Tick, Tile, useValues, workers } from "./fields";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const labels = <K extends string>(l: Record<K, string>) => Object.entries(l) as [string, string][];
const nonZero = (n: number) => (n === 0 ? "" : toInput(n, "GBP"));

function JobForm({ doc, job, person, run, onDone }: { doc: WorkspaceDocument; job: Job | null; person: Person; run: Run; onDone: () => void }) {
  const p = job?.pension;
  const v = useValues({
    personId: job?.personId ?? person.id,
    name: job?.name ?? "",
    annualSalary: job ? toInput(job.annualSalary, "GBP") : "",
    frequency: job?.frequency ?? "monthly",
    bonus: nonZero(job?.bonus ?? 0),
    bonusMonth: String(job?.bonusMonth ?? 3),
    niCategory: job?.niCategory ?? "A",
    studentPlan: job?.studentPlan ?? "",
    postgraduateLoan: job?.postgraduateLoan ? "yes" : "",
    weeklyHours: job?.weeklyHours ?? "",
    benefits: nonZero(job?.benefits ?? 0),
    deductions: nonZero(job?.deductions ?? 0),
    method: p?.method ?? "none",
    employeePercent: p?.employeePercent ?? "",
    employerPercent: p?.employerPercent ?? "",
    matchUpTo: p?.matchUpTo ?? "",
    bonusPercent: p && p.bonusPercent !== "0" ? p.bonusPercent : "",
    pensionable: p?.pensionable ?? "salary",
    niSharePercent: p && p.niSharePercent !== "0" ? p.niSharePercent : "",
    assetId: p?.assetId ?? "",
    ownTakeHome: job?.ownTakeHome == null ? "" : toInput(job.ownTakeHome, "GBP"),
    seriesId: job?.seriesId ?? "",
    deadline: job?.deadline ?? "",
    note: job?.note ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const t = "job";
  const method = v.f("method") as PensionMethod;
  const pensions = doc.assets.filter((a) => a.type === "pension" && a.status === "active");
  const incomes = doc.recurring.filter((r) => r.state === "confirmed" && r.direction === "in");

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const salary = penceOrNull(v, "annualSalary", "the yearly salary");
      if (salary === null) throw new Error("Enter the yearly salary before tax.");
      const bonus = pence(v, "bonus", "the bonus");
      const input: JobInput = {
        personId: v.f("personId") as Id<"person">,
        name: v.f("name"),
        annualSalary: salary,
        frequency: v.f("frequency") as PayFrequency,
        bonus,
        bonusMonth: bonus > 0 ? Number(v.f("bonusMonth")) : null,
        niCategory: v.f("niCategory") as NiCategory,
        studentPlan: (v.f("studentPlan") || null) as StudentPlan | null,
        postgraduateLoan: v.f("postgraduateLoan") === "yes",
        weeklyHours: v.f("weeklyHours") || null,
        benefits: pence(v, "benefits", "the taxable benefits"),
        deductions: pence(v, "deductions", "the other deductions"),
        pension: {
          method,
          employeePercent: v.f("employeePercent"),
          employerPercent: v.f("employerPercent"),
          matchUpTo: v.f("matchUpTo") || null,
          bonusPercent: v.f("bonusPercent"),
          pensionable: v.f("pensionable") as PensionablePay,
          niSharePercent: method === "sacrifice" ? v.f("niSharePercent") : "",
          assetId: (v.f("assetId") || null) as Id<"asset"> | null,
        },
        ownTakeHome: penceOrNull(v, "ownTakeHome", "your take-home pay"),
        seriesId: (v.f("seriesId") || null) as Id<"recurring"> | null,
        deadline: dateOrNull(v.f("deadline")),
        note: v.f("note"),
      };
      const ok = job
        ? run("Change job", (d, now) => ({ doc: updateJob(d, job.id, input, now), value: null }), "Saved.")
        : run("Add job", (d, now) => ({ doc: addJob(d, input, now).doc, value: null }), `"${v.f("name").trim()}" added.`);
      if (ok) onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="job-form">
      <h4>{job ? `Edit "${job.name}"` : "Add a job"}</h4>
      <p className="field-note">Your payslip and contract have most of this. Enter yearly amounts in pounds, before tax.</p>
      {error && <p className="form-error" role="alert" data-testid="job-error">{error}</p>}
      <Box v={v} name="name" label="Job" note="For example, the employer's name." testId={t} />
      {job && <Pick v={v} name="personId" label="Whose job it is" options={personOptions(doc)} testId={t} />}
      <Box v={v} name="annualSalary" label="Salary a year before tax (£)" kind="amount" note="Before any salary sacrifice." testId={t} />
      <Pick v={v} name="frequency" label="Paid" options={labels(PAY_FREQUENCY_LABELS)} testId={t} />
      <Box v={v} name="bonus" label="Yearly bonus before tax (£, optional)" kind="amount" testId={t} />
      {v.f("bonus").trim() !== "" && <Pick v={v} name="bonusMonth" label="Bonus paid in" options={MONTHS.map((m, i) => [String(i + 1), m])} testId={t} />}
      <fieldset className="field">
        <legend>Workplace pension</legend>
        <Pick v={v} name="method" label="How your contribution is taken" options={labels(PENSION_METHOD_LABELS)} note={PENSION_METHOD_HELP[method] || undefined} testId={t} />
        {method !== "none" && (
          <>
            <Box v={v} name="employeePercent" label="You pay (% of pay)" kind="short" testId={t} />
            <Box v={v} name="employerPercent" label="Your employer pays (% of pay)" kind="short" testId={t} />
            <Box v={v} name="matchUpTo" label="Your employer matches more, up to (%, optional)" kind="short" note="The most your employer pays if you pay more. Leave blank if it stays the same." testId={t} />
            <Pick v={v} name="pensionable" label="Percentages are of" options={labels(PENSIONABLE_LABELS)} testId={t} />
            <Box v={v} name="bonusPercent" label="Share of your bonus paid into the pension (%, optional)" kind="short" testId={t} />
            {method === "sacrifice" && <Box v={v} name="niSharePercent" label="National Insurance your employer saves and adds to your pension (%, optional)" kind="short" note="Some employers pass on part of what they save. Ask, or leave blank." testId={t} />}
            <Pick v={v} name="assetId" label="Which pension it goes into (optional)" options={[["", "Not linked"], ...pensions.map((a) => [a.id as string, a.nickname] as const)]} note={pensions.length === 0 ? "Add the pension in Assets & debts to link it." : "Linked, your contributions grow that pension in the retirement plan."} testId={t} />
            <Box v={v} name="deadline" label="Your employer's deadline for changing contributions (optional)" kind="date" testId={t} />
          </>
        )}
      </fieldset>
      <Pick v={v} name="seriesId" label="This pay in your statements (optional)" options={[["", "Not linked"], ...incomes.map((r) => [r.id as string, r.name] as const)]} note={incomes.length === 0 ? "Confirm the income in Cash flow → Regular payments to link it." : "Link it so the estimate can be checked against what arrives, and so your forecast stops it when you retire."} testId={t} />
      <details>
        <summary>More details</summary>
        <Box v={v} name="weeklyHours" label="Hours a week" kind="short" note="Used to check that salary sacrifice doesn't take pay below the minimum wage." testId={t} />
        <Pick v={v} name="niCategory" label="National Insurance category letter" options={labels(NI_CATEGORY_LABELS)} note="It's on your payslip." testId={t} />
        <Pick v={v} name="studentPlan" label="Student loan" options={[["", "None"], ...labels(STUDENT_PLAN_LABELS)]} testId={t} />
        <Tick v={v} name="postgraduateLoan" label="Also repaying a postgraduate loan" testId={t} />
        <Box v={v} name="benefits" label="Taxable benefits a year (£)" kind="amount" note="Such as a company car or medical cover, from your P11D." testId={t} />
        <Box v={v} name="deductions" label="Other deductions a year, after tax (£)" kind="amount" testId={t} />
        <Box v={v} name="ownTakeHome" label="Your own take-home figure for an ordinary pay day (£)" kind="amount" note="From a payslip, to compare with the estimate." testId={t} />
        <Box v={v} name="note" label="Note" max={200} testId={t} />
      </details>
      <div className="button-row">
        <button type="submit" className="button" data-testid="job-save">{job ? "Save" : "Add job"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function ProfileForm({ doc, person, run, onDone }: { doc: WorkspaceDocument; person: Person; run: Run; onDone: () => void }) {
  const p = profileOf(doc, person.id);
  const start = taxYearStart(today());
  const before = [start - 3, start - 2, start - 1].map(taxYearLabel);
  const v = useValues({
    birthMonth: p.birthMonth ?? "",
    region: p.region,
    statePensionWeekly: p.statePensionWeekly === null ? "" : toInput(p.statePensionWeekly, "GBP"),
    statePensionFrom: p.statePensionFrom ?? "",
    otherIncome: nonZero(p.otherIncome),
    taxAdjustment: nonZero(Math.abs(p.taxAdjustment)),
    adjustWay: p.taxAdjustment < 0 ? "less" : "more",
    otherPensionInput: nonZero(p.otherPensionInput),
    dbInput: nonZero(p.dbInput),
    flexibleAccess: p.flexibleAccess ? "yes" : "",
    lumpSumUsed: nonZero(p.lumpSumUsed),
    ...Object.fromEntries(before.map((y) => [y, nonZero(p.unusedAllowance.find((u) => u.year === y)?.amount ?? 0)])),
  });
  const [error, setError] = useState<string | null>(null);
  const t = "profile";

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const adjust = pence(v, "taxAdjustment", "the tax correction");
      const input = {
        personId: person.id,
        region: v.f("region") as TaxRegion,
        birthMonth: v.f("birthMonth") || null,
        otherIncome: pence(v, "otherIncome", "the other taxable income"),
        taxAdjustment: v.f("adjustWay") === "less" ? -adjust : adjust,
        flexibleAccess: v.f("flexibleAccess") === "yes",
        otherPensionInput: pence(v, "otherPensionInput", "what goes into other pensions"),
        dbInput: pence(v, "dbInput", "the pension input amount"),
        unusedAllowance: before.map((year) => ({ year, amount: pence(v, year, `the unused allowance for ${year}`) })),
        statePensionWeekly: penceOrNull(v, "statePensionWeekly", "the State Pension"),
        statePensionFrom: dateOrNull(v.f("statePensionFrom")),
        lumpSumUsed: pence(v, "lumpSumUsed", "the tax-free lump sums already taken"),
      };
      if (run("Change tax details", (d, now) => ({ doc: saveTaxProfile(d, input, now), value: null }), "Saved.")) onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="profile-form">
      <h4>{person.nickname}&apos;s tax and pension details</h4>
      <p className="field-note">Never enter a National Insurance number or tax reference. The app doesn&apos;t need them.</p>
      {error && <p className="form-error" role="alert" data-testid="profile-error">{error}</p>}
      <Box v={v} name="birthMonth" label="Month and year of birth" kind="month" note="For State Pension age and when pensions can be used." testId={t} />
      <Pick v={v} name="region" label="Pays income tax in" options={labels(REGION_LABELS)} testId={t} />
      <Box v={v} name="statePensionWeekly" label="State Pension a week, in today's money (£, optional)" kind="amount" note="From your own forecast: search for “check your State Pension forecast” on GOV.UK. Don't assume the full amount." testId={t} />
      <Box v={v} name="statePensionFrom" label="State Pension starts (optional)" kind="date" note="Leave blank to use the official date for your age." testId={t} />
      <details>
        <summary>Other income, other pensions and allowances</summary>
        <Box v={v} name="otherIncome" label="Other taxable income a year (£)" kind="amount" note="Such as rent after costs. Leave out savings interest and dividends: they have their own rules, which aren't worked out here." testId={t} />
        <Box v={v} name="taxAdjustment" label="Correction to this year's tax (£)" kind="amount" note="Only if HMRC or an adviser gave you a different figure." testId={t} />
        {v.f("taxAdjustment").trim() !== "" && <Pick v={v} name="adjustWay" label="The correction means" options={[["more", "More tax to pay"], ["less", "Less tax to pay"]]} testId={t} />}
        <Box v={v} name="otherPensionInput" label="Paid into other pensions this tax year, with tax relief (£)" kind="amount" testId={t} />
        <Box v={v} name="dbInput" label="Pension input amount of a final salary or career average pension (£)" kind="amount" note="Ask the scheme. It isn't what you pay in." testId={t} />
        {before.map((y) => <Box key={y} v={v} name={y} label={`Unused annual allowance from ${y} (£)`} kind="amount" testId={t} />)}
        <Tick v={v} name="flexibleAccess" label="Has already taken taxable money flexibly from a pension" note="If so, much less can be paid in each year." testId={t} />
        <Box v={v} name="lumpSumUsed" label="Tax-free lump sums already taken from pensions (£)" kind="amount" testId={t} />
      </details>
      <div className="button-row">
        <button type="submit" className="button" data-testid="profile-save">Save</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

/** How one person's pay becomes take-home pay, line by line. */
function Breakdown({ pay }: { pay: PersonPay }) {
  const { year, jobs, allowance } = pay;
  const rows: [string, number][] = [
    ["Salary and bonus", jobs.reduce((n, j) => n + j.pay.gross, 0)],
    ["Given up by salary sacrifice", -jobs.reduce((n, j) => n + j.pay.sacrifice, 0)],
    ["Pension contribution before tax", -jobs.reduce((n, j) => n + j.pay.netPayContribution, 0)],
    ["Income tax on pay", -year.payTax],
    ["National Insurance", -year.ni],
    ["Student loans", -year.studentLoan],
    ["Pension contribution after tax", -jobs.reduce((n, j) => n + j.pay.reliefNet, 0)],
    ["Other deductions", -jobs.reduce((n, j) => n + j.pay.deductions, 0)],
  ];
  return (
    <details data-testid="pay-breakdown">
      <summary>How it&apos;s worked out</summary>
      <div className="table-wrap">
        <table className="table table-compact">
          <thead>
            <tr><th scope="col">A full year</th><th scope="col" className="num">Amount</th></tr>
          </thead>
          <tbody>
            {rows.filter(([, n], i) => i === 0 || n !== 0).map(([label, n]) => (
              <tr key={label}><th scope="row">{label}</th><td className="num">{gbp(n)}</td></tr>
            ))}
            <tr><th scope="row">Take-home pay</th><td className="num"><strong>{gbp(year.takeHome)}</strong></td></tr>
          </tbody>
        </table>
      </div>
      <p className="field-note">
        Tax-free allowance: {gbp(year.incomeTax.allowance)}.{" "}
        {year.incomeTax.bands.filter((b) => b.amount > 0).map((b) => `${b.name}: ${gbp(b.amount)} at ${b.rate / 10_000}% is ${gbp(b.tax)}`).join(". ")}
        {year.incomeTax.bands.some((b) => b.amount > 0) && "."}
        {year.otherTax !== 0 && ` ${gbp(year.otherTax)} of the tax is on other income, so it isn't taken from pay.`}
      </p>
      <p className="field-note" data-testid="allowance-line">
        Paid into pensions: {gbp(allowance.input)}. The allowance is {gbp(allowance.flexibleLimit ?? allowance.allowance)}
        {allowance.flexibleLimit !== null ? ", because money has been taken flexibly from a pension" : allowance.allowance < allowance.standard ? ", lowered because income is high" : ""}
        {allowance.broughtForward > 0 && `, with ${gbp(allowance.broughtForward)} brought forward from earlier years`}. {allowance.status === "over" ? `It's over by ${gbp(allowance.excess)}.` : `${gbp(allowance.left)} more could go in this year.`}
      </p>
    </details>
  );
}

function PersonCard({ doc, person, start, run, series }: { doc: WorkspaceDocument; person: Person; start: number; run: Run; series: ReturnType<typeof useFlow>["series"] }) {
  const [form, setForm] = useState<"profile" | "add" | Id<"job"> | null>(null);
  const jobs = doc.jobs.filter((j) => j.personId === person.id);
  const profile = profileOf(doc, person.id);
  let pay: PersonPay | null = null;
  let problem: string | null = null;
  try {
    if (jobs.length > 0) pay = personPay(doc, person.id, start, { series });
  } catch (e) {
    problem = messageOf(e);
  }
  const from = statePensionStart(profile);
  return (
    <article className="card" data-testid="pay-person">
      <h3>{person.nickname}</h3>
      {pay && (
        <div className="totals-grid">
          <Tile label="Take-home pay a year" value={gbp(pay.year.takeHome)} note={`About ${gbp(Math.round(pay.year.takeHome / 12))} a month`} testId="pay-take-home" />
          <Tile label="Income tax on pay" value={gbp(pay.year.payTax)} testId="pay-tax" />
          <Tile label="National Insurance" value={gbp(pay.year.ni)} testId="pay-ni" />
          <Tile label="Into pensions a year" value={gbp(pay.year.pensionAdded)} note="Yours, your employer's and tax relief" testId="pay-pension" />
        </div>
      )}
      {problem && <p className="form-error" data-testid="pay-problem">{problem}</p>}
      {pay && <Notes items={pay.warnings} testId="pay-warnings" />}
      {jobs.length === 0 ? (
        <p className="muted">No job recorded.</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-compact" data-testid="pay-jobs">
            <thead>
              <tr>
                <th scope="col">Job</th>
                <th scope="col" className="num">Before tax a year</th>
                <th scope="col" className="num">Reaches your bank</th>
                <th scope="col" className="num">Usually arrives</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const e = pay?.jobs.find((x) => x.pay.job.id === j.id);
                return (
                  <tr key={j.id} data-testid="pay-job">
                    <th scope="row">
                      {j.name}
                      <div className="field-note">
                        {j.pension.method === "none" ? "No workplace pension" : `${PENSION_METHOD_LABELS[j.pension.method]}: you ${j.pension.employeePercent}%, employer ${j.pension.employerPercent}%`}
                        {j.deadline && `. Deadline for changes: ${formatDate(j.deadline)}`}
                      </div>
                    </th>
                    <td className="num">{gbp(j.annualSalary + j.bonus)}{j.bonus > 0 && <div className="field-note">with {gbp(j.bonus)} bonus</div>}</td>
                    <td className="num" data-testid="pay-day">{e ? gbp(e.payDay) : "—"}<div className="field-note">{PAY_FREQUENCY_LABELS[j.frequency].toLowerCase()}{e?.bonusExtra != null && `, and ${gbp(e.bonusExtra)} more with the bonus`}</div></td>
                    <td className="num">{e?.actual ? gbp(e.actual.amount) : "—"}{e?.actual && <div className="field-note">{e.actual.source === "yours" ? "your figure" : "in your statements"}</div>}</td>
                    <td>
                      <div className="button-row">
                        <button type="button" className="button button-secondary" onClick={() => setForm(form === j.id ? null : j.id)} data-testid="job-edit" aria-label={`Edit ${j.name}`}>Edit</button>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => {
                            if (window.confirm(`Remove "${j.name}"? Scenarios that change it stay, and say it has gone. You can undo this.`)) run("Remove job", (d, now) => ({ doc: removeJob(d, j.id, now), value: null }), "Removed.");
                          }}
                          data-testid="job-remove"
                          aria-label={`Remove ${j.name}`}
                        >
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pay && <Breakdown pay={pay} />}
      <p className="field-note" data-testid="profile-summary">
        {REGION_LABELS[profile.region]}. {profile.birthMonth === null ? "Month of birth not entered" : `Born ${MONTHS[Number(profile.birthMonth.slice(5)) - 1]} ${profile.birthMonth.slice(0, 4)}`}
        {from && `. State Pension from ${formatDate(from)}`}
        {profile.statePensionWeekly !== null ? `: ${gbp(profile.statePensionWeekly)} a week` : profile.birthMonth ? ", amount not entered" : ""}.
      </p>
      <div className="button-row">
        <button type="button" className="button button-secondary" onClick={() => setForm(form === "add" ? null : "add")} data-testid="job-add">Add a job</button>
        <button type="button" className="button button-secondary" onClick={() => setForm(form === "profile" ? null : "profile")} data-testid="profile-edit">Tax and pension details</button>
      </div>
      {form === "profile" && <ProfileForm doc={doc} person={person} run={run} onDone={() => setForm(null)} />}
      {form !== null && form !== "profile" && (form === "add" || jobs.some((j) => j.id === form)) && (
        <JobForm key={form} doc={doc} job={jobs.find((j) => j.id === form) ?? null} person={person} run={run} onDone={() => setForm(null)} />
      )}
    </article>
  );
}

/** §11.3: each adult's pay after tax, National Insurance, loans and pension contributions. */
export function PayTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const { series } = useFlow(doc);
  const now = taxYearStart(today());
  const earliest = startOfLabel(BUILT_IN_YEARS[0]?.year ?? taxYearLabel(now));
  const latest = Math.max(now + 1, ...knownYears(doc).map((y) => startOfLabel(y.year)));
  const [start, setStart] = useState(now);
  const people = workers(doc);
  let total: number | null = 0;
  for (const p of people) {
    if (!doc.jobs.some((j) => j.personId === p.id)) continue;
    try {
      total += personPay(doc, p.id, start).year.takeHome;
    } catch {
      total = null;
      break;
    }
  }
  return (
    <section aria-labelledby="pay-heading">
      <h2 id="pay-heading">Pay and tax</h2>
      <p>What each person&apos;s pay comes to for a whole year on the same terms, and what reaches the bank. Each person&apos;s tax is worked out on its own.</p>
      <Feedback message={message} error={error} testId="pay" />
      {people.length === 0 ? (
        <p className="callout" data-testid="pay-no-people">Add the adults in your household in <Link href="/accounts/#people">Statements &amp; accounts → People</Link> first.</p>
      ) : (
        <>
          <div className="toolbar">
            <label className="inline-select">
              Tax year{" "}
              <select value={start} onChange={(e) => setStart(Number(e.target.value))} data-testid="pay-year">
                {Array.from({ length: latest - earliest + 1 }, (_, i) => earliest + i).map((y) => <option key={y} value={y}>{taxYearLabel(y)}{y === now ? " (now)" : ""}</option>)}
              </select>
            </label>
          </div>
          {doc.jobs.length > 1 && total !== null && <p className="stat-line" data-testid="pay-household">Everyone&apos;s take-home pay together: <strong className="num">{gbp(total)}</strong> a year.</p>}
          {people.map((p) => <PersonCard key={p.id} doc={doc} person={p} start={start} run={run} series={series} />)}
          <details>
            <summary>What these estimates leave out</summary>
            <ul>
              <li>Tax on savings interest, dividends and capital gains.</li>
              <li>Marriage Allowance, Blind Person&apos;s Allowance, and the High Income Child Benefit Charge.</li>
              <li>Emergency and other unusual tax codes. Your payslip follows your tax code, so it can differ in any one month.</li>
              <li>Directors&apos; National Insurance, self-employment, and maternity, sick and holiday pay.</li>
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
