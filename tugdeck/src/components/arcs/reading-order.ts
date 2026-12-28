/**
 * reading-order — which of the things in a scroller the user is reading.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/arcs/reading-order
 */

/**
 * The indexes of `boxes` by how surely each is what is read at `edge`, the top
 * of what the scroller shows. First what the edge runs through, the innermost
 * before what holds it, as `boxes` are in the document's order; then what
 * starts beneath the edge, the nearest first. What has been scrolled past is
 * left out: it can move with nothing in view moving.
 */
export function readingOrder(boxes: readonly { top: number; bottom: number }[], edge: number): number[] {
  const all = boxes.map((_, i) => i).filter((i) => boxes[i].bottom > boxes[i].top);
  const across = all.filter((i) => boxes[i].top <= edge && boxes[i].bottom > edge).reverse();
  const beneath = all.filter((i) => boxes[i].top > edge).sort((a, b) => boxes[a].top - boxes[b].top);
  return [...across, ...beneath];
}
