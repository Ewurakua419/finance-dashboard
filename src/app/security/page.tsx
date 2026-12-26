import type { Metadata } from "next";
import { RELEASE } from "@/lib/release";

export const metadata: Metadata = { title: "Security, privacy and release information · Household Finance" };

export default function SecurityPage() {
  const testOnly = RELEASE.status !== "APPROVED";
  return (
    <>
      <h1>Security, privacy and release information</h1>
      <p className="purpose-note">
        What this version of the app is, whether it is approved for real financial data, and how it protects
        your information. Nothing on this page comes from your own records.
      </p>

      <section className="card" aria-labelledby="release-heading">
        <h2 id="release-heading">Release status</h2>
        <dl className="facts">
          <dt>Version</dt>
          <dd data-testid="app-version">{RELEASE.version}</dd>
          <dt>Build stage</dt>
          <dd>{RELEASE.phase}</dd>
          <dt>Approved for real data?</dt>
          <dd data-testid="release-status">{testOnly ? "No: test build, made-up data only" : "Yes"}</dd>
        </dl>
        {testOnly && (
          <>
            <h3>Why this build is test-only</h3>
            <ul>
              {RELEASE.blockingReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading">Privacy</h2>
        <dl className="facts">
          <dt>Internet access</dt>
          <dd>None. The app makes no internet connections and has no telemetry, adverts or tracking.</dd>
          <dt>Bank connections</dt>
          <dd>None. The app never asks for bank passwords.</dd>
          <dt>Where data is kept</dt>
          <dd>Only on this computer. This build does not store any data yet.</dd>
          <dt>Planned protection</dt>
          <dd>
            Your workspace will be saved as one encrypted file (AES-256-GCM, with a key made from your passphrase using
            PBKDF2-SHA256 and 600,000 iterations). A forgotten passphrase cannot be recovered.
          </dd>
        </dl>
      </section>

      <section className="card" aria-labelledby="limits-heading">
        <h2 id="limits-heading">Limits you should know about</h2>
        <ul>
          <li>Working offline does not protect against a lost, shared or infected computer. Keep Windows updated and your account locked.</li>
          <li>Files you export (such as Excel or CSV) are not encrypted unless the export screen says so.</li>
          <li>While the app is unlocked, your data is in the computer&apos;s memory.</li>
        </ul>
      </section>
    </>
  );
}
