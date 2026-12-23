/** The demo page's two halves (`.claude/rules/deploy.md`, **The demo deployment**): the stub API
 *  serves the tests' made-up book, stamped with the time of the read, and refuses every write; and
 *  `deploy/Caddyfile.demo` serves the page under the prefix the tailnet strips, sending `/api` to
 *  that stub. Nothing here reaches the service, its database or the live page. */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vitest";

import { CADDY, freePort, get, ROOT } from "./testing/dashboard.mjs";
import { stubApi } from "./testing/stubApi.mjs";

const made = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const send = (port, method, path) => new Promise((resolve, reject) => {
  request({ host: "127.0.0.1", port, method, path }, (res) => {
    const parts = [];
    res.on("data", (b) => parts.push(b));
    res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts).toString() }));
  }).on("error", reject).end();
});

test("the stub API serves the made-up book, stamped with the read's own time, and refuses a write", async () => {
  const api = await stubApi({ now: new Date() });
  try {
    const health = JSON.parse((await get(api.port, "/health", null)).body);
    // as the service writes it: Singapore's wall clock, a fixed +08:00
    const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    expect(health.monitor.last_sweep_at.startsWith(today)).toBe(true);
    expect(health.monitor.last_sweep_at.endsWith("+08:00")).toBe(true);
    const quotes = JSON.parse((await get(api.port, "/quotes", null)).body);
    expect(quotes.length).toBeGreaterThan(0);
    const write = await send(api.port, "POST", "/spreads");
    expect(write.status).toBe(404);
    expect(write.body).toContain("the stub API serves no POST /spreads");
  } finally { api.close(); }
});

test("the demo's Caddy serves the page and sends /api to the stub", async () => {
  if (!CADDY) throw new Error("caddy not found — brew install caddy (the demo's server)");
  const root = mkdtempSync(join(tmpdir(), "demo-page-"));
  made.push(root);
  writeFileSync(join(root, "index.html"), "<!doctype html><title>the demo</title>");
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "assets/page-abc123.js"), "console.log(1)");
  const api = await stubApi();
  const port = await freePort();
  const caddy = spawn(CADDY, ["run", "--config", join(ROOT, "deploy/Caddyfile.demo"), "--adapter", "caddyfile"], {
    env: { ...process.env, OPTIONALITY_DEMO_ROOT: root, DEMO_API_PORT: String(api.port), DEMO_UI_PORT: String(port),
      XDG_CONFIG_HOME: root, XDG_DATA_HOME: root },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  caddy.stderr.on("data", (b) => { log += b; });
  try {
    let page = null;
    for (let i = 0; i < 100 && page === null; i++) {
      try { page = await get(port, "/", null); } catch { /* not yet */ }
      if (page === null) await new Promise((r) => setTimeout(r, 50));
    }
    expect(page, `caddy did not answer:\n${log}`).not.toBeNull();
    expect(page.status).toBe(200);
    expect(page.body.toString()).toContain("the demo");
    expect(page.cache).toBe("no-store");
    // an unknown path is the page too, as the live Caddyfile does
    expect((await get(port, "/anywhere", null)).body.toString()).toContain("the demo");
    expect((await get(port, "/assets/page-abc123.js", null)).cache).toContain("immutable");
    // the prefix is stripped by the tailnet, so /opt-demo/api/health arrives as /api/health
    const health = await get(port, "/api/health", null);
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body.toString()).provider.name).toBe("moomoo");
  } finally {
    caddy.kill("SIGKILL");
    api.close();
  }
}, 60_000);
