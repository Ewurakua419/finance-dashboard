/**
 * Payee normalisation (PRD §6.2 "separate payee normalisation from purpose
 * inference … variants/abbreviations, punctuation, case, bank prefixes and
 * payment-channel suffixes"). Descriptions become whole words: upper case,
 * accents and apostrophes removed, "&" as AND, split on anything that isn't a
 * letter or digit. The payee is what is left after the bank's own words
 * (CARD PAYMENT TO, DD, FPO…), dates, card digits and reference numbers are
 * taken away. Matching is always on whole words in order, never substrings
 * or patterns, so "EE" can never match inside "FEES".
 */

export type Channel = "direct-debit" | "standing-order" | "card" | "transfer" | "credit" | "cash-machine" | null;

/** Upper-case whole words. */
export function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/['’`]/g, "")
    .replace(/&/g, " AND ")
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 0);
}

const MONTHS = new Set(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "SEPT", "OCT", "NOV", "DEC", "JANUARY", "FEBRUARY", "MARCH", "APRIL", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"]);

/** The bank's own words at the start of a description, longest first. */
const LEADING_PHRASES: readonly string[][] = [
  "DIRECT DEBIT PAYMENT TO",
  "DIRECT DEBIT TO",
  "DIRECT DEBIT",
  "STANDING ORDER TO",
  "STANDING ORDER",
  "CARD PAYMENT TO",
  "CARD PAYMENT AT",
  "CARD PAYMENT",
  "CONTACTLESS PAYMENT",
  "CONTACTLESS",
  "DEBIT CARD PAYMENT",
  "FASTER PAYMENTS RECEIPT FROM",
  "FASTER PAYMENTS RECEIPT",
  "FASTER PAYMENT TO",
  "FASTER PAYMENT FROM",
  "FASTER PAYMENT",
  "BILL PAYMENT TO",
  "BILL PAYMENT",
  "BANK GIRO CREDIT",
  "PAYMENT TO",
  "PAYMENT FROM",
  "TRANSFER TO",
  "TRANSFER FROM",
  "ONLINE PAYMENT TO",
  "ONLINE PAYMENT",
  "MOBILE PAYMENT TO",
  "DD",
  "DDR",
  "SO",
  "STO",
  "FPO",
  "FPI",
  "BGC",
  "BP",
  "OBP",
  "IBP",
  "DEB",
  "POS",
  "VIS",
  "VISA",
  "CPT",
  "TFR",
  "CR",
  "DR",
  "CHQ",
].map((p) => p.split(" "));

const CHANNEL_CODES: Readonly<Record<string, Exclude<Channel, null>>> = {
  DD: "direct-debit",
  DDR: "direct-debit",
  "DIRECT DEBIT": "direct-debit",
  SO: "standing-order",
  STO: "standing-order",
  DEB: "card",
  POS: "card",
  VIS: "card",
  VISA: "card",
  CARD: "card",
  FPO: "transfer",
  FPI: "transfer",
  TFR: "transfer",
  BP: "transfer",
  OBP: "transfer",
  IBP: "transfer",
  BGC: "credit",
  BACS: "credit",
  CR: "credit",
  CPT: "cash-machine",
  ATM: "cash-machine",
  CASH: "cash-machine",
};

function startsWith(list: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= list.length && prefix.every((w, i) => list[i] === w);
}

/** Does `phrase` occur in `list` as whole consecutive words? */
export function containsPhrase(list: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0 || phrase.length > list.length) return false;
  outer: for (let i = 0; i + phrase.length <= list.length; i++) {
    for (let j = 0; j < phrase.length; j++) if (list[i + j] !== phrase[j]) continue outer;
    return true;
  }
  return false;
}

const isDay = (w: string | undefined) => w !== undefined && /^\d{1,2}$/.test(w) && Number(w) >= 1 && Number(w) <= 31;
const isYear = (w: string | undefined) => w !== undefined && /^(\d{2}|\d{4})$/.test(w);

/** The payee words of a description: bank words, dates, card digits and references removed. */
export function payeeWords(description: string): string[] {
  let list = words(description);
  // Bank words at the start, repeatedly ("DD DIRECT DEBIT ...", ")))" leaves nothing).
  for (let changed = true; changed && list.length > 1; ) {
    changed = false;
    for (const phrase of LEADING_PHRASES) {
      if (startsWith(list, phrase) && list.length > phrase.length) {
        list = list.slice(phrase.length);
        changed = true;
        break;
      }
    }
  }
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i] as string;
    // "ON 12 MAR 26", "12 MAR", "12MAR26"
    if (w === "ON" && isDay(list[i + 1]) && MONTHS.has(list[i + 2] ?? "")) {
      i += isYear(list[i + 3]) ? 3 : 2;
      continue;
    }
    if (isDay(w) && MONTHS.has(list[i + 1] ?? "")) {
      i += isYear(list[i + 2]) ? 2 : 1;
      continue;
    }
    if (/^\d{1,2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\d{0,4}$/.test(w)) continue;
    // "CD 1234" card digits
    if (w === "CD" && /^\d{4}$/.test(list[i + 1] ?? "")) {
      i += 1;
      continue;
    }
    if (/^\d+$/.test(w)) continue; // store numbers, amounts, references
    if ((w.match(/\d/g) ?? []).length >= 4) continue; // reference codes such as AB12CD34
    out.push(w);
  }
  return out.length > 0 ? out : list.filter((w) => !/^\d+$/.test(w));
}

export const payeeKey = (description: string): string => payeeWords(description).join(" ");

/** How the money moved, from the type code or the description's leading words. */
export function channelOf(description: string, typeCode: string | null): Channel {
  const code = typeCode ? words(typeCode).join(" ") : "";
  if (code && CHANNEL_CODES[code]) return CHANNEL_CODES[code];
  if (typeCode && typeCode.includes(")))")) return "card";
  const list = words(description);
  if (startsWith(list, ["DIRECT", "DEBIT"]) || startsWith(list, ["DD"]) || startsWith(list, ["DDR"])) return "direct-debit";
  if (startsWith(list, ["STANDING", "ORDER"]) || startsWith(list, ["SO"]) || startsWith(list, ["STO"])) return "standing-order";
  if (startsWith(list, ["CARD", "PAYMENT"]) || startsWith(list, ["CONTACTLESS"]) || startsWith(list, ["DEB"]) || startsWith(list, ["POS"]) || startsWith(list, ["VIS"])) return "card";
  if (containsPhrase(list, ["CASH", "WITHDRAWAL"]) || startsWith(list, ["CPT"]) || startsWith(list, ["ATM"]) || containsPhrase(list, ["CASHPOINT"])) return "cash-machine";
  if (startsWith(list, ["FASTER", "PAYMENT"]) || startsWith(list, ["FPO"]) || startsWith(list, ["FPI"]) || startsWith(list, ["BILL", "PAYMENT"]) || startsWith(list, ["TFR"]) || startsWith(list, ["BP"])) return "transfer";
  if (startsWith(list, ["BGC"]) || startsWith(list, ["BANK", "GIRO", "CREDIT"])) return "credit";
  return null;
}

/** Words that can't on their own identify a payee (§6.5 "do not apply overly broad or empty rules"). */
export const GENERIC_WORDS = new Set([
  "A", "AN", "THE", "AND", "OF", "TO", "FROM", "FOR", "AT", "ON", "IN", "BY", "REF", "REFERENCE",
  "PAYMENT", "PAYMENTS", "CARD", "DEBIT", "CREDIT", "DIRECT", "TRANSFER", "BANK", "ONLINE", "MOBILE",
  "LTD", "LIMITED", "PLC", "LLP", "CO", "UK", "GB", "GBR", "INTERNATIONAL", "GROUP", "SERVICES", "SERVICE",
  "DD", "SO", "FPO", "FPI", "BGC", "BP", "DEB", "POS", "VIS", "VISA", "CR", "DR", "TFR", "CHQ",
  "STORE", "STORES", "SHOP", "WWW", "COM", "NET", "ORG", "PAY", "MONEY", "CASH", "FEE", "FEES",
]);

/** A rule payee as typed or chosen by the owner, in the stored normal form. */
export const normaliseRulePayee = (text: string): string => words(text).join(" ");

/**
 * Why a rule payee is too broad or malformed (§6.5), or null when it is safe.
 * Short payees (fewer than 4 letters, e.g. "EE") are allowed only when the
 * rule is also narrowed to one direction and one account.
 */
export function rulePayeeProblem(payee: string, narrowed: boolean, maxWords: number): string | null {
  const list = payee.split(" ").filter(Boolean);
  if (list.length === 0) return "Choose at least one word of the payee's name.";
  if (payee !== normaliseRulePayee(payee)) return "The payee must be whole words in capitals, separated by single spaces.";
  if (list.length > maxWords) return `Use at most ${maxWords} words of the payee's name.`;
  if (list.every((w) => GENERIC_WORDS.has(w) || /^\d+$/.test(w))) {
    return `"${payee}" is too general on its own (it would match many unrelated payments). Add a word that names the payee.`;
  }
  const letters = list.join("").replace(/[^A-Z]/g, "").length;
  if (letters < 2) return "The payee needs at least two letters.";
  if (letters < 4 && !narrowed) return `"${payee}" is short, so the rule must also say money in or out and which account, to avoid matching unrelated payments.`;
  return null;
}
