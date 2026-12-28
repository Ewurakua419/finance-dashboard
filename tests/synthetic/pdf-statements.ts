/**
 * SYNTHETIC PDF statements in the styles of several banks (PRD §1.2: invented
 * data only; §4.1/§4.2/§5 and I-2, I-2A, I-3 acceptance cases).
 *
 * Every page carries the word SYNTHETIC, every institution label and payee
 * does too, and account numbers are fake 9999xxxx numbers. Layouts imitate
 * the STRUCTURE of the owner's banks (headings, summary labels, wrapped rows,
 * carried dates, CR/D markers), never their branding, and are validated
 * against real statements only by the owner, locally.
 */
import { createCanvas } from "@napi-rs/canvas";
import { formatUkDate, type LocalDate } from "../../src/lib/dates";
import type { SyntheticStatement } from "./statements";
import { textWidth, writePdf, type PageSpec, type TextRun, type WriteOptions } from "./pdf-writer";

export const FAKE_CARD = "4999 99** **** 0042";
export const FAKE_CARD_LAST4 = "0042";
export const PAGE_W = 595.28;
export const PAGE_H = 841.89;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function money(minor: number, decimal: "." | "," = "."): string {
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, decimal === "." ? "," : ".");
  return `${whole}${decimal}${String(abs % 100).padStart(2, "0")}`;
}

const parts = (d: LocalDate) => ({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), d: Number(d.slice(8, 10)) });
/** "05 Mar 26" */
export const shortDate = (d: LocalDate) => `${String(parts(d).d).padStart(2, "0")} ${MONTHS[parts(d).m - 1]} ${String(parts(d).y).slice(2)}`;
/** "05 Mar" (no year) */
export const dayMonth = (d: LocalDate) => `${String(parts(d).d).padStart(2, "0")} ${MONTHS[parts(d).m - 1]}`;
/** "5 March 2026" */
export const longDate = (d: LocalDate) => `${parts(d).d} ${LONG_MONTHS[parts(d).m - 1]} ${parts(d).y}`;
/** "05/03/2026" */
export const slashDate = (d: LocalDate) => formatUkDate(d);

// ── Page composer ────────────────────────────────────────────────────────────

export interface RowSpec {
  /** Runs relative to the row's first baseline (y offsets in points). */
  readonly runs: readonly TextRun[];
  readonly lines: number;
}

export interface ComposeOptions {
  readonly top: (page: number) => TextRun[];
  readonly heading: readonly TextRun[];
  readonly headingY: (page: number) => number;
  readonly rows: readonly RowSpec[];
  readonly after?: readonly TextRun[];
  readonly rowsPerPage?: number;
  readonly lineHeight?: number;
  readonly footer?: (page: number, pages: number) => TextRun[];
  readonly marginRuns?: readonly TextRun[];
}

export function compose(options: ComposeOptions): PageSpec[] {
  const lineHeight = options.lineHeight ?? 13;
  const perPage = options.rowsPerPage ?? 18;
  const chunks: RowSpec[][] = [];
  for (let i = 0; i < options.rows.length; i += perPage) chunks.push(options.rows.slice(i, i + perPage));
  if (chunks.length === 0) chunks.push([]);
  return chunks.map((chunk, index) => {
    const page = index + 1;
    const runs: TextRun[] = [{ x: 470, y: 30, text: "SYNTHETIC TEST DATA", size: 7 }, ...options.top(page), ...(options.marginRuns ?? [])];
    const headingY = options.headingY(page);
    runs.push(...options.heading.map((r) => ({ ...r, y: headingY })));
    let y = headingY + lineHeight + 4;
    for (const row of chunk) {
      runs.push(...row.runs.map((r) => ({ ...r, y: y + r.y })));
      y += row.lines * lineHeight;
    }
    if (page === chunks.length && options.after) runs.push(...options.after.map((r) => ({ ...r, y: y + 20 + r.y })));
    if (options.footer) runs.push(...options.footer(page, chunks.length));
    return { width: PAGE_W, height: PAGE_H, runs };
  });
}

const legal = (bank: string): TextRun[] => [
  { x: 40, y: 800, text: `${bank} plc. Registered Office: 1 SYNTHETIC Street, Testtown. Registered in England no. 99999.`, size: 6 },
  { x: 40, y: 808, text: "Authorised by the Prudential Regulation Authority. Your deposit is eligible for protection under the FSCS.", size: 6 },
];

// ── Lloyds-style current account ─────────────────────────────────────────────

export interface LloydsOptions {
  readonly accountNumber?: string;
  readonly rowsPerPage?: number;
  /** Wrap the description of every Nth row onto a second line (after the amount). */
  readonly wrapEvery?: number;
  /** Print a closing balance that differs from the true one by this many pence (I-2A). */
  readonly closingOffset?: number;
  /** Print a Money In total that differs by this many pence. */
  readonly moneyInOffset?: number;
  readonly productName?: string;
  readonly omitSummary?: boolean;
}

export function lloydsStylePdf(s: SyntheticStatement, options: LloydsOptions = {}, write: WriteOptions = {}): Uint8Array {
  return writePdf(lloydsStylePages(s, options), write);
}

export function lloydsStylePages(s: SyntheticStatement, options: LloydsOptions = {}): PageSpec[] {
  const account = options.accountNumber ?? "99990001";
  const bank = "Lloyds Bank";
  const product = options.productName ?? "Classic Account";
  const balance = (minor: number) => (minor < 0 ? `${money(minor)} OD` : money(minor));
  const rows: RowSpec[] = s.transactions.map((t, i) => {
    const wrap = options.wrapEvery !== undefined && i % options.wrapEvery === 0;
    // Wrap at the last space, as statements do: "SYNTHETIC" / "GROCER 01 REF SYNTH0".
    const cut = t.description.indexOf(" ");
    const [first, second] = wrap ? [t.description.slice(0, cut), `${t.description.slice(cut + 1)} REF SYNTH${i}`] : [t.description, null];
    const runs: TextRun[] = [
      { x: 40, y: 0, text: shortDate(t.date) },
      { x: 95, y: 0, text: first },
      { x: 300, y: 0, text: t.typeCode === "CR" ? "FPI" : t.typeCode === "CARD" ? "DEB" : t.typeCode },
      ...(t.moneyIn ? [{ x: 410, y: 0, text: money(t.moneyIn.minor), alignRight: true }] : []),
      ...(t.moneyOut ? [{ x: 480, y: 0, text: money(t.moneyOut.minor), alignRight: true }] : []),
      { x: 555, y: 0, text: balance(t.balance.minor), alignRight: true },
    ];
    if (second) runs.push({ x: 95, y: 13, text: second });
    return { runs, lines: second ? 2 : 1 };
  });
  const top = (page: number): TextRun[] => {
    const base: TextRun[] = [
      { x: 40, y: 50, text: `${bank}`, size: 16, bold: true },
      { x: 40, y: 66, text: "SYNTHETIC statement for testing only", size: 7 },
      { x: 40, y: 90, text: "Your Account", size: 11, bold: true },
      { x: 40, y: 104, text: product },
      { x: 40, y: 118, text: "Sort Code" },
      { x: 120, y: 118, text: "99-99-99" },
      { x: 220, y: 118, text: "Account Number" },
      { x: 320, y: 118, text: account },
      { x: 360, y: 90, text: `${longDate(s.periodStart)} to ${longDate(s.periodEnd)}` },
      { x: 360, y: 104, text: "MR SYNTHETIC CUSTOMER" },
    ];
    if (page === 1 && !options.omitSummary) {
      const closing = s.closingBalance.minor + (options.closingOffset ?? 0);
      base.push(
        { x: 40, y: 150, text: `Balance on ${longDate(s.periodStart)}`, size: 8 },
        { x: 40, y: 162, text: `£${balance(s.openingBalance.minor)}`, bold: true },
        { x: 170, y: 150, text: "Money In", size: 8 },
        { x: 170, y: 162, text: `£${money(s.totalIn.minor + (options.moneyInOffset ?? 0))}`, bold: true },
        { x: 290, y: 150, text: "Money Out", size: 8 },
        { x: 290, y: 162, text: `£${money(s.totalOut.minor)}`, bold: true },
        { x: 410, y: 150, text: `Balance on ${longDate(s.periodEnd)}`, size: 8 },
        { x: 410, y: 162, text: `£${balance(closing)}`, bold: true },
      );
    }
    return base;
  };
  return compose({
    top,
    heading: [
      { x: 40, y: 0, text: "Date", bold: true },
      { x: 95, y: 0, text: "Description", bold: true },
      { x: 300, y: 0, text: "Type", bold: true },
      { x: 410, y: 0, text: "Money In (£)", bold: true, alignRight: true },
      { x: 480, y: 0, text: "Money Out (£)", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Balance (£)", bold: true, alignRight: true },
    ],
    headingY: (page) => (page === 1 && !options.omitSummary ? 200 : 150),
    rows,
    rowsPerPage: options.rowsPerPage ?? 25,
    footer: (page, pages) => [...legal(bank), { x: 500, y: 780, text: `Page ${page} of ${pages}`, size: 8 }],
    marginRuns: [{ x: 15, y: 600, text: "SYNTHETIC0001 99", rotate: true, size: 6 }],
  });
}

// ── HSBC-style current account ───────────────────────────────────────────────

export interface HsbcOptions {
  readonly accountNumber?: string;
  readonly rowsPerPage?: number;
  /** Split every Nth row's details over two lines, the amount on the last line. */
  readonly splitEvery?: number;
}

export function hsbcStyleCurrentPdf(s: SyntheticStatement, options: HsbcOptions = {}, write: WriteOptions = {}): Uint8Array {
  const account = options.accountNumber ?? "99990002";
  const bank = "HSBC UK";
  const balanceText = (minor: number) => (minor < 0 ? `${money(minor)} D` : money(minor));
  const rows: RowSpec[] = [];
  rows.push({ runs: [{ x: 40, y: 0, text: dayMonth(s.periodStart) }, { x: 110, y: 0, text: "BALANCE BROUGHT FORWARD" }, { x: 555, y: 0, text: balanceText(s.openingBalance.minor), alignRight: true }], lines: 1 });
  s.transactions.forEach((t, i) => {
    const showDate = i === 0 || s.transactions[i - 1]?.date !== t.date;
    const lastOfDay = s.transactions[i + 1]?.date !== t.date;
    const code = t.typeCode === "CARD" ? ")))" : t.typeCode === "DEB" ? "VIS" : t.typeCode;
    const split = options.splitEvery !== undefined && i % options.splitEvery === 0;
    const amountRuns: TextRun[] = [
      ...(t.moneyOut ? [{ x: 420, y: 0, text: money(t.moneyOut.minor), alignRight: true }] : []),
      ...(t.moneyIn ? [{ x: 485, y: 0, text: money(t.moneyIn.minor), alignRight: true }] : []),
      ...(lastOfDay ? [{ x: 555, y: 0, text: balanceText(t.balance.minor), alignRight: true }] : []),
    ];
    if (split) {
      rows.push({
        runs: [
          ...(showDate ? [{ x: 40, y: 0, text: dayMonth(t.date) }] : []),
          { x: 110, y: 0, text: `${code} ${t.description}` },
          { x: 130, y: 13, text: `SYNTHETIC REF ${1000 + i}` },
          ...amountRuns.map((r) => ({ ...r, y: 13 })),
        ],
        lines: 2,
      });
    } else {
      rows.push({ runs: [...(showDate ? [{ x: 40, y: 0, text: dayMonth(t.date) }] : []), { x: 110, y: 0, text: `${code} ${t.description}` }, ...amountRuns], lines: 1 });
    }
  });
  rows.push({ runs: [{ x: 40, y: 0, text: dayMonth(s.periodEnd) }, { x: 110, y: 0, text: "BALANCE CARRIED FORWARD" }, { x: 555, y: 0, text: balanceText(s.closingBalance.minor), alignRight: true }], lines: 1 });
  const pages = compose({
    top: (page) => [
      { x: 40, y: 50, text: bank, size: 16, bold: true },
      { x: 40, y: 66, text: "SYNTHETIC statement for testing only", size: 7 },
      { x: 40, y: 90, text: "Your Statement", size: 11, bold: true },
      { x: 360, y: 90, text: `${dayMonth(s.periodStart).replace(/^0/, "")} to ${longDate(s.periodEnd)}` },
      { x: 360, y: 104, text: `Account Number ${account}` },
      { x: 360, y: 118, text: "Sort Code 99-99-98" },
      ...(page === 1
        ? [
            { x: 40, y: 140, text: "Account Summary", bold: true },
            { x: 40, y: 154, text: "Opening Balance" },
            { x: 250, y: 154, text: balanceText(s.openingBalance.minor), alignRight: true },
            { x: 40, y: 166, text: "Payments In" },
            { x: 250, y: 166, text: money(s.totalIn.minor), alignRight: true },
            { x: 40, y: 178, text: "Payments Out" },
            { x: 250, y: 178, text: money(s.totalOut.minor), alignRight: true },
            { x: 40, y: 190, text: "Closing Balance" },
            { x: 250, y: 190, text: balanceText(s.closingBalance.minor), alignRight: true },
          ]
        : []),
    ],
    heading: [
      { x: 40, y: 0, text: "Date", bold: true },
      { x: 110, y: 0, text: "Payment type and details", bold: true },
      { x: 420, y: 0, text: "Paid out", bold: true, alignRight: true },
      { x: 485, y: 0, text: "Paid in", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Balance", bold: true, alignRight: true },
    ],
    headingY: (page) => (page === 1 ? 220 : 150),
    rows,
    rowsPerPage: options.rowsPerPage ?? 30,
    footer: (page, pages) => [...legal("HSBC UK Bank"), { x: 40, y: 780, text: `Page ${page} of ${pages}`, size: 8 }, ...(page < pages ? [{ x: 400, y: 770, text: "continued on next page", size: 7 }] : [])],
  });
  return writePdf(pages, write);
}

// ── HSBC-style credit card (I-3) ─────────────────────────────────────────────

export interface CardTransaction {
  readonly received: LocalDate;
  readonly date: LocalDate;
  readonly description: string;
  /** Positive = purchase/fee (debit); negative = payment/refund (credit). */
  readonly amount: number;
  readonly foreign?: string;
}

export interface CardSpec {
  readonly statementDate: LocalDate;
  readonly dueDate: LocalDate;
  readonly debitDate: LocalDate;
  readonly previousBalance: number;
  readonly transactions: readonly CardTransaction[];
  readonly creditLimit?: number;
  /** "full" | "minimum" | "fixed" scheduled direct debit; null for none. */
  readonly directDebit?: "full" | "minimum" | "fixed" | null;
  readonly fixedAmount?: number;
  /** Omit the summary box entirely (I-3 b); the header still shows the statement date. */
  readonly omitSummary?: boolean;
  /** Also omit the header's statement date, leaving no year evidence at all. */
  readonly omitStatementDate?: boolean;
  /** Print totals that disagree with the transactions (I-3 c). */
  readonly debitsOffset?: number;
  /** Rows per page (multi-page I-3). */
  readonly rowsPerPage?: number;
}

export function cardTotals(spec: CardSpec) {
  const debits = spec.transactions.filter((t) => t.amount > 0).reduce((a, t) => a + t.amount, 0);
  const credits = spec.transactions.filter((t) => t.amount < 0).reduce((a, t) => a - t.amount, 0);
  const newBalance = spec.previousBalance + debits - credits;
  const minimum = Math.max(2500, Math.round(Math.abs(newBalance) * 0.03));
  return { debits, credits, newBalance, minimum };
}

export function hsbcStyleCardPdf(spec: CardSpec, write: WriteOptions = {}): Uint8Array {
  const { debits, credits, newBalance, minimum } = cardTotals(spec);
  const cr = (minor: number) => (minor < 0 ? `£${money(minor)} CR` : `£${money(minor)}`);
  const rows: RowSpec[] = spec.transactions.map((t) => {
    const runs: TextRun[] = [
      { x: 40, y: 0, text: dayMonth(t.received) },
      { x: 110, y: 0, text: dayMonth(t.date) },
      { x: 190, y: 0, text: t.description },
      { x: 555, y: 0, text: t.amount < 0 ? `${money(t.amount)}CR` : money(t.amount), alignRight: true },
    ];
    if (t.foreign) runs.push({ x: 200, y: 12, text: t.foreign, size: 8 });
    return { runs, lines: t.foreign ? 2 : 1 };
  });
  const dd =
    spec.directDebit === "full"
      ? `We will collect your Direct Debit of ${cr(newBalance)} (full balance) from your account ending 9911 on ${longDate(spec.debitDate)}.`
      : spec.directDebit === "minimum"
        ? `We will collect your Direct Debit of £${money(minimum)} (minimum payment) from your account ending 9911 on ${longDate(spec.debitDate)}.`
        : spec.directDebit === "fixed"
          ? `We will collect your Direct Debit of £${money(spec.fixedAmount ?? 10000)} (fixed amount) from your account ending 9911 on ${longDate(spec.debitDate)}.`
          : null;
  const summary: TextRun[] = spec.omitSummary
    ? []
    : [
        { x: 40, y: 140, text: "Your Visa Credit Card summary", bold: true },
        { x: 40, y: 156, text: "Statement Date" },
        { x: 250, y: 156, text: longDate(spec.statementDate), alignRight: true },
        { x: 40, y: 168, text: "Previous Balance" },
        { x: 250, y: 168, text: cr(spec.previousBalance), alignRight: true },
        { x: 40, y: 180, text: "Debits" },
        { x: 250, y: 180, text: `£${money(debits + (spec.debitsOffset ?? 0))}`, alignRight: true },
        { x: 40, y: 192, text: "Credits" },
        { x: 250, y: 192, text: `£${money(credits)}`, alignRight: true },
        { x: 40, y: 204, text: "New Balance" },
        { x: 250, y: 204, text: cr(newBalance), alignRight: true },
        { x: 300, y: 156, text: "Transaction Balance" },
        { x: 555, y: 156, text: cr(newBalance), alignRight: true },
        { x: 300, y: 168, text: "Minimum Payment" },
        { x: 555, y: 168, text: `£${money(minimum)}`, alignRight: true },
        { x: 300, y: 180, text: "Payment to be credited by" },
        { x: 555, y: 180, text: longDate(spec.dueDate), alignRight: true },
        { x: 300, y: 192, text: "Credit Limit" },
        { x: 555, y: 192, text: `£${money(spec.creditLimit ?? 500000)}`, alignRight: true },
        { x: 300, y: 204, text: "Purchase rate APR 24.9%" },
        { x: 300, y: 216, text: "Cash rate APR 29.9%" },
      ];
  const pages = compose({
    top: (page) => [
      { x: 40, y: 50, text: "HSBC UK", size: 16, bold: true },
      { x: 40, y: 66, text: "SYNTHETIC statement for testing only", size: 7 },
      { x: 40, y: 90, text: "Visa Credit Card", size: 11, bold: true },
      { x: 360, y: 90, text: `Card number ${FAKE_CARD}` },
      { x: 360, y: 104, text: "Cardholder since 2011" },
      { x: 360, y: 118, text: "MS SYNTHETIC CARDHOLDER" },
      // Without the summary box the statement date still appears in the header.
      ...(spec.omitSummary && !spec.omitStatementDate ? [{ x: 360, y: 132, text: `Statement date ${longDate(spec.statementDate)}` }] : []),
      ...(page === 1 ? summary : []),
      ...(page === 1 && dd ? [{ x: 40, y: 232, text: dd, size: 7 }] : []),
    ],
    heading: [
      { x: 40, y: 0, text: "Received by us", bold: true },
      { x: 110, y: 0, text: "Transaction date", bold: true },
      { x: 190, y: 0, text: "Details", bold: true },
      { x: 555, y: 0, text: "Amount £", bold: true, alignRight: true },
    ],
    headingY: (page) => (page === 1 ? 260 : 150),
    rows,
    rowsPerPage: spec.rowsPerPage ?? 30,
    footer: () => [...legal("HSBC UK Bank"), { x: 40, y: 790, text: "© SYNTHETIC Group 2011", size: 6 }],
  });
  return writePdf(pages, write);
}

// ── Another card issuer: other labels, separate columns, minus-sign credits (I-3 d) ──

export const OTHER_CARD_LAST4 = "0099";

/**
 * A card statement from an unknown issuer ("SYNTHETIC CARD SERVICES") that
 * says the same things in different words and signs: "Balance from your last
 * statement", "Payments & credits", "Statement balance", "Minimum to pay",
 * "Please pay by"; separate Money out / Money in columns; dd/mm/yy dates; and a
 * credit balance printed with a minus sign instead of CR.
 */
export function otherIssuerCardPdf(spec: CardSpec, write: WriteOptions = {}): Uint8Array {
  const { debits, credits, newBalance, minimum } = cardTotals(spec);
  const signed = (minor: number) => (minor < 0 ? `-£${money(-minor)}` : `£${money(minor)}`);
  const ddmmyy = (d: LocalDate) => `${String(parts(d).d).padStart(2, "0")}/${String(parts(d).m).padStart(2, "0")}/${String(parts(d).y).slice(2)}`;
  const rows: RowSpec[] = spec.transactions.map((t) => ({
    runs: [
      { x: 40, y: 0, text: ddmmyy(t.date) },
      { x: 110, y: 0, text: t.description },
      ...(t.amount > 0 ? [{ x: 470, y: 0, text: money(t.amount), alignRight: true }] : [{ x: 555, y: 0, text: money(-t.amount), alignRight: true }]),
    ],
    lines: 1,
  }));
  const summary: TextRun[] = spec.omitSummary
    ? []
    : [
        { x: 40, y: 140, text: "Account summary", bold: true },
        { x: 40, y: 156, text: "Statement issued" },
        { x: 250, y: 156, text: ddmmyy(spec.statementDate), alignRight: true },
        { x: 40, y: 168, text: "Balance from your last statement" },
        { x: 250, y: 168, text: signed(spec.previousBalance), alignRight: true },
        { x: 40, y: 180, text: "Purchases & debits" },
        { x: 250, y: 180, text: `£${money(debits + (spec.debitsOffset ?? 0))}`, alignRight: true },
        { x: 40, y: 192, text: "Payments & credits" },
        { x: 250, y: 192, text: `£${money(credits)}`, alignRight: true },
        { x: 40, y: 204, text: "Statement balance" },
        { x: 250, y: 204, text: signed(newBalance), alignRight: true },
        { x: 300, y: 156, text: "Minimum to pay" },
        { x: 555, y: 156, text: `£${money(newBalance <= 0 ? 0 : minimum)}`, alignRight: true },
        { x: 300, y: 168, text: "Please pay by" },
        { x: 555, y: 168, text: ddmmyy(spec.dueDate), alignRight: true },
        { x: 300, y: 180, text: "Available to spend" },
        { x: 555, y: 180, text: `£${money((spec.creditLimit ?? 200000) - Math.max(newBalance, 0))}`, alignRight: true },
        { x: 300, y: 192, text: "Standard purchase rate 22.9%" },
      ];
  const pages = compose({
    top: (page) => [
      { x: 40, y: 50, text: "SYNTHETIC CARD SERVICES", size: 16, bold: true },
      { x: 40, y: 66, text: "SYNTHETIC statement for testing only", size: 7 },
      { x: 40, y: 90, text: "Platinum Mastercard", size: 11, bold: true },
      { x: 360, y: 90, text: `Card ending in ${OTHER_CARD_LAST4}` },
      ...(page === 1 ? summary : []),
    ],
    heading: [
      { x: 40, y: 0, text: "Date", bold: true },
      { x: 110, y: 0, text: "Description", bold: true },
      { x: 470, y: 0, text: "Money out", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Money in", bold: true, alignRight: true },
    ],
    headingY: (page) => (page === 1 ? 240 : 150),
    rows,
    rowsPerPage: spec.rowsPerPage ?? 30,
  });
  return writePdf(pages, write);
}

// ── Another bank: single signed Amount column, dd/mm/yyyy (I-2 "other bank") ──

export function nationwideStylePdf(s: SyntheticStatement, accountNumber = "99990077", write: WriteOptions = {}): Uint8Array {
  const rows: RowSpec[] = s.transactions.map((t) => ({
    runs: [
      { x: 40, y: 0, text: slashDate(t.date) },
      { x: 120, y: 0, text: t.description },
      { x: 470, y: 0, text: t.moneyIn ? money(t.moneyIn.minor) : `-${money(t.moneyOut?.minor ?? 0)}`, alignRight: true },
      { x: 555, y: 0, text: money(t.balance.minor), alignRight: true },
    ],
    lines: 1,
  }));
  const pages = compose({
    top: () => [
      { x: 40, y: 50, text: "Nationwide", size: 16, bold: true },
      { x: 40, y: 66, text: "SYNTHETIC statement for testing only", size: 7 },
      { x: 40, y: 90, text: "FlexSYNTHETIC current account statement", size: 11 },
      { x: 40, y: 106, text: `Account no: ${accountNumber}` },
      { x: 300, y: 106, text: `Statement period ${slashDate(s.periodStart)} - ${slashDate(s.periodEnd)}` },
      { x: 40, y: 130, text: "Opening balance" },
      { x: 200, y: 130, text: `£${money(s.openingBalance.minor)}`, alignRight: true },
      { x: 300, y: 130, text: "Closing balance" },
      { x: 460, y: 130, text: `£${money(s.closingBalance.minor)}`, alignRight: true },
    ],
    heading: [
      { x: 40, y: 0, text: "Date", bold: true },
      { x: 120, y: 0, text: "Transaction", bold: true },
      { x: 470, y: 0, text: "Amount", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Balance", bold: true, alignRight: true },
    ],
    headingY: () => 170,
    rows,
    footer: () => [{ x: 40, y: 800, text: "Nationwide Building Society. SYNTHETIC footer text.", size: 6 }],
  });
  return writePdf(pages, write);
}

// ── Decimal comma, euro ──────────────────────────────────────────────────────

export function euroStylePdf(s: SyntheticStatement, accountNumber = "99990088"): Uint8Array {
  const rows: RowSpec[] = s.transactions.map((t) => ({
    runs: [
      { x: 40, y: 0, text: slashDate(t.date).replace(/\//g, ".") },
      { x: 120, y: 0, text: t.description },
      ...(t.moneyOut ? [{ x: 400, y: 0, text: money(t.moneyOut.minor, ","), alignRight: true }] : []),
      ...(t.moneyIn ? [{ x: 470, y: 0, text: money(t.moneyIn.minor, ","), alignRight: true }] : []),
      { x: 555, y: 0, text: money(t.balance.minor, ","), alignRight: true },
    ],
    lines: 1,
  }));
  const pages = compose({
    top: () => [
      { x: 40, y: 50, text: "SYNTHETIC EURO BANK", size: 16, bold: true },
      { x: 40, y: 90, text: `Account number ${accountNumber}   Currency EUR (€)` },
      { x: 40, y: 106, text: `${slashDate(s.periodStart).replace(/\//g, ".")} to ${slashDate(s.periodEnd).replace(/\//g, ".")}` },
      { x: 40, y: 130, text: "Opening balance" },
      { x: 220, y: 130, text: `€ ${money(s.openingBalance.minor, ",")}`, alignRight: true },
      { x: 300, y: 130, text: "Closing balance" },
      { x: 480, y: 130, text: `€ ${money(s.closingBalance.minor, ",")}`, alignRight: true },
    ],
    heading: [
      { x: 40, y: 0, text: "Date", bold: true },
      { x: 120, y: 0, text: "Description", bold: true },
      { x: 400, y: 0, text: "Debit", bold: true, alignRight: true },
      { x: 470, y: 0, text: "Credit", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Balance", bold: true, alignRight: true },
    ],
    headingY: () => 170,
    rows,
  });
  return writePdf(pages);
}

// ── Headings the app doesn't know (needs the owner's column matching) ───────

export function foreignHeadingPdf(s: SyntheticStatement, accountNumber = "99990099"): Uint8Array {
  const rows: RowSpec[] = s.transactions.map((t) => ({
    runs: [
      { x: 40, y: 0, text: slashDate(t.date) },
      { x: 120, y: 0, text: t.description },
      { x: 470, y: 0, text: t.moneyIn ? money(t.moneyIn.minor) : `-${money(t.moneyOut?.minor ?? 0)}`, alignRight: true },
      { x: 555, y: 0, text: money(t.balance.minor), alignRight: true },
    ],
    lines: 1,
  }));
  const pages = compose({
    top: () => [
      { x: 40, y: 50, text: "SYNTHETIC KREDITBANK", size: 16, bold: true },
      { x: 40, y: 90, text: `Account number ${accountNumber}` },
    ],
    heading: [
      { x: 40, y: 0, text: "Buchungstag", bold: true },
      { x: 120, y: 0, text: "Verwendungszweck", bold: true },
      { x: 470, y: 0, text: "Betrag", bold: true, alignRight: true },
      { x: 555, y: 0, text: "Saldo", bold: true, alignRight: true },
    ],
    headingY: () => 140,
    rows,
  });
  return writePdf(pages);
}

// ── Scanned (image-only) pages ───────────────────────────────────────────────

/** Render text pages to JPEG images and embed them, so the PDF has no text layer. */
export async function scannedPdf(pages: readonly PageSpec[], dpi = 200): Promise<Uint8Array> {
  const scale = dpi / 72;
  const images: PageSpec[] = [];
  for (const page of pages) {
    const w = page.width ?? PAGE_W;
    const h = page.height ?? PAGE_H;
    const canvas = createCanvas(Math.round(w * scale), Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000000";
    for (const run of page.runs ?? []) {
      if (run.rotate) continue;
      const size = (run.size ?? 9) * scale;
      ctx.font = `${run.bold ? "bold " : ""}${size}px Helvetica, Arial, sans-serif`;
      const width = textWidth(run.text, run.size ?? 9, run.bold) * scale;
      const x = (run.alignRight ? run.x * scale - width : run.x * scale);
      ctx.fillText(run.text, x, run.y * scale);
    }
    const jpeg = await canvas.encode("jpeg", 92);
    images.push({ width: w, height: h, image: { jpeg: new Uint8Array(jpeg), pixelWidth: canvas.width, pixelHeight: canvas.height } });
  }
  return writePdf(images);
}
