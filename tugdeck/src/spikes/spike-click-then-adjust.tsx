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
 * Both are `CycleAdjustHost`s over the shipped module (`cycle-adjust`): the
 * module measures the surface, squeezes the map and decides the height, and
 * each mock says only where its rows scroll, what its rest and room are, and
 * how a height is granted. The heights are written to the DOM, never held in
 * React state [L06]. Nothing here is production code.
 */

import React, { useLayoutEffect, useMemo, useRef } from "react";

import {
  CYCLE_ADJUST_MOVE_PROPERTY,
  type CycleAdjustHost,
  type CycleAdjustPort,
  mapSqueezeOf,
  useCycleAdjust,
} from "@/components/tugways/cycle-surface/cycle-adjust";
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

/** Hold a change of view for the host's beat: what the hosts hand their parent. */
export type HoldChange = (change: () => void) => void;

export interface AdjustHostProps {
  /** How long the host holds still after a press, in ms. Null: it never adjusts. */
  beat: number | null;
  /** How long the movement takes, in ms. */
  move: number;
  /** Changes when the cycle drawn does, which puts the host back at rest. */
  resetKey: string;
  /** Where the host puts its hold, for the parent's change of view. */
  holdRef: React.MutableRefObject<HoldChange | null>;
  /** The surface, given the port to tell of its presses (none when the beat is off). */
  children: (adjust: CycleAdjustPort | undefined) => React.ReactNode;
}

/**
 * The parts both mocks share: the port over `host`, back at rest whenever the
 * cycle drawn or the beat changes, and a hold for the parent that waits out
 * the beat, or runs at once when there is none.
 */
function useSpikeAdjust(
  rootRef: React.RefObject<HTMLElement | null>,
  host: CycleAdjustHost,
  { beat, move, resetKey, holdRef }: Omit<AdjustHostProps, "children">,
): CycleAdjustPort {
  const port = useCycleAdjust(host, { ...(beat !== null ? { beatMs: beat } : {}), moveMs: move });
  useLayoutEffect(() => {
    port.reset();
  }, [port, resetKey, beat]);
  useLayoutEffect(() => {
    holdRef.current = (change) => {
      if (beat === null) change();
      else port.hold(rootRef.current?.querySelector<HTMLElement>('[data-slot="cycle-surface"]') ?? null, change);
    };
    return () => {
      holdRef.current = null;
    };
  }, [holdRef, port, beat, rootRef]);
  return port;
}

/** A mock Session card: transcript, the cycle shade at a held height, status bar. */
export function ShadeHost({ children, ...props }: AdjustHostProps): React.ReactElement {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const shadeRef = useRef<HTMLDivElement | null>(null);
  const host = useMemo<CycleAdjustHost>(
    () => ({
      scroller: (surface) => surface.querySelector<HTMLElement>('[data-slot="cycle-surface-list"]'),
      subjectTop: () => 0,
      spans: (surface, list) => {
        const card = cardRef.current;
        const shade = shadeRef.current;
        const transcript = card?.querySelector<HTMLElement>(".sp-cyc-transcript");
        if (card == null || shade == null || transcript == null) return null;
        // The pin stands in the shade's chrome, so a map squeezed by an earlier
        // press is counted at its own height.
        const chrome = shade.offsetHeight - list.clientHeight + mapSqueezeOf(surface);
        const fixed = card.clientHeight - shade.offsetHeight - transcript.offsetHeight;
        return { chrome, rest: SHADE_REST, room: card.clientHeight - fixed - TRANSCRIPT_FLOOR };
      },
      grant: (height, moveMs) => {
        const shade = shadeRef.current;
        if (shade === null) return;
        shade.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
        shade.style.blockSize = `${height ?? SHADE_REST}px`;
      },
    }),
    [],
  );
  const port = useSpikeAdjust(cardRef, host, props);
  return (
    <div className="sp-cyc-card" ref={cardRef}>
      <div className="sp-cyc-title">Session</div>
      <div className="sp-cyc-transcript" aria-hidden="true">
        {[72, 94, 58, 88, 40, 91, 66, 83, 35].map((w, i) => (
          <span key={i} className="sp-cyc-ghost" style={{ inlineSize: `${w}%` }} />
        ))}
      </div>
      <div className="sp-cyc-shade" style={{ blockSize: SHADE_REST }} ref={shadeRef}>
        {children(props.beat === null ? undefined : port)}
      </div>
      <div className="sp-cyc-status">State · Time · Context · Cycle:Arc · Jobs</div>
    </div>
  );
}

/** A mock sidebar rail: the Cycles & Arcs card between two other cards. */
export function RailHost({ children, ...props }: AdjustHostProps): React.ReactElement {
  const railRef = useRef<HTMLDivElement | null>(null);
  const host = useMemo<CycleAdjustHost>(() => {
    const spareAbove = RAIL_REST[0] - NEIGHBOUR_FLOOR;
    const spareBelow = RAIL_REST[2] - NEIGHBOUR_FLOOR;
    return {
      scroller: (surface) => surface.closest<HTMLElement>(".sp-cyc-railcard-body"),
      subjectTop: () => 0,
      spans: (_surface, body) => {
        const mine = body.parentElement;
        if (mine === null) return null;
        return {
          chrome: mine.offsetHeight - body.clientHeight,
          rest: RAIL_REST[1],
          room: RAIL_REST[1] + spareAbove + spareBelow,
        };
      },
      grant: (height, moveMs) => {
        const rail = railRef.current;
        if (rail === null) return;
        rail.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
        // Height comes from the card below first: growing downward leaves the
        // pressed control where it is. Only what that cannot give comes from above.
        const more = height === null ? 0 : height - RAIL_REST[1];
        const below = Math.min(more, spareBelow);
        const above = more - below;
        const heights = [RAIL_REST[0] - above, RAIL_REST[1] + more, RAIL_REST[2] - below];
        rail.querySelectorAll<HTMLElement>(":scope > .sp-cyc-railcard").forEach((card, i) => {
          card.style.blockSize = `${heights[i]}px`;
        });
      },
    };
  }, []);
  const port = useSpikeAdjust(railRef, host, props);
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
        <div className="sp-cyc-railcard-body">{children(props.beat === null ? undefined : port)}</div>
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
