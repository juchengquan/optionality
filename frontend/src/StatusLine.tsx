import { useEffect, useState } from "react";

import { freshnessWords, statusClock } from "./shared/format";
import type { MarketPhase } from "./session";

/** How the figures stand, as the status line's dot draws it: green in the regular session with the
 *  last read good, blue in the Curb and overnight, grey while the market is closed, red when the last
 *  read failed (the owner, 2026-12-17); before the first read, no colour at all. */
export type Dot = "ok" | "thin" | "closed" | "failed" | "waiting";

/** The dot in words, for a reader and on hover: a colour alone says nothing to either. */
export const DOT_WORDS: Record<Dot, string> = {
  ok: "in session — the last read was good",
  thin: "Curb or overnight session — live quotes, thin",
  closed: "market closed",
  failed: "the last read failed — the figures are not current",
  waiting: "nothing read yet",
};

/** @param read whether a poll has landed yet: before one, the dot claims nothing (grey, "nothing
 *  read yet"), unless the read already failed */
export function dotOf(phase: MarketPhase, failed: boolean, read = true): Dot {
  if (failed) return "failed";
  if (!read) return "waiting";
  if (phase === "regular") return "ok";
  return phase === "closed" ? "closed" : "thin";
}

/** "12s ago", "3m ago", "2h ago": how long since the screen last had its figures. */
export function ageWords(seconds: number): string {
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

/** The status line (the owner, 2026-12-17), where the freshness line was:
 *
 *    ● 22:19:58 ET · 11:19:58 SGT · overnight, thin quotes   [SPX …]
 *      screen 12s ago · page 15s · service 15s
 *
 *  The service's clock first, the market's before the viewer's; the session's short words where it is
 *  not the regular one (the session line folded in, `sessionWords`); then, quieter, how long ago the
 *  SCREEN had its figures — counting up, so a refresh that changed no figure still visibly did
 *  something (#337's reason for "screen updated") — and the two cadences, this page's and the
 *  service's (#442). Nothing the freshness line said is dropped: its whole sentence is the line's
 *  hover, the screen's own time in it, and the saved picture still says it as it did.
 *
 *  `children` is drawn on the first row after the clock: the desk's References. */
export function StatusLine({ fetchedAt, polledAt, polledAtMs, refreshSeconds, sweepSeconds, dot, session, children }: {
  fetchedAt: string | null;
  /** when the screen last had its figures, on the viewer's clock — the hover's "screen updated" */
  polledAt: string | null;
  /** the same moment as an instant, which the age counts from; null before the first poll lands */
  polledAtMs: number | null;
  refreshSeconds: number | null;
  sweepSeconds: number | null;
  dot: Dot;
  /** the session's words outside the regular one (`sessionWords`), or null */
  session: { short: string; full: string } | null;
  children?: React.ReactNode;
}) {
  // the age counts up between polls: one render a second, of this line alone
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const age = polledAtMs === null ? null : Math.max(0, Math.floor((now - polledAtMs) / 1000));
  const rest = [
    age === null ? null : `screen ${ageWords(age)}`,
    refreshSeconds ? `page ${refreshSeconds}s` : null,
    sweepSeconds ? `service ${sweepSeconds}s` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="nx-status" title={freshnessWords(fetchedAt, polledAt, sweepSeconds, new Date(now), refreshSeconds)}>
      <div className="nx-status-main">
        <span className="nx-dot" data-dot={dot} role="img" aria-label={DOT_WORDS[dot]} title={DOT_WORDS[dot]} />
        <span className="nx-status-clock">{statusClock(fetchedAt, new Date(now))}</span>
        {session ? (
          <span className="nx-status-session" title={session.full}>
            <span aria-hidden="true">{session.short}</span>
            <span className="sr-only">{session.full}</span>
          </span>
        ) : null}
        {children}
      </div>
      {rest ? <div className="nx-status-rest">{rest}</div> : null}
    </div>
  );
}
