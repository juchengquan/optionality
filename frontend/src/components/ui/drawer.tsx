import * as React from "react"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

/** The phone's bottom sheet, every one of them: `sheet.tsx`'s, and swiped away downwards (the owner,
 *  2026-12-22), by its handle or by its content where that is at its top. Open or shut, with no stop
 *  between. It keeps `sheet.tsx`'s slot names, being the same thing to whatever looks for one. */
function Drawer({ ...props }: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root data-slot="sheet" {...props} />
}

/** The popup is what scrolls, so that a sticky header sticks in it. The drawer looks for something
 *  under the finger that scrolls, as it goes down and at each move, and drags only where that is at its
 *  top. Held by the handle it must find nothing, whatever the content has scrolled to: so for as long
 *  as the handle is held, the popup is no scroller. */
const popupOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-slot=sheet-content]")
function hold(e: React.TouchEvent<HTMLElement>) {
  popupOf(e.currentTarget)?.style.setProperty("overflow-y", "hidden")
}
function letGo(e: React.TouchEvent<HTMLElement>) {
  popupOf(e.currentTarget)?.style.removeProperty("overflow-y")
}

/** How far a finger goes before it is told which way it is going: Base UI's own slop between axes. */
const TOLD_AT = 6

/** Two gestures on the content the drawer would take for its own, and is not shown. One that sets off
 *  sideways is reading a chart, and may drift down as it goes, where the drawer would swipe at the
 *  first pixel down. And one on a drawing: the drawer looks for what scrolls from HTML elements only,
 *  so under a finger on an SVG it finds nothing, and would drag a sheet scrolled halfway and never
 *  scroll it. That one is the drawer's only where it goes down with the sheet at its top and the
 *  browser has not begun to scroll (it can no longer be cancelled), as everywhere else in it.
 *
 *  Which way is told once, `TOLD_AT` px from where the finger went down, and never from its first
 *  move: Chrome sends none until the finger is past its own slop, but iOS may report the first pixel,
 *  which says nothing. Until it is told the drawer is not shown the gesture either, so the sheet stays
 *  still; and nothing is prevented, since on iOS a first move refused is no scroll for that whole
 *  gesture (Base UI's own note, `shouldYieldTouchMove`).
 *
 *  By then the finger may be over a chart it did not start on, and the drawer, which looks both there
 *  and where the finger went down, finds a scroller by the one and none by the other, and holds the
 *  sheet still for the rest of the gesture. So while the gesture is the drawer's (`data-pulled`), a
 *  drawing is not what is under the finger: the element it is drawn in is. */
function keepGestures(handle: HTMLElement | null) {
  const popup = handle && popupOf(handle)
  if (!popup) return
  let from: { x: number; y: number } | null = null
  let kept = false
  const start = (e: TouchEvent) => {
    const t = e.touches[0]
    // the handle has nothing to read or to scroll: whichever way a finger sets off, it is the drawer's
    const content = popup.contains(e.target as Node) && !handle.contains(e.target as Node)
    from = t && content ? { x: t.clientX, y: t.clientY } : null
    kept = from !== null
    // a finger whose target was taken off the page never ended here
    popup.removeAttribute("data-pulled")
  }
  const move = (e: TouchEvent) => {
    const t = e.touches[0]
    if (from && t) {
      const across = Math.abs(t.clientX - from.x)
      const down = t.clientY - from.y
      if (Math.hypot(across, down) >= TOLD_AT) {
        const drawn = e.target instanceof SVGElement
        kept = across > Math.abs(down) || (drawn && !(e.cancelable && down > 0 && popup.scrollTop <= 0))
        from = null
        popup.toggleAttribute("data-pulled", !kept && !drawn)
      }
    }
    if (kept) e.stopPropagation()
  }
  const end = () => { popup.removeAttribute("data-pulled") }
  // on the window, since the drawer listens on the document and as early
  window.addEventListener("touchstart", start, { capture: true, passive: true })
  window.addEventListener("touchmove", move, { capture: true, passive: true })
  window.addEventListener("touchend", end, { capture: true, passive: true })
  window.addEventListener("touchcancel", end, { capture: true, passive: true })
  return () => {
    window.removeEventListener("touchstart", start, { capture: true })
    window.removeEventListener("touchmove", move, { capture: true })
    window.removeEventListener("touchend", end, { capture: true })
    window.removeEventListener("touchcancel", end, { capture: true })
  }
}

function DrawerContent({
  className,
  children,
  ...props
}: DrawerPrimitive.Popup.Props) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-black/10 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-150 motion-reduce:transition-none data-swiping:transition-none data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-xs"
      />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end">
        <DrawerPrimitive.Popup
          data-slot="sheet-content"
          data-side="bottom"
          className={cn(
            "relative flex w-full flex-col gap-4 rounded-t-2xl border-t bg-popover bg-clip-padding text-sm text-popover-foreground shadow-lg",
            "transition duration-200 ease-in-out motion-reduce:transition-none",
            // under the finger, and never above its place (the drawer writes its own transform, which
            // follows a finger up as well); let go to close, on down from there
            "data-swiping:transform-[translateY(max(0px,var(--drawer-swipe-movement-y,0px)))]!",
            "data-ending-style:transform-[translateY(2.5rem)] data-ending-style:opacity-0 data-starting-style:transform-[translateY(2.5rem)] data-starting-style:opacity-0",
            "data-swipe-dismiss:data-ending-style:transform-[translateY(100%)] data-swipe-dismiss:data-ending-style:opacity-100",
            "data-pulled:[&_svg]:pointer-events-none",
            className
          )}
          {...props}
        >
          {/* the grab handle, at the top whatever is scrolled under it: the grip as Flock's bottom
              drawers draw it, and a finger's room round it */}
          <div
            aria-hidden="true"
            data-slot="sheet-handle"
            ref={keepGestures}
            onTouchStart={hold}
            onTouchEnd={letGo}
            onTouchCancel={letGo}
            className="sticky top-0 z-3 h-3 w-full shrink-0 touch-none rounded-t-2xl bg-popover"
          >
            <div className="absolute top-0 left-1/2 h-7 w-32 -translate-x-1/2">
              <div data-slot="sheet-grip" className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/25" />
            </div>
          </div>
          {children}
          <DrawerPrimitive.Close
            data-slot="sheet-close"
            aria-label="close sheet"
            render={
              <Button
                variant="ghost"
                className="absolute top-3 right-3 z-4"
                size="icon-sm"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </DrawerPrimitive.Close>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 p-4", className)}
      {...props}
    />
  )
}

/** What the sheet holds, under its header: a mouse pressed in it selects its text, and drags nothing. */
function DrawerBody({ ...props }: DrawerPrimitive.Content.Props) {
  return <DrawerPrimitive.Content data-slot="sheet-body" {...props} />
}

function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "font-heading text-base font-medium text-foreground",
        className
      )}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerBody,
  DrawerTitle,
  DrawerDescription,
}
