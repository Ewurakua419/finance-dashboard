/**
 * Passphrase strength assessment (OWASP A07:2025; owner decision 26/12/2026:
 * minimum 12 characters, live strength rating, very weak passphrases refused).
 *
 * This is a deliberately conservative, dependency-free estimator. It assumes an
 * attacker tries common passwords, keyboard runs, sequences, repeats and
 * dictionary words first, and credits word-based passphrases only ~11 bits per
 * word (as if words came from a small vocabulary). Estimates are guidance,
 * not guarantees.
 */
import { COMMON_PASSWORDS } from "./common-passwords";

export const MIN_LENGTH = 12;
export const MIN_ACCEPTABLE_BITS = 40;

export type StrengthLabel = "Too weak" | "Fair" | "Good" | "Strong";

export interface PassphraseAssessment {
  readonly acceptable: boolean;
  /** 0 = too weak … 3 = strong */
  readonly score: 0 | 1 | 2 | 3;
  readonly label: StrengthLabel;
  readonly estimatedBits: number;
  /** Plain-English reasons it is refused (empty when acceptable). */
  readonly problems: readonly string[];
  /** Plain-English suggestions to make it stronger. */
  readonly suggestions: readonly string[];
}

const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890", "qwertzuiop", "azertyuiop"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";
const BITS_PER_WORD = 11;

/** Length in Unicode code points after NFC normalisation (what the user sees). */
export function passphraseLength(passphrase: string): number {
  return [...passphrase.normalize("NFC")].length;
}

function isRunOf(text: string, source: string): boolean {
  if (text.length < 3) return false;
  const reversed = [...source].reverse().join("");
  return source.includes(text) || reversed.includes(text);
}

/** Characters left after collapsing repeats and runs (aaa, abc, 321, qwe). */
function effectiveLength(chars: string[]): number {
  let effective = 0;
  for (let i = 0; i < chars.length; i++) {
    const prev2 = i >= 2 ? `${chars[i - 2]}${chars[i - 1]}${chars[i]}`.toLowerCase() : "";
    const repeated = i >= 2 && chars[i] === chars[i - 1] && chars[i] === chars[i - 2];
    const inRun =
      prev2.length === 3 &&
      (isRunOf(prev2, ALPHABET) || isRunOf(prev2, DIGITS) || KEYBOARD_ROWS.some((row) => isRunOf(prev2, row)));
    // Predictable characters still add a little, never nothing.
    effective += repeated || inRun ? 0.25 : 1;
  }
  return effective;
}

function characterPoolSize(text: string): number {
  let pool = 0;
  if (/[a-z]/.test(text)) pool += 26;
  if (/[A-Z]/.test(text)) pool += 26;
  if (/[0-9]/.test(text)) pool += 10;
  if (/[ !-/:-@[-`{-~]/.test(text)) pool += 33;
   
  if (/[^\x00-\x7f]/.test(text)) pool += 100;
  return Math.max(pool, 1);
}

function wordsOf(text: string): string[] {
  return text
    .split(/[\s\-_.,;:+/]+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** The passphrase with leading/trailing digits and symbols stripped, lowercased. */
function core(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
}

function isCommon(text: string): boolean {
  const lower = text.toLowerCase();
  const stripped = core(text);
  const squashed = lower.replace(/[^\p{L}\p{N}]/gu, "");
  return COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(squashed) || (stripped.length > 0 && COMMON_PASSWORDS.has(stripped));
}

/** Text made of one short unit repeated, e.g. "abcabcabcabc" or "dogdogdogdog". */
function isRepeatedUnit(text: string): boolean {
  const lower = text.toLowerCase();
  for (let size = 1; size <= lower.length / 2; size++) {
    if (lower.length % size !== 0) continue;
    if (lower.slice(0, size).repeat(lower.length / size) === lower) return true;
  }
  return false;
}

function isSequenceOnly(text: string): boolean {
  const lower = text.toLowerCase().replace(/\s/g, "");
  if (lower.length < 6) return false;
  const sources = [ALPHABET, DIGITS, ...KEYBOARD_ROWS];
  const doubled = sources.flatMap((s) => [s.repeat(4), [...s].reverse().join("").repeat(4)]);
  return doubled.some((s) => s.includes(lower));
}

export function assessPassphrase(passphrase: string): PassphraseAssessment {
  const normalised = passphrase.normalize("NFC");
  const chars = [...normalised];
  const length = chars.length;
  const problems: string[] = [];
  const suggestions: string[] = [];

  if (length < MIN_LENGTH) {
    problems.push(`Use at least ${MIN_LENGTH} characters (currently ${length}).`);
  }
  if (normalised.trim() !== normalised) {
    suggestions.push("Spaces at the start or end are easy to forget when unlocking.");
  }
  if (length > 0 && isCommon(normalised)) {
    problems.push("This is a commonly used password, so it would be guessed quickly.");
  }
  if (length >= 4 && isRepeatedUnit(normalised)) {
    problems.push("It repeats the same characters or word over and over.");
  }
  if (isSequenceOnly(normalised)) {
    problems.push("It is a simple sequence or keyboard pattern (like 1234 or qwerty).");
  }

  const words = wordsOf(normalised);
  const wordShaped = words.length >= 3 && words.every((w) => /^\p{L}{3,}$/u.test(w));
  const distinctWords = new Set(words.map((w) => w.toLowerCase())).size;
  const charsetBits = effectiveLength(chars) * Math.log2(characterPoolSize(normalised));
  const wordBits = distinctWords * BITS_PER_WORD + (/[A-Z0-9]/.test(normalised) ? 4 : 0);
  let bits = wordShaped ? Math.min(charsetBits, wordBits) : charsetBits;
  if (problems.length > 0) bits = Math.min(bits, MIN_ACCEPTABLE_BITS - 1);
  bits = Math.max(0, Math.round(bits));

  if (problems.length === 0 && bits < MIN_ACCEPTABLE_BITS) {
    problems.push("It would be too easy to guess. Make it longer or less predictable.");
  }

  const acceptable = problems.length === 0;
  const score: PassphraseAssessment["score"] = !acceptable ? 0 : bits >= 80 ? 3 : bits >= 60 ? 2 : 1;
  const label: StrengthLabel = (["Too weak", "Fair", "Good", "Strong"] as const)[score];

  if (score < 3) {
    if (wordShaped && distinctWords < 6) suggestions.push("Add another unrelated word or two.");
    else if (!wordShaped) suggestions.push("Try four or more random, unrelated words that mean nothing to anyone else.");
  }
  suggestions.push("Write it down and keep it somewhere safe: a forgotten passphrase cannot be recovered.");

  return { acceptable, score, label, estimatedBits: bits, problems, suggestions };
}
