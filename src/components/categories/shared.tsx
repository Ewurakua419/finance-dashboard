"use client";

import { GROUP_DIRECTIONS, GROUP_LABELS } from "@/lib/categories";
import type { Id } from "@/lib/ids";
import { STATUS_LABELS, type CategoryStatus } from "@/lib/reconcile";
import { CATEGORY_GROUPS, type Category, type CategoryGroup, type WorkspaceDocument } from "@/lib/workspace/schema";

/** "Housing › Rent" for a subcategory, else its name. */
export function categoryLabel(doc: Pick<WorkspaceDocument, "categories">, id: string | null): string {
  if (id === null) return "";
  const c = doc.categories.find((x) => x.id === id);
  if (!c) return "";
  const parent = c.parentId ? doc.categories.find((x) => x.id === c.parentId) : undefined;
  return parent ? `${parent.name} › ${c.name}` : c.name;
}

/** Can a category in `group` take every amount? (money in and/or money out) */
const fits = (group: CategoryGroup, amounts: readonly number[]) => amounts.every((a) => (a > 0 ? GROUP_DIRECTIONS[group].in : GROUP_DIRECTIONS[group].out));

/** Visible categories usable for all the amounts, by group, parents first then their subcategories. */
export function categoryChoices(doc: WorkspaceDocument, amounts: readonly number[], include: string | null = null): { group: CategoryGroup; items: { id: Id<"category">; label: string }[] }[] {
  const out: { group: CategoryGroup; items: { id: Id<"category">; label: string }[] }[] = [];
  for (const group of CATEGORY_GROUPS) {
    if (!fits(group, amounts)) continue;
    const visible = (c: Category) => (!c.hidden || c.id === include) && c.group === group;
    const tops = doc.categories.filter((c) => visible(c) && c.parentId === null);
    const items: { id: Id<"category">; label: string }[] = [];
    for (const top of tops) {
      items.push({ id: top.id, label: top.name });
      for (const child of doc.categories.filter((c) => visible(c) && c.parentId === top.id)) items.push({ id: child.id, label: `${top.name} › ${child.name}` });
    }
    if (items.length) out.push({ group, items });
  }
  return out;
}

export function CategorySelect({
  doc,
  amounts,
  value,
  onChange,
  label,
  testId,
  allowNone,
}: {
  doc: WorkspaceDocument;
  amounts: readonly number[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  testId?: string;
  allowNone?: string;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
      <option value="">{allowNone ?? "Choose a category…"}</option>
      {categoryChoices(doc, amounts, value || null).map((g) => (
        <optgroup key={g.group} label={GROUP_LABELS[g.group]}>
          {g.items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export function BeneficiarySelect({ doc, value, onChange, testId }: { doc: WorkspaceDocument; value: string; onChange: (id: string) => void; testId?: string }) {
  return (
    <select aria-label="Person or organisation" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
      <option value="">No one named</option>
      {doc.beneficiaries.map((b) => (
        <option key={b.id} value={b.id}>
          {b.nickname}
        </option>
      ))}
    </select>
  );
}

export function StatusChip({ status }: { status: CategoryStatus }) {
  return (
    <span className={`badge badge-status-${status}`} data-testid="category-status">
      {STATUS_LABELS[status]}
    </span>
  );
}
