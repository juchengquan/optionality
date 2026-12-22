/** The page's decisions that are not drawing: which arrangement, and whether New York's
 *  session is open (ADR 0023, amended 2026-11-13: one page, by the session).
 *
 *  The arrangement is state, not a route (ADR 0005), with a default that can be overridden; the
 *  session is the clock's alone. Each is a pure function of what was measured or chosen, tested
 *  here without a page.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { arrangementFor, DESK_FROM, isPhoneScreen, isPhoneTouch, PHONE_SHORT_SIDE } from "../arrangement";
import { inSession, marketPhase, servedWhen, sessionEdge } from "../session";
import { setDisplayZone } from "../shared/times";

describe("the measured width chooses the arrangement", () => {
  it("puts the cards on anything narrower than the desk and the terminal on the rest", () => {
    expect(arrangementFor(390, "auto")).toBe("phone");
    expect(arrangementFor(DESK_FROM - 1, "auto")).toBe("phone");
    expect(arrangementFor(DESK_FROM, "auto")).toBe("desk");
    expect(arrangementFor(2560, "auto")).toBe("desk");
  });

  it("is about 900 CSS pixels, as the ADR decided", () => {
    expect(DESK_FROM).toBe(900);
  });

  it("lets a device force either arrangement whatever its width", () => {
    expect(arrangementFor(390, "desk")).toBe("desk");
    expect(arrangementFor(2560, "phone")).toBe("phone");
  });

  /** As in Flock: a phone turned to landscape is 932px wide, past the desk's line, and turning it
   *  into the desk would draw the book again and lose its place. The SCREEN says it is a phone, not
   *  the viewport. */
  it("keeps a phone in landscape on the phone arrangement, its width past the line", () => {
    expect(arrangementFor(932, "auto", true)).toBe("phone");
    expect(arrangementFor(932, "auto", false)).toBe("desk");
    // a viewer's own choice is still theirs
    expect(arrangementFor(932, "desk", true)).toBe("desk");
  });

  it("is a phone's screen by its SHORT side, whatever way it is turned", () => {
    expect(isPhoneScreen({ width: 390, height: 844 })).toBe(true);
    expect(isPhoneScreen({ width: 932, height: 430 })).toBe(true);
    expect(isPhoneScreen({ width: 1024, height: 768 })).toBe(false);
    expect(isPhoneScreen(undefined)).toBe(false);
    expect(PHONE_SHORT_SIDE).toBe(500);
  });

  it("needs a coarse pointer as well as a phone's screen", () => {
    expect(isPhoneTouch(true, { width: 932, height: 430 })).toBe(true);
    // a touch laptop, and a narrow desk window
    expect(isPhoneTouch(true, { width: 1366, height: 1024 })).toBe(false);
    expect(isPhoneTouch(false, { width: 390, height: 844 })).toBe(false);
  });
});

/** The session as the options trade it: 09:30 to 16:15 New York, Monday to Friday. Instants are
 *  written in UTC, so each test states the conversion rather than leaning on the machine's zone. */
describe("the clock says whether the session is open", () => {
  const at = (iso: string) => new Date(iso);

  it("is in session from the 09:30 open to the 16:15 options close, in winter", () => {
    // Monday 2026-11-09, EST (UTC-5)
    expect(inSession(at("2026-11-09T14:29:59Z"))).toBe(false);
    expect(inSession(at("2026-11-09T14:30:00Z"))).toBe(true);
    // 16:15:00 is in, as the daily sample's window has it; a second later is not
    expect(inSession(at("2026-11-09T21:15:00Z"))).toBe(true);
    expect(inSession(at("2026-11-09T21:15:01Z"))).toBe(false);
  });

  it("moves with New York's summer time, not with the viewer's", () => {
    // Monday 2026-07-06, EDT (UTC-4): the same wall clock an hour earlier in UTC
    expect(inSession(at("2026-07-06T13:29:59Z"))).toBe(false);
    expect(inSession(at("2026-07-06T13:30:00Z"))).toBe(true);
    expect(inSession(at("2026-07-06T20:15:00Z"))).toBe(true);
    expect(inSession(at("2026-07-06T20:15:01Z"))).toBe(false);
  });

  it("crosses the November clock change without slipping an hour", () => {
    // Friday 2026-10-30 is EDT; Monday 2026-11-02 is EST, after the change on Sunday the 1st
    expect(inSession(at("2026-10-30T13:30:00Z"))).toBe(true);
    expect(inSession(at("2026-11-02T13:30:00Z"))).toBe(false);
    expect(inSession(at("2026-11-02T14:30:00Z"))).toBe(true);
  });

  it("is out of session all weekend, at hours that would be the session on a weekday", () => {
    expect(inSession(at("2026-11-07T15:00:00Z"))).toBe(false); // Saturday 10:00 EST
    expect(inSession(at("2026-11-08T15:00:00Z"))).toBe(false); // Sunday
  });

  it("reads New York's day, not UTC's: Monday evening in New York is Tuesday in UTC", () => {
    // 2026-11-10T01:00Z is Monday 20:00 EST — after the close, though UTC already says Tuesday
    expect(inSession(at("2026-11-10T01:00:00Z"))).toBe(false);
  });
});

/** WHICH session the clock is in, or after: the last open or close at or before now (#371's
 *  review). A boolean cannot tell Monday evening from Tuesday evening, and a tab asleep through a
 *  whole session (iOS suspends timers) woke to the same `false` and never valued the book again. */
describe("which of SPX options' sessions the clock is in (#416), as the domain's marketPhase", () => {
  const at = (iso: string) => new Date(iso);
  // the domain's golden cases, instant for instant (typescript/src/cases/inputs.ts)
  const cases: [string, string][] = [
    ["2026-11-09T14:24:59Z", "overnight"], // Monday 09:24:59, GTH's last second
    ["2026-11-09T14:25:00Z", "closed"], // 09:25, GTH's end
    ["2026-11-09T14:29:59Z", "closed"],
    ["2026-11-09T14:30:00Z", "regular"],
    ["2026-11-09T21:15:00Z", "regular"], // 16:15, the options' close
    ["2026-11-09T21:15:01Z", "curb"],
    ["2026-11-09T21:59:59Z", "curb"],
    ["2026-11-09T22:00:00Z", "closed"], // 17:00
    ["2026-11-10T01:14:59Z", "closed"],
    ["2026-11-10T01:15:00Z", "overnight"], // Monday 20:15, Tuesday's GTH
    ["2026-11-14T01:15:00Z", "closed"], // Friday 20:15: no GTH into a Saturday
    ["2026-11-14T17:00:00Z", "closed"], // Saturday noon
    ["2026-11-15T21:40:00Z", "closed"], // Sunday 16:40: no Curb on a Sunday
    ["2026-11-16T01:14:59Z", "closed"],
    ["2026-11-16T01:15:00Z", "overnight"], // Sunday 20:15 starts Monday's trade date
    ["2026-11-16T05:00:00Z", "overnight"],
    ["2026-03-09T00:15:00Z", "overnight"], // Sunday 20:15 EDT, the night the clocks went forward
    ["2026-11-02T01:15:00Z", "overnight"], // Sunday 20:15 EST, the night they went back
  ];
  for (const [iso, phase] of cases) {
    it(`${iso} is ${phase}`, () => expect(marketPhase(at(iso))).toBe(phase));
  }

  it("is regular exactly where inSession is", () => {
    for (const [iso] of cases) expect(marketPhase(at(iso)) === "regular").toBe(inSession(at(iso)));
  });
});

describe("the last edge of the session", () => {
  const at = (iso: string) => new Date(iso);
  const edge = (iso: string) => sessionEdge(at(iso)).toISOString();

  it("is the day's open from 09:30:00 to 16:15:00, and its close from 16:15:01", () => {
    // Monday 2026-11-09, EST (UTC-5)
    expect(edge("2026-11-09T14:30:00Z")).toBe("2026-11-09T14:30:00.000Z");
    expect(edge("2026-11-09T21:15:00Z")).toBe("2026-11-09T14:30:00.000Z");
    expect(edge("2026-11-09T21:15:01Z")).toBe("2026-11-09T21:15:01.000Z");
    expect(edge("2026-11-10T01:00:00Z")).toBe("2026-11-09T21:15:01.000Z"); // Monday 20:00
  });

  it("is the day before's close until the open, and Friday's all weekend", () => {
    expect(edge("2026-11-10T14:29:59Z")).toBe("2026-11-09T21:15:01.000Z"); // Tuesday 09:29:59
    expect(edge("2026-11-07T15:00:00Z")).toBe("2026-11-06T21:15:01.000Z"); // Saturday
    expect(edge("2026-11-08T23:00:00Z")).toBe("2026-11-06T21:15:01.000Z"); // Sunday 18:00
    expect(edge("2026-11-09T14:29:59Z")).toBe("2026-11-06T21:15:01.000Z"); // Monday 09:29:59
  });

  it("changes across a whole session slept through, though the session reads false at both ends", () => {
    // Monday 20:00 and Tuesday 20:00 New York: out of session both times, a session apart
    expect(inSession(at("2026-11-10T01:00:00Z"))).toBe(inSession(at("2026-11-11T01:00:00Z")));
    expect(edge("2026-11-10T01:00:00Z")).not.toBe(edge("2026-11-11T01:00:00Z"));
    // and Friday evening to Monday evening
    expect(edge("2026-11-07T01:00:00Z")).not.toBe(edge("2026-11-10T01:00:00Z"));
  });

  it("is New York's wall clock across the November clock change", () => {
    // Friday 2026-10-30 is EDT (UTC-4): its close is 20:15:01 UTC; Monday 2026-11-02 is EST
    expect(edge("2026-11-01T12:00:00Z")).toBe("2026-10-30T20:15:01.000Z");
    expect(edge("2026-11-02T14:30:00Z")).toBe("2026-11-02T14:30:00.000Z");
    // and March's: Friday 2027-03-12 is EST, Monday 2027-03-15 EDT
    expect(edge("2027-03-14T12:00:00Z")).toBe("2027-03-12T21:15:01.000Z");
    expect(edge("2027-03-15T13:30:00Z")).toBe("2027-03-15T13:30:00.000Z");
  });
});

/** A served time, with its date when it is not from today in the zone it was written in, or when
 *  it predates the session's last edge (#371's review): "valued at 07:00" on a page woken a day
 *  later read as this morning's. */
describe("a served time, dated when it is not this session's", () => {
  // Tuesday 2026-11-10 07:00 in the service's +08:00, Monday 18:00 in New York, after the close
  const now = new Date("2026-11-09T23:00:00Z");
  // with its zone by name (part F): DISPLAY_TZ's, as the page reads it from /health
  beforeEach(() => setDisplayZone("Asia/Singapore"));

  it("is the time alone when it is today's and after the last edge", () => {
    expect(servedWhen("2026-11-10 06:59:11+08:00", now)).toBe("06:59 SGT");
    // Monday 16:20 New York, after the close at 16:15:01, written in +08 on Tuesday
    expect(servedWhen("2026-11-10 05:20:00+08:00", now)).toBe("05:20 SGT");
  });

  it("carries its weekday from earlier in the week, and its date from before that", () => {
    expect(servedWhen("2026-11-09 21:04:11+08:00", now)).toBe("Mon 21:04 SGT");
    expect(servedWhen("2026-11-07 05:15:00+08:00", now)).toBe("Sat 05:15 SGT");
    expect(servedWhen("2026-11-03 21:04:00+08:00", now)).toBe("Tue 20261103 21:04 SGT");
  });

  it("carries its weekday when it is today's but from before the last edge", () => {
    // Tuesday 04:00 in +08 is Monday 15:00 in New York: inside the session that has since closed
    expect(servedWhen("2026-11-10 04:00:00+08:00", now)).toBe("Tue 04:00 SGT");
  });

  it("reads the day in the stamp's own zone, never the device's", () => {
    // the same instant written in New York's zone: Monday's evening there, and today there
    // and named by its own offset, since it is not DISPLAY_TZ's: never said in a zone it was not written in
    expect(servedWhen("2026-11-09 17:59:00-05:00", now)).toBe("17:59 GMT-5");
  });

  it("is the time alone where the stamp gives no zone to judge it by, and nothing without a time", () => {
    // written in DISPLAY_TZ, as everything the service serves is, and said so
    expect(servedWhen("2026-11-03 21:04:00", now)).toBe("21:04 SGT");
    expect(servedWhen("x", now)).toBeNull();
    expect(servedWhen(null, now)).toBeNull();
    expect(servedWhen(undefined, now)).toBeNull();
  });
});
