"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  addBeneficiary,
  addCategory,
  categoryReportFileName,
  categorisedTransactionsCsv,
  categoryUsage,
  describeMatch,
  editBeneficiary,
  editCategory,
  GROUP_LABELS,
  removeBeneficiary,
  removeBudget,
  removeCategory,
  removeRule,
  ruleDraft,
  setBudget,
  setRuleEnabled,
  SPENDING_GROUPS,
  updateRule,
  type BeneficiaryInput,
  type RuleDraft,
} from "@/lib/categories";
import { CLASSIFIER_VERSION, rerunClassifier, rerunPreview, type RerunPreview } from "@/lib/classify";
import { formatMonthLabel, localToday, monthKey, type LocalDate } from "@/lib/dates";
import type { Id } from "@/lib/ids";
import { readPositiveAmount } from "@/lib/ledger/values";
import { allCurrencyCodes, type CurrencyCode } from "@/lib/money";
import {
  BENEFICIARY_KINDS,
  CATEGORY_GROUPS,
  COMMITMENTS,
  ESSENTIAL_FLAGS,
  RECURRENCES,
  type Beneficiary,
  type BeneficiaryKind,
  type Category,
  type CategoryGroup,
  type Commitment,
  type EssentialFlag,
  type Recurrence,
  type Rule,
  type WorkspaceDocument,
} from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatMinor, plural } from "@/components/common/format";
import { exportCsv, type OpenSnapshot } from "./common";
import { BeneficiarySelect, categoryLabel, CategorySelect } from "./shared";

type Run = (label: string, change: Parameters<NonNullable<ReturnType<typeof useSessionController>>["apply"]>[1], done: string) => boolean;

const ESSENTIAL_TEXT: Record<EssentialFlag, string> = { essential: "Essential", flexible: "Flexible", undecided: "Not decided" };
const KIND_TEXT: Record<BeneficiaryKind, string> = { charity: "Charity", church: "Church or faith group", family: "Family", friend: "Friend", organisation: "Organisation", other: "Other" };
const RECURRENCE_TEXT: Record<Recurrence, string> = { recurring: "Regular", "one-off": "One-off", undecided: "Not decided" };
const COMMITMENT_TEXT: Record<Commitment, string> = { committed: "Committed", discretionary: "Discretionary", undecided: "Not decided" };
/** Countries most households here send to first; any ISO code can be typed in the note-free field below. */
const COUNTRIES: readonly [string, string][] = [
  ["GB", "United Kingdom"],
  ["GH", "Ghana"],
  ["NG", "Nigeria"],
  ["KE", "Kenya"],
  ["ZA", "South Africa"],
  ["IE", "Ireland"],
  ["US", "United States"],
  ["CA", "Canada"],
  ["IN", "India"],
  ["PK", "Pakistan"],
  ["FR", "France"],
  ["DE", "Germany"],
];

/** Categories & rules (PRD §6.1, §6.3, §6.5, §6.7): everything the owner sets up once. */
export function SetupTab({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = session.busy !== null;

  const run: Run = (label, change, done) => {
    if (!controller) return false;
    const result = controller.apply(label, change);
    setError(result.ok ? null : result.message);
    setMessage(result.ok ? done : null);
    return result.ok;
  };

  return (
    <>
      {message && <p className="field-note" role="status" data-testid="setup-message">{message}</p>}
      {error && <p className="form-error" role="alert" data-testid="setup-error">{error}</p>}
      <CategoriesSection doc={doc} run={run} busy={busy} />
      <RulesSection doc={doc} run={run} busy={busy} />
      <PeopleSection doc={doc} run={run} busy={busy} />
      <BudgetsSection doc={doc} run={run} busy={busy} />
      <RerunSection doc={doc} run={run} busy={busy} />
      <section aria-labelledby="export-cats-heading">
        <h2 id="export-cats-heading">Export</h2>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setMessage(exportCsv(controller, categoryReportFileName("CategorisedTransactions", new Date()), categorisedTransactionsCsv(doc), "transactions with their categories"))}
          data-testid="export-categorised"
        >
          Download transactions with categories (CSV)
        </button>
      </section>
    </>
  );
}

function CategoriesSection({ doc, run, busy }: { doc: WorkspaceDocument; run: Run; busy: boolean }) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState<CategoryGroup>("living");
  const [parentId, setParentId] = useState("");
  const [renaming, setRenaming] = useState<Category | null>(null);
  const [removing, setRemoving] = useState<Category | null>(null);
  const parents = doc.categories.filter((c) => c.group === group && c.parentId === null);

  function add(event: FormEvent) {
    event.preventDefault();
    if (run("Add a category", (d, now) => ({ doc: addCategory(d, { name, group, parentId: parentId === "" ? null : (parentId as Id<"category">) }, now).doc, value: null }), `Category "${name.trim()}" added.`)) setName("");
  }

  return (
    <section aria-labelledby="cats-heading">
      <h2 id="cats-heading">Categories</h2>
      <p className="field-note">
        A category&apos;s group decides how it counts: living costs, giving and tax are spending; savings and investments aren&apos;t; income is income. Built-in categories can be renamed or hidden but not deleted. Mark which costs are essential to you.
      </p>
      <form className="toolbar" onSubmit={add} aria-label="Add a category">
        <label className="inline-select">
          Name <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="new-category-name" />
        </label>
        <label className="inline-select">
          Group{" "}
          <select
            value={group}
            onChange={(e) => {
              setGroup(e.target.value as CategoryGroup);
              setParentId("");
            }}
            data-testid="new-category-group"
          >
            {CATEGORY_GROUPS.filter((g) => g !== "internal" && g !== "unclassified").map((g) => (
              <option key={g} value={g}>{GROUP_LABELS[g]}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Inside{" "}
          <select value={parentId} onChange={(e) => setParentId(e.target.value)} data-testid="new-category-parent">
            <option value="">Nothing (a main category)</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="button" disabled={busy} data-testid="add-category">Add category</button>
      </form>
      {CATEGORY_GROUPS.map((g) => {
        const tops = doc.categories.filter((c) => c.group === g && c.parentId === null);
        if (tops.length === 0) return null;
        return (
          <details key={g} data-testid={`category-group-${g}`}>
            <summary>{GROUP_LABELS[g]} ({doc.categories.filter((c) => c.group === g).length})</summary>
            <div className="table-wrap">
              <table className="table table-compact">
                <tbody>
                  {tops.flatMap((top) => [top, ...doc.categories.filter((c) => c.parentId === top.id)]).map((c) => (
                    <tr key={c.id} data-testid="category-row">
                      <th scope="row" className={c.parentId ? "indent-1" : undefined}>
                        {c.name} {c.hidden && <span className="badge">Hidden</span>} {c.key === null && <span className="badge">Yours</span>}
                      </th>
                      <td>
                        {SPENDING_GROUPS.has(c.group) && (
                          <select
                            aria-label={`Is ${c.name} essential?`}
                            value={c.essential}
                            disabled={busy}
                            onChange={(e) => run("Mark a category", (d, now) => ({ doc: editCategory(d, c.id, { essential: e.target.value as EssentialFlag }, now), value: null }), `"${c.name}" marked ${ESSENTIAL_TEXT[e.target.value as EssentialFlag].toLowerCase()}.`)}
                          >
                            {ESSENTIAL_FLAGS.map((f) => (
                              <option key={f} value={f}>{ESSENTIAL_TEXT[f]}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="button-row">
                        <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRenaming(c)} aria-label={`Rename ${c.name}`}>Rename</button>
                        {c.key !== "unclassified" && (
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy}
                            onClick={() => run(c.hidden ? "Show a category" : "Hide a category", (d, now) => ({ doc: editCategory(d, c.id, { hidden: !c.hidden }, now), value: null }), c.hidden ? `"${c.name}" is shown again.` : `"${c.name}" is hidden from menus; rows already in it keep it.`)}
                            aria-label={`${c.hidden ? "Show" : "Hide"} ${c.name}`}
                            data-testid="toggle-hidden"
                          >
                            {c.hidden ? "Show" : "Hide"}
                          </button>
                        )}
                        {c.key === null && (
                          <button type="button" className="button button-danger" disabled={busy} onClick={() => setRemoving(c)} aria-label={`Delete ${c.name}`} data-testid="delete-category">Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
      {renaming && <RenameDialog category={renaming} run={run} onClose={() => setRenaming(null)} />}
      {removing && <RemoveCategoryDialog doc={doc} category={removing} run={run} onClose={() => setRemoving(null)} />}
    </section>
  );
}

function RenameDialog({ category, run, onClose }: { category: Category; run: Run; onClose: () => void }) {
  const [name, setName] = useState(category.name);
  return (
    <Dialog title={`Rename "${category.name}"`} onClose={onClose} testId="rename-category-dialog">
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (run("Rename a category", (d, now) => ({ doc: editCategory(d, category.id, { name }, now), value: null }), `Renamed to "${name.trim()}".`)) onClose();
        }}
      >
        <div className="field">
          <label>
            New name <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="rename-category-input" />
          </label>
        </div>
        <div className="button-row">
          <button type="submit" className="button" data-testid="rename-category-save">Save</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveCategoryDialog({ doc, category, run, onClose }: { doc: WorkspaceDocument; category: Category; run: Run; onClose: () => void }) {
  const usage = categoryUsage(doc, category.id);
  const targets = doc.categories.filter((c) => c.id !== category.id && (c.group === category.group || c.key === "unclassified"));
  const [target, setTarget] = useState<string>(targets.find((c) => c.id === category.parentId)?.id ?? targets[0]?.id ?? "");
  return (
    <Dialog title={`Delete "${category.name}"`} onClose={onClose} testId="delete-category-dialog">
      <p>
        It is used by {plural(usage.rows, "transaction")}, {plural(usage.parts, "split part")}, {plural(usage.rules, "rule")} and {plural(usage.budgets, "monthly amount")}. Move them to:
      </p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (run("Delete a category", (d, now) => ({ doc: removeCategory(d, category.id, target as Id<"category">, now), value: null }), `"${category.name}" deleted; its transactions moved to "${categoryLabel(doc, target)}".`)) onClose();
        }}
      >
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Move to" data-testid="delete-category-target">
          {targets.map((c) => (
            <option key={c.id} value={c.id}>{categoryLabel(doc, c.id)}</option>
          ))}
        </select>
        <div className="button-row">
          <button type="submit" className="button button-danger" data-testid="delete-category-confirm">Delete and move</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

function RulesSection({ doc, run, busy }: { doc: WorkspaceDocument; run: Run; busy: boolean }) {
  const [editing, setEditing] = useState<Rule | null>(null);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of doc.transactions) if (t.category?.ruleId) map.set(t.category.ruleId, (map.get(t.category.ruleId) ?? 0) + 1);
    return map;
  }, [doc.transactions]);
  const accountName = (r: Rule) => (r.match.accountId ? (doc.accounts.find((a) => a.id === r.match.accountId)?.nickname ?? null) : null);

  function remove(r: Rule) {
    const used = counts.get(r.id) ?? 0;
    const keep = used === 0 || window.confirm(`Delete this rule?\n\nOK: the ${plural(used, "transaction")} it categorised keep their category.\nCancel: choose again.`);
    if (keep) {
      run("Delete a rule", (d, now) => ({ doc: removeRule(d, r.id, "keep", now).doc, value: null }), "Rule deleted; its transactions keep their category.");
      return;
    }
    if (window.confirm(`Delete the rule and set its ${plural(used, "transaction")} back to automatic?`)) {
      run("Delete a rule and revert", (d, now) => ({ doc: removeRule(d, r.id, "revert", now).doc, value: null }), "Rule deleted; its transactions are back to automatic.");
    }
  }

  return (
    <section aria-labelledby="rules-heading">
      <h2 id="rules-heading">Rules</h2>
      <p className="field-note">Made with &ldquo;Remember for similar payments&rdquo; when you choose a category. A rule never changes a transaction you categorised yourself, a split or a matched transfer. When two rules match, the more specific one wins.</p>
      {doc.rules.length === 0 ? (
        <p className="muted" data-testid="no-rules">No rules yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="rules-table">
            <thead>
              <tr>
                <th scope="col">Matches</th>
                <th scope="col">Category</th>
                <th scope="col">Used for</th>
                <th scope="col" className="num">Transactions</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {doc.rules.map((r) => (
                <tr key={r.id} data-testid="rule-row">
                  <td className="cell-wrap">
                    {describeMatch(r.match, accountName(r))}
                    {!r.enabled && <span className="badge">Off</span>}
                  </td>
                  <td>
                    {categoryLabel(doc, r.categoryId)}
                    {r.beneficiaryId && <div className="field-note">For {doc.beneficiaries.find((b) => b.id === r.beneficiaryId)?.nickname}</div>}
                  </td>
                  <td>{r.future ? "Future statements" : "Past only"}</td>
                  <td className="num">{(counts.get(r.id) ?? 0).toLocaleString("en-GB")}</td>
                  <td className="button-row">
                    <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing(r)} data-testid="edit-rule">Edit</button>
                    <button type="button" className="button button-secondary" disabled={busy} onClick={() => run(r.enabled ? "Turn a rule off" : "Turn a rule on", (d, now) => ({ doc: setRuleEnabled(d, r.id, !r.enabled, now), value: null }), r.enabled ? "Rule turned off for future statements." : "Rule turned on.")} data-testid="toggle-rule">
                      {r.enabled ? "Turn off" : "Turn on"}
                    </button>
                    <button type="button" className="button button-danger" disabled={busy} onClick={() => remove(r)} data-testid="delete-rule">Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <RuleDialog doc={doc} rule={editing} run={run} onClose={() => setEditing(null)} />}
    </section>
  );
}

function RuleDialog({ doc, rule, run, onClose }: { doc: WorkspaceDocument; rule: Rule; run: Run; onClose: () => void }) {
  const [draft, setDraft] = useState<RuleDraft>(() => ruleDraft(rule));
  const set = (patch: Partial<RuleDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const amounts = draft.direction === "in" ? [1] : draft.direction === "out" ? [-1] : [1, -1];
  return (
    <Dialog title="Edit rule" description="Transactions this rule categorised that it no longer matches go back to automatic." onClose={onClose} testId="rule-dialog">
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (run("Edit a rule", (d, now) => ({ doc: updateRule(d, rule.id, draft, now).doc, value: null }), "Rule saved.")) onClose();
        }}
      >
        <div className="field-row">
          <div className="field">
            <label>
              Payee words <input type="text" value={draft.payee} onChange={(e) => set({ payee: e.target.value })} data-testid="edit-rule-payee" />
            </label>
          </div>
          <div className="field">
            <label>
              Direction
              <select value={draft.direction} onChange={(e) => set({ direction: e.target.value as RuleDraft["direction"] })}>
                <option value="out">Money out</option>
                <option value="in">Money in</option>
                <option value="any">Money in or out</option>
              </select>
            </label>
          </div>
          <div className="field">
            <label>
              Category
              <CategorySelect doc={doc} amounts={amounts} value={draft.categoryId} onChange={(v) => set({ categoryId: v as Id<"category"> })} label="Category" testId="edit-rule-category" />
            </label>
          </div>
          <div className="field">
            <label>
              Person or organisation
              <BeneficiarySelect doc={doc} value={draft.beneficiaryId ?? ""} onChange={(v) => set({ beneficiaryId: v === "" ? null : (v as Id<"beneficiary">) })} />
            </label>
          </div>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={draft.applyToHistory} onChange={(e) => set({ applyToHistory: e.target.checked })} /> Also apply to other past transactions it matches
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={draft.future} onChange={(e) => set({ future: e.target.checked })} /> Use for statements uploaded from now on
        </label>
        <div className="button-row">
          <button type="submit" className="button" data-testid="edit-rule-save">Save</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

const EMPTY_PERSON: BeneficiaryInput = { nickname: "", kind: "family", country: null, recurrence: "undecided", commitment: "undecided", note: "" };

function PeopleSection({ doc, run, busy }: { doc: WorkspaceDocument; run: Run; busy: boolean }) {
  const [form, setForm] = useState<BeneficiaryInput>(EMPTY_PERSON);
  const [editing, setEditing] = useState<Beneficiary | null>(null);
  const set = (patch: Partial<BeneficiaryInput>) => setForm((f) => ({ ...f, ...patch }));

  function save(event: FormEvent) {
    event.preventDefault();
    const ok = editing
      ? run("Change a person or organisation", (d, now) => ({ doc: editBeneficiary(d, editing.id, form, now), value: null }), `"${form.nickname.trim()}" saved.`)
      : run("Add a person or organisation", (d, now) => ({ doc: addBeneficiary(d, form, now).doc, value: null }), `"${form.nickname.trim()}" added.`);
    if (ok) {
      setForm(EMPTY_PERSON);
      setEditing(null);
    }
  }

  return (
    <section aria-labelledby="people-heading">
      <h2 id="people-heading">People and organisations you give to or support</h2>
      <p className="field-note">A nickname only: never an account number, phone number or full name. Used to see giving and support by person.</p>
      <form className="toolbar" onSubmit={save} aria-label={editing ? "Change a person or organisation" : "Add a person or organisation"}>
        <label className="inline-select">
          Nickname <input type="text" value={form.nickname} maxLength={80} onChange={(e) => set({ nickname: e.target.value })} data-testid="person-nickname" />
        </label>
        <label className="inline-select">
          Kind{" "}
          <select value={form.kind} onChange={(e) => set({ kind: e.target.value as BeneficiaryKind })} data-testid="person-kind">
            {BENEFICIARY_KINDS.map((k) => (
              <option key={k} value={k}>{KIND_TEXT[k]}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Country{" "}
          <select value={form.country ?? ""} onChange={(e) => set({ country: e.target.value === "" ? null : e.target.value })} data-testid="person-country">
            <option value="">Not said</option>
            {COUNTRIES.map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          How often{" "}
          <select value={form.recurrence} onChange={(e) => set({ recurrence: e.target.value as Recurrence })}>
            {RECURRENCES.map((r) => (
              <option key={r} value={r}>{RECURRENCE_TEXT[r]}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Commitment{" "}
          <select value={form.commitment} onChange={(e) => set({ commitment: e.target.value as Commitment })}>
            {COMMITMENTS.map((c) => (
              <option key={c} value={c}>{COMMITMENT_TEXT[c]}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="button" disabled={busy} data-testid="save-person">{editing ? "Save" : "Add"}</button>
        {editing && (
          <button type="button" className="button button-secondary" onClick={() => { setEditing(null); setForm(EMPTY_PERSON); }}>Cancel</button>
        )}
      </form>
      {doc.beneficiaries.length === 0 ? (
        <p className="muted">No one added yet.</p>
      ) : (
        <ul data-testid="people-list">
          {doc.beneficiaries.map((b) => (
            <li key={b.id}>
              <strong>{b.nickname}</strong> · {KIND_TEXT[b.kind]}
              {b.country && ` · ${COUNTRIES.find(([c]) => c === b.country)?.[1] ?? b.country}`} · {RECURRENCE_TEXT[b.recurrence]} · {COMMITMENT_TEXT[b.commitment]}{" "}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => { setEditing(b); setForm({ nickname: b.nickname, kind: b.kind, country: b.country, recurrence: b.recurrence, commitment: b.commitment, note: b.note }); }}>Change</button>{" "}
              <button type="button" className="button button-danger" disabled={busy} onClick={() => window.confirm(`Remove "${b.nickname}"? Their payments keep their categories.`) && run("Remove a person or organisation", (d, now) => ({ doc: removeBeneficiary(d, b.id, now), value: null }), `"${b.nickname}" removed.`)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BudgetsSection({ doc, run, busy }: { doc: WorkspaceDocument; run: Run; busy: boolean }) {
  const [categoryId, setCategoryId] = useState("");
  const [currency, setCurrency] = useState<string>(doc.household.reportingCurrency ?? "GBP");
  const [amount, setAmount] = useState("");
  const [fromMonth, setFromMonth] = useState(() => monthKey(localToday()));
  const [formError, setFormError] = useState<string | null>(null);
  const spendingIds = new Set(doc.categories.filter((c) => SPENDING_GROUPS.has(c.group)).map((c) => c.id as string));

  function save(event: FormEvent) {
    event.preventDefault();
    let minor: number;
    try {
      minor = readPositiveAmount(amount, currency as CurrencyCode);
    } catch {
      setFormError("Enter the monthly amount as a number, like 300 or 300.00.");
      return;
    }
    setFormError(null);
    if (run("Set a monthly amount", (d, now) => ({ doc: setBudget(d, { categoryId: categoryId as Id<"category">, currency, monthlyAmount: minor, fromMonth, note: "" }, now).doc, value: null }), "Monthly amount set.")) setAmount("");
  }

  return (
    <section aria-labelledby="budget-setup-heading">
      <h2 id="budget-setup-heading">Monthly amounts</h2>
      <p className="field-note">Optional. Your own figure for a spending category, from a month onwards, shown beside what was actually spent. It is never a judgement.</p>
      <form className="toolbar" onSubmit={save} aria-label="Set a monthly amount">
        <label className="inline-select">
          Category <CategorySelect doc={{ ...doc, categories: doc.categories.filter((c) => spendingIds.has(c.id)) }} amounts={[-1]} value={categoryId} onChange={setCategoryId} label="Category for the monthly amount" testId="budget-category" />
        </label>
        <label className="inline-select">
          Currency{" "}
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {allCurrencyCodes().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="inline-select">
          Amount <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="budget-amount" />
        </label>
        <label className="inline-select">
          From <input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} data-testid="budget-from" />
        </label>
        <button type="submit" className="button" disabled={busy || categoryId === ""} data-testid="save-budget">Set</button>
      </form>
      {formError && <p className="form-error" role="alert">{formError}</p>}
      {doc.budgets.length > 0 && (
        <ul data-testid="budget-list">
          {[...doc.budgets].sort((a, b) => (a.fromMonth < b.fromMonth ? -1 : 1)).map((b) => (
            <li key={b.id}>
              {categoryLabel(doc, b.categoryId)}: {formatMinor(b.monthlyAmount, b.currency)} a month from {formatMonthLabel(`${b.fromMonth}-01` as LocalDate)}{" "}
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => run("Remove a monthly amount", (d, now) => ({ doc: removeBudget(d, b.id, now), value: null }), "Monthly amount removed.")}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RerunSection({ doc, run, busy }: { doc: WorkspaceDocument; run: Run; busy: boolean }) {
  const [preview, setPreview] = useState<RerunPreview | null>(null);
  return (
    <section aria-labelledby="rerun-heading">
      <h2 id="rerun-heading">Built-in categories</h2>
      <p className="field-note">
        The app recognises common UK and Ghanaian payees on this device (version {CLASSIFIER_VERSION}). It only categorises automatically when it is sure; otherwise it suggests. Re-running it only changes transactions with no category or an automatic one, never yours.
      </p>
      <div className="button-row">
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => setPreview(rerunPreview(doc))} data-testid="rerun-preview">Check what re-running would change</button>
        {preview && preview.changes.length > 0 && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => {
              if (run("Re-run built-in categories", (d, now) => ({ doc: rerunClassifier(d, now).doc, value: null }), `Re-run: ${plural(preview.newCategories + preview.categoryChanges, "transaction")} changed. You can undo this.`)) setPreview(null);
            }}
            data-testid="rerun-apply"
          >
            Re-run now
          </button>
        )}
      </div>
      {preview && (
        <p role="status" data-testid="rerun-summary">
          Of {plural(preview.considered, "transaction")} it may change: {preview.newCategories} would get a category, {preview.categoryChanges} would change category, {preview.suggestionChanges} would get a different suggestion.
          {preview.changes.length === 0 && " Nothing to change."}
        </p>
      )}
    </section>
  );
}
