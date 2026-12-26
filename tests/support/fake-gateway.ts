/**
 * In-memory FileGateway with fault injection, for unit tests of the session
 * controller. This is fault-injection evidence only; it is NOT a substitute
 * for native Windows save/open tests (PRD §3.3).
 */
import { type Bytes, toBytes } from "../../src/lib/bytes";
import {
  type FileGateway,
  type FileReceipt,
  type PickedFile,
  type SaveFailureReason,
  type WritableTarget,
  OpenError,
  SaveError,
} from "../../src/lib/storage/file-gateway";

interface StoredFile {
  bytes: Bytes;
  lastModified: number;
}

export type WriteFault = SaveFailureReason | "corrupt-readback";

export class FakeGateway implements FileGateway {
  supportsDirectWrite = true;
  readonly files = new Map<string, StoredFile>();
  readonly downloads: Array<{ fileName: string; bytes: Bytes }> = [];
  writes = 0;
  private tick = 1_000;

  /** Name returned by the next save picker, or a failure. */
  nextSavePick: string | { fail: SaveFailureReason } = "household.hfw";
  /** Failure to inject into the next write. Cleared after use. */
  nextWriteFault: WriteFault | null = null;
  /** File returned by the next open picker: a stored name, raw bytes, or a failure. */
  nextOpen: string | { name: string; bytes: Bytes; directWrite?: boolean } | { fail: OpenError["reason"] } = "household.hfw";

  async pickSaveTarget(suggestedName: string): Promise<WritableTarget> {
    void suggestedName;
    if (typeof this.nextSavePick !== "string") throw new SaveError(this.nextSavePick.fail);
    return { name: this.nextSavePick };
  }

  async write(target: WritableTarget, bytes: Bytes, expected: FileReceipt | null): Promise<FileReceipt> {
    const fault = this.nextWriteFault;
    this.nextWriteFault = null;
    const existing = this.files.get(target.name);
    if (expected && existing && existing.lastModified !== expected.lastModified) throw new SaveError("file-changed");
    if (expected && !existing) throw new SaveError("file-missing");
    if (fault && fault !== "corrupt-readback") throw new SaveError(fault);
    this.writes += 1;
    const stored = toBytes(bytes);
    if (fault === "corrupt-readback") stored[stored.length - 1] = (stored[stored.length - 1] ?? 0) ^ 0xff;
    this.files.set(target.name, { bytes: stored, lastModified: (this.tick += 1) });
    if (fault === "corrupt-readback") throw new SaveError("readback-mismatch");
    return this.receipt(target.name);
  }

  async pickOpenFile(maxBytes: number): Promise<PickedFile> {
    const next = this.nextOpen;
    if (typeof next === "object" && "fail" in next) throw new OpenError(next.fail);
    if (typeof next === "string") {
      const file = this.files.get(next);
      if (!file) throw new OpenError("unreadable");
      if (file.bytes.length > maxBytes) throw new OpenError("too-large");
      return { name: next, bytes: toBytes(file.bytes), target: { name: next }, receipt: this.receipt(next) };
    }
    return {
      name: next.name,
      bytes: toBytes(next.bytes),
      target: next.directWrite === false ? null : { name: next.name },
      receipt: { name: next.name, size: next.bytes.length, lastModified: 1 },
    };
  }

  download(bytes: Bytes, fileName: string): void {
    this.downloads.push({ fileName, bytes: toBytes(bytes) });
  }

  /** Simulate another program changing the file on disk. */
  touchExternally(name: string): void {
    const file = this.files.get(name);
    if (file) file.lastModified = this.tick += 1;
  }

  private receipt(name: string): FileReceipt {
    const file = this.files.get(name);
    if (!file) throw new Error(`no file ${name}`);
    return { name, size: file.bytes.length, lastModified: file.lastModified };
  }
}

/** Manually advanced clock for inactivity tests. */
export class ManualClock {
  private time: number;
  private timers: Array<{ at: number; callback: () => void; id: number }> = [];
  private nextId = 1;

  constructor(start = Date.parse("2026-12-26T09:00:00.000Z")) {
    this.time = start;
  }

  now = (): Date => new Date(this.time);

  setTimeout = (callback: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.timers.push({ at: this.time + ms, callback, id });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    this.timers = this.timers.filter((t) => t.id !== handle);
  };

  /** Advance time, firing due timers in order (including ones they schedule). */
  async advance(ms: number): Promise<void> {
    const target = this.time + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.time = next.at;
      next.callback();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    this.time = target;
  }

  pendingTimers(): number {
    return this.timers.length;
  }
}
