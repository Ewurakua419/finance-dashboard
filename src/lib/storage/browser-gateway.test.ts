/**
 * Unit tests for the browser FileGateway against a scripted fake window.
 * The real dialogs are exercised in Playwright (tests/e2e/workspace.spec.ts)
 * and, for native evidence, on Windows (docs/windows-validation.md).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { toBytes, utf8Encode } from "../bytes";
import { createBrowserGateway, WORKSPACE_EXTENSION, type GatewayWindow } from "./browser-gateway";
import { OpenError, SaveError, saveReasonFor, type FileReceipt, type WritableTarget } from "./file-gateway";

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

const domError = (name: string) => Object.assign(new Error(name), { name });

interface HandleOptions {
  permission?: PermissionState;
  requestResult?: PermissionState;
  noPermissionApi?: boolean;
  writeError?: Error;
  closeError?: Error;
  abortError?: Error;
  createError?: Error;
  corruptReadback?: boolean;
  unreadable?: boolean;
}

class FakeHandle {
  bytes: Uint8Array = new Uint8Array();
  lastModified = 1_000;
  aborted = false;
  requested = 0;
  readonly kind = "file";
  queryPermission?: (d: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: string }) => Promise<PermissionState>;

  constructor(readonly name: string, readonly options: HandleOptions = {}) {
    if (!options.noPermissionApi) {
      this.queryPermission = async () => options.permission ?? "granted";
      this.requestPermission = async () => {
        this.requested += 1;
        return options.requestResult ?? "granted";
      };
    }
  }

  async getFile(): Promise<File> {
    const file = new File([this.bytes.slice()], this.name, { lastModified: this.lastModified });
    if (this.options.unreadable) {
      Object.defineProperty(file, "arrayBuffer", { value: () => Promise.reject(domError("NotReadableError")) });
    }
    return file;
  }

  async createWritable() {
    if (this.options.createError) throw this.options.createError;
    let pending: Uint8Array = new Uint8Array();
    return {
      write: async (data: Uint8Array) => {
        if (this.options.writeError) throw this.options.writeError;
        pending = data.slice();
      },
      close: async () => {
        if (this.options.closeError) throw this.options.closeError;
        this.bytes = this.options.corruptReadback ? pending.map((b) => b ^ 0xff) : pending;
        this.lastModified += 1;
      },
      abort: async () => {
        this.aborted = true;
        if (this.options.abortError) throw this.options.abortError;
      },
    };
  }
}

class FakeElement extends EventTarget {
  type = "";
  accept = "";
  hidden = false;
  href = "";
  download = "";
  files: File[] | null = null;
  removed = false;
  clicked = 0;
  readonly attributes = new Map<string, string>();
  constructor(readonly tagName: string, private readonly onClick: (el: FakeElement) => void) {
    super();
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  remove() {
    this.removed = true;
  }
  click() {
    this.clicked += 1;
    this.onClick(this);
  }
}

interface FakeWindowOptions {
  secure?: boolean;
  fsa?: boolean;
  saveHandle?: FakeHandle | Error;
  openHandles?: FakeHandle[] | Error;
  onInputClick?: (input: FakeElement) => void;
}

function fakeWindow(options: FakeWindowOptions = {}) {
  const appended: FakeElement[] = [];
  const created: FakeElement[] = [];
  const revoked: string[] = [];
  const timers: Array<() => void> = [];
  const pickerCalls: unknown[] = [];
  const doc = {
    createElement: (tag: string) => {
      const el = new FakeElement(tag, (e) => options.onInputClick?.(e));
      created.push(el);
      return el;
    },
    body: { append: (el: FakeElement) => appended.push(el) },
  };
  const win: Record<string, unknown> = {
    isSecureContext: options.secure ?? true,
    document: doc,
    URL: {
      createObjectURL: (blob: Blob) => `blob:fake/${blob.size}`,
      revokeObjectURL: (url: string) => revoked.push(url),
    },
    setTimeout: (fn: () => void) => {
      timers.push(fn);
      return 0;
    },
  };
  if (options.fsa ?? true) {
    win.showSaveFilePicker = async (opts: unknown) => {
      pickerCalls.push(opts);
      if (options.saveHandle instanceof Error) throw options.saveHandle;
      return options.saveHandle ?? new FakeHandle("Household.hfw");
    };
    win.showOpenFilePicker = async (opts: unknown) => {
      pickerCalls.push(opts);
      if (options.openHandles instanceof Error) throw options.openHandles;
      return options.openHandles ?? [];
    };
  }
  return { win: win as unknown as GatewayWindow, appended, created, revoked, timers, pickerCalls };
}

const payload = utf8Encode("SYNTHETIC workspace bytes");

async function expectSaveError(promise: Promise<unknown>, reason: string) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof SaveError && e.reason === reason);
}
async function expectOpenError(promise: Promise<unknown>, reason: string) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof OpenError && e.reason === reason);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// saveReasonFor
// ---------------------------------------------------------------------------

describe("saveReasonFor", () => {
  it.each([
    ["AbortError", "cancelled"],
    ["NotAllowedError", "permission-denied"],
    ["SecurityError", "permission-denied"],
    ["QuotaExceededError", "no-space"],
    ["NotFoundError", "file-missing"],
    ["NoModificationAllowedError", "file-in-use"],
    ["InvalidStateError", "file-in-use"],
    ["TypeError", "write-failed"],
  ])("maps %s to %s", (name, reason) => {
    expect(saveReasonFor(domError(name))).toBe(reason);
  });

  it("keeps the reason of an existing SaveError and handles non-objects", () => {
    expect(saveReasonFor(new SaveError("readback-mismatch"))).toBe("readback-mismatch");
    expect(saveReasonFor("boom")).toBe("write-failed");
    expect(saveReasonFor(null)).toBe("write-failed");
    expect(saveReasonFor({ name: 42 })).toBe("write-failed");
  });

  it("gives errors readable messages and names", () => {
    expect(new SaveError("no-space").message).toBe("no-space");
    expect(new SaveError("no-space", "detail").message).toBe("detail");
    expect(new OpenError("too-large").name).toBe("OpenError");
    expect(new OpenError("too-large", "big").message).toBe("big");
  });
});

// ---------------------------------------------------------------------------
// Capability detection
// ---------------------------------------------------------------------------

describe("createBrowserGateway capability detection", () => {
  it("supports direct write only with both pickers in a secure context", () => {
    expect(createBrowserGateway(fakeWindow().win).supportsDirectWrite).toBe(true);
    expect(createBrowserGateway(fakeWindow({ secure: false }).win).supportsDirectWrite).toBe(false);
    expect(createBrowserGateway(fakeWindow({ fsa: false }).win).supportsDirectWrite).toBe(false);
  });

  it("refuses direct-write operations when unsupported", async () => {
    const gateway = createBrowserGateway(fakeWindow({ fsa: false }).win);
    await expectSaveError(gateway.pickSaveTarget("x.hfw"), "not-supported");
    const plainTarget: WritableTarget = { name: "x.hfw" };
    await expectSaveError(gateway.write(plainTarget, payload, null), "not-supported");
  });
});

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

describe("pickSaveTarget", () => {
  it("offers only the workspace file type and returns the chosen name", async () => {
    const fake = fakeWindow({ saveHandle: new FakeHandle("Chosen.hfw") });
    const target = await createBrowserGateway(fake.win).pickSaveTarget("Suggested.hfw");
    expect(target.name).toBe("Chosen.hfw");
    expect(fake.pickerCalls[0]).toMatchObject({
      suggestedName: "Suggested.hfw",
      id: "workspace",
      types: [{ accept: { "application/octet-stream": [WORKSPACE_EXTENSION] } }],
    });
  });

  it("maps a cancelled or refused picker", async () => {
    await expectSaveError(
      createBrowserGateway(fakeWindow({ saveHandle: domError("AbortError") }).win).pickSaveTarget("a.hfw"),
      "cancelled",
    );
    await expectSaveError(
      createBrowserGateway(fakeWindow({ saveHandle: domError("SecurityError") }).win).pickSaveTarget("a.hfw"),
      "permission-denied",
    );
  });
});

describe("write", () => {
  async function targetFor(handle: FakeHandle) {
    const gateway = createBrowserGateway(fakeWindow({ saveHandle: handle }).win);
    return { gateway, target: await gateway.pickSaveTarget(handle.name) };
  }

  it("writes, reads back and returns a receipt of the written file", async () => {
    const handle = new FakeHandle("H.hfw");
    const { gateway, target } = await targetFor(handle);
    const receipt = await gateway.write(target, payload, null);
    expect(toBytes(handle.bytes.buffer as ArrayBuffer)).toEqual(payload);
    expect(receipt).toEqual({ name: "H.hfw", size: payload.length, lastModified: handle.lastModified });
  });

  it("works when the permission API is absent", async () => {
    const { gateway, target } = await targetFor(new FakeHandle("H.hfw", { noPermissionApi: true }));
    await expect(gateway.write(target, payload, null)).resolves.toMatchObject({ size: payload.length });
  });

  it("asks for permission when not already granted, and fails if refused", async () => {
    const granted = new FakeHandle("H.hfw", { permission: "prompt", requestResult: "granted" });
    const a = await targetFor(granted);
    await a.gateway.write(a.target, payload, null);
    expect(granted.requested).toBe(1);

    const refused = new FakeHandle("H.hfw", { permission: "prompt", requestResult: "denied" });
    const b = await targetFor(refused);
    await expectSaveError(b.gateway.write(b.target, payload, null), "permission-denied");
    expect(refused.bytes.length).toBe(0);
  });

  it("refuses to overwrite a file that changed since it was opened or saved", async () => {
    const handle = new FakeHandle("H.hfw");
    const { gateway, target } = await targetFor(handle);
    const first = await gateway.write(target, payload, null);
    await expect(gateway.write(target, payload, first)).resolves.toBeDefined();

    const stale: FileReceipt = { ...first, lastModified: first.lastModified - 99 };
    await expectSaveError(gateway.write(target, payload, stale), "file-changed");
    const current = await handle.getFile();
    const resized: FileReceipt = { name: "H.hfw", size: current.size + 1, lastModified: current.lastModified };
    await expectSaveError(gateway.write(target, payload, resized), "file-changed");
  });

  it("aborts the stream when writing fails, leaving the previous file intact", async () => {
    const handle = new FakeHandle("H.hfw", { writeError: domError("QuotaExceededError") });
    handle.bytes = utf8Encode("previous");
    const { gateway, target } = await targetFor(handle);
    await expectSaveError(gateway.write(target, payload, null), "no-space");
    expect(handle.aborted).toBe(true);
    expect(new TextDecoder().decode(handle.bytes)).toBe("previous");
  });

  it("still reports the original failure if abort also fails", async () => {
    const handle = new FakeHandle("H.hfw", {
      closeError: domError("NoModificationAllowedError"),
      abortError: domError("InvalidStateError"),
    });
    const { gateway, target } = await targetFor(handle);
    await expectSaveError(gateway.write(target, payload, null), "file-in-use");
    expect(handle.aborted).toBe(true);
  });

  it("maps a missing file and a failure to open the stream", async () => {
    const missing = await targetFor(new FakeHandle("H.hfw", { createError: domError("NotFoundError") }));
    await expectSaveError(missing.gateway.write(missing.target, payload, null), "file-missing");
    const other = await targetFor(new FakeHandle("H.hfw", { createError: new TypeError("weird") }));
    await expectSaveError(other.gateway.write(other.target, payload, null), "write-failed");
  });

  it("detects a read-back that does not match what was written", async () => {
    const { gateway, target } = await targetFor(new FakeHandle("H.hfw", { corruptReadback: true }));
    await expectSaveError(gateway.write(target, payload, null), "readback-mismatch");
  });
});

// ---------------------------------------------------------------------------
// Opening with the File System Access API
// ---------------------------------------------------------------------------

describe("pickOpenFile (File System Access)", () => {
  it("reads the chosen file and returns a target for saving back", async () => {
    const handle = new FakeHandle("Open.hfw");
    handle.bytes = payload.slice();
    const fake = fakeWindow({ openHandles: [handle] });
    const gateway = createBrowserGateway(fake.win);
    const picked = await gateway.pickOpenFile(1_000);
    expect(picked.name).toBe("Open.hfw");
    expect(picked.bytes).toEqual(payload);
    expect(picked.receipt).toEqual({ name: "Open.hfw", size: payload.length, lastModified: handle.lastModified });
    expect(picked.target?.name).toBe("Open.hfw");
    expect(fake.pickerCalls[0]).toMatchObject({ multiple: false, id: "workspace" });

    // The returned target writes back to the same handle.
    if (!picked.target) throw new Error("expected a target");
    await gateway.write(picked.target, utf8Encode("updated"), picked.receipt);
    expect(new TextDecoder().decode(handle.bytes)).toBe("updated");
  });

  it("maps a cancelled picker, an empty selection and other picker failures", async () => {
    await expectOpenError(
      createBrowserGateway(fakeWindow({ openHandles: domError("AbortError") }).win).pickOpenFile(10),
      "cancelled",
    );
    await expectOpenError(createBrowserGateway(fakeWindow({ openHandles: [] }).win).pickOpenFile(10), "cancelled");
    await expectOpenError(
      createBrowserGateway(fakeWindow({ openHandles: domError("SecurityError") }).win).pickOpenFile(10),
      "unreadable",
    );
  });

  it("refuses files over the size limit before reading them", async () => {
    const handle = new FakeHandle("Big.hfw");
    handle.bytes = new Uint8Array(11);
    await expectOpenError(createBrowserGateway(fakeWindow({ openHandles: [handle] }).win).pickOpenFile(10), "too-large");
  });

  it("reports a file that cannot be read", async () => {
    const handle = new FakeHandle("Bad.hfw", { unreadable: true });
    handle.bytes = payload.slice();
    await expectOpenError(
      createBrowserGateway(fakeWindow({ openHandles: [handle] }).win).pickOpenFile(1_000),
      "unreadable",
    );
  });
});

// ---------------------------------------------------------------------------
// Opening with the <input type="file"> fallback
// ---------------------------------------------------------------------------

describe("pickOpenFile (input fallback)", () => {
  function withInput(behaviour: (input: FakeElement) => void, secure = true) {
    const fake = fakeWindow({ fsa: false, secure, onInputClick: behaviour });
    return { fake, gateway: createBrowserGateway(fake.win) };
  }

  it("uses a hidden, workspace-only file input and removes it afterwards", async () => {
    const file = new File([payload.slice()], "Fallback.hfw", { lastModified: 5 });
    const { fake, gateway } = withInput((input) => {
      input.files = [file];
      input.dispatchEvent(new Event("change"));
    });
    const picked = await gateway.pickOpenFile(1_000);
    expect(picked).toMatchObject({ name: "Fallback.hfw", target: null });
    expect(picked.receipt).toEqual({ name: "Fallback.hfw", size: payload.length, lastModified: 5 });
    expect(picked.bytes).toEqual(payload);
    const input = fake.appended[0];
    expect(input).toMatchObject({ tagName: "input", type: "file", accept: WORKSPACE_EXTENSION, hidden: true, removed: true });
    expect(input?.attributes.get("data-testid")).toBe("workspace-file-input");
  });

  it("is used outside a secure context even if the pickers exist", async () => {
    const fake = fakeWindow({
      secure: false,
      onInputClick: (input) => input.dispatchEvent(new Event("cancel")),
    });
    await expectOpenError(createBrowserGateway(fake.win).pickOpenFile(10), "cancelled");
    expect(fake.pickerCalls).toHaveLength(0);
  });

  it("treats cancel, or a change with no file, as cancelled", async () => {
    const cancelled = withInput((input) => input.dispatchEvent(new Event("cancel")));
    await expectOpenError(cancelled.gateway.pickOpenFile(10), "cancelled");
    expect(cancelled.fake.appended[0]?.removed).toBe(true);

    const empty = withInput((input) => input.dispatchEvent(new Event("change")));
    await expectOpenError(empty.gateway.pickOpenFile(10), "cancelled");

    const emptyList = withInput((input) => {
      input.files = [];
      input.dispatchEvent(new Event("change"));
    });
    await expectOpenError(emptyList.gateway.pickOpenFile(10), "cancelled");
  });

  it("refuses an oversized file chosen through the input", async () => {
    const { gateway } = withInput((input) => {
      input.files = [new File([new Uint8Array(20)], "Big.hfw")];
      input.dispatchEvent(new Event("change"));
    });
    await expectOpenError(gateway.pickOpenFile(10), "too-large");
  });
});

// ---------------------------------------------------------------------------
// Download fallback
// ---------------------------------------------------------------------------

describe("download", () => {
  it("clicks a hidden download link, removes it and revokes the URL later", () => {
    const fake = fakeWindow({ fsa: false });
    createBrowserGateway(fake.win).download(payload, "Copy.hfw");
    const anchor = fake.appended[0];
    expect(anchor).toMatchObject({
      tagName: "a",
      download: "Copy.hfw",
      hidden: true,
      clicked: 1,
      removed: true,
      href: `blob:fake/${payload.length}`,
    });
    expect(fake.revoked).toEqual([]);
    for (const fn of fake.timers) fn();
    expect(fake.revoked).toEqual([`blob:fake/${payload.length}`]);
  });
});
