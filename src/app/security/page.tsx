import type { Metadata } from "next";
import { WorkspaceSettings } from "@/components/session/WorkspaceSettings";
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
          <dd>
            Only in the workspace file you choose. Nothing is kept in the browser&apos;s own storage, and closing the app without
            saving loses unsaved changes (you are warned first).
          </dd>
          <dt>Encryption</dt>
          <dd>
            The workspace file is encrypted with AES-256-GCM. The key comes from your passphrase using PBKDF2-SHA256 with 600,000
            rounds, and every save uses a fresh random key and nonce. A changed or damaged file is refused, not opened.
          </dd>
        </dl>
      </section>

      <WorkspaceSettings />

      <section className="card" aria-labelledby="saving-heading">
        <h2 id="saving-heading">Saving, locking and recovery</h2>
        <ul>
          <li>
            <strong>Save workspace</strong> writes the encrypted file, reads it back and checks it byte for byte. Only then does the
            status say “Saved”.
          </li>
          <li>
            If this browser can&apos;t write to files directly, <strong>Save updated copy</strong> downloads the file instead. A
            download is not proof that it was saved, so the status stays “not yet confirmed” until you use{" "}
            <strong>Check downloaded copy</strong> to choose the downloaded file.
          </li>
          <li>
            <strong>Save a backup copy</strong> writes a second encrypted file without changing which file Save uses. Keep backups
            somewhere separate, such as a USB drive.
          </li>
          <li>
            <strong>Lock</strong> hides everything and needs your passphrase to come back. It is not saving. The app also locks itself
            after the time set below.
          </li>
          <li>
            Saving into a OneDrive, iCloud or other synced folder copies the encrypted file to that service. The app can&apos;t see
            folder names, so check where you save.
          </li>
          <li>A forgotten passphrase cannot be recovered or reset by anyone.</li>
        </ul>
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
