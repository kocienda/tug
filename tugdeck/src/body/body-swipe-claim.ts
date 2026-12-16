/**
 * body-swipe-claim — a card's page decides, once per gesture, whether a
 * sideways swipe over it belongs to the flow strip.
 *
 * Every card is a body: its own web view, stacked over the shell's. AppKit
 * delivers a scroll over a card to that card's page, so the strip's wheel
 * gesture on the shell's canvas never hears a swipe that starts on a card.
 * Only this page's DOM knows whether something under the pointer scrolls
 * sideways — a wide code block, a table, an editor — so the decision is made
 * here, and the strip's gesture itself stays the shell's: on a claim the page
 * takes the event and tells the host, which hands the rest of the gesture to
 * the shell's web view.
 *
 * The test is the canvas's own: the dominant axis is horizontal (or Shift
 * turns a vertical-only wheel sideways), and no ancestor of the target
 * scrolls sideways, and nothing inside the card took the event for itself.
 * Two more conditions are the card's: no ⌘ or ⌃ is held,
 * which are the modifier-wheel conventions of
 * `use-outer-scroll-on-modifier-wheel.ts`, and the card stands in the flow
 * strip rather than in a rail. A rail never claims.
 *
 * The verdict holds for the whole gesture. A swipe claimed for the strip is
 * the strip's until the next touch, however it drifts; a gesture declined is
 * the card's until the next touch, so a mostly vertical scroll never turns
 * into a strip swipe partway through. A gesture that saw the host's `touched`
 * edge ends on the next one (or, if no edge comes, on the lift guard); a
 * mouse wheel, which has no phases, ends on the strip's idle quiet.
 *
 * Each event the page takes posts `claimSwipe` with the strip-axis delta it
 * took. The first of a gesture is the claim; any that reach the page before
 * the host's latch is in place carry their travel with them, so the strip
 * loses none.
 *
 * @module body/body-swipe-claim
 */

import { postToHost } from "../host/channel";
import { claimSwipeToHost } from "../host/declarations/geometry";
import { FLOW_WHEEL_IDLE_MS, FLOW_WHEEL_LIFT_GUARD_MS } from "../lib/layout-imposer";
import { installScrollPhaseBridge, subscribeScrollPhase } from "../lib/scroll-phase-bridge";

/** What one wheel event and its card say, for the decision. */
export interface SwipeFacts {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  /** Whether an ancestor of the event's target scrolls sideways. */
  readonly sidewaysScroller: boolean;
  /** Whether a handler inside the card already took the event for itself. */
  readonly taken: boolean;
  /** Whether the card stands in the deck's flow strip. */
  readonly inFlow: boolean;
  /** Whether the card is a rail member. */
  readonly rail: boolean;
}

/**
 * The delta along the strip's axis, as the canvas reads it: `deltaX` when it
 * dominates, `deltaY` when Shift turns a vertical-only wheel sideways, else 0.
 * A mostly vertical trackpad swipe carries a little `deltaX` with it, so the
 * dominant axis decides.
 */
export function stripDelta(f: Pick<SwipeFacts, "deltaX" | "deltaY" | "shiftKey">): number {
  if (f.deltaX !== 0 && Math.abs(f.deltaX) > Math.abs(f.deltaY)) return f.deltaX;
  if (f.shiftKey && f.deltaX === 0) return f.deltaY;
  return 0;
}

/** Whose a gesture is: not yet read, the strip's, or the card's. */
export type SwipeVerdict = "open" | "claimed" | "declined";

/**
 * The verdict the first moving event of a gesture earns. An event that
 * moves nothing earns no verdict, and the gesture stays open for the next.
 */
export function decideSwipe(f: SwipeFacts): SwipeVerdict {
  if (f.deltaX === 0 && f.deltaY === 0) return "open";
  if (!f.inFlow || f.rail) return "declined";
  if (f.metaKey || f.ctrlKey) return "declined";
  if (stripDelta(f) === 0) return "declined";
  if (f.sidewaysScroller || f.taken) return "declined";
  return "claimed";
}

/** One gesture as the page reads it. */
export interface SwipeGesture {
  readonly verdict: SwipeVerdict;
  /** Whether the host's `touched` edge opened it: it then ends on the next touch, not on a quiet. */
  readonly touched: boolean;
}

export const NO_SWIPE_GESTURE: SwipeGesture = { verdict: "open", touched: false };

/** What a wheel event does: the gesture after it, whether the page takes the event, and the delta it posts. */
export interface SwipeStep {
  readonly gesture: SwipeGesture;
  readonly take: boolean;
  /** The strip-axis delta to post, or null to post nothing. */
  readonly post: number | null;
}

/**
 * One wheel event through the gesture. A claimed gesture takes every event,
 * drift included, so the card never scrolls under a strip swipe; it posts
 * only the events that move along the strip. A declined gesture takes none.
 */
export function stepSwipe(gesture: SwipeGesture, f: SwipeFacts): SwipeStep {
  const verdict = gesture.verdict === "open" ? decideSwipe(f) : gesture.verdict;
  const next = verdict === gesture.verdict ? gesture : { ...gesture, verdict };
  if (verdict !== "claimed") return { gesture: next, take: false, post: null };
  const delta = stripDelta(f);
  return { gesture: next, take: true, post: delta === 0 ? null : delta };
}

/** Whether an ancestor of `target`, up to the document, scrolls sideways. */
export function hasSidewaysScroller(target: EventTarget | null): boolean {
  let node = target instanceof Element ? target : null;
  while (node !== null && node !== document.documentElement) {
    if (node.scrollWidth - node.clientWidth > 1) {
      const overflow = getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}

/** The card's arrangement facts, read at the moment a gesture is decided. */
export interface SwipeCardFacts {
  readonly inFlow: boolean;
  readonly rail: boolean;
}

/**
 * Listen on `target` (the page's window) for the gestures this card hands
 * the strip. Returns the release.
 */
export function installSwipeClaim(target: Window, card: () => SwipeCardFacts): () => void {
  installScrollPhaseBridge();
  let gesture = NO_SWIPE_GESTURE;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = (): void => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };
  const armEnd = (): void => {
    clearTimer();
    timer = setTimeout(
      () => {
        timer = null;
        gesture = NO_SWIPE_GESTURE;
      },
      gesture.touched ? FLOW_WHEEL_LIFT_GUARD_MS : FLOW_WHEEL_IDLE_MS,
    );
  };
  const onWheel = (event: WheelEvent): void => {
    const facts = card();
    const step = stepSwipe(gesture, {
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      // Read only while the gesture is open: a verdict, once reached, holds.
      sidewaysScroller: gesture.verdict === "open" ? hasSidewaysScroller(event.target) : false,
      taken: event.defaultPrevented,
      inFlow: facts.inFlow,
      rail: facts.rail,
    });
    gesture = step.gesture;
    if (step.take) event.preventDefault();
    if (step.post !== null) postToHost(claimSwipeToHost, { delta: step.post });
    armEnd();
  };
  const unsubscribe = subscribeScrollPhase((edge) => {
    if (edge !== "touched") return;
    clearTimer();
    gesture = { verdict: "open", touched: true };
    armEnd();
  });
  // Bubble phase on the window, so a handler inside the card that takes the
  // wheel for itself has had its say; not passive, so a claim can take it.
  target.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    target.removeEventListener("wheel", onWheel);
    unsubscribe();
    clearTimer();
  };
}
