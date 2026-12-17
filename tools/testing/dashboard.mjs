/** The dashboard served as the live one is, for a test: the COMMITTED bundle (or a copy of it), served
 *  by the real `deploy/Caddyfile`, on ports of its own. Shared by `first-load.test.mjs` (#483) and
 *  `deploy-check.test.mjs` (#488).
 *
 *  Never the live UI's 31416: the Caddyfile is copied with its listener moved, and a second site in
 *  front of it strips `/opt` and proxies, as `tailscale serve --set-path /opt` does in front of the
 *  live one. In front and not inside: stripped inside, the Caddyfile's own `header /assets/*` saw
 *  `/opt/assets/...`, so every asset went out `no-store` and a measured second visit downloaded
 *  everything again. Given an `api` port, the front site also sends `/opt/api/*` there with the
 *  prefix stripped, as the tailnet's `/opt/api` mapping does. Caddy's config and data directories
 *  are the test's own, so nothing it writes lands beside the live Caddy's. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
export const DIST = join(ROOT, "frontend/dist");
const LIVE_LISTENER = ":31416 {";
export const CADDY = process.env.CADDY_BIN || spawnSync("sh", ["-c", "command -v caddy"], { encoding: "utf8" }).stdout.trim();

export function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** One GET, offering `encoding` (none at all when null): the status, the encoding answered, its
 *  Cache-Control and Content-Type, the body. */
export function get(port, path, encoding) {
  return new Promise((resolve, reject) => {
    const headers = encoding === null ? {} : { "Accept-Encoding": encoding };
    request({ host: "127.0.0.1", port, path, headers }, (res) => {
      const parts = [];
      res.on("data", (b) => parts.push(b));
      res.on("end", () => resolve({
        status: res.statusCode, encoding: res.headers["content-encoding"] ?? null,
        cache: res.headers["cache-control"] ?? null, type: res.headers["content-type"] ?? null, body: Buffer.concat(parts),
      }));
    }).on("error", reject).end();
  });
}

/** Serve `root` (the committed bundle unless said) as the live dashboard is served; `front` is
 *  Caddyfile text added to the front site, `api` the port `/opt/api/*` goes to. Resolves once the
 *  page answers 200, with the front site's `port` and `stop()`, which kills this Caddy by its own
 *  process and removes its directory. */
export async function serveDashboard({ root = DIST, api = null, front = "" } = {}) {
  if (!CADDY) throw new Error("caddy not found — brew install caddy (the dashboard's server, ADR 0006)");
  const config = readFileSync(join(ROOT, "deploy/Caddyfile"), "utf8");
  // the listener moved, or this would be a second Caddy on the live UI's port
  if (config.split(LIVE_LISTENER).length !== 2) throw new Error(`deploy/Caddyfile has no single "${LIVE_LISTENER}" to move`);
  const port = await freePort();
  const inner = await freePort();
  const dir = mkdtempSync(join(tmpdir(), "dashboard-"));
  const toApi = api === null ? "" : `\thandle_path /opt/api/* {\n\t\treverse_proxy 127.0.0.1:${api}\n\t}\n`;
  const site = `${front}${toApi}\thandle {\n\t\turi strip_prefix /opt\n\t\treverse_proxy 127.0.0.1:${inner}\n\t}\n`;
  writeFileSync(join(dir, "Caddyfile"), `${config.replace(LIVE_LISTENER, `:${inner} {`)}\n:${port} {\n\tbind 127.0.0.1\n${site}}\n`);
  const caddy = spawn(CADDY, ["run", "--config", join(dir, "Caddyfile"), "--adapter", "caddyfile"], {
    env: { ...process.env, OPTIONALITY_UI_ROOT: root, XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  caddy.stderr.on("data", (b) => { log += b; });
  const stop = () => {
    if (caddy.exitCode === null && caddy.signalCode === null) caddy.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  };
  // a CADDY_BIN naming nothing runnable: said at once, rather than as an unhandled ENOENT and then
  // five seconds of waiting for a server that never started
  let failed = null;
  caddy.on("error", (e) => { failed = e; });
  for (let i = 0; i < 100; i++) {
    if (failed) { stop(); throw new Error(`caddy could not be started from ${CADDY}: ${failed.message}`); }
    try { if ((await get(port, "/opt/", null)).status === 200) return { port, stop }; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  stop();
  throw new Error(`caddy did not answer on ${port}:\n${log}`);
}
