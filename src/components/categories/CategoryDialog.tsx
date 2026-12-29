"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  clearCategory,
  draftFromTransaction,
  previewRule,
  RULE_CONFLICT_TEXT,
  ruleProblem,
  saveRule,
  setCategory,
  type RuleConflictReason,
  type RuleDraft,
} from "@/lib/categories";
import type { Id } from "@/lib/ids";
import { accountLabel } from "@/lib/ledger";
import { STATUS_LABELS, classifyAll } from "@/lib/reconcile";
import type {
  RuleDirection,
  Transaction,
  WorkspaceDocument,
} from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";
import {
  formatDate,
  formatMagnitude,
  formatMinor,
  plural,
} from "@/components/common/format";
import { BeneficiarySelect, categoryLabel, CategorySelect } from "./shared";
import { SplitEditor } from "./SplitDialog";

/**
 * Choose a category for one row or many (PRD §6.3, §6.4): "This transaction
 * only", or "Remember for similar" with a rule whose effect is previewed
 * before saving (which rows change, their totals, and which rows won't and
 * why). The category is saved first, so it stands even if the rule can't be.
 */
export function CategoryDialog({
  doc,
  ids,
  onClose,
  onDone,
}: {
  doc: WorkspaceDocument;
  ids: readonly Id<"transaction">[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const controller = useSessionController();
  const rows = useMemo(
    () => doc.transactions.filter((t) => ids.includes(t.id)),
    [doc, ids],
  );
  const single = rows.length === 1 ? (rows[0] as Transaction) : null;
  const classes = useMemo(() => classifyAll(doc), [doc]);
  const current = single ? classes.get(single.id) : undefined;
  const [categoryId, setCategoryId] = useState<string>(
    single?.category && single.category.source !== "automatic"
      ? single.category.categoryId
      : (single?.suggestion?.categoryId ?? current?.categoryId ?? ""),
  );
  const [beneficiaryId, setBeneficiaryId] = useState<string>(
    single?.category?.beneficiaryId ?? "",
  );
  const [note, setNote] = useState<string>(single?.category?.note ?? "");
  const [mode, setMode] = useState<"only" | "remember" | "split">("only");
  const [payee, setPayee] = useState<string>(
    single ? draftFromTransaction(single, "cat_x" as never).payee : "",
  );
  const [direction, setDirection] = useState<RuleDirection>(
    single && single.amount > 0 ? "in" : "out",
  );
  const [accountId, setAccountId] = useState<string>("");
  const [typeCode, setTypeCode] = useState<string>("");
  const [history, setHistory] = useState(true);
  const [future, setFuture] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const amounts = rows.map((t) => t.amount);

  const draft: RuleDraft | null = useMemo(
    () =>
      single && categoryId
        ? {
            payee,
            direction,
            accountId: accountId === "" ? null : (accountId as Id<"account">),
            typeCode: typeCode.trim() === "" ? null : typeCode,
            reference: null,
            categoryId: categoryId as Id<"category">,
            beneficiaryId:
              beneficiaryId === ""
                ? null
                : (beneficiaryId as Id<"beneficiary">),
            applyToHistory: history,
            future,
            createdFrom: single.id,
          }
        : null,
    [
      single,
      categoryId,
      payee,
      direction,
      accountId,
      typeCode,
      beneficiaryId,
      history,
      future,
    ],
  );
  const problem = mode === "remember" && draft ? ruleProblem(doc, draft) : null;
  const preview = useMemo(
    () =>
      mode === "remember" && draft && !problem ? previewRule(doc, draft) : null,
    [doc, mode, draft, problem],
  );
  const byReason = new Map<RuleConflictReason, number>();
  for (const c of preview?.conflicts ?? [])
    byReason.set(c.reason, (byReason.get(c.reason) ?? 0) + 1);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    if (!categoryId) {
      setError("Choose a category.");
      return;
    }
    const choice = {
      categoryId: categoryId as Id<"category">,
      beneficiaryId:
        beneficiaryId === "" ? null : (beneficiaryId as Id<"beneficiary">),
      note,
    };
    const first = controller.apply(
      rows.length === 1
        ? "Choose a category"
        : `Choose a category for ${plural(rows.length, "transaction")}`,
      (d, now) => ({ doc: setCategory(d, ids, choice, now), value: null }),
    );
    if (!first.ok) {
      setError(first.message);
      return;
    }
    if (mode !== "remember" || !draft) {
      onDone(
        rows.length === 1
          ? "Category saved."
          : `Category saved for ${plural(rows.length, "transaction")}.`,
      );
      return;
    }
    const rule = controller.apply("Remember for similar payments", (d, now) => {
      const r = saveRule(d, draft, now);
      return { doc: r.doc, value: r.applied };
    });
    if (rule.ok)
      onDone(
        `Category saved, and remembered for similar payments${rule.value ? `: ${plural(rule.value, "earlier transaction")} changed` : ""}.`,
      );
    else
      setError(
        `Your category for this transaction was saved. The rule wasn't: ${rule.message}`,
      );
  }

  function backToAutomatic() {
    if (!controller) return;
    const result = controller.apply(
      rows.length === 1
        ? "Set back to automatic"
        : `Set ${plural(rows.length, "transaction")} back to automatic`,
      (d, now) => ({ doc: clearCategory(d, ids, now), value: null }),
    );
    if (result.ok) onDone("Set back to automatic.");
    else setError(result.message);
  }

  const ownChoice = rows.some(
    (t) =>
      t.splits !== null ||
      (t.category !== null && t.category.source !== "automatic"),
  );
  const currency = single?.currency ?? rows[0]?.currency;
  const title = single
    ? "What was this for?"
    : `Choose a category for ${plural(rows.length, "transaction")}`;

  return (
    <Dialog title={title} onClose={onClose} testId="category-dialog">
      {single && (
        <p>
          <strong>{single.description}</strong> · {formatDate(single.date)} ·{" "}
          {single.amount > 0 ? "Money in" : "Money out"}{" "}
          {formatMagnitude(single.amount, single.currency)}
          {current && (
            <span className="field-note">
              {" "}
              Now:{" "}
              {current.categoryId
                ? categoryLabel(doc, current.categoryId)
                : "no category"}{" "}
              ({STATUS_LABELS[current.status]})
            </span>
          )}
        </p>
      )}
      {single?.category?.evidence && (
        <p className="field-note">Why: {single.category.evidence}.</p>
      )}
      {single?.suggestion && (
        <p className="field-note" data-testid="suggestion-evidence">
          Suggested: {categoryLabel(doc, single.suggestion.categoryId)}.{" "}
          {single.suggestion.evidence}.
        </p>
      )}
      {mode === "split" && single ? (
        <SplitEditor
          doc={doc}
          transaction={single}
          onCancel={() => setMode("only")}
          onDone={onDone}
        />
      ) : (
        <form className="form" onSubmit={save} noValidate>
          <div className="field">
            <label>
              Category
              <CategorySelect
                doc={doc}
                amounts={amounts}
                value={categoryId}
                onChange={setCategoryId}
                label="Category"
                testId="category-select"
              />
            </label>
            <span className="field-note">
              Only categories that fit{" "}
              {amounts.every((a) => a > 0)
                ? "money coming in"
                : amounts.every((a) => a < 0)
                  ? "money going out"
                  : "both money in and money out"}{" "}
              are listed.
            </span>
          </div>
          <div className="field-row">
            <div className="field">
              <label>
                Person or organisation (optional)
                <BeneficiarySelect
                  doc={doc}
                  value={beneficiaryId}
                  onChange={setBeneficiaryId}
                  testId="beneficiary-select"
                />
              </label>
            </div>
            <div className="field">
              <label>
                Note (optional)
                <input
                  type="text"
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  data-testid="category-note"
                />
              </label>
            </div>
          </div>
          {single && (
            <fieldset className="field">
              <legend>Use this for</legend>
              <label className="checkbox">
                <input
                  type="radio"
                  name="scope"
                  checked={mode === "only"}
                  onChange={() => setMode("only")}
                  data-testid="scope-only"
                />{" "}
                This transaction only
              </label>
              <label className="checkbox">
                <input
                  type="radio"
                  name="scope"
                  checked={mode === "remember"}
                  onChange={() => setMode("remember")}
                  data-testid="scope-remember"
                />{" "}
                Remember for similar payments
              </label>
            </fieldset>
          )}
          {mode === "remember" && single && (
            <div className="rule-preview" data-testid="rule-editor">
              <div className="field-row">
                <div className="field">
                  <label>
                    Payee words (whole words, in order)
                    <input
                      type="text"
                      value={payee}
                      onChange={(e) => setPayee(e.target.value)}
                      data-testid="rule-payee"
                    />
                  </label>
                </div>
                <div className="field">
                  <label>
                    Direction
                    <select
                      value={direction}
                      onChange={(e) =>
                        setDirection(e.target.value as RuleDirection)
                      }
                      data-testid="rule-direction"
                    >
                      <option value="out">Money out</option>
                      <option value="in">Money in</option>
                      <option value="any">Money in or out</option>
                    </select>
                  </label>
                </div>
                <div className="field">
                  <label>
                    Account
                    <select
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      data-testid="rule-account"
                    >
                      <option value="">Any account</option>
                      {doc.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {accountLabel(a)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="field">
                  <label>
                    Type code (optional)
                    <input
                      type="text"
                      value={typeCode}
                      onChange={(e) => setTypeCode(e.target.value)}
                      placeholder={single.typeCode ?? ""}
                      data-testid="rule-type"
                    />
                  </label>
                </div>
              </div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={history}
                  onChange={(e) => setHistory(e.target.checked)}
                  data-testid="rule-history"
                />{" "}
                Apply to past transactions now
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={future}
                  onChange={(e) => setFuture(e.target.checked)}
                  data-testid="rule-future"
                />{" "}
                Use for statements uploaded from now on
              </label>
              {problem && (
                <p
                  className="form-error"
                  role="alert"
                  data-testid="rule-problem"
                >
                  {problem}
                </p>
              )}
              {preview && currency && (
                <div data-testid="rule-preview" role="status">
                  <p>
                    Matches {plural(preview.matched, "transaction")}.{" "}
                    {history ? (
                      <>
                        Would change{" "}
                        <strong>
                          {plural(preview.willChange.length, "transaction")}
                        </strong>
                        {preview.totals
                          .map(
                            (t) =>
                              ` (${t.currency}: money in ${formatMinor(t.moneyIn, t.currency)}, money out ${formatMinor(t.moneyOut, t.currency)})`,
                          )
                          .join("")}
                        .
                      </>
                    ) : (
                      "Past transactions won't change."
                    )}
                    {preview.alreadyThere > 0 &&
                      ` ${plural(preview.alreadyThere, "transaction")} already in this category.`}
                  </p>
                  {byReason.size > 0 && (
                    <ul className="field-note" data-testid="rule-conflicts">
                      {[...byReason.entries()].map(([reason, count]) => (
                        <li key={reason}>
                          Won&apos;t change {plural(count, "transaction")}:{" "}
                          {RULE_CONFLICT_TEXT[reason]}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
          {error && (
            <p className="form-error" role="alert" data-testid="category-error">
              {error}
            </p>
          )}
          <div className="button-row">
            <button
              type="submit"
              className="button"
              disabled={mode === "remember" && problem !== null}
              data-testid="category-save"
            >
              Save
            </button>
            {single && single.amount !== 0 && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setMode("split")}
                data-testid="open-split"
              >
                Split into parts…
              </button>
            )}
            {ownChoice && (
              <button
                type="button"
                className="button button-secondary"
                onClick={backToAutomatic}
                data-testid="category-automatic"
              >
                Back to automatic
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              onClick={onClose}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
