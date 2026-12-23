# UI parity with Flock

Adopting Flock's look in optionality's frontend, decided with the owner on 2026-12-22 after
exploring both repositories. Flock is the owner's agent dashboard at `~/_repository/flock`; its
design language is shadcn `base-nova` on Base UI, Tailwind 4, Geist Variable and a warm neutral
palette with a terracotta brand.

## Decisions

1. **Design-language parity now; stack alignment later.** Copy Flock's token values, component
   skins and screen patterns into optionality's existing CSS/Tailwind and keep the current
   dependency versions (Vite 7, React 19.2, Vitest 3, Base UI 1.8, lucide 1.49). Moving to Flock's
   exact versions (Vite 8/Rolldown, React 19.3, lucide 1.87, Base UI 1.9, Vitest 4) is a separate
   change, and only after a Rolldown spike proves `vite.config.ts`'s `chunkOf` and
   `preloadEachPage` still produce the four expected chunks. **Done** after the four slices, on
   Vitest 4.1 (Flock has no Vitest): `vite.config.ts` builds the same chunks, plus Rolldown's runtime
   in a half-kilobyte file of its own, and `first-load.test.mjs` passes as it was.
2. **Spec first, then slices as PRs.** This file is the spec; the work is split below.
3. **Order:** Settings/Add sheets and phone cards first, then the desk table and header, then the
   account page.
4. **Tokens:** keep optionality's trading tokens (`--call`, `--put`, `--alarm`, `--warn`,
   `--fault`, `--entry`, `--gain`, `--loss`, …) and the exact neutral values its tests assert; add
   Flock's extras on top: `--brand`, `--bubble`, `--link`, `--sidebar`, and the derived radius
   scale (`--radius-sm/md/lg/xl/2xl` from `--radius`).
5. **Type scale:** adopt Flock's chrome scale (10.5–13.5 px for labels, chips, status and settings
   micro-copy) while the book's figures keep their readable sizes.
6. **Dark mode and fonts:** add a `.dark` class on `<html>` synced from `prefers-color-scheme` (so
   copied Flock rules keyed on `.dark` apply) beside the existing media-query blocks; Tailwind's
   `dark:` utilities stay media-based, as every current component uses them. Keep Geist's two
   subsets (latin, latin-ext) as `first-load.test.mjs` requires.
7. **Components:** add Base UI's primitives where they are missing (collapsible, select, tooltip,
   drawer, at the installed version) and restyle optionality's hand-rolled pieces rather than
   rewriting them. Each primitive lands in the slice that first uses it, styled for that use, so
   none sits unused: slice 1 needed none.

8. **Readable before identical** (the owner, 2026-12-22): where a Flock colour is under the 4.5:1 that
   small text needs on this page's grounds, it is deepened until it reads. So far the destructive red
   and a box's placeholder (the full muted ink, not 70% of it), and a destructive button is solid
   rather than red on pink (ADR 0023, amended that day).

## Flock's design language

### Tokens (light / dark)

| Token | Light | Dark |
| --- | --- | --- |
| `--background` | `#faf9f5` | `#262624` |
| `--card`, `--popover` | `#ffffff` | `#30302e` |
| `--secondary`, `--muted`, `--accent` | `#f0eee6` | `#3a3a37` |
| `--border`, `--input` | `#e6e3d8` | `#3f3e3a` |
| `--sidebar` | `#f5f4ee` | `#1f1e1d` |
| `--bubble` | `#f0eee6` | `#141413` |
| `--brand`, `--link` | `#c96442` | `#d97757` |
| `--ring` | `oklch(0.708 0 0)` | `oklch(0.556 0 0)` |
| `--radius` | `0.625rem` | same |

Optionality already holds Flock's neutrals (asserted by `NextPalette`/`NextStateTints` in the browser
suite); what is missing is `--brand`, `--bubble`, `--link`, `--sidebar` and the radius scale.

### Type, shape, motion

- Geist Variable; mono is the system stack. Chrome sizes: `text-[10.5px]`, `[11px]`, `[11.5px]`,
  `[12px]`, `[12.5px]`, `[13px]`, `[13.5px]`, `text-xs`, `text-sm`. Weights: medium, semibold.
- Hairline borders everywhere (`border-border`), small radii (`rounded-lg` on controls,
  `rounded-xl` on cards/menus, `rounded-2xl` on sheets), and rare small shadows (`shadow-xs` on
  cards and active segments, `shadow-md` on popovers, `shadow-lg` on sheets, `shadow-xl` on modals).
- Focus: `outline-none focus-visible:ring-2 focus-visible:ring-ring/50`; buttons add
  `focus-visible:border-ring` and `ring-3`.
- Motion: 150–200 ms transitions, `motion-reduce:transition-none`, pulsing dot for "working".

## Vocabulary to adopt

| Pattern | Flock classes (abbreviated) |
| --- | --- |
| Row (list) | `flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50` + `hover:bg-muted/60` (active `bg-muted`) |
| Section heading | `text-xs font-semibold tracking-wide text-muted-foreground` (Flock adds `uppercase`; optionality may not, `NoCapitals`) |
| Chip | `shrink-0 truncate rounded-full bg-muted px-1.5 leading-4 text-[10.5px] text-muted-foreground` |
| Filter chip | `rounded-full border px-1.5 py-px text-[11px] leading-4 font-medium`, active `border-foreground/25 bg-muted text-foreground` |
| Segmented control | container `flex rounded-lg bg-muted p-0.5`; item `flex-1 rounded-md py-1 text-[12.5px] text-muted-foreground`; active `bg-background font-medium text-foreground shadow-xs` |
| Field | `w-full rounded-lg border bg-background px-2.5 py-1.5 text-[14px] outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30` |
| Menu/popover | `z-50 min-w-44 rounded-xl border bg-popover p-1 text-popover-foreground shadow-md outline-none`; item `flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13.5px] data-highlighted:bg-muted` |
| Bottom sheet | `rounded-t-2xl border-t bg-popover text-sm shadow-lg`, grab handle `mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground/25`, safe-area bottom padding |
| Modal (desk) | `top-[10vh] left-1/2 max-h-[80vh] w-[min(92vw,640px)] -translate-x-1/2 overflow-y-auto rounded-2xl border p-5 shadow-xl` |
| Inline error | `rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[12.5px] text-amber-800 dark:text-amber-300` |
| Empty/loading | `py-10 text-center text-sm text-muted-foreground` |
| Card | `rounded-xl border bg-card p-3.5 text-[14px] shadow-xs` |
| Icon button | `size-7 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50` |

## Gap list

### Settings (`frontend/src/Settings.tsx`, `next.css`)

Already Flock's structure since #529/#530 (desk tablist, phone drill-in). Gaps:

- Desk nav items: `w-full rounded-md px-2.5 py-1.5 text-left text-[13.5px] text-muted-foreground
  hover:bg-muted/60 hover:text-foreground`; chosen `bg-muted font-medium text-foreground` (keep
  `role="tab"`/`aria-selected`, which the tests hold).
- Group heading: `text-[13px] font-semibold text-muted-foreground`; body spacing `gap-3` with
  `[&>*+*]:border-t [&>*+*]:pt-3`.
- Phone: list `divide-y overflow-hidden rounded-xl border`; row `flex w-full items-center gap-2
  px-3.5 py-3 text-left text-[15px] outline-none active:bg-muted/60 focus-visible:bg-muted/60`;
  chevron `ml-auto size-4 text-muted-foreground`; group page slides in (`animate-in duration-200
  slide-in-from-right`); header `border-b pr-12` with a ghost `icon-sm` back button.
- Footer: `flex items-center gap-2 border-t pt-3`, note `text-xs text-muted-foreground`, Done
  `Button size="sm"`.
- Choices: a native drop-down since 2026-12-23 (the segmented pill row before it), its label
  beside a ghost `icon-sm` info button whose note (`text-xs text-muted-foreground`) opens in a
  popover, and a sample of the choice in force at the row's end.

### Add sheets (`AddSpread.tsx`, `AddContract.tsx`, `add.css`)

- Labels `text-[12px] font-medium text-muted-foreground`; inputs Flock's field skin; hints
  `text-[11.5px]`; the sign/side controls as Flock's segmented pill row; sheet content padded
  `p-4 pb-[max(1rem,env(safe-area-inset-bottom))]`.

### Phone cards and detail sheet (`phone/phone.css`, `phone/Cards.tsx`, `phone/Detail.tsx`)

- Card: `rounded-xl border bg-card p-3.5 text-[14px] shadow-xs`; keep `.nxp-card[data-state]`,
  `article[data-ref]` and the other hooks the tests select on.
- Part headings: Flock's section heading without uppercase; meta `text-xs text-muted-foreground`;
  rule/sentence rows Flock's row skin; chips Flock's chip.
- Detail sheet: Flock's drawer (handle, `rounded-t-2xl`, safe area), sections as cards with
  hairline separators.
- As built: the sections are drawn in groups (`sections.ts`' `HOLDING_GROUPS` and `RULE_GROUPS`),
  the order unchanged: the P&L, the legs and the strike strip together, the schedule with its pace,
  the rest one each. A group is a card in the sheet, and the holding's own buttons a plain row
  between two. In the desk's inspector, a card already, a hairline parts them instead. A closed
  trade's detail is drawn the same way on both.

### Desk table, header and status line (`desk/desk.css`, `Next.tsx`, `StatusLine.tsx`)

- Header buttons: ghost `size-7` icon buttons, Flock's focus ring; keep the exact child order and
  aria-labels `NextLayout.test.tsx` asserts.
- Table header micro-type `text-[11px] font-semibold text-muted-foreground`; rows `hover:bg-muted/60`,
  selected `bg-muted`; figures `tabular-nums`; chips Flock's. As built, the closed trades' table and
  a split's have the same heads and are ruled between their rows alone.
- Status line: Flock's dot sizes and `text-xs text-muted-foreground`; the `data-dot` semantics and
  colours stay optionality's.

### Menus, popovers, dialogs, toasts (`components/ui/*`, `Palette.tsx`, `ColumnPickers.tsx`)

- Flock's popup/menu skin, `Modal` and drawer skins, toast `rounded-xl border bg-popover px-3.5
  py-2.5 text-[13.5px] shadow-lg`.
- Add `collapsible.tsx`, `select.tsx`, `tooltip.tsx`, `drawer.tsx` from Base UI.

### Account page (`account/account.css`, `Account.tsx`, `AccountView.tsx`)

- Sections and rows as Flock's cards/rows; totals with Flock's micro-labels; cadence select as a
  Flock field; keep `data-section`, `data-underlying`, `data-holding` and the rest of the hooks.
- As built: the totals are one card, the line about the account at its foot under a hairline. On the
  desk each underlying is a card with its heading and its table, and Stocks and Other a card under
  theirs; on the phone a holding is a card, a combined one's legs outlined inside it. The headings
  are the book's (a part's, an expiry's) rather than Flock's muted ones. The one row that opens takes
  the book's hover — a bar in the light scheme, not Flock's `bg-muted/60`, which puts a gain's green
  under 4.5:1 (decision 8).

## Must keep

- 44 pt phone touch targets, 16 px phone inputs, no sideways overflow at 320 px.
- The exact light palette values and attention-token stability the browser suite asserts;
  `data-up="red"` flips only direction colours.
- `NoCapitals`: no `text-transform` producing capitals, so Flock's uppercase labels become
  semibold tracking-wide muted text.
- Geist Variable first in the font stack; two font subsets only.
- Sticky header and `--nx-head-h` offsets; `data-arrangement` and `html[data-nx-arrangement]`.
- Privacy mode hides figures; desk/phone shared section order.
- Per-page chunk isolation (`Next-*` vs `Account-*`), the preload entries, and the committed
  `frontend/dist` rebuilt with `make build-ui`.

## Slices

1. **Tokens + Settings/Add + phone cards.** Add the extra tokens and radius scale, the `.dark`
   class sync, and restyle `Settings.tsx`, the Add sheets and the phone cards/details. Tests:
   update the jsdom suites and the iPhone layout targets; `make build-ui`; full `make check`.
2. **Desk table, header, status line, menus/popovers/dialogs/toasts.** Skin only, keeping the
   DOM hooks; the Base UI primitives these menus need arrive here.
3. **Account page.**
4. **Polish pass** against the browser suite (contrast, 320 px, iPhone) and Flock's remaining
   patterns, the detail sheet's sections drawn as cards among them.

Stack alignment (Vite 8/Rolldown, newer UI deps) is not part of the slices: Decision 1 says how it
went.
