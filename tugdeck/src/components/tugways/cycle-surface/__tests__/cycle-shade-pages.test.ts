/**
 * The cycle shade's pages: the two that ship, what each draws, and which
 * stored values name a page.
 */

import { describe, expect, test } from "bun:test";

import {
  CYCLE_SHADE_DEFAULT_PAGE,
  CYCLE_SHADE_PAGES,
  cycleShadePage,
  cycleShadePageKey,
  cycleShadePageName,
  cycleShadeShows,
} from "@/components/tugways/cycle-surface/cycle-shade-pages";

describe("the shade's pages", () => {
  test("two ship, Cycle then Arc", () => {
    expect(CYCLE_SHADE_PAGES.map((p) => p.label)).toEqual(["Cycle", "Arc"]);
  });

  test("a card that kept no page shows Arc", () => {
    expect(CYCLE_SHADE_DEFAULT_PAGE).toBe("arc");
  });

  test("Cycle is the map alone", () => {
    expect(cycleShadeShows(cycleShadePage("cycle"))).toEqual({ map: true, line: false, steps: false, links: false });
  });

  test("Arc is the arc in hand, its line, steps and links, with no map", () => {
    expect(cycleShadeShows(cycleShadePage("arc"))).toEqual({ map: false, line: true, steps: true, links: true });
  });

  test("no panel is on both pages", () => {
    const [cycle, arc] = CYCLE_SHADE_PAGES.map((p) => p.panels);
    expect(cycle!.filter((panel) => arc!.includes(panel))).toEqual([]);
  });

  test("only a page's own name is read back as a page", () => {
    expect(cycleShadePageName("cycle")).toBe("cycle");
    expect(cycleShadePageName("Cycle")).toBeNull();
    expect(cycleShadePageName("everything")).toBeNull();
    expect(cycleShadePageName(undefined)).toBeNull();
    expect(cycleShadePageName(2)).toBeNull();
  });

  test("each card keeps its page under a key of its own", () => {
    expect(cycleShadePageKey("A")).toBe("cycle-shade-page:A");
    expect(cycleShadePageKey("A")).not.toBe(cycleShadePageKey("B"));
  });
});
