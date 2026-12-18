/**
 * BlockHeightCrossing — a box inside a transcript block whose height eases
 * when what it holds changes, rather than cutting.
 *
 * A block's height is the transcript's height: when a block near the foot
 * gets shorter, a transcript following the bottom moves everything above it
 * down by the difference in one frame. This box takes that change over a
 * short tween instead. It is laid out as an outer box and an inner one: on a
 * commit whose `crossKey` changed, the inner box is laid out once at its new
 * size and the outer box's height crosses from where its edge stood to the
 * new height, clipped for the length of the crossing. A crossing interrupted
 * by another starts from wherever the edge is.
 *
 * Only a change of `crossKey` crosses: a running report's steady growth, a
 * CSS rule hiding a child, or a re-render that moved nothing cut, as they
 * always did. A shrink crosses; a growth crosses only when `grow` is set
 * (a fold opening does, a live panel gaining a row does not).
 *
 * The tween is TugAnimator's `animate()`, which commits its last keyframe
 * inline when it finishes; the crossing takes that inline height (and the
 * clip) back off the moment it ends, so the box is left at its natural
 * height and follows every later layout. An interrupted crossing is
 * cancelled on its raw effect, which commits nothing. With motion off the
 * change cuts.
 *
 * Laws: [L06] appearance through the DOM, never React state; [L03] measured
 * in a layout effect, before the commit paints.
 *
 * @module components/tugways/cards/blocks/block-height-crossing
 */

import React, { useEffect, useLayoutEffect, useRef } from "react";

import { animate, type TugAnimation } from "@/components/tugways/tug-animator";
import { isTugMotionEnabled } from "@/lib/scale-timing";

/** How long a crossing takes, in ms, before the timing scale. */
export const HEIGHT_CROSSING_MS = 180;

const EASING = "cubic-bezier(0.2, 0, 0, 1)";

export interface BlockHeightCrossingProps {
  /** What the box shows; a commit that changes it is the one that crosses. */
  crossKey: string | number | boolean;
  /** Whether a growth crosses too. A shrink always does. */
  grow?: boolean;
  className?: string;
  "data-slot"?: string;
  children: React.ReactNode;
}

export function BlockHeightCrossing({
  crossKey,
  grow = false,
  className,
  "data-slot": slot = "block-height-crossing",
  children,
}: BlockHeightCrossingProps): React.ReactElement {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const lastH = useRef<number | null>(null);
  const lastKey = useRef(crossKey);
  const running = useRef<TugAnimation | null>(null);

  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (o === null || i === null) return;
    const h = i.getBoundingClientRect().height;
    const prev = lastH.current;
    const keyChanged = lastKey.current !== crossKey;
    lastH.current = h;
    lastKey.current = crossKey;
    if (!keyChanged || prev === null || Math.abs(h - prev) < 0.5) return;
    // Where the edge stands now: mid-crossing, the animated height.
    const from = running.current !== null ? o.getBoundingClientRect().height : prev;
    // Cancelled on the raw effect: the animator's own cancel modes commit
    // the current height inline, which is the pin this box exists to avoid.
    running.current?.raw.cancel();
    running.current = null;
    const release = () => {
      o.style.height = "";
      o.style.overflow = "";
    };
    if ((h > from && !grow) || !isTugMotionEnabled()) {
      release();
      return;
    }
    o.style.overflow = "hidden";
    const anim = animate(o, [{ height: `${from}px` }, { height: `${h}px` }], {
      duration: HEIGHT_CROSSING_MS,
      easing: EASING,
      fill: "backwards",
    });
    running.current = anim;
    anim.finished.then(
      () => {
        if (running.current !== anim) return;
        running.current = null;
        release();
      },
      () => {
        // Cancelled: a later crossing owns the box, or it unmounted.
      },
    );
  });

  useEffect(() => () => running.current?.raw.cancel(), []);

  return (
    <div ref={outer} className={className} data-slot={slot}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
