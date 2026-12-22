/**
 * cycle-map-reveal — bring the whole of an opened mark into view, with room
 * around it, animated.
 *
 * The focus reveal (`focus-reveal`) scrolls the least that shows a stop, at
 * once, for a keyboard move. This answers another question: a mark has opened,
 * and all of it should be seen, in the map that pans and the card that scrolls.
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
 * How far to scroll one axis so `from`..`to`, measured from the leading edge
 * of a port `room` px long, stands whole within it and `margin` clear of both
 * ends: nothing when it already does. One that fits with less than the margin
 * takes what room there is, evenly, and one that does not fit goes to its
 * leading edge.
 */
export function wholeScroll(from: number, to: number, room: number, margin: number): number {
  const spare = room - (to - from);
  if (spare < 0) return from - margin;
  const clear = Math.min(margin, spare / 2);
  if (from < clear) return from - clear;
  if (to > room - clear) return to - (room - clear);
  return 0;
}

/** Scroll every scroller around `el` so the whole of it can be seen. */
export function revealWhole(el: HTMLElement, margin: number = CYCLE_MAP_REVEAL_MARGIN): void {
  // Every scroller is read before any is written. The map pans across and the
  // card scrolls down, so neither moves the axis the other was read on.
  const box = layoutRectOf(el);
  const moves: { node: HTMLElement; left: number; top: number }[] = [];
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node);
    const scrolls = (overflow: string): boolean => overflow === "auto" || overflow === "scroll";
    const across = scrolls(style.overflowX) && node.scrollWidth > node.clientWidth;
    const down = scrolls(style.overflowY) && node.scrollHeight > node.clientHeight;
    if (!across && !down) continue;
    const port = layoutRectOf(node);
    const left = port.left + node.clientLeft;
    const top = port.top + node.clientTop;
    moves.push({
      node,
      left: across ? wholeScroll(box.left - left, box.right - left, node.clientWidth, margin) : 0,
      top: down ? wholeScroll(box.top - top, box.bottom - top, node.clientHeight, margin) : 0,
    });
  }
  const behavior = isTugMotionEnabled() ? "smooth" : "auto";
  for (const { node, left, top } of moves) {
    if (Math.abs(left) >= 1 || Math.abs(top) >= 1) node.scrollBy({ left, top, behavior });
  }
}
