"use client";

import { useState, type FormEvent } from "react";
import { isLocalDate, type LocalDate } from "@/lib/dates";
import {
  ACCESS_LABELS,
  addAsset,
  addDebt,
  addPropertyWithMortgages,
  ASSET_CLASS_LABELS,
  ASSET_TYPE_LABELS,
  DEBT_TYPE_LABELS,
  defaultAccess,
  updateAsset,
  updateDebt,
  VALUATION_SOURCE_LABELS,
  type AssetInput,
  type DebtInput,
  type DebtTermsInput,
  type ValueInput,
} from "@/lib/holdings";
import type { Access, AssetClass, AssetType, Asset, DebtType, Liability, ValuationSource, WorkspaceDocument } from "@/lib/workspace/schema";
import { amountOrNull, Options, today, toInput, type Change } from "./common";

type Run = (label: string | null, change: Change, done: string) => boolean;
const dateOrNull = (s: string): LocalDate | null => (isLocalDate(s) ? (s as LocalDate) : null);

function Owners({ doc, value, onChange, testId }: { doc: WorkspaceDocument; value: string[]; onChange: (v: string[]) => void; testId: string }) {
  if (doc.persons.length === 0) return <p className="field-note">Add people under Statements &amp; accounts → People to record owners. Until then it belongs to the household.</p>;
  return (
    <fieldset className="radio-row radio-column" data-testid={testId}>
      <legend>Owners</legend>
      {doc.persons.map((p) => (
        <label key={p.id} className="checkbox">
          <input type="checkbox" checked={value.includes(p.id)} onChange={(e) => onChange(e.target.checked ? [...value, p.id] : value.filter((x) => x !== p.id))} /> {p.nickname}
        </label>
      ))}
    </fieldset>
  );
}

function Field({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="field">
      <label>
        {label}
        {children}
      </label>
      {note && <p className="field-note">{note}</p>}
    </div>
  );
}

/** Add or edit an asset (§9.1). The split by kind of investment is optional. */
export function AssetForm({ doc, asset, run, onDone, defaultType }: { doc: WorkspaceDocument; asset: Asset | null; run: Run; onDone: () => void; defaultType?: AssetType }) {
  const currency = doc.household.reportingCurrency;
  const [type, setType] = useState<AssetType>(asset?.type ?? defaultType ?? "easy-access");
  const [nickname, setNickname] = useState(asset?.nickname ?? "");
  const [provider, setProvider] = useState(asset?.provider ?? "");
  const [cur, setCur] = useState<string>(asset?.currency ?? currency);
  const [owners, setOwners] = useState<string[]>([...(asset?.ownerIds ?? [])]);
  const [access, setAccess] = useState<Access>(asset?.access ?? defaultAccess(type));
  const [accessNote, setAccessNote] = useState(asset?.accessNote ?? "");
  const [closed, setClosed] = useState(asset?.status === "closed");
  const [openedOn, setOpened] = useState<string>(asset?.openedOn ?? "");
  const [closedOn, setClosedOn] = useState<string>(asset?.closedOn ?? "");
  const [inHousehold, setIn] = useState(asset?.inHousehold ?? true);
  const [noMortgage, setNoMortgage] = useState(asset?.noMortgage ?? false);
  const [split, setSplit] = useState<Record<string, string>>(Object.fromEntries((asset?.allocation ?? []).map((s) => [s.assetClass, String(s.percent)])));
  const [value, setValue] = useState("");
  const [valueDate, setValueDate] = useState<string>(today());
  const [source, setSource] = useState<ValuationSource>("owner");
  const [error, setError] = useState<string | null>(null);
  const investment = type === "stocks-isa" || type === "general-investment" || type === "funds-shares-bonds" || type === "pension" || type === "lifetime-isa";
  const total = Object.values(split).reduce((n, v) => n + (Number(v) || 0), 0);

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const input: AssetInput = {
        type,
        nickname,
        provider,
        currency: cur.trim().toUpperCase(),
        ownerIds: owners as never,
        accountId: asset?.accountId ?? null,
        inHousehold,
        status: closed ? "closed" : "active",
        openedOn: dateOrNull(openedOn),
        closedOn: closed ? dateOrNull(closedOn) : null,
        access,
        accessNote,
        allocation: investment ? (Object.entries(split).filter(([, v]) => v.trim() !== "").map(([k, v]) => ({ assetClass: k as AssetClass, percent: Number(v) }))) : [],
        noMortgage: type === "property" && noMortgage,
      };
      const amount = asset ? null : amountOrNull(value, input.currency, "the value");
      const first: ValueInput | null = amount === null ? null : { date: (dateOrNull(valueDate) ?? today()), amount, source, note: "" };
      const ok = asset
        ? run("Edit an asset", (d, now) => ({ doc: updateAsset(d, asset.id, input, now), value: null }), `${nickname.trim()} saved.`)
        : run("Add an asset", (d, now) => ({ doc: addAsset(d, input, first, now).doc, value: null }), `${nickname.trim()} added.`);
      if (ok) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="form card" onSubmit={submit} noValidate data-testid="asset-form">
      <h3>{asset ? `Edit ${asset.nickname}` : "Add an asset"}</h3>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Field label="What kind">
        <select value={type} onChange={(e) => { const t = e.target.value as AssetType; setType(t); if (!asset) setAccess(defaultAccess(t)); }} data-testid="asset-type">
          <Options labels={ASSET_TYPE_LABELS} />
        </select>
      </Field>
      <Field label="Name"><input value={nickname} maxLength={80} onChange={(e) => setNickname(e.target.value)} data-testid="asset-name" /></Field>
      <Field label="Provider (optional)"><input value={provider} maxLength={80} onChange={(e) => setProvider(e.target.value)} data-testid="asset-provider" /></Field>
      <Field label="Currency"><input value={cur} maxLength={3} className="input-short" onChange={(e) => setCur(e.target.value)} disabled={asset?.accountId !== null && asset !== null} data-testid="asset-currency" /></Field>
      <Owners doc={doc} value={owners} onChange={setOwners} testId="asset-owners" />
      <Field label="How soon can it be used" note="Only money you can use now counts as accessible cash.">
        <select value={access} onChange={(e) => setAccess(e.target.value as Access)} data-testid="asset-access">
          <Options labels={ACCESS_LABELS} />
        </select>
      </Field>
      <Field label="Access note (optional)"><input value={accessNote} maxLength={200} onChange={(e) => setAccessNote(e.target.value)} placeholder="e.g. 95 days' notice" data-testid="asset-access-note" /></Field>
      {type === "property" && (
        <label className="checkbox">
          <input type="checkbox" checked={noMortgage} onChange={(e) => setNoMortgage(e.target.checked)} data-testid="asset-no-mortgage" /> There is no mortgage on this property
        </label>
      )}
      {investment && (
        <fieldset data-testid="asset-split">
          <legend>Split by kind (optional, whole %)</legend>
          <div className="toolbar">
            {(Object.entries(ASSET_CLASS_LABELS) as [AssetClass, string][]).map(([k, l]) => (
              <label key={k} className="inline-select">
                {l} <input type="number" min={0} max={100} className="input-short" value={split[k] ?? ""} onChange={(e) => setSplit({ ...split, [k]: e.target.value })} data-testid={`split-${k}`} />
              </label>
            ))}
          </div>
          {total > 0 && <p className="field-note">Total {total}%{total !== 100 ? " — it must add up to 100%" : ""}.</p>}
        </fieldset>
      )}
      <Field label="Opened (optional)"><input type="date" value={openedOn} onChange={(e) => setOpened(e.target.value)} /></Field>
      <label className="checkbox"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} data-testid="asset-closed" /> Closed</label>
      {closed && <Field label="Closed on"><input type="date" value={closedOn} onChange={(e) => setClosedOn(e.target.value)} /></Field>}
      <label className="checkbox"><input type="checkbox" checked={inHousehold} onChange={(e) => setIn(e.target.checked)} /> Count in the household&apos;s figures</label>
      {!asset && (
        <fieldset>
          <legend>Value (optional)</legend>
          <div className="toolbar">
            <label className="inline-select">Amount <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} data-testid="asset-value" /></label>
            <label className="inline-select">On <input type="date" value={valueDate} onChange={(e) => setValueDate(e.target.value)} data-testid="asset-value-date" /></label>
            <label className="inline-select">From <select value={source} onChange={(e) => setSource(e.target.value as ValuationSource)}><Options labels={VALUATION_SOURCE_LABELS} /></select></label>
          </div>
        </fieldset>
      )}
      <div className="button-row">
        <button type="submit" className="button" data-testid="asset-save">{asset ? "Save" : "Add asset"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

interface TermsDraft {
  readonly on: boolean;
  readonly repayment: DebtTermsInput["repayment"];
  readonly interestOnlyPart: string;
  readonly instalment: string;
  readonly paymentDay: string;
  readonly firstPaymentDate: string;
  readonly maturityDate: string;
  readonly interestMethod: DebtTermsInput["interestMethod"];
  readonly overpaymentAllowance: string;
  readonly earlyRepaymentCharge: string;
  readonly earlyRepaymentUntil: string;
}

function termsDraft(l: Liability | null, mortgage: boolean): TermsDraft {
  const t = l?.terms ?? null;
  return {
    on: t !== null || (l === null && mortgage),
    repayment: t?.repayment ?? "repayment",
    interestOnlyPart: toInput(t?.interestOnlyPart ?? null, l?.currency ?? "GBP"),
    instalment: toInput(t?.instalment ?? null, l?.currency ?? "GBP"),
    paymentDay: t?.paymentDay ? String(t.paymentDay) : "",
    firstPaymentDate: t?.firstPaymentDate ?? "",
    maturityDate: t?.maturityDate ?? "",
    interestMethod: t?.interestMethod ?? "unknown",
    overpaymentAllowance: t?.overpaymentAllowance ?? "",
    earlyRepaymentCharge: t?.earlyRepaymentCharge ?? "",
    earlyRepaymentUntil: t?.earlyRepaymentUntil ?? "",
  };
}

function termsInput(d: TermsDraft, currency: string, existing: Liability | null): DebtTermsInput | null {
  if (!d.on) return null;
  const day = d.paymentDay.trim() === "" ? null : Number(d.paymentDay);
  return {
    repayment: d.repayment,
    interestOnlyPart: d.repayment === "mixed" ? amountOrNull(d.interestOnlyPart, currency, "the interest-only part") : null,
    instalment: amountOrNull(d.instalment, currency, "the monthly payment"),
    paymentDay: day,
    firstPaymentDate: dateOrNull(d.firstPaymentDate),
    maturityDate: dateOrNull(d.maturityDate),
    interestMethod: d.interestMethod,
    overpaymentAllowance: d.overpaymentAllowance.trim() || null,
    earlyRepaymentCharge: d.earlyRepaymentCharge.trim() || null,
    earlyRepaymentUntil: dateOrNull(d.earlyRepaymentUntil),
    paymentSeriesId: existing?.terms?.paymentSeriesId ?? null,
  };
}

export function TermsFields({ draft, set, testId }: { draft: TermsDraft; set: (d: TermsDraft) => void; testId: string }) {
  const f = (k: keyof TermsDraft) => (e: { target: { value: string } }) => set({ ...draft, [k]: e.target.value });
  return (
    <fieldset data-testid={testId}>
      <legend>Loan terms</legend>
      <label className="checkbox"><input type="checkbox" checked={draft.on} onChange={(e) => set({ ...draft, on: e.target.checked })} data-testid={`${testId}-on`} /> Record the payment, end date and rates (needed for balance estimates and schedules)</label>
      {draft.on && (
        <div className="toolbar">
          <label className="inline-select">Repayment <select value={draft.repayment} onChange={f("repayment")} data-testid={`${testId}-repayment`}><option value="repayment">Repayment</option><option value="interest-only">Interest-only</option><option value="mixed">Part and part</option></select></label>
          {draft.repayment === "mixed" && <label className="inline-select">Interest-only part <input inputMode="decimal" value={draft.interestOnlyPart} onChange={f("interestOnlyPart")} /></label>}
          <label className="inline-select">Monthly payment <input inputMode="decimal" value={draft.instalment} onChange={f("instalment")} data-testid={`${testId}-instalment`} /></label>
          <label className="inline-select">Payment day <input type="number" min={1} max={31} className="input-short" value={draft.paymentDay} onChange={f("paymentDay")} data-testid={`${testId}-day`} /></label>
          <label className="inline-select">First payment <input type="date" value={draft.firstPaymentDate} onChange={f("firstPaymentDate")} /></label>
          <label className="inline-select">Ends <input type="date" value={draft.maturityDate} onChange={f("maturityDate")} data-testid={`${testId}-end`} /></label>
          <label className="inline-select">Interest <select value={draft.interestMethod} onChange={f("interestMethod")} data-testid={`${testId}-method`}><option value="unknown">Not known (rate ÷ 12)</option><option value="monthly">Monthly (rate ÷ 12)</option><option value="daily">Daily</option></select></label>
          <label className="inline-select">Overpayment allowance % a year <input className="input-short" value={draft.overpaymentAllowance} onChange={f("overpaymentAllowance")} /></label>
          <label className="inline-select">Early repayment charge % <input className="input-short" value={draft.earlyRepaymentCharge} onChange={f("earlyRepaymentCharge")} /></label>
          <label className="inline-select">Charge until <input type="date" value={draft.earlyRepaymentUntil} onChange={f("earlyRepaymentUntil")} /></label>
        </div>
      )}
    </fieldset>
  );
}

/** Add or edit a debt (§9.2, §10.1). Rates and loan changes are on the Mortgages & loans tab. */
export function DebtForm({ doc, debt, run, onDone }: { doc: WorkspaceDocument; debt: Liability | null; run: Run; onDone: () => void }) {
  const currency = doc.household.reportingCurrency;
  const [type, setType] = useState<DebtType>(debt?.type ?? "personal-loan");
  const [nickname, setNickname] = useState(debt?.nickname ?? "");
  const [provider, setProvider] = useState(debt?.provider ?? "");
  const [cur, setCur] = useState<string>(debt?.currency ?? currency);
  const [owners, setOwners] = useState<string[]>([...(debt?.ownerIds ?? [])]);
  const [closed, setClosed] = useState(debt?.status === "closed");
  const [closedOn, setClosedOn] = useState<string>(debt?.closedOn ?? "");
  const [inHousehold, setIn] = useState(debt?.inHousehold ?? true);
  const [propertyId, setPropertyId] = useState<string>(debt?.propertyId ?? "");
  const [terms, setTerms] = useState<TermsDraft>(termsDraft(debt, false));
  const [balance, setBalance] = useState("");
  const [balanceDate, setBalanceDate] = useState<string>(today());
  const [source, setSource] = useState<ValuationSource>("lender");
  const [error, setError] = useState<string | null>(null);
  const properties = doc.assets.filter((a) => a.type === "property" && !a.noMortgage);

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const c = cur.trim().toUpperCase();
      const input: DebtInput = { type, nickname, provider, currency: c, ownerIds: owners as never, accountId: debt?.accountId ?? null, inHousehold, status: closed ? "closed" : "active", openedOn: debt?.openedOn ?? null, closedOn: closed ? dateOrNull(closedOn) : null, propertyId: (propertyId || null) as never, terms: termsInput(terms, c, debt) };
      const amount = debt ? null : amountOrNull(balance, c, "the balance");
      const first: ValueInput | null = amount === null ? null : { date: dateOrNull(balanceDate) ?? today(), amount, source, note: "" };
      const ok = debt
        ? run("Edit a debt", (d, now) => ({ doc: updateDebt(d, debt.id, input, now), value: null }), `${nickname.trim()} saved.`)
        : run("Add a debt", (d, now) => ({ doc: addDebt(d, input, first, now).doc, value: null }), `${nickname.trim()} added.`);
      if (ok) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="form card" onSubmit={submit} noValidate data-testid="debt-form">
      <h3>{debt ? `Edit ${debt.nickname}` : "Add a debt"}</h3>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Field label="What kind">
        <select value={type} onChange={(e) => setType(e.target.value as DebtType)} data-testid="debt-type"><Options labels={DEBT_TYPE_LABELS} /></select>
      </Field>
      <Field label="Name"><input value={nickname} maxLength={80} onChange={(e) => setNickname(e.target.value)} data-testid="debt-name" /></Field>
      <Field label="Lender (optional)"><input value={provider} maxLength={80} onChange={(e) => setProvider(e.target.value)} /></Field>
      <Field label="Currency"><input value={cur} maxLength={3} className="input-short" onChange={(e) => setCur(e.target.value)} disabled={debt !== null && debt.accountId !== null} /></Field>
      <Owners doc={doc} value={owners} onChange={setOwners} testId="debt-owners" />
      {(type === "mortgage" || type === "secured-loan") && (
        <Field label="Secured on">
          <select value={propertyId} onChange={(e) => setPropertyId(e.target.value)} data-testid="debt-property">
            <option value="">Not linked to a property</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.nickname}</option>)}
          </select>
        </Field>
      )}
      <TermsFields draft={terms} set={setTerms} testId="debt-terms" />
      <label className="checkbox"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Repaid or closed</label>
      {closed && <Field label="Closed on"><input type="date" value={closedOn} onChange={(e) => setClosedOn(e.target.value)} /></Field>}
      <label className="checkbox"><input type="checkbox" checked={inHousehold} onChange={(e) => setIn(e.target.checked)} /> Count in the household&apos;s figures</label>
      {!debt && (
        <fieldset>
          <legend>Balance owed (optional)</legend>
          <div className="toolbar">
            <label className="inline-select">Amount <input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} data-testid="debt-balance" /></label>
            <label className="inline-select">On <input type="date" value={balanceDate} onChange={(e) => setBalanceDate(e.target.value)} data-testid="debt-balance-date" /></label>
            <label className="inline-select">From <select value={source} onChange={(e) => setSource(e.target.value as ValuationSource)}><Options labels={VALUATION_SOURCE_LABELS} /></select></label>
          </div>
        </fieldset>
      )}
      <div className="button-row">
        <button type="submit" className="button" data-testid="debt-save">{debt ? "Save" : "Add debt"}</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

interface MortgageDraft {
  readonly key: number;
  readonly nickname: string;
  readonly provider: string;
  readonly balance: string;
  readonly balanceDate: string;
  readonly terms: TermsDraft;
}

/** §10.1: a property and its mortgages in one step, saved together or not at all. */
export function PropertyForm({ doc, run, onDone }: { doc: WorkspaceDocument; run: Run; onDone: () => void }) {
  const currency = doc.household.reportingCurrency;
  const [nickname, setNickname] = useState("");
  const [value, setValue] = useState("");
  const [valueDate, setValueDate] = useState<string>(today());
  const [source, setSource] = useState<ValuationSource>("owner");
  const [owners, setOwners] = useState<string[]>([]);
  const [none, setNone] = useState(false);
  const [mortgages, setMortgages] = useState<MortgageDraft[]>([{ key: 1, nickname: "", provider: "", balance: "", balanceDate: today(), terms: termsDraft(null, true) }]);
  const [error, setError] = useState<string | null>(null);
  const setM = (key: number, patch: Partial<MortgageDraft>) => setMortgages(mortgages.map((m) => (m.key === key ? { ...m, ...patch } : m)));

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (!none && mortgages.length === 0) throw new Error("Add the mortgage, or tick that there is none. A property with no mortgage recorded is never assumed to be mortgage-free.");
      const base = { provider: "", currency, ownerIds: owners as never, accountId: null, inHousehold: true, status: "active" as const, openedOn: null, closedOn: null };
      const amount = amountOrNull(value, currency, "the property's value");
      const input = {
        property: { ...base, type: "property" as const, nickname, access: "locked" as const, accessNote: "", allocation: [], noMortgage: none },
        value: amount === null ? null : { date: dateOrNull(valueDate) ?? today(), amount, source, note: "" },
        mortgages: none
          ? []
          : mortgages.map((m) => {
              const bal = amountOrNull(m.balance, currency, "the mortgage balance");
              return { debt: { ...base, provider: m.provider, type: "mortgage" as const, nickname: m.nickname, terms: termsInput(m.terms, currency, null) }, balance: bal === null ? null : { date: dateOrNull(m.balanceDate) ?? today(), amount: bal, source: "lender" as const, note: "" } };
            }),
      };
      if (run("Add a property and its mortgages", (d, now) => ({ doc: addPropertyWithMortgages(d, input, now).doc, value: null }), `${nickname.trim()} added${none ? " with no mortgage" : ` with ${mortgages.length} mortgage${mortgages.length === 1 ? "" : "s"}`}.`)) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="form card" onSubmit={submit} noValidate data-testid="property-form">
      <h3>Add a property and its mortgage</h3>
      <p className="field-note">Enter the property&apos;s full market value once. Each mortgage is linked to it, so equity is worked out for you.</p>
      {error && <p className="form-error" role="alert" data-testid="property-error">{error}</p>}
      <Field label="Name"><input value={nickname} maxLength={80} onChange={(e) => setNickname(e.target.value)} data-testid="property-name" /></Field>
      <div className="toolbar">
        <label className="inline-select">Market value <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} data-testid="property-value" /></label>
        <label className="inline-select">On <input type="date" value={valueDate} onChange={(e) => setValueDate(e.target.value)} data-testid="property-value-date" /></label>
        <label className="inline-select">From <select value={source} onChange={(e) => setSource(e.target.value as ValuationSource)}><Options labels={VALUATION_SOURCE_LABELS} /></select></label>
      </div>
      <Owners doc={doc} value={owners} onChange={setOwners} testId="property-owners" />
      <label className="checkbox"><input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} data-testid="property-none" /> There is no mortgage on this property</label>
      {!none &&
        mortgages.map((m, i) => (
          <fieldset key={m.key} data-testid="property-mortgage">
            <legend>Mortgage {i + 1}</legend>
            <div className="toolbar">
              <label className="inline-select">Name <input value={m.nickname} maxLength={80} onChange={(e) => setM(m.key, { nickname: e.target.value })} data-testid="mortgage-name" /></label>
              <label className="inline-select">Lender <input value={m.provider} maxLength={80} onChange={(e) => setM(m.key, { provider: e.target.value })} /></label>
              <label className="inline-select">Balance owed <input inputMode="decimal" value={m.balance} onChange={(e) => setM(m.key, { balance: e.target.value })} data-testid="mortgage-balance" /></label>
              <label className="inline-select">On <input type="date" value={m.balanceDate} onChange={(e) => setM(m.key, { balanceDate: e.target.value })} data-testid="mortgage-balance-date" /></label>
            </div>
            <TermsFields draft={m.terms} set={(t) => setM(m.key, { terms: t })} testId="mortgage-terms" />
            {mortgages.length > 1 && <button type="button" className="button button-secondary" onClick={() => setMortgages(mortgages.filter((x) => x.key !== m.key))}>Remove this mortgage</button>}
          </fieldset>
        ))}
      {!none && <button type="button" className="button button-secondary" onClick={() => setMortgages([...mortgages, { key: Date.now(), nickname: "", provider: "", balance: "", balanceDate: today(), terms: termsDraft(null, true) }])} data-testid="property-add-mortgage">Add another mortgage</button>}
      <div className="button-row">
        <button type="submit" className="button" data-testid="property-save">Save property</button>
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
