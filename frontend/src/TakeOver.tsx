/** What a HELD save does to the rules already there, said before it is made (#408, #501): it deletes
 *  none. The WATCH rules on what the holding watches stay beside its own rules, still watch rules
 *  (`kept`); one set exactly as a rule it makes is attached to it, its bell kept, rather than copied
 *  (`attached`); and the ones it TAKES OVER are linked to the new holding as they are (`add.ts`'s
 *  `takesOver`): a watched spread's Θ, a long leg's Δ, a watched spread holding the contract. The
 *  spread form and the one-contract form say it alike, and the toast reads it back after the save. */
import type { Monitor } from "./shared/api";
import { ruleWords } from "./add";

/** "… is already set: attached to this holding" — one exact match, in words (#501). */
export const attachedWords = (rule: string) => `${rule} is already set: attached to this holding`;

/** "Kept beside this holding's rules: … — still watch rules." */
export const keptWords = (rules: readonly string[]) =>
  `Kept beside this holding's rules: ${rules.join(", ")} — still watch rules.`;

export function TakeOver({ held, kept, attached, taking }: {
  held: boolean;
  /** in words */
  kept: string[];
  /** in words */
  attached: string[];
  /** null where the holdings are not read, so what is taken over cannot be said yet */
  taking: Monitor[] | null;
}) {
  if (!held) return null;
  const links = [
    ...attached.map(attachedWords),
    ...(taking !== null && taking.length > 0
      ? [`${taking.map(ruleWords).join(", ")} — kept as they are; edit or delete them after`] : []),
  ];
  return (
    <>
      {kept.length > 0 ? <p className="nx-meta nx-add-replaces">{keptWords(kept)}</p> : null}
      {taking === null ? (
        <p className="nx-meta nx-add-takes">
          {attached.length > 0 ? `Also links to this holding: ${links.join("; ")}. ` : null}
          The holdings are not read yet, so which other rules this holding takes over is the service&apos;s to say once it is saved.
        </p>
      ) : links.length > 0 ? (
        <p className="nx-meta nx-add-takes">{`Also links to this holding: ${links.join("; ")}.`}</p>
      ) : null}
    </>
  );
}
