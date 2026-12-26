/**
 * Gzip compression with a hard output limit, using the platform's
 * CompressionStream (built into Edge, Chrome, WebView2 and Node 18+).
 * The limit prevents a crafted file from expanding without bound
 * (OWASP A10:2025, PRD §3.2 "oversized inputs rejected").
 */
import { type Bytes, allocBytes } from "../bytes";

export class DecompressedTooLargeError extends Error {
  constructor(limit: number) {
    super(`Decompressed content exceeds the ${limit}-byte limit.`);
    this.name = "DecompressedTooLargeError";
  }
}

async function collect(stream: ReadableStream<Uint8Array>, limit: number): Promise<Bytes> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new DecompressedTooLargeError(limit);
    }
    chunks.push(value);
  }
  const out = allocBytes(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function streamOf(bytes: Bytes): ReadableStream<BufferSource> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

export async function gzip(bytes: Bytes): Promise<Bytes> {
  return collect(streamOf(bytes).pipeThrough(new CompressionStream("gzip")), Number.MAX_SAFE_INTEGER);
}

export async function gunzip(bytes: Bytes, limit: number): Promise<Bytes> {
  return collect(streamOf(bytes).pipeThrough(new DecompressionStream("gzip")), limit);
}
