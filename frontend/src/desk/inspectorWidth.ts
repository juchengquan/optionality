/** How wide the desk's inspector may be made (the owner, 2026-12-22): 17rem at the least, and at the
 *  most 60% of the desk's main area — the book's grid, the table and the inspector together — or
 *  45rem, whichever is less. Where the room is so small that the most is under the least, the least
 *  wins. In whole pixels, `rem` the reader's own text size and never 16 by assumption.
 *
 *  desk.css draws the chosen width by the same three figures, so a smaller window narrows it at once
 *  and a larger one gives it back; this says them to the edge that sets it and to a screen reader. */
const LEAST_REM = 17;
const MOST_REM = 45;
const MOST_SHARE = 0.6;

/** How far one press of an arrow moves the edge, as Flock's. */
export const KEY_STEP = 16;

export interface Bounds {
  min: number;
  max: number;
}

export function inspectorBounds(main: number, rem: number): Bounds {
  const min = Math.round(LEAST_REM * rem);
  return { min, max: Math.max(min, Math.round(Math.min(main * MOST_SHARE, MOST_REM * rem))) };
}

/** A width held to its bounds, for drawing or choosing: never a reason to forget the one stored. */
export const heldWidth = (width: number, { min, max }: Bounds) => Math.max(min, Math.min(max, Math.round(width)));
