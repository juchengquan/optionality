/** The top of the Add form's sheet as it is drawn, MEASURED (the owner, 2026-12-24): no title over it,
 *  since the button that opened it said "add", so its first choice is level with the close button.
 *  Shared by the desk's and the phone's suites. */

const closeOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-slot="sheet-close"]')!;
export const firstRow = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[aria-label="what to add"]')!;

/** How much of the dialog's title is drawn: nothing, where it is kept for a reader alone. */
export function titleDrawn(dialog: HTMLElement): string {
  const title = dialog.querySelector<HTMLElement>('[data-slot="sheet-title"]')!;
  const r = title.getBoundingClientRect();
  return r.width > 1 && r.height > 1 ? title.textContent!.trim() : "";
}

/** What is wrong with the form's first row, in words; nothing when nothing is. A finger's or a
 *  pointer's area for the close button is `target` px each way, or the button where that is larger. */
export function topFaults(dialog: HTMLElement, target = 0): string[] {
  dialog.scrollTop = 0;
  const faults: string[] = [];
  const drawn = closeOf(dialog).getBoundingClientRect(), box = dialog.getBoundingClientRect();
  // space over the line, where the title was: a little on the desk, more under the phone's handle
  const over = document.documentElement.dataset.nxArrangement === "phone" ? 1.5 : 1.25;
  if (Math.abs(drawn.top - box.top - dialog.clientTop - over * parseFloat(getComputedStyle(document.documentElement).fontSize)) > 0.5) {
    faults.push("the close button is not where the space over it puts it");
  }
  const grown = Math.max(0, (target - drawn.height) / 2);
  const close = new DOMRect(drawn.left, drawn.top - grown, drawn.width, drawn.height + 2 * grown);
  const buttons = [...firstRow(dialog).querySelectorAll("button")];
  const first = buttons[0]!.getBoundingClientRect();
  if (Math.abs(first.top + first.height / 2 - drawn.top - drawn.height / 2) > 1) {
    faults.push(`the first row is ${Math.round(first.top - drawn.top)}px from the close button's line`);
  }
  for (const b of buttons) {
    const r = b.getBoundingClientRect();
    const beside = r.top < close.bottom && r.bottom > close.top;
    if (beside && r.right > close.left - 4) faults.push(`"${b.textContent}" runs under the close button, by ${Math.round(r.right - close.left)}px`);
    if (r.right > box.right) faults.push(`"${b.textContent}" is past the edge`);
  }
  return faults;
}
