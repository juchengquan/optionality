/** One leg of what is being added, a line of its own: its side, how many, its type, its strike. The
 *  spread form's legs and the contract form's one leg are both this (the owner, 2026-12-24), so the two
 *  read alike: a contract has no count here, which stays with its Entry as "contracts", no side until it
 *  is held, and nothing to remove. */
import { type ReactNode } from "react";

import { SideSign } from "./shared/Legs";
import type { OptionType, Side } from "./add";
import { offerTie, StrikeOffer, type StrikeOffers } from "./StrikeOffer";
import { strikeFault } from "./strikes";

export function LegRow({ id, legKey, of, side, onFlip, qty, onQty, type, onType, strike, given, onStrike, offers, tied, children }: {
  /** the strike box's own id */
  id: string;
  /** what `offers` knows this leg's strike by */
  legKey: string;
  /** whose controls these are, before each one's name: "spread 1, leg 1 ", or nothing for the one contract */
  of: string;
  side: Side;
  /** absent, the leg is drawn with no side */
  onFlip?: () => void;
  /** as typed; absent with `onQty`, the leg is drawn with no quantity */
  qty?: string;
  onQty?: (qty: string) => void;
  type: OptionType;
  onType: (t: OptionType) => void;
  /** as typed */
  strike: string;
  given?: string;
  onStrike: (strike: string) => void;
  offers: StrikeOffers;
  /** what ties the strike's box to a refusal said about it elsewhere */
  tied?: { "aria-invalid"?: boolean; "aria-describedby"?: string };
  /** the button that removes it, where it can be */
  children?: ReactNode;
}) {
  const fault = offers.typing === legKey ? null : strikeFault(strike, given);
  return (
    <li className="nx-add-leg" data-side={side}>
      {/* − and +, the book's own notation for a leg (−P6800 +P6750), the word to a pointer and a
          reader (2026-11-16) */}
      {onFlip ? (
        <button type="button" className="nx-add-toggle nx-add-side" data-side={side} title={side}
                aria-label={`${of}side: ${side} — flip`} onClick={onFlip}><SideSign side={side} /></button>
      ) : null}
      {/* how many of the contract, "1" until changed: a butterfly's middle, a ratio's 2 (#351) */}
      {onQty ? (
        <input aria-label={`${of}quantity`} className="nx-add-qty" inputMode="numeric"
               value={qty} autoComplete="off" onChange={(e) => onQty(e.target.value)} />
      ) : null}
      <button type="button" className="nx-add-toggle" data-type={type} aria-label={`${of}type: ${type} — change`}
              onClick={() => onType(type === "PUT" ? "CALL" : "PUT")}>
        {type}
      </button>
      <input id={id} aria-label={`${of}strike`} inputMode="decimal" value={strike} placeholder="strike" autoComplete="off"
             {...tied} {...offerTie(id, fault !== null)} onBlur={() => offers.leave(legKey)}
             onChange={(e) => { offers.typed(legKey); onStrike(e.target.value); }} />
      {fault ? <StrikeOffer id={id} of={`${of}strike`} fault={fault} refused={offers.refused} onTake={onStrike} /> : null}
      {children}
    </li>
  );
}
