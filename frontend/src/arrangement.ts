import { useEffect, useState } from "react";

import type { ArrangementChoice } from "./shared/prefs";

/** Two arrangements over one capability (ADR 0023): the terminal on the desk, cards on the phone.
 *
 *  The MEASURED width chooses, never the device's name or a user agent: an iPad in portrait is a
 *  phone-shaped screen and a narrow desk window is too, and both want the cards. Below this the
 *  cards, at or above it the terminal — "about 900 CSS pixels", which is where the terminal's
 *  holdings, watchlist and a beside-the-table inspector stop fitting side by side.
 *  One exception, a phone turned on its side (`usePhoneTouch`): past the line, and still a phone.
 */
export const DESK_FROM = 900;

/** The most a phone's screen measures on its short side (Flock's rule, web/src/lib/phone-screen.ts):
 *  an iPhone's is 375–440, most Android phones' 360–412; a tablet's is 600 and more. */
export const PHONE_SHORT_SIDE = 500;

export type Arrangement = "desk" | "phone";

/** Whether the screen is a phone's: its short side under `PHONE_SHORT_SIDE`. The SCREEN, not the
 *  viewport: turned to landscape a phone's viewport is 932px wide or more, and a keyboard that
 *  shrinks the page changes the viewport's height but not the screen. */
export function isPhoneScreen(screen: { width: number; height: number } | undefined): boolean {
  return !!screen && Math.min(screen.width, screen.height) < PHONE_SHORT_SIDE;
}

/** A touch screen of a phone's size: a coarse pointer AND a phone's screen. A touch laptop has the
 *  first and not the second; a narrow desk window the second and not the first. */
export function isPhoneTouch(coarse: boolean, screen: { width: number; height: number } | undefined): boolean {
  return coarse && isPhoneScreen(screen);
}

/** @param phoneTouch a phone held in landscape (as Flock keeps it): its measured width is past
 *  `DESK_FROM`, but turning the page into the desk there would draw the book again and lose its
 *  place, so a phone stays on the phone arrangement whatever its width. A viewer's own choice is
 *  still theirs. */
export function arrangementFor(width: number, choice: ArrangementChoice, phoneTouch = false): Arrangement {
  if (choice !== "auto") return choice;
  if (phoneTouch) return "phone";
  return width >= DESK_FROM ? "desk" : "phone";
}

/** Whether this device is a phone held by touch, re-read on resize and on a change of pointer: a
 *  phone turned to landscape keeps the phone's arrangement. jsdom has no `matchMedia` and no
 *  screen, and reads false, as a desk window does. */
export function usePhoneTouch(): boolean {
  const [phone, setPhone] = useState(readPhoneTouch);
  useEffect(() => {
    const read = () => setPhone(readPhoneTouch());
    const pointer = window.matchMedia?.("(pointer: coarse)");
    pointer?.addEventListener?.("change", read);
    window.addEventListener("resize", read);
    return () => {
      pointer?.removeEventListener?.("change", read);
      window.removeEventListener("resize", read);
    };
  }, []);
  return phone;
}

function readPhoneTouch(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const s = window.screen;
  return isPhoneTouch(coarse, s ? { width: s.width, height: s.height } : undefined);
}

/** The viewport's CSS width, re-read on every resize: a window dragged across the line swaps the
 *  arrangement there and then, as the columns of ADR 0008 are re-fitted. The layout viewport, not
 *  `innerWidth`, so a scrollbar is not counted as room. */
export function useViewportWidth(): number {
  const [width, setWidth] = useState(() => document.documentElement.clientWidth);
  useEffect(() => {
    const read = () => setWidth(document.documentElement.clientWidth);
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return width;
}
