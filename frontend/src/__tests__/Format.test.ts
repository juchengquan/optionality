/** `shared/format.ts`'s readers, which the page still uses: a contract's short name, the service's
 *  stamp without its zone, New York's trading day and the screen's own clock.
 *
 *  Their cases lived in the old page's suites (`Columns`, `LastTrade`, `Opened`, `Clock`), beside
 *  the tables and forms that drew them, and went with those suites in the swap (#301). They come
 *  back here, against the module alone. The suite runs under TZ=UTC (vitest.config.ts), so a case
 *  that reads the DEVICE's zone writes its instant in another one and states the conversion.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { derivedName } from "../add";
import { contractName, heldLeg, legText, marketDay, namesItsLegs, shortFirst, shortStamp, signedLeg } from "../shared/format";

describe("legs, short as the true minus (#351, 2026-11-16)", () => {
  it("writes a quantity between the sign and the contract, and a quantity of one not at all", () => {
    expect([
      { sign: 1, option_type: "CALL", strike: 7300 }, { sign: -1, option_type: "CALL", strike: 7350, qty: 2 },
      { sign: 1, option_type: "CALL", strike: 7400, qty: 1 },
    ].map((l) => legText(signedLeg(l), "signs")).join(" ")).toBe("+C7300 \u22122C7350 +C7400");
    expect([
      { side: "long", option_type: "PUT", strike: 6400 }, { side: "short", option_type: "PUT", strike: 6350, qty: 2 },
    ].map((l) => legText(heldLeg(l), "signs")).join(" ")).toBe("+P6400 \u22122P6350");
  });
});

/** One spelling of a contract on the page, the bot's and the leg's (2026-11-17): `20261218 P6800`,
 *  letter first, from the CODE — not moomoo's name rewritten, `20261218 P6800`, which another vendor
 *  would have named differently again. The domain's `contractName`, which the page cannot import, so
 *  it is held to the domain's own cases. */
const CONTRACT_CASES = (() => {
  const file = [".", ".."].map((d) => resolve(process.cwd(), d, "testdata/golden/contract.json"))
    .find((f) => existsSync(f))!;
  return (JSON.parse(readFileSync(file, "utf8")) as { cases: { fn: string; name: string; args: string[]; expect: string }[] })
    .cases;
})();

describe("contract names", () => {
  it("has the domain's cases", () => {
    expect(CONTRACT_CASES.filter((c) => c.fn === "contractName").length).toBeGreaterThanOrEqual(4);
    expect(CONTRACT_CASES.filter((c) => c.fn === "shortSpxCode").length).toBeGreaterThanOrEqual(2);
  });
  for (const c of CONTRACT_CASES.filter((x) => x.fn === "contractName")) {
    it(`contractName: ${c.name}`, () => { expect(contractName(c.args[0]!, c.args[1]!)).toBe(c.expect); });
  }
  for (const c of CONTRACT_CASES.filter((x) => x.fn === "shortSpxCode")) {
    // shortSpxCode is contractName with the code as the fallback
    it(`shortSpxCode: ${c.name}`, () => { expect(contractName(c.args[0]!)).toBe(c.expect); });
  }
});

/** The service renders every timestamp in DISPLAY_TZ, so the trailing offset is the same on every
 *  row. The DATE stays: a far strike can go days without a print, and a bare clock would read as
 *  this morning. */
describe("the service's timestamp, shortened", () => {
  it("drops the zone every row repeats", () => {
    expect(shortStamp("2026-10-31 04:16:24+08:00")).toBe("2026-10-31 04:16:24");
  });

  it("drops a negative one too — DISPLAY_TZ is a setting, not a constant", () => {
    expect(shortStamp("2026-10-31 04:16:24-04:00")).toBe("2026-10-31 04:16:24");
  });

  it("keeps the day, which is the half that carries information", () => {
    expect(shortStamp("2026-10-29 04:16:24+08:00")).toContain("2026-10-29");
  });

  it("leaves a stamp that has no zone on it alone", () => {
    expect(shortStamp("2026-10-31 04:16:24")).toBe("2026-10-31 04:16:24");
  });

  it("leaves anything it does not recognise untouched", () => {
    // "x" is what every fixture in this repo passes for a timestamp; a shortener that mangles
    // the unexpected is worse than one that declines
    expect(shortStamp("x")).toBe("x");
    expect(shortStamp("2026-10-31T04:16:24.123Z")).toBe("2026-10-31T04:16:24.123Z");
  });

  it("declines a stamp of a different shape rather than cutting it to length", () => {
    // the same rule `shortContract` states: an ISO `T` with an offset is the near miss that
    // matters — the offset falls exactly where this would cut
    expect(shortStamp("2026-10-31T04:16:24-05:00")).toBe("2026-10-31T04:16:24-05:00");
  });
});

/** Opened is a TRADING day. Samples are keyed to New York's calendar, and vol attribution is null
 *  unless a holding's `opened_at` matches its first sample's day — so through the Singapore
 *  morning, when a trade gets recorded after the 04:00 close, the local date is a day ahead. */
describe("the trading day", () => {
  it("is New York's date, not the local one, through the Singapore morning", () => {
    // 09:20 in Singapore on the 20th: 21:20 on the 19th in New York
    expect(marketDay(new Date("2026-10-20T01:20:00Z"))).toBe("2026-10-19");
  });

  it("rolls when New York's does, not when Singapore's does", () => {
    // 21:00 SGT on the 20th is 09:00 in New York, half an hour before the open
    expect(marketDay(new Date("2026-10-20T13:00:00Z"))).toBe("2026-10-20");
  });
});

describe("a structure's legs, short first (2026-11-16)", () => {
  it("puts the short legs before the long, each side in its given order", () => {
    const legs = [
      { short: false, option_type: "PUT", strike: 6250 }, { short: true, option_type: "PUT", strike: 6300 },
      { short: true, option_type: "CALL", strike: 7400 }, { short: false, option_type: "CALL", strike: 7450 },
    ];
    expect(shortFirst(legs).map((l) => legText(l, "signs")).join(" ")).toBe("−P6300 −C7400 +P6250 +C7450");
    expect(shortFirst<{ short?: boolean; option_type: string; strike: number }>([{ option_type: "CALL", strike: 8000 }]).map((l) => legText(l, "signs"))).toEqual(["C8000"]);
  });
});

describe("a card's name that only spells out its expiry and strikes (2026-12-23)", () => {
  const legs = [{ option_type: "PUT", strike: 6200 }, { option_type: "PUT", strike: 6150 }];
  const condor = [
    { option_type: "PUT", strike: 6900 }, { option_type: "PUT", strike: 6850 },
    { option_type: "CALL", strike: 7700 }, { option_type: "CALL", strike: 7750 },
  ];

  it("names its legs when every part after the expiry is one of them, in any order", () => {
    expect(namesItsLegs("20270129_P6200_P6150", legs)).toBe(true);
    expect(namesItsLegs("20270129_P6150_P6200", legs)).toBe(true);
    // the expiry may be written with six digits too
    expect(namesItsLegs("270129_P6200_P6150", legs)).toBe(true);
    expect(namesItsLegs("20261231_P6900_P6850_C7700_C7750", condor)).toBe(true);
  });

  it("does not when the name is a chosen one, names the wrong legs, or counts one leg twice", () => {
    expect(namesItsLegs("1231_IC", legs)).toBe(false);
    expect(namesItsLegs("20270129_P6200_P6150", condor)).toBe(false);
    expect(namesItsLegs("20270129_C6200_P6150", legs)).toBe(false); // the type is the leg's own
    expect(namesItsLegs("20270129_P6200", legs)).toBe(false); // one leg named, two held
    expect(namesItsLegs("20270129_P6200_P6200", legs)).toBe(false); // the strike is not in the legs
    expect(namesItsLegs("20270129_P6150_P6150", legs)).toBe(false); // one leg counted twice is not two
    expect(namesItsLegs("1612_P6200_P6150", legs)).toBe(false); // no six-digit expiry
    expect(namesItsLegs("20270129", legs)).toBe(false);
  });

  // the names the Add form writes itself (`derivedName`), a side and a quantity on every leg of
  // anything but a plain two-leg spread (2026-12-24)
  const side = (s: "short" | "long", option_type: "PUT" | "CALL", strike: number, qty = 1) => ({ side: s, option_type, strike, qty });
  type Side = ReturnType<typeof side>;
  const derived = (legs: Side[]) => derivedName("2027-02-19", legs.map((l) => ({ ...l, strike: String(l.strike), qty: String(l.qty) })));
  const names = (name: string, legs: Side[]) => namesItsLegs(name, legs.map(heldLeg));
  const CONDOR = [side("long", "PUT", 6150), side("short", "PUT", 6200), side("short", "CALL", 7800), side("long", "CALL", 7850)];
  const FLY = [side("long", "CALL", 7300), side("short", "CALL", 7350, 2), side("long", "CALL", 7400)];

  it("does for every name the Add form derives: a condor's, a butterfly's with its quantity, six legs', a plain spread's", () => {
    expect(derived(CONDOR)).toBe("20270219_+P6150_-P6200_-C7800_+C7850");
    expect(derived(FLY)).toBe("20270219_+C7300_-2C7350_+C7400");
    for (const legs of [CONDOR, FLY, [...CONDOR, side("long", "PUT", 6000, 3), side("short", "CALL", 8000, 12)], CONDOR.slice(0, 2)]) {
      expect(names(derived(legs), legs), derived(legs)).toBe(true);
      // whatever order the service gives the legs in
      expect(names(derived(legs), [...legs].reverse()), derived(legs)).toBe(true);
    }
  });

  it("does not when a side or a quantity it writes is not the leg's, or one is written with no side", () => {
    expect(names("20270219_-P6150_+P6200_-C7800_+C7850", CONDOR)).toBe(false); // the put side bought
    expect(names("20270219_+C7300_-C7350_+C7400", FLY)).toBe(false); // none written is one, and it is two
    expect(names("20270219_+C7300_-3C7350_+C7400", FLY)).toBe(false);
    expect(names("20270219_+2P6150_-P6200_-C7800_+C7850", CONDOR)).toBe(false);
    expect(names("20270219_+C7300_2C7350_+C7400", FLY)).toBe(false); // never a name the form writes
    expect(names("0219_IC", CONDOR)).toBe(false);
    // an unsigned name says nothing of sides or quantities, as before
    expect(names("20270219_C7300_C7350_C7400", FLY)).toBe(true);
  });
});
