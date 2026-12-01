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
   * scroller's top, under the pin, with nothing above it showing. A host
   * whose scroller holds the surface keeps its rest, and its scroller is
   * given room at its end when it is too short to scroll that far.
   */
  leads?: boolean;
  /**
   * Whether every press fits the host to its content, both ways: the rest is
   * no floor. With no row open the settle stands the host at everything its
   * scroller holds, up to its room, below its rest when that is less; with a
   * row open it stands at what that row needs, smaller than the rest alike,
   * and a leading row is given no room at the scroller's end to make up a
   * rest. The height a press freed goes to the host's neighbours.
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
   */
  hold(surface: HTMLElement | null, change: () => void, slot?: unknown): void;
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

/**
 * Give `scroller` `px` of room after its content, so a leading row can be
 * scrolled to its top when what follows the row is shorter than the
 * scroller; 0 takes the room back. The room is padding added to the
 * scroller's own, which is read before the first room is given.
 */
export function setLeadRoom(scroller: HTMLElement, px: number): void {
  const given = scroller.dataset.cycleLeadBase !== undefined;
  if (px <= 0) {
    if (!given) return;
    scroller.style.paddingBlockEnd = "";
    delete scroller.dataset.cycleLeadBase;
    return;
  }
  const base = given
    ? Number(scroller.dataset.cycleLeadBase)
    : Number.parseFloat(getComputedStyle(scroller).paddingBlockEnd) || 0;
  scroller.dataset.cycleLeadBase = String(base);
  scroller.style.paddingBlockEnd = `${base + px}px`;
}

/** Where `scroller`'s content ends, without any room a leading row was given. */
function contentEnd(scroller: HTMLElement): number {
  const last = scroller.lastElementChild;
  const base = scroller.dataset.cycleLeadBase !== undefined
    ? Number(scroller.dataset.cycleLeadBase)
    : Number.parseFloat(getComputedStyle(scroller).paddingBlockEnd) || 0;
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
  const m = measureSubject(surface, scroller);
  let chrome = spans.chrome;
  const rest = spans.rest - chrome;
  const room = spans.room - chrome;
  // Whether the pin stands inside the scroller (the card, where it is sticky
  // and the rows pass under it) or above it (the shade's list). Read from
  // the pin, never the map: the card draws no map, and a rail surface read
  // as the shade's leads its row to under the pin and asks for a height
  // below its rest.
  const pinEl = surface.querySelector<HTMLElement>(PIN);
  const inside = pinEl !== null && scroller.contains(pinEl);
  const pinned = inside ? m.pin : 0;
  const lead = host.leads === true && m.open;
  const fit = host.fits === true;
  surface.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
  const give = squeezeMap(surface, m.open ? pinned + m.span - room : 0);
  // On a host that fits, with no row open: everything the scroller holds,
  // read once the map has its own height back and any lead room is lifted.
  if (fit && !m.open) setLeadRoom(scroller, 0);
  const content = fit && !m.open ? { content: Math.ceil(contentEnd(scroller)) } : {};
  const want = inside
    ? cycleAdjustWant({
        all: m.all - give,
        pinned: pinned - give,
        span: m.span,
        open: m.open,
        rest,
        room,
        fit,
        ...(lead ? { below: m.below, keepRest: !fit } : {}),
        ...content,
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
          fit,
          ...(lead ? { below: m.below } : {}),
          ...content,
        });
      })();
  // Nothing open at the rest hands the host back its rest. A host that fits
  // stands below its rest by asking for it, so only its rest exactly is a
  // hand-back.
  const atRest = fit
    ? Math.abs(want.height + chrome - spans.rest) <= 0.5
    : want.height + chrome <= spans.rest + 0.5;
  if (!m.open && atRest) host.grant(null, moveMs);
  else host.grant(want.height + chrome, moveMs);
  if (lead && !inside) {
    leadTo(scroller, m.firstOpenTop, want.height);
    return;
  }
  if (lead) {
    // Under the pin, which holds the scroller's top while the rows pass
    // under it. When what follows the row is too short for the scroller to
    // reach it, the scroller is given the room it lacks at its end. A
    // scroller standing taller than the height it is moving to (a card an
    // earlier press fitted larger) cannot scroll that far yet, so the scroll
    // follows the height down.
    const top = Math.max(0, m.firstOpenTop - pinned);
    setLeadRoom(scroller, Math.ceil(top + want.height - contentEnd(scroller)));
    leadTo(scroller, top, want.height);
    return;
  }
  setLeadRoom(scroller, 0);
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
  useLayoutEffect(() => {
    hostRef.current = host;
    optsRef.current = opts;
  });
  const moveMs = (): number => (optsRef.current?.moveMs ?? CYCLE_ADJUST_MOVE_MS) * getTugTiming();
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
        beatRef.current?.press();
      },
      hold: (surface, change, slot) => {
        name(surface);
        if (beatRef.current === null) {
          change();
          return;
        }
        pending();
        const held = heldRef.current;
        const key = slot ?? surface;
        held.delete(key);
        held.set(key, change);
        beatRef.current.hold(() => {
          const changes = [...held.values()];
          held.clear();
          for (const each of changes) each();
        });
      },
      cancel,
      reset: () => {
        cancel();
        const subject = subjectRef.current;
        if (subject !== null) {
          squeezeMap(subject, 0);
          const scroller = hostRef.current.scroller(subject);
          if (scroller !== null) setLeadRoom(scroller, 0);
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
