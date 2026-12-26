/**
 * Encrypted workspace container, format version 1 (PRD §3.4, S-04;
 * OWASP A04:2025 Cryptographic Failures).
 *
 * Key hierarchy
 *   passphrase ──PBKDF2-SHA256 (600,000 iterations, 16-byte random salt)──► 256-bit master secret
 *   master secret is imported as a non-extractable HKDF key and the raw bits are wiped.
 *   For EVERY encryption: HKDF-SHA256(master, fresh 32-byte random salt, info) ──► AES-256-GCM key,
 *   used once with a fresh 96-bit random nonce.
 *
 * So each save has a unique salt, key and nonce without keeping the passphrase
 * in memory, and GCM nonce reuse cannot happen even across thousands of saves.
 *
 * File layout (all integers big-endian), 77-byte header followed by ciphertext:
 *   0  magic          8  "HFINWKSP"
 *   8  format version 2  = 1
 *  10  kdf id         1  = 1 (PBKDF2-SHA256)
 *  11  iterations     4
 *  15  kdf salt       16
 *  31  hkdf salt      32
 *  63  cipher id      1  = 1 (AES-256-GCM)
 *  64  nonce          12
 *  76  flags          1  bit 0 = plaintext is gzip-compressed
 *  77  ciphertext || 16-byte GCM tag
 * The whole header is GCM additional authenticated data, so changing any
 * header byte (iterations, salts, flags) makes decryption fail.
 *
 * Note: the PRD mentions a prior workspace format that also used AES-256-GCM
 * with PBKDF2-SHA256/600,000. Its byte layout is not available to this
 * project, so reading those files needs a synthetic legacy fixture first.
 */
import { type Bytes, allocBytes, bytesEqual, concatBytes, randomBytes, toBytes, utf8Encode, wipe } from "../bytes";
import { DecompressedTooLargeError, gunzip, gzip } from "./compression";

export const MAGIC = utf8Encode("HFINWKSP");
export const FORMAT_VERSION = 1;
export const KDF_PBKDF2_SHA256 = 1;
export const CIPHER_AES_256_GCM = 1;
export const FLAG_GZIP = 0b0000_0001;

/** Production iteration count (PRD §3.4). */
export const KDF_ITERATIONS = 600_000;
/** Refuse files demanding more work than this (denial-of-service guard). */
export const MAX_KDF_ITERATIONS = 10_000_000;
export const KDF_SALT_BYTES = 16;
export const HKDF_SALT_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const HEADER_BYTES = 8 + 2 + 1 + 4 + KDF_SALT_BYTES + HKDF_SALT_BYTES + 1 + NONCE_BYTES + 1;

/** Largest workspace file accepted (PRD §3.4 "oversized files refused"). */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;
/** Largest decrypted content accepted after decompression. */
export const MAX_PLAINTEXT_BYTES = 512 * 1024 * 1024;

const HKDF_INFO = utf8Encode("household-finance/workspace/v1/aes-256-gcm");

export type WorkspaceFormatProblem =
  | "too-large"
  | "truncated"
  | "not-a-workspace"
  | "unsupported-version"
  | "unsafe-parameters";

/** The file is not a usable workspace container (checked before any decryption). */
export class WorkspaceFormatError extends Error {
  constructor(readonly problem: WorkspaceFormatProblem, detail: string) {
    super(detail);
    this.name = "WorkspaceFormatError";
  }
}

/**
 * Authentication failed. AES-GCM cannot tell a wrong passphrase from a
 * tampered or corrupted file, and saying which would help an attacker, so
 * both produce this one error.
 */
export class WorkspaceDecryptError extends Error {
  constructor() {
    super("Wrong passphrase, or the file has been damaged or changed.");
    this.name = "WorkspaceDecryptError";
  }
}

export interface KdfParams {
  readonly iterations: number;
  readonly salt: Bytes;
}

/** Non-extractable master key plus the parameters needed to re-derive it. */
export interface MasterKey {
  readonly key: CryptoKey;
  readonly kdf: KdfParams;
}

export interface WorkspaceHeader {
  readonly formatVersion: number;
  readonly kdf: KdfParams;
  readonly hkdfSalt: Bytes;
  readonly nonce: Bytes;
  readonly compressed: boolean;
  readonly raw: Bytes;
}

export interface ParseOptions {
  /** Lowest iteration count accepted. Defaults to KDF_ITERATIONS. Tests may lower it. */
  minIterations?: number;
}

const subtle = () => globalThis.crypto.subtle;

export function newKdfParams(iterations: number = KDF_ITERATIONS): KdfParams {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_KDF_ITERATIONS) {
    throw new RangeError("Iteration count out of range");
  }
  return { iterations, salt: randomBytes(KDF_SALT_BYTES) };
}

/**
 * Derive the master key from a passphrase. The passphrase is Unicode-NFC
 * normalised so the same text typed on different keyboards gives the same key.
 */
export async function deriveMasterKey(passphrase: string, kdf: KdfParams): Promise<MasterKey> {
  const passphraseBytes = utf8Encode(passphrase.normalize("NFC"));
  try {
    const base = await subtle().importKey("raw", passphraseBytes, "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(
      await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: kdf.salt, iterations: kdf.iterations }, base, 256),
    );
    try {
      const key = await subtle().importKey("raw", bits, "HKDF", false, ["deriveKey"]);
      return { key, kdf: { iterations: kdf.iterations, salt: toBytes(kdf.salt) } };
    } finally {
      wipe(bits);
    }
  } finally {
    wipe(passphraseBytes);
  }
}

async function contentKey(master: MasterKey, hkdfSalt: Bytes, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: hkdfSalt, info: HKDF_INFO },
    master.key,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

function encodeHeader(h: Omit<WorkspaceHeader, "raw" | "formatVersion">): Bytes {
  const out = allocBytes(HEADER_BYTES);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint16(8, FORMAT_VERSION);
  view.setUint8(10, KDF_PBKDF2_SHA256);
  view.setUint32(11, h.kdf.iterations);
  out.set(h.kdf.salt, 15);
  out.set(h.hkdfSalt, 31);
  view.setUint8(63, CIPHER_AES_256_GCM);
  out.set(h.nonce, 64);
  view.setUint8(76, h.compressed ? FLAG_GZIP : 0);
  return out;
}

/** Read and validate the header without decrypting. Safe on untrusted input. */
export function parseHeader(file: Uint8Array, options: ParseOptions = {}): WorkspaceHeader {
  if (file.length > MAX_FILE_BYTES) {
    throw new WorkspaceFormatError("too-large", `The file is larger than the ${MAX_FILE_BYTES / (1024 * 1024)} MB limit.`);
  }
  if (file.length < MAGIC.length || !bytesEqual(file.subarray(0, MAGIC.length), MAGIC)) {
    throw new WorkspaceFormatError("not-a-workspace", "This is not a Household Finance workspace file.");
  }
  if (file.length < HEADER_BYTES + TAG_BYTES) {
    throw new WorkspaceFormatError("truncated", "The file is incomplete.");
  }
  const raw = toBytes(file.subarray(0, HEADER_BYTES));
  const view = new DataView(raw.buffer);
  const formatVersion = view.getUint16(8);
  if (formatVersion !== FORMAT_VERSION) {
    throw new WorkspaceFormatError(
      "unsupported-version",
      formatVersion > FORMAT_VERSION
        ? "This workspace was saved by a newer version of the app."
        : "This workspace uses a format this version cannot read.",
    );
  }
  const kdfId = view.getUint8(10);
  const cipherId = view.getUint8(63);
  const flags = view.getUint8(76);
  const iterations = view.getUint32(11);
  const minIterations = options.minIterations ?? KDF_ITERATIONS;
  if (kdfId !== KDF_PBKDF2_SHA256 || cipherId !== CIPHER_AES_256_GCM || (flags & ~FLAG_GZIP) !== 0) {
    throw new WorkspaceFormatError("unsafe-parameters", "The file uses unsupported security settings.");
  }
  if (iterations < minIterations || iterations > MAX_KDF_ITERATIONS) {
    throw new WorkspaceFormatError("unsafe-parameters", "The file's key-strengthening setting is outside the allowed range.");
  }
  return {
    formatVersion,
    kdf: { iterations, salt: toBytes(raw.subarray(15, 31)) },
    hkdfSalt: toBytes(raw.subarray(31, 63)),
    nonce: toBytes(raw.subarray(64, 76)),
    compressed: (flags & FLAG_GZIP) !== 0,
    raw,
  };
}

export interface EncryptOptions {
  compress?: boolean;
}

/** Encrypt plaintext into a complete workspace file. */
export async function encryptWorkspace(plaintext: Bytes, master: MasterKey, options: EncryptOptions = {}): Promise<Bytes> {
  const compressed = options.compress ?? true;
  const hkdfSalt = randomBytes(HKDF_SALT_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const header = encodeHeader({ kdf: master.kdf, hkdfSalt, nonce, compressed });
  const body = compressed ? await gzip(plaintext) : plaintext;
  const key = await contentKey(master, hkdfSalt, "encrypt");
  const ciphertext = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv: nonce, additionalData: header, tagLength: 128 }, key, body),
  );
  return concatBytes(header, ciphertext);
}

/** Decrypt a workspace file with a master key derived from its header's KDF parameters. */
export async function decryptWorkspace(file: Uint8Array, master: MasterKey, options: ParseOptions = {}): Promise<Bytes> {
  const header = parseHeader(file, options);
  if (!bytesEqual(header.kdf.salt, master.kdf.salt) || header.kdf.iterations !== master.kdf.iterations) {
    // Key was derived for a different file; treat exactly like a wrong passphrase.
    throw new WorkspaceDecryptError();
  }
  const key = await contentKey(master, header.hkdfSalt, "decrypt");
  let body: Bytes;
  try {
    body = toBytes(
      await subtle().decrypt(
        { name: "AES-GCM", iv: header.nonce, additionalData: header.raw, tagLength: 128 },
        key,
        toBytes(file.subarray(HEADER_BYTES)),
      ),
    );
  } catch {
    throw new WorkspaceDecryptError();
  }
  if (!header.compressed) {
    if (body.length > MAX_PLAINTEXT_BYTES) throw new WorkspaceFormatError("too-large", "The decrypted content is too large.");
    return body;
  }
  try {
    return await gunzip(body, MAX_PLAINTEXT_BYTES);
  } catch (error) {
    if (error instanceof DecompressedTooLargeError) {
      throw new WorkspaceFormatError("too-large", "The decrypted content is too large.");
    }
    // Authenticated but not valid gzip: only possible if written by faulty software.
    throw new WorkspaceDecryptError();
  }
}

/** Convenience: derive from a passphrase using the file's own header, then decrypt. */
export async function decryptWithPassphrase(
  file: Uint8Array,
  passphrase: string,
  options: ParseOptions = {},
): Promise<{ plaintext: Bytes; master: MasterKey }> {
  const header = parseHeader(file, options);
  const master = await deriveMasterKey(passphrase, header.kdf);
  return { plaintext: await decryptWorkspace(file, master, options), master };
}
