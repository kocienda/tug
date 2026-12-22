/**
 * cycle-map-reveal — bring the whole of an opened mark into view, with room
 * around it, animated.
 *
 * The focus reveal (`focus-reveal`) scrolls the least that shows a stop, at
 * once, for a keyboard move. This answers another question: a mark has opened,
 * and all of it should be seen in the card that scrolls. It moves up and down
 * only: an opened mark is never wider than what it stands in.
 *
 * Laws: [L06] a scroll write is appearance, DOM only.
 *
 * @module components/tugways/cycle-surface/cycle-map-reveal
 */

import { layoutRectOf } from "@/lib/page-zoom-store";
import { isTugMotionEnabled } from "@/lib/scale-timing";

/** The room left around an opened mark, in px. */
export const CYCLE_MAP_REVEAL_MARGIN = 20;

/**
 * How far to scroll so `from`..`to`, measured from the top of a port `room` px
 * tall, stands whole within it and `margin` clear of both ends: nothing when it
 * already does. One that fits with less than the margin takes what room there
 * is, evenly, and one that does not fit goes to its top.
 */
export function wholeScroll(from: number, to: number, room: number, margin: number): number {
  const spare = room - (to - from);
  if (spare < 0) return from - margin;
  const clear = Math.min(margin, spare / 2);
  if (from < clear) return from - clear;
  if (to > room - clear) return to - (room - clear);
  return 0;
}

/** Scroll every scroller around `el` up or down so the whole of it can be seen. */
export function revealWhole(el: HTMLElement, margin: number = CYCLE_MAP_REVEAL_MARGIN): void {
  // Every scroller is read before any is written.
  const box = layoutRectOf(el);
  const moves: { node: HTMLElement; top: number }[] = [];
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow !== "auto" && overflow !== "scroll") || node.scrollHeight <= node.clientHeight) continue;
    const top = layoutRectOf(node).top + node.clientTop;
    moves.push({ node, top: wholeScroll(box.top - top, box.bottom - top, node.clientHeight, margin) });
  }
  const behavior = isTugMotionEnabled() ? "smooth" : "auto";
  for (const { node, top } of moves) {
    if (Math.abs(top) >= 1) node.scrollBy({ top, behavior });
  }
}
