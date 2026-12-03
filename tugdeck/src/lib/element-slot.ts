/**
 * element-slot — one DOM element, held where a component elsewhere in the
 * tree can portal into it.
 *
 * The owner of the element hands `set` to it as a ref callback; a component
 * that renders into the element reads it through `useSyncExternalStore`
 * ([L02]), so it renders once more when the element attaches and the owner
 * does not render again at all.
 *
 * @module lib/element-slot
 */

import { Subscribable } from "./subscribable";

/**
 * A subscribable holder of one element. `subscribe`, `getSnapshot` and `set`
 * are stable, pre-bound references.
 */
export class ElementSlot extends Subscribable {
  private el: HTMLElement | null = null;

  /** The element, or `null` while none is attached. */
  getSnapshot = (): HTMLElement | null => this.el;

  /** Attach or detach the element. A ref callback. */
  set = (el: HTMLElement | null): void => {
    if (el === this.el) return;
    this.el = el;
    this.notifyCatching((err) => {
      console.error("ElementSlot listener threw:", err);
    });
  };
}
