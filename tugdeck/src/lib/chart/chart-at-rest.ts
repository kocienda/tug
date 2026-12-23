/**
 * `chart-at-rest` — charts cut short by the card's width are laid out again
 * when a bullseye has come to rest.
 *
 * A chart is compiled at the width its host has, and CSS only ever scales it
 * after that. Bullseye is the one gesture that gives a card's figures more
 * room and then takes it back, so it is the one that lays them out again: a
 * chart that asked for more than the card had gets it on the way in, and on
 * the way out is drawn for the narrow card rather than shrunk into it, text
 * and all. No other resize does this.
 *
 * **At rest, never in motion.** The turn is owed a pass, and the pass waits
 * for the crossing to land, or, where the card changes width with no crossing
 * or not at all, for the page's width to have stood still. A pass that ran
 * before the card had moved, and found nothing to do, leaves the turn owed.
 * A card with no way to go, as one already Wide has none, owes nothing after
 * its pass: the next resize is the user's own, and scales.
 *
 * **The reader does not move.** The pass is bracketed by a resize episode, so
 * every scroller holds its place while the figures' heights change. Which
 * charts it touches is `relayWidth`'s answer: one that has the width it asked
 * for is left alone, and with none to lay out no episode is opened.
 *
 * Laws: [L06] the picture is DOM, replaced in place; [L27] the listeners and
 * the timer are released with the surface that asked.
 *
 * @module lib/chart/chart-at-rest
 */

import { onBodyCrossing, type BodyCrossingPhase } from "@/lib/body-crossing-signal";
import { onBullseyeTurn } from "@/lib/bullseye-column-signal";
import { figureRelayWidth, relayFigure, RENDERED_CHART_SELECTOR } from "@/lib/chart/render-chart";
import { beginResizeEpisode } from "@/lib/resize-episode";

/** How long after a crossing lands the pass runs: past the land's own work. */
export const AFTER_LAND_MS = 50;

/** How long the page's width stands still, with no crossing, to be at rest. */
export const AT_REST_MS = 250;

export interface RestDeps {
  readonly setTimer: (cb: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /** Lay out what the new width calls for; returns how many figures that was. */
  readonly pass: () => number;
}

export interface RestTracker {
  /** The page entered or left its bullseye column, or was given another width in it; `moving` when the card has still to get there. */
  turned(moving: boolean): void;
  crossing(phase: BodyCrossingPhase): void;
  resized(): void;
  release(): void;
}

/** When the pass a turn owes is run. Pure of the page, so it runs as data in a test. */
export function createRestTracker(deps: RestDeps): RestTracker {
  let owed = false;
  let moved = false;
  let crossing = false;
  let timer: unknown = null;
  const disarm = (): void => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };
  const arm = (ms: number): void => {
    disarm();
    if (!owed || crossing) return;
    timer = deps.setTimer(() => {
      timer = null;
      const laid = deps.pass();
      if (moved || laid > 0) owed = false;
    }, ms);
  };
  return {
    turned: (moving) => {
      owed = true;
      moved = !moving;
      arm(AT_REST_MS);
    },
    crossing: (phase) => {
      crossing = phase === "begin";
      moved = true;
      arm(AFTER_LAND_MS);
    },
    resized: () => {
      moved = true;
      arm(AT_REST_MS);
    },
    release: disarm,
  };
}

/** Lay out again every chart in `root` the card's new width calls for, the reader held in place. */
export function relayFigures(root: HTMLElement): number {
  const due: { figure: HTMLElement; width: number }[] = [];
  for (const figure of root.querySelectorAll<HTMLElement>(RENDERED_CHART_SELECTOR)) {
    const width = figureRelayWidth(figure);
    if (width !== null) due.push({ figure, width });
  }
  if (due.length === 0) return 0;
  const episode = beginResizeEpisode(document.getElementById("deck-container") ?? document.body, 0);
  try {
    for (const { figure, width } of due) relayFigure(figure, width);
  } finally {
    episode.end();
  }
  return due.length;
}

/** Keep the charts in `root` laid out for the card across every bullseye. Returns the release. */
export function relayFiguresAtRest(root: HTMLElement): () => void {
  const tracker = createRestTracker({
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    pass: () => relayFigures(root),
  });
  window.addEventListener("resize", tracker.resized);
  const releases = [
    onBullseyeTurn(tracker.turned),
    onBodyCrossing(tracker.crossing),
    () => window.removeEventListener("resize", tracker.resized),
    tracker.release,
  ];
  return () => {
    for (const release of releases) release();
  };
}
