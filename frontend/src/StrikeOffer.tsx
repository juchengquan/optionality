/** A strike that is not a multiple of 25 (`strikes.ts`), said under its box with the nearest to press —
 *  once the box is left, never while it is typed in, and never rounded unasked (the owner, 2026-12-24).
 *  One for both add forms: `useStrikeOffers` is a form's, `StrikeOffer` each box's.
 */
import { useEffect, useRef, useState, type RefObject } from "react";

/** Which strike box is being typed in, by the key its form gives it, and whether Save was refused for one. */
export function useStrikeOffers(form: RefObject<HTMLFormElement | null>) {
  const [typing, setTyping] = useState<string | null>(null);
  const [refused, setRefused] = useState(0);
  // what is said takes a line, so a press that leaves the box — on the next leg's type, on Save — would
  // have its button move from under it before the click: it is said once the press is over
  const down = useRef(false);
  const waiting = useRef<string | null>(null);
  const left = (key: string) => setTyping((t) => (t === key ? null : t));
  useEffect(() => {
    const press = () => { down.current = true; };
    const lift = () => {
      down.current = false;
      const key = waiting.current;
      waiting.current = null;
      if (key !== null) setTimeout(() => left(key));
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", lift, true);
      window.removeEventListener("pointercancel", lift, true);
    };
  }, []);
  // Save, at the sheet's foot, may be pressed with the box scrolled away
  useEffect(() => {
    if (refused) form.current?.querySelector(".nx-add-offer")?.scrollIntoView?.({ block: "center" });
  }, [refused]);
  return {
    typing,
    /** a save was refused for a strike: said from now on, whichever box is still being typed in */
    refuse: () => { setTyping(null); setRefused((n) => n + 1); },
    refused: refused > 0,
    typed: (key: string) => { setTyping(key); setRefused(0); },
    leave: (key: string) => { if (down.current) waiting.current = key; else left(key); },
  };
}
export type StrikeOffers = ReturnType<typeof useStrikeOffers>;

/** The props that tie a strike's box to what is said under it, `id` being the box's own. */
export const offerTie = (id: string, said: boolean) =>
  (said ? { "aria-invalid": true, "aria-describedby": `${id}-offer` } : {});

export function StrikeOffer({ id, of, fault, refused, onTake }: {
  /** the box's id, which `offerTie` ties to this */
  id: string;
  /** the box's name, which each button's begins with */
  of: string;
  fault: { words: string; nearest: number[] };
  /** a save was refused for it */
  refused: boolean;
  onTake: (strike: string) => void;
}) {
  return (
    <div className="nx-add-warn nx-add-offer">
      <p key={refused ? "refused" : "left"} id={`${id}-offer`} role={refused ? "alert" : "status"}>{fault.words}</p>
      <span className="nx-add-nearest">
        {fault.nearest.map((k) => (
          <button key={k} type="button" className="nx-add-toggle" aria-label={`${of}: use ${k}`}
                  onClick={(e) => {
                    onTake(String(k));
                    // the button goes with what it settled. A keyboard's press gives the focus to the box;
                    // a finger's does not, which would bring the phone's keyboard up again
                    if (e.detail === 0) document.getElementById(id)?.focus();
                  }}>{k}</button>
        ))}
      </span>
    </div>
  );
}
