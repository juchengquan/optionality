/** The stored datetime format. Nothing in the Python tests this directly — it is SQLAlchemy's
 *  business there — which is exactly why it needs testing here, where it is ours (ADR 0009). */
import { afterEach, describe, expect, it } from "vitest";

import { displayStored, displayWhereReadable, fromSqlDatetime, readsAsATime, toSqlDatetime } from "./time.ts";

describe("writing", () => {
  it("writes UTC wall time in SQLAlchemy's shape", () => {
    expect(toSqlDatetime(new Date("2026-09-01T15:39:11.940Z"))).toBe("2026-09-01 15:39:11.940000");
  });

  it("pads the fraction to six digits, as every existing row has", () => {
    expect(toSqlDatetime(new Date("2026-09-01T15:39:11.000Z"))).toBe("2026-09-01 15:39:11.000000");
    expect(toSqlDatetime(new Date("2026-09-01T15:39:11.007Z"))).toBe("2026-09-01 15:39:11.007000");
  });
});

describe("reading", () => {
  it("reads a six-digit fraction as a real row has it", () => {
    // a monitor's created_at, copied from the live database
    expect(fromSqlDatetime("2026-09-01 15:39:11.940183").toISOString())
      .toBe("2026-09-01T15:39:11.940Z");
  });

  it("truncates below the millisecond rather than rounding", () => {
    // 999999 microseconds is 999.999 ms; rounding would carry into the next second and make a
    // timestamp that never existed
    expect(fromSqlDatetime("2026-09-01 15:39:11.999999").toISOString())
      .toBe("2026-09-01T15:39:11.999Z");
  });

  it("takes a fraction of any length, and none at all", () => {
    expect(fromSqlDatetime("2026-09-01 15:39:11").toISOString()).toBe("2026-09-01T15:39:11.000Z");
    expect(fromSqlDatetime("2026-09-01 15:39:11.9").toISOString()).toBe("2026-09-01T15:39:11.900Z");
    expect(fromSqlDatetime("2026-09-01 15:39:11.94").toISOString()).toBe("2026-09-01T15:39:11.940Z");
  });

  it("refuses text that is not a stored datetime", () => {
    for (const bad of ["", "2026-09-01", "01/09/2026 15:39:11", "2026-09-01 15:39:11+08:00"]) {
      expect(() => fromSqlDatetime(bad), bad).toThrow(/not a stored datetime/);
    }
  });
});

describe("the zone the text is in", () => {
  const TZ = process.env.TZ;
  afterEach(() => { process.env.TZ = TZ; });

  it("is UTC regardless of the machine's own zone", () => {
    // The suite pins TZ=UTC, which would HIDE a missing Z: a naive parse and a UTC parse agree
    // there. So this test moves the zone on purpose. Node re-reads process.env.TZ, and under
    // Singapore a naive parse of this text would land eight hours early.
    process.env.TZ = "Asia/Singapore";
    expect(fromSqlDatetime("2026-09-01 15:39:11.940183").toISOString())
      .toBe("2026-09-01T15:39:11.940Z");
    process.env.TZ = "America/New_York";
    expect(fromSqlDatetime("2026-09-01 15:39:11.940183").toISOString())
      .toBe("2026-09-01T15:39:11.940Z");
  });

  it("round-trips through both directions in any zone", () => {
    for (const tz of ["UTC", "Asia/Singapore", "America/New_York", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      const stored = "2026-09-01 15:39:11.940000";
      expect(toSqlDatetime(fromSqlDatetime(stored)), tz).toBe(stored);
    }
  });
});

/** the owner's zone, so a UTC-only result cannot pass by coincidence */
const DISPLAY_TZ = "Asia/Singapore";

describe("displayStored", () => {
  it("reads stored text and renders it in the display zone", () => {
    // SQLite round-trips lose tzinfo; stored values are UTC by construction (CLAUDE.md)
    expect(displayStored("2026-08-10 03:35:32.000000", DISPLAY_TZ)).toBe("2026-08-10 11:35:32+08:00");
  });

  it("passes null through", () => {
    expect(displayStored(null, DISPLAY_TZ)).toBeNull();
  });
});

describe("whether a stored value is a time at all (#574)", () => {
  const TIMES = [
    "2026-09-01 15:39:11.940183", "2026-09-01 15:39:11", "2028-02-29 00:00:00.000000",
    "0001-01-02 00:00:00", "9999-12-30 23:59:59.999999",
  ];
  const NOT_TIMES = [
    "garbage", "", "2026-09-01", "2026-09-01T15:39:11Z",
    "2026-02-30 12:00:00", "2026-02-29 12:00:00", "2026-13-01 12:00:00", "2026-09-01 24:00:00", "2026-09-01 12:60:00",
    "0000-06-01 12:00:00", "0001-01-01 23:59:59", "9999-12-31 00:00:00",
    null, undefined, 5, 1e999, new Uint8Array([1]),
  ];

  it("takes one written as the service writes it, up to a day inside each end of the calendar", () => {
    for (const when of TIMES) expect(readsAsATime(when), when).toBe(true);
  });

  it("refuses other text, a day or an hour that never was, and anything that is no text", () => {
    for (const bad of NOT_TIMES) expect(readsAsATime(bad), String(bad)).toBe(false);
  });

  it("is displayed where it is one, in any zone, and is empty where it is not", () => {
    expect(displayWhereReadable("2026-09-01 15:39:11.940183", "Asia/Singapore")).toBe("2026-09-01 23:39:11+08:00");
    for (const zone of ["Pacific/Kiritimati", "Etc/GMT+12"]) {
      for (const when of TIMES) expect(displayWhereReadable(when, zone), `${when} ${zone}`).not.toBeNull();
    }
    for (const bad of NOT_TIMES) expect(displayWhereReadable(bad), String(bad)).toBeNull();
  });
});
