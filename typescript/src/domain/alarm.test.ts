/** The alarm decision, on its own. Previously four branches inside `MonitorSweeper.evaluate`,
 *  reachable only through a database, a fake Provider and a whole sweep. */
import { describe, expect, it } from "vitest";

import {
  agentHoldingNotice, agentNotice, alarmPolicy, alarmTransition, distanceShort, figureShort, lateNotice, ruleShape,
  ruleShort, targetNotice, type AgentHolding, type AgentRule, type AlarmPolicy, type AlarmState, type RuleShape,
  type TargetReached,
} from "./alarm.ts";
import type { Monitor } from "./monitor.ts";

const NOW = new Date("2026-08-10T03:35:32Z");
const POLICY: AlarmPolicy = { cooldownSeconds: 120, repeatSeconds: 1800 };

/** an above-rule on a delta, the commonest shape in the watchlist */
function rule(over: Partial<Monitor> = {}): Monitor {
  return {
    code: "US.SPXW261218C6500000",
    strike_date: "2026-12-18",
    option_type: "CALL",
    strike: 6500,
    field: "option_delta",
    threshold: 0.3,
    direction: "above",
    compare: "abs",
    ...over,
  };
}

/** quiet for long enough that the cooldown is never what a test is measuring */
function calm(over: Partial<AlarmState> = {}): AlarmState {
  return { triggered: false, lastAlarmAt: new Date(NOW.getTime() - 3_600_000), ...over };
}

describe("a breach the engine has not seen before", () => {
  it("turns the flag on and names the figure, the sign and the threshold", () => {
    const d = alarmTransition(rule(), 0.42, "SPX 6500 CALL", calm(), POLICY, NOW);
    expect(d.triggered).toBe(true);
    expect(d.notice).toBe("⚠️ SPX 6500 CALL: |Δ| crossed ≥ 0.30 — 0.420  ▲ past 0.120");
  });

  it("words a below-rule as falling, not crossing", () => {
    const d = alarmTransition(rule({ direction: "below" }), 0.12, "SPX", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ SPX: |Δ| fell ≤ 0.30 — 0.120  ▼ past 0.180");
  });

  it("flips at the exact threshold — there is no value hysteresis", () => {
    const d = alarmTransition(rule(), 0.3, "SPX", calm(), POLICY, NOW);
    expect(d.triggered).toBe(true);
  });

  it("prints the figure as it is, not the magnitude the comparison used", () => {
    // a short put's delta is negative and `compare: abs` is what makes it breach; a notice
    // reading "0.420" would not match the figure anywhere else on the dashboard
    const d = alarmTransition(rule(), -0.42, "SPX", calm(), POLICY, NOW);
    expect(d.triggered).toBe(true);
    expect(d.notice).toContain("\u22120.420");
  });

  it("still turns the flag on inside the cooldown, and says nothing", () => {
    const quiet = calm({ lastAlarmAt: new Date(NOW.getTime() - 30_000) });
    const d = alarmTransition(rule(), 0.42, "SPX", quiet, POLICY, NOW);
    expect(d.triggered).toBe(true);     // the state is tracked whether or not the phone hears
    expect(d.notice).toBeNull();
  });

  it("speaks for a rule that has never alarmed, whatever the cooldown", () => {
    const fresh: AlarmState = { triggered: false, lastAlarmAt: null };
    const d = alarmTransition(rule(), 0.42, "SPX", fresh, { ...POLICY, cooldownSeconds: 86_400 }, NOW);
    expect(d.notice).toContain("crossed");
  });
});

describe("a breach that has gone away", () => {
  it("turns the flag off and says which way the value went", () => {
    const d = alarmTransition(rule(), 0.1, "SPX", calm({ triggered: true }), POLICY, NOW);
    expect(d.triggered).toBe(false);
    expect(d.notice).toBe("✅ SPX: |Δ| back below 0.30 — 0.100  ↑0.200");
  });

  it("recovers a below-rule upward", () => {
    const monitor = rule({ direction: "below" });
    const d = alarmTransition(monitor, 0.9, "SPX", calm({ triggered: true }), POLICY, NOW);
    expect(d.notice).toBe("✅ SPX: |Δ| back above 0.30 — 0.900  ↓0.600");
  });

  it("turns the flag off inside the cooldown too", () => {
    const quiet = calm({ triggered: true, lastAlarmAt: new Date(NOW.getTime() - 30_000) });
    const d = alarmTransition(rule(), 0.1, "SPX", quiet, POLICY, NOW);
    expect(d.triggered).toBe(false);
    expect(d.notice).toBeNull();
  });
});

describe("a breach that is still there", () => {
  it("leaves the flag alone and waits out the cadence", () => {
    const recent = calm({ triggered: true, lastAlarmAt: new Date(NOW.getTime() - 60_000) });
    const d = alarmTransition(rule(), 0.42, "SPX", recent, POLICY, NOW);
    expect(d.triggered).toBeNull();     // nothing changed, so nothing is written
    expect(d.notice).toBeNull();
  });

  it("re-reminds once the cadence has passed, and says it is a reminder", () => {
    const old = calm({ triggered: true, lastAlarmAt: new Date(NOW.getTime() - 1_900_000) });
    const d = alarmTransition(rule(), 0.42, "SPX", old, POLICY, NOW);
    expect(d.triggered).toBeNull();
    expect(d.notice).toBe("⚠️ SPX: |Δ| still ≥ 0.30 — 0.420  ▲ past 0.120 (reminder)");
  });

  it("reminds about a below-rule with its own sign", () => {
    const monitor = rule({ direction: "below" });
    const old = calm({ triggered: true, lastAlarmAt: new Date(NOW.getTime() - 1_900_000) });
    expect(alarmTransition(monitor, 0.1, "SPX", old, POLICY, NOW).notice)
      .toBe("⚠️ SPX: |Δ| still ≤ 0.30 — 0.100  ▼ past 0.200 (reminder)");
  });

  it("never reminds when the cadence is zero", () => {
    const ancient = calm({ triggered: true, lastAlarmAt: new Date(0) });
    const d = alarmTransition(rule(), 0.42, "SPX", ancient, { ...POLICY, repeatSeconds: 0 }, NOW);
    expect(d.notice).toBeNull();
  });

  it("reminds a rule that has never alarmed, rather than waiting for a first alarm", () => {
    // reachable: the fresh breach was swallowed by the cooldown, which wrote the flag and not
    // the stamp. Without this the rule is breached, flagged, and silent for ever.
    const never: AlarmState = { triggered: true, lastAlarmAt: null };
    expect(alarmTransition(rule(), 0.42, "SPX", never, POLICY, NOW).notice).toContain("reminder");
  });
});

describe("a figure exactly at the threshold, held a hair short of it by its sum (#580)", () => {
  const spread = rule({ field: "mid_price", threshold: 4.2 });

  it("crosses, and says it is at the threshold", () => {
    const d = alarmTransition(spread, 0.4 - 4.6, "FEB", calm(), POLICY, NOW);
    expect(d).toEqual({ triggered: true, notice: "⚠️ FEB: |value| crossed ≥ 4.20 — −4.20  ▲ at" });
  });

  it("is no recovery for a rule already ringing", () => {
    const d = alarmTransition(spread, 0.4 - 4.6, "FEB", calm({ triggered: true }), { ...POLICY, repeatSeconds: 0 }, NOW);
    expect(d).toEqual({ triggered: null, notice: null });
  });
});

describe("a quiet rule", () => {
  it("is left entirely alone", () => {
    const d = alarmTransition(rule(), 0.1, "SPX", calm(), POLICY, NOW);
    expect(d).toEqual({ triggered: null, notice: null });
  });
});

describe("the policy", () => {
  it("is read off the settings, so the engine does not spell the two knobs out itself", () => {
    expect(alarmPolicy({ alarmCooldownSeconds: 7, alarmRepeatSeconds: 11 }))
      .toEqual({ cooldownSeconds: 7, repeatSeconds: 11 });
  });
});

/** What the notice says when the rule compares a MAGNITUDE.
 *
 *  `isBreached` compares `Math.abs(value)` under `compare: "abs"`, and the notice once read
 *  "option_delta -0.151 crossed ≥ 0.12" — where -0.151 is not ≥ 0.12 (review, 2026-11-01). It was
 *  made true by mirroring the comparison ("fell ≤ -0.12"). Since #388 the rule is written as what it
 *  compares, `|Δ|`, so the relation is about the size and true as it stands, and the figure is still
 *  printed as served — the number the dashboard shows.
 */
describe("a rule that watches a magnitude", () => {
  const put = rule({ field: "option_delta", threshold: 0.12, direction: "above", compare: "abs" });

  it("says the size crossed, beside the figure as it is", () => {
    const d = alarmTransition(put, -0.15, "1204_P6950", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ 1204_P6950: |Δ| crossed ≥ 0.12 — \u22120.150  ▲ past 0.030");
  });

  it("says the same on a reminder", () => {
    const state = { triggered: true, lastAlarmAt: new Date(NOW.getTime() - 3_600_000) };
    const d = alarmTransition(put, -0.15, "1204_P6950", state, POLICY, NOW);
    expect(d.notice).toBe("⚠️ 1204_P6950: |Δ| still ≥ 0.12 — \u22120.150  ▲ past 0.030 (reminder)");
  });

  it("and on the way back, the size back below its threshold", () => {
    const state = { triggered: true, lastAlarmAt: new Date(NOW.getTime() - 3_600_000) };
    const d = alarmTransition(put, -0.09, "1204_P6950", state, POLICY, NOW);
    expect(d.notice).toBe("✅ 1204_P6950: |Δ| back below 0.12 — \u22120.090  ↑0.030");
  });

  it("says a POSITIVE reading under the same rule the same way", () => {
    const d = alarmTransition(put, 0.15, "1204_C8100", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ 1204_C8100: |Δ| crossed ≥ 0.12 — 0.150  ▲ past 0.030");
  });

  it("says a decayed magnitude under a below-rule as the size that fell", () => {
    const decayed = rule({ threshold: 0.05, direction: "below", compare: "abs" });
    const d = alarmTransition(decayed, -0.03, "1204_P6950", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ 1204_P6950: |Δ| fell ≤ 0.05 — \u22120.030  ▼ past 0.020");
  });

  it("writes a signed rule with no bars, its sign and its threshold's as they are", () => {
    // signed is where a negative threshold is legal and the sign is the whole point
    const signed = rule({ threshold: -0.1, direction: "below", compare: "signed" });
    const d = alarmTransition(signed, -0.15, "1204_P6950", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ 1204_P6950: Δ fell ≤ \u22120.10 — \u22120.150  ▼ past 0.050");
  });

  it("says a held credit's stop as the cost to close crossing up", () => {
    const stop = rule({ field: "mid_price", threshold: -9.44, direction: "below", compare: "signed",
      legs: [{ sign: -1, option_type: "PUT", strike: 6500 }, { sign: 1, option_type: "PUT", strike: 6450 }] });
    const d = alarmTransition(stop, -9.6, "IC", calm(), POLICY, NOW);
    expect(d.notice).toBe("⚠️ IC: close crossed ≥ 9.44 — 9.60  ▲ past 0.16");
    const back = alarmTransition(stop, -3.05, "IC", calm({ triggered: true }), POLICY, NOW);
    expect(back.notice).toBe("✅ IC: close back below 9.44 — 3.05  ↑6.39");
  });
});

/** The short form (#388), which the dashboard writes too: `frontend/src/needs.ts` is held to these
 *  words case for case through `testdata/golden/alarm.json`. */
describe("the short form", () => {
  const r = (over: Partial<RuleShape> = {}): RuleShape =>
    ({ field: "option_delta", combo: false, compare: "abs", direction: "above", threshold: 0.2, ...over });

  it("writes each field as its symbol, and a price as value, a spread's and a contract's alike (#404)", () => {
    const fields = ["mid_price", "option_delta", "option_gamma", "option_theta", "option_vega",
      "option_implied_volatility", "bid_price"];
    expect(fields.map((field) => ruleShort(r({ field, compare: "signed", threshold: 1 }))))
      .toEqual(["value ≥ 1.00", "Δ ≥ 1.00", "Γ ≥ 1.00", "Θ ≥ 1.00", "ν ≥ 1.00", "IV ≥ 1.00", "bid_price ≥ 1.00"]);
    expect(ruleShort(r({ field: "mid_price", combo: true, threshold: 4.51 }))).toBe("|value| ≥ 4.51");
    expect(ruleShort(r({ field: "option_delta", combo: true }))).toBe("|Δ| ≥ 0.20");
  });

  it("bars a magnitude and not a signed figure, and points the sign the rule's way", () => {
    expect(ruleShort(r())).toBe("|Δ| ≥ 0.20");
    expect(ruleShort(r({ compare: "signed" }))).toBe("Δ ≥ 0.20");
    expect(ruleShort(r({ direction: "below" }))).toBe("|Δ| ≤ 0.20");
  });

  it("writes the threshold to two places at least, and to every place it was typed with", () => {
    expect(ruleShort(r({ threshold: 0.125 }))).toBe("|Δ| ≥ 0.125");
    expect(ruleShort(r({ field: "option_gamma", threshold: 0.0012 }))).toBe("|Γ| ≥ 0.0012");
    expect(ruleShort(r({ field: "mid_price", threshold: 5 }))).toBe("|value| ≥ 5.00");
  });

  it("writes a negative with the real minus", () => {
    expect(ruleShort(r({ compare: "signed", direction: "below", threshold: -0.1 }))).toBe("Δ ≤ \u22120.10");
    expect(figureShort(r(), -0.087)).toBe("\u22120.087");
  });

  it("says a held credit's signed stop as the cost to close, and its figure as that cost", () => {
    const stop = r({ field: "mid_price", combo: true, compare: "signed", direction: "below", threshold: -9.44 });
    expect(ruleShort(stop)).toBe("close ≥ 9.44");
    expect(figureShort(stop, -3.05)).toBe("3.05");
    expect(distanceShort(stop, 6.39)).toBe("↑6.39");
    // a below rule on a positive figure is a plain one, not a cost
    expect(ruleShort({ ...stop, threshold: 1.5 })).toBe("value ≤ 1.50");
  });

  it("prints the figure to its field's places", () => {
    expect(figureShort(r({ field: "mid_price" }), 2.1)).toBe("2.10");
    expect(figureShort(r(), 0.0625)).toBe("0.063");
    expect(figureShort(r({ field: "option_gamma" }), 0.00123)).toBe("0.0012");
  });

  it("points the arrow the way the figure must move: up for an above rule, down for a below", () => {
    expect(distanceShort(r(), 0.113)).toBe("↑0.113");
    expect(distanceShort(r({ direction: "below" }), 0.113)).toBe("↓0.113");
  });

  it("says at it and past it with the filled marker", () => {
    expect(distanceShort(r(), 0)).toBe("▲ at");
    expect(distanceShort(r(), -0.05)).toBe("▲ past 0.050");
    expect(distanceShort(r({ direction: "below" }), -0.05)).toBe("▼ past 0.050");
  });

  it("writes the figure and distance to a threshold's places where finer than the field's (review of #388)", () => {
    const fine = r({ field: "mid_price", threshold: 4.505 });
    expect(figureShort(fine, 4.506)).toBe("4.506");
    expect(distanceShort(fine, -0.001)).toBe("▲ past 0.001");
  });

  it("never writes a distance that is not zero as zero", () => {
    expect(distanceShort(r({ threshold: 0.3 }), 0.0000001)).toBe("↑<0.001");
    expect(distanceShort(r({ threshold: 0.3, direction: "below" }), -0.0004)).toBe("▼ past <0.001");
  });

  it("reads a Monitor's shape, a combo by its legs", () => {
    expect(ruleShape(rule())).toEqual(r({ threshold: 0.3 }));
    expect(ruleShape(rule({ legs: [] })).combo).toBe(false);
    expect(ruleShape(rule({ legs: [{ sign: 1, option_type: "PUT", strike: 1 }] })).combo).toBe(true);
  });
});

describe("what the owner is told about an agent's write (#456, ADR 0028)", () => {
  const SPREAD = "1218-6800";
  const PUT = "US.SPXW261218P6800000";
  const agentRule = (over: Partial<AgentRule> = {}): AgentRule => ({
    code: SPREAD, field: "mid_price", combo: true, compare: "abs", direction: "above", threshold: 4.51,
    enabled: true, ...over,
  });

  it("says a rule added, named as every alarm names it, in its short form", () => {
    expect(agentNotice(null, agentRule({ code: "1218-6750", threshold: 3 })))
      .toBe("🤖 agent added 1218-6750 |value| ≥ 3.00");
    expect(agentNotice(null, agentRule({ code: PUT, field: "option_delta", combo: false, threshold: 0.2 })))
      .toBe("🤖 agent added 20261218 P6800 |Δ| ≥ 0.20");
  });

  it("says a rule muted and unmuted", () => {
    const put = agentRule({ code: PUT, field: "option_delta", combo: false, threshold: 0.2 });
    expect(agentNotice(put, { ...put, enabled: false })).toBe("🤖 agent muted 20261218 P6800 |Δ| ≥ 0.20");
    expect(agentNotice({ ...put, enabled: false }, put)).toBe("🤖 agent unmuted 20261218 P6800 |Δ| ≥ 0.20");
  });

  it("says a threshold moved as the rule before and after, its subject said once", () => {
    expect(agentNotice(agentRule(), agentRule({ threshold: 4.8 })))
      .toBe("🤖 agent: 1218-6800 |value| ≥ 4.51 → ≥ 4.80");
    expect(agentNotice(agentRule(), agentRule({ direction: "below" })))
      .toBe("🤖 agent: 1218-6800 |value| ≥ 4.51 → ≤ 4.51");
  });

  it("repeats the subject where the edit changed it", () => {
    expect(agentNotice(agentRule(), agentRule({ compare: "signed" })))
      .toBe("🤖 agent: 1218-6800 |value| ≥ 4.51 → value ≥ 4.51");
    // a held credit's stop is said as its cost to close
    expect(agentNotice(agentRule(), agentRule({ compare: "signed", direction: "below", threshold: -9.44 })))
      .toBe("🤖 agent: 1218-6800 |value| ≥ 4.51 → close ≥ 9.44");
  });

  it("says a rename, and every change one edit made", () => {
    expect(agentNotice(agentRule(), agentRule({ code: "dec-puts" })))
      .toBe("🤖 agent: 1218-6800 → dec-puts |value| ≥ 4.51");
    expect(agentNotice(agentRule(), agentRule({ threshold: 4.8, enabled: false })))
      .toBe("🤖 agent muted 1218-6800 |value| ≥ 4.51 → ≥ 4.80");
  });

  it("names the holding a rule added watches, several sorted by name (review of #457)", () => {
    const put = agentRule({ code: PUT, field: "option_delta", combo: false, threshold: 0.2 });
    expect(agentNotice(null, { ...put, holdings: ["1016_IC"] }))
      .toBe("🤖 agent added 20261218 P6800 |Δ| ≥ 0.20 on 1016_IC");
    expect(agentNotice(null, { ...put, holdings: ["nov-puts", "dec-condor"] }))
      .toBe("🤖 agent added 20261218 P6800 |Δ| ≥ 0.20 on dec-condor, nov-puts");
    expect(agentNotice(null, { ...put, holdings: [] })).toBe("🤖 agent added 20261218 P6800 |Δ| ≥ 0.20");
  });

  it("says an edit that changed nothing said here", () => {
    expect(agentNotice(agentRule(), agentRule())).toBe("🤖 agent: 1218-6800 |value| ≥ 4.51, unchanged");
  });
});

describe("what the owner is told about an agent's write to the book (#458, ADR 0029)", () => {
  const holding = (over: Partial<AgentHolding> = {}): AgentHolding => ({
    name: "dec-condor", strike_date: "2026-12-18",
    legs: [{ side: "long", option_type: "PUT", strike: 6750 }, { side: "short", option_type: "PUT", strike: 6800 }],
    entry: 1.25, contracts: 2, opened_at: "2026-11-19", exit: null, closed_on: null, ...over,
  });
  const rule = (over: Partial<AgentRule> = {}): AgentRule => ({
    code: "1218-6800", field: "mid_price", combo: true, compare: "abs", direction: "above", threshold: 4.51,
    enabled: true, ...over,
  });

  it("says a holding recorded: its legs short first, its contracts, its entry and the day it was opened", () => {
    expect(agentHoldingNotice(null, holding()))
      .toBe("🤖 agent recorded dec-condor 20261218 −P6800 +P6750 ×2 @ 1.25, opened 20261119");
  });

  it("writes a leg's quantity, one contract, a debit and an entry typed finer as everywhere else", () => {
    expect(agentHoldingNotice(null, holding({
      legs: [{ side: "short", option_type: "CALL", strike: 7300, qty: 2 }, { side: "long", option_type: "CALL", strike: 7350 }],
      contracts: 1, entry: -0.125,
    }))).toBe("🤖 agent recorded dec-condor 20261218 −2C7300 +C7350 ×1 @ −0.125, opened 20261119");
  });

  it("names the rules the new holding took over, sorted", () => {
    const put = rule({ code: "US.SPXW261218P6800000", field: "option_delta", combo: false, threshold: 0.2 });
    expect(agentHoldingNotice(null, holding(), [rule()]))
      .toBe("🤖 agent recorded dec-condor 20261218 −P6800 +P6750 ×2 @ 1.25, opened 20261119, taking over 1218-6800 |value| ≥ 4.51");
    expect(agentHoldingNotice(null, holding(), [put, rule(), rule({ code: "1218-6750" })]))
      .toBe("🤖 agent recorded dec-condor 20261218 −P6800 +P6750 ×2 @ 1.25, opened 20261119, taking over "
        + "1218-6750 |value| ≥ 4.51, 1218-6800 |value| ≥ 4.51 and 20261218 P6800 |Δ| ≥ 0.20");
  });

  it("leaves out an entry and an open day it was not given", () => {
    expect(agentHoldingNotice(null, holding({ entry: null, opened_at: null })))
      .toBe("🤖 agent recorded dec-condor 20261218 −P6800 +P6750 ×2");
  });

  it("says a close corrected, only what changed", () => {
    const closed = holding({ exit: 0.4, closed_on: "2026-11-18" });
    expect(agentHoldingNotice(closed, { ...closed, exit: 0.35, closed_on: "2026-11-19" }))
      .toBe("🤖 agent corrected the close of dec-condor: exit 0.40 → 0.35, closed 20261118 → 20261119");
    expect(agentHoldingNotice(closed, { ...closed, exit: -1.5 }))
      .toBe("🤖 agent corrected the close of dec-condor: exit 0.40 → −1.50");
    expect(agentHoldingNotice(closed, { ...closed, closed_on: "2026-11-17" }))
      .toBe("🤖 agent corrected the close of dec-condor: closed 20261118 → 20261117");
    expect(agentHoldingNotice({ ...closed, exit: null }, closed))
      .toBe("🤖 agent corrected the close of dec-condor: exit — → 0.40");
    expect(agentHoldingNotice(closed, closed)).toBe("🤖 agent corrected the close of dec-condor: unchanged");
  });
});

describe("a message Telegram took only when it was tried again (#576)", () => {
  const crossed = "⚠️ 20261218 P6800 |Δ| 0.213 crossed ≥ 0.20";

  it("says when it was meant for on a line of its own, in the zone given, and leaves the rest as it was", () => {
    expect(lateNotice(crossed, new Date("2026-12-26T14:14:59Z"), "Asia/Singapore")).toBe(`⏱ from 22:14\n${crossed}`);
    expect(lateNotice(crossed, new Date("2026-12-26T14:14:59Z"), "America/New_York")).toBe(`⏱ from 09:14\n${crossed}`);
  });

  it("keeps a message of several lines whole, and a midnight as 00", () => {
    expect(lateNotice("one\ntwo %s", new Date("2026-12-26T16:00:00Z"), "Asia/Singapore")).toBe("⏱ from 00:00\none\ntwo %s");
  });
});

describe("a holding at its target (#578)", () => {
  const condor = (over: Partial<TargetReached> = {}): TargetReached =>
    ({ name: "FEB_CONDOR", target: 4.2, entry: 8.4, cost: 4.15, dte: 34, ...over });

  it("says the name and the target, then the entry, the cost now, the share captured and the DTE", () => {
    expect(targetNotice(condor()))
      .toBe("🎯 FEB_CONDOR has reached its target 4.20\nentry 8.40 · now 4.15 · 51% captured · 34 DTE");
  });

  it("writes a price to two places and the share as a whole percent, whatever they are", () => {
    expect(targetNotice(condor({ target: 3.4375, entry: 6.875, cost: 3.4375, dte: 0 })))
      .toBe("🎯 FEB_CONDOR has reached its target 3.44\nentry 6.88 · now 3.44 · 50% captured · 0 DTE");
  });

  it("writes a cost below zero with the real minus, as every figure on the phone is", () => {
    expect(targetNotice(condor({ cost: -0.05 }))).toContain("now −0.05 · 101% captured");
  });

  it("writes a cost a hair below zero as none, never as minus nothing", () => {
    expect(targetNotice(condor({ cost: -0.003 }))).toContain("now 0.00 · 100% captured");
  });

  it("draws a dash for a share no number can hold, never Infinity", () => {
    expect(targetNotice(condor({ target: 0, entry: 5e-324, cost: -1 }))).toContain(" · — captured · ");
  });
});
