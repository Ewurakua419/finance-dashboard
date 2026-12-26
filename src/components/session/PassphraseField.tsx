"use client";

import { useId } from "react";

/**
 * Passphrase input. Browser autofill and saving are discouraged
 * (autocomplete="off"): the passphrase must live only in the owner's memory.
 */
export function PassphraseField({
  label,
  note,
  value,
  onChange,
  visible,
  autoFocus,
  testId,
}: {
  label: string;
  note?: string;
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  autoFocus?: boolean;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-describedby={note ? `${id}-note` : undefined}
        data-testid={testId}
      />
      {note && (
        <p id={`${id}-note`} className="field-note">
          {note}
        </p>
      )}
    </div>
  );
}
