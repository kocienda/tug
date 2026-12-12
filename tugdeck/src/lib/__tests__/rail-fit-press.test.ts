/**
 * A rail card fitted to what a press opened: the height it asks for, when it
 * drops its ask, how far it scrolls, and how a section still animating is
 * counted at the height it will stand at.
 */

import { describe, expect, test } from "bun:test";

import {
  railFitAsk,
  railFitHeight,
  railFitMovesTop,
  railFitPending,
  railFitScroll,
} from "../rail-fit-press";

describe("railFitHeight", () => {
  test("stands at everything the scroller holds when the room allows", () => {
    expect(railFitHeight(640, 900)).toBe(640);
  });
  test("stands below the rest when all it holds is less", () => {
    expect(railFitHeight(150, 900)).toBe(150);
  });
  test("stands at all its room when it holds more", () => {
    expect(railFitHeight(1200, 500)).toBe(500);
  });
});

describe("railFitAsk", () => {
  test("asks for the scroller's height plus the card's chrome", () => {
    expect(railFitAsk(600, 40, 300)).toBe(640);
  });
  test("drops the ask when the fit is the card's rest, so the division stands alone", () => {
    expect(railFitAsk(260, 40, 300)).toBeNull();
    expect(railFitAsk(260.4, 40, 300)).toBeNull();
  });
  test("asks for less than the rest when the card holds less", () => {
    expect(railFitAsk(100, 40, 300)).toBe(140);
  });
});

describe("railFitScroll", () => {
  test("does not scroll a card that shows everything", () => {
    expect(railFitScroll({ at: 80, content: 400, height: 400, top: 200, bottom: 380, inset: 0 })).toBe(0);
  });
  test("leaves the scroll alone when what opened is already in view", () => {
    expect(railFitScroll({ at: 100, content: 1200, height: 500, top: 200, bottom: 400, inset: 0 })).toBe(100);
  });
  test("brings a bottom below the scroller's end up to it", () => {
    expect(railFitScroll({ at: 0, content: 1200, height: 500, top: 300, bottom: 700, inset: 0 })).toBe(200);
  });
  test("brings a top under a sticky header down to just below it", () => {
    expect(railFitScroll({ at: 400, content: 1200, height: 500, top: 300, bottom: 600, inset: 30 })).toBe(270);
  });
  test("lets the top win when what opened is taller than the scroller", () => {
    expect(railFitScroll({ at: 0, content: 2000, height: 500, top: 300, bottom: 1400, inset: 0 })).toBe(300);
  });
});

describe("railFitPending", () => {
  test("an opening section counts its remaining travel up to its own height", () => {
    expect(railFitPending([{ now: 12, target: 180 }])).toBe(168);
  });
  test("a closing section counts its remaining travel down to nothing", () => {
    expect(railFitPending([{ now: 150, target: 0 }])).toBe(-150);
  });
  test("several sections in motion (an Option-press) sum, and none means nothing pending", () => {
    expect(railFitPending([{ now: 0, target: 100 }, { now: 80, target: 0 }, { now: 20, target: 60 }])).toBe(60);
    expect(railFitPending([])).toBe(0);
  });
});

describe("a card that fits its content, case by case", () => {
  test("everything it holds, when it has the room: nothing is cut", () => {
    expect(railFitHeight(640, 900)).toBe(640);
  });

  test("everything it holds, below its rest alike, since all of it shows", () => {
    expect(railFitHeight(150, 900)).toBe(150);
  });

  test("all its room when what it holds is more: never short of the room while something is hidden", () => {
    expect(railFitHeight(1200, 500)).toBe(500);
  });

  test("it scrolls nowhere when it shows everything", () => {
    expect(railFitScroll({ at: 80, content: 400, height: 400, top: 200, bottom: 380, inset: 40 })).toBe(0);
  });

  test("what was opened already shows: the scroll stays where it is", () => {
    expect(railFitScroll({ at: 100, content: 1200, height: 500, top: 200, bottom: 500, inset: 40 })).toBe(100);
  });

  test("a bottom below the end comes up to it, and no further", () => {
    expect(railFitScroll({ at: 0, content: 1200, height: 500, top: 300, bottom: 700, inset: 40 })).toBe(200);
  });

  test("a top above what is held over the scroller comes down to just under it", () => {
    expect(railFitScroll({ at: 400, content: 1200, height: 500, top: 300, bottom: 500, inset: 40 })).toBe(260);
  });

  test("opened taller than the scroller: its top wins", () => {
    expect(railFitScroll({ at: 0, content: 2000, height: 500, top: 300, bottom: 1400, inset: 40 })).toBe(260);
  });

  test("never past the end of what the scroller holds", () => {
    expect(railFitScroll({ at: 900, content: 1200, height: 500, top: 100, bottom: 1200, inset: 0 })).toBe(100);
    expect(railFitScroll({ at: 900, content: 1200, height: 500, top: 1100, bottom: 1200, inset: 0 })).toBe(700);
  });
});

describe("railFitMovesTop", () => {
  // A member resting at 300 whose neighbours below can give 200 before their floors.
  const middle = { rest: 300, below: 500, last: false };

  test("growing into what the members below can give moves the bottom edge alone", () => {
    expect(railFitMovesTop(300, 480, middle)).toBe(false);
    expect(railFitMovesTop(480, 500, middle)).toBe(false);
  });

  test("growing past it moves the top edge", () => {
    expect(railFitMovesTop(300, 560, middle)).toBe(true);
  });

  test("shrinking from past it back under it moves the top edge back", () => {
    expect(railFitMovesTop(560, 400, middle)).toBe(true);
  });

  test("shrinking below the rest gives height to the member below: the bottom edge alone", () => {
    expect(railFitMovesTop(300, 200, middle)).toBe(false);
  });

  test("the last member's every change is paid at its top", () => {
    const last = { rest: 300, below: 300, last: true };
    expect(railFitMovesTop(300, 360, last)).toBe(true);
    expect(railFitMovesTop(300, 240, last)).toBe(true);
    expect(railFitMovesTop(300, 300, last)).toBe(false);
  });
});
