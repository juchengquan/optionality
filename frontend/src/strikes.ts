/** The strikes the add forms take: multiples of 25 (the owner, 2026-12-24), so a digit mistyped is
 *  caught before the service is asked for a contract that is not there. The page's own rule: the API,
 *  the bot and the MCP tools take any strike.
 */
import { readNumber } from "./shared/numbers";

const STEP = 25;

/** What is wrong with a strike's step and the nearest that have none, or null: for a multiple of 25, for
 *  what is no strike at all (blank, or not a number above 0, which the save words its own way), and for
 *  `given`, the strike a watch rule brought in by "Record as held", while the box still says it. */
export function strikeFault(strike: string, given?: string): { words: string; nearest: number[] } | null {
  const n = readNumber(strike);
  if (n === null || n <= 0 || n % STEP === 0 || strike === given) return null;
  const under = Math.floor(n / STEP) * STEP;
  return { words: `${n} is not a multiple of ${STEP}`, nearest: [under, under + STEP].filter((k) => k > 0) };
}
