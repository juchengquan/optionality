/** The edge between the desk's table and its inspector, which moves (the owner, 2026-12-22): dragged,
 *  or by the arrows 16px at a time, Home to the narrowest and End to the widest; a double-click goes
 *  back to the page's own width. A focusable `separator`, as Flock's sidebars' is.
 *
 *  - **The inspector is on the right**, so left widens it and right narrows it.
 *  - **It says what is DRAWN**: `aria-valuenow` is the inspector's measured width, chosen or not, and
 *    a drag and a key both start from it. The chosen width is held to the window by desk.css, so a
 *    window made smaller narrows the inspector and never changes what is remembered.
 *  - **Remembered when it is settled**: as a drag ends, however it ends — let go, the pointer taken
 *    away, the inspector shut under it — and at each key. A click that moves nothing chooses nothing,
 *    nor does a key at the end it is already at.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { clearInspectorWidth, writeInspectorWidth } from "../shared/prefs";
import { heldWidth, inspectorBounds, KEY_STEP, type Bounds } from "./inspectorWidth";

interface Measured extends Bounds {
  now: number;
}

interface Drag {
  pointer: number;
  from: number;
  /** the width drawn as it began */
  width: number;
  /** the width it has reached, or null while it has moved nothing */
  reached: number | null;
}

/** `edge` sits in the box that holds the inspector, and that box in the desk's grid. */
function measure(edge: HTMLElement): Measured {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return {
    now: Math.round(edge.parentElement!.getBoundingClientRect().width),
    ...inspectorBounds(edge.closest(".nxd")?.clientWidth ?? 0, rem),
  };
}

export function InspectorEdge({ controls, onChoose }: {
  /** the inspector's id */
  controls: string;
  /** a width to draw, or null for the page's own */
  onChoose: (width: number | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const read = () => setMeasured((was) => {
      const is = measure(el);
      return was && was.now === is.now && was.min === is.min && was.max === is.max ? was : is;
    });
    read();
    // the text size can change with neither box changing its own
    window.addEventListener("resize", read);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    watch?.observe(el.parentElement!);
    const desk = el.closest(".nxd");
    if (desk) watch?.observe(desk);
    return () => { window.removeEventListener("resize", read); watch?.disconnect(); };
  }, []);

  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.reached !== null) writeInspectorWidth(d.reached);
    setDragging(false);
  };
  // the inspector shut in the middle of a drag: what it reached is remembered all the same
  useEffect(() => end, []);

  return (
    <div
      ref={ref} className="nxd-edge" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="resize the inspector" aria-controls={controls} data-dragging={dragging ? "" : undefined}
      aria-valuenow={measured?.now} aria-valuemin={measured?.min} aria-valuemax={measured?.max}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        // moves outside the edge are still its own; a pointer that cannot be held still drags over it
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
        drag.current = {
          pointer: e.pointerId, from: e.clientX, width: measure(e.currentTarget).now, reached: null,
        };
        setDragging(true);
      }}
      // refused, or Safari selects the page's text all the way along the drag; and with it goes the
      // focus a press gives, so that is given here
      onMouseDown={(e) => { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        const to = heldWidth(d.width - (e.clientX - d.from), measure(e.currentTarget));
        if (to === (d.reached ?? d.width)) return;
        d.reached = to;
        onChoose(to);
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDoubleClick={() => { clearInspectorWidth(); onChoose(null); }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const { now, ...bounds } = measure(e.currentTarget);
        const asked = e.key === "ArrowLeft" ? now + KEY_STEP : e.key === "ArrowRight" ? now - KEY_STEP
          : e.key === "Home" ? bounds.min : e.key === "End" ? bounds.max : null;
        if (asked === null) return;
        e.preventDefault();
        const to = heldWidth(asked, bounds);
        if (to === now) return;
        writeInspectorWidth(to);
        onChoose(to);
      }}
    />
  );
}
