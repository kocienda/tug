/**
 * cycle-adjust-model — click, then adjust, as pure code.
 *
 * A press on a cycle's map, strip or rows often opens more than the host it
 * stands in has room for. The rule: the host holds still for one beat after
 * the press, so the control stays under the pointer that pressed it, and then
 * makes one movement to the height that shows what the press opened. A press
 * during the beat starts the beat again, so a run of presses ends in one
 * movement. Closing what was open gives the height back after the same beat.
 *
 * This module holds the numbers and the decisions: the height a host's
 * scroller wants (`cycleAdjustWant`), what the wrapped map gives when even
 * that does not fit (`cycleMapGive`), the two durations, and the beat's
 * state machine (`CycleAdjustBeat`) over an injected clock. It reads no
 * element and writes none: every write is deferred to the caller's `apply`
 * and `settle`, so appearance stays in the DOM [L06] and this file needs no
 * page to be tested.
 */

/** How long a host holds still after a press, in ms, before `--tug-timing`. */
export const CYCLE_ADJUST_BEAT_MS = 300;
/** How long the one movement takes, in ms, before `--tug-timing`. */
export const CYCLE_ADJUST_MOVE_MS = 350;
/** The longest the movement waits, after the beat, for an open row's record. */
export const CYCLE_ADJUST_RECORD_WAIT_MS = 1000;
/** The least of its rows a host shows when none is open, if it has that much. */
export const CYCLE_LIST_FLOOR_PX = 150;
/** The least the wrapped map keeps when it gives height away: one line of marks, at the full size. */
export const CYCLE_MAP_FLOOR_PX = 96;
/** The same least at the compact size, in the same proportion to its row. */
export const CYCLE_MAP_COMPACT_FLOOR_PX = 64;
/** The least of the transcript the Session card's cycle shade leaves showing. */
export const CYCLE_SHADE_TRANSCRIPT_FLOOR_PX = 72;

/** What the height rule reads, all in the scroller's px. */
export interface CycleAdjustInputs {
  /** The subject's height in its scroller, already less any map give. */
  all: number;
  /** Height pinned over the rows inside the scroller (the rail's pin; the shade's is 0). */
  pinned: number;
  /** The open rows' span, top of the first to bottom of the last; 0 when none is open. */
  span: number;
  /** Whether any row is open. */
  open: boolean;
  /** The scroller's height at the host's rest. */
  rest: number;
  /** The most scroller height the host can give. */
  room: number;
  /**
   * The subject from the first open row's top to its end, for a host whose
   * open row leads: the scroller then stands at this, so the row can come to
   * its top. Absent, the open rows are shown wherever they fall.
   */
  below?: number;
  /**
   * Whether a leading row still keeps the rest as its floor: a host that
   * cannot stand below its rest (a rail member, whose rest is the hand's
   * division) makes room at its scroller's end instead.
   */
  keepRest?: boolean;
  /**
   * Everything the scroller holds, for a settle on a host that fits its
   * content: with no row open the host then stands at it, up to its room.
   * Absent, a host with no row open keeps its rest.
   */
  content?: number;
  /**
   * Whether the host fits its content both ways: its rest is no floor, so a
   * press that closes something stands it at what it then shows, below its
   * rest when that is less, and with no row open it stands at `content`.
   */
  fit?: boolean;
}

export interface CycleAdjustWant {
  /** The height the scroller should have. */
  height: number;
  /** Whether that height shows everything, so nothing is left to scroll. */
  whole: boolean;
}

/**
 * The height a scroller wants after a press. With no row open it is the
 * height at rest, or more when what is pinned to its top would otherwise
 * leave its rows less than `CYCLE_LIST_FLOOR_PX`, or more again for the
 * `content` it is given, up to the room. With one open it is
 * everything the scroller holds, when that fits in the room there is;
 * otherwise the open rows alone, under whatever is pinned, up to the room.
 * Never less than the rest, unless the host `fit`s: then the height is what
 * the scroller shows, smaller or larger than the rest alike. A host whose
 * open row leads stands at what holds from that row to the end, so the row
 * comes to the top, below its rest when that is less: the rest comes back
 * when the row closes.
 */
export function cycleAdjustWant(i: CycleAdjustInputs): CycleAdjustWant {
  const floor = i.fit === true ? 0 : i.rest;
  if (!i.open) {
    if (i.fit === true && i.content !== undefined) return { height: Math.min(i.room, i.content), whole: false };
    const least = i.pinned + Math.min(i.all - i.pinned, CYCLE_LIST_FLOOR_PX);
    return { height: Math.min(i.room, Math.max(i.rest, least, i.content ?? 0)), whole: false };
  }
  if (i.below !== undefined) {
    const leadFloor = i.keepRest === true ? i.rest : 0;
    return { height: Math.min(i.room, Math.max(leadFloor, i.pinned + i.below)), whole: false };
  }
  if (i.all <= i.room) return { height: Math.max(floor, i.all), whole: true };
  return { height: Math.min(i.room, Math.max(floor, i.pinned + i.span)), whole: false };
}

/**
 * What the wrapped map gives when the open rows are `short` px short of the
 * room: as much as they lack, down to `floor` of its `own` height, so it keeps
 * a line of marks. Nothing short, nothing given; never negative.
 */
export function cycleMapGive(short: number, own: number, floor: number = CYCLE_MAP_FLOOR_PX): number {
  if (short <= 0) return 0;
  return Math.max(0, Math.min(short, own - floor));
}

/** The clock the beat runs on: the window's in production, a fake in tests. */
export interface AdjustClock {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  /** Run `fn` on the next frame. */
  frame(fn: () => void): void;
}

export interface CycleAdjustBeatOptions {
  clock: AdjustClock;
  /** The beat's length, read at each press so a change of `--tug-timing` reaches the next. */
  beatMs: () => number;
  /** The longest the movement waits for an open row's record after the beat. */
  waitMs: number;
  /** Whether the subject has an open row whose record has not arrived. */
  awaiting: () => boolean;
  /** Listen for records arriving; returns the unsubscribe. */
  subscribe: (fn: () => void) => () => void;
  /** Run a held change so it reaches the page before the next frame's measure. */
  apply: (change: () => void) => void;
  /** Measure the subject and grant its host a height. */
  settle: () => void;
}

/**
 * The beat. `press()` starts it, or starts it again. `hold(change)` keeps a
 * change (the last one held wins) to run when the beat ends, and presses. At
 * the beat's end the held change is applied, and on the next frame, once
 * nothing open is still waiting on its record, `settle()` runs: at most once
 * per run of presses. A record that never arrives is waited on for `waitMs`
 * and no longer, so a slow answer never holds the host still for good.
 */
export class CycleAdjustBeat {
  private readonly o: CycleAdjustBeatOptions;
  private beatTimer: number | null = null;
  private waitTimer: number | null = null;
  private unsubscribe: (() => void) | null = null;
  private held: (() => void) | null = null;
  /** The run of presses a frame callback belongs to; a later press makes it stale. */
  private run = 0;

  constructor(o: CycleAdjustBeatOptions) {
    this.o = o;
  }

  /** (Re)start the beat, dropping a wait in progress. */
  press(): void {
    this.stop();
    const run = this.run;
    this.beatTimer = this.o.clock.setTimeout(() => this.end(run), this.o.beatMs());
  }

  /** Keep `change` to run at the beat's end, in place of any held before, and press. */
  hold(change: () => void): void {
    this.held = change;
    this.press();
  }

  /** Drop the pending beat, any wait and any held change, running nothing. */
  cancel(): void {
    this.stop();
    this.held = null;
  }

  dispose(): void {
    this.cancel();
  }

  /** End the current run's timers and listener, and make its frames stale. */
  private stop(): void {
    this.run += 1;
    if (this.beatTimer !== null) this.o.clock.clearTimeout(this.beatTimer);
    this.beatTimer = null;
    this.stopWait();
  }

  private stopWait(): void {
    if (this.waitTimer !== null) this.o.clock.clearTimeout(this.waitTimer);
    this.waitTimer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private end(run: number): void {
    if (run !== this.run) return;
    this.beatTimer = null;
    const change = this.held;
    this.held = null;
    if (change !== null) this.o.apply(change);
    this.o.clock.frame(() => this.check(run));
  }

  private check(run: number): void {
    if (run !== this.run) return;
    if (!this.o.awaiting()) {
      this.finish(run);
      return;
    }
    this.unsubscribe = this.o.subscribe(() => {
      this.o.clock.frame(() => {
        if (run === this.run && !this.o.awaiting()) this.finish(run);
      });
    });
    this.waitTimer = this.o.clock.setTimeout(() => this.finish(run), this.o.waitMs);
  }

  private finish(run: number): void {
    if (run !== this.run) return;
    this.stopWait();
    // The run is over: a frame or a timer still queued for it finds it stale.
    this.run += 1;
    this.o.settle();
  }
}
