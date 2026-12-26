"use client";

import type { PassphraseAssessment } from "@/lib/passphrase/strength";

/** Live passphrase strength: text label plus a native <meter> (not colour alone). */
export function StrengthMeter({ assessment, empty }: { assessment: PassphraseAssessment; empty: boolean }) {
  if (empty) return null;
  return (
    <div className="strength" data-testid="strength-meter" aria-live="polite">
      <div className="strength-row">
        <meter className="strength-meter" min={0} max={3} low={1} high={2} optimum={3} value={assessment.score} aria-label="Passphrase strength" />
        <span className="strength-label" data-score={assessment.score}>
          Strength: {assessment.label}
        </span>
      </div>
      {assessment.problems.length > 0 && (
        <ul className="strength-problems">
          {assessment.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {assessment.acceptable && assessment.suggestions.length > 1 && <p className="field-note">{assessment.suggestions[0]}</p>}
    </div>
  );
}
