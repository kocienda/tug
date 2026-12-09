/**
 * zoom-rects — zoom rectangles after the classic Mac OS ones, and the one-slot rect stash the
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
 * Eight outline rectangles, each planted once at its own geometry and left
 * standing where it was planted: nothing interpolates a rectangle's position
 * or size ([B01]), so the run reads as the classic Mac OS zoom, a trail of
 * frames, rather than a box that slides. What it keeps of the classic and
 * what it leaves were settled in the Zoom Rects spike
 * (`spikes/spike-zoom-rects.tsx`) on 2026-12-09, at the user's direction,
 * after the classic run, built figure for figure from Apple's `ZoomRecter`
 * sample, read on the deck as sluggish and coarse:
 *
 * - **Eight frames in 350ms** ({@link ZOOM_STEPS},
 *   {@link ZOOM_RUN_DURATION_MS}). The classic drew fourteen in 600.
 * - **Spaced on an ease-out from source to destination**
 *   ({@link zoomStepFractions}): the frames leave quickly and crowd into the
 *   destination whichever way the run goes, so the eye is carried off the
 *   control and set down on the surface. The first frame is the source's own
 *   box and the last is the destination's.
 * - **Each frame fades up, stands, and fades away**, over three steps of the
 *   run, so about three are up at once. A frame's strength rises with its
 *   place in the run, from under half to full ({@link zoomStepStrength}), so
 *   the last frame is the strongest and stands on the surface's edge.
 * - **A solid 1px pen in the text colour** (`zoom-rects.css`).
 * - **The surface rides the run's last two-fifths.** An arriving surface
 *   fades in over {@link ZOOM_SURFACE_FADE_MS}, starting at
 *   {@link ZOOM_SURFACE_DELAY_MS}, so it is coming up under the last frames
 *   rather than appearing after them. A departing one fades away over the
 *   same length from the run's start, so it is going as the first frames
 *   leave it rather than vanishing and leaving rectangles where it was. The
 *   stylesheet publishes both figures for the surfaces' CSS, and
 *   `overlay-motion.ts`'s `shortenNextExit` is the departing half.
 *
 * Every rectangle's effect is created in the **same frame**, rather than
 * chained on the previous one's `finished` — the sequencing shape
 * `tug-animator.ts` documents. Each effect is the whole run long with no
 * delay, a rectangle's own beat written into its keyframes, and its first
 * keyframe and its last both at 0: the animator commits the value an effect
 * ends on, and an effect with a delay can end a rounding error past its
 * last keyframe, where it reads as the first.
 *
 * Both kinds of run, the update pill's and the naming sheet's, are this one
 * construction in one pen.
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

/** How many frames a run draws. */
export const ZOOM_STEPS = 8;

/**
 * The whole run's unscaled length, in ms, to its last frame gone.
 */
export const ZOOM_RUN_DURATION_MS = 350;

/**
 * A step. A frame is up for three of them and the last frame starts at the
 * eighth, so the run is the frames' steps and two more.
 */
const ZOOM_STEP_MS = ZOOM_RUN_DURATION_MS / (ZOOM_STEPS + 2);

/** The strength of the first frame at its peak; the last is at full. */
const ZOOM_FIRST_STRENGTH = 0.45;

/** The share of the run an arriving or departing surface's fade takes. */
const ZOOM_SURFACE_SHARE = 0.4;

/**
 * How long a surface takes to fade in under a run's tail, or away under its
 * head, unscaled.
 *
 * Cross-reference: `--tugx-zoom-surface-fade` in `zoom-rects.css`.
 */
export const ZOOM_SURFACE_FADE_MS = ZOOM_RUN_DURATION_MS * ZOOM_SURFACE_SHARE;

/**
 * How long an arriving surface waits before its fade, unscaled: the run less
 * the fade, so the two end together.
 *
 * Cross-reference: `--tugx-zoom-surface-delay` in `zoom-rects.css`.
 */
export const ZOOM_SURFACE_DELAY_MS = ZOOM_RUN_DURATION_MS - ZOOM_SURFACE_FADE_MS;

/**
 * The two kinds of run: `pill`, the update pill and wizard, and `sheet`, the
 * workspace naming sheet. They are one construction in one pen; the kind is
 * on the layer as `data-kind`, for a reader that wants to tell them apart.
 */
export type ZoomRunKind = "pill" | "sheet";

/**
 * Each frame's fraction of the way from the source to the destination, in
 * the order drawn: a cubic ease-out over the frames, so the first is 0, the
 * last is 1, and the steps between shrink as the run nears the destination.
 * The same whichever way the run goes, since it is measured from the source.
 */
export function zoomStepFractions(): number[] {
  const fractions: number[] = [];
  for (let i = 0; i < ZOOM_STEPS; i += 1) {
    const t = i / (ZOOM_STEPS - 1);
    fractions.push(1 - Math.pow(1 - t, 3));
  }
  return fractions;
}

/** The frame at `fraction` of the way from `from` to `to`, edge by edge. */
export function zoomStepRect(from: ZoomRect, to: ZoomRect, fraction: number): ZoomRect {
  // The ends are the rects themselves.
  if (fraction <= 0) return from;
  if (fraction >= 1) return to;
  const at = (a: number, b: number): number => a + (b - a) * fraction;
  const left = at(from.left, to.left);
  const top = at(from.top, to.top);
  const right = at(from.left + from.width, to.left + to.width);
  const bottom = at(from.top + from.height, to.top + to.height);
  return { left, top, width: right - left, height: bottom - top };
}

/** Frame `index`'s strength at its peak: rising evenly from the first frame's to full. */
export function zoomStepStrength(index: number): number {
  return ZOOM_FIRST_STRENGTH + ((1 - ZOOM_FIRST_STRENGTH) * index) / (ZOOM_STEPS - 1);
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

/** `rect` as the inline styles a rectangle is placed with, in layout px. */
function placement(rect: ZoomRect): Record<string, string> {
  return {
    left: `${layoutPxOf(rect.left)}px`,
    top: `${layoutPxOf(rect.top)}px`,
    width: `${layoutPxOf(rect.width)}px`,
    height: `${layoutPxOf(rect.height)}px`,
  };
}

/** The run: a rectangle per step, each fading up, standing, and fading away. */
function plantFrames(host: HTMLElement, from: ZoomRect, to: ZoomRect): Promise<void>[] {
  const rects = zoomStepFractions().map((fraction, i) => {
    const el = makeRect(i);
    Object.assign(el.style, placement(zoomStepRect(from, to, fraction)));
    host.appendChild(el);
    return el;
  });

  // Every effect is created here, in this frame, and every one is the whole
  // run long with no delay: a rectangle's beat is written into its keyframes,
  // off until its step, up over half a step, standing a step, and going over
  // a step and a half. The stylesheet's `opacity: 0` is what it wears
  // otherwise. See the header for why there is no delay.
  return rects.map((el, i) => {
    const step = ZOOM_STEP_MS / ZOOM_RUN_DURATION_MS;
    const start = i * step;
    const peak = zoomStepStrength(i);
    return animate(
      el,
      [
        { opacity: 0, offset: 0 },
        { opacity: 0, offset: start },
        { opacity: peak, offset: start + step / 2 },
        { opacity: peak, offset: start + (step * 3) / 2 },
        { opacity: 0, offset: Math.min(1, start + step * 3) },
        { opacity: 0, offset: 1 },
      ],
      { duration: ZOOM_RUN_DURATION_MS, easing: "linear" },
    ).finished;
  });
}
