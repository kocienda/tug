/**
 * cycle-adjust — click, then adjust, on the page: one module that measures a
 * cycle's surface after a press and asks its host for the height that shows
 * what the press opened.
 *
 * The rule and the beat are pure and live in `cycle-adjust-model`. This half
 * reads the surface the press named, squeezes the wrapped map when even the
 * host's room is not enough, and hands the host one height. It never knows
 * which host it is serving: a host is four functions (`CycleAdjustHost`), its
 * scroller, where the subject starts in it, its chrome, rest and room, and how
 * it grants a height. The Session card's cycle shade and the Cycles & Arcs
 * card each supply their own.
 *
 * Laws: [L03] the beat is made and disposed in `useLayoutEffect`, [L06] every
 *       height is a DOM write, the map's squeeze and the move's duration
 *       included, [L07] the host, the options and the subject are read through
 *       refs, so the port is stable, [L22] the wait for a record listens to
 *       `arcReadStore` directly, [L27] the beat's timers and the store
 *       listener are released on cancel and unmount
 *
 * @module components/tugways/cycle-surface/cycle-adjust
 */

import { useLayoutEffect, useMemo, useRef } from "react";

import {
  CYCLE_ADJUST_BEAT_MS,
  CYCLE_ADJUST_MOVE_MS,
  CYCLE_ADJUST_RECORD_WAIT_MS,
  CycleAdjustBeat,
  cycleAdjustWant,
  cycleFitHeight,
  cycleFitScroll,
  CYCLE_MAP_COMPACT_FLOOR_PX,
  CYCLE_MAP_FLOOR_PX,
  cycleMapGive,
} from "@/components/tugways/cycle-surface/cycle-adjust-model";
import { arcReadStore } from "@/lib/arc-read-store";
import { flushSync } from "@/lib/gesture-scope";
import { layoutPxOf } from "@/lib/page-zoom-store";
import { getTugTiming } from "@/lib/scale-timing";

/** What a host gives the module. Every number is in the host's layout px. */
export interface CycleAdjustHost {
  /** The element the subject's rows scroll in. */
  scroller(surface: HTMLElement): HTMLElement | null;
  /** Where the subject starts in the scroller's content: the shade's is 0. */
  subjectTop(surface: HTMLElement, scroller: HTMLElement): number;
  /**
   * The host's chrome (its height less the scroller's, read with the map at
   * its own height), its height at rest, and the most it can stand at. Null:
   * nothing adjusts.
   */
  spans(surface: HTMLElement, scroller: HTMLElement): { chrome: number; rest: number; room: number } | null;
  /** Stand at `height` (null: back to rest), moving over `moveMs` (0: at once). */
  grant(height: number | null, moveMs: number): void;
  /**
   * Whether an open row leads: a press that opens a row brings it to the
   * scroller's top, with nothing above it showing. A host that `fits` never
   * leads.
   */
  leads?: boolean;
  /**
   * Whether every press fits the host to its content: the settle stands it
   * at everything its scroller holds when it has the room, below its rest
   * when that is less, and at all its room when it has not, and then scrolls
   * as little as brings what the press opened into view
   * (`cycleFitHeight`, `cycleFitScroll`). The height a press freed goes to
   * the host's neighbours.
   */
  fits?: boolean;
}

/** What a surface and its host call. Stable for the life of the hook. */
export interface CycleAdjustPort {
  /** A press on `surface` changed what is open: (re)start the beat with it as the subject. */
  press(surface: HTMLElement | null): void;
  /**
   * Run `change` at the beat's end, and press. A later hold in the same
   * `slot` takes the earlier one's place, and holds in different slots all
   * run, in the order they were last held: one card draws several cycles
   * through one port, and a pick in one must not drop a pick in another, nor
   * a fold's. Absent, the slot is the surface.
   *
   * `timing` gives this run its own beat and move, unscaled, in place of the
   * host's: a page turn holds with no beat and a short move. A later press
   * with none puts the host's back.
   */
  hold(surface: HTMLElement | null, change: () => void, slot?: unknown, timing?: CycleAdjustTiming): void;
  /** Drop a pending beat and any wait, applying what was held and moving nothing. */
  cancel(): void;
  /** Cancel, lift the map's squeeze, and put the host back at rest at once. */
  reset(): void;
}

export interface CycleAdjustOptions {
  /** The beat, unscaled. Absent: `CYCLE_ADJUST_BEAT_MS`. */
  beatMs?: number;
  /** The move, unscaled. Absent: `CYCLE_ADJUST_MOVE_MS`. */
  moveMs?: number;
}

/** One run's beat and move, unscaled, in place of the host's. */
export type CycleAdjustTiming = CycleAdjustOptions;

const OPEN_ROWS = '[data-slot="cycle-surface-asset"][data-open]';
const AWAITING_ROW = '[data-slot="cycle-surface-asset"][data-open][data-awaiting]';
const MAP = '[data-slot="tug-cycle-map"]';
const PIN = '[data-slot="cycle-surface-pin"]';

/**
 * Marks the subject while a beat or a wait for its record is pending, from the
 * press to the settle. Nothing in the product reads it; a test waits on it.
 */
const PENDING = "cycleAdjustPending";

/** The custom property a host's height transition and the map's squeeze read. */
export const CYCLE_ADJUST_MOVE_PROPERTY = "--tugx-cycle-adjust-move";

/**
 * Take `short` px from the wrapped map under `surface`, down to one line of
 * marks, and keep its chosen mark in view. With nothing short it takes its
 * height back. Returns what it gave.
 */
export function squeezeMap(surface: HTMLElement, short: number): number {
  const map = surface.querySelector<HTMLElement>(MAP);
  if (map === null) return 0;
  if (short <= 0) {
    map.style.maxBlockSize = "";
    delete map.dataset.cycleOwn;
    return 0;
  }
  // The height it has by its own rule, read with the last squeeze lifted and
  // the transition off, then put back so the squeeze moves from where it is.
  const held = map.style.maxBlockSize;
  map.style.transition = "none";
  map.style.maxBlockSize = "";
  const own = map.offsetHeight;
  map.style.maxBlockSize = held === "" ? `${own}px` : held;
  void map.offsetHeight;
  map.style.transition = "";
  const give = cycleMapGive(short, own, map.dataset.size === "compact" ? CYCLE_MAP_COMPACT_FLOOR_PX : CYCLE_MAP_FLOOR_PX);
  map.style.maxBlockSize = `${own - give}px`;
  map.dataset.cycleOwn = String(own);
  const mark = map.querySelector<HTMLElement>("[data-chosen]");
  if (mark !== null && give > 0) {
    const at = layoutPxOf(mark.getBoundingClientRect().top - map.getBoundingClientRect().top) + map.scrollTop;
    map.scrollTo({ top: Math.max(0, at - (own - give - mark.offsetHeight) / 2), behavior: "smooth" });
  }
  return give;
}

/**
 * How much the map under `surface` stands below its own height now: 0 when
 * it is not squeezed. A host whose map stands in its chrome adds this back,
 * so its chrome reads as if the map were at its own height.
 */
export function mapSqueezeOf(surface: HTMLElement): number {
  const map = surface.querySelector<HTMLElement>(MAP);
  const own = map?.dataset.cycleOwn;
  if (map == null || own === undefined) return 0;
  return Math.max(0, Number(own) - map.offsetHeight);
}

/** What a settle reads off the subject, in layout px. */
export interface CycleSubjectMeasure {
  /** Whether any row is open. */
  open: boolean;
  /** The open rows' span, top of the first to bottom of the last. */
  span: number;
  /** The first open row's top in the scroller's content; 0 with none open. */
  firstOpenTop: number;
  /** The pin's height: the header, and the map or the strip. */
  pin: number;
  /** The subject's height in its scroller. */
  all: number;
  /** From the first open row's top to the end of the scroller's content; 0 with none open. */
  below: number;
}

/**
 * Measure the subject. When the scroller is inside the surface (the shade's
 * list) the subject's height is what the list holds; when the surface is
 * inside the scroller (the card) it is the surface's own height.
 */
export function measureSubject(surface: HTMLElement, scroller: HTMLElement): CycleSubjectMeasure {
  const rows = [...surface.querySelectorAll<HTMLElement>(OPEN_ROWS)];
  const scrollerTop = scroller.getBoundingClientRect().top;
  let span = 0;
  let firstOpenTop = 0;
  if (rows.length > 0) {
    const first = rows[0]!.getBoundingClientRect();
    const last = rows[rows.length - 1]!.getBoundingClientRect();
    span = Math.ceil(layoutPxOf(last.bottom - first.top));
    firstOpenTop = layoutPxOf(first.top - scrollerTop) + scroller.scrollTop;
  }
  const pin = surface.querySelector<HTMLElement>(PIN)?.offsetHeight ?? 0;
  let all: number;
  let below = 0;
  if (surface !== scroller && surface.contains(scroller)) {
    const first = scroller.firstElementChild;
    const last = scroller.lastElementChild;
    all =
      first === null || last === null
        ? 0
        : Math.ceil(layoutPxOf(last.getBoundingClientRect().bottom - first.getBoundingClientRect().top));
    if (rows.length > 0 && last !== null) {
      const end = Number.parseFloat(getComputedStyle(scroller).paddingBlockEnd) || 0;
      below = Math.ceil(layoutPxOf(last.getBoundingClientRect().bottom - rows[0]!.getBoundingClientRect().top) + end);
    }
  } else {
    all = surface.offsetHeight;
    if (rows.length > 0) {
      below = Math.ceil(layoutPxOf(surface.getBoundingClientRect().bottom - rows[0]!.getBoundingClientRect().top));
    }
  }
  return { open: rows.length > 0, span, firstOpenTop, pin, all, below };
}

/** The follow a leading row's scroll has running, per scroller. */
const follows = new WeakMap<HTMLElement, ResizeObserver>();

/** Where `scroller`'s content ends: everything it holds, its end padding included. */
function contentEnd(scroller: HTMLElement): number {
  const last = scroller.lastElementChild;
  const base = Number.parseFloat(getComputedStyle(scroller).paddingBlockEnd) || 0;
  if (last === null) return base;
  return layoutPxOf(last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top) + scroller.scrollTop + base;
}

/**
 * Bring a leading row to the scroller's top. When the scroller is still too
 * tall to scroll that far, it is shrinking to the height that lets it, so
 * the scroll follows the height frame by frame until it gets there.
 */
function leadTo(scroller: HTMLElement, top: number, height: number): void {
  follows.get(scroller)?.disconnect();
  follows.delete(scroller);
  scroller.scrollTo({ top, behavior: "smooth" });
  if (top <= scroller.scrollHeight - scroller.clientHeight + 0.5) return;
  const follow = new ResizeObserver(() => {
    scroller.scrollTop = Math.min(top, scroller.scrollHeight - scroller.clientHeight);
    if (Math.abs(scroller.clientHeight - height) < 1 || !scroller.isConnected) {
      follow.disconnect();
      follows.delete(scroller);
    }
  });
  follows.set(scroller, follow);
  follow.observe(scroller);
}

/**
 * Settle a host that fits its content: stand it at everything its scroller
 * holds, or at all its room when that is less, and scroll as little as
 * brings what the press opened into view. What was opened is the subject's
 * open rows, which must clear the subject's pin when it holds the scroller's
 * top; with none open it is the subject itself.
 */
function settleFitted(
  surface: HTMLElement,
  scroller: HTMLElement,
  host: CycleAdjustHost,
  spans: { chrome: number; rest: number; room: number },
  moveMs: number,
): void {
  surface.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
  squeezeMap(surface, 0);
  const m = measureSubject(surface, scroller);
  const content = Math.ceil(contentEnd(scroller));
  const height = cycleFitHeight(content, spans.room - spans.chrome);
  // Its rest exactly hands the host back its rest.
  if (!m.open && Math.abs(height + spans.chrome - spans.rest) <= 0.5) host.grant(null, moveMs);
  else host.grant(height + spans.chrome, moveMs);
  const pinEl = surface.querySelector<HTMLElement>(PIN);
  const subjectTop = host.subjectTop(surface, scroller);
  const to = cycleFitScroll({
    at: scroller.scrollTop,
    content,
    height,
    top: m.open ? m.firstOpenTop : subjectTop,
    bottom: m.open ? m.firstOpenTop + m.span : subjectTop + surface.offsetHeight,
    inset: m.open && pinEl !== null && scroller.contains(pinEl) ? m.pin : 0,
  });
  if (Math.abs(to - scroller.scrollTop) > 0.5) scroller.scrollTo({ top: to, behavior: "smooth" });
}

/**
 * Measure the subject and grant its host one height. The map's give goes
 * where the pin is: on a host whose pin stands inside the scroller the give
 * leaves the subject, and on one whose pin stands above it the give leaves
 * the chrome, so the scroller gains it with no change to the host.
 */
function settleSubject(surface: HTMLElement, host: CycleAdjustHost, moveMs: number): void {
  if (!surface.isConnected) return;
  const scroller = host.scroller(surface);
  if (scroller === null) return;
  const spans = host.spans(surface, scroller);
  if (spans === null) return;
  if (host.fits === true) {
    settleFitted(surface, scroller, host, spans, moveMs);
    return;
  }
  const m = measureSubject(surface, scroller);
  let chrome = spans.chrome;
  const rest = spans.rest - chrome;
  const room = spans.room - chrome;
  // Whether the pin stands inside the scroller (where it is sticky and the
  // rows pass under it) or above it (the shade's list). Read from the pin,
  // never the map.
  const pinEl = surface.querySelector<HTMLElement>(PIN);
  const inside = pinEl !== null && scroller.contains(pinEl);
  const pinned = inside ? m.pin : 0;
  // A row leads only where the pin stands above the scroller.
  const lead = host.leads === true && m.open && !inside;
  // A leading row keeps the air the scroller has at its top, so a mark that
  // reaches past the row's own box is drawn whole there.
  const air = lead ? Number.parseFloat(getComputedStyle(scroller).paddingBlockStart) || 0 : 0;
  surface.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
  const give = squeezeMap(surface, m.open ? pinned + m.span - room : 0);
  const want = inside
    ? cycleAdjustWant({
        all: m.all - give,
        pinned: pinned - give,
        span: m.span,
        open: m.open,
        rest,
        room,
      })
    : (() => {
        chrome -= give;
        return cycleAdjustWant({
          all: m.all,
          pinned: 0,
          span: m.span,
          open: m.open,
          rest: rest + give,
          room: room + give,
          ...(lead ? { below: m.below + air } : {}),
        });
      })();
  // Nothing open at the rest hands the host back its rest.
  if (!m.open && want.height + chrome <= spans.rest + 0.5) host.grant(null, moveMs);
  else host.grant(want.height + chrome, moveMs);
  if (lead) {
    leadTo(scroller, Math.max(0, m.firstOpenTop - air), want.height);
    return;
  }
  const subjectTop = host.subjectTop(surface, scroller);
  // Where the first open row will stand once the map has given its height:
  // inside the scroller the squeeze lifts it by the give, as it lowers the
  // pin by the same, so the row comes to rest just under the pin.
  const top =
    want.whole || !m.open ? subjectTop : m.firstOpenTop - (inside ? give : 0) - (pinned - give);
  scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

/**
 * Click, then adjust, for one host. Returns a stable port: a surface calls
 * `press` from the commit that changed what is open, a host routes a choice
 * of its own (a fold) through `hold`, and the host's own gestures call `cancel` or
 * `reset`. One port serves every surface its host draws; the subject is the
 * surface last named.
 */
export function useCycleAdjust(host: CycleAdjustHost, opts?: CycleAdjustOptions): CycleAdjustPort {
  const hostRef = useRef(host);
  const optsRef = useRef(opts);
  const subjectRef = useRef<HTMLElement | null>(null);
  const beatRef = useRef<CycleAdjustBeat | null>(null);
  const heldRef = useRef(new Map<unknown, () => void>());
  // The move of the run in progress, when its hold gave one.
  const runMoveRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    hostRef.current = host;
    optsRef.current = opts;
  });
  const moveMs = (): number => (runMoveRef.current ?? optsRef.current?.moveMs ?? CYCLE_ADJUST_MOVE_MS) * getTugTiming();
  const port = useMemo<CycleAdjustPort>(() => {
    const name = (surface: HTMLElement | null): void => {
      if (surface === null) return;
      if (subjectRef.current !== surface) delete subjectRef.current?.dataset[PENDING];
      subjectRef.current = surface;
    };
    const pending = (): void => {
      if (subjectRef.current !== null && beatRef.current !== null) subjectRef.current.dataset[PENDING] = "true";
    };
    const cancel = (): void => {
      beatRef.current?.cancel();
      // A held change is what the user picked, so a cancelled beat still
      // applies it: only the host's movement is given up.
      const changes = [...heldRef.current.values()];
      heldRef.current.clear();
      for (const each of changes) each();
      delete subjectRef.current?.dataset[PENDING];
    };
    return {
      press: (surface) => {
        name(surface);
        pending();
        runMoveRef.current = null;
        beatRef.current?.press();
      },
      hold: (surface, change, slot, timing) => {
        name(surface);
        if (beatRef.current === null) {
          change();
          return;
        }
        pending();
        runMoveRef.current = timing?.moveMs ?? null;
        const held = heldRef.current;
        const key = slot ?? surface;
        held.delete(key);
        held.set(key, change);
        beatRef.current.hold(
          () => {
            const changes = [...held.values()];
            held.clear();
            for (const each of changes) each();
          },
          timing?.beatMs !== undefined ? timing.beatMs * getTugTiming() : undefined,
        );
      },
      cancel,
      reset: () => {
        cancel();
        const subject = subjectRef.current;
        if (subject !== null) {
          squeezeMap(subject, 0);
        }
        hostRef.current.grant(null, 0);
      },
    };
    // The port reads everything through refs, so it is made once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const beat = new CycleAdjustBeat({
      clock: {
        setTimeout: (fn, ms) => window.setTimeout(fn, ms),
        clearTimeout: (id) => window.clearTimeout(id),
        frame: (fn) => void requestAnimationFrame(() => fn()),
      },
      beatMs: () => (optsRef.current?.beatMs ?? CYCLE_ADJUST_BEAT_MS) * getTugTiming(),
      waitMs: CYCLE_ADJUST_RECORD_WAIT_MS,
      awaiting: () => subjectRef.current?.querySelector(AWAITING_ROW) != null,
      subscribe: (fn) => arcReadStore.subscribe(fn),
      apply: (change) => void flushSync(change),
      settle: () => {
        const subject = subjectRef.current;
        if (subject === null) return;
        delete subject.dataset[PENDING];
        settleSubject(subject, hostRef.current, moveMs());
        runMoveRef.current = null;
      },
    });
    beatRef.current = beat;
    return () => {
      port.reset();
      beat.dispose();
      beatRef.current = null;
    };
    // Made once; the options and the host are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return port;
}
