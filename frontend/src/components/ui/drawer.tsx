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

/** Two gestures the drawer would take for its own, and is not shown. One that sets off sideways is
 *  reading a chart, and may drift down as it goes, where the drawer would swipe at the first pixel
 *  down. And one on a drawing: the drawer looks for what scrolls from HTML elements only, so under a
 *  finger on an SVG it finds nothing, and would drag a sheet scrolled halfway and never scroll it. That
 *  one is the drawer's only where it goes down with the sheet at its top, as everywhere else in it.
 *  The first move is enough to tell by, since a browser sends none until the finger is past its own
 *  slop; and waiting for a second would let iOS begin a scroll that nothing can then stop. */
function keepGestures(handle: HTMLElement | null) {
  const popup = handle && popupOf(handle)
  if (!popup) return
  let from: { x: number; y: number } | null = null
  let kept = false
  const start = (e: TouchEvent) => {
    const t = e.touches[0]
    kept = false
    from = t && popup.contains(e.target as Node) ? { x: t.clientX, y: t.clientY } : null
  }
  const move = (e: TouchEvent) => {
    const t = e.touches[0]
    if (from && t) {
      const down = t.clientY - from.y
      const sideways = Math.abs(t.clientX - from.x) > Math.abs(down)
      const drawn = e.target instanceof SVGElement
      kept = sideways || (drawn && !(down > 0 && popup.scrollTop <= 0))
      from = null
    }
    if (kept) e.stopPropagation()
  }
  // on the window, since the drawer listens on the document and as early
  window.addEventListener("touchstart", start, { capture: true, passive: true })
  window.addEventListener("touchmove", move, { capture: true, passive: true })
  return () => {
    window.removeEventListener("touchstart", start, { capture: true })
    window.removeEventListener("touchmove", move, { capture: true })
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
              <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/25" />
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
