/**
 * Middle truncation — one line that gives up its middle and keeps both ends.
 *
 * A command, a path and a test's name all say what they act on at the END,
 * which is what an end ellipsis throws away. CSS cannot cut a middle, so a run
 * carries both readings of itself: the whole text, and a shortened one written
 * here when the whole does not fit. `data-truncated` on the run says which is
 * showing. The whole text stays in the DOM either way, so assistive
 * technology, Find and a copy still get all of it.
 *
 * The host owns the markup and its CSS: a clipping `run` holding a `full` span
 * React fills and a `cut` span React leaves empty.
 *
 * Laws: [L06] the swap is an attribute and text written to the DOM, never
 *       React state
 *
 * @module components/tugways/internal/middle-truncation
 */

import React from "react";

import { faceLoaded, textMeasurer, whenFaceLoaded } from "@/lib/font-metrics";
import { heldResizeObserver } from "@/lib/gesture-scope";

/** What a middle truncation puts between the two surviving ends. */
const ELLIPSIS = "…";

/**
 * The fewest characters an ellipsis may stand in for. Standing in for one is
 * not a truncation — it is a stray mark dropped mid-word to buy a pixel. Below
 * this the run keeps its full text and lets the CSS ellipsis handle the
 * overrun, which at that margin is a character or two off the end.
 */
const MIN_ELIDED = 3;

export interface MiddleTruncationRefs {
  runRef: React.RefObject<HTMLSpanElement | null>;
  fullRef: React.RefObject<HTMLSpanElement | null>;
  cutRef: React.RefObject<HTMLSpanElement | null>;
}

/**
 * Measures the full text against the width its run was given and, when it
 * overruns, writes the shortened text into the cut span and sets
 * `data-truncated` on the run. `headFraction` is the share of the surviving
 * characters that go before the ellipsis.
 *
 * The measurement runs on the real face via a canvas, not by trial layout, so
 * the binary search costs nothing in reflow. It re-runs when the text changes
 * and when the width does (a `ResizeObserver` on the run's parent — the
 * parent, because the run itself may shrink to whatever it was just given and
 * would observe its own answer).
 *
 * Order matters at both ends: nothing is measured until the run's OWN face has
 * loaded — an unloaded face measures as its fallback and would truncate to the
 * wrong length, and `document.fonts.ready` does not promise that (see
 * `lib/font-metrics.ts`) — and every pass restores the full text before
 * reading, so the width it reads is the space available rather than the space
 * last taken.
 */
export function useMiddleTruncation(
  { runRef, fullRef, cutRef }: MiddleTruncationRefs,
  headFraction: number,
  enabled: boolean = true,
): void {
  const lastTextRef = React.useRef<string | null>(null);

  const measure = React.useCallback((): void => {
    const run = runRef.current;
    const full = fullRef.current;
    const cut = cutRef.current;
    if (run === null || full === null || cut === null) return;

    const text = full.textContent ?? "";
    lastTextRef.current = text;
    // Read the budget with the FULL text showing: in that state the run
    // occupies exactly the width it can have.
    delete run.dataset.truncated;
    if (!enabled || text.length === 0) return;
    const budget = run.clientWidth;
    if (budget === 0 || run.scrollWidth <= budget + 0.5) return;

    const width = textMeasurer(run);
    if (width === null) return;
    const keep = longestFit(text, budget, headFraction, width);
    if (keep === null || text.length - keep < MIN_ELIDED) return;
    cut.textContent = cutMiddle(text, keep, headFraction);
    run.dataset.truncated = "true";
  }, [runRef, fullRef, cutRef, headFraction, enabled]);

  // Words that take the place of others are measured before they are painted,
  // or the cut of the last ones would show in their place for a frame.
  React.useLayoutEffect(() => {
    const run = runRef.current;
    const text = fullRef.current?.textContent ?? "";
    if (run === null || lastTextRef.current === null || text === lastTextRef.current) return;
    if (faceLoaded(run, text)) measure();
  });

  // Text changes arrive as renders; width changes arrive from the observer.
  // Comparing the text first keeps an unrelated re-render from forcing the
  // synchronous layout `measure` reads.
  React.useEffect(() => {
    const run = runRef.current;
    if (run === null) return;
    const text = fullRef.current?.textContent ?? "";
    if (text === lastTextRef.current) return;
    void whenFaceLoaded(run, text).then(measure);
  });

  React.useEffect(() => {
    const run = runRef.current;
    const parent = run?.parentElement ?? null;
    if (run === null || parent === null) return;
    // Held by the motion gate: the run re-truncates once, at the land, not
    // at every width a tweening frame passes through.
    const observer = heldResizeObserver(() => {
      measure();
    });
    observer.observe(parent);
    void whenFaceLoaded(run, run.textContent ?? "").then(measure);
    return () => {
      observer.disconnect();
    };
  }, [runRef, measure]);
}

/** `keep` of `text`'s characters around an ellipsis, split by `headFraction`. */
export function cutMiddle(text: string, keep: number, headFraction: number): string {
  const head = Math.ceil(keep * headFraction);
  return text.slice(0, head) + ELLIPSIS + text.slice(text.length - (keep - head));
}

/**
 * How many of `text`'s characters can survive around an ellipsis within
 * `budget`, or null if even the bare ellipsis will not fit. Binary search —
 * the width function is a canvas measure, so a probe costs no layout.
 */
export function longestFit(
  text: string,
  budget: number,
  headFraction: number,
  width: (s: string) => number,
): number | null {
  if (width(ELLIPSIS) > budget) return null;
  let lo = 0;
  let hi = text.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (width(cutMiddle(text, mid, headFraction)) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
