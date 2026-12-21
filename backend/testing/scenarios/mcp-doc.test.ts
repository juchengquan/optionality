/** `docs/mcp-tools.md`'s rendering (`mcp-doc.ts`): the MCP door's table rendered from
 *  `schema/mcp/server.json`, so a person can read the tool list without opening the JSON. The real
 *  file is held to what this renders by `make check-scenarios`; these cases hold the rendering
 *  itself, on a small schema of their own. */
import { describe, expect, it } from "vitest";

import { type McpSchema, renderMcpTools } from "./mcp-doc.ts";

const schema: McpSchema = {
  server: { name: "optionality", title: "optionality — an SPX options book", version: "1" },
  tools: [
    { name: "holdings", title: "The book: every open holding, valued", path: "/positions/values", live: true },
    { name: "positions", title: "Every position recorded", path: "/positions", live: false },
    { name: "spread_quote", title: "Price any SPX spread | combo", path: "/spreads/quote", live: true, cached_by: "route" },
    { name: "add_monitor", title: "Add an alarm rule", method: "POST", tier: "rules", path: "/monitors", live: false },
    { name: "record_holding", title: "Record a holding", method: "POST", tier: "positions", path: "/positions", live: false },
  ],
};

describe("the MCP tools doc", () => {
  const doc = renderMcpTools(schema);
  const lines = doc.split("\n");

  it("names the file as generated from server.json", () => {
    expect(doc).toContain("Generated from `schema/mcp/server.json` by `make scenarios`");
    expect(doc).toContain("never edit");
  });

  it("groups the tools by their switch, counting each group", () => {
    expect(doc).toContain("## Reads (3)");
    expect(doc).toContain("## Writes to rules (1) — on when `MCP_WRITES=1`");
    expect(doc).toContain("## Writes to the book (1) — on only when `MCP_WRITES_POSITIONS=1` and `MCP_WRITES=1`");
  });

  it("gives each tool its name, the route it calls, its title as the description, and its notes", () => {
    expect(lines).toContain("| `holdings` | `GET /positions/values` | The book: every open holding, valued | live, shared 5 s |");
    expect(lines).toContain("| `positions` | `GET /positions` | Every position recorded |  |");
    // a `|` in a title would split the row
    expect(lines).toContain("| `spread_quote` | `GET /spreads/quote` | Price any SPX spread \\| combo | live, shared 5 s by the route, capped per 30 s |");
    expect(lines).toContain("| `add_monitor` | `POST /monitors` | Add an alarm rule |  |");
    expect(lines).toContain("| `record_holding` | `POST /positions` | Record a holding |  |");
  });

  it("holds the rows in server.json's order, under their own heading", () => {
    const at = (s: string) => doc.indexOf(s);
    expect(at("## Reads")).toBeLessThan(at("`holdings`"));
    expect(at("`holdings`")).toBeLessThan(at("`positions`"));
    expect(at("`positions`")).toBeLessThan(at("## Writes to rules"));
    expect(at("## Writes to rules")).toBeLessThan(at("`add_monitor`"));
    expect(at("`add_monitor`")).toBeLessThan(at("## Writes to the book"));
    expect(at("## Writes to the book")).toBeLessThan(at("`record_holding`"));
  });

  it("renders one row per tool the schema lists", () => {
    expect(lines.filter((l) => /^\| `/.test(l))).toHaveLength(schema.tools.length);
  });

  it("says what every write goes through, and where the full contract lives", () => {
    expect(doc).toContain("`MCP_WRITES_PER_10_MIN` (10 by default");
    expect(doc).toContain("`SPREAD_QUOTE_CALLS_PER_30S` (12 by default)");
    expect(doc).toContain("schema/mcp/server.json`");
  });

  it("refuses a tier or a cached_by it does not know rather than dropping the row", () => {
    const extra = (tool: object) => ({ ...schema, tools: [...schema.tools, tool] });
    expect(() => renderMcpTools(extra({
      name: "x", title: "X", path: "/x", live: false, tier: "other",
    }) as unknown as McpSchema)).toThrow('tool x: tier "other" is not one this doc knows');
    expect(() => renderMcpTools(extra({
      name: "x", title: "X", path: "/x", live: true, cached_by: "door",
    }) as unknown as McpSchema)).toThrow('tool x: cached_by "door" is not one this doc knows');
  });
});
