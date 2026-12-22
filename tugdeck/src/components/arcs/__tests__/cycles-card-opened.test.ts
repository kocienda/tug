/**
 * cycles-card-opened.test.ts — which mark a full-size Cycles & Arcs card has
 * open: one at a time, the open one shut before the next opens, and a mark
 * that has gone never left standing in the way.
 */

import { describe, expect, it } from "bun:test";

import {
  markClosing,
  markShut,
  NOTHING_OPENED,
  parseOpenedMark,
  pressMark,
  settleOpened,
  wantMark,
  type CyclesCardMark,
} from "@/components/arcs/cycles-card-opened";

const one: CyclesCardMark = { cycle: "c1", key: "e1" };
const two: CyclesCardMark = { cycle: "c1", key: "e2" };
const far: CyclesCardMark = { cycle: "c2", key: "e1" };

describe("cycles-card-opened", () => {
  it("opens a mark at once when none is open, and shuts it on a second press", () => {
    const open = pressMark(NOTHING_OPENED, one);
    expect(open).toEqual({ wanted: one, drawn: one });
    expect(markClosing(open)).toBe(false);
    const closing = pressMark(open, { ...one });
    expect(closing).toEqual({ wanted: null, drawn: one });
    expect(markClosing(closing)).toBe(true);
    expect(markShut(closing)).toEqual(NOTHING_OPENED);
  });

  it("shuts the open mark before it opens another, on the same cycle or on another one", () => {
    for (const next of [two, far]) {
      const turning = pressMark(pressMark(NOTHING_OPENED, one), next);
      expect(turning).toEqual({ wanted: next, drawn: one });
      expect(markClosing(turning)).toBe(true);
      expect(markShut(turning)).toEqual({ wanted: next, drawn: next });
    }
  });

  it("opens the last mark asked for when several are pressed while one shuts", () => {
    const state = pressMark(pressMark(pressMark(NOTHING_OPENED, one), two), far);
    expect(markShut(state)).toEqual({ wanted: far, drawn: far });
  });

  it("turns a mark back open when it is pressed again on its way shut", () => {
    const back = pressMark(pressMark(pressMark(NOTHING_OPENED, one), one), one);
    expect(back).toEqual({ wanted: one, drawn: one });
  });

  it("changes nothing when what is asked for is what is wanted", () => {
    const open = wantMark(NOTHING_OPENED, one);
    expect(wantMark(open, { ...one })).toBe(open);
    expect(wantMark(NOTHING_OPENED, null)).toBe(NOTHING_OPENED);
  });

  it("lets go of a mark that has gone, and keeps one whose cycle is not read yet", () => {
    const open = pressMark(NOTHING_OPENED, one);
    expect(settleOpened(open, () => "gone")).toEqual(NOTHING_OPENED);
    expect(settleOpened(open, () => "unread")).toBe(open);
    expect(settleOpened(open, () => "here")).toBe(open);
  });

  it("does not wait for a mark with no map to shut on", () => {
    const turning = pressMark(pressMark(NOTHING_OPENED, one), far);
    for (const standing of ["gone", "unread"] as const) {
      expect(settleOpened(turning, (m) => (m === one ? standing : "here"))).toEqual({ wanted: far, drawn: far });
    }
    expect(settleOpened(turning, () => "here")).toBe(turning);
  });

  it("reads back a saved mark, and nothing else", () => {
    expect(parseOpenedMark(JSON.parse(JSON.stringify(one)))).toEqual(one);
    for (const bad of [undefined, null, "e1", { cycle: "c1" }, { cycle: 1, key: "e1" }]) {
      expect(parseOpenedMark(bad)).toBeNull();
    }
  });
});
