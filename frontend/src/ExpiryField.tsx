/** The expiry of what is being added, one box for the spread's form and the contract's (the owner,
 *  2026-12-24): its label says how far the date is, "expiry · 37 DTE", as the book's own headings write
 *  it and counted as theirs are, from New York's day — for half of each day the owner's is one ahead.
 *  The label stands to the right of the box, on its line, and nothing moves when a date is chosen.
 *  With no date, one half typed or one already passed it says "expiry" alone.
 *
 *  The box is NAMED "expiry" whatever the label says; the count is its description, heard with it. */
import { useId, type Ref } from "react";

import { DateBox } from "./DateBox";
import { daysTo } from "./shared/format";

/** The DTE of a date as its box gives it, or null with none to say. */
function dteOf(expiry: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return null;
  const days = daysTo(today, expiry);
  return days >= 0 ? days : null;
}

export function ExpiryField({ value, today, onChange, inputRef, errorId }: {
  value: string;
  /** the New York trading day (`marketDay`) */
  today: string;
  onChange: (expiry: string) => void;
  inputRef: Ref<HTMLInputElement>;
  /** what the form says is wrong with this date, by the id it is said under */
  errorId?: string;
}) {
  const id = useId();
  const dte = dteOf(value, today);
  const described = [dte === null ? null : id, errorId].filter(Boolean).join(" ");
  return (
    <label className="nx-add-field nx-add-date">
      <DateBox ref={inputRef} aria-label="expiry" value={value}
               aria-invalid={errorId ? true : undefined} aria-describedby={described || undefined}
               onChange={(e) => onChange(e.target.value)} />
      <span>expiry{dte === null ? null : <>{" · "}<span id={id}>{`${dte} DTE`}</span></>}</span>
    </label>
  );
}
