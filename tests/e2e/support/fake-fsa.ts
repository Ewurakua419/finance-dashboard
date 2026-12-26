/**
 * In-page stand-in for the File System Access API, injected with
 * page.addInitScript. It lets browser tests drive save/open and inject the
 * failures the PRD lists (cancel, denied permission, no space, file in use,
 * corrupted read-back). This is FAULT-INJECTION evidence only. Native file
 * dialogs must still be tested on Windows (PRD §3.3, S-03).
 */
export interface FakeFsaControl {
  nextSaveName: string;
  nextSaveFail: string | null;
  nextWriteFail: string | null;
  corruptReadback: boolean;
  nextOpenName: string;
  nextOpenFail: string | null;
  permission: PermissionState;
  writes: number;
}

declare global {
  interface Window {
    __fsa: { files: Map<string, { bytes: Uint8Array; lastModified: number }>; control: FakeFsaControl };
  }
}

export function installFakeFsa(): void {
  const files = new Map<string, { bytes: Uint8Array; lastModified: number }>();
  const control: FakeFsaControl = {
    nextSaveName: "household.hfw",
    nextSaveFail: null,
    nextWriteFail: null,
    corruptReadback: false,
    nextOpenName: "household.hfw",
    nextOpenFail: null,
    permission: "granted",
    writes: 0,
  };
  let tick = 1_000;
  window.__fsa = { files, control };
  const fault = (name: string) => new DOMException(name, name);

  class FakeWritable {
    private chunks: Uint8Array[] = [];
    constructor(private readonly name: string) {}
    async write(data: BufferSource) {
      const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      this.chunks.push(view.slice());
    }
    async close() {
      if (control.nextWriteFail) {
        const name = control.nextWriteFail;
        control.nextWriteFail = null;
        throw fault(name);
      }
      const total = this.chunks.reduce((n, c) => n + c.length, 0);
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const c of this.chunks) {
        bytes.set(c, offset);
        offset += c.length;
      }
      if (control.corruptReadback) {
        control.corruptReadback = false;
        bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
      }
      files.set(this.name, { bytes, lastModified: (tick += 1) });
      control.writes += 1;
    }
    async abort() {}
  }

  class FakeHandle {
    readonly kind = "file";
    constructor(readonly name: string) {}
    async queryPermission() {
      return control.permission;
    }
    async requestPermission() {
      return control.permission;
    }
    async getFile() {
      const file = files.get(this.name);
      if (!file) throw fault("NotFoundError");
      return new File([file.bytes as BlobPart], this.name, { lastModified: file.lastModified });
    }
    async createWritable() {
      return new FakeWritable(this.name);
    }
  }

  Object.defineProperty(window, "showSaveFilePicker", {
    configurable: true,
    value: async () => {
      if (control.nextSaveFail) {
        const name = control.nextSaveFail;
        control.nextSaveFail = null;
        throw fault(name);
      }
      return new FakeHandle(control.nextSaveName);
    },
  });
  Object.defineProperty(window, "showOpenFilePicker", {
    configurable: true,
    value: async () => {
      if (control.nextOpenFail) {
        const name = control.nextOpenFail;
        control.nextOpenFail = null;
        throw fault(name);
      }
      return [new FakeHandle(control.nextOpenName)];
    },
  });
}

/** Remove direct file access so the app must use download/upload fallbacks. */
export function removeFsa(): void {
  Object.defineProperty(window, "showSaveFilePicker", { configurable: true, value: undefined });
  Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: undefined });
}
