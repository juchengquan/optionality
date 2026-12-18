/** Waiting for the page to be READY, for the browser suite: `settle()` returns once the page has gone
 *  quiet, and throws when it does not within a bound, saying what was still busy.
 *
 *  It replaced a fixed 250 ms pause (`setTimeout(r, 250)`), called some 220 times, which was most of
 *  the suite's run: every call waited the whole 250 ms whether the page had finished at once or not,
 *  and one that needed longer (a read slower than that) passed or failed by luck. Quiet means all of
 *  these, for two animation frames running:
 *
 *  - no fetch the page made is still unanswered — the suite's fakes are assigned to `window.fetch`,
 *    and `installSettle` makes every one assigned counted, whatever its file;
 *  - no timer the page set is due within the old pause (250 ms from the call): what that pause
 *    covered, a debounce (`Payoff`'s 200 ms, the quantity change's) or a `setTimeout(…, 0)`, is
 *    still waited for, now only as long as it takes. A timer due later than that was never waited
 *    for, and is not now: a test that needs time to pass says so with a wait of its own;
 *  - no FINITE animation or transition running (`document.getAnimations()`: Base UI's popovers and
 *    sheets, which unmount when theirs end). A spinner's is infinite and never ends, so it is not
 *    waited for;
 *  - nothing scrolled (a smooth `scrollIntoView` moves for several frames and changes no node);
 *  - no fonts loading;
 *  - and no change to the DOM at all (a `MutationObserver` over the document): React's commits, and
 *    what a `ResizeObserver` (`useDeskFit`'s column fitting, the charts' widths) does in answer.
 *
 *  Installed once per test file, before any, by `settle.setup.ts`. */

/** The old pause: timers due within it of the call are waited for. */
export const HORIZON_MS = 250;
/** How long a page may stay busy before `settle` fails rather than measure a page still moving. */
export const SETTLE_LIMIT_MS = 5_000;
/** Quiet frames in a row that make the page quiet. */
const QUIET_FRAMES = 2;

/** What the instruments count. Kept on the window rather than in this module: a tab runs several
 *  files one after another, and a module evaluated again must find the instruments already there
 *  rather than wrap them a second time. */
type Instruments = {
  realSetTimeout: typeof window.setTimeout;
  /** every fetch unanswered, by its URL */
  fetching: Map<number, string>;
  /** every one-off timer not yet run, by when it is due */
  timers: Map<number, { due: number; delay: number }>;
  /** DOM changes and scrolls, counted */
  changes: number;
};
const KEY = "__optionalitySettle";
const instruments = () => (window as unknown as Record<string, Instruments | undefined>)[KEY];

export function installSettle(): void {
  if (instruments()) return;
  const realSetTimeout = window.setTimeout.bind(window) as typeof window.setTimeout;
  const realClearTimeout = window.clearTimeout.bind(window);
  const ins: Instruments = { realSetTimeout, fetching: new Map(), timers: new Map(), changes: 0 };
  (window as unknown as Record<string, Instruments>)[KEY] = ins;

  let fetchNo = 0;
  const counting = (f: typeof fetch): typeof fetch => ((input: RequestInfo | URL, init?: RequestInit) => {
    const no = ++fetchNo;
    ins.fetching.set(no, String(input instanceof Request ? input.url : input));
    let answer: Promise<Response>;
    try { answer = Promise.resolve(f(input, init)); } catch (err) { ins.fetching.delete(no); throw err; }
    return answer.finally(() => { ins.fetching.delete(no); });
  }) as typeof fetch;
  // an accessor, so a fake ASSIGNED to `window.fetch` (as every suite's is) is counted too. Wrapped
  // as it is assigned, not as it is read: a fake that answers some paths and hands the rest to the
  // one before it (`nextCarried.ts`) reads `window.fetch` first, and must get that one back
  let current = counting(window.fetch.bind(window));
  Object.defineProperty(window, "fetch", {
    configurable: true, enumerable: true, get: () => current, set: (f: typeof fetch) => { current = counting(f); },
  });

  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    const ms = Math.max(0, Number(delay) || 0);
    const id: number = realSetTimeout(() => {
      ins.timers.delete(id);
      if (typeof handler === "function") (handler as (...a: unknown[]) => void)(...args);
      // a string handler is evaluated as the platform would; nothing in this suite sets one
      else (0, eval)(handler);
    }, ms);
    ins.timers.set(id, { due: performance.now() + ms, delay: ms });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) ins.timers.delete(id);
    realClearTimeout(id);
  }) as typeof window.clearTimeout;

  new MutationObserver((records) => { ins.changes += records.length; })
    .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.addEventListener("scroll", () => { ins.changes += 1; }, { capture: true, passive: true });
}

/** What is keeping the page busy, as words, or none when it is quiet. */
function busy({ fetching, timers }: Instruments, horizon: number, except: RegExp | null): string[] {
  const out: string[] = [];
  // a chained fake counts one read twice, once for each fake it passes through: named once
  const unanswered = [...new Set(fetching.values())].filter((url) => !except?.test(url));
  if (unanswered.length) out.push(`${unanswered.length} fetch(es) unanswered: ${unanswered.join(", ")}`);
  const due = [...timers.values()].filter((t) => t.due <= horizon);
  if (due.length) out.push(`${due.length} timer(s) due: ${due.map((t) => `${t.delay} ms`).join(", ")}`);
  const moving = document.getAnimations().filter((a) => {
    if (a.playState !== "running" && !a.pending) return false;
    return a.effect?.getComputedTiming().endTime !== Infinity;
  });
  if (moving.length) {
    out.push(`${moving.length} animation(s) running: ${moving.map((a) => (a as CSSAnimation).animationName
      ?? (a as CSSTransition).transitionProperty ?? a.constructor.name).join(", ")}`);
  }
  if (document.fonts.status === "loading") out.push("fonts loading");
  return out;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Returns once the page has been quiet for two frames running (see above); throws, naming what
 *  was still busy, when it is not within `limit` ms. Same name and call as the pause it replaced.
 *  `except`: the reads a test is HOLDING on purpose, by URL, which would otherwise never let the
 *  page be quiet — everything else is still waited for. */
export async function settle({ limit = SETTLE_LIMIT_MS, except = null }: { limit?: number; except?: RegExp | null } = {}): Promise<void> {
  const ins = instruments();
  if (!ins) throw new Error("settle: not installed — `settle.setup.ts` must be one of the suite's setupFiles");
  const start = performance.now();
  const horizon = start + HORIZON_MS;
  let quiet = 0;
  let seen = ins.changes;
  let last: string[] = [];
  // a microtask's worth first, so a fetch a click has just started is counted before the first look
  await Promise.resolve();
  while (quiet < QUIET_FRAMES) {
    if (performance.now() - start > limit) {
      throw new Error(`settle: the page did not go quiet within ${limit} ms — ${
        last.length ? last.join("; ") : "the DOM or the scroll kept changing"}`);
    }
    // a frame, or the next due timer when the tab draws no frames (hidden): whichever comes first
    await Promise.race([frame(), new Promise((r) => ins.realSetTimeout(r, 50))]);
    last = busy(ins, horizon, except);
    const changed = ins.changes !== seen;
    seen = ins.changes;
    if (changed) last = [...last, "the DOM or the scroll changed"];
    quiet = last.length === 0 ? quiet + 1 : 0;
  }
}
