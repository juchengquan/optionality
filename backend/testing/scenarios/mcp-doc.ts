/** `docs/mcp-tools.md`: the MCP door's table of tools, rendered for a person from
 *  `schema/mcp/server.json` — the one table both backends read and `tools/list` serves. Nothing in
 *  it is written here that the JSON does not say: a tool's `title` is its one-line description,
 *  whether it is `live` (and `cached_by`) makes its notes, and its `tier` puts it under a switch.
 *  `make scenarios` writes the file and `make check-scenarios` fails when it is stale, so the doc
 *  cannot drift from the table an agent is handed. */

/** One tool as much of `schema/mcp/server.json` as the doc reads. */
export interface McpTool {
  name: string;
  title: string;
  /** a write tool's method (ADR 0028); absent, the tool is a GET */
  method?: string;
  /** `rules` answers to `MCP_WRITES`, `positions` to `MCP_WRITES_POSITIONS` beside it */
  tier?: "rules" | "positions";
  path: string;
  live: boolean;
  /** `"route"`: its route already shares and caps the live read (ADR 0027) */
  cached_by?: string;
}

export interface McpSchema {
  server: { name: string; [key: string]: unknown };
  tools: McpTool[];
}

/** What a live tool's read is shared as, in the notes column; nothing for a stored read or a write. */
function notes(tool: McpTool): string {
  if (!tool.live) return "";
  return tool.cached_by === "route"
    ? "live, shared 5 s by the route, capped per 30 s"
    : "live, shared 5 s";
}

/** A cell's text safe inside a table row: a pipe would split it. */
const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll("\n", " ");

function section(title: string, tools: McpTool[], switchNote = ""): string[] {
  return [
    `## ${title} (${tools.length})${switchNote ? ` — ${switchNote}` : ""}`,
    "",
    "| tool | API route | description | notes |",
    "| :- | :- | :- | :- |",
    ...tools.map((t) => `| \`${t.name}\` | \`${t.method ?? "GET"} ${t.path}\` | ${cell(t.title)} | ${notes(t)} |`),
    "",
  ];
}

/** The whole file, from the table. */
export function renderMcpTools(schema: McpSchema): string {
  const reads = schema.tools.filter((t) => t.tier === undefined);
  const rules = schema.tools.filter((t) => t.tier === "rules");
  const positions = schema.tools.filter((t) => t.tier === "positions");
  const lines = [
    "# MCP tools",
    "",
    "Generated from `schema/mcp/server.json` by `make scenarios` — never edit by hand. That JSON is",
    "what both backends read and what `tools/list` serves; each tool's full description, input",
    "schema and MCP annotations are there.",
    "",
    "The door is Streamable HTTP with stateless JSON-RPC at `/mcp` (ADR 0026), behind the API token",
    "like every route. Every tool answers `{source, read_at, data}`: the API route it served (for a",
    "write, the write it made), when it was read in the display zone, and that route's body with its",
    "keys sorted and its figures rounded by key (ADR 0026, amended #454). Every live read shares",
    "what it asks the Provider for 5 seconds across callers. Writes are off unless the switch their",
    "section names is set; off, the tool is not listed and a call to it is a tool error.",
    "",
    ...section("Reads", reads),
    ...section("Writes to rules", rules, "on when `MCP_WRITES=1`"),
    ...section("Writes to the book", positions, "on only when `MCP_WRITES_POSITIONS=1` and `MCP_WRITES=1`"),
    "Every write reaches the route behind the cap of `MCP_WRITES_PER_10_MIN` (10 in any ten",
    "minutes, the route's refusals counted, the door's not) and each success sends one Telegram",
    "line; no tool deletes, closes or places an order.",
    "",
  ];
  return lines.join("\n");
}
