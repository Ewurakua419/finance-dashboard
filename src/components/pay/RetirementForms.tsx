"use client";

import { useState, type FormEvent } from "react";
import type { LocalDate } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import { DRAW_LABELS, saveRetirementPlan, TAX_FREE_LABELS, TEST_DEFAULTS, type RetirementInput } from "@/lib/retirement";
import { addPensionIncome, normalAccessDate, PENSION_INCOME_LABELS, profileOf, savePensionPot, statePensionStart, updatePensionIncome, type PensionIncomeInput } from "@/lib/tax";
import type { Asset, DrawSource, PensionIncome, PensionIncomeKind, TaxFreeChoice, WorkspaceDocument } from "@/lib/workspace/schema";
import { formatDate } from "@/components/common/format";
import { amountOrNull, currencyChoices, dateOrNull, inflationOf, PriceFields, priceStateOf, today, toInput, type PriceState, type Run } from "@/components/plans/common";
import { Box, messageOf, personOptions, Pick, Tick, useValues, wholeNumber, workers } from "./fields";

const ORDERS: readonly (readonly DrawSource[])[] = [
  ["cash", "investments", "pensions"],
  ["cash", "pensions", "investments"],
  ["investments", "cash", "pensions"],
  ["investments", "pensions", "cash"],
  ["pensions", "cash", "investments"],
  ["pensions", "investments", "cash"],
];

export function PlanForm({ doc, run, onDone }: { doc: WorkspaceDocument; run: Run; onDone: () => void }) {
  const plan = doc.retirement;
  const people = workers(doc);
  const home = doc.household.reportingCurrency;
  const v = useValues({
    untilAge: String(plan?.untilAge ?? 95),
    livingBasis: plan?.livingBasis ?? "entered",
    essentialCosts: plan?.essentialCosts == null ? "" : toInput(plan.essentialCosts, plan.livingCurrency),
    flexibleCosts: plan?.flexibleCosts ? toInput(plan.flexibleCosts, plan.livingCurrency) : "",
    livingCurrency: plan?.livingCurrency ?? home,
    cashReturn: plan?.cashReturn ?? "",
    investmentReturn: plan?.investmentReturn ?? "",
    pensionReturn: plan?.pensionReturn ?? "",
    payGrowth: plan?.payGrowth ?? "",
    drawOrder: (plan?.drawOrder ?? ORDERS[0] ?? []).join(","),
    cashBuffer: plan?.cashBuffer ? toInput(plan.cashBuffer, home) : "",
    taxFree: plan?.taxFree ?? "each",
    bandsGrowFrom: String(plan?.bandsGrowFrom ?? 2031),
    survivorCostsPercent: String(plan?.survivorCostsPercent ?? TEST_DEFAULTS.survivorCostsPercent),
    poorReturn: plan?.poorReturn ?? TEST_DEFAULTS.poorReturn,
    poorYears: String(plan?.poorYears ?? TEST_DEFAULTS.poorYears),
    extraInflation: plan?.extraInflation ?? TEST_DEFAULTS.extraInflation,
    ...Object.fromEntries(
      people.flatMap((p) => {
        const was = plan?.people.find((x) => x.personId === p.id);
        return [
          [`in-${p.id}`, plan ? (was ? "yes" : "") : "yes"],
          [`ends-${p.id}`, was?.workEnds ?? ""],
          [`part-${p.id}`, was?.reducedFrom ?? ""],
          [`share-${p.id}`, was?.reducedFrom ? String(was.reducedPercent) : ""],
        ];
      }),
    ),
  });
  const [error, setError] = useState<string | null>(null);
  const t = "plan";

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const currency = v.f("livingCurrency");
      const entered = v.f("livingBasis") === "entered";
      const input: RetirementInput = {
        people: people.filter((p) => v.f(`in-${p.id}`) === "yes").map((p) => {
          const reducedFrom = dateOrNull(v.f(`part-${p.id}`));
          return { personId: p.id, workEnds: v.f(`ends-${p.id}`) as LocalDate, reducedFrom, reducedPercent: reducedFrom ? wholeNumber(v.f(`share-${p.id}`), `${p.nickname}'s part-time pay`) : 100 };
        }),
        untilAge: wholeNumber(v.f("untilAge"), "the age to follow the plan to"),
        livingBasis: entered ? "entered" : "plan",
        essentialCosts: entered ? (amountOrNull(v.f("essentialCosts"), currency, "the essential costs") ?? 0) : null,
        flexibleCosts: entered ? (amountOrNull(v.f("flexibleCosts"), currency, "the flexible costs") ?? 0) : null,
        livingCurrency: currency as RetirementInput["livingCurrency"],
        cashReturn: v.f("cashReturn"),
        investmentReturn: v.f("investmentReturn"),
        pensionReturn: v.f("pensionReturn"),
        payGrowth: v.f("payGrowth"),
        drawOrder: v.f("drawOrder").split(",") as DrawSource[],
        cashBuffer: amountOrNull(v.f("cashBuffer"), home, "the cash to keep back") ?? 0,
        taxFree: v.f("taxFree") as TaxFreeChoice,
        bandsGrowFrom: wholeNumber(v.f("bandsGrowFrom"), "the year tax limits start to rise"),
        survivorCostsPercent: wholeNumber(v.f("survivorCostsPercent"), "one person's share of costs"),
        poorReturn: v.f("poorReturn"),
        poorYears: wholeNumber(v.f("poorYears"), "how many poor years"),
        extraInflation: v.f("extraInflation"),
      };
      if (run("Change retirement plan", (d, now) => ({ doc: saveRetirementPlan(d, input, now), value: null }), "Saved.")) onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate data-testid="plan-form">
      <h3>{plan ? "Change your retirement plan" : "Set up your retirement plan"}</h3>
      {error && <p className="form-error" role="alert" data-testid="plan-error">{error}</p>}
      {people.map((p) => (
        <fieldset className="field" key={p.id}>
          <legend>{p.nickname}</legend>
          <Tick v={v} name={`in-${p.id}`} label="Include in the plan" testId={t} />
          {v.f(`in-${p.id}`) === "yes" && (
            <>
              <Box v={v} name={`ends-${p.id}`} label="Stops work on" kind="date" note="The first day without work. If they've already stopped, use the date they did." testId={t} />
              <Box v={v} name={`part-${p.id}`} label="Works part-time before that, from (optional)" kind="date" testId={t} />
              {v.f(`part-${p.id}`) !== "" && <Box v={v} name={`share-${p.id}`} label="Part-time pay (% of full pay)" kind="short" testId={t} />}
            </>
          )}
        </fieldset>
      ))}
      <Box v={v} name="untilAge" label="Follow the plan until the youngest person is" kind="short" note="Choose an older age than you expect to reach, so the money doesn't run out first." testId={t} />
      <fieldset className="field">
        <legend>Living costs once everyone has stopped work</legend>
        <Pick v={v} name="livingBasis" label="Use" options={[["entered", "My own yearly figure"], ["plan", "What my plan spends now, rising with prices"]]} testId={t} />
        {v.f("livingBasis") === "entered" && (
          <>
            <Pick v={v} name="livingCurrency" label="Currency" options={currencyChoices(doc, v.f("livingCurrency")).map((c) => [c, c] as const)} testId={t} />
            <Box v={v} name="essentialCosts" label={`Essential costs a year, in today's money (${v.f("livingCurrency")})`} kind="amount" note="Food, bills, council tax, insurance. Leave out your mortgage, loans and goals: they're added from your plan." testId={t} />
            <Box v={v} name="flexibleCosts" label={`Everything else a year, in today's money (${v.f("livingCurrency")})`} kind="amount" note="Holidays, hobbies, gifts." testId={t} />
          </>
        )}
      </fieldset>
      <fieldset className="field">
        <legend>Your assumptions (% a year, after charges)</legend>
        <Box v={v} name="cashReturn" label="Interest on cash" kind="short" testId={t} />
        <Box v={v} name="investmentReturn" label="Return on investments" kind="short" note="Returns aren't certain and can be negative." testId={t} />
        <Box v={v} name="pensionReturn" label="Return on pensions" kind="short" testId={t} />
        <Box v={v} name="payGrowth" label="Pay rises by" kind="short" testId={t} />
      </fieldset>
      <fieldset className="field">
        <legend>Using your savings</legend>
        <Pick v={v} name="drawOrder" label="When income isn't enough, take money from" options={ORDERS.map((o) => [o.join(","), o.map((x, i) => (i === 0 ? DRAW_LABELS[x] : DRAW_LABELS[x].toLowerCase())).join(", then ")] as const)} testId={t} />
        <Box v={v} name="cashBuffer" label={`Cash to keep back, in today's money (${home}, optional)`} kind="amount" note="Used only when nothing else is left." testId={t} />
        <Pick v={v} name="taxFree" label="Take the tax-free part of pensions" options={Object.entries(TAX_FREE_LABELS)} testId={t} />
      </fieldset>
      <details>
        <summary>Tests and tax limits</summary>
        <p className="field-note">These start from made-up figures to test the plan with. They aren&apos;t forecasts.</p>
        <Box v={v} name="poorReturn" label="Return on investments and pensions in a poor year (%)" kind="short" testId={t} />
        <Box v={v} name="poorYears" label="Poor years in a row" kind="short" testId={t} />
        <Box v={v} name="extraInflation" label="Higher inflation adds (points a year)" kind="short" testId={t} />
        <Box v={v} name="survivorCostsPercent" label="One person alone spends (% of both of you)" kind="short" testId={t} />
        <Box v={v} name="bandsGrowFrom" label="Tax limits rise with prices from April" kind="short" note="They're frozen by law until April 2031." testId={t} />
      </details>
      <div className="button-row">
        <button type="submit" className="button" data-testid="plan-save">Save</button>
        {plan && <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>}
      </div>
    </form>
  );
}

export function PotForm({ doc, asset, run, onDone }: { doc: WorkspaceDocument; asset: Asset; run: Run; onDone: () => void }) {
  const pot = doc.pensionPots.find((p) => p.assetId === asset.id);
  const [firstOwner] = asset.ownerIds;
  const v = useValues({ personId: pot?.personId ?? firstOwner ?? workers(doc)[0]?.id ?? "", accessDate: pot?.accessDate ?? "", taxFreePercent: pot?.taxFreePercent ?? "25" });
  const [error, setError] = useState<string | null>(null);
  const t = "pot";
  const born = profileOf(doc, v.f("personId") as Id<"person">).birthMonth;

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const input = { assetId: asset.id, personId: v.f("personId") as Id<"person">, accessDate: dateOrNull(v.f("accessDate")), taxFreePercent: v.f("taxFreePercent") };
      if (run("Change pension details", (d, now) => ({ doc: savePensionPot(d, input, now), value: null }), "Saved.")) onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <form className="card" onSubmit={submit} noValidate data-testid="pot-form">
      <h4>{asset.nickname}</h4>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Pick v={v} name="personId" label="Whose pension it is" options={personOptions(doc)} testId={t} />
      <Box v={v} name="accessDate" label="Can be used from (optional)" kind="date" note={born ? `Leave blank to use ${formatDate(normalAccessDate(born))}, from the normal minimum pension age.` : "Add their month of birth in Pay and tax, or enter the scheme's date."} testId={t} />
      <Box v={v} name="taxFreePercent" label="Tax-free part (%)" kind="short" note="25% for most pensions." testId={t} />
      <div className="button-row">
        <button type="submit" className="button" data-testid="pot-save">Save</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function PensionIncomeForm({ doc, income, run, onDone }: { doc: WorkspaceDocument; income: PensionIncome | null; run: Run; onDone: () => void }) {
  const first = workers(doc)[0];
  const v = useValues({
    personId: income?.personId ?? first?.id ?? "",
    kind: income?.kind ?? "defined-benefit",
    name: income?.name ?? "",
    currency: income?.currency ?? "GBP",
    annualAmount: income ? toInput(income.annualAmount, income.currency) : "",
    lumpSum: income?.lumpSum ? toInput(income.lumpSum, income.currency) : "",
    from: income?.from ?? "",
    until: income?.until ?? "",
    taxable: (income?.taxable ?? true) ? "yes" : "",
    survivorPercent: income?.survivorPercent ?? "0",
    assetId: income?.assetId ?? "",
    note: income?.note ?? "",
  });
  const [price, setPrice] = useState<PriceState>(() => priceStateOf(income, today()));
  const [error, setError] = useState<string | null>(null);
  const t = "income";
  const pensions = doc.assets.filter((a) => a.type === "pension" && a.status === "active");
  const state = first ? statePensionStart(profileOf(doc, v.f("personId") as Id<"person">)) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const currency = v.f("currency");
      const priceDate = dateOrNull(price.priceDate);
      if (!priceDate) throw new Error("Enter the date of the figure.");
      const from = dateOrNull(v.f("from"));
      if (!from) throw new Error("Enter the date it starts.");
      const input: PensionIncomeInput = {
        personId: v.f("personId") as Id<"person">,
        kind: v.f("kind") as PensionIncomeKind,
        name: v.f("name"),
        currency: currency as PensionIncomeInput["currency"],
        annualAmount: amountOrNull(v.f("annualAmount"), currency, "the yearly amount") ?? 0,
        lumpSum: amountOrNull(v.f("lumpSum"), currency, "the lump sum") ?? 0,
        priceBasis: price.basis,
        priceDate,
        inflation: inflationOf(price),
        from,
        until: dateOrNull(v.f("until")),
        taxable: v.f("taxable") === "yes",
        survivorPercent: v.f("survivorPercent"),
        assetId: (v.f("assetId") || null) as Id<"asset"> | null,
        note: v.f("note"),
      };
      const ok = income
        ? run("Change pension income", (d, now) => ({ doc: updatePensionIncome(d, income.id, input, now), value: null }), "Saved.")
        : run("Add pension income", (d, now) => ({ doc: addPensionIncome(d, input, now).doc, value: null }), "Added.");
      if (ok) onDone();
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <form className="card" onSubmit={submit} noValidate data-testid="income-form">
      <h4>{income ? `Edit "${income.name}"` : "Add a pension that pays an income"}</h4>
      <p className="field-note">For final salary and career average pensions, annuities and pensions from other countries. The State Pension is in Pay and tax → Tax and pension details{state && ` and starts on ${formatDate(state)}`}.</p>
      {error && <p className="form-error" role="alert" data-testid="income-error">{error}</p>}
      <Box v={v} name="name" label="Pension" testId={t} />
      <Pick v={v} name="kind" label="Kind" options={Object.entries(PENSION_INCOME_LABELS)} testId={t} />
      <Pick v={v} name="personId" label="Whose it is" options={personOptions(doc)} testId={t} />
      <Pick v={v} name="currency" label="Currency" options={currencyChoices(doc, v.f("currency")).map((c) => [c, c] as const)} testId={t} />
      <Box v={v} name="annualAmount" label={`Pays a year, before tax (${v.f("currency")})`} kind="amount" note="From your latest statement, at the age you'll take it." testId={t} />
      <PriceFields value={price} onChange={setPrice} settings={doc.planning} testId="income-price" />
      <Box v={v} name="from" label="Starts on" kind="date" testId={t} />
      <Box v={v} name="until" label="Ends on (optional)" kind="date" note="Leave blank if it's paid for life." testId={t} />
      <Box v={v} name="lumpSum" label={`Tax-free lump sum when it starts (${v.f("currency")}, optional)`} kind="amount" testId={t} />
      <Box v={v} name="survivorPercent" label="Share that carries on to a partner (%)" kind="short" note="Often 50%. Check the scheme's rules." testId={t} />
      <Tick v={v} name="taxable" label="Taxed as income in the UK" testId={t} />
      <Pick v={v} name="assetId" label="The same pension in Assets & debts (optional)" options={[["", "Not recorded there"], ...pensions.map((a) => [a.id as string, a.nickname] as const)]} note="Linked, it's counted once: as this income, not as a pot." testId={t} />
      <Box v={v} name="note" label="Note (optional)" max={200} testId={t} />
      <div className="button-row">
        <button type="submit" className="button" data-testid="income-save">{income ? "Save" : "Add"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
