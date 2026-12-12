/**
 * Two lists in one card keep separate scroll positions.
 *
 * A card saves the scroll of every region by its `data-tug-scroll-key`, so
 * two lists under one key share one saved position, and the restore finds
 * only the first of them. A block that can appear more than once in a card
 * keys its list by its own identity, which is what keeps the two apart.
 *
 * @covers tugdeck/src/components/tugways/tug-list-view.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/path-list-block.tsx
 * @covers tugdeck/src/components/chrome/card-host.tsx
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../__tests__/jsdom-deck";

const substrate = installJsdom();
afterAll(() => substrate.restore());

async function render(el: React.ReactElement): Promise<{ host: HTMLElement; unmount: () => Promise<void> }> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { TugTooltipProvider } = await import("@/components/tugways/tug-tooltip");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<TugTooltipProvider>{el}</TugTooltipProvider>));
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const DATA = { paths: ["src/a.ts", "src/b.ts", "src/c.ts"] };

/** The lists' scrollers, in document order. */
function scrollers(host: HTMLElement): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>('[data-slot="tug-list-view"][data-tug-scroll-key]')];
}

/** Give a scroller a scroll position jsdom does not lay out for it. */
function scrollTo(el: HTMLElement, y: number): void {
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => y, set: () => {} });
}

describe("blockListScrollKey", () => {
  test("files a block's list under its identity, and leaves the default without one", async () => {
    const { blockListScrollKey } = await import("../../tug-list-view");
    expect(blockListScrollKey("toolu_1-body")).toBe("toolu_1-body/list-scroll");
    expect(blockListScrollKey(undefined)).toBeUndefined();
    expect(blockListScrollKey("")).toBeUndefined();
  });
});

describe("two path lists in one card", () => {
  test("keep separate saved positions and each gets its own back", async () => {
    const { PathListBlock } = await import("../path-list-block");
    const { captureRegionScrolls, applyRegionScrolls } = await import("@/components/chrome/card-host");
    const { host, unmount } = await render(
      <div>
        <PathListBlock data={DATA} embedded componentStatePreservationKey="toolu_a-body" />
        <PathListBlock data={DATA} embedded componentStatePreservationKey="toolu_b-body" />
      </div>,
    );
    const [a, b] = scrollers(host);
    expect(a.getAttribute("data-tug-scroll-key")).toBe("toolu_a-body/list-scroll");
    expect(b.getAttribute("data-tug-scroll-key")).toBe("toolu_b-body/list-scroll");

    scrollTo(a, 40);
    scrollTo(b, 120);
    const snapshot = captureRegionScrolls(host) ?? {};
    expect(snapshot["toolu_a-body/list-scroll"]?.y).toBe(40);
    expect(snapshot["toolu_b-body/list-scroll"]?.y).toBe(120);

    const landed = new Map<HTMLElement, number>();
    for (const el of [a, b]) {
      el.addEventListener("tug-region-scroll-set", (event) => {
        landed.set(el, (event as CustomEvent<{ top: number }>).detail.top);
      });
    }
    applyRegionScrolls(host, snapshot);
    expect(landed.get(a)).toBe(40);
    expect(landed.get(b)).toBe(120);
    await unmount();
  });

  test("without an identity they share the default key, which holds one position", async () => {
    const { PathListBlock } = await import("../path-list-block");
    const { captureRegionScrolls } = await import("@/components/chrome/card-host");
    const { host, unmount } = await render(
      <div>
        <PathListBlock data={DATA} embedded />
        <PathListBlock data={DATA} embedded />
      </div>,
    );
    const [a, b] = scrollers(host);
    expect(a.getAttribute("data-tug-scroll-key")).toBe("tug-list-view");
    expect(b.getAttribute("data-tug-scroll-key")).toBe("tug-list-view");
    scrollTo(a, 40);
    scrollTo(b, 120);
    expect(Object.keys(captureRegionScrolls(host) ?? {})).toEqual(["tug-list-view"]);
    await unmount();
  });
});
