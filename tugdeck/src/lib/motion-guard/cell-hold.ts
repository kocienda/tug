/**
 * A loop on screen keeps its list row rendered — the hold, and the one mark it
 * writes.
 *
 * `TugListView`'s offscreen skip puts every measured row under
 * `content-visibility: auto`, and on this WebKit `content-visibility` outranks
 * compositing: while a skippable row is on screen the engine keeps re-deciding
 * whether to render it, and a compositor loop inside it judders on every one of
 * those decisions. The list already knew this for the tail row and for rows its
 * data source names live (`tug-list-view.css`, the tail opt-out), because the
 * in-flight indicator lives there. It did not know it for a loop anywhere else:
 * a session chip's breathing dot in a Wheel turn or a user prompt was smooth
 * while its row was the tail, and juddered from the moment the next message
 * took `:last-child` from it. Measured on the release deck, 2026-12-13: setting
 * that one row `content-visibility: visible` stopped the judder outright.
 *
 * So a figure that runs a loop holds its row while the loop is on screen. The
 * hold is a refcount per row, because a row can carry several figures, and the
 * mark is one attribute, `data-cv-motion`, which the stylesheet adds to the
 * tail opt-out. The figure takes the hold when its loops start and drops it
 * when the off-screen gate stills them (`offscreen.ts`), so a row scrolled out
 * of view is skippable again and the skip keeps its savings: the rows held are
 * at most the ones in the viewport that are actually moving.
 *
 * Why a mark the figure writes rather than `:has()` in the stylesheet: a
 * `:has(...)` subject on every ready row is re-matched across each row's
 * subtree on every full style pass, and that file already records what
 * per-row rules cost on a large deck (~25 ms a toggle). The attribute is
 * written a handful of times per crossing, never per frame.
 *
 * Nothing here is React state ([L06]): the mark is an attribute on the row's
 * own element, outside anything React renders on it.
 *
 * @module lib/motion-guard/cell-hold
 */

/** The mark a list row wears while a loop inside it is on screen. */
export const CELL_MOTION_ATTRIBUTE = "data-cv-motion";

/** The list row a figure stands in — the element the skip applies to. */
const CELL_SELECTOR = ".tug-list-view-cell";

const holds = new WeakMap<Element, number>();

/**
 * Hold the list row around `figure` rendered while the caller's loop runs.
 *
 * Returns the release, which is idempotent. A figure outside any list row
 * holds nothing and gets a release that does nothing.
 */
export function holdCellRendered(figure: Element): () => void {
  const cell = figure.closest(CELL_SELECTOR);
  if (cell === null) return () => {};
  const count = holds.get(cell) ?? 0;
  holds.set(cell, count + 1);
  if (count === 0) cell.setAttribute(CELL_MOTION_ATTRIBUTE, "");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (holds.get(cell) ?? 1) - 1;
    if (left > 0) {
      holds.set(cell, left);
      return;
    }
    holds.delete(cell);
    cell.removeAttribute(CELL_MOTION_ATTRIBUTE);
  };
}
