/** A rule's direction as ONE button: the sign in force on it, ≥ or ≤, and a press flips it (the owner,
 *  2026-12-24), as a leg's −/+ and its PUT/CALL do. The add form's spread lines, its one contract and
 *  the Monitor editor all choose it this way, so the three read alike. It was a pair, both always in
 *  view (#405).
 *
 *  Its name starts with the sign it shows, so a voice user says what they see, then says what the sign
 *  means, whose direction it is (`of`) and that a press flips it. */
import "./add.css";

export type Direction = "above" | "below";

const WORDS: Record<Direction, [string, string]> = {
  above: ["≥", "≥ at or above"],
  below: ["≤", "≤ at or below"],
};

export function DirectionButton({ value, onChange, of, disabled, ...tied }: {
  value: string;
  onChange: (d: Direction) => void;
  /** the rule it is the direction of, in its name: "spread 1 value direction" */
  of: string;
  disabled?: boolean;
  /** whatever ties it to a refusal said about it */
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const shown: Direction = value === "below" ? "below" : "above";
  const [sign, words] = WORDS[shown];
  return (
    <button type="button" className="nx-add-toggle nx-dir" aria-label={`${words}, ${of} — flip`} title={words}
            disabled={disabled} onClick={() => onChange(shown === "above" ? "below" : "above")} {...tied}>{sign}</button>
  );
}
