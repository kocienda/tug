/**
 * The cycle shade's pages: the four that ship, what each draws with the arc
 * in hand open and closed, and which stored values name a page.
 */

import { describe, expect, test } from "bun:test";

import {
  CYCLE_SHADE_DEFAULT_PAGE,
  CYCLE_SHADE_PAGE_SETTING_DEFAULT,
  CYCLE_SHADE_PAGES,
  cycleShadeOfferedPage,
  cycleShadePage,
  cycleShadePageKey,
  cycleShadePageName,
  cycleShadeSettingMove,
  cycleShadeSettingShow,
  cycleShadeShownPages,
  cycleShadeShows,
  formatCycleShadePageSetting,
  parseCycleShadePageSetting,
} from "@/components/tugways/cycle-surface/cycle-shade-pages";

describe("the shade's pages", () => {
  test("four ship, in the order they are offered", () => {
    expect(CYCLE_SHADE_PAGES.map((p) => p.label)).toEqual(["Overview", "Work", "Map", "Everything"]);
  });

  test("a card that kept no page shows Work", () => {
    expect(CYCLE_SHADE_DEFAULT_PAGE).toBe("work");
  });

  test("Overview is the compact map alone, open or not", () => {
    const page = cycleShadePage("overview");
    expect(page.mapSize).toBe("compact");
    for (const open of [false, true]) {
      expect(cycleShadeShows(page, open)).toEqual({ map: true, line: false, steps: false, links: false });
    }
  });

  test("Work is the arc in hand with no map", () => {
    const page = cycleShadePage("work");
    expect(cycleShadeShows(page, false)).toEqual({ map: false, line: true, steps: true, links: true });
    expect(cycleShadeShows(page, true)).toEqual({ map: false, line: true, steps: true, links: true });
  });

  test("Map is the full-scale map, and the arc a press opens stands under it with its steps", () => {
    const page = cycleShadePage("map");
    expect(page.mapSize).toBe("full");
    expect(cycleShadeShows(page, false)).toEqual({ map: true, line: false, steps: true, links: false });
    expect(cycleShadeShows(page, true)).toEqual({ map: true, line: true, steps: true, links: false });
  });

  test("Everything is every panel, the shade as it was", () => {
    const page = cycleShadePage("everything");
    expect(page.mapSize).toBe("compact");
    expect(cycleShadeShows(page, false)).toEqual({ map: true, line: true, steps: true, links: true });
  });

  test("only a page's own name is read back as a page", () => {
    expect(cycleShadePageName("map")).toBe("map");
    expect(cycleShadePageName("Map")).toBeNull();
    expect(cycleShadePageName(undefined)).toBeNull();
    expect(cycleShadePageName(2)).toBeNull();
  });

  test("each card keeps its page under a key of its own", () => {
    expect(cycleShadePageKey("A")).toBe("cycle-shade-page:A");
    expect(cycleShadePageKey("A")).not.toBe(cycleShadePageKey("B"));
  });
});

describe("which pages the deck offers", () => {
  const names = (raw: unknown): string[] =>
    cycleShadeShownPages(parseCycleShadePageSetting(raw)).map((p) => p.name);

  test("a deck that kept no setting offers every page, in the order they ship", () => {
    expect(parseCycleShadePageSetting(null)).toEqual(CYCLE_SHADE_PAGE_SETTING_DEFAULT);
    expect(names(undefined)).toEqual(["overview", "work", "map", "everything"]);
  });

  test("the stored words give the order and the hidden pages, and read back as written", () => {
    const setting = parseCycleShadePageSetting("work,-overview,everything,map");
    expect(setting).toEqual({ order: ["work", "overview", "everything", "map"], hidden: ["overview"] });
    expect(names("work,-overview,everything,map")).toEqual(["work", "everything", "map"]);
    expect(formatCycleShadePageSetting(setting)).toBe("work,-overview,everything,map");
  });

  test("a word that is no page, or a page twice, is passed over, and a page left out joins at the end", () => {
    expect(parseCycleShadePageSetting("map,bogus,map,-work").order).toEqual(["map", "work", "overview", "everything"]);
  });

  test("words that would hide every page hide none", () => {
    expect(names("-overview,-work,-map,-everything")).toEqual(["overview", "work", "map", "everything"]);
  });

  test("a kept page that is hidden shows as the first page offered, and a shown one as itself", () => {
    const shown = cycleShadeShownPages(parseCycleShadePageSetting("map,-work,overview,everything"));
    expect(cycleShadeOfferedPage("work", shown)).toBe("map");
    expect(cycleShadeOfferedPage("overview", shown)).toBe("overview");
  });

  test("hiding a page leaves the rest in order; showing it puts it back where it stood", () => {
    const hid = cycleShadeSettingShow(CYCLE_SHADE_PAGE_SETTING_DEFAULT, "map", false);
    expect(hid.hidden).toEqual(["map"]);
    expect(cycleShadeShownPages(hid).map((p) => p.name)).toEqual(["overview", "work", "everything"]);
    expect(cycleShadeSettingShow(hid, "map", true)).toEqual(CYCLE_SHADE_PAGE_SETTING_DEFAULT);
  });

  test("the last page shown cannot be hidden", () => {
    const one = parseCycleShadePageSetting("-overview,work,-map,-everything");
    expect(cycleShadeSettingShow(one, "work", false)).toBe(one);
  });

  test("a page moves one place at a time, and stops at either end", () => {
    const moved = cycleShadeSettingMove(CYCLE_SHADE_PAGE_SETTING_DEFAULT, "map", -1);
    expect(moved.order).toEqual(["overview", "map", "work", "everything"]);
    expect(cycleShadeSettingMove(moved, "overview", -1)).toBe(moved);
    expect(cycleShadeSettingMove(moved, "everything", 1)).toBe(moved);
  });
});
