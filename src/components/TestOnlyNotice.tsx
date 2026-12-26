import Link from "next/link";
import { isApprovedForRealData } from "@/lib/release";

/**
 * Concise, prominent test-only warning (PRD §3.6). Shown whenever the build
 * has not passed every mandatory security gate. It must not be hidden or
 * softened for cosmetic reasons.
 */
export function TestOnlyNotice() {
  if (isApprovedForRealData()) return null;
  return (
    <section className="test-only" aria-labelledby="test-only-heading" data-testid="test-only-notice">
      <h2 id="test-only-heading" className="test-only-title">
        Test build: use made-up data only
      </h2>
      <p className="test-only-body">
        This version has not passed its security checks, so do not enter real bank statements or
        financial details. <Link href="/security/">See why</Link>.
      </p>
    </section>
  );
}
