import { formatUkDate, type LocalDate } from "@/lib/dates";
import { formatMoney, money, type CurrencyCode } from "@/lib/money";

/** Exact display of minor units, e.g. 123456 GBP → "£1,234.56". */
export function formatMinor(minor: number, currency: CurrencyCode): string {
  return formatMoney(money(minor, currency));
}

/** Magnitude only, for Money in / Money out columns. */
export function formatMagnitude(minor: number, currency: CurrencyCode): string {
  return formatMinor(Math.abs(minor), currency);
}

export function formatDate(date: string | null): string {
  return date ? formatUkDate(date as LocalDate) : "";
}

/** Offer text as a download (templates, guides). Uses a temporary blob link; nothing leaves the device. */
export function downloadText(fileName: string, text: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;
}

/** Offer bytes (an export) as a download. Uses a temporary blob link; nothing leaves the device. */
export function downloadBytes(fileName: string, bytes: Uint8Array, type: string): void {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const url = URL.createObjectURL(new Blob([copy.buffer], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
