#!/usr/bin/env node
// Runs the unit tests under several time zones so date handling cannot
// silently depend on the machine's zone (UTC−11 to UTC+14, plus UK time).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// vitest does not export its CLI entry, so resolve the file directly.
const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
const zones = ["Pacific/Pago_Pago", "America/Los_Angeles", "Europe/London", "Pacific/Kiritimati"];

for (const zone of zones) {
  const result = spawnSync(process.execPath, [vitest, "run", "--silent"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, TZ: zone },
    encoding: "utf8",
  });
  const summary = (result.stdout.match(/Tests\s+.*$/m) ?? ["(no summary)"])[0];
  console.log(`${zone.padEnd(22)} ${summary}`);
  if (result.status !== 0) {
    console.error(result.stdout);
    process.exit(result.status ?? 1);
  }
}
