// The guided page for the checks that need a person. Developer-only, on this
// computer only (127.0.0.1). Answers are accepted only from the page itself:
// the address, the origin and a one-time code are all checked.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { CHECK_FILES, LIST, PLACES, report, ROOT, writeResults } from "./results.mjs";

const PORT = 4174;
const APP = "http://127.0.0.1:4173/";
const HOST = `127.0.0.1:${PORT}`;
const ASSETS = { "/": ["guide.html", "text/html"], "/guide.css": ["guide.css", "text/css"], "/guide.js": ["guide.js", "text/javascript"] };
const win = process.platform === "win32";

const detached = (command, args) => {
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
};
const INSTALLER = join(ROOT, "src-tauri", "target", "release", "bundle", "nsis");
const exe = () => join(ROOT, "src-tauri", "target", "release", "household-finance.exe");

/** Fixed actions only: nothing from the page is ever put into a command. */
const OPEN = {
  edge: () => (win ? detached("cmd", ["/c", "start", "", "msedge", APP]) : detached("open", [APP])),
  chrome: () => (win ? detached("cmd", ["/c", "start", "", "chrome", APP]) : detached("open", ["-a", "Google Chrome", APP])),
  app: () => existsSync(exe()) && detached(exe(), []),
  files: () => detached(win ? "explorer" : "open", [CHECK_FILES]),
  installer: () => detached(win ? "explorer" : "open", [INSTALLER]),
  results: () => detached(win ? "explorer" : "open", [join(ROOT, "check-results")]),
};

export function guideServer(state, { token = randomBytes(24).toString("hex"), open = OPEN } = {}) {
  const view = () => ({ steps: LIST.byHand, places: PLACES, answers: state.byHand, appBuilt: existsSync(exe()), installerBuilt: existsSync(INSTALLER), automatic: Object.values(state.automatic).map(({ title, ok, detail }) => ({ title, ok, detail })), report: report(state) });
  const steps = new Map(LIST.byHand.flatMap((s) => s.places.map((p) => [`${s.id}:${p}`, s])));
  return createServer((req, res) => {
    const send = (status, type, body) =>
      res
        .writeHead(status, {
          "Content-Type": `${type}; charset=utf-8`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        })
        .end(body);
    const json = (status, value) => send(status, "application/json", JSON.stringify(value));
    if (req.headers.host !== HOST) return send(403, "text/plain", "Not allowed");
    if (req.method === "GET") {
      const asset = ASSETS[req.url];
      if (!asset) return send(404, "text/plain", "Not found");
      return send(200, asset[1], readFileSync(join(ROOT, "scripts", "checks", asset[0]), "utf8").replace("{{TOKEN}}", token));
    }
    if (req.method !== "POST" || req.headers.origin !== `http://${HOST}` || req.headers["x-token"] !== token) return send(403, "text/plain", "Not allowed");
    let body = "";
    req.on("data", (d) => {
      body += d;
      if (body.length > 10_000) req.destroy();
    });
    req.on("end", () => {
      try {
        const input = body === "" ? {} : JSON.parse(body);
        if (req.url === "/state") return json(200, view());
        if (req.url === "/open") {
          if (!Object.hasOwn(open, input.what)) return json(400, { error: "Unknown" });
          open[input.what]();
          return json(200, {});
        }
        if (req.url === "/answer") {
          if (!steps.has(input.key) || !["pass", "fail", "skip", null].includes(input.result) || typeof input.note !== "string") return json(400, { error: "Unknown" });
          state.byHand[input.key] = { result: input.result, note: input.note.slice(0, 500), at: new Date().toISOString() };
          writeResults(state);
          return json(200, view());
        }
        return json(404, { error: "Not found" });
      } catch {
        return json(400, { error: "That couldn't be read." });
      }
    });
  });
}

export function serveGuide(state) {
  const app = spawn(process.execPath, ["scripts/serve-out.mjs", "--port", "4173"], { cwd: ROOT, stdio: "ignore" });
  const server = guideServer(state);
  const address = `http://${HOST}/`;
  return new Promise((resolve) => {
    const stop = () => {
      app.kill();
      server.close(() => resolve());
      server.closeAllConnections();
    };
    server.on("error", (e) => {
      console.log(e.code === "EADDRINUSE" ? "The guided page is already open in another window." : String(e));
      app.kill();
      resolve();
    });
    server.listen(PORT, "127.0.0.1", () => {
      console.log(`The guided checks are at ${address}\nLeave this window open while you do them. Press Ctrl+C when you have finished.`);
      if (win) detached("cmd", ["/c", "start", "", address]);
      else detached("open", [address]);
    });
    process.once("SIGINT", stop);
  });
}
