/** A rule whose stored record is damaged (#574). `GET /monitors` serves it with what the reply can hold:
 *  its threshold or its strike null, its legs empty. Every surface that lists a rule names it, with a dash
 *  for the figure, and the editor opens on it so that it can be put right.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { BookProps } from "../Book";
import { ruleWords } from "../add";
import { DeskBook } from "../desk/DeskBook";
import { contractFromWatch } from "../contract";
import { draftOf, patchOf, ruleLabelAmong, ruleOfMonitor } from "../edit";
import { monitorName, needsYou, shapeOf, shortRule, storedRuleWords } from "../needs";
import { PhoneBook } from "../phone/PhoneBook";
import type { Monitor } from "../shared/api";
import { plainView } from "../snapshot/plain";
import { HOLDINGS, monitor, QUOTES } from "../testing/ownerBook";

afterEach(cleanup);

const LEGS = [{ sign: -1, option_type: "CALL", strike: 7300 }, { sign: 1, option_type: "CALL", strike: 7350 }];
const damaged = (id: string, over: Partial<Monitor>) =>
  monitor(id, { code: `rule-${id}`, option_type: "CMB", strike: 0, field: "mid_price", legs: LEGS, enabled: false, ...over });

/** One of each thing the reply leaves empty, switched off by the sweep, and one the owner had muted. */
const DAMAGED: Monitor[] = [
  damaged("no-threshold", { threshold: null, disabled_reason: "unreadable" }),
  damaged("no-stop", { threshold: null, compare: "signed", direction: "below", disabled_reason: "unreadable" }),
  damaged("no-legs", { legs: [], disabled_reason: "unreadable" }),
  damaged("no-created", { created_at: null, disabled_reason: "unreadable" }),
  monitor("no-strike", { strike: null, enabled: false, disabled_reason: "unreadable" }),
  damaged("muted", { threshold: null, disabled_reason: "manual" }),
];

const props = (monitors: Monitor[]): BookProps => ({
  quotes: QUOTES, monitors, holdings: HOLDINGS, holdingsError: null, holdingsAt: null,
  session: true, privacy: false, entryStyle: "opportunity",
});

describe("a rule whose record is damaged (#574)", () => {
  it("is said with a dash where its threshold or its strike is empty", () => {
    const [none, stop] = DAMAGED as [Monitor, Monitor];
    expect(shortRule(shapeOf(none))).toBe("price ≥ —");
    expect(storedRuleWords(none.field, true, none.compare, none.direction, none.threshold)).toBe("price ≥ —");
    // a stop is known by its sign, which is gone with its figure
    expect(shortRule(shapeOf(stop))).toBe("value ≤ —");
    const single = DAMAGED.find((m) => m.id === "no-strike")!;
    expect(monitorName(single)).toMatch(/^\d{8} [CP]—$/);
    expect(ruleWords(single)).toMatch(/^— (call|put) /);
  });

  it("is drawn on the desk, the phone and the picture, beside the rest of the book", () => {
    render(<DeskBook {...props(DAMAGED)} />);
    const desk = document.body.textContent!;
    cleanup();
    render(<div className="nx"><PhoneBook {...props(DAMAGED)} /></div>);
    const phone = screen.getByRole("region", { name: "Switched off" }).textContent!;
    cleanup();
    const needs = needsYou([], DAMAGED, null, null).map((n) => n.text).join(" · ");
    const picture = JSON.stringify(plainView({
      quotes: QUOTES, monitors: DAMAGED, holdings: HOLDINGS, holdingsError: null, holdingsAt: null, session: true,
      privacy: false, needs: [], health: null, polledAt: null, error: null, references: [], hidden: new Set(),
      takenAt: new Date(),
    }));
    for (const m of DAMAGED) {
      const name = monitorName(m);
      for (const [surface, said] of Object.entries({ desk, phone, picture })) expect(said, `${m.id} on the ${surface}`).toContain(name);
      if (m.disabled_reason === "unreadable") expect(needs).toContain(name);
    }
    for (const said of [desk, phone, needs, picture]) expect(said).not.toMatch(/\bnull\b.*≥|≥ null|NaN|C0? null|Cnull|Pnull/);
  });

  it("opens in the editor with the figure to be typed, and sends only what is", () => {
    const rule = ruleOfMonitor(DAMAGED[0]!);
    const draft = draftOf(rule);
    expect(draft.threshold).toBe("");
    expect(patchOf(rule, draft)).toEqual({ error: "type a threshold", at: "threshold" });
    expect(patchOf(rule, { ...draft, threshold: "4.51" })).toEqual({ body: { threshold: 4.51 } });
    expect(ruleLabelAmong(rule, [{ id: "other", code: rule.code, field: rule.field }])).toBe("rule-no-threshold price ≥ —");
  });

  it("is recorded as held with the figure to be typed", () => {
    const rule = ruleOfMonitor(monitor("p", { code: "US.SPXW261231C8000000", threshold: null, enabled: false, disabled_reason: "unreadable" }));
    const draft = contractFromWatch(rule, "2026-12-01", [])!;
    expect([draft.valueAt, draft.deltaAt, ...draft.rules.map((r) => r.threshold)].join()).not.toContain("null");
  });
});
