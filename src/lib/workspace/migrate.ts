/**
 * Schema migrations (PRD §2.3: versioned schema, safe migration, preserve the
 * original). Each migration turns version N into N+1 and must be pure and
 * tested with a synthetic fixture of version N. The original file is never
 * overwritten: after a migration the session requires "save as a new file".
 */
import { builtInCategories, directionProblem } from "../categories/taxonomy";
import { randomBytes, toHex } from "../bytes";
import { CURRENT_SCHEMA_VERSION, WORKSPACE_SCHEMA } from "./schema";
import { InvalidWorkspaceContentError } from "./validate";

export type Migration = (document: Record<string, unknown>) => Record<string, unknown>;

/** A fresh random key for account-number fingerprints (32 bytes, hex). */
export function newAccountKey(): string {
  return toHex(randomBytes(32));
}

/**
 * Version 1 → 2 (Phase 2): adds the empty accounts, statements, transactions
 * and CSV layout lists, the import-mode setting (automatic, the PRD default)
 * and a new account-fingerprint key. Nothing existing is changed or removed.
 */
export function migrateV1ToV2(document: Record<string, unknown>): Record<string, unknown> {
  const settings = document.settings;
  return {
    ...document,
    schemaVersion: 2,
    settings: typeof settings === "object" && settings !== null ? { ...settings, importMode: "automatic" } : settings,
    accountKey: newAccountKey(),
    accounts: [],
    statements: [],
    transactions: [],
    csvLayouts: [],
  };
}

const records = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const withFields = (value: unknown, fields: Record<string, unknown>): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value, ...fields } : value;

/**
 * Version 2 → 3 (Phase 3, PDF statements): every account gets an empty list
 * of remembered identities; every existing (CSV) statement gets "no identity
 * recorded, no summary fields, not a PDF, no expected repayment"; and an empty
 * saved-PDF-layout list is added. Existing values are never changed. A
 * non-list (invalid) value is left for validation to reject.
 */
export function migrateV2ToV3(document: Record<string, unknown>): Record<string, unknown> {
  const accounts = Array.isArray(document.accounts) ? records(document.accounts).map((a) => withFields(a, { identityAliases: [] })) : document.accounts;
  const statements = Array.isArray(document.statements)
    ? records(document.statements).map((s) => withFields(s, { identity: null, fields: [], pdf: null, expectedRepayment: null }))
    : document.statements;
  return { ...document, schemaVersion: 3, accounts, statements, pdfLayouts: [] };
}

/**
 * Version 3 → 4 (Phase 4, reconciliation): every transaction gets "no
 * treatment chosen by the owner" (worked out automatically), and empty lists
 * of matched links, dismissed suggestions and exchange rates are added.
 * Matching then runs on the next change, never silently during the upgrade.
 */
export function migrateV3ToV4(document: Record<string, unknown>): Record<string, unknown> {
  const transactions = Array.isArray(document.transactions) ? records(document.transactions).map((t) => withFields(t, { treatment: null })) : document.transactions;
  return { ...document, schemaVersion: 4, transactions, links: [], dismissedMatches: [], fxRates: [] };
}

/** The category key each version-4 owner "counts as" choice becomes. */
export const TREATMENT_TO_CATEGORY: Readonly<Record<string, string>> = {
  spending: "general-spending",
  "fees-interest": "interest-charges",
  "cash-advance": "cash-withdrawal",
  refund: "refund",
  income: "other-income",
  "money-in": "unclassified",
  "money-out": "unclassified",
  transfer: "internal-transfer",
  "card-repayment": "card-repayment",
  "loan-repayment": "loan-repayment",
  "savings-contribution": "savings",
  "savings-withdrawal": "savings",
};

/**
 * Version 4 → 5 (Phase 5, categorisation): the built-in categories are
 * added; each owner "counts as" choice becomes the matching category, chosen
 * by the owner (so it is never overwritten); every other transaction starts
 * with no category, no suggestion and no split. Nothing is categorised
 * automatically during the upgrade: the owner can run the classifier over
 * past transactions with a preview afterwards. Empty lists of rules,
 * beneficiaries and monthly amounts are added.
 */
export function migrateV4ToV5(document: Record<string, unknown>): Record<string, unknown> {
  const at = typeof document.createdAt === "string" ? document.createdAt : new Date(0).toISOString();
  const categories = builtInCategories(at);
  const byKey = new Map(categories.map((x) => [x.key, x.id]));
  const transactions = Array.isArray(document.transactions)
    ? records(document.transactions).map((t) => {
        if (typeof t !== "object" || t === null || Array.isArray(t)) return t;
        const { treatment, ...rest } = t as Record<string, unknown>;
        let key = typeof treatment === "string" ? TREATMENT_TO_CATEGORY[treatment] : undefined;
        let evidence = "Chosen by you before categories were added";
        // Version 4 didn't check direction ("refund" on money out). Such a choice can't stand as a
        // category, so it becomes "Unclassified" (or a plain transfer, for a loan payment coming in)
        // and the owner is asked again, rather than the file failing to open.
        const group = key ? categories.find((x) => x.key === key)?.group : undefined;
        if (key && group && typeof rest.amount === "number" && rest.amount !== 0 && directionProblem(group, rest.amount)) {
          key = treatment === "loan-repayment" ? "internal-transfer" : "unclassified";
          evidence = `Chosen by you before categories were added, as "${String(treatment)}", which doesn't fit money ${rest.amount > 0 ? "coming in" : "going out"}: please check it`;
        }
        const categoryId = key ? byKey.get(key) : undefined;
        const category =
          treatment === null || treatment === undefined
            ? null
            : categoryId
              ? {
                  categoryId,
                  source: "owner",
                  ruleId: null,
                  beneficiaryId: null,
                  note: "",
                  evidence,
                  classifierVersion: null,
                  at: typeof rest.createdAt === "string" ? rest.createdAt : at,
                }
              : treatment; // an unknown value is left for the validator to refuse
        return { ...rest, category, suggestion: null, splits: null };
      })
    : document.transactions;
  return { ...document, schemaVersion: 5, transactions, categories, rules: [], beneficiaries: [], budgets: [] };
}

/**
 * Version 5 → 6 (Phase 6, cash flow and resilience): built-in categories
 * added since version 5 (extra debt repayments) are added; every transaction
 * starts with no spending-type tag; no regular payments are confirmed, no
 * tag rules exist and the cash-flow settings start at their defaults.
 * Nothing about existing figures changes.
 */
export function migrateV5ToV6(document: Record<string, unknown>): Record<string, unknown> {
  const at = typeof document.createdAt === "string" ? document.createdAt : new Date(0).toISOString();
  const existing = Array.isArray(document.categories) ? records(document.categories) : null;
  let categories: unknown = document.categories;
  if (existing) {
    const have = new Set(existing.map((c) => (typeof c === "object" && c !== null ? (c as Record<string, unknown>).key : undefined)));
    const parentIds = new Map<string, unknown>(existing.filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null).map((c) => [String(c.key), c.id]));
    const fresh = builtInCategories(at);
    const freshKey = new Map(fresh.map((c) => [c.id as string, c.key]));
    const added = fresh
      .filter((c) => !have.has(c.key))
      .map((c) => ({ ...c, parentId: c.parentId === null ? null : (parentIds.get(String(freshKey.get(c.parentId))) ?? null) }));
    categories = [...existing, ...added];
  }
  const transactions = Array.isArray(document.transactions)
    ? records(document.transactions).map((t) => (typeof t === "object" && t !== null && !Array.isArray(t) ? { ...(t as Record<string, unknown>), spendingType: null } : t))
    : document.transactions;
  return {
    ...document,
    schemaVersion: 6,
    categories,
    transactions,
    recurring: [],
    spendingTypeRules: [],
    cashflow: { changeThresholdPercent: 10, coverExcludedAccountIds: [], coverReserves: [], essentialMonthly: null }, // coverReserves become earmarks in version 7
  };
}

/**
 * Version 6 → 7 (Phase 7, holdings and property): no assets, debts or
 * valuations exist yet. Each version 6 cover reserve becomes an active
 * earmark ("money set aside") with the same random part of its ID, so it can
 * be traced, dated from the day the workspace was created (reserves had no
 * date; the owner can change it). Earmarks now feed both the cash measures
 * and essential spending cover, so nothing is recorded twice.
 */
export function migrateV6ToV7(document: Record<string, unknown>): Record<string, unknown> {
  const created = typeof document.createdAt === "string" ? document.createdAt : new Date(0).toISOString();
  const cashflow = document.cashflow;
  let nextCashflow: unknown = cashflow;
  let earmarks: unknown[] = [];
  if (typeof cashflow === "object" && cashflow !== null && !Array.isArray(cashflow)) {
    const { coverReserves, ...rest } = cashflow as Record<string, unknown>;
    nextCashflow = rest;
    earmarks = records(coverReserves).map((r) => {
      if (typeof r !== "object" || r === null || Array.isArray(r)) return r;
      const o = r as Record<string, unknown>;
      const note = typeof o.note === "string" ? o.note.trim() : "";
      return {
        id: typeof o.id === "string" ? o.id.replace(/^rsv_/, "ear_") : o.id,
        accountId: o.accountId,
        currency: o.currency,
        amount: o.amount,
        purpose: note === "" ? "Money set aside" : note,
        kind: "reserve",
        from: created.slice(0, 10),
        until: null,
        status: "active",
        statusDate: null,
        createdAt: created,
      };
    });
  }
  return { ...document, schemaVersion: 7, cashflow: nextCashflow, assets: [], liabilities: [], valuations: [], earmarks };
}

/**
 * Version 7 → 8 (Phase 8, planning): children, goals, milestones,
 * allocations and planned items start empty, and the planning settings start
 * with no inflation rate (never filled in for the owner), the "plans +
 * regular payments + normal month" forecast basis with no months or method
 * chosen, and a 24-month horizon. Nothing existing changes.
 */
export function migrateV7ToV8(document: Record<string, unknown>): Record<string, unknown> {
  return {
    ...document,
    schemaVersion: 8,
    planning: { inflationRate: null, inflationBaseDate: null, inflationPeriods: [], forecastBasis: "normal-month", normalMonths: null, normalMethod: null, horizonMonths: 24 },
    children: [],
    goals: [],
    milestones: [],
    allocations: [],
    plannedItems: [],
  };
}

/** Version 8 → 9 (Phase 9): scenarios, assumption packs, decisions and plan snapshots start empty. */
export function migrateV8ToV9(document: Record<string, unknown>): Record<string, unknown> {
  return { ...document, schemaVersion: 9, scenarios: [], assumptionPacks: [], decisions: [], planSnapshots: [] };
}

/**
 * Version 9 → 10 (Phase 10): pay, tax and retirement start empty. Results
 * saved with a scenario and kept copies of a plan say they have none, rather
 * than being worked out again.
 */
export function migrateV9ToV10(document: Record<string, unknown>): Record<string, unknown> {
  const none = { pay: null, retirement: null };
  return {
    ...document,
    schemaVersion: 10,
    scenarios: records(document.scenarios).map((s) => {
      const versions = records((s as Record<string, unknown> | null)?.versions).map((v) => {
        const { plan, outcome } = (v ?? {}) as Record<string, unknown>;
        return withFields(v, { plan: withFields(plan, none), outcome: withFields(outcome, none) });
      });
      return withFields(s, { versions });
    }),
    planSnapshots: records(document.planSnapshots).map((p) => withFields(p, { retirement: null })),
    jobs: [],
    taxProfiles: [],
    pensionIncomes: [],
    pensionPots: [],
    retirement: null,
    taxYears: [],
  };
}

/** Version 10 → 11: the display follows the computer until the owner picks light or dark. */
export function migrateV10ToV11(document: Record<string, unknown>): Record<string, unknown> {
  return { ...document, schemaVersion: 11, settings: withFields(document.settings, { display: "system" }) };
}

/** Registry keyed by the version a migration upgrades FROM. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = { 1: migrateV1ToV2, 2: migrateV2ToV3, 3: migrateV3ToV4, 4: migrateV4ToV5, 5: migrateV5ToV6, 6: migrateV6ToV7, 7: migrateV7ToV8, 8: migrateV8ToV9, 9: migrateV9ToV10, 10: migrateV10ToV11 };

export class NewerWorkspaceError extends Error {
  constructor(readonly version: number) {
    super(`This workspace was saved by a newer version of the app (data version ${version}).`);
    this.name = "NewerWorkspaceError";
  }
}

export interface MigrationResult {
  readonly document: Record<string, unknown>;
  /** Version the file was written in. */
  readonly fromVersion: number;
  readonly migrated: boolean;
}

export function migrateToCurrent(
  raw: unknown,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  currentVersion: number = CURRENT_SCHEMA_VERSION,
): MigrationResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new InvalidWorkspaceContentError("workspace", "expected an object");
  }
  let document = raw as Record<string, unknown>;
  if (document.schema !== WORKSPACE_SCHEMA) {
    throw new InvalidWorkspaceContentError("workspace.schema", "not a Household Finance workspace");
  }
  const fromVersion = document.schemaVersion;
  if (typeof fromVersion !== "number" || !Number.isInteger(fromVersion) || fromVersion < 1) {
    throw new InvalidWorkspaceContentError("workspace.schemaVersion", "missing or invalid");
  }
  if (fromVersion > currentVersion) throw new NewerWorkspaceError(fromVersion);

  for (let version = fromVersion; version < currentVersion; version++) {
    const step = migrations[version];
    if (!step) {
      throw new InvalidWorkspaceContentError("workspace.schemaVersion", `no upgrade available from version ${version}`);
    }
    document = step(structuredClone(document));
    if (document.schemaVersion !== version + 1) {
      throw new InvalidWorkspaceContentError("workspace.schemaVersion", `upgrade from ${version} did not produce ${version + 1}`);
    }
  }
  return { document, fromVersion, migrated: fromVersion !== currentVersion };
}
