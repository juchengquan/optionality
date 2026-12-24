/** A date's box, in both add forms. An iPhone draws an empty one with nothing in it, a blank box, so it
 *  says "choose date" there until a date is chosen (the owner, 2026-12-24); a browser that writes its
 *  own "dd/mm/yyyy" in an empty box is left to it. The words are the stylesheet's (`.nx-add-datebox`,
 *  add.css), which is what can tell the two apart: nothing here is said to a reader, who has the box's
 *  name. */
import type { ComponentProps } from "react";

export function DateBox({ value, ...props }: Omit<ComponentProps<"input">, "type" | "value"> & { value: string }) {
  return (
    <span className="nx-add-datebox" data-empty={value === "" ? "" : undefined}>
      <input type="date" value={value} {...props} />
    </span>
  );
}
