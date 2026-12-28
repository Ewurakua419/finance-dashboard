"use client";

import { useState, type FormEvent } from "react";
import { removeSplit, splitTransaction, type SplitInput } from "@/lib/categories";
import type { Id } from "@/lib/ids";
import { readPositiveAmount } from "@/lib/ledger/values";
import { money, toDecimalString } from "@/lib/money";
import type { Transaction, WorkspaceDocument } from "@/lib/workspace/schema";
import { useSessionController } from "@/components/session/SessionProvider";
import { formatMinor } from "@/components/common/format";
import { BeneficiarySelect, CategorySelect } from "./shared";

interface PartText {
  amount: string;
  categoryId: string;
  beneficiaryId: string;
  note: string;
}

const decimal = (minor: number, t: Transaction) => toDecimalString(money(Math.abs(minor), t.currency));

/**
 * Split one payment into parts that add up exactly to it (PRD §8.1), e.g. a
 * supermarket shop that was partly groceries and partly a gift. Amounts are
 * typed as positive figures; each part goes the same way as the payment.
 */
export function SplitEditor({ doc, transaction: t, onCancel, onDone }: { doc: WorkspaceDocument; transaction: Transaction; onCancel: () => void; onDone: (message: string) => void }) {
  const controller = useSessionController();
  const [parts, setParts] = useState<PartText[]>(() =>
    t.splits
      ? t.splits.map((p) => ({ amount: decimal(p.amount, t), categoryId: p.categoryId ?? "", beneficiaryId: p.beneficiaryId ?? "", note: p.note }))
      : [
          { amount: decimal(t.amount, t), categoryId: t.category?.categoryId ?? "", beneficiaryId: "", note: "" },
          { amount: "", categoryId: "", beneficiaryId: "", note: "" },
        ],
  );
  const [error, setError] = useState<string | null>(null);
  const sign = Math.sign(t.amount);

  const minors = parts.map((p) => {
    try {
      return p.amount.trim() === "" ? 0 : readPositiveAmount(p.amount, t.currency);
    } catch {
      return null;
    }
  });
  const entered = minors.reduce<number>((s, m) => s + (m ?? 0), 0);
  const remaining = Math.abs(t.amount) - entered;

  const update = (i: number, patch: Partial<PartText>) => setParts((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  function save(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const bad = minors.findIndex((m) => m === null || m === 0);
    if (bad >= 0) {
      setError(`Part ${bad + 1}: enter an amount above zero, like 12.50.`);
      return;
    }
    const input: SplitInput[] = parts.map((p, i) => ({
      amount: sign * (minors[i] as number),
      categoryId: p.categoryId === "" ? null : (p.categoryId as Id<"category">),
      beneficiaryId: p.beneficiaryId === "" ? null : (p.beneficiaryId as Id<"beneficiary">),
      note: p.note,
    }));
    const result = controller.apply("Split a transaction", (d, now) => ({ doc: splitTransaction(d, t.id, input, now), value: null }));
    if (result.ok) onDone(`Split into ${parts.length} parts.`);
    else setError(result.message);
  }

  function unsplit() {
    if (!controller) return;
    const result = controller.apply("Remove a split", (d, now) => ({ doc: removeSplit(d, t.id, now), value: null }));
    if (result.ok) onDone("Split removed; the payment is back to automatic.");
    else setError(result.message);
  }

  return (
    <form className="form" onSubmit={save} noValidate data-testid="split-editor">
      <p className="field-note">
        The parts must add up to exactly {formatMinor(Math.abs(t.amount), t.currency)}. A part can be left without a category for now; it will be listed under Needs attention.
      </p>
      <div className="split-parts">
        {parts.map((p, i) => (
          <div className="split-part" key={i} data-testid="split-part">
            <div className="field">
              <label>
                Amount
                <input type="text" inputMode="decimal" value={p.amount} onChange={(e) => update(i, { amount: e.target.value })} aria-label={`Part ${i + 1} amount`} />
              </label>
            </div>
            <div className="field">
              <label>
                Category
                <CategorySelect doc={doc} amounts={[t.amount]} value={p.categoryId} onChange={(v) => update(i, { categoryId: v })} label={`Part ${i + 1} category`} allowNone="Decide later" />
              </label>
            </div>
            <div className="field">
              <label>
                Person
                <BeneficiarySelect doc={doc} value={p.beneficiaryId} onChange={(v) => update(i, { beneficiaryId: v })} />
              </label>
            </div>
            <div className="field">
              <label>
                Note
                <input type="text" maxLength={200} value={p.note} onChange={(e) => update(i, { note: e.target.value })} aria-label={`Part ${i + 1} note`} />
              </label>
            </div>
            <button type="button" className="button button-secondary" disabled={parts.length <= 2} onClick={() => setParts((list) => list.filter((_, j) => j !== i))} aria-label={`Remove part ${i + 1}`}>
              Remove
            </button>
          </div>
        ))}
      </div>
      <p role="status" data-testid="split-remaining" className={remaining === 0 ? "field-note" : "form-error"}>
        {remaining === 0 ? "The parts add up exactly." : remaining > 0 ? `${formatMinor(remaining, t.currency)} still to allocate.` : `${formatMinor(-remaining, t.currency)} too much.`}
      </p>
      {error && (
        <p className="form-error" role="alert" data-testid="split-error">
          {error}
        </p>
      )}
      <div className="button-row">
        <button type="submit" className="button" disabled={remaining !== 0} data-testid="split-save">
          Save split
        </button>
        <button type="button" className="button button-secondary" disabled={parts.length >= 20} onClick={() => setParts((list) => [...list, { amount: remaining > 0 ? toDecimalString(money(remaining, t.currency)) : "", categoryId: "", beneficiaryId: "", note: "" }])} data-testid="split-add">
          Add a part
        </button>
        {t.splits && (
          <button type="button" className="button button-secondary" onClick={unsplit} data-testid="split-remove">
            Remove the split
          </button>
        )}
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Back
        </button>
      </div>
    </form>
  );
}
