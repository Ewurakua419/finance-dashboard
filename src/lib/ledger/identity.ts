/**
 * Privacy-preserving account identity (PRD §4.1, Appendix A "owner-generated
 * alias/local fingerprint").
 *
 * An account or card number is reduced to:
 *  - a fingerprint: HMAC-SHA256 of its digits, keyed with the workspace's own
 *    random 32-byte key (so the same number gives a different fingerprint in
 *    another workspace, and the fingerprint can't be reversed with a table of
 *    possible numbers without that key); and
 *  - the last four digits, for masked display ("••1234").
 * The full number is used only in memory while a file is read, and is never
 * stored, shown, logged or exported.
 *
 * Only the account (or card) number is fingerprinted, not the sort code, so a
 * number typed by the owner matches the same number in a bank export.
 */
import { toHex, utf8Encode } from "../bytes";
import type { AccountIdentity } from "../workspace/schema";
import { digitsOnly, ValueError } from "./values";

export const MIN_ACCOUNT_DIGITS = 4;
export const MAX_ACCOUNT_DIGITS = 19;

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Digits of an account or card number, validated. Spaces, dashes and asterisks are ignored. */
export function normaliseAccountNumber(raw: string): string {
  const digits = digitsOnly(raw);
  if (digits.length < MIN_ACCOUNT_DIGITS || digits.length > MAX_ACCOUNT_DIGITS) {
    throw new ValueError(`an account or card number has ${MIN_ACCOUNT_DIGITS} to ${MAX_ACCOUNT_DIGITS} digits`);
  }
  return digits;
}

export async function accountIdentity(accountKeyHex: string, raw: string): Promise<AccountIdentity> {
  const digits = normaliseAccountNumber(raw);
  const key = await crypto.subtle.importKey("raw", hexToBytes(accountKeyHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, utf8Encode(`account-number:v1:${digits}`));
  return { fingerprint: toHex(new Uint8Array(mac)), last4: digits.slice(-4) };
}

/** "••1234", or null when there is no identity. */
export function maskedNumber(identity: AccountIdentity | null): string | null {
  return identity ? `••${identity.last4}` : null;
}
