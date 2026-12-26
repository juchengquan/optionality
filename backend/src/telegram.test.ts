/** What a failed send says about itself: whether trying again may help, and how long Telegram asks to be
 *  left alone (#576). Over a fake `fetch`, so no test reaches api.telegram.org. The request itself is held by
 *  the Python's `tests/test_telegram.py`, where the transport is a parameter. */
import { inspect } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import { mayPass, retryAfterSeconds, telegramSender } from "./telegram.ts";

afterEach(() => { vi.unstubAllGlobals(); });

/** What sending through this answer throws; undefined where it was sent. */
async function thrown(answer: () => Response | Promise<Response>): Promise<unknown> {
  vi.stubGlobal("fetch", async () => answer());
  return telegramSender("t", "42")("hello").then(() => undefined, (err: unknown) => err);
}
const refused = (error_code: number, over: Record<string, unknown> = {}) => () =>
  Response.json({ ok: false, error_code, description: "why", ...over }, { status: error_code });

describe("a send that failed", () => {
  it("says a refusal in Telegram's own words, with no fields printed after them", async () => {
    const err = await thrown(refused(400));
    expect(String(err)).toBe('Error: telegram sendMessage failed: {"ok":false,"error_code":400,"description":"why"}');
    // as `console.error` prints it: the message, its stack, and nothing of the code twice
    expect(inspect(err)).not.toMatch(/retryAfterSeconds|code: 400/);
  });

  it("may pass with no connection, a timeout, an answer that cannot be read, a 5xx and a 429", async () => {
    const faults: [string, () => Response | Promise<Response>][] = [
      ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
      ["a timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
      ["a page that is no JSON", () => new Response("<html>bad gateway</html>", { status: 502 })],
      ["no JSON under a 4xx, which Telegram did not write", () => new Response("<html>blocked</html>", { status: 403 })],
      ["an answer that is not one", () => Response.json(null)],
      ["a refusal that names no code", () => Response.json({ ok: false })],
      ["a 500", refused(500)],
      ["a 502", refused(502)],
      ["a 429", refused(429, { parameters: { retry_after: 7 } })],
    ];
    for (const [what, answer] of faults) {
      const err = await thrown(answer);
      expect(err, what).toBeDefined();
      expect(mayPass(err), what).toBe(true);
    }
  });

  it("is final with any other refusal: a wrong token, an unknown chat, a malformed message", async () => {
    for (const code of [400, 401, 403, 404, 413, 499]) expect(mayPass(await thrown(refused(code))), String(code)).toBe(false);
  });

  it("carries the retry_after a 429 names, and none where there is none to read", async () => {
    expect(retryAfterSeconds(await thrown(refused(429, { parameters: { retry_after: 7 } })))).toBe(7);
    expect(retryAfterSeconds(await thrown(refused(429)))).toBe(0);
    expect(retryAfterSeconds(await thrown(refused(429, { parameters: { retry_after: "soon" } })))).toBe(0);
    expect(retryAfterSeconds(new Error("fetch failed"))).toBe(0);
  });
});
