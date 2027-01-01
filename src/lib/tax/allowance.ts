/**
 * How much can go into pensions in a tax year before a charge (PRD §11.4):
 * the annual allowance, the taper for high incomes, the lower allowance after
 * flexible access, and unused allowance brought forward. The charge is an
 * estimate at the person's own highest rates. Scheme pays and protected input
 * amounts aren't covered.
 */
import type { TaxProfile, TaxRegion } from "../workspace/schema";
import { incomeTax, type JobPay, type PersonYear } from "./engine";
import { figure, type TaxRates } from "./years";

const sum = <T>(items: readonly T[], f: (x: T) => number) => items.reduce((n, x) => n + f(x), 0);

export interface AllowanceCheck {
  /** Everything counted: these jobs, other pensions and any final salary pension. */
  readonly input: number;
  readonly thresholdIncome: number;
  readonly adjustedIncome: number;
  readonly standard: number;
  /** After the taper. */
  readonly allowance: number;
  /** The limit on money purchase pensions after flexible access, or null. */
  readonly flexibleLimit: number | null;
  readonly broughtForward: number;
  /** How much of it is needed. */
  readonly broughtForwardUsed: number;
  /** Room left this year, with what's brought forward. */
  readonly left: number;
  readonly excess: number;
  readonly charge: number;
  readonly status: "within" | "uses-brought-forward" | "over";
}

export function allowanceCheck(r: TaxRates, region: TaxRegion, profile: TaxProfile | null, y: PersonYear): AllowanceCheck {
  const other = profile?.otherPensionInput ?? 0;
  const db = profile?.dbInput ?? 0;
  const moneyPurchase = y.pensionAdded + other;
  const input = moneyPurchase + db;
  const jobs = (f: (j: JobPay) => number) => sum(y.jobs, f);
  const { reliefGross } = y;
  // Threshold income adds back pay given up for pensions; adjusted income adds back everything paid in by or through the employer.
  const thresholdIncome = y.income - reliefGross + jobs((j) => j.sacrifice);
  const adjustedIncome = y.income + jobs((j) => j.sacrifice + j.netPayContribution + j.employer + j.niShare) + db;
  const standard = figure(r, "annual-allowance");
  const tapers = thresholdIncome > figure(r, "taper-threshold-income") && adjustedIncome > figure(r, "taper-adjusted-income");
  const allowance = tapers ? Math.max(figure(r, "taper-minimum"), standard - Math.floor((adjustedIncome - figure(r, "taper-adjusted-income")) / 200) * 100) : standard;
  // Only the three tax years before this one can be brought forward.
  const broughtForward = sum((profile?.unusedAllowance ?? []).filter((u) => Number(u.year.slice(0, 4)) >= r.start - 3 && Number(u.year.slice(0, 4)) < r.start), (u) => u.amount);
  const flexibleLimit = profile?.flexibleAccess ? Math.min(figure(r, "flexible-access-allowance"), allowance) : null;
  const beyond = Math.max(0, input - allowance);
  const usualUse = Math.min(beyond, broughtForward);
  let excess = beyond - usualUse;
  let used = usualUse;
  if (flexibleLimit !== null && moneyPurchase > flexibleLimit) {
    // Money purchase savings above the lower limit are always charged; the rest has what's left of the allowance and anything brought forward.
    const rest = Math.max(0, db - (allowance - flexibleLimit));
    const restUse = Math.min(rest, broughtForward);
    const alternative = moneyPurchase - flexibleLimit + rest - restUse;
    if (alternative >= excess) {
      excess = alternative;
      used = restUse;
    }
  }
  const taxOn = (topSlice: number) => incomeTax(r, { region, income: y.income, reliefGross, topSlice }).tax;
  const charge = excess === 0 ? 0 : taxOn(excess) - taxOn(0);
  const left = flexibleLimit === null ? Math.max(0, allowance + broughtForward - input) : Math.max(0, Math.min(flexibleLimit - moneyPurchase, allowance + broughtForward - input));
  return { input, thresholdIncome, adjustedIncome, standard, allowance, flexibleLimit, broughtForward, broughtForwardUsed: used, left, excess, charge, status: excess > 0 ? "over" : used > 0 ? "uses-brought-forward" : "within" };
}
