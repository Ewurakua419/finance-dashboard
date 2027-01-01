#!/usr/bin/env node
// Developer-only static server for the exported build in ./out.
// Binds to loopback only, serves files read-only, refuses path traversal.
// Never shipped to the owner; the delivered app is served by the Tauri shell.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

const args = process.argv.slice(2);
const portIndex = args.indexOf("--port");
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 4173;
const root = resolve(process.cwd(), "out");
// --app-shell answers the way the Windows app does (Tauri 2.13, get_asset): a
// missing file quietly becomes the Overview page instead of "not found".
const appShell = args.includes("--app-shell");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mjs": "text/javascript; charset=utf-8",
};

async function resolveFile(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  const candidate = resolve(root, "." + normalize(decoded));
  if (candidate !== root && !candidate.startsWith(root + sep)) return null;
  try {
    const info = await stat(candidate);
    if (info.isDirectory()) return join(candidate, "index.html");
    return candidate;
  } catch {
    // Next.js static export with trailingSlash writes route/index.html.
    return null;
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405).end();
      return;
    }
    const file = await resolveFile(req.url ?? "/");
    let body;
    let status = 200;
    let type = "text/html; charset=utf-8";
    try {
      if (!file) throw new Error("missing");
      body = await readFile(file);
      type = MIME[extname(file)] ?? "application/octet-stream";
    } catch {
      if (appShell) {
        const path = (req.url ?? "/").split("?")[0] ?? "/";
        res.writeHead(200, { "Content-Type": MIME[extname(path)] ?? "text/html" }).end(await readFile(join(root, "index.html")));
        return;
      }
      // Behave like a normal static host: serve the exported 404 page.
      body = await readFile(join(root, "404.html"));
      status = 404;
    }
    res.writeHead(status, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving ${root} at http://127.0.0.1:${port}/ (loopback only)`);
});
