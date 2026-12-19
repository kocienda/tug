/**
 * The overlay's drawing of a body's float: a transient mark the body lays
 * over the deck at an exact place, such as a cycle map tile's hover copy,
 * which lies over its tile in register and may run past its card's edge.
 *
 * A float is not a surface. It has no panel, no header and no claim: it takes
 * no pointer, so the pointer stays on the body's tile under it, and nothing in
 * this page dismisses it. The body sends it and takes it down; the shell
 * withholds it while its card moves (`lib/overlay-surfaces.ts`).
 *
 * Its corner is the body's viewport point (`x`, `y`) offset by where the card
 * rests, converted into this page's overlay root's layout px, the space a
 * zoomed deck lays out in.
 *
 * Laws: [L06] (the float is DOM this page writes, never React state).
 *
 * @module overlay/overlay-float-drawer
 */

import type { OverlayFloatEntry } from "../bus/declarations/overlay";
import * as canvasOverlayRegistry from "../lib/canvas-overlay-registry";
import { layoutPxOf } from "../lib/page-zoom-store";

/** Draws each card's float where its body placed it. */
export class OverlayFloatDrawer {
  private readonly drawn = new Map<string, HTMLDivElement>();

  /** Draw exactly `entries`: each one drawn or updated, every other taken down. */
  sync(entries: Readonly<Record<string, OverlayFloatEntry>>): void {
    for (const cardId of [...this.drawn.keys()]) {
      if (entries[cardId] === undefined) this.remove(cardId);
    }
    for (const [cardId, entry] of Object.entries(entries)) this.draw(cardId, entry);
  }

  private draw(cardId: string, entry: OverlayFloatEntry): void {
    const root = canvasOverlayRegistry.getRoot();
    if (root === null) return;
    let el = this.drawn.get(cardId);
    if (el === undefined || el.parentElement !== root) {
      el?.remove();
      el = document.createElement("div");
      el.dataset.overlayFloat = cardId;
      el.setAttribute("aria-hidden", "true");
      root.appendChild(el);
      this.drawn.set(cardId, el);
    }
    const { float, body } = entry;
    el.className = float.className;
    el.style.cssText = float.style;
    const rootRect = root.getBoundingClientRect();
    el.style.position = "absolute";
    el.style.left = `${layoutPxOf(body.x + float.x - rootRect.left)}px`;
    el.style.top = `${layoutPxOf(body.y + float.y - rootRect.top)}px`;
    // The overlay root passes the pointer through, and a float never opts back in.
    el.style.pointerEvents = "none";
    if (el.innerHTML !== float.html) el.innerHTML = float.html;
  }

  /** Take `cardId`'s float down. */
  remove(cardId: string): void {
    this.drawn.get(cardId)?.remove();
    this.drawn.delete(cardId);
  }

  /** Take every float down. */
  dispose(): void {
    for (const cardId of [...this.drawn.keys()]) this.remove(cardId);
  }
}
