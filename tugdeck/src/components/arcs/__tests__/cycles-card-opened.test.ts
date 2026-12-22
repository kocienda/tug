/**
 * cycles-card-opened.test.ts — which marks a full-size Cycles & Arcs card has
 * open: a press opens one alone, a Shift-press opens one beside the others,
 * what has to shut does so before anything opens, and a mark that has gone is
 * never left standing in the way.
 */

import { describe, expect, it } from "bun:test";

import {
  crowdedMarks,
  markClosing,
  markShut,
  NOTHING_OPENED,
  parseOpenedMarks,
  pressMark,
  settleOpened,
  wantMarks,
  type CyclesCardMark,
  type CyclesCardOpened,
} from "@/components/arcs/cycles-card-opened";

const one: CyclesCardMark = { cycle: "c1", key: "e1" };
const two: CyclesCardMark = { cycle: "c1", key: "e2" };
const three: CyclesCardMark = { cycle: "c1", key: "e3" };
const far: CyclesCardMark = { cycle: "c2", key: "e1" };

/** These marks open, with nothing on its way. */
const standing = (...marks: CyclesCardMark[]): CyclesCardOpened => ({ wanted: marks, drawn: marks });
const press = (state: CyclesCardOpened, mark: CyclesCardMark): CyclesCardOpened => pressMark(state, mark, false);
const shiftPress = (state: CyclesCardOpened, mark: CyclesCardMark): CyclesCardOpened => pressMark(state, mark, true);

describe("a press", () => {
  it("opens a mark at once when none is open, and shuts it on a second press", () => {
    const open = press(NOTHING_OPENED, one);
    expect(open).toEqual(standing(one));
    expect(markClosing(open, one)).toBe(false);
    const closing = press(open, { ...one });
    expect(closing).toEqual({ wanted: [], drawn: [one] });
    expect(markClosing(closing, one)).toBe(true);
    expect(markShut(closing, one)).toEqual(NOTHING_OPENED);
  });

  it("shuts the open mark before it opens another, on the same cycle or on another one", () => {
    for (const next of [two, far]) {
      const turning = press(standing(one), next);
      expect(turning).toEqual({ wanted: [next], drawn: [one] });
      expect(markClosing(turning, one)).toBe(true);
      expect(markShut(turning, one)).toEqual(standing(next));
    }
  });

  it("opens the last mark asked for when several are pressed while one shuts", () => {
    expect(markShut(press(press(standing(one), two), far), one)).toEqual(standing(far));
  });

  it("turns a mark back open when it is pressed again on its way shut", () => {
    expect(press(press(standing(one), one), one)).toEqual(standing(one));
  });

  it("shuts every open mark and opens its own once the last of them has shut", () => {
    const turning = press(standing(one, two), far);
    expect(turning).toEqual({ wanted: [far], drawn: [one, two] });
    const half = markShut(turning, one);
    expect(half).toEqual({ wanted: [far], drawn: [two] });
    expect(markShut(half, two)).toEqual(standing(far));
  });

  it("on one of several open marks shuts that one and leaves the rest", () => {
    const closing = press(standing(one, two, far), two);
    expect(closing).toEqual({ wanted: [one, far], drawn: [one, two, far] });
    expect([one, two, far].map((mark) => markClosing(closing, mark))).toEqual([false, true, false]);
    expect(markShut(closing, two)).toEqual(standing(one, far));
  });
});

describe("a Shift-press", () => {
  it("opens a mark at once beside the open ones, on this cycle and on another", () => {
    expect(shiftPress(standing(one), two)).toEqual(standing(one, two));
    expect(shiftPress(standing(one, two), far)).toEqual(standing(one, two, far));
    expect(shiftPress(NOTHING_OPENED, one)).toEqual(standing(one));
  });

  it("shuts an open mark and leaves the rest", () => {
    expect(shiftPress(standing(one, two), one)).toEqual({ wanted: [two], drawn: [one, two] });
  });

  it("waits for what is on its way shut", () => {
    const state = shiftPress(press(standing(one), two), three);
    expect(state).toEqual({ wanted: [two, three], drawn: [one] });
    expect(markShut(state, one)).toEqual(standing(two, three));
  });
});

describe("marks with no room beside each other", () => {
  it("shuts the ones that give way, and then opens the one that waited", () => {
    const crowded = crowdedMarks(shiftPress(standing(one, two), three), [one], [three]);
    expect(crowded).toEqual({ wanted: [two, three], drawn: [one, two] });
    expect(markShut(crowded, one)).toEqual(standing(two, three));
  });

  it("shuts one where none was waiting, as when the card is made narrower", () => {
    expect(crowdedMarks(standing(one, two), [one], [])).toEqual({ wanted: [two], drawn: [one, two] });
  });
});

describe("what the card draws and saves", () => {
  it("changes nothing when what is asked for is what is wanted", () => {
    const open = standing(one, two);
    expect(wantMarks(open, [{ ...one }, { ...two }])).toBe(open);
    expect(wantMarks(NOTHING_OPENED, [])).toBe(NOTHING_OPENED);
  });

  it("lets go of a mark that has gone, and keeps one whose cycle is not read yet", () => {
    const open = standing(one, far);
    expect(settleOpened(open, () => "gone")).toEqual(NOTHING_OPENED);
    expect(settleOpened(open, (mark) => (mark === one ? "gone" : "here"))).toEqual(standing(far));
    expect(settleOpened(open, () => "unread")).toBe(open);
    expect(settleOpened(open, () => "here")).toBe(open);
  });

  it("does not wait for a mark with no map to shut on", () => {
    const turning = press(standing(one), far);
    for (const gone of ["gone", "unread"] as const) {
      expect(settleOpened(turning, (mark) => (mark === one ? gone : "here"))).toEqual(standing(far));
    }
    expect(settleOpened(turning, () => "here")).toBe(turning);
  });

  it("reads back the saved marks, and nothing else", () => {
    expect(parseOpenedMarks(JSON.parse(JSON.stringify([one, far])))).toEqual([one, far]);
    for (const bad of [undefined, null, "e1", one, [null], [{ cycle: "c1" }], [{ cycle: 1, key: "e1" }]]) {
      expect(parseOpenedMarks(bad)).toEqual([]);
    }
  });
});
