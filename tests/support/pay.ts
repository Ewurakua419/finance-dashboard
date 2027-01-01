/** Jobs and tax details for tests. Every name and figure is SYNTHETIC. */
import { newId, type Id } from "../../src/lib/ids";
import type { Job, JobPension, TaxProfile } from "../../src/lib/workspace/schema";
import { EMPTY_PROFILE, type JobInput } from "../../src/lib/tax";

export const PENSION_NONE: JobPension = { method: "none", employeePercent: "0", employerPercent: "0", matchUpTo: null, bonusPercent: "0", pensionable: "salary", niSharePercent: "0", assetId: null };
export const pension = (over: Partial<JobPension>): JobPension => ({ ...PENSION_NONE, method: "sacrifice", ...over });

/** Pounds to pence, without floating-point surprises. */
export const p = (pounds: number): number => Math.round(pounds * 100);

export const jobInput = (personId: Id<"person">, over: Partial<JobInput> = {}): JobInput => ({
  personId,
  name: "SYNTHETIC job",
  annualSalary: p(35_000),
  frequency: "monthly",
  bonus: 0,
  bonusMonth: null,
  niCategory: "A",
  studentPlan: null,
  postgraduateLoan: false,
  weeklyHours: "37.5",
  benefits: 0,
  deductions: 0,
  pension: PENSION_NONE,
  ownTakeHome: null,
  seriesId: null,
  deadline: null,
  note: "",
  ...over,
});

export const PERSON = newId("person");
export const job = (over: Partial<Job> = {}): Job => ({ id: newId("job"), ...jobInput(PERSON), createdAt: "2027-01-01T09:00:00.000Z", updatedAt: "2027-01-01T09:00:00.000Z", ...over });
export const profile = (over: Partial<TaxProfile> = {}): TaxProfile => ({ ...EMPTY_PROFILE(PERSON), ...over });
