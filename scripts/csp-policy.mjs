// Single source of truth for the Content Security Policy (OWASP A02/A05:2025,
// PRD §3.2 "restrictive content policy"). Used by apply-csp.mjs for the static
// HTML and checked against src-tauri/tauri.conf.json by a unit test.

/** Directives shared by the browser build and the Tauri shell. */
export const BASE_DIRECTIVES = {
  "default-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
  "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'"],
  // 'self' only: Next.js loads its own route payloads from the same origin.
  "connect-src": ["'self'"],
  // PDF parsing will run in a same-origin worker (Phase 4).
  "worker-src": ["'self'", "blob:"],
  "manifest-src": ["'self'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
  "object-src": ["'none'"],
  "frame-src": ["'none'"],
};

/** Serialise directives, optionally adding inline-script hashes. */
export function buildPolicy(scriptHashes = [], extra = {}) {
  const directives = structuredClone(BASE_DIRECTIVES);
  directives["script-src"].push(...scriptHashes.map((h) => `'sha256-${h}'`));
  for (const [name, values] of Object.entries(extra)) {
    directives[name] = [...(directives[name] ?? []), ...values];
  }
  return Object.entries(directives)
    .map(([name, values]) => (values.length ? `${name} ${values.join(" ")}` : name))
    .join("; ");
}
