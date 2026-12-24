/**
 * session-load-control-bar-state — the pure state behind the permanent Z0
 * strip in the dev transcript ([recency P09]).
 *
 * The strip is a **permanent fixture** at the top of the transcript — it
 * never mounts/unmounts, so the transcript never hops when it would once
 * have appeared or disappeared. It carries one of two contents:
 *
 *   - **loading** — a cold restore or a load-previous is in flight (plus a
 *     brief dwell tail after the last progress tick), shown as a
 *     determinate progress bar over a modal (inert + scrimmed) region.
 *   - **metadata** — the steady state: "Session created <datetime>" on the
 *     left, "Turns displayed X of Y" + a "Load N more" / "All loaded"
 *     status on the right, or that part of it could not be loaded.
 *
 * {@link deriveControlBarState} is the trivial mode selector (loading wins
 * over metadata). {@link deriveLoadStatus} is the pure turns math for the
 * metadata row's right side. Neither holds React/DOM.
 *
 * @module components/tugways/cards/session-load-control-bar-state
 */

import type { TurnOrigin } from "@/lib/code-session-store/types";
import { isInkOrigin } from "@/lib/code-session-store/types";

/** Which load is in flight (drives progress source). */
export type ControlBarLoadKind = "restore" | "previous";

/** The strip's resolved content mode. The strip is always visible, so
 *  there is no "hidden" — the metadata row is the resting content. */
export type ControlBarState = { kind: "metadata" } | { kind: "loading" };

export interface ControlBarInputs {
  /** Progress is displayed: a load is in flight, or the host is within the
   *  dwell tail that holds the bar a beat past the final progress tick. */
  loadingDisplay: boolean;
}

/**
 * Resolve the strip's content mode. Loading (a restore / load-previous, or
 * its dwell tail) takes the strip; otherwise it shows the metadata row.
 */
export function deriveControlBarState(input: ControlBarInputs): ControlBarState {
  return input.loadingDisplay ? { kind: "loading" } : { kind: "metadata" };
}

/**
 * Claude turns among the loaded rows. Ink turns — shell exchanges (`#s`)
 * and refs runs (`#r`) — ride the same transcript as non-context ink
 * ([D111]) and are not conversation turns, so they must not count toward
 * the `X of Y` metric whose `Y` is the segmentation engine's Claude-turn
 * count. Counting them reads a shell-heavy session as "83 of 68".
 */
export function countClaudeTurns(
  transcript: ReadonlyArray<{ origin?: string }>,
): number {
  return transcript.reduce(
    (n, turn) => (turn.origin !== undefined && isInkOrigin(turn.origin as TurnOrigin) ? n : n + 1),
    0,
  );
}

/** The metadata row's right-side status, derived from the loaded window. */
export interface LoadStatus {
  /** X — Claude turns currently displayed (the loaded slice). */
  displayed: number;
  /** Y — the whole session's committed turn count. */
  total: number;
  /** Whether older turns remain to page in. */
  hasOlder: boolean;
  /** The fixed-step "Load N more" count, clamped to what remains (`0`
   *  when nothing remains). */
  loadStep: number;
  /** Whether the row may say "All loaded": nothing older remains, and
   *  nothing of what was loaded is known to be missing. */
  allLoaded: boolean;
}

/**
 * Pure turns math for the metadata row. `firstLoadedTurnIndex` /
 * `totalTurns` are `null` on a full (non-windowed) replay — there, the
 * whole session is loaded, so displayed == total and nothing is older.
 * `step` is the fixed page size (clamped to the older count).
 *
 * `transcriptIncomplete` is the store's own word that a piece never arrived
 * (`CodeSessionSnapshot.transcriptIncomplete`). It is an input because the
 * counts cannot say it: they come from different counters and can differ
 * with nothing missing.
 *
 * `claudeTurnsDisplayed` counts Claude turns, not transcript rows: shell
 * rows are `#s` non-context ink ([D111]) interleaved into the same
 * transcript, and `totalTurns` is the segmentation engine's Claude-turn
 * count. Counting rows here reads a shell-heavy session as "83 of 68".
 */
export function deriveLoadStatus(input: {
  claudeTurnsDisplayed: number;
  firstLoadedTurnIndex: number | null;
  totalTurns: number | null;
  step: number;
  transcriptIncomplete: boolean;
}): LoadStatus {
  const displayed = input.claudeTurnsDisplayed;
  const total = input.totalTurns ?? displayed;
  const earlier = input.firstLoadedTurnIndex ?? 0;
  const hasOlder = earlier > 0;
  return {
    displayed,
    total,
    hasOlder,
    loadStep: Math.max(0, Math.min(input.step, earlier)),
    allLoaded: !hasOlder && !input.transcriptIncomplete,
  };
}
