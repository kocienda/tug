/**
 * The list view's module-level helpers: the block scroll-key derivation,
 * the keyboard-in-list read, selection resolution, and the cells'
 * content-visibility listener.
 */

import { KEY_WITHIN_ATTRIBUTE } from "../focus-manager";
import { DEFAULT_CELL_ROLE } from "./constants";
import type { TugListViewDataSource } from "./types";

/**
 * The `componentStatePreservationKey` for a list inside a block that can
 * appear more than once in a card: the block's own identity with
 * `/list-scroll` after it, so each instance's saved state is filed apart. A
 * block with no identity (a gallery tab, a standalone mount) leaves the
 * list's default key.
 */
export function blockListScrollKey(identity: string | undefined): string | undefined {
  return identity === undefined || identity === "" ? undefined : `${identity}/list-scroll`;
}

/**
 * Whether the keyboard is inside this list at all — holding the key view on the
 * container, or descended into one of its rows (which the engine marks on the
 * container as `data-key-within`, since the container it descended FROM is
 * still an ancestor of the active accessory).
 *
 * The list's focus language is keyed off this rather than off the key view
 * alone: a descend goes deeper into the list, so the container keeps its ring
 * and the cursor row keeps its bar. Only leaving the list entirely puts them
 * out.
 */
export function keyboardIsInList(el: HTMLElement | null): boolean {
  return (
    el !== null &&
    (el.hasAttribute("data-key-view-kbd") || el.hasAttribute(KEY_WITHIN_ATTRIBUTE))
  );
}

/**
 * Resolve the effective selected index for `selectionRequired` mode.
 *
 * Keeps `current` when it still points at a selectable row (in range,
 * `roleForIndex === "cell"`, and `enabledForIndex !== false`);
 * otherwise falls to the first selectable row. Returns `null` only
 * when the data source has no selectable rows at all — the transient
 * empty-list state. Pure: no DOM, no side effects, just a read of the
 * data source.
 */
export function resolveSelectionIndex(
  current: number | null,
  dataSource: TugListViewDataSource,
): number | null {
  const count = dataSource.numberOfItems();
  const isSelectable = (i: number): boolean =>
    i >= 0 &&
    i < count &&
    (dataSource.roleForIndex?.(i) ?? DEFAULT_CELL_ROLE) === "cell" &&
    (dataSource.enabledForIndex?.(i) ?? true);
  if (current !== null && isSelectable(current)) return current;
  for (let i = 0; i < count; i += 1) {
    if (isSelectable(i)) return i;
  }
  return null;
}

/**
 * The mark a settle freezes cell relevance against ([B07]).
 *
 * `content-visibility: auto` resolves relevance against the viewport, and a
 * pane frame translating three slots carries its cells across that boundary
 * mid-tween — so each newly relevant cell is styled, laid out and painted
 * inside the animation. The rule is that a frame's content is decided before
 * it moves and does not change while it moves, and the only way to hold a set
 * without measuring one is to already know it.
 *
 * The engine tells us. `contentvisibilityautostatechange` fires on the skipped
 * subtree's own element every time the engine changes its mind, so the mark is
 * always current and costs nothing to keep.
 *
 * NOTHING PINS AGAINST IT ANY MORE. The pin — `hidden` on every skipped cell
 * and `visible` on every rendered one for the settle's length, first as two
 * stylesheet rules keyed on the canvas's `data-imposer-settling`, then as
 * inline writes on the settle notices, then as the `hidden` arm alone — was
 * measured on a six-session deck and retired: any `content-visibility` write
 * on the cells at the arm cost ~40ms of style and layout inside the gesture's
 * own task, and taking it off at the land stalled 130–500ms of frames, with
 * the `visible` arm the worst of it (it drops the containment `auto`
 * carries, a layout change on every rendered cell at once) and the `hidden`
 * arm alone still 45ms at the arm. With no pin at all the same fold read 1ms
 * for the first geometry read after the arm. The mark stays because it is
 * free and a budget census can read it.
 *
 * ONE handler for every cell of every list view, on purpose. It reads
 * everything it needs off the event, so there is nothing to close over — and
 * `addEventListener` de-duplicates by function identity, which is what lets
 * the stamping site below re-add it on every delivery without keeping a second
 * record of which cells are already listening.
 */
export const CV_SKIPPED_ATTRIBUTE = "data-cv-skipped";

export function onCellContentVisibilityChange(event: Event): void {
  const cell = event.currentTarget;
  if (!(cell instanceof HTMLElement)) return;
  // `ContentVisibilityAutoStateChangeEvent` is not in the DOM lib this project
  // builds against, so the one field it adds is read structurally rather than
  // asserted. An engine that fired a bare `Event` here would mark nothing,
  // which is the safe direction: an unmarked cell lands on the `visible` arm.
  const skipped = (event as Event & { skipped?: boolean }).skipped;
  if (skipped === true) cell.setAttribute(CV_SKIPPED_ATTRIBUTE, "");
  else cell.removeAttribute(CV_SKIPPED_ATTRIBUTE);
}
