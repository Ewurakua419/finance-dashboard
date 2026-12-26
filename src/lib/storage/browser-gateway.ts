/**
 * Browser implementation of FileGateway.
 *  - Direct write via the File System Access API where available (Edge,
 *    Chrome, WebView2). Chromium writes to a temporary swap file and only
 *    replaces the target when the stream closes, so a failed write leaves
 *    the previous file intact.
 *  - Otherwise: download fallback for saving, <input type="file"> for opening.
 */
import { type Bytes, bytesEqual, toBytes } from "../bytes";
import {
  type FileGateway,
  type FileReceipt,
  type PickedFile,
  type WritableTarget,
  OpenError,
  SaveError,
  saveReasonFor,
} from "./file-gateway";

export const WORKSPACE_EXTENSION = ".hfw";

const PICKER_TYPES: FilePickerAcceptType[] = [
  { description: "Household Finance workspace", accept: { "application/octet-stream": [WORKSPACE_EXTENSION] } },
];

interface FsaTarget extends WritableTarget {
  readonly handle: FileSystemFileHandle;
}

function isFsaTarget(target: WritableTarget): target is FsaTarget {
  return "handle" in target;
}

function receiptOf(file: File): FileReceipt {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

async function ensureWritePermission(handle: FileSystemFileHandle): Promise<void> {
  if (!handle.queryPermission || !handle.requestPermission) return;
  if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return;
  if ((await handle.requestPermission({ mode: "readwrite" })) !== "granted") {
    throw new SaveError("permission-denied");
  }
}

async function readFileChecked(file: File, maxBytes: number): Promise<Bytes> {
  if (file.size > maxBytes) throw new OpenError("too-large");
  try {
    return toBytes(await file.arrayBuffer());
  } catch {
    throw new OpenError("unreadable");
  }
}

function pickViaInput(doc: Document, maxBytes: number): Promise<PickedFile> {
  return new Promise((resolve, reject) => {
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = WORKSPACE_EXTENSION;
    input.hidden = true;
    input.setAttribute("data-testid", "workspace-file-input");
    const cleanup = () => input.remove();
    input.addEventListener("cancel", () => {
      cleanup();
      reject(new OpenError("cancelled"));
    });
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        reject(new OpenError("cancelled"));
        return;
      }
      readFileChecked(file, maxBytes).then(
        (bytes) => resolve({ name: file.name, bytes, target: null, receipt: receiptOf(file) }),
        reject,
      );
    });
    doc.body.append(input);
    input.click();
  });
}

/** The parts of the browser window the gateway uses (injectable for tests). */
export type GatewayWindow = Window & Pick<typeof globalThis, "URL">;

export function createBrowserGateway(win: GatewayWindow = window): FileGateway {
  const supportsDirectWrite =
    win.isSecureContext && typeof win.showSaveFilePicker === "function" && typeof win.showOpenFilePicker === "function";

  return {
    supportsDirectWrite,

    async pickSaveTarget(suggestedName: string): Promise<WritableTarget> {
      if (!supportsDirectWrite || !win.showSaveFilePicker) throw new SaveError("not-supported");
      try {
        const handle = await win.showSaveFilePicker({ suggestedName, types: PICKER_TYPES, id: "workspace" });
        const target: FsaTarget = { name: handle.name, handle };
        return target;
      } catch (error) {
        throw new SaveError(saveReasonFor(error));
      }
    },

    async write(target: WritableTarget, bytes: Bytes, expected: FileReceipt | null): Promise<FileReceipt> {
      if (!isFsaTarget(target)) throw new SaveError("not-supported");
      const { handle } = target;
      try {
        await ensureWritePermission(handle);
        if (expected) {
          const current = await handle.getFile();
          if (current.size !== expected.size || current.lastModified !== expected.lastModified) {
            throw new SaveError("file-changed");
          }
        }
        const writable = await handle.createWritable({ keepExistingData: false });
        try {
          await writable.write(bytes);
          await writable.close();
        } catch (error) {
          await writable.abort().catch(() => undefined);
          throw error;
        }
        const written = await handle.getFile();
        const readBack = new Uint8Array(await written.arrayBuffer());
        if (!bytesEqual(readBack, bytes)) throw new SaveError("readback-mismatch");
        return receiptOf(written);
      } catch (error) {
        throw new SaveError(saveReasonFor(error));
      }
    },

    async pickOpenFile(maxBytes: number): Promise<PickedFile> {
      if (!supportsDirectWrite || !win.showOpenFilePicker) return pickViaInput(win.document, maxBytes);
      let handle: FileSystemFileHandle | undefined;
      try {
        [handle] = await win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false, id: "workspace" });
      } catch (error) {
        throw new OpenError(saveReasonFor(error) === "cancelled" ? "cancelled" : "unreadable");
      }
      if (!handle) throw new OpenError("cancelled");
      const file = await handle.getFile();
      const bytes = await readFileChecked(file, maxBytes);
      const target: FsaTarget = { name: file.name, handle };
      return { name: file.name, bytes, target, receipt: receiptOf(file) };
    },

    download(bytes: Bytes, fileName: string): void {
      const url = win.URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
      const anchor = win.document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.hidden = true;
      win.document.body.append(anchor);
      anchor.click();
      anchor.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 60_000);
    },
  };
}
