/** A figure as the API takes one, held to what a figure can be (`limits.ts`, #574): the same bound a
 *  stored row is read by, so nothing accepted here is a row that cannot be read back.
 */
import { z } from "zod";

import { MAX_CONTRACTS, MAX_FIGURE } from "../limits.ts";

/** An Entry, an Exit, a strike or a threshold. */
export const Figure = z.number().min(-MAX_FIGURE).max(MAX_FIGURE);

/** How many contracts a holding is. */
export const Contracts = z.int().min(1).max(MAX_CONTRACTS);
