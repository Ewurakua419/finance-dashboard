/**
 * Small byte helpers shared by the crypto, storage and session layers.
 * `Bytes` is an ArrayBuffer-backed Uint8Array, which is what Web Crypto and
 * the File System Access API accept.
 */
export type Bytes = Uint8Array<ArrayBuffer>;

export function allocBytes(length: number): Bytes {
  return new Uint8Array(new ArrayBuffer(length));
}

/** Copy any byte view into a fresh ArrayBuffer-backed array. */
export function toBytes(view: ArrayBufferView | ArrayBuffer): Bytes {
  const source =
    view instanceof ArrayBuffer ? new Uint8Array(view) : new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const copy = allocBytes(source.length);
  copy.set(source);
  return copy;
}

export function randomBytes(length: number): Bytes {
  const bytes = allocBytes(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function concatBytes(...parts: readonly Uint8Array[]): Bytes {
  const out = allocBytes(parts.reduce((acc, p) => acc + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export function utf8Encode(text: string): Bytes {
  return toBytes(new TextEncoder().encode(text));
}

/** Strict UTF-8 decode: invalid sequences throw instead of becoming U+FFFD. */
export function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(bytes: Bytes): Promise<string> {
  return toHex(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes)));
}

/** Best-effort wipe of a buffer that held key material. */
export function wipe(bytes: Uint8Array): void {
  bytes.fill(0);
}
