/** `make scenarios` writes `testdata/scenarios/{http,bot,sweep}/*.json` from the inputs beside this
 *  file; `make check-scenarios` (`--check`) only compares, and fails on any file that is missing,
 *  stale, or left over from an input that is gone (ADR 0021, Decision 4). It writes the HTTP
 *  door's description of itself too, `schema/api/` (`describe` below), checked the same way, and
 *  `docs/mcp-tools.md` — the MCP door's tool table rendered from `schema/mcp/server.json`
 *  (`mcp-doc.ts`), which both backends read — so a tool renamed there and not regenerated fails
 *  `make check-scenarios` with everything else.
 *
 *  Each file is its input's world and event, run through the TypeScript, with what happened
 *  written beside them. Never edited by hand: a scenario that should say something else is an
 *  input that should say something else, or a service that should.
 *
 *  Under `testing/` rather than `backend/tools/` for a reason `check-test-support` enforces: it
 *  runs the service on fake vendors, and nothing outside test support may import those. Run under
 *  `TZ=UTC`, as the golden cases are generated, because the expectations are read under it.
 *
 *  It writes only when run as a program. `check-loads.ts` imports every module under `testing/`
 *  to prove Node can load it, and a generator that ran on import would rewrite the corpus as a
 *  side effect of `make check-api`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { API, API_FILES, MCP_DOC, MCP_SERVER, SCENARIOS, scenarioFiles } from "./corpus.ts";
import { runBot, runHttp, runSweep } from "./doors.ts";
import {
  DOORS, type Door, type Provider, type Vendor, type World, render, slug,
} from "./format.ts";
import { BOT } from "./inputs/bot.ts";
import { request, world } from "./inputs/fixtures.ts";
import { HTTP } from "./inputs/http.ts";
import { SWEEP } from "./inputs/sweep.ts";
import { type McpSchema, renderMcpTools } from "./mcp-doc.ts";
import { dumpTables, openWorld } from "./world.ts";

const sortedKeys = <T>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.keys(record).sort().map((k) => [k, record[k]!]));

/** A vendor's table in the order its rules apply: an outage first, then a refusal, then the
 *  unknown codes, then the figures — quotes last because they are the longest. */
const vendorTable = (v: Vendor) => ({
  down: v.down, rejects: sortedKeys(v.rejects), unknown: [...v.unknown].sort(),
  quotes: sortedKeys(v.quotes),
});

/** The world as a file states it: every key in a fixed order, and the tables as the database
 *  holds them — which is what makes a hand-written input and its file two spellings of one world. */
function written(world: World): World {
  const w = openWorld(world);
  let tables;
  try {
    tables = dumpTables(w.db);
  } finally {
    w.close();
  }
  const p: Provider = world.provider;
  return {
    clock: world.clock,
    settings: sortedKeys(world.settings),
    provider: { name: p.name, reachable: p.reachable, quote_grade: p.quote_grade, ...vendorTable(p) },
    sources: Object.fromEntries(
      Object.keys(world.sources).sort().map((name) => [name, vendorTable(world.sources[name]!)]),
    ),
    // only where IB Gateway is configured; its rules' order, as a vendor's table is written
    ...(world.ibkr_account === undefined ? {} : {
      ibkr_account: {
        down: world.ibkr_account.down, refused: world.ibkr_account.refused,
        fails: world.ibkr_account.fails, account: world.ibkr_account.account,
        lost: world.ibkr_account.lost === null ? null : {
          at: world.ibkr_account.lost.at, words: world.ibkr_account.lost.words,
          down: world.ibkr_account.lost.down,
        },
      },
    }),
    telegram: world.telegram,
    sweeps: world.sweeps.map((s) => ({ at: s.at, down: s.down })),
    tables,
  };
}

/** Every scenario file, by door and file name, as the TypeScript says it should read. */
export async function build(): Promise<Record<Door, Record<string, string>>> {
  const out: Record<Door, Record<string, string>> = { http: {}, bot: {}, sweep: {} };
  const put = (door: Door, name: string, scenario: unknown) => {
    const file = `${slug(name)}.json`;
    if (file in out[door]) throw new Error(`two ${door} scenarios are called "${name}"`);
    out[door][file] = render(scenario);
  };
  // Each event is run on the scenario AS IT WILL BE WRITTEN — through JSON and back — and not on
  // the input. Otherwise an input holding something JSON cannot carry (an `undefined`, a Date)
  // would be run as one world and written as another, and the file would fail its own replay.
  const asWritten = <T>(scenario: T): T => JSON.parse(JSON.stringify(scenario)) as T;
  for (const input of HTTP) {
    // `earlier` only where there are some (the README: "a scenario without the key has none")
    const s = asWritten({
      name: input.name, world: written(input.world),
      ...(input.earlier ? { earlier: input.earlier.map((e) => ({ at: e.at, request: e.request })) } : {}),
      request: input.request,
    });
    put("http", input.name, { ...s, expect: await runHttp(s) });
  }
  for (const input of BOT) {
    const s = asWritten({ name: input.name, world: written(input.world), update: input.update });
    put("bot", input.name, { ...s, expect: await runBot(s) });
  }
  for (const input of SWEEP) {
    const s = asWritten({
      name: input.name, outcomes: input.outcomes, world: written(input.world),
    });
    put("sweep", input.name, { ...s, expect: await runSweep(s) });
  }
  return out;
}

/** `schema/api/`'s files: what the TypeScript answers to `/openapi.json` and `/docs` with
 *  `ROOT_PATH` blank, asked through the door exactly as a scenario asks. The description is
 *  written as every scenario is, two-space JSON in the order the TypeScript builds it, so a PR
 *  that changes a route shows the change line by line; the page is the text it was, unaltered. */
export async function describe(): Promise<Record<(typeof API_FILES)[number], string>> {
  const get = async (path: string): Promise<unknown> => {
    const { response } = await runHttp({
      world: written(world()), request: request("GET", path, null, { anonymous: true }),
    });
    if (response.status !== 200) throw new Error(`GET ${path} answered ${response.status}`);
    return response.body;
  };
  const page = await get("/docs");
  if (typeof page !== "string") throw new Error("GET /docs answered something other than text");
  return { "openapi.json": render(await get("/openapi.json")), "docs.html": page };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes("--check");
  // `--root` writes somewhere else, so the generator can be tried without touching the corpus
  const rootArg = process.argv.indexOf("--root");
  const root = rootArg === -1 ? SCENARIOS : resolve(process.argv[rootArg + 1] ?? ".");
  const stale: string[] = [];
  let count = 0;
  for (const [door, files] of Object.entries(await build()) as [Door, Record<string, string>][]) {
    const dir = join(root, door);
    if (!check) mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(files)) {
      count += 1;
      const path = join(dir, file);
      if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
      if (check) stale.push(`${door}/${file}`);
      else writeFileSync(path, text);
    }
    // a file no input makes any more is a scenario nobody can regenerate: gone, or stale
    for (const file of scenarioFiles(door, root).filter((f) => !(f in files))) {
      if (check) stale.push(`${door}/${file} (no input makes it)`);
      else rmSync(join(dir, file));
    }
  }
  // under `--root`, the description goes beside the doors, in `api/`
  const api = rootArg === -1 ? API : join(root, "api");
  if (!check) mkdirSync(api, { recursive: true });
  const described = await describe();
  for (const [file, text] of Object.entries(described)) {
    const path = join(api, file);
    if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
    if (check) stale.push(`schema/api/${file}`);
    else writeFileSync(path, text);
  }
  for (const file of existsSync(api) ? readdirSync(api).filter((f) => !(f in described)) : []) {
    if (check) stale.push(`schema/api/${file} (nothing writes it)`);
    else rmSync(join(api, file));
  }
  // and the MCP door's table of tools for a person, `docs/mcp-tools.md` (under `--root`, beside
  // the doors, so a trial writes nothing into the repository)
  const mcpDoc = renderMcpTools(
    JSON.parse(readFileSync(MCP_SERVER, "utf8")) as McpSchema,
  );
  const doc = rootArg === -1 ? MCP_DOC : join(root, "mcp-tools.md");
  const docLabel = rootArg === -1 ? "docs/mcp-tools.md" : doc;
  if (existsSync(doc) && readFileSync(doc, "utf8") === mcpDoc) {
    // up to date
  } else if (check) {
    stale.push(docLabel);
  } else {
    mkdirSync(dirname(doc), { recursive: true });
    writeFileSync(doc, mcpDoc);
  }
  if (DOORS.some((door) => scenarioFiles(door, root).length === 0) && check) {
    stale.push("a door with no scenarios at all");
  }
  if (stale.length > 0) {
    console.error(`stale door scenarios: ${stale.join(", ")} — `
      + "run 'make scenarios' and commit the result");
    process.exit(1);
  }
  console.log(check
    ? `door scenarios, schema/api/ and docs/mcp-tools.md match (${count})`
    : `wrote ${count} door scenarios to ${root}, the API's description to ${api}, and the MCP tools to ${doc}`);
}
