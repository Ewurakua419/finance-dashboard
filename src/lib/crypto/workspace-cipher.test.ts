import { describe, expect, it } from "vitest";
import { type Bytes, bytesEqual, randomBytes, toBytes, utf8Decode, utf8Encode } from "../bytes";
import { DecompressedTooLargeError, gunzip, gzip } from "./compression";
import {
  HEADER_BYTES,
  KDF_ITERATIONS,
  MAGIC,
  MAX_FILE_BYTES,
  TAG_BYTES,
  WorkspaceDecryptError,
  WorkspaceFormatError,
  decryptWithPassphrase,
  decryptWorkspace,
  deriveMasterKey,
  encryptWorkspace,
  newKdfParams,
  parseHeader,
} from "./workspace-cipher";

// Fast parameters for most tests; one test uses the real 600,000 iterations.
const FAST = 1_000;
const fastOpts = { minIterations: FAST };
const PASS = "correct horse battery staple";

async function sealed(text: string, passphrase = PASS, compress = true): Promise<Bytes> {
  const master = await deriveMasterKey(passphrase, newKdfParams(FAST));
  return encryptWorkspace(utf8Encode(text), master, { compress });
}

function flip(file: Bytes, index: number): Bytes {
  const copy = toBytes(file);
  copy[index] = (copy[index] ?? 0) ^ 0x01;
  return copy;
}

async function expectProblem(promise: Promise<unknown>, problem: string) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof WorkspaceFormatError && e.problem === problem);
}

describe("workspace encryption round trip", () => {
  it("decrypts what it encrypted, with and without compression", async () => {
    for (const compress of [true, false]) {
      const file = await sealed("hello £ household ✓", PASS, compress);
      const { plaintext } = await decryptWithPassphrase(file, PASS, fastOpts);
      expect(utf8Decode(plaintext)).toBe("hello £ household ✓");
      expect(parseHeader(file, fastOpts).compressed).toBe(compress);
    }
  });

  it("uses the real production setting of 600,000 PBKDF2 iterations by default", async () => {
    const kdf = newKdfParams();
    expect(kdf.iterations).toBe(KDF_ITERATIONS);
    expect(KDF_ITERATIONS).toBe(600_000);
    const master = await deriveMasterKey(PASS, kdf);
    const file = await encryptWorkspace(utf8Encode("production"), master);
    expect(parseHeader(file).kdf.iterations).toBe(600_000);
    const { plaintext } = await decryptWithPassphrase(file, PASS);
    expect(utf8Decode(plaintext)).toBe("production");
  });

  it("writes the documented header layout", async () => {
    const file = await sealed("x");
    expect(bytesEqual(file.subarray(0, 8), MAGIC)).toBe(true);
    expect(HEADER_BYTES).toBe(77);
    const header = parseHeader(file, fastOpts);
    expect(header.formatVersion).toBe(1);
    expect(header.kdf.salt).toHaveLength(16);
    expect(header.hkdfSalt).toHaveLength(32);
    expect(header.nonce).toHaveLength(12);
  });

  it("produces different salts, nonces and ciphertext on every save (S-04 randomisation)", async () => {
    const master = await deriveMasterKey(PASS, newKdfParams(FAST));
    const files = await Promise.all(Array.from({ length: 20 }, () => encryptWorkspace(utf8Encode("same"), master)));
    const hkdfSalts = new Set(files.map((f) => Buffer.from(parseHeader(f, fastOpts).hkdfSalt).toString("hex")));
    const nonces = new Set(files.map((f) => Buffer.from(parseHeader(f, fastOpts).nonce).toString("hex")));
    const bodies = new Set(files.map((f) => Buffer.from(f.subarray(HEADER_BYTES)).toString("hex")));
    expect(hkdfSalts.size).toBe(20);
    expect(nonces.size).toBe(20);
    expect(bodies.size).toBe(20);
    // Each new workspace also gets its own PBKDF2 salt.
    expect(bytesEqual(newKdfParams(FAST).salt, newKdfParams(FAST).salt)).toBe(false);
  });

  it("normalises Unicode so composed and decomposed text unlock the same file", async () => {
    const composed = "café crème brûlée 2026";
    const decomposed = composed.normalize("NFD");
    expect(composed).not.toBe(decomposed);
    const file = await sealed("data", composed);
    const { plaintext } = await decryptWithPassphrase(file, decomposed, fastOpts);
    expect(utf8Decode(plaintext)).toBe("data");
  });

  it("keeps the master key non-extractable and never stores the passphrase", async () => {
    const master = await deriveMasterKey(PASS, newKdfParams(FAST));
    expect(master.key.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey("raw", master.key)).rejects.toThrow();
    expect(JSON.stringify(master)).not.toContain(PASS);
    expect(Object.keys(master).sort()).toEqual(["kdf", "key"]);
  });
});

describe("rejecting bad input (S-04, S-05)", () => {
  it("rejects a wrong passphrase with one generic message", async () => {
    const file = await sealed("secret");
    await expect(decryptWithPassphrase(file, "wrong horse battery staple", fastOpts)).rejects.toBeInstanceOf(WorkspaceDecryptError);
  });

  it("rejects tampering with any authenticated byte", async () => {
    const file = await sealed("secret");
    // kdf salt, hkdf salt, nonce, ciphertext body, final tag byte
    for (const index of [15, 30, 31, 62, 64, 75, HEADER_BYTES, file.length - 1]) {
      await expect(decryptWithPassphrase(flip(file, index), PASS, fastOpts), `byte ${index}`).rejects.toBeInstanceOf(
        WorkspaceDecryptError,
      );
    }
  });

  it("rejects a changed compression flag (header is authenticated)", async () => {
    const file = await sealed("secret", PASS, true);
    await expect(decryptWithPassphrase(flip(file, 76), PASS, fastOpts)).rejects.toBeInstanceOf(WorkspaceDecryptError);
  });

  it("rejects a non-workspace file, a newer format and unknown algorithms", async () => {
    const file = await sealed("secret");
    await expectProblem(decryptWithPassphrase(utf8Encode("%PDF-1.7 not a workspace"), PASS, fastOpts), "not-a-workspace");
    await expectProblem(decryptWithPassphrase(flip(file, 0), PASS, fastOpts), "not-a-workspace");
    const newer = toBytes(file);
    newer[9] = 2;
    await expectProblem(decryptWithPassphrase(newer, PASS, fastOpts), "unsupported-version");
    await expectProblem(decryptWithPassphrase(flip(file, 10), PASS, fastOpts), "unsafe-parameters");
    await expectProblem(decryptWithPassphrase(flip(file, 63), PASS, fastOpts), "unsafe-parameters");
    const extraFlag = toBytes(file);
    extraFlag[76] = (extraFlag[76] ?? 0) | 0b10;
    await expectProblem(decryptWithPassphrase(extraFlag, PASS, fastOpts), "unsafe-parameters");
  });

  it("refuses iteration counts below the production minimum or absurdly high", async () => {
    const weak = await sealed("x"); // 1,000 iterations
    await expectProblem(decryptWithPassphrase(weak, PASS), "unsafe-parameters");
    const huge = toBytes(weak);
    new DataView(huge.buffer).setUint32(11, 0xffffffff);
    await expectProblem(decryptWithPassphrase(huge, PASS, fastOpts), "unsafe-parameters");
  });

  it("rejects truncated files at every length", async () => {
    const file = await sealed("secret");
    for (const length of [0, 4, 8, HEADER_BYTES, HEADER_BYTES + TAG_BYTES - 1]) {
      const problem = length < 8 ? "not-a-workspace" : "truncated";
      await expectProblem(decryptWithPassphrase(file.subarray(0, length), PASS, fastOpts), problem);
    }
    // Long enough to parse, but missing the end of the ciphertext.
    await expect(decryptWithPassphrase(file.subarray(0, file.length - 3), PASS, fastOpts)).rejects.toBeInstanceOf(
      WorkspaceDecryptError,
    );
  });

  it("rejects oversized files before reading them", () => {
    const oversized = { length: MAX_FILE_BYTES + 1 } as unknown as Uint8Array;
    expect(() => parseHeader(oversized)).toThrow(WorkspaceFormatError);
  });

  it("refuses a key derived for a different file", async () => {
    const a = await sealed("a");
    const otherMaster = await deriveMasterKey(PASS, newKdfParams(FAST));
    await expect(decryptWorkspace(a, otherMaster, fastOpts)).rejects.toBeInstanceOf(WorkspaceDecryptError);
  });

  it("validates KDF parameters when creating", () => {
    expect(() => newKdfParams(0)).toThrow(RangeError);
    expect(() => newKdfParams(10_000_001)).toThrow(RangeError);
    expect(() => newKdfParams(1.5)).toThrow(RangeError);
  });
});

describe("bounded decompression", () => {
  it("round-trips and stops a decompression bomb at the limit", async () => {
    const data = randomBytes(10_000);
    expect(bytesEqual(await gunzip(await gzip(data), 10_000), data)).toBe(true);
    const bomb = await gzip(new Uint8Array(new ArrayBuffer(5_000_000))); // 5 MB of zeros → a few KB
    expect(bomb.length).toBeLessThan(20_000);
    await expect(gunzip(bomb, 1_000_000)).rejects.toBeInstanceOf(DecompressedTooLargeError);
  });
});
