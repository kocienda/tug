/**
 * rail-fit-press — a rail card fitted to what a press opened, as pure code.
 *
 * A rail card that grows and shrinks with its sections asks the shell for one
 * height per press: everything its scroller will hold once the toggled
 * section has finished opening or closing, when its room allows, and all its
 * room when it does not. Then it scrolls as little as brings what the press
 * opened into view. The shell pays the height out of the neighbours' slack
 * (`applyRailAsk`), so the card asks and never moves a seam itself.
 *
 * This module holds the decisions; `useRailFit` reads the page and sends the
 * answer. It reads no element and writes none.
 *
 * @module lib/rail-fit-press
 */

/**
 * The scroller height of a card that fits its content: everything it holds
 * when it has the room for it, and all the room when it has not. So the card
 * shows everything whenever it can, never stands short of its room while
 * something is hidden, and stands below its rest only when all it holds is
 * shown.
 */
export function railFitHeight(content: number, room: number): number {
  return Math.min(room, content);
}

/**
 * The member height to ask for, given the fitted scroller `height` and the
 * card's `chrome` (its member height less its scroller's): `null` when that
 * is the card's rest, so a press that brings the card back to where the
 * rail's division stands drops the ask and the division stands alone.
 */
export function railFitAsk(height: number, chrome: number, rest: number): number | null {
  const member = height + chrome;
  return Math.abs(member - rest) <= 0.5 ? null : member;
}

/** Where a rail member's top edge holds, as the shell publishes it (`RailRoom`). */
export interface RailFitEdge {
  /** The member's height at rest. */
  rest: number;
  /** The most it can stand at with its top edge where it rests. */
  below: number;
  /** Whether it is the rail's last member, whose every ask moves its top. */
  last: boolean;
}

/**
 * How far above its rest the member's top edge stands at `member`: the shell
 * pays a growth from the members below first and only then from above, and
 * pays a last member's every change at its top.
 */
function topRise(member: number, edge: RailFitEdge): number {
  return edge.last ? member - edge.rest : Math.max(0, member - edge.below);
}

/**
 * Whether moving the member from `now` to `member` moves its top edge, the
 * edge every header in the card hangs from. A move that does not is the
 * card's bottom edge alone, which rides the section's own animation; a move
 * that does would shift the pressed header, so it waits for the section to
 * finish.
 */
export function railFitMovesTop(now: number, member: number, edge: RailFitEdge): boolean {
  return Math.abs(topRise(member, edge) - topRise(now, edge)) > 0.5;
}

/** What the scroll rule reads, in the scroller's content px. */
export interface RailFitScrollInputs {
  /** Where the scroller is scrolled to now. */
  at: number;
  /** Everything the scroller holds, once the press has settled. */
  content: number;
  /** The height the scroller is moving to. */
  height: number;
  /** The top of what the press opened, in the scroller's content. */
  top: number;
  /** Its bottom, once it has finished opening. */
  bottom: number;
  /** Height held over the scroller's top, which the top must clear (a sticky header). */
  inset: number;
}

/**
 * Where a fitted card scrolls to after a press: nowhere when it shows
 * everything, and otherwise as little as brings what the press opened into
 * view. A bottom below the scroller's end comes up to it; a top above what is
 * held over the scroller's top comes down to just under it; and when what was
 * opened is taller than the scroller, its top wins.
 */
export function railFitScroll(i: RailFitScrollInputs): number {
  const most = Math.max(0, i.content - i.height);
  if (most === 0) return 0;
  let to = i.at;
  if (to < i.bottom - i.height) to = i.bottom - i.height;
  if (to > i.top - i.inset) to = i.top - i.inset;
  return Math.max(0, Math.min(most, to));
}

/** One section in motion: the height it stands at now, and where it is going. */
export interface SectionInFlux {
  /** Its height this frame. */
  now: number;
  /** Its height once its animation ends: its own height opening, 0 closing. */
  target: number;
}

/**
 * How much the scroller's content still has to change before every section
 * in motion has finished: the sum of each one's remaining travel. Read in the
 * press's frame, it is what lets the card ask for the height it will hold
 * rather than the height it holds mid-animation.
 */
export function railFitPending(sections: readonly SectionInFlux[]): number {
  let pending = 0;
  for (const s of sections) pending += s.target - s.now;
  return pending;
}
