import { describe, expect, it } from "vitest";
import { RELEASE, isApprovedForRealData } from "./release";

describe("release status (PRD §3.6, §17.1)", () => {
  it("this build is TEST ONLY and lists why", () => {
    expect(RELEASE.status).toBe("TEST_ONLY");
    expect(RELEASE.blockingReasons.length).toBeGreaterThan(0);
    expect(isApprovedForRealData()).toBe(false);
  });

  it("cannot be approved while any blocking reason remains", () => {
    expect(isApprovedForRealData({ ...RELEASE, status: "APPROVED" })).toBe(false);
    expect(isApprovedForRealData({ ...RELEASE, status: "APPROVED", blockingReasons: [] })).toBe(true);
  });
});
