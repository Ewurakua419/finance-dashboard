/**
 * Overlapping statements (PRD §4.4, T03): re-importing overlapping periods,
 * or a CSV and a PDF of the same month, must not multiply rows, while two
 * genuine identical payments on the same day must both remain.
 *
 * Every row of every file is kept as evidence. Within one account, rows are
 * compared by (date, amount, normalised description). Statements are taken in
 * import order. If a later statement has n rows with a key and the earlier
 * statements already show m visible rows with that key, the first min(n, m)
 * of the later rows are marked `duplicateOf` an earlier row and hidden from
 * totals; the rest are new. Identical rows within ONE statement never hide
 * each other, because one statement lists each payment once.
 *
 * The links are recomputed from scratch after every import, deletion or
 * reassignment, so deleting the earlier statement brings its twins back.
 */
import type { Id } from "../ids";
import type { Statement, Transaction, WorkspaceDocument } from "../workspace/schema";

export function normaliseDescription(description: string): string {
  return description
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

export function duplicateKey(t: Pick<Transaction, "date" | "amount" | "description">): string {
  return `${t.date}|${t.amount}|${normaliseDescription(t.description)}`;
}

/**
 * Import order. Statements from one batch share an import time; the sort is
 * stable and the workspace keeps statements in the order they were added, so
 * the file uploaded first keeps the visible rows.
 */
function statementOrder(a: Statement, b: Statement): number {
  return a.importedAt === b.importedAt ? 0 : a.importedAt < b.importedAt ? -1 : 1;
}

/** Recompute duplicate links for the given accounts (all accounts when omitted). */
export function recomputeDuplicates(doc: WorkspaceDocument, accountIds?: ReadonlySet<string>): WorkspaceDocument {
  const statements = [...doc.statements].filter((s) => s.accountId !== null && (!accountIds || accountIds.has(s.accountId))).sort(statementOrder);
  const rowsByStatement = new Map<string, Transaction[]>();
  for (const t of doc.transactions) {
    if (t.origin !== "import" || t.statementId === null || t.accountId === null) continue;
    if (accountIds && !accountIds.has(t.accountId)) continue;
    const list = rowsByStatement.get(t.statementId);
    if (list) list.push(t);
    else rowsByStatement.set(t.statementId, [t]);
  }

  const links = new Map<string, Id<"transaction"> | null>();
  const visibleByAccount = new Map<string, Map<string, Id<"transaction">[]>>();
  for (const statement of statements) {
    const accountId = statement.accountId as string;
    let visible = visibleByAccount.get(accountId);
    if (!visible) visibleByAccount.set(accountId, (visible = new Map()));
    const rows = (rowsByStatement.get(statement.id) ?? []).sort((a, b) => (a.sourceRow ?? 0) - (b.sourceRow ?? 0));
    const used = new Map<string, number>();
    const newlyVisible: Array<[string, Id<"transaction">]> = [];
    for (const row of rows) {
      const key = duplicateKey(row);
      const earlier = visible.get(key) ?? [];
      const index = used.get(key) ?? 0;
      if (index < earlier.length) {
        links.set(row.id, earlier[index] as Id<"transaction">);
        used.set(key, index + 1);
      } else {
        links.set(row.id, null);
        newlyVisible.push([key, row.id]);
      }
    }
    for (const [key, id] of newlyVisible) {
      const list = visible.get(key);
      if (list) list.push(id);
      else visible.set(key, [id]);
    }
  }

  let changed = false;
  const transactions = doc.transactions.map((t) => {
    if (!links.has(t.id)) {
      // Unassigned statements and manual entries are never duplicates.
      if (t.duplicateOf !== null && (t.accountId === null || !accountIds || accountIds.has(t.accountId))) {
        changed = true;
        return { ...t, duplicateOf: null };
      }
      return t;
    }
    const link = links.get(t.id) ?? null;
    if (link === t.duplicateOf) return t;
    changed = true;
    return { ...t, duplicateOf: link };
  });
  return changed ? { ...doc, transactions } : doc;
}

/** Transactions that count: everything except hidden duplicate rows. */
export function isCounted(t: Transaction): boolean {
  return t.duplicateOf === null;
}
