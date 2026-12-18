/** `settle()` (`settle.ts`) waits until the page is READY, not for a fixed time: each test draws a
 *  page that finishes LATER than the old fixed pause (250 ms) would have waited, by one of the
 *  things `settle` watches, and asserts what only a finished page shows. And a page that never goes
 *  quiet fails, saying why, rather than being measured mid-change. */
import { cleanup, render } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { settle } from "./settle";

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Draws what a fetch answered, as the pages do. */
function Reads() {
  const [text, setText] = useState("reading");
  useEffect(() => {
    void fetch("/api/slow").then((r) => r.json()).then((b: { said: string }) => setText(b.said));
  }, []);
  return <p data-testid="read">{text}</p>;
}

describe("settle", () => {
  afterEach(() => { cleanup(); });

  it("waits for a fetch answered after 400 ms", async () => {
    window.fetch = (async () => {
      await later(400);
      return { ok: true, status: 200, json: () => Promise.resolve({ said: "answered" }) };
    }) as unknown as typeof fetch;
    const started = performance.now();
    render(<Reads />);
    await settle();
    expect(document.querySelector("[data-testid=read]")!.textContent).toBe("answered");
    expect(performance.now() - started).toBeGreaterThanOrEqual(400);
  });

  it("waits for a read handed on by one fake to the one before it, as `nextCarried.ts` hands it", async () => {
    window.fetch = (async () => {
      await later(400);
      return { ok: true, status: 200, json: () => Promise.resolve({ said: "handed on" }) };
    }) as unknown as typeof fetch;
    const before = window.fetch;
    window.fetch = ((url: string, init?: RequestInit) => before(url, init)) as unknown as typeof fetch;
    render(<Reads />);
    await settle();
    expect(document.querySelector("[data-testid=read]")!.textContent).toBe("handed on");
  });

  it("does not wait for a read the test holds on purpose, when it says so", async () => {
    let answer = (_: unknown) => {};
    window.fetch = (() => new Promise((r) => { answer = r; })) as unknown as typeof fetch;
    render(<Reads />);
    await settle({ except: /\/slow$/ });
    expect(document.querySelector("[data-testid=read]")!.textContent).toBe("reading");
    answer({ ok: true, status: 200, json: () => Promise.resolve({ said: "let go" }) });
    await settle();
    expect(document.querySelector("[data-testid=read]")!.textContent).toBe("let go");
  });

  it("waits for a debounce due within the old pause", async () => {
    function Debounced() {
      const [shown, setShown] = useState("typing");
      useEffect(() => { const id = setTimeout(() => setShown("asked"), 200); return () => clearTimeout(id); }, []);
      return <p data-testid="debounced">{shown}</p>;
    }
    render(<Debounced />);
    await settle();
    expect(document.querySelector("[data-testid=debounced]")!.textContent).toBe("asked");
  });

  it("waits for a transition to end", async () => {
    function Grows() {
      const [wide, setWide] = useState(false);
      useEffect(() => { requestAnimationFrame(() => requestAnimationFrame(() => setWide(true))); }, []);
      return <div data-testid="grows" style={{ width: wide ? 300 : 10, height: 10, transition: "width 400ms linear" }} />;
    }
    render(<Grows />);
    await settle();
    expect(document.querySelector<HTMLElement>("[data-testid=grows]")!.getBoundingClientRect().width).toBe(300);
  });

  it("returns at once from a page with nothing to wait for", async () => {
    render(<p>still</p>);
    const started = performance.now();
    await settle();
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("fails, saying what kept moving, on a page that never goes quiet", async () => {
    function Restless() {
      const [n, setN] = useState(0);
      useEffect(() => { const id = requestAnimationFrame(() => setN(n + 1)); return () => cancelAnimationFrame(id); }, [n]);
      return <p>{n}</p>;
    }
    render(<Restless />);
    await expect(settle({ limit: 500 })).rejects.toThrow(/did not go quiet within 500 ms — .*DOM or the scroll/);
  });

  it("fails, naming the fetch, when one is never answered", async () => {
    let answer = (_: unknown) => {};
    window.fetch = (() => new Promise((r) => { answer = r; })) as unknown as typeof fetch;
    render(<Reads />);
    await expect(settle({ limit: 500 })).rejects.toThrow(/did not go quiet within 500 ms — 1 fetch\(es\) unanswered: \/api\/slow/);
    // answered after all, so it is not counted against whatever runs next in this tab
    answer({ ok: true, status: 200, json: () => Promise.resolve({ said: "late" }) });
    await settle();
  });
});
