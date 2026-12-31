/**
 * One clock for loops that stand together.
 *
 * A CSS loop starts when its element does, so ten rows that arrive over ten
 * seconds breathe at ten phases and read as ten different marks. Counting them
 * all from the document timeline's own start puts every loop of one duration at
 * one phase, whenever its element arrived, with nothing kept and nothing timed.
 *
 * @module lib/page-clock
 */

/** Where the document timeline starts, which every loop on the page clock counts from. */
export const PAGE_CLOCK_START_MS = 0;

/** Puts `target`'s own CSS loops on the page's clock. */
export function joinPageClock(target: Element): void {
  for (const loop of target.getAnimations()) {
    if (loop instanceof CSSAnimation) loop.startTime = PAGE_CLOCK_START_MS;
  }
}
