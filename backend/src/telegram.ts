/** Sending one message to the owner's phone (ADR 0009, phase 6c).
 *
 *  Just `sendMessage`. The bot — long-poll, the command set, the table formatting — is phase 7 and
 *  builds on this. Ported rather than bridged because it is an HTTPS POST and nothing more; the Gmail
 *  sender stays in Python because it is SMTP with an app password.
 */

export interface TelegramConfig {
  token: string;
  chatId: string;
  /** `<pre>` with HTML parse mode, only for table replies (CLAUDE.md) */
  parseMode?: "HTML";
}

/** What Telegram answers: `ok`, or its refusal. */
interface Answer {
  ok?: boolean;
  error_code?: unknown;
  parameters?: { retry_after?: unknown } | null;
}

/** Telegram answered and did not take the message: its own words, and the two things in them that decide
 *  what happens next (#576), so that nobody reads them back out of the sentence. Private with a getter
 *  each, because a public field of an error is printed after its stack, and the log says these already. */
export class TelegramRefusal extends Error {
  readonly #code: number | null;
  readonly #retryAfterSeconds: number;

  constructor(payload: Answer) {
    super(`telegram sendMessage failed: ${JSON.stringify(payload)}`);
    const after = payload.parameters?.retry_after;
    this.#code = typeof payload.error_code === "number" ? payload.error_code : null;
    this.#retryAfterSeconds = typeof after === "number" && after > 0 ? after : 0;
  }

  /** Telegram's `error_code`; null where the answer named none */
  get code(): number | null { return this.#code; }

  /** how long a 429 asks to be left alone, in seconds; 0 where the answer named no time */
  get retryAfterSeconds(): number { return this.#retryAfterSeconds; }
}

/** Whether a send that failed this way may work when it is tried again: no connection, a timeout, an
 *  answer that cannot be read or names no code, a 5xx, a 429. Any other code is Telegram's last word — a
 *  wrong token, an unknown chat, a malformed message — and the same message would get it again. */
export function mayPass(err: unknown): boolean {
  if (!(err instanceof TelegramRefusal) || err.code === null) return true;
  return err.code === 429 || err.code >= 500;
}

/** How long the failure asks to be left alone, in seconds: a 429's `retry_after`, or 0. */
export function retryAfterSeconds(err: unknown): number {
  return err instanceof TelegramRefusal ? err.retryAfterSeconds : 0;
}

/** Send, or say why not. Throws on a failure, because the caller decides what a failed send is worth:
 *  `notify.ts` keeps the message and tries it again, or gives up on it (`mayPass`). */
export async function sendMessage(config: TelegramConfig, text: string): Promise<void> {
  const body = new URLSearchParams({ chat_id: config.chatId, text });
  if (config.parseMode) body.set("parse_mode", config.parseMode);
  const response = await fetch(`https://api.telegram.org/bot${config.token}/sendMessage`, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const payload = (await response.json()) as Answer;
  if (!payload.ok) throw new TelegramRefusal(payload);
}

/** A sender bound to its credentials, or one that refuses when they are not configured.
 *
 *  The token allows ONE getUpdates consumer and must never be exercised by two service instances
 *  (CLAUDE.md) — but sendMessage is not getUpdates, and this is the safe half. */
export function telegramSender(token: string, chatId: string) {
  return async (text: string): Promise<void> => {
    if (!token || !chatId) throw new Error("telegram is not configured");
    await sendMessage({ token, chatId }, text);
  };
}

/** One call to the Telegram HTTP API, for the bot.
 *
 *  The timeout is longer than the long-poll it carries: getUpdates is asked to wait 25 seconds, so a
 *  30-second request timeout would abort a healthy poll. The Python uses 35 for the same reason.
 */
export function telegramApi(token: string) {
  return async (method: string, params: Record<string, string>): Promise<unknown> => {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(35_000),
    });
    const payload = (await response.json()) as { ok?: boolean; result?: unknown };
    if (!payload.ok) throw new Error(`telegram ${method} failed: ${JSON.stringify(payload)}`);
    return payload.result;
  };
}
