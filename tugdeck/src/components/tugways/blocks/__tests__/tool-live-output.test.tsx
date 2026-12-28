/**
 * A running tool call's output, drawn as it arrives.
 *
 * On an engine that streams it, a running tool block opened by the user shows
 * what its call has printed so far. The text is painted from the session's
 * `ReportStore`; the call's result drops the stream there, and the text
 * stays drawn until the block puts the result's output in its place.
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../__tests__/jsdom-deck";
import { ReportStore } from "../../../../lib/report-store";

/** The opening length of the view, restated: the module loads after jsdom. */
const LIVE_OUTPUT_SHOWN_CHARS = 16 * 1024;

const substrate = installJsdom();

afterAll(() => substrate.restore());

async function mounted(store: ReportStore) {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ReportContext } = await import("../report-context");
  const { ToolLiveOutput } = await import("../tool-live-output");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ReportContext.Provider value={store}>
        <ToolLiveOutput toolUseId="call-1" />
      </ReportContext.Provider>,
    ),
  );
  return {
    act,
    output: () => host.querySelector<HTMLElement>('[data-slot="tool-live-output"]'),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/** Let the next frame paint what landed before it. */
const painted = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Give an element a geometry jsdom has not: `lineHeight` px a line, in a view
 * `clientHeight` tall, with a scroll position clamped as a browser clamps it.
 */
function layOut(el: HTMLElement, { lineHeight = 10, clientHeight = 50 } = {}): void {
  let top = 0;
  const height = () => (el.textContent ?? "").split("\n").length * lineHeight;
  const clamp = (value: number) => Math.max(0, Math.min(value, height() - clientHeight));
  Object.defineProperty(el, "clientHeight", { get: () => clientHeight });
  Object.defineProperty(el, "scrollHeight", { get: height });
  Object.defineProperty(el, "scrollTop", { get: () => clamp(top), set: (value: number) => (top = clamp(value)) });
}

const lines = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, n) => `line ${from + n}\n`).join("");

describe("ToolLiveOutput", () => {
  test("says that nothing has come of a call that has streamed nothing", async () => {
    const view = await mounted(new ReportStore());
    expect(view.output()).toBeNull();
    expect(document.body.textContent).toBe("No output yet");
    await view.unmount();
  });

  test("draws the output as it grows, and keeps it when the call's result closes the stream", async () => {
    const store = new ReportStore();
    const view = await mounted(store);
    await view.act(async () => store.applyOutput("call-1", "one\n"));
    expect(view.output()?.textContent).toBe("one");
    await view.act(async () => store.applyOutput("call-1", "two\n"));
    await painted();
    expect(view.output()?.textContent).toBe("one\ntwo");
    await view.act(async () => store.close("call-1"));
    expect(view.output()?.textContent).toBe("one\ntwo");
    await view.unmount();
  });

  test("another call's output is not drawn", async () => {
    const store = new ReportStore();
    const view = await mounted(store);
    await view.act(async () => store.applyOutput("call-2", "theirs\n"));
    expect(view.output()).toBeNull();
    await view.unmount();
  });
});

describe("what the reader is doing", () => {
  /** A view of twenty lines, following its end. */
  async function following() {
    const store = new ReportStore();
    const view = await mounted(store);
    await view.act(async () => store.applyOutput("call-1", "line 0\n"));
    const pre = view.output()!;
    layOut(pre);
    const print = async (text: string) => {
      store.applyOutput("call-1", text);
      await painted();
    };
    await print(lines(1, 20));
    const scroll = (to: number) => {
      pre.scrollTop = to;
      pre.dispatchEvent(new window.Event("scroll"));
    };
    return { view, store, pre, print, scroll };
  }
  const atEnd = (pre: HTMLElement) => pre.scrollTop === pre.scrollHeight - pre.clientHeight;

  test("a view at its end follows the output", async () => {
    const { view, pre, print } = await following();
    expect(atEnd(pre)).toBe(true);
    await print(lines(20, 40));
    expect(atEnd(pre)).toBe(true);
    await view.unmount();
  });

  test("a view scrolled up stays where it is, and follows again once back at the end", async () => {
    const { view, pre, print, scroll } = await following();
    scroll(30);
    await print(lines(20, 40));
    expect(pre.scrollTop).toBe(30);
    scroll(10_000);
    await print(lines(40, 60));
    expect(atEnd(pre)).toBe(true);
    await view.unmount();
  });

  test("output landing before a scroll event is read does not stop the following", async () => {
    const { view, pre, store } = await following();
    // The event of the last pin, delivered after more text is in the store
    // and on screen but before it is pinned.
    store.applyOutput("call-1", lines(20, 25));
    pre.dispatchEvent(new window.Event("scroll"));
    await painted();
    expect(atEnd(pre)).toBe(true);
    await view.unmount();
  });

  test("a selection stands while more arrives", async () => {
    const { view, pre, print } = await following();
    const text = pre.firstChild!;
    document.getSelection()!.setBaseAndExtent(text, 0, text, 6);
    await print(lines(20, 40));
    expect(document.getSelection()!.toString()).toBe("line 0");
    // Enough to be trimmed were nobody selecting.
    await print("x".repeat(3 * LIVE_OUTPUT_SHOWN_CHARS) + "\n");
    expect(document.getSelection()!.toString()).toBe("line 0");
    document.getSelection()!.removeAllRanges();
    await view.unmount();
  });

  test("old lines go only when nobody is reading them, at a line's start", async () => {
    const { view, pre, print, scroll } = await following();
    scroll(30);
    await print(lines(20, 6000));
    expect(pre.textContent!.startsWith("line 0\n")).toBe(true);
    scroll(10_000_000);
    await print(lines(6000, 6010));
    expect(pre.textContent!.length).toBeLessThanOrEqual(LIVE_OUTPUT_SHOWN_CHARS);
    expect(pre.textContent!).toMatch(/^line \d+\n/);
    expect(pre.textContent!.endsWith("line 6009")).toBe(true);
    expect(atEnd(pre)).toBe(true);
    await view.unmount();
  });

  test("past the most the store holds, the lines a reader is on keep their place", async () => {
    const { view, pre, print, scroll } = await following();
    await print(lines(20, 25_000).slice(0, 200_000));
    await print("\n");
    // Following, so trimmed; read from the middle of what is left.
    scroll(100);
    const lineInView = () => pre.textContent!.split("\n")[pre.scrollTop / 10];
    let n = 0;
    while (pre.textContent!.length < 200_000) await print(lines((n += 1000), n + 1000));
    scroll(pre.scrollHeight - 1000);
    const reading = lineInView();
    await print(lines(90_000, 98_000));
    expect(pre.textContent!.length).toBeLessThan(200_000);
    expect(lineInView()).toBe(reading);
    await view.unmount();
  });

  test("many deltas in one frame are one paint", async () => {
    const { view, pre, store } = await following();
    const before = pre.textContent;
    for (let n = 20; n < 30; n++) store.applyOutput("call-1", `line ${n}\n`);
    expect(pre.textContent).toBe(before);
    await painted();
    expect(pre.textContent!.endsWith("line 28\nline 29")).toBe(true);
    await view.unmount();
  });
});

describe("tailStart", () => {
  test("is the text's start while it fits", async () => {
    const { tailStart } = await import("../tool-live-output");
    expect(tailStart("one\ntwo\n", 100)).toBe(0);
  });

  test("is cut to its newest lines, begun at a line's start", async () => {
    const { tailStart } = await import("../tool-live-output");
    const text = "first line\nsecond line\nthird";
    expect(text.slice(tailStart(text, 16))).toBe("third");
    expect(tailStart("x".repeat(40), 10)).toBe(30);
  });
});
