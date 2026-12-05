/**
 * shade-reservation.test.ts — the arithmetic from a shade's height to the
 * member height that holds it whole, and the bid a click makes from what
 * each kind last rose to.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { CARD_TITLE_BAR_HEIGHT } from "@/components/chrome/tug-pane";
import {
  _resetShadeMemoryForTest,
  DEFAULT_CARD_CHROME_PX,
  DEFAULT_SHADE_BID_PX,
  memberHeightForShade,
  naturalShadePx,
  reportShadeHeight,
  SHADE_CAP_SHARE,
  shadeBidPx,
} from "@/lib/shade-reservation";

describe("memberHeightForShade", () => {
  test("is the title bar, the card's chrome, and a slot whose cap is the shade", () => {
    // A 400px shade needs a 500px transcript slot under a four-fifths cap.
    expect(SHADE_CAP_SHARE).toBe(0.8);
    expect(memberHeightForShade(400, 120)).toBe(CARD_TITLE_BAR_HEIGHT + 120 + 500);
  });

  test("rounds up, so a fractional cap never clips the shade's last line", () => {
    const member = memberHeightForShade(401, 120);
    const slot = member - CARD_TITLE_BAR_HEIGHT - 120;
    expect(Number.isInteger(member)).toBe(true);
    expect(slot * SHADE_CAP_SHARE).toBeGreaterThanOrEqual(401);
  });
});

describe("the bid a click makes", () => {
  beforeEach(() => _resetShadeMemoryForTest());

  test("a kind that has never risen bids the defaults", () => {
    expect(shadeBidPx("context", "card-1")).toBe(
      memberHeightForShade(DEFAULT_SHADE_BID_PX, DEFAULT_CARD_CHROME_PX),
    );
  });

  test("a kind bids the height it last rose to, over the card's own chrome", () => {
    reportShadeHeight("card-1", "context", 410, 300);
    expect(shadeBidPx("context", "card-1")).toBe(memberHeightForShade(410, 300));
    // Another kind keeps its own memory; the card's chrome is the card's.
    expect(shadeBidPx("jobs", "card-1")).toBe(memberHeightForShade(DEFAULT_SHADE_BID_PX, 300));
  });

  test("the kind's height carries to another card, which bids its own chrome", () => {
    reportShadeHeight("card-1", "cycle", 520, 300);
    expect(shadeBidPx("cycle", "card-2")).toBe(memberHeightForShade(520, DEFAULT_CARD_CHROME_PX));
  });

  test("a later rise replaces the remembered height", () => {
    reportShadeHeight("card-1", "time", 200, 300);
    reportShadeHeight("card-1", "time", 260, 310);
    expect(shadeBidPx("time", "card-1")).toBe(memberHeightForShade(260, 310));
  });

  test("a report with no height, or from no card, remembers nothing", () => {
    reportShadeHeight("card-1", "state", 0, 300);
    reportShadeHeight(null, "state", 400, 300);
    expect(shadeBidPx("state", "card-1")).toBe(
      memberHeightForShade(DEFAULT_SHADE_BID_PX, DEFAULT_CARD_CHROME_PX),
    );
  });
});

/** A box with layout heights, an `overflow-y`, and the boxes under it. */
interface Box {
  offsetHeight?: number;
  clientHeight: number;
  scrollHeight: number;
  overflowY: string;
  under?: Box[];
}

function element(box: Box): HTMLElement {
  const all = (b: Box): Box[] => (b.under ?? []).flatMap((u) => [u, ...all(u)]);
  return {
    offsetHeight: box.offsetHeight ?? box.clientHeight,
    clientHeight: box.clientHeight,
    scrollHeight: box.scrollHeight,
    overflowY: box.overflowY,
    querySelectorAll: () => all(box).map(element),
  } as unknown as HTMLElement;
}

const overflowYOf = (el: Element): string => (el as unknown as Box).overflowY;

describe("naturalShadePx", () => {
  test("is the shade's box plus what its body hides", () => {
    const root = element({ offsetHeight: 300, clientHeight: 300, scrollHeight: 300, overflowY: "visible" });
    const body = element({ clientHeight: 200, scrollHeight: 260, overflowY: "auto" });
    expect(naturalShadePx(root, body, overflowYOf)).toBe(360);
  });

  test("adds what a list scrolling inside the body hides, though the body scrolls nothing", () => {
    // STATE's log gives way inside the body: the body fits, the list scrolls.
    const root = element({ offsetHeight: 300, clientHeight: 300, scrollHeight: 300, overflowY: "visible" });
    const body = element({
      clientHeight: 200,
      scrollHeight: 200,
      overflowY: "auto",
      under: [
        {
          clientHeight: 200,
          scrollHeight: 200,
          overflowY: "visible",
          under: [{ clientHeight: 160, scrollHeight: 400, overflowY: "auto" }],
        },
        // Clipped text is not a scroller, and hides nothing the shade could show.
        { clientHeight: 18, scrollHeight: 30, overflowY: "hidden" },
      ],
    });
    expect(naturalShadePx(root, body, overflowYOf)).toBe(300 + 240);
  });

  test("with no body is the shade's box", () => {
    const root = element({ offsetHeight: 120, clientHeight: 120, scrollHeight: 120, overflowY: "visible" });
    expect(naturalShadePx(root, null, overflowYOf)).toBe(120);
  });
});
