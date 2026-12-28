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

import { CYCLE_MAP_UNDER_ABOVE, CYCLE_MAP_UNDER_CUT } from "./cycle-map-layout";

/** The room left around an opened mark, in px. */
export const CYCLE_MAP_REVEAL_MARGIN = 20;

/** The furthest under a mark's foot that what it opened can start and still stand directly under it, in px. */
const DIRECTLY_UNDER = CYCLE_MAP_UNDER_CUT + CYCLE_MAP_UNDER_ABOVE;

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

/**
 * Where to start showing what a mark opened: at the mark, so the two are seen
 * together, unless another mark of its row stands open between them. Then what
 * opened is shown alone.
 */
export function openingTop(opening: number, mark: { top: number; bottom: number } | null): number {
  return mark !== null && opening - mark.bottom <= DIRECTLY_UNDER ? mark.top : opening;
}

/** Scroll every scroller around what a mark opened up or down so the whole of it can be seen, its mark with it. */
export function revealWhole(el: HTMLElement, margin: number = CYCLE_MAP_REVEAL_MARGIN): void {
  // Every scroller is read before any is written.
  const box = layoutRectOf(el);
  const mark = el.parentElement?.querySelector<HTMLElement>(`[data-mark][data-key="${CSS.escape(el.dataset.key ?? "")}"]`);
  const from = openingTop(box.top, mark != null ? layoutRectOf(mark) : null);
  const moves: { node: HTMLElement; top: number }[] = [];
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow !== "auto" && overflow !== "scroll") || node.scrollHeight <= node.clientHeight) continue;
    const top = layoutRectOf(node).top + node.clientTop;
    moves.push({ node, top: wholeScroll(from - top, box.bottom - top, node.clientHeight, margin) });
  }
  const behavior = isTugMotionEnabled() ? "smooth" : "auto";
  for (const { node, top } of moves) {
    if (Math.abs(top) >= 1) node.scrollBy({ top, behavior });
  }
}
