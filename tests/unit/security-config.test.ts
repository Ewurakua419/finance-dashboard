import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASE_DIRECTIVES, buildPolicy } from "../../scripts/csp-policy.mjs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function parsePolicy(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...values] = part.split(/\s+/);
        return [name ?? "", values];
      }),
  );
}

/** Additions Tauri needs for its own IPC channel; nothing else may differ. */
const TAURI_EXTRAS: Record<string, string[]> = { "connect-src": ["ipc:", "http://ipc.localhost"] };

describe("content security policy configuration", () => {
  it("never allows unsafe-inline, unsafe-eval, blob: workers or wildcard sources", () => {
    const policy = buildPolicy(["abc="]);
    expect(policy).not.toMatch(/'unsafe-inline'|'unsafe-eval'|'unsafe-hashes'|\*/);
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval' 'sha256-abc='");
    expect(parsePolicy(policy).get("default-src")).toEqual(["'none'"]);
    expect(parsePolicy(policy).get("worker-src")).toEqual(["'self'"]);
    expect(parsePolicy(policy).get("connect-src")).toEqual(["'self'"]);
  });

  it("allows WebAssembly compilation only for scripts, never JavaScript eval (Phase 3 OCR)", () => {
    const parsed = parsePolicy(buildPolicy());
    for (const [name, values] of parsed) {
      if (values.includes("'wasm-unsafe-eval'")) expect(name).toBe("script-src");
    }
    expect(parsed.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("the Tauri shell enforces the same policy as the browser build", () => {
    const conf = JSON.parse(read("src-tauri/tauri.conf.json")) as {
      app: { security: { csp: string; freezePrototype: boolean; dangerousDisableAssetCspModification: boolean } };
    };
    const tauri = parsePolicy(conf.app.security.csp);
    const expected = new Map(Object.entries(BASE_DIRECTIVES).map(([k, v]) => [k, [...v, ...(TAURI_EXTRAS[k] ?? [])]]));
    expect(Object.fromEntries(tauri)).toEqual(Object.fromEntries(expected));
    expect(conf.app.security.freezePrototype).toBe(true);
    expect(conf.app.security.dangerousDisableAssetCspModification).toBe(false);
  });
});

describe("reproducible build (exact-build fingerprint, §3.2)", () => {
  it("uses a deterministic Next.js build ID derived from the app version", async () => {
    const { default: config } = await import("../../next.config");
    const pkg = JSON.parse(read("package.json")) as { version: string };
    expect(config.generateBuildId).toBeTypeOf("function");
    const first = await config.generateBuildId?.();
    expect(first).toBe(`hf-${pkg.version}`);
    expect(await config.generateBuildId?.()).toBe(first);
  });
});

describe("Tauri shell hardening", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json")) as {
    app: { withGlobalTauri: boolean; windows: Array<{ devtools?: boolean }> };
    bundle: { windows: { webviewInstallMode: { type: string } } };
  };

  it("does not expose the Tauri API globally or enable devtools", () => {
    expect(conf.app.withGlobalTauri).toBe(false);
    expect(conf.app.windows.every((w) => w.devtools === false)).toBe(true);
  });

  it("never downloads WebView2 from the internet during install (offline, PRD §1.2)", () => {
    expect(conf.bundle.windows.webviewInstallMode.type).toBe("skip");
  });

  it("grants the main window no native permissions in Phase 0 (least privilege)", () => {
    const capability = JSON.parse(read("src-tauri/capabilities/default.json")) as { permissions: unknown[] };
    expect(capability.permissions).toEqual([]);
  });
});

describe("supply-chain settings (OWASP A03:2025)", () => {
  it("npm installs exact versions and does not run install scripts", () => {
    const npmrc = read(".npmrc");
    expect(npmrc).toMatch(/^save-exact=true$/m);
    expect(npmrc).toMatch(/^ignore-scripts=true$/m);
  });

  it("every declared dependency is pinned to an exact version", () => {
    const pkg = JSON.parse(read("package.json")) as Record<string, Record<string, string> | undefined>;
    for (const field of ["dependencies", "devDependencies"]) {
      for (const [name, range] of Object.entries(pkg[field] ?? {})) {
        expect(range, `${name} in ${field}`).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
      }
    }
  });

  it("Rust crates are pinned exactly", () => {
    const cargo = read("src-tauri/Cargo.toml");
    for (const line of cargo.split("\n").filter((l) => /^tauri(-build)?\s*=/.test(l))) {
      expect(line).toMatch(/version = "=\d+\.\d+\.\d+"/);
    }
  });
});
