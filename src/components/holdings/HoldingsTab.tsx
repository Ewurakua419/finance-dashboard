"use client";

import { useState } from "react";
import { accountLabel } from "@/lib/ledger/accounts";
import { ACCESS_LABELS, ASSET_TYPE_LABELS, DEBT_TYPE_LABELS, effectiveValuations, holdingForAccount, holdingTypeForAccount, removeHolding, type HoldingId } from "@/lib/holdings";
import type { Asset, AssetType, Liability } from "@/lib/workspace/schema";
import type { OpenSnapshot } from "@/components/categories/common";
import { formatDate } from "@/components/common/format";
import { Feedback, fmt, useRun } from "./common";
import { History, LinesEditor, RatesEditor, ValueForm } from "./HoldingEditors";
import { AssetForm, DebtForm, PropertyForm } from "./HoldingForms";

type Panel = "edit" | "value" | "history" | "rates" | "lines";
const INVESTMENT_TYPES: ReadonlySet<AssetType> = new Set<AssetType>(["stocks-isa", "lifetime-isa", "general-investment", "funds-shares-bonds", "pension"]);
const SAVINGS_TYPES: ReadonlySet<AssetType> = new Set<AssetType>(["current", "easy-access", "notice", "fixed-term", "cash-isa", "lifetime-isa"]);

function HoldingRow({ session, holding, owed, run }: { session: OpenSnapshot; holding: Asset | Liability; owed: boolean; run: ReturnType<typeof useRun>["run"] }) {
  const doc = session.document;
  const [panel, setPanel] = useState<Panel | null>(null);
  const latest = effectiveValuations(doc, holding.id as HoldingId).at(-1) ?? null;
  const account = holding.accountId ? doc.accounts.find((a) => a.id === holding.accountId) : undefined;
  const typeLabel = owed ? DEBT_TYPE_LABELS[(holding as Liability).type] : ASSET_TYPE_LABELS[(holding as Asset).type];
  const toggle = (p: Panel) => setPanel(panel === p ? null : p);
  const asset = owed ? null : (holding as Asset);
  function remove() {
    if (!window.confirm(`Remove "${holding.nickname}" and its recorded values? You can undo this straight after.`)) return;
    run("Remove a holding", (d, now) => ({ doc: removeHolding(d, holding.id as HoldingId, now), value: null }), `${holding.nickname} removed. Use Undo to bring it back.`);
  }
  return (
    <>
      <tr data-testid={owed ? "debt-row" : "asset-row"} data-status={holding.status}>
        <th scope="row">
          {holding.nickname}
          <div className="field-note">
            {typeLabel}
            {holding.provider && ` · ${holding.provider}`}
            {account && ` · from statements (${accountLabel(account)})`}
            {!holding.inHousehold && " · not counted in the household"}
            {holding.status === "closed" && " · closed"}
          </div>
        </th>
        <td className="num" data-testid="holding-latest">
          {latest ? fmt(latest.amount, holding.currency) : <span className="badge">No value yet</span>}
          {latest && <div className="field-note">{formatDate(latest.date)}</div>}
        </td>
        <td>{asset ? ACCESS_LABELS[asset.access] : (holding as Liability).terms ? "Terms recorded" : "No terms yet"}</td>
        <td>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => toggle("value")} data-testid="holding-update">{owed ? "Update balance" : "Update value"}</button>
            <button type="button" className="button button-secondary" onClick={() => toggle("history")} data-testid="holding-history">History</button>
            <button type="button" className="button button-secondary" onClick={() => toggle("edit")} data-testid="holding-edit">Edit details</button>
            {asset && SAVINGS_TYPES.has(asset.type) && <button type="button" className="button button-secondary" onClick={() => toggle("rates")} data-testid="holding-rates">Rates</button>}
            {asset && INVESTMENT_TYPES.has(asset.type) && <button type="button" className="button button-secondary" onClick={() => toggle("lines")} data-testid="holding-lines">Investment lines</button>}
            <button type="button" className="button button-secondary" onClick={remove} data-testid="holding-remove">Remove</button>
          </div>
        </td>
      </tr>
      {panel && (
        <tr>
          <td colSpan={4}>
            {panel === "value" && <ValueForm key={latest?.id ?? "none"} holding={holding} correcting={null} run={run} onDone={() => setPanel(null)} owed={owed} />}
            {panel === "history" && <History doc={doc} holding={holding} run={run} />}
            {panel === "edit" && (asset ? <AssetForm doc={doc} asset={asset} run={run} onDone={() => setPanel(null)} /> : <DebtForm doc={doc} debt={holding as Liability} run={run} onDone={() => setPanel(null)} />)}
            {panel === "rates" && <RatesEditor holding={holding} run={run} />}
            {panel === "lines" && asset && <LinesEditor asset={asset} run={run} />}
          </td>
        </tr>
      )}
    </>
  );
}

function HoldingTable({ session, holdings, owed, run, testId }: { session: OpenSnapshot; holdings: readonly (Asset | Liability)[]; owed: boolean; run: ReturnType<typeof useRun>["run"]; testId: string }) {
  if (holdings.length === 0) return <p className="muted" data-testid={`${testId}-empty`}>{owed ? "No debts recorded yet." : "No assets recorded yet."}</p>;
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testId}>
        <thead>
          <tr><th scope="col">Name</th><th scope="col" className="num">Latest {owed ? "balance" : "value"}</th><th scope="col">{owed ? "Terms" : "Access"}</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr>
        </thead>
        <tbody>
          {holdings.map((h) => (
            <HoldingRow key={h.id} session={session} holding={h} owed={owed} run={run} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** §9.1–§9.2: every asset and debt, its latest value, and its history of values and corrections. */
export function HoldingsTab({ session }: { session: OpenSnapshot }) {
  const doc = session.document;
  const { run, message, error } = useRun();
  const [adding, setAdding] = useState<"asset" | "debt" | "property" | null>(null);
  const linked = new Set([...doc.assets, ...doc.liabilities].map((h) => h.accountId).filter(Boolean));
  const bare = doc.accounts.filter((a) => !linked.has(a.id));

  function addDetails(accountId: (typeof bare)[number]["id"], name: string) {
    run("Add details to a statement account", (d, now) => ({ doc: holdingForAccount(d, accountId, now).doc, value: null }), `${name} added. Its balance comes from its statements; add any other details with Edit details.`);
  }

  return (
    <section aria-labelledby="holdings-heading">
      <h2 id="holdings-heading">Assets and debts</h2>
      <p className="field-note">
        Statement accounts take their balances from your statements. Add anything else (pensions, investments, property, mortgages, loans) here and update its value
        when you get a new statement or valuation. Every value keeps its date and where it came from; a correction never deletes the original.
      </p>
      <Feedback message={message} error={error} testId="holdings" />
      <div className="button-row">
        <button type="button" className="button" onClick={() => setAdding(adding === "asset" ? null : "asset")} data-testid="add-asset">Add an asset</button>
        <button type="button" className="button" onClick={() => setAdding(adding === "debt" ? null : "debt")} data-testid="add-debt">Add a debt</button>
        <button type="button" className="button" onClick={() => setAdding(adding === "property" ? null : "property")} data-testid="add-property">Add a property and mortgage</button>
      </div>
      {adding === "asset" && <AssetForm doc={doc} asset={null} run={run} onDone={() => setAdding(null)} />}
      {adding === "debt" && <DebtForm doc={doc} debt={null} run={run} onDone={() => setAdding(null)} />}
      {adding === "property" && <PropertyForm doc={doc} run={run} onDone={() => setAdding(null)} />}

      <h3>What you own</h3>
      <HoldingTable session={session} holdings={doc.assets} owed={false} run={run} testId="assets-table" />
      <h3>What you owe</h3>
      <HoldingTable session={session} holdings={doc.liabilities} owed run={run} testId="debts-table" />

      {bare.length > 0 && (
        <>
          <h3>Statement accounts without details</h3>
          <p className="field-note">These already count in your position from their statements. Add details to record owners, access, rates or loan terms.</p>
          <ul className="comments-list" data-testid="bare-accounts">
            {bare.map((a) => {
              const kind = holdingTypeForAccount(a.type);
              return (
                <li key={a.id}>
                  {accountLabel(a)} <span className="muted">({kind.side === "asset" ? ASSET_TYPE_LABELS[kind.type] : DEBT_TYPE_LABELS[kind.type]})</span>{" "}
                  <button type="button" className="button button-secondary" onClick={() => addDetails(a.id, accountLabel(a))} data-testid="bare-add-details">Add details</button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
