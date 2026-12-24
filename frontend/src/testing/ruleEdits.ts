/** The owner's book with the three writes #336 adds to a rule's editor answered as the service
 *  answers them: a combo renamed (`PATCH /monitors/{id}` with a name), a total entry split across
 *  the holdings a rule covers (`POST /monitors/{id}/total-entry`), and a watched spread or contract
 *  recorded as held (`POST /spreads`, #408, which deletes nothing since #501: the watch rules on what
 *  it makes stay beside its own, one set exactly as its own attached to it).
 *
 *  The book is `ownerBook`'s plus ONE rule, `CONDOR`: a combo over the condor held as two spreads on
 *  12-18, linked to both — and `r-calls` linked to the call spread alone, as `/quotes` already says,
 *  so the call spread has a rule of its own and the put spread does not. That is the shape
 *  `applyTotalEntry` splits: the one holding with no rule of its own takes the rest.
 *
 *  Every route the page calls is answered on purpose, and a route not named is a 404 that says
 *  which call it was. Each write changes what the next read says, as the real routes do.
 */
import type { Entry, Holding, Monitor } from "../shared/api";
import { EDIT_HEALTH } from "./editBook";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer } from "./ownerBook";

/** A condor's value rule over both of the 12-18 spreads held. */
export const CONDOR: Entry = {
  ...QUOTES.find((q) => q.id === "r-calls")!,
  id: "r-condor", code: "1218_IC", threshold: 8, watched: 6.4, distance: 1.6, triggered: false, fill: 80,
  legs: [
    { sign: -1, option_type: "CALL", strike: 7300 }, { sign: 1, option_type: "CALL", strike: 7350 },
    { sign: -1, option_type: "PUT", strike: 6400 }, { sign: 1, option_type: "PUT", strike: 6350 },
  ],
  positions: [{ id: "h-calls", name: "1218_C7300" }, { id: "h-puts", name: "1218_P6400" }],
  combo_value: 6.4,
} as Entry;

/** `/monitors`' rows for rules that are on, saying what `/quotes` says about each — its figure, its
 *  legs, its links — which `ownerBook`'s rows, carrying defaults, do not. The rules that are off are
 *  NOT here: `splitBook` adds them once, because a caller adding rules later (`extra`, a holding's
 *  new rule) would otherwise serve them again, and two rows with one id is a `/monitors` no service
 *  can answer (#368). */
function monitorsOf(quotes: Entry[]): Monitor[] {
  return quotes.map((q) => {
    const leg = /([CP])(\d+)000$/.exec(q.code);
    return {
      ...MONITORS.find((m) => m.id === q.id) ?? MONITORS[0]!,
      id: q.id, code: q.code, strike_date: q.strike_date, field: q.field, threshold: q.threshold,
      direction: q.direction, compare: q.compare, option_type: q.option_type, legs: q.legs ?? null,
      strike: leg ? Number(leg[2]) : 0, scope: q.scope, positions: q.positions, enabled: true,
      disabled_reason: null,
    } as Monitor;
  });
}

/** The book the split is worked against, as plain data. */
export function splitBook(): { quotes: Entry[]; monitors: Monitor[]; holdings: Holding[] } {
  const quotes = [...structuredClone(QUOTES), structuredClone(CONDOR)];
  const off = structuredClone(MONITORS.filter((m) => !m.enabled));
  return { quotes, monitors: [...monitorsOf(quotes), ...off], holdings: structuredClone(HOLDINGS) };
}

export interface Write { what: string; body: unknown }

/** A watched 8000/8050 call spread holding the lone watched contract, as `/quotes` serves it. */
export const CS: Entry = {
  ...QUOTES.find((q) => q.id === "w-dec31")!,
  id: "m-cs", code: "cs",
  legs: [{ sign: -1, option_type: "CALL", strike: 8000 }, { sign: 1, option_type: "CALL", strike: 8050 }],
} as Entry;

export interface Refusals {
  /** the service's refusal for a PATCH, as [status, words], or null to take it */
  patch?: (id: string, body: Record<string, unknown>) => [number, string] | null;
  totalEntry?: (id: string, body: { entry: number }) => [number, string] | null;
  remove?: (id: string) => [number, string] | null;
  spreads?: (body: unknown) => [number, string] | null;
  /** a watched `POST /spreads` is stored, and its answer lost on the way */
  spreadsLost?: () => boolean;
}

/** How the reads are served, where a test needs them otherwise (#408). */
export interface Reads {
  /** `/monitors` fails: the page has the rows of `/quotes` and no rules from `/monitors` */
  monitorsFail?: boolean;
  /** `/quotes` alone fails, as while the Provider is down */
  quotesFail?: boolean;
  /** `/monitors` is asked and never answers */
  monitorsSilent?: boolean;
  /** what `/monitors` answers in place of the book's rules: what changed elsewhere since `/quotes` */
  rules?: (served: Monitor[]) => Monitor[];
  /** what `/quotes` answers in place of the book's rows, once it says the same */
  quotes?: (served: Entry[]) => Entry[];
  /** the names of the closed holdings `GET /positions` lists beside the open ones */
  names?: string[];
  /** what `/positions` and `/positions/values` answer in place of the open holdings: what was
   *  recorded, corrected or deleted elsewhere since the page read them */
  holdings?: (served: Holding[]) => Holding[];
  /** `/positions` alone fails */
  positionsFail?: boolean;
  /** `/positions/values` alone fails, as while the Provider is down */
  valuesFail?: boolean;
}

/** @param extra rules served beside the book: `CS`, to see a holding take a watched spread */
export function serveRuleEdits(refuse: Refusals = {}, extra: Entry[] = [], reads: Reads = {}): Write[] {
  const writes: Write[] = [];
  const book = splitBook();
  let quotes = [...book.quotes, ...structuredClone(extra)];
  let monitors = [...book.monitors, ...monitorsOf(structuredClone(extra))];
  const holdings = book.holdings;
  let added = 0;
  // a copy, as it was when it was sent: the page must not see a write in a row it read before it
  const reply = (status: number, body: unknown) => {
    const sent = structuredClone(body);
    return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(sent) });
  };
  const refused = (r: [number, string] | null | undefined) => (r ? reply(r[0], { detail: r[1] }) : null);

  window.fetch = ((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    const method = init?.method ?? "GET";
    // reads, whatever their method: `POST /positions/payoff` writes nothing (#291)
    const read = payoffAnswer(path) ?? samplesAnswer(path) ?? volAnswer(path);
    if (read) return reply(200, read);
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    if (method !== "GET") writes.push({ what: `${method} ${path}`, body });

    const id = /^\/monitors\/([^/?]+)(?:\?.*)?$/.exec(path)?.[1];
    if (method === "PATCH" && id) {
      const m = monitors.find((r) => r.id === id);
      if (!m) return reply(404, { detail: "monitor not found" });
      const no = refused(refuse.patch?.(id, body!));
      if (no) return no;
      const { name, ...fields } = body!;
      if (name !== undefined) {
        if (m.legs === null) {
          const why = "only combo monitors can be renamed; a single-leg code is derived from its contract";
          return reply(422, { detail: why });
        }
        // a combo name means one structure (#501): refused where it names a combo of other legs
        const shape = (legs: Monitor["legs"]) => JSON.stringify([...(legs ?? [])]
          .map((l) => `${l.option_type} ${l.strike} ${l.sign} ${l.qty ?? 1}`).sort());
        if (name !== m.code && monitors.some((r) => r.id !== id && r.code === name && r.legs !== null
          && (r.strike_date !== m.strike_date || shape(r.legs) !== shape(m.legs)))) {
          return reply(409, { detail: `'${String(name)}' already names a combo with other legs` });
        }
      }
      const change = name === undefined ? fields : { ...fields, code: name };
      Object.assign(m, change);
      if ("enabled" in fields) m.disabled_reason = fields.enabled ? null : "manual";
      const q = quotes.find((r) => r.id === id);
      if (q) Object.assign(q, change);
      return reply(200, m);
    }

    if (method === "DELETE" && id) {
      if (!monitors.some((r) => r.id === id)) return reply(404, { detail: "monitor not found" });
      const no = refused(refuse.remove?.(id));
      if (no) return no;
      monitors = monitors.filter((r) => r.id !== id);
      quotes = quotes.filter((q) => q.id !== id);
      return reply(204, null);
    }

    const total = /^\/monitors\/([^/]+)\/total-entry$/.exec(path)?.[1];
    if (method === "POST" && total) {
      const m = monitors.find((r) => r.id === total);
      if (!m) return reply(404, { detail: "monitor not found" });
      const no = refused(refuse.totalEntry?.(total, body as { entry: number }));
      if (no) return no;
      // `applyTotalEntry`: the one holding no rule watches alone takes the total less the others
      const solely = new Set(monitors.filter((r) => r.scope === "all" && r.positions.length === 1)
        .map((r) => r.positions[0]!.id));
      const targets = m.positions.filter((p) => !solely.has(p.id));
      if (targets.length !== 1) return reply(422, { detail: "cannot split a total here" });
      const rest = m.positions.filter((p) => p.id !== targets[0]!.id)
        .reduce((s, p) => s + (holdings.find((h) => h.id === p.id)!.entry ?? 0), 0);
      holdings.find((h) => h.id === targets[0]!.id)!.entry = Number(((body!.entry as number) - rest).toFixed(4));
      return reply(200, { ok: true });
    }

    if (method === "POST" && path === "/spreads") {
      const no = refused(refuse.spreads?.(body));
      if (no) return no;
      const sent = body as unknown as {
        strike_date: string;
        spreads: { name: string; legs: { side: string; option_type: string; strike: number; qty?: number }[];
          held: boolean; entry: number | null; contracts: number; opened_at: string | null;
          monitors: { option_type?: string; strike?: number; field?: string; threshold: number;
            direction?: string; compare?: string }[] }[];
      };
      const s = sent.spreads[0]!;
      const contract = (type: string, strike: number) =>
        `US.SPXW${sent.strike_date.slice(2).replaceAll("-", "")}${type[0]}${strike}000`;
      // each Monitor's (code, field) as the route keys it: a leg named watches that contract, on
      // `option_delta` unless a field is given; none named watches the spread's value, under its name
      // (#293) — and one leg alone is that contract, whatever is named
      const keyed = s.monitors.map((n) => ({
        n,
        code: n.option_type !== undefined ? contract(n.option_type, n.strike!)
          : s.legs.length === 1 ? contract(s.legs[0]!.option_type, s.legs[0]!.strike) : s.name,
        field: n.field ?? (n.option_type !== undefined ? "option_delta" : "mid_price"),
        legs: n.option_type === undefined && s.legs.length > 1
          ? s.legs.map((l) => ({ sign: l.side === "short" ? -1 : 1, option_type: l.option_type, strike: l.strike,
            ...(l.qty ? { qty: l.qty } : {}) })) : null,
      }));
      // a watch rule set exactly as one the holding makes is attached to it, its bell kept; every other
      // on a (code, field) it makes stays beside its own, a watch rule still (#501)
      const same = (m: Monitor, k: (typeof keyed)[number]) => m.code === k.code && m.field === k.field
        && m.direction === (k.n.direction ?? "above") && m.compare === (k.n.compare ?? "abs") && m.threshold === k.n.threshold;
      // watched (`held: false`): the rules and no holding, an exact copy refused, each linked to the
      // holding that holds what it watches (`create-spread.ts`)
      if (!s.held) {
        for (const k of keyed) {
          const twin = monitors.find((m) => same(m, k));
          const owner = twin?.positions[0]?.name;
          if (twin) {
            return reply(409, { detail: owner ? `holding '${owner}' already has the rule on (${k.code}, ${k.field}): give this one a different threshold`
              : `monitor for (${k.code}, ${k.field}) already exists` });
          }
        }
        const made = keyed.map((k) => {
          // a contract two holdings have links the rule to neither (`positionsHolding`)
          const having = s.legs.map((l) => holdings.filter((h) => h.strike_date === sent.strike_date
            && h.legs.some((x) => x.option_type === l.option_type && x.strike === l.strike)));
          const on = having.some((h) => h.length > 1) ? [] : [...new Set(having.flat())];
          const row = { ...quotes[0]!, id: `m-added-${++added}`, code: k.code, field: k.field, threshold: k.n.threshold,
            direction: k.n.direction ?? "above", compare: k.n.compare ?? "abs", legs: k.legs, strike_date: sent.strike_date,
            option_type: k.n.option_type ?? "CMB", triggered: false, error: undefined, held: having.some((h) => h.length > 0),
            scope: on.length ? (on[0]!.legs.length === s.legs.length ? "all" : "leg") : null,
            positions: on.map((h) => ({ id: h.id, name: h.name })) } as Entry;
          quotes.push(row);
          monitors = [...monitors, ...monitorsOf([row])];
          return { id: row.id, code: k.code, field: k.field };
        });
        if (refuse.spreadsLost?.()) return Promise.reject(new TypeError("Failed to fetch"));
        return reply(201, { positions: [], monitors: made });
      }
      const attached = keyed.map((k) => monitors.find((m) => m.positions.length === 0 && same(m, k)) ?? null);
      const holding = {
        ...HOLDINGS[0]!, id: "h-new", name: s.name, strike_date: sent.strike_date, contracts: s.contracts,
        entry: s.entry, opened_at: s.opened_at, legs: s.legs, short_strikes: [], legs_delta: null,
      } as Holding;
      holdings.push(holding);
      const linked = [{ id: holding.id, name: holding.name }];
      for (const m of attached) {
        if (m === null) continue;
        m.positions = linked;
        m.scope = "all";
        const q = quotes.find((r) => r.id === m.id);
        if (q) Object.assign(q, { positions: linked, scope: "all", held: true });
      }
      const made = keyed.flatMap((k, i) => (attached[i] ? [] : [{ id: `m-new-${i}`, code: k.code, field: k.field }]));
      for (const [i, k] of keyed.entries()) {
        if (attached[i]) continue;
        const row = { ...quotes[0]!, id: `m-new-${i}`, code: k.code, field: k.field, threshold: k.n.threshold,
          direction: k.n.direction ?? "above", compare: k.n.compare ?? "abs", legs: k.legs, strike_date: sent.strike_date,
          held: true, scope: "all", positions: linked } as Entry;
        quotes.push(row);
        monitors = [...monitors, ...monitorsOf([row])];
      }
      const codes = new Set(s.legs.map((l) => contract(l.option_type, l.strike)));
      // what `/quotes` then says of a rule linked to nothing: its contracts are held, so it is not
      // offered as "Record as held" again — a watch rule kept beside the holding's own (#501)
      for (const q of quotes) {
        const mine = q.legs?.map((l) => contract(l.option_type, l.strike)) ?? [q.code];
        if (q.positions.length === 0 && mine.every((c) => codes.has(c))) q.held = true;
      }
      // the adoption that follows (`adoptOrphanMonitors`), as this book needs it: a rule linked to
      // nothing whose legs hold one of its contracts is linked to the new holding — but never one
      // beside a holding's own, on a (code, field) a linked rule watches (#501)
      const beside = new Set(monitors.filter((m) => m.positions.length > 0).map((m) => `${m.code} ${m.field}`));
      for (const m of monitors) {
        const legs = m.legs?.map((l) => `US.SPXW${m.strike_date.slice(2).replaceAll("-", "")}${l.option_type[0]}${l.strike}000`);
        if (m.positions.length === 0 && !beside.has(`${m.code} ${m.field}`) && legs?.some((c) => codes.has(c))) {
          m.positions = [{ id: holding.id, name: holding.name }];
          m.scope = "all";
        }
      }
      return reply(201, { positions: [{ id: holding.id, name: holding.name }], monitors: made });
    }

    if (method === "GET") {
      // a rule switched off is in no `/quotes`, as the service serves it
      if (path === "/quotes" && reads.quotesFail) return reply(503, { detail: "quotes are not served" });
      if (path === "/quotes") {
        const on = quotes.filter((q) => monitors.find((m) => m.id === q.id)?.enabled !== false);
        return reply(200, reads.quotes?.(on) ?? on);
      }
      if (path === "/monitors" && reads.monitorsSilent) return new Promise(() => undefined);
      if (path === "/monitors") return reads.monitorsFail ? reply(503, { detail: "monitors are not served" }) : reply(200, reads.rules?.(monitors) ?? monitors);
      if (path === "/health") return reply(200, EDIT_HEALTH);
      const held = reads.holdings?.(holdings) ?? holdings;
      if (path === "/positions/values" && reads.valuesFail) return reply(502, { detail: "moomoo call failed" });
      if (path === "/positions/values") return reply(200, held.filter((h) => h.closed_on === null));
      if (path === "/references") return reply(200, []);
      // every holding on record as stored: the open ones, and the closed ones named (#296, #373)
      if (path === "/positions") {
        if (reads.positionsFail) return reply(503, { detail: "positions are not served" });
        return reply(200, [...held.map((h) => ({ ...h, unreadable: h.unreadable ?? null })),
          ...(reads.names ?? []).map((name, i) => ({ ...HOLDINGS[0]!, id: `closed-${i}`, name, closed_on: "2026-11-02", unreadable: null }))]);
      }
    }
    return reply(404, { detail: `${method} ${path} is not served here` });
  }) as unknown as typeof fetch;
  return writes;
}
