#!/usr/bin/env node
// Cross-platform wrapper for the Next.js CLI that always disables Next.js
// telemetry (PRD §3.1: no telemetry, including from build tooling).
// Works in cmd.exe and PowerShell as well as POSIX shells.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");

const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
