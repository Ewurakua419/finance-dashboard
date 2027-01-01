/**
 * Stable record identifiers (PRD §2.1 "Use exact stable IDs (not account
 * names) to join and deduplicate", Appendix A).
 *
 * An ID is "<kind>_<uuid v4>", generated with the platform's cryptographically
 * secure random source. The prefix makes IDs self-describing in audit logs
 * and exports and lets the type system stop an account ID being used where a
 * transaction ID is expected.
 */

export const ID_KINDS = {
  household: "hh",
  person: "per",
  account: "acct",
  statement: "stmt",
  import: "imp",
  transaction: "txn",
  transactionPart: "part",
  rule: "rule",
  asset: "asset",
  liability: "debt",
  valuation: "val",
  child: "child",
  goal: "goal",
  milestone: "ms",
  earmark: "ear",
  allocation: "alc",
  commitment: "cmt",
  scenario: "scn",
  assumptionPack: "pack",
  decision: "dcn",
  planSnapshot: "snap",
  report: "rpt",
  reviewIssue: "iss",
  csvLayout: "lay",
  pdfLayout: "play",
  link: "lnk",
  fxRate: "fx",
  category: "cat",
  beneficiary: "ben",
  budget: "bud",
  recurring: "rec",
  tagRule: "tag",
  reserve: "rsv",
  job: "job",
  pensionIncome: "pinc",
  taxYear: "tax",
  ratePeriod: "rate",
  holdingLine: "line",
  debtEvent: "dev",
  audit: "aud",
} as const;

export type IdKind = keyof typeof ID_KINDS;
type Prefix<K extends IdKind> = (typeof ID_KINDS)[K];

declare const idBrand: unique symbol;
export type Id<K extends IdKind> = `${Prefix<K>}_${string}` & { readonly [idBrand]: K };

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class InvalidIdError extends Error {
  constructor(value: string, kind: IdKind) {
    super(`"${value}" is not a valid ${kind} identifier.`);
    this.name = "InvalidIdError";
  }
}

/** Generate a new random identifier of the given kind. */
export function newId<K extends IdKind>(kind: K): Id<K> {
  return `${ID_KINDS[kind]}_${globalThis.crypto.randomUUID()}` as Id<K>;
}

export function isId<K extends IdKind>(kind: K, value: unknown): value is Id<K> {
  if (typeof value !== "string") return false;
  const prefix = `${ID_KINDS[kind]}_`;
  return value.startsWith(prefix) && UUID_V4.test(value.slice(prefix.length));
}

/** Validate an identifier read from untrusted storage or an import file. */
export function parseId<K extends IdKind>(kind: K, value: unknown): Id<K> {
  if (!isId(kind, value)) throw new InvalidIdError(String(value), kind);
  return value;
}
