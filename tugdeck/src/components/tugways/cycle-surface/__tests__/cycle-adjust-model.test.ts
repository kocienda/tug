/**
 * cycle-adjust-model — the height rule, the map's give, and the beat over a
 * fake clock.
 */

import { describe, expect, test } from "bun:test";

import {
  type AdjustClock,
  CYCLE_LIST_FLOOR_PX,
  CYCLE_MAP_FLOOR_PX,
  CycleAdjustBeat,
  cycleAdjustWant,
  cycleMapGive,
} from "@/components/tugways/cycle-surface/cycle-adjust-model";

describe("cycleAdjustWant", () => {
  test("nothing open, rows under the pin shorter than the list floor: the rest when it is enough", () => {
    expect(cycleAdjustWant({ all: 180, pinned: 100, span: 0, open: false, rest: 200, room: 600 })).toEqual({
      height: 200,
      whole: false,
    });
  });

  test("nothing open, a pin that leaves the rows too little: the pin plus the list floor", () => {
    const want = cycleAdjustWant({ all: 900, pinned: 120, span: 0, open: false, rest: 200, room: 600 });
    expect(want).toEqual({ height: 120 + CYCLE_LIST_FLOOR_PX, whole: false });
  });

  test("nothing open, the pin plus the floor capped at the room", () => {
    const want = cycleAdjustWant({ all: 900, pinned: 300, span: 0, open: false, rest: 200, room: 400 });
    expect(want).toEqual({ height: 400, whole: false });
  });

  test("nothing open after a change of view: everything the scroller holds", () => {
    const want = cycleAdjustWant({ all: 400, pinned: 100, span: 0, open: false, rest: 200, room: 900, content: 640 });
    expect(want).toEqual({ height: 640, whole: false });
  });

  test("nothing open after a change of view, more than the room: the room", () => {
    const want = cycleAdjustWant({ all: 400, pinned: 100, span: 0, open: false, rest: 200, room: 500, content: 640 });
    expect(want).toEqual({ height: 500, whole: false });
  });

  test("nothing open after a change of view to less than the rest: the rest", () => {
    const want = cycleAdjustWant({ all: 120, pinned: 100, span: 0, open: false, rest: 200, room: 900, content: 150 });
    expect(want).toEqual({ height: 200, whole: false });
  });

  test("open and everything fits: the whole content, nothing to scroll", () => {
    expect(cycleAdjustWant({ all: 520, pinned: 80, span: 300, open: true, rest: 200, room: 600 })).toEqual({
      height: 520,
      whole: true,
    });
  });

  test("open and everything fits in less than the rest: the rest", () => {
    expect(cycleAdjustWant({ all: 150, pinned: 80, span: 60, open: true, rest: 260, room: 600 })).toEqual({
      height: 260,
      whole: true,
    });
  });

  test("open and the content does not fit: the open rows under the pin", () => {
    expect(cycleAdjustWant({ all: 1200, pinned: 80, span: 300, open: true, rest: 200, room: 600 })).toEqual({
      height: 380,
      whole: false,
    });
  });

  test("open rows longer than the room: capped at the room", () => {
    expect(cycleAdjustWant({ all: 1200, pinned: 80, span: 900, open: true, rest: 200, room: 600 })).toEqual({
      height: 600,
      whole: false,
    });
  });
});

describe("cycleAdjustWant on a host that fits its content both ways", () => {
  test("nothing open: everything the scroller holds, below the rest when that is less", () => {
    expect(
      cycleAdjustWant({ all: 120, pinned: 100, span: 0, open: false, rest: 400, room: 900, content: 150, fit: true }),
    ).toEqual({ height: 150, whole: false });
  });

  test("nothing open: everything the scroller holds, above the rest, held to the room", () => {
    expect(
      cycleAdjustWant({ all: 400, pinned: 100, span: 0, open: false, rest: 200, room: 500, content: 640, fit: true }),
    ).toEqual({ height: 500, whole: false });
  });

  test("open and everything fits in less than the rest: the whole content, not the rest", () => {
    expect(cycleAdjustWant({ all: 150, pinned: 80, span: 60, open: true, rest: 260, room: 600, fit: true })).toEqual({
      height: 150,
      whole: true,
    });
  });

  test("open and the content does not fit: the open rows under the pin, below the rest when that is less", () => {
    expect(cycleAdjustWant({ all: 1200, pinned: 80, span: 100, open: true, rest: 400, room: 600, fit: true })).toEqual({
      height: 180,
      whole: false,
    });
  });

  test("a leading row with no rest kept: what holds from the row to the end", () => {
    expect(
      cycleAdjustWant({ all: 700, pinned: 120, span: 200, open: true, rest: 500, room: 900, below: 260, fit: true }),
    ).toEqual({ height: 380, whole: false });
  });
});

describe("cycleAdjustWant with a leading row", () => {
  test("stands at what holds from the open row to the end, below its rest", () => {
    expect(
      cycleAdjustWant({ all: 700, pinned: 0, span: 200, open: true, rest: 500, room: 900, below: 260 }),
    ).toEqual({ height: 260, whole: false });
  });

  test("keeps its rest as a floor when the host must", () => {
    expect(
      cycleAdjustWant({ all: 700, pinned: 120, span: 200, open: true, rest: 500, room: 900, below: 260, keepRest: true }),
    ).toEqual({ height: 500, whole: false });
  });

  test("is held to the room", () => {
    expect(
      cycleAdjustWant({ all: 1400, pinned: 0, span: 1100, open: true, rest: 300, room: 800, below: 1200 }),
    ).toEqual({ height: 800, whole: false });
  });

  test("gives back to the rest when nothing is open", () => {
    expect(
      cycleAdjustWant({ all: 300, pinned: 0, span: 0, open: false, rest: 300, room: 900, below: 0 }),
    ).toEqual({ height: 300, whole: false });
  });
});

describe("cycleMapGive", () => {
  test("nothing short gives nothing", () => {
    expect(cycleMapGive(0, 320)).toBe(0);
    expect(cycleMapGive(-40, 320)).toBe(0);
  });

  test("gives what is short when the map has it", () => {
    expect(cycleMapGive(100, 320)).toBe(100);
  });

  test("keeps a line of marks", () => {
    expect(cycleMapGive(500, 320)).toBe(320 - CYCLE_MAP_FLOOR_PX);
    expect(cycleMapGive(500, 320, 120)).toBe(200);
  });

  test("a map already at its floor or below gives nothing, never less", () => {
    expect(cycleMapGive(100, CYCLE_MAP_FLOOR_PX)).toBe(0);
    expect(cycleMapGive(100, 40)).toBe(0);
  });
});

/** A clock whose time and frames move only when the test says so. */
class FakeClock implements AdjustClock {
  now = 0;
  private next = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private frames: Array<() => void> = [];

  setTimeout(fn: () => void, ms: number): number {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.delete(id);
  }

  frame(fn: () => void): void {
    this.frames.push(fn);
  }

  /** Move time forward, firing every timer that falls due, in order. */
  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      let due: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of this.timers) {
        if (entry[1].at <= until && (due === null || entry[1].at < due[1].at)) due = entry;
      }
      if (due === null) break;
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
    }
    this.now = until;
  }

  /** Run the frames queued so far; frames they queue wait for the next call. */
  tick(): void {
    const frames = this.frames;
    this.frames = [];
    for (const fn of frames) fn();
  }
}

interface Rig {
  clock: FakeClock;
  beat: CycleAdjustBeat;
  log: string[];
  settles: () => number;
  setAwaiting: (v: boolean) => void;
  notify: () => void;
  listeners: () => number;
}

function rig(): Rig {
  const clock = new FakeClock();
  const log: string[] = [];
  let awaiting = false;
  const listeners = new Set<() => void>();
  const beat = new CycleAdjustBeat({
    clock,
    beatMs: () => 300,
    waitMs: 1000,
    awaiting: () => awaiting,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    apply: (change) => {
      log.push("apply");
      change();
    },
    settle: () => log.push("settle"),
  });
  return {
    clock,
    beat,
    log,
    settles: () => log.filter((l) => l === "settle").length,
    setAwaiting: (v) => {
      awaiting = v;
    },
    notify: () => {
      for (const fn of [...listeners]) fn();
    },
    listeners: () => listeners.size,
  };
}

describe("CycleAdjustBeat", () => {
  test("one press settles once, after the beat and a frame", () => {
    const r = rig();
    r.beat.press();
    r.clock.advance(299);
    r.clock.tick();
    expect(r.settles()).toBe(0);
    r.clock.advance(1);
    expect(r.settles()).toBe(0);
    r.clock.tick();
    expect(r.settles()).toBe(1);
    r.clock.advance(5000);
    r.clock.tick();
    expect(r.settles()).toBe(1);
  });

  test("a second press during the beat starts it again, and the run settles once", () => {
    const r = rig();
    r.beat.press();
    r.clock.advance(200);
    r.beat.press();
    r.clock.advance(200);
    r.clock.tick();
    expect(r.settles()).toBe(0);
    r.clock.advance(100);
    r.clock.tick();
    expect(r.settles()).toBe(1);
    r.clock.advance(1000);
    r.clock.tick();
    expect(r.settles()).toBe(1);
  });

  test("a press after the beat ended but before its frame is a new run, settled once", () => {
    const r = rig();
    r.beat.press();
    r.clock.advance(300);
    r.beat.press();
    r.clock.tick();
    expect(r.settles()).toBe(0);
    r.clock.advance(300);
    r.clock.tick();
    expect(r.settles()).toBe(1);
  });

  test("hold applies only the last change, before the settle", () => {
    const r = rig();
    r.beat.hold(() => r.log.push("first"));
    r.clock.advance(100);
    r.beat.hold(() => r.log.push("second"));
    r.clock.advance(300);
    expect(r.log).toEqual(["apply", "second"]);
    r.clock.tick();
    expect(r.log).toEqual(["apply", "second", "settle"]);
  });

  test("a press after a hold keeps the held change", () => {
    const r = rig();
    r.beat.hold(() => r.log.push("view"));
    r.clock.advance(100);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    expect(r.log).toEqual(["apply", "view", "settle"]);
  });

  test("an awaited record is waited on, and the settle comes on the frame after it arrives", () => {
    const r = rig();
    r.setAwaiting(true);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    expect(r.settles()).toBe(0);
    expect(r.listeners()).toBe(1);
    // A notify that leaves the row still waiting settles nothing.
    r.notify();
    r.clock.tick();
    expect(r.settles()).toBe(0);
    r.setAwaiting(false);
    r.notify();
    expect(r.settles()).toBe(0);
    r.clock.tick();
    expect(r.settles()).toBe(1);
    expect(r.listeners()).toBe(0);
    r.clock.advance(2000);
    expect(r.settles()).toBe(1);
  });

  test("a record that never arrives is waited on for waitMs and no longer", () => {
    const r = rig();
    r.setAwaiting(true);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    r.clock.advance(999);
    expect(r.settles()).toBe(0);
    r.clock.advance(1);
    expect(r.settles()).toBe(1);
    expect(r.listeners()).toBe(0);
    r.notify();
    r.clock.tick();
    expect(r.settles()).toBe(1);
  });

  test("a press during a wait drops the wait and starts the beat again", () => {
    const r = rig();
    r.setAwaiting(true);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    expect(r.listeners()).toBe(1);
    r.clock.advance(500);
    r.beat.press();
    expect(r.listeners()).toBe(0);
    r.setAwaiting(false);
    // The dropped wait's deadline passes and settles nothing.
    r.clock.advance(299);
    r.clock.tick();
    expect(r.settles()).toBe(0);
    r.clock.advance(1);
    r.clock.tick();
    expect(r.settles()).toBe(1);
  });

  test("cancel drops the pending beat and the held change, running nothing", () => {
    const r = rig();
    r.beat.hold(() => r.log.push("view"));
    r.clock.advance(100);
    r.beat.cancel();
    r.clock.advance(1000);
    r.clock.tick();
    expect(r.log).toEqual([]);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    expect(r.log).toEqual(["settle"]);
  });

  test("dispose stops a pending settle, after the beat and before its frame", () => {
    const r = rig();
    r.beat.press();
    r.clock.advance(300);
    r.beat.dispose();
    r.clock.tick();
    r.clock.advance(1000);
    r.clock.tick();
    expect(r.settles()).toBe(0);
  });

  test("dispose during a wait unsubscribes and settles nothing", () => {
    const r = rig();
    r.setAwaiting(true);
    r.beat.press();
    r.clock.advance(300);
    r.clock.tick();
    r.beat.dispose();
    expect(r.listeners()).toBe(0);
    r.clock.advance(2000);
    expect(r.settles()).toBe(0);
  });
});
