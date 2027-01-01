"use client";

import type { ClipboardEvent, DragEvent, InputHTMLAttributes } from "react";

/**
 * A box for a passphrase or a statement's password. Edge and Chrome offer to
 * save anything typed in a password box, and ignore autocomplete="off" there
 * (Windows check 15). So this is a text box drawn as dots, which they don't
 * offer to save. As in a password box, hidden text can't be copied or dragged
 * out. A browser that can't draw the dots gets an ordinary password box.
 */
export function SecretInput({ visible = false, ...rest }: { visible?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className">) {
  const canMask = typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");
  const keepIn = (event: ClipboardEvent | DragEvent) => {
    if (!visible) event.preventDefault();
  };
  return (
    <input
      {...rest}
      {...{ writingsuggestions: "false" }}
      type={visible || canMask ? "text" : "password"}
      className={visible ? undefined : "secret-input"}
      data-secret="true"
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      onCopy={keepIn}
      onCut={keepIn}
      onDragStart={keepIn}
    />
  );
}
