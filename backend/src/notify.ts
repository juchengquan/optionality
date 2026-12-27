/** Telling the owner: one outbox for the whole process, which keeps what Telegram did not take and tries
 *  it again (#576).
 *
 *  Everything the service says of its own accord goes through one `Outbox`, made in `main.ts` and handed to
 *  the sweep and to the MCP door. ONE, because the order of the messages is part of what they say — "crossed"
 *  before "back below" — and two queues would each keep only their own.
 *
 *  - **The first attempt is made at once**, and whoever sent the message waits for it. A message that works
 *    first time is sent as it is.
 *  - **One that fails in a way that may pass waits in memory** (`mayPass`, `telegram.ts`): tried again after
 *    5 seconds, then at doubling gaps of at most 30, until 10 minutes after the time it was first meant for.
 *    A 429 waits at least the `retry_after` it names. It arrives with `⏱ from 22:14` as its first line
 *    (`lateNotice`), and nothing that waits is merged or dropped because of what came after it: it happened.
 *    A duplicate is accepted, since a send that timed out may have arrived.
 *  - **While anything waits, a new message joins the back** and is answered `waiting` at once, so a sweep
 *    never waits for a retry. One is sent at a time, and a failure stops the line until the next try.
 *  - **In memory only.** A stop logs what it loses (`stop`), and a message's ten minutes are short enough
 *    that a restart rarely loses any.
 *
 *  A failed send must never stop a sweep — the sweep's job is the alarm — so nothing here throws, on the
 *  caller's path or on the timer's, where an error nobody caught would end the process.
 *
 *  A holding's own notices, its target's and its manage-by's, do not wait here: each is worked out again at
 *  every sweep, with fresh figures, until it is delivered (`engine/positions.ts`), so queued as well it would
 *  be said twice. They ask `once`, which answers whether the one attempt got through: each is raised ONCE, so
 *  a stamp written after an undelivered one loses it for ever.
 *
 *  Telegram not being configured counts as DELIVERED. There is nothing to retry, and retrying
 *  every sweep would log the same line for ever — which is also what makes `make serve` quiet,
 *  since it blanks the token on purpose so a local sweep cannot message the owner's phone.
 */
import { lateNotice } from "optionality/domain/alarm";
import { displayTime } from "optionality/domain/timefmt";
import { type Settings, knownZone } from "./env.ts";
import { mayPass, retryAfterSeconds } from "./telegram.ts";

/** The raw transport: what `telegram.ts` provides and what a test fakes. */
export type NotifySender = (text: string) => Promise<void> | void;

/** What became of a message: sent, not sent because Telegram is not configured, failed and waiting to be
 *  tried again, or refused for good. */
export type Delivery = "sent" | "unconfigured" | "waiting" | "failed";

/** The gap before the first retry, which doubles at each failure up to the longest, in milliseconds. */
const FIRST_GAP_MS = 5_000;
const LONGEST_GAP_MS = 30_000;
/** How long after the time it was meant for a message is still worth sending: long enough for a dropped
 *  connection, short enough that old alarms do not arrive in a flood. */
const GIVE_UP_AFTER_MS = 10 * 60_000;

export interface OutboxDeps {
  settings: Pick<Settings, "telegramBotToken" | "telegramChatId" | "displayTz">;
  send: NotifySender;
  now: () => Date;
}

interface Message {
  text: string;
  meantFor: Date;
  /** whoever is waiting to hear what became of the first attempt; null once told */
  answer: ((what: Delivery) => void) | null;
}

export class Outbox {
  private readonly deps: OutboxDeps;
  private readonly zone: string;
  /** Every message not yet settled, oldest first. The first is the one being sent, or tried next. */
  private readonly line: Message[] = [];
  /** the line has met a failure: everything in it, and everything that joins it, is late */
  private late = false;
  private sending = false;
  /** failures in a row, which is what the gap doubles on */
  private failures = 0;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(deps: OutboxDeps) {
    this.deps = deps;
    this.zone = knownZone(deps.settings.displayTz);
  }

  /** Send it, or keep it until it can be sent. Answers after the first attempt, or at once where others
   *  already wait. */
  deliver(text: string): Promise<Delivery> {
    if (!this.configured(text)) return Promise.resolve("unconfigured");
    const message: Message = { text, meantFor: this.deps.now(), answer: null };
    if (this.stopped) {
      this.logUndelivered(message);
      return Promise.resolve("failed");
    }
    this.line.push(message);
    if (this.late) {
      this.logBehind(message);
      return Promise.resolve("waiting");
    }
    return new Promise((answer) => {
      message.answer = answer;
      if (!this.sending) void this.run();
    });
  }

  /** One attempt and never another, whatever else waits: whether it got through is the caller's to act on. */
  async once(text: string): Promise<boolean> {
    if (!this.configured(text)) return true;
    try {
      await this.deps.send(text);
      return true;
    } catch (err) {
      console.error("telegram send failed:", err);
      return false;
    }
  }

  /** The process is ending: try nothing more, and say what was lost. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const message of this.line.splice(0)) {
      this.logUndelivered(message);
      message.answer?.("failed");
    }
  }

  private configured(text: string): boolean {
    if (this.deps.settings.telegramBotToken && this.deps.settings.telegramChatId) return true;
    console.info(`telegram not configured; alarm suppressed: ${text}`);
    return false;
  }

  /** Send the line, one at a time, until it is empty or one fails in a way that may pass. */
  private async run(): Promise<void> {
    this.sending = true;
    while (!this.stopped) {
      this.giveUpOnOld();
      const message = this.line[0];
      if (message === undefined) break;
      let err: unknown;
      let failed = false;
      try {
        await this.deps.send(this.late ? lateNotice(message.text, message.meantFor, this.zone) : message.text);
      } catch (thrown) {
        err = thrown;
        failed = true;
      }
      if (this.stopped) break; // the stop has said what it lost, this one included
      if (failed && mayPass(err)) {
        this.hold(err);
        break;
      }
      if (failed) {
        if (this.late) console.error(`telegram send failed for good, meant for ${this.when(message)}: ${message.text}`, err);
        else console.error("telegram send failed:", err);
      } else {
        this.failures = 0;
        if (this.late) console.info(`telegram message delivered late, meant for ${this.when(message)}: ${message.text}`);
      }
      this.leave(message, failed ? "failed" : "sent");
    }
    this.sending = false;
  }

  /** The first in the line failed in a way that may pass: everything in it waits for the next try. */
  private hold(err: unknown): void {
    this.failures += 1;
    const gap = Math.max(
      Math.min(FIRST_GAP_MS * 2 ** (this.failures - 1), LONGEST_GAP_MS), retryAfterSeconds(err) * 1000,
    );
    const [first, ...behind] = this.line;
    if (this.late) console.warn(`telegram still failing, next try in ${gap / 1000}s: ${String(err)}`);
    else console.error(`telegram send failed, trying again for up to 10 minutes: ${first!.text}`, err);
    this.late = true;
    first!.answer?.("waiting");
    first!.answer = null;
    // those made while the first was being tried, which were waiting for their own first attempt
    for (const message of behind) {
      if (message.answer === null) continue;
      this.logBehind(message);
      message.answer("waiting");
      message.answer = null;
    }
    this.wait(gap);
  }

  /** Try again after `gap`, waking before that where the oldest message's ten minutes end first — so that
   *  it is given up on then, and not when a long `retry_after` is over. */
  private wait(gap: number): void {
    const left = this.line[0]!.meantFor.getTime() + GIVE_UP_AFTER_MS - this.deps.now().getTime();
    const nap = Math.max(0, Math.min(gap, left));
    this.timer = setTimeout(() => {
      this.giveUpOnOld();
      if (this.line.length === 0) return;
      if (nap < gap) this.wait(gap - nap);
      else void this.run();
    }, nap);
    this.timer.unref(); // a message that waits must not hold open a process that is otherwise done
  }

  private giveUpOnOld(): void {
    const now = this.deps.now().getTime();
    while (this.line.length > 0 && now - this.line[0]!.meantFor.getTime() >= GIVE_UP_AFTER_MS) {
      const message = this.line[0]!;
      console.error(`telegram message given up on after 10 minutes, meant for ${this.when(message)}: ${message.text}`);
      this.leave(message, "failed");
    }
  }

  /** Settled one way or another. An empty line is a line with nothing late in it. */
  private leave(message: Message, what: Delivery): void {
    this.line.shift();
    message.answer?.(what);
    if (this.line.length > 0) return;
    this.late = false;
    this.failures = 0;
  }

  private when(message: Message): string {
    return displayTime(message.meantFor, this.zone)!;
  }

  private logBehind(message: Message): void {
    console.info(`telegram message waiting behind ${this.line.indexOf(message)} more: ${message.text}`);
  }

  private logUndelivered(message: Message): void {
    console.error(`telegram message not delivered before the stop, meant for ${this.when(message)}: ${message.text}`);
  }
}
