/**
 * The marks `BlockChrome`'s output box and what is drawn in it share.
 *
 * The box is the chrome's: the body of a block opened while its call runs,
 * one height however much it holds, which scrolls. `ToolLiveOutput` draws in
 * it, and moves its scroll position with the output.
 *
 * @module components/tugways/blocks/output-box
 */

import { layoutRectFrom, layoutRectOf } from "@/lib/page-zoom-store";

/** On the box: the element that scrolls what the call printed. */
export const OUTPUT_BOX_ATTRIBUTE = "data-output-box";

/** Left on the box by a view that was at its end when the result took its place. */
export const FOLLOWS_END_ATTRIBUTE = "data-follows-end";

/**
 * Scroll the output box `range` stands in, if it stands in one, until the
 * range is inside it. A reveal moves the transcript, and what the box has
 * scrolled away is where the transcript cannot reach it.
 */
export function revealInOutputBox(range: Range): void {
  const box = range.startContainer.parentElement?.closest(`[${OUTPUT_BOX_ATTRIBUTE}]`) ?? null;
  if (box === null) return;
  const view = layoutRectOf(box);
  const at = layoutRectFrom(range.getBoundingClientRect());
  if (at.top >= view.top && at.bottom <= view.bottom) return;
  box.scrollTop += at.top - view.top - (view.height - at.height) / 2;
}
