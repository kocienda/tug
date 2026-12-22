/**
 * A running tool call's output, drawn as it arrives.
 *
 * On an engine that streams it, a tool block shows what its call has printed
 * so far under its header. The text is painted from the session's
 * `ReportStore`; the call's result drops the stream there, the view goes
 * with it, and the block's body shows the output the result carried.
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../__tests__/jsdom-deck";
import { ReportStore } from "../../../../lib/report-store";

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
    output: () => host.querySelector('[data-slot="tool-live-output"]'),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe("ToolLiveOutput", () => {
  test("draws nothing for a call that has streamed nothing", async () => {
    const view = await mounted(new ReportStore());
    expect(view.output()).toBeNull();
    await view.unmount();
  });

  test("draws the output as it grows, and goes when the call's result closes it", async () => {
    const store = new ReportStore();
    const view = await mounted(store);
    await view.act(async () => store.applyOutput("call-1", "one\n"));
    expect(view.output()?.textContent).toBe("one");
    await view.act(async () => store.applyOutput("call-1", "two\n"));
    expect(view.output()?.textContent).toBe("one\ntwo");
    await view.act(async () => store.close("call-1"));
    expect(view.output()).toBeNull();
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

describe("liveOutputTail", () => {
  test("is the whole text while it fits, less the newline it ends on", async () => {
    const { liveOutputTail } = await import("../tool-live-output");
    expect(liveOutputTail("one\ntwo\n", 100)).toBe("one\ntwo");
    expect(liveOutputTail("no newline", 100)).toBe("no newline");
  });

  test("is cut to its newest lines, begun at a line's start", async () => {
    const { liveOutputTail } = await import("../tool-live-output");
    expect(liveOutputTail("first line\nsecond line\nthird\n", 16)).toBe("third");
    expect(liveOutputTail("x".repeat(40), 10)).toBe("x".repeat(10));
  });
});
