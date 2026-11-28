/**
 * spike-click-then-adjust.tsx — click, then adjust, tried out on the two
 * hosts of the cycle surface.
 *
 * The standing rule is that a control never moves out from under the pointer
 * that pressed it. A press on the cycle map breaks the rule's premise: what
 * it opens often does not fit in the height its host holds. So a press that
 * opens a row leaves its host exactly as it is for a beat, and the control
 * stays under the pointer; then the host changes its height to show what the
 * press opened without a scroll. Closing the row gives the height back after
 * the same beat.
 *
 * `ShadeHost` is a mock Session card: the shade holds a height above the
 * status bar and grows upward into the transcript. `RailHost` is a mock
 * sidebar rail: the Cycles & Arcs card stands between two others and takes
 * its height from them, from the one below first, since growing downward
 * leaves the pressed control where it is.
 *
 * All of it works from outside the surface, on the DOM the shipped
 * `CycleSurface` already draws: which rows are open, how tall they are, and
 * the click that opened them. The heights are written to the DOM, never held
 * in React state [L06]. Nothing here is production code.
 */

import React, { useCallback, useEffect, useRef } from "react";

import type { TugChoiceItem } from "@/components/tugways/tug-choice-group";

export const BEAT_ITEMS: TugChoiceItem[] = [
  { value: "off", label: "No adjust" },
  { value: "150", label: "Beat 150 ms" },
  { value: "300", label: "300 ms" },
  { value: "450", label: "450 ms" },
  { value: "700", label: "700 ms" },
];

export const MOVE_ITEMS: TugChoiceItem[] = [
  { value: "200", label: "Move 200 ms" },
  { value: "350", label: "350 ms" },
  { value: "500", label: "500 ms" },
];

/** The shade's height at rest, and the least the transcript above it keeps. */
const SHADE_REST = 300;
const TRANSCRIPT_FLOOR = 72;
/** The rail's three cards at rest, top to bottom, and the least a neighbour keeps. */
const RAIL_REST = [150, 330, 240] as const;
const NEIGHBOUR_FLOOR = 60;
/** The least of its rows a host shows when none is open, if it has that much. */
const LIST_FLOOR = 150;
/** The least the map keeps when it gives height to an open row: one line of marks. */
const MAP_FLOOR = 96;

/** The open rows under a scroller, top to bottom, and the height they span. */
function openRows(scroller: HTMLElement): { rows: HTMLElement[]; span: number } {
  const rows = [...scroller.querySelectorAll<HTMLElement>('[data-slot="cycle-surface-asset"][data-open]')];
  if (rows.length === 0) return { rows, span: 0 };
  const span = rows[rows.length - 1]!.getBoundingClientRect().bottom - rows[0]!.getBoundingClientRect().top;
  return { rows, span: Math.ceil(span) };
}

/**
 * Take `short` px from the wrapped map, when the open rows do not fit in the
 * room there is: the map is its own scroller, so it keeps a line of marks,
 * with the pressed one in it, and gives the rest to the row the press
 * opened. Returns what it gave. With nothing short it takes its height back.
 */
function squeezeMap(surface: HTMLElement, short: number): number {
  const map = surface.querySelector<HTMLElement>('[data-slot="tug-cycle-map"]');
  if (map === null) return 0;
  if (short <= 0) {
    map.style.maxBlockSize = "";
    return 0;
  }
  // The height it has by its own rule, read with the last squeeze lifted.
  const held = map.style.maxBlockSize;
  map.style.transition = "none";
  map.style.maxBlockSize = "";
  const own = map.offsetHeight;
  map.style.maxBlockSize = held === "" ? `${own}px` : held;
  void map.offsetHeight;
  map.style.transition = "";
  const give = Math.max(0, Math.min(short, own - MAP_FLOOR));
  map.style.maxBlockSize = `${own - give}px`;
  const mark = map.querySelector<HTMLElement>("[data-chosen]");
  if (mark !== null && give > 0) {
    const at = mark.getBoundingClientRect().top - map.getBoundingClientRect().top + map.scrollTop;
    map.scrollTo({ top: Math.max(0, at - (own - give - mark.offsetHeight) / 2), behavior: "smooth" });
  }
  return give;
}

/** The height of everything a scroller holds, whatever its own height is. */
function contentHeight(scroller: HTMLElement): number {
  const first = scroller.firstElementChild;
  const last = scroller.lastElementChild;
  if (first === null || last === null) return 0;
  return last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
}

interface Want {
  /** The height the scroller should have. */
  height: number;
  /** Whether that height shows everything, so nothing is left to scroll. */
  whole: boolean;
  /** The open rows, top to bottom. */
  rows: HTMLElement[];
}

/**
 * The height a scroller wants after a press. With no row open it is the
 * height at rest, or more when what is pinned to its top would otherwise
 * leave its rows no room. With one open it is everything the scroller holds,
 * when that fits in the room there is; otherwise the open rows alone, under
 * whatever is pinned to the scroller's top, up to the room.
 */
function wantOf(scroller: HTMLElement, pinned: number, rest: number, room: number, less = 0): Want {
  const { rows, span } = openRows(scroller);
  // `less` is height the scroller's content is about to lose and has not yet.
  const all = Math.ceil(contentHeight(scroller)) - less;
  if (rows.length === 0) {
    const least = pinned + Math.min(all - pinned, LIST_FLOOR);
    return { height: Math.min(room, Math.max(rest, least)), whole: false, rows };
  }
  if (all <= room) return { height: Math.max(rest, all), whole: true, rows };
  return { height: Math.min(room, Math.max(rest, pinned + span)), whole: false, rows };
}

/**
 * Click, then adjust: a press inside the cycle surface under `ref` is
 * answered by `adjust(true)` one beat later, and a press during the beat
 * starts the beat again. The answer waits for the frame after the beat, so
 * a change of view the host held back for the same beat is on the page when
 * the height is measured, and the two reach the screen together. A null beat
 * turns it off and puts the host at rest, as does a new cycle.
 */
function useClickThenAdjust(
  ref: React.RefObject<HTMLElement | null>,
  beat: number | null,
  resetKey: string,
  adjust: (fit: boolean) => void,
): void {
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (beat === null) {
      adjust(false);
      return;
    }
    let timer: number | undefined;
    const onClick = (e: MouseEvent): void => {
      if ((e.target as Element).closest('[data-slot="cycle-surface"]') === null) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => requestAnimationFrame(() => adjust(true)), beat);
    };
    el.addEventListener("click", onClick);
    return () => {
      el.removeEventListener("click", onClick);
      window.clearTimeout(timer);
    };
  }, [ref, beat, adjust]);
  useEffect(() => adjust(false), [resetKey, adjust]);
}

export interface AdjustHostProps {
  /** How long the host holds still after a press, in ms. Null: it never adjusts. */
  beat: number | null;
  /** Changes when the cycle drawn does, which puts the host back at rest. */
  resetKey: string;
  children: React.ReactNode;
}

/** A mock Session card: transcript, the cycle shade at a held height, status bar. */
export function ShadeHost({ beat, resetKey, children }: AdjustHostProps): React.ReactElement {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const adjust = useCallback((fit: boolean): void => {
    const card = cardRef.current;
    const shade = card?.querySelector<HTMLElement>(".sp-cyc-shade");
    const transcript = card?.querySelector<HTMLElement>(".sp-cyc-transcript");
    if (card == null || shade == null || transcript == null) return;
    const list = shade.querySelector<HTMLElement>('[data-slot="cycle-surface-list"]');
    if (!fit || list === null) {
      shade.style.blockSize = `${SHADE_REST}px`;
      if (list?.parentElement != null) squeezeMap(list.parentElement, 0);
      return;
    }
    // What the shade holds besides its list, at the size each wants, which is
    // not what is left of the shade when the list has been squeezed to nothing;
    // and what the card holds besides the shade and the transcript.
    let chrome = shade.offsetHeight - shade.clientHeight;
    for (const part of list.parentElement?.children ?? []) {
      if (part !== list) chrome += (part as HTMLElement).offsetHeight;
    }
    const fixed = card.clientHeight - shade.offsetHeight - transcript.offsetHeight;
    const cap = card.clientHeight - fixed - TRANSCRIPT_FLOOR;
    // When the card cannot give the open rows their height, the map does.
    const open = openRows(list);
    chrome -= squeezeMap(list.parentElement!, open.rows.length > 0 ? open.span - (cap - chrome) : 0);
    const want = wantOf(list, 0, SHADE_REST - chrome, cap - chrome);
    shade.style.blockSize = `${chrome + want.height}px`;
    list.scrollTo({ top: want.whole || want.rows.length === 0 ? 0 : want.rows[0]!.offsetTop });
  }, []);
  useClickThenAdjust(cardRef, beat, resetKey, adjust);
  return (
    <div className="sp-cyc-card" ref={cardRef}>
      <div className="sp-cyc-title">Session</div>
      <div className="sp-cyc-transcript" aria-hidden="true">
        {[72, 94, 58, 88, 40, 91, 66, 83, 35].map((w, i) => (
          <span key={i} className="sp-cyc-ghost" style={{ inlineSize: `${w}%` }} />
        ))}
      </div>
      <div className="sp-cyc-shade" style={{ blockSize: SHADE_REST }}>
        {children}
      </div>
      <div className="sp-cyc-status">State · Time · Context · Cycle:Arc · Jobs</div>
    </div>
  );
}

/** A mock sidebar rail: the Cycles & Arcs card between two other cards. */
export function RailHost({ beat, resetKey, children }: AdjustHostProps): React.ReactElement {
  const railRef = useRef<HTMLDivElement | null>(null);
  const adjust = useCallback((fit: boolean): void => {
    const rail = railRef.current;
    if (rail === null) return;
    const cards = [...rail.querySelectorAll<HTMLElement>(":scope > .sp-cyc-railcard")];
    const set = (heights: readonly number[]): void =>
      cards.forEach((card, i) => {
        card.style.blockSize = `${heights[i]}px`;
      });
    const mine = cards[1];
    const body = mine?.querySelector<HTMLElement>(".sp-cyc-railcard-body");
    const surface = body?.querySelector<HTMLElement>('[data-slot="cycle-surface"]');
    if (!fit || mine == null || body == null || surface == null) {
      set(RAIL_REST);
      if (surface != null) squeezeMap(surface, 0);
      return;
    }
    const chrome = mine.offsetHeight - body.clientHeight;
    const spareAbove = RAIL_REST[0] - NEIGHBOUR_FLOOR;
    const spareBelow = RAIL_REST[2] - NEIGHBOUR_FLOOR;
    const room = RAIL_REST[1] + spareAbove + spareBelow - chrome;
    // When the rail cannot give the open rows their height, the map does.
    const open = openRows(body);
    const held = surface.querySelector<HTMLElement>('[data-slot="cycle-surface-pin"]')?.offsetHeight ?? 0;
    const gave = squeezeMap(surface, open.rows.length > 0 ? held + open.span - room : 0);
    const pin = held - gave;
    const want = wantOf(body, pin, RAIL_REST[1] - chrome, room, gave);
    // Height comes from the card below first: growing downward leaves the
    // pressed control where it is. Only what that cannot give comes from above.
    const more = chrome + want.height - RAIL_REST[1];
    const below = Math.min(more, spareBelow);
    const above = more - below;
    set([RAIL_REST[0] - above, RAIL_REST[1] + more, RAIL_REST[2] - below]);
    const top =
      want.whole || want.rows.length === 0
        ? 0
        : want.rows[0]!.getBoundingClientRect().top - surface.getBoundingClientRect().top - pin;
    body.scrollTo({ top, behavior: "smooth" });
  }, []);
  useClickThenAdjust(railRef, beat, resetKey, adjust);
  return (
    <div className="sp-cyc-rail" ref={railRef}>
      <div className="sp-cyc-railcard" style={{ blockSize: RAIL_REST[0] }}>
        <div className="sp-cyc-title">Sessions</div>
        <div className="sp-cyc-railcard-body sp-cyc-filler" aria-hidden="true">
          {[80, 62, 71, 55].map((w, i) => (
            <span key={i} className="sp-cyc-ghost" style={{ inlineSize: `${w}%` }} />
          ))}
        </div>
      </div>
      <div className="sp-cyc-railcard" style={{ blockSize: RAIL_REST[1] }}>
        <div className="sp-cyc-title">Cycles &amp; Arcs</div>
        <div className="sp-cyc-railcard-body">{children}</div>
      </div>
      <div className="sp-cyc-railcard" style={{ blockSize: RAIL_REST[2] }}>
        <div className="sp-cyc-title">Jobs</div>
        <div className="sp-cyc-railcard-body sp-cyc-filler" aria-hidden="true">
          {[66, 84, 48, 77, 59, 70].map((w, i) => (
            <span key={i} className="sp-cyc-ghost" style={{ inlineSize: `${w}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}
