/**
 * zoom-rects — classic Mac OS zoom rectangles, and the one-slot rect stash the
 * two sides of a zoom use to find each other.
 *
 * The update pill and the `UpdateTug` wizard share no parent, and the pill
 * unmounts in the same commit that mounts the wizard ([F01]) — so whichever
 * side arrives cannot measure the side that left. This module is the answer to
 * both halves of that: a **stash** the departing side writes and the arriving
 * side claims ([B03]), and a **run** of outline rectangles from a source rect to
 * a destination rect ([B02]).
 *
 * # The stash
 *
 * One slot, written by {@link stashZoomRect} and taken by {@link claimZoomRect}.
 * A claim empties it. A stash nobody claims is swept one tick after it was
 * written, which is what keeps a refused pill click ([F04]) or a close with no
 * returning pill ([F05]) from planting a zoom on some unrelated later mount. One
 * tick — a task, not a microtask — because the claimant's layout effect runs
 * inside React's flush of the same event, and a microtask would fire before it.
 *
 * # The run
 *
 * The run is the classic Mac OS `ZoomRect`, figure for figure, as Apple's own
 * `ZoomRecter` sample draws it (`kNumSteps 14`, `kRectsVisible 4`,
 * `kZoomRatio .7`, `kDelayTicks 1`):
 *
 * - **Fourteen frames**, each a rectangle planted once at its own geometry.
 *   Nothing interpolates position or size ([B01]).
 * - **Geometric spacing from the small rectangle.** A frame stands at a
 *   fraction of the way from the smaller rect to the larger, and each
 *   fraction is the last times 6/5 growing, or times 5/6 shrinking. So the
 *   frames crowd at the *small* end in both directions, and a run growing
 *   starts slow and leaps, and one shrinking leaps and settles. The fractions
 *   run from 0 to 1: the first frame is the source's own box and the last
 *   is the destination's ({@link zoomStepFractions}). Two departures from
 *   the sample, both of 2026-12-08. Its ratio is 0.7, which spends its first
 *   six frames within a few pixels of the small rect; at two ticks a step
 *   that was a fifth of a second of standing still, so the ratio is 5/6.
 *   And its ladder touches neither rect, which at that ratio left a run home
 *   stopping visibly short, so the ladder is stretched to both. This
 *   reverses [B02]'s bunching toward the destination, which rested on
 *   [F08], a recollection the brief marked not verified.
 * - **Each edge truncated to a whole pixel** of its travel, as the sample's
 *   `(short)` cast does, so the first frames near the small rect can coincide.
 * - **Four frames up at once**, every one at full strength. A frame is drawn,
 *   stands four steps, and is erased; nothing fades.
 * - **Two ticks a step**, a thirtieth of a second: fourteen steps to draw and
 *   four more to erase the last, eighteen steps, 600ms. The sample waits one
 *   tick; at one, each frame was glimpsed rather than seen and the run did
 *   not read as a zoom, so the clock was halved on 2026-12-08 and nothing
 *   else about the run changed.
 * - **A gray pen.** The original drew in the 50 % gray pattern, XORed onto the
 *   screen, which on a plain surface is a line of alternate pixels. The
 *   stylesheet draws that line: a stroke masked to a checkerboard anchored to
 *   the layer, as the pattern was anchored to the screen. The XOR itself
 *   cannot be had, since the layer is in a page of its own over the cards'.
 *
 * Every rectangle's effect is created in the **same frame**, rather than
 * chained on the previous one's `finished` — the sequencing shape
 * `tug-animator.ts` documents. Each effect is the whole run long, and a
 * rectangle's step is a pair of keyframes in it, half a tick past the step,
 * so on a 60Hz display every frame's sample falls clear of a step's edge
 * and a rectangle never arrives a frame early or leaves a frame late.
 *
 * Both runs are this one construction. The naming sheet's once travelled, a
 * lead and its echoes tweened from box to box, tuned on the user's deck on
 * 2026-11-12; that was reversed on 2026-12-08 at the user's direction, for
 * the classic run everywhere, in one pen.
 *
 * # Where the layer lives
 *
 * The canvas overlay root, which is also where the pill portals and where
 * `update-tug.tsx` points its Radix portal — so the layer, the scrim and the
 * wizard panel are siblings in one stacking context, and the layer's 99992
 * clears the scrim's 99990 and the content's 99991 ([B08]). The root is
 * `position: fixed; inset: 0` inside the deck root, so a child positioned
 * from `left`/`top` is positioned in the root's layout px: the coordinates
 * `getBoundingClientRect()` reports, divided by View › Zoom's factor.
 *
 * The root owns the lifecycle too: the module watches the canvas overlay
 * registry, and a canvas that goes away takes any standing rectangles with it
 * ([B08]).
 *
 * # Reduced motion
 *
 * When `isTugMotionEnabled()` is false, or the timing scale is zero, the run
 * plants nothing and reports that it planted nothing ([B09]). The caller's
 * contract is that it then sets no `data-zoom`, so the CSS delay keyed on that
 * attribute never applies and the 0s-animation hazard [F07] records never
 * arises. The snap is the zoom.
 *
 * The rectangles are `pointer-events: none` and pure decoration: a run can be
 * dropped at any moment and nothing waits on it ([B06], D6).
 *
 * Laws: [L13] programmatic, multi-element motion goes through TugAnimator;
 * [L14] TugAnimator stays out of Radix's enter and exit lifecycle — this module
 * touches neither.
 *
 * @module components/chrome/zoom-rects
 */

import "./zoom-rects.css";

import * as canvasOverlayRegistry from "@/lib/canvas-overlay-registry";
import { afterGesture } from "@/lib/gesture-scope";
import { layoutPxOf } from "@/lib/page-zoom-store";

import { animate } from "../tugways/tug-animator";
import { getTugTiming, isTugMotionEnabled } from "@/lib/scale-timing";

// ---------------------------------------------------------------------------
// The run's constants
// ---------------------------------------------------------------------------

/** How many frames a run draws: `kNumSteps`. */
export const ZOOM_STEPS = 14;

/** How many frames are up at once, each for this many ticks: `kRectsVisible`. */
export const ZOOM_RECTS_VISIBLE = 4;

/**
 * The spacing's ratio: each frame's fraction of the way from the small rect
 * to the large is this times the next larger frame's. The sample's
 * `kZoomRatio` is 0.7; see the header for why this is gentler.
 */
export const ZOOM_RATIO = 5 / 6;

/** A tick, a sixtieth of a second, unscaled. */
const ZOOM_TICK_MS = 1000 / 60;

/** How many ticks a step waits. The sample's `kDelayTicks` is 1; see the header. */
const ZOOM_STEP_TICKS = 2;

/**
 * The whole run's unscaled length, in ms: fourteen steps that draw and four
 * more that erase the last frames.
 *
 * Cross-reference: `--tugx-zoom-run-duration` in `zoom-rects.css` must carry
 * the same number — it is what the arriving surfaces delay their reveal by.
 */
const ZOOM_RUN_DURATION_MS = (ZOOM_STEPS + ZOOM_RECTS_VISIBLE) * ZOOM_STEP_TICKS * ZOOM_TICK_MS;

/**
 * The two kinds of run: `pill`, the update pill and wizard, and `sheet`, the
 * workspace naming sheet. They are one construction in one pen; the kind is
 * on the layer as `data-kind`, for a reader that wants to tell them apart.
 */
export type ZoomRunKind = "pill" | "sheet";

/**
 * A run's whole unscaled length, in ms, to its last rectangle going out — for
 * a caller that sequences its own motion after the run. TugAnimator scales a
 * delay by the timing setting, so the figure is passed to it bare. The same
 * for both kinds.
 */
export function zoomRunDurationMs(_kind: ZoomRunKind): number {
  return ZOOM_RUN_DURATION_MS;
}

/**
 * Each frame's fraction of the way from the small rect to the large, in the
 * order drawn: the geometric ladder `ratio^(steps-1) … ratio^0`, moved and
 * stretched so its first rung is 0 and its last is 1. So a run's first frame
 * is the source's own box and its last is the destination's, whichever way
 * it goes, and between them each step is 6/5 the one before it growing and
 * 5/6 shrinking, which is the same ladder walked down.
 *
 * The sample's own ladder touches neither end: it starts a rung out from the
 * small rect and stops a rung short of the large. With a ratio gentle enough
 * for its first frames to be told apart, those rungs are 8 % and 17 % of the
 * trip, and a run home stopped visibly short of the control it was going
 * to. The ends were pinned on 2026-12-08, at the user's direction.
 */
export function zoomStepFractions(growing: boolean): number[] {
  const floor = Math.pow(ZOOM_RATIO, ZOOM_STEPS - 1);
  const fractions: number[] = [];
  for (let i = 0; i < ZOOM_STEPS; i += 1) {
    fractions.push((Math.pow(ZOOM_RATIO, ZOOM_STEPS - 1 - i) - floor) / (1 - floor));
  }
  return growing ? fractions : fractions.reverse();
}

/**
 * The frame at `fraction` of the way from `small` to `large`: each edge is
 * the small rect's plus its travel truncated to a whole pixel, the sample's
 * `CalcRect` and its `(short)` cast.
 */
export function zoomStepRect(small: ZoomRect, large: ZoomRect, fraction: number): ZoomRect {
  // The ends are the rects themselves, whatever their fractions of a pixel.
  if (fraction <= 0) return small;
  if (fraction >= 1) return large;
  const edge = (a: number, b: number): number => a + Math.trunc((b - a) * fraction);
  const left = edge(small.left, large.left);
  const top = edge(small.top, large.top);
  const right = edge(small.left + small.width, large.left + large.width);
  const bottom = edge(small.top + small.height, large.top + large.height);
  return { left, top, width: right - left, height: bottom - top };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A viewport rectangle, in the coordinates `getBoundingClientRect()` reports.
 * The layer's `position: fixed; inset: 0` box positions its children in the
 * deck root's layout px, so the one conversion is where a run writes its
 * rectangles' styles (`layoutPxOf`).
 */
export interface ZoomRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

// ---------------------------------------------------------------------------
// The stash
// ---------------------------------------------------------------------------

let stashedRect: ZoomRect | null = null;
/** Bumped by every stash and claim, so a sweep only clears the stash it was armed for. */
let stashGeneration = 0;

/** Measure `el` and stash its rect for whichever side arrives next ([B03]). */
export function stashZoomRect(el: Element): void {
  const box = el.getBoundingClientRect();
  stashedRect = {
    top: box.top,
    left: box.left,
    width: box.width,
    height: box.height,
  };
  const generation = ++stashGeneration;
  // One task after the gesture's held React tells are released, not one task
  // after the stash: a pointer gesture holds the claimant's commit past the
  // next paint (`gesture-scope.ts`), so a sweep timed from the stash fires
  // before the claimant mounts and its claim finds nothing. Under no pending
  // scope `afterGesture` runs inline and this is one task, as before — not one
  // microtask, because the claimant's layout effect runs inside React's flush
  // of the event that stashed, and a microtask would beat it.
  afterGesture(() => {
    setTimeout(() => {
      if (generation === stashGeneration) stashedRect = null;
    }, 0);
  });
}

/**
 * Take the stashed rect, emptying the slot. Returns `null` when there is
 * nothing to claim, which is the ordinary case for a wizard raised by the Tug
 * menu or by Sparkle ([B04]) and for a pill mounting on its own.
 */
export function claimZoomRect(): ZoomRect | null {
  const claimed = stashedRect;
  stashedRect = null;
  stashGeneration += 1;
  return claimed;
}

// ---------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------

let layer: HTMLDivElement | null = null;
let unsubscribeFromCanvas: (() => void) | null = null;

/**
 * The run in flight, by token. A run that lands checks that it is still the
 * current one before it sweeps, so a run started while an older one was still
 * fading does not have its rectangles removed by the older one's completion.
 */
let runToken = 0;

/**
 * Create the layer on first use, parent it to the canvas overlay root, and
 * start watching the registry. Returns `null` when no root is registered —
 * there is no canvas to decorate, so there is no run.
 */
function ensureLayer(): HTMLDivElement | null {
  const root = canvasOverlayRegistry.getRoot();
  if (root === null) return null;
  if (layer !== null && layer.parentNode === root) return layer;
  if (layer !== null) layer.remove();
  const el = document.createElement("div");
  el.className = "tugx-zoom-rects-layer";
  el.dataset.slot = "zoom-rects";
  root.appendChild(el);
  layer = el;

  // A canvas that goes away takes any standing rectangles with it ([B08]). The
  // layer would go with the root's own removal, but the module's handle to it
  // has to be dropped too, and a run still in flight has to stop sweeping a
  // layer that is no longer anybody's.
  unsubscribeFromCanvas = canvasOverlayRegistry.subscribe(() => {
    if (canvasOverlayRegistry.getRoot() !== root) clearZoomRects();
  });

  return el;
}

/**
 * Remove every rectangle standing, and retire the layer. Called before a new
 * run plants, when a run lands, and when the canvas unmounts.
 */
export function clearZoomRects(): void {
  runToken += 1;
  if (layer !== null) {
    layer.remove();
    layer = null;
  }
  if (unsubscribeFromCanvas !== null) {
    unsubscribeFromCanvas();
    unsubscribeFromCanvas = null;
  }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * Whether a run started now would plant: motion on and a non-zero timing
 * scale. The same test {@link runZoomRects} makes first, for a side that has
 * to decide something before the run is started by somebody else — the
 * update wizard, whose close zooms home only when the pill that claims its
 * rect would actually run.
 */
export function zoomRunsCanPlant(): boolean {
  return isTugMotionEnabled() && getTugTiming() !== 0;
}

/**
 * Run the rectangles from `from` to `to`.
 *
 * Returns `true` when rectangles were planted and `false` when reduced motion or
 * a zero timing scale means the run is a no-op ([B09]) — the caller uses the
 * answer to decide whether to set `data-zoom` on the arriving element.
 *
 * Pure decoration: nothing is returned to await, and dropping the run costs the
 * caller nothing ([B06]).
 */
export function runZoomRects(from: ZoomRect, to: ZoomRect, kind: ZoomRunKind = "pill"): boolean {
  if (!zoomRunsCanPlant()) return false;

  // A new run clears whatever the last one left standing ([B08]). This bumps
  // the token, so the token read below is the new run's.
  clearZoomRects();
  const host = ensureLayer();
  if (host === null) return false;
  const token = runToken;
  host.dataset.kind = kind;

  void Promise.allSettled(plantFrames(host, from, to)).then(() => {
    if (runToken === token) clearZoomRects();
  });

  return true;
}

/** A rectangle element for the layer, not yet placed. */
function makeRect(index: number): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "tugx-zoom-rect";
  el.dataset.slot = "zoom-rect";
  el.dataset.index = String(index);
  return el;
}

/**
 * `rect` as the inline styles a rectangle is placed with, in layout px. The
 * mask's position is the rect's own origin undone, which anchors every
 * rectangle's checkerboard to the layer, as the gray pattern was anchored to
 * the screen.
 */
function placement(rect: ZoomRect): Record<string, string> {
  const left = layoutPxOf(rect.left);
  const top = layoutPxOf(rect.top);
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${layoutPxOf(rect.width)}px`,
    height: `${layoutPxOf(rect.height)}px`,
    maskPosition: `${-left}px ${-top}px`,
  };
}

/** A rect's area, which says which end of a run is the small one. */
function areaOf(rect: ZoomRect): number {
  return rect.width * rect.height;
}

/** The run: a rectangle per step, each up for its four ticks at full strength. */
function plantFrames(host: HTMLElement, from: ZoomRect, to: ZoomRect): Promise<void>[] {
  const growing = areaOf(to) >= areaOf(from);
  const small = growing ? from : to;
  const large = growing ? to : from;

  const rects = zoomStepFractions(growing).map((fraction, i) => {
    const el = makeRect(i);
    Object.assign(el.style, placement(zoomStepRect(small, large, fraction)));
    host.appendChild(el);
    return el;
  });

  // Every effect is created here, in this frame, and every one is the whole
  // run long with no delay: a rectangle's own step is written into its
  // keyframes, off until its step, at full strength for four steps, off
  // again to the end, each change a doubled offset. The stylesheet's
  // `opacity: 0` is what it wears otherwise. Nothing fades, in or out.
  //
  // The shape is for the animator's last act, which commits the value an
  // effect stands at when it finishes. An effect with a delay ends at
  // `delay + duration`, and for some rectangles that sum lands a rounding
  // error past the end, where the effect reads as the start of a second
  // iteration: an effect that began at full strength was then committed at
  // full strength and stood to the run's end. Here the end is the duration
  // itself, and the first keyframe and the last are both 0.
  const totalTicks = (ZOOM_STEPS + ZOOM_RECTS_VISIBLE) * ZOOM_STEP_TICKS + 1;
  return rects.map((el, i) => {
    // Half a tick past its step; see the header.
    const on = (i * ZOOM_STEP_TICKS + 0.5) / totalTicks;
    const off = on + (ZOOM_RECTS_VISIBLE * ZOOM_STEP_TICKS) / totalTicks;
    return animate(
      el,
      [
        { opacity: 0, offset: 0 },
        { opacity: 0, offset: on },
        { opacity: 1, offset: on },
        { opacity: 1, offset: off },
        { opacity: 0, offset: off },
        { opacity: 0, offset: 1 },
      ],
      { duration: totalTicks * ZOOM_TICK_MS, easing: "linear" },
    ).finished;
  });
}
