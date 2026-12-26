/**
 * Release status shown to the owner (PRD §3.2, §3.6, §17.1).
 *
 * A build may only be marked APPROVED after every mandatory security gate
 * (S-01 … S-08) has passed on the exact distributed artifact on Windows 11
 * Edge and Chrome. Until then it is TEST ONLY: synthetic data only, and the
 * app must say so prominently on launch.
 */

export type ReleaseStatus = "TEST_ONLY" | "APPROVED";

export interface ReleaseInfo {
  readonly version: string;
  readonly phase: string;
  readonly status: ReleaseStatus;
  /** Plain-English reasons the build is not approved for real data. */
  readonly blockingReasons: readonly string[];
}

export const RELEASE: ReleaseInfo = {
  version: process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0-dev",
  phase: "Phase 0 — foundations",
  status: "TEST_ONLY",
  blockingReasons: [
    "Saving and opening an encrypted workspace is not built yet (Phase 1).",
    "The security release gates S-01 to S-08 have not been run on Windows 11 Edge and Chrome.",
    "No financial features are available yet.",
  ],
};

export function isApprovedForRealData(info: ReleaseInfo = RELEASE): boolean {
  return info.status === "APPROVED" && info.blockingReasons.length === 0;
}
