import { describe, expect, it } from "vitest";

import { freshnessWords, marketClock } from "../shared/format";
import { setDisplayZone } from "../shared/times";

/** The freshness line, in both zones.
 *
 *  The owner reads this in Singapore and trades a US session, so "fetched at 21:47" says nothing
 *  about where in the trading day the figures are — and the PNG now carries this line to people
 *  who do not know the dashboard's zone at all. A bare second clock would be worse than none, so
 *  the zone is NAMED, and named by the tz database rather than assumed: EDT in October, EST in
 *  January, which no fixed offset of ours would get right twice a year.
 */
describe("the market clock", () => {
  it("names the session time for a summer evening in Singapore", () => {
    // 21:47 on 20261021 in Singapore is 09:47 in New York — a quarter hour before the open
    // marked ET, the market's clock, all year (part F)
    expect(marketClock("2026-10-21 21:47:23+08:00")).toBe("09:47:23 ET");
  });

  it("follows the tz database across the DST change, rather than a fixed offset", () => {
    // the same local evening in January is an hour further back; the mark stays ET
    expect(marketClock("2026-01-21 21:47:23+08:00")).toBe("08:47:23 ET");
  });

  it("says nothing at all when the service's string is not a time", () => {
    // every test fixture in this repo passes "x" here, and so does a service that has never
    // swept — "Invalid Date NaN" beside a real figure reads as a fault in the figure
    expect(marketClock("x")).toBeNull();
    expect(marketClock(null)).toBeNull();
  });
});

/** The freshness line's words: the status line's hover since 2026-12-17, and the saved picture's
 *  header and its text, which still say them whole. */
describe("the freshness line", () => {
  it("gives the service's time, the session's, and the screen's", () => {
    setDisplayZone("Asia/Singapore");
    const line = freshnessWords("2026-10-21 21:47:23+08:00", "21:48:14 SGT", 15);
    // the service's stamp by its zone's name, and dated, being from another day — never "+08:00"
    expect(line).toContain("fetched at Wed 20261021 21:47:23 SGT");
    expect(line).not.toContain("+08:00");
    expect(line, "the session time is missing").toContain("09:47:23 ET");
    expect(line).toContain("screen updated 21:48:14 SGT");
    expect(line).toContain("alarms checked every 15s");
  });

  it("says both cadences: how often this page refreshes, and how often the service sweeps (#442)", () => {
    // the owner's 5s page beside the service's 15s sweep — two knobs, set in two places
    expect(freshnessWords("2026-10-21 21:47:23+08:00", "21:48:14 SGT", 15, undefined, 5))
      .toMatch(/ · screen updated 21:48:14 SGT · refreshes every 5s · alarms checked every 15s$/);
  });

  it("says it is waiting before the first sweep, and claims no session time", () => {
    const line = freshnessWords(null, null, null);
    expect(line).toContain("waiting for first sweep");
    expect(line).not.toMatch(/\bET\b/);
  });
});
