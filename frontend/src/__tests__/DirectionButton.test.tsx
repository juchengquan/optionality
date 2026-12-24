/** A rule's direction as one button (the owner, 2026-12-24): the sign in force, a press flips it, and
 *  what the two forms and the rule editor hand it reaches the button itself. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AddSpread } from "../AddSpread";
import { DirectionButton } from "../DirectionButton";
import { directionButton, directionOf } from "../testing/direction";

afterEach(cleanup);

describe("the one direction button", () => {
  it("shows the sign in force, names it first with whose it is, and asks for the other when pressed", () => {
    const onChange = vi.fn();
    const { rerender } = render(<DirectionButton of="spread 2 delta direction" value="above" onChange={onChange} />);
    const button = screen.getByRole("button", { name: "≥ at or above, spread 2 delta direction — flip" });
    expect(button.textContent).toBe("≥");
    fireEvent.click(button);
    rerender(<DirectionButton of="spread 2 delta direction" value="below" onChange={onChange} />);
    expect(screen.getByRole("button", { name: "≤ at or below, spread 2 delta direction — flip" }).textContent).toBe("≤");
    fireEvent.click(screen.getByRole("button"));
    expect(onChange.mock.calls).toEqual([["below"], ["above"]]);
  });

  it("carries a refusal's ties, and disabled asks for nothing", () => {
    const onChange = vi.fn();
    render(<DirectionButton of="direction" value="above" onChange={onChange} disabled aria-invalid aria-describedby="why" />);
    const button = screen.getByRole<HTMLButtonElement>("button");
    expect([button.disabled, button.getAttribute("aria-invalid"), button.getAttribute("aria-describedby")]).toEqual([true, "true", "why"]);
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is not there for a held credit's stop, which stays at or above", () => {
    render(<AddSpread privacy={false} spx={null} spxReason={null} monitors={[]} holdings={[]}
                      onSaved={() => undefined} onCancel={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
    fireEvent.change(screen.getByLabelText("spread 1 entry"), { target: { value: "1.50" } });
    const line = screen.getByRole("switch", { name: "spread 1 value rule" }).parentElement!;
    expect(line.textContent!.match(/[≥≤]/g)).toEqual(["≥"]);
    expect(line.querySelectorAll(".nx-dir")).toHaveLength(0);
    expect(directionOf(document.body, "spread 1 delta direction")).toBe("above");
    // a debit's may be chosen, and starts at or below
    fireEvent.change(screen.getByLabelText("spread 1 entry"), { target: { value: "-1.50" } });
    expect(directionOf(document.body, "spread 1 value direction")).toBe("below");
    expect(directionButton(line, "spread 1 value direction")).toBeTruthy();
  });
});
