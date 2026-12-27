/** Header text compared without case, extra spaces, quotes or a byte-order mark. */
export function normaliseHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/["']/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
