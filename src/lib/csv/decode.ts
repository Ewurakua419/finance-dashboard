/**
 * Turn CSV file bytes into text. UTF-8 (with or without a byte-order mark) is
 * tried strictly first; if the bytes are not valid UTF-8 they are read as
 * Windows-1252, the encoding many UK bank exports still use (for example a
 * "£" written as the single byte 0xA3). UTF-16 files with a byte-order mark
 * are also accepted. Anything containing NUL bytes is treated as binary.
 */
export type TextEncodingName = "utf-8" | "windows-1252" | "utf-16le" | "utf-16be";

export class NotTextError extends Error {
  constructor() {
    super("The file is not a text (CSV) file.");
    this.name = "NotTextError";
  }
}

export interface DecodedText {
  readonly text: string;
  readonly encoding: TextEncodingName;
}

export function decodeText(bytes: Uint8Array): DecodedText {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le", { fatal: true }).decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be", { fatal: true }).decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (bytes.includes(0)) throw new NotTextError();
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return { text, encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}
