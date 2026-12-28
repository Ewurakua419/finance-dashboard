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
  phase: "Phase 3 — PDF statements, scanned pages and card summaries",
  status: "TEST_ONLY",
  blockingReasons: [
    "The security release gates S-01 to S-08 have not been run on Windows 11 Edge and Chrome.",
    "Saving and opening have been tested with simulated files only, not yet with the real Windows file dialogs.",
    "PDF statement reading has been tested with synthetic statements only; reading of real Lloyds and HSBC statements is still to be checked by the owner.",
  ],
};

export function isApprovedForRealData(info: ReleaseInfo = RELEASE): boolean {
  return info.status === "APPROVED" && info.blockingReasons.length === 0;
}
