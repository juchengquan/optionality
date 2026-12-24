/** The foot of the Add sheet, one for its two forms: a refusal of the save, what the sheet is described
 *  by, and the save with its Cancel, in sight however far the form is scrolled (the owner, 2026-12-23).
 *  Its height goes on the sheet that scrolls behind it, as the page's header's does on the document
 *  (add.css: scroll-padding-bottom): in large text the save takes two lines, and a refusal takes more. */
import type { ReactNode } from "react";

import { ALL_OR_NONE } from "./add";
import { Button } from "@/components/ui/button";
import { keepHeight } from "./shared/keepHeight";

const keepFoot = (el: HTMLElement | null) => {
  const sheet = el?.closest<HTMLElement>('[data-slot="sheet-content"]');
  return el && sheet ? keepHeight(el, sheet, "--nx-add-foot-h") : undefined;
};

/** @param children the refusal, if there is one */
export function AddFoot({ id, save, saving, onCancel, children }: {
  id: string | undefined; save: string; saving: boolean; onCancel: () => void; children: ReactNode;
}) {
  return (
    <div ref={keepFoot} className="nx-add-actions">
      {children}
      <p id={id} className="nx-meta nx-add-says">{ALL_OR_NONE}</p>
      <div className="nx-add-buttons">
        <Button type="submit" disabled={saving}>{saving ? "saving…" : save}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
