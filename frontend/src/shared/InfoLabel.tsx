import { useState } from "react";
import { Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** What something means, behind an icon beside it: `about` names it to a screen reader.
 *
 *  An open note's Escape shuts the note and goes no further: it is drawn elsewhere on the page, but
 *  React hands its keys to the form the icon is in, where Escape cancels and loses what was typed. */
export function InfoNote({ about, children }: {
  about: string;
  /** the note: one paragraph, or several in `<p>`s of their own */
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        onKeyDown={onKeyDown}
        render={<Button variant="ghost" size="icon-sm" aria-label={`about ${about}`}><Info aria-hidden /></Button>}
      />
      {/* no taller or wider than the screen has room for: the longest note scrolls inside it */}
      <PopoverContent align="start" aria-label={`about ${about}`} onKeyDown={onKeyDown}
                      className="nx-info max-h-(--available-height) max-w-(--available-width) overflow-y-auto">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** A control's label, and what the control means behind an icon beside it (the owner, 2026-12-23: the
 *  notes were a paragraph under each setting, read once and scrolled past ever after). Pressed, not
 *  hovered, since a phone has no hover.
 *
 *  Only what a setting MEANS goes in here. A refusal, or a state that is wrong now, stays in sight.
 *  The button is beside the label and not in it, or pressing it would press the control too. */
export function InfoLabel({ htmlFor, label, sample, children }: {
  htmlFor: string; label: string;
  /** what the choice in force looks like, at the row's end: for the eye, since the control says it */
  sample?: React.ReactNode;
  /** the note: one paragraph, or several in `<p>`s of their own */
  children: React.ReactNode;
}) {
  return (
    <div className="nx-info-label">
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      <InfoNote about={label}>{children}</InfoNote>
      {sample ? <span className="nx-sample" aria-hidden="true">{sample}</span> : null}
    </div>
  );
}
