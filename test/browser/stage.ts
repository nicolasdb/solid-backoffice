/**
 * What the robot needs around it, all on this machine: the app, built as it
 * ships and served the way deploy/nginx-site.conf serves it, with an
 * /instance.json of its own; and the trap, which stops and writes down
 * anything the browser sends elsewhere.
 *
 * Nothing here uses Playwright's request interception (`route`): that turns
 * the browser's HTTP cache off, and steps 5 and 6 are about 200 and 304.
 */
import { spawn } from "node:child_process";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { chromium, type Browser } from "@playwright/test";

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** A port nothing listens on, so the robot never talks to a server left from another run. */
export async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await close(probe);
  return port;
}

/** The app as it ships, into `outDir`: never into dist/, which may be someone's build. */
export function buildApp(outDir: string): Promise<void> {
  const env = { ...process.env };
  // Playwright sets NODE_ENV=test, and Vite would then not make a production build.
  delete env.NODE_ENV;
  return new Promise((resolve, reject) => {
    const child = spawn("node_modules/.bin/vite", ["build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "warn"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    child.stdout.on("data", (d) => (said += String(d)));
    child.stderr.on("data", (d) => (said += String(d)));
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`vite build ended with code ${code}:\n${said}`))));
  });
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json",
};

/**
 * Another version put in place of the one in `dir`, as a deploy does it: every
 * script has another name, the page names the new ones, the old ones are gone.
 */
export async function swapVersion(dir: string): Promise<void> {
  const assets = join(dir, "assets");
  const scripts = (await readdir(assets)).filter((name) => name.endsWith(".js"));
  const known = new Set(scripts);
  const renamed = (text: string) => text.replace(/[\w.-]+\.js/g, (name) => (known.has(name) ? `other-${name}` : name));
  await Promise.all(
    scripts.map(async (name) => {
      await writeFile(join(assets, `other-${name}`), renamed(await readFile(join(assets, name), "utf8")));
      await rm(join(assets, name));
    })
  );
  await writeFile(join(dir, "index.html"), renamed(await readFile(join(dir, "index.html"), "utf8")));
}

export interface AppServer {
  url: string;
  /** Every path the browser really asked this server for: a file taken from its cache is not here. */
  asked: string[];
  /** How long `/` waits before it is answered: a slow server. */
  slow: number;
  stop(): Promise<void>;
}

/** Serves the build with deploy/nginx-site.conf's cache headers, and the robot's own /instance.json. */
export async function serveApp(dir: string, instance: object): Promise<AppServer> {
  const asked: string[] = [];
  const app: AppServer = { url: "", asked, slow: 0, stop: () => close(server) };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    asked.push(path);
    if (path === "/" && app.slow) await new Promise((go) => setTimeout(go, app.slow));
    if (path === "/instance.json") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      return res.end(JSON.stringify(instance));
    }
    const file = path === "/" ? "/index.html" : normalize(path);
    try {
      const body = await readFile(join(dir, file));
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": file.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  const port = await listen(server);
  app.url = `http://localhost:${port}/`;
  return app;
}

/**
 * Where Chromium fetches its spelling dictionary the first time someone types
 * in a checked field (tried with spellcheck on, then off). The browser's own,
 * not the app's: blocked like the rest, but not a failure. A page asking for
 * this host still is one: watch.ts lists what pages ask for, by itself.
 */
const DICTIONARY = "redirector.gvt1.com:443";

export interface Trap {
  port: number;
  /** Each address outside this machine that something in the browser asked for, its dictionary aside. */
  caught: string[];
  stop(): Promise<void>;
}

/**
 * The browser's proxy for every host but this machine. It lets nothing
 * through, and what it catches makes the run fail.
 */
export async function setTrap(): Promise<Trap> {
  const caught: string[] = [];
  const server = createServer((req, res) => {
    caught.push(req.url ?? "?");
    res.writeHead(403).end("The robot browser lets nothing leave this machine.");
  });
  server.on("connect", (req, socket) => {
    if (req.url !== DICTIONARY) caught.push(`https://${req.url}`);
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  const port = await listen(server);
  return { port, caught, stop: () => close(server) };
}

/** Chromium itself (not the headless shell), sending all but this machine's addresses to the trap. */
export function openBrowser(trap: Trap): Promise<Browser> {
  return chromium.launch({
    channel: "chromium",
    args: [
      // Chromium goes straight to localhost unless told otherwise (Playwright's own `proxy` option tells it otherwise).
      `--proxy-server=http://127.0.0.1:${trap.port}`,
      // And no name but localhost resolves, should anything go around the proxy.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      // Chromium's own autofill asks Google about each form it meets: give it a closed port here instead.
      // (A second --disable-features would replace Playwright's list, not add to it.)
      "--autofill-server-url=http://localhost:9/",
    ],
  });
}
