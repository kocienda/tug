/**
 * ArcLifecycleMark — an arc's life at a glance: pill · glyph · fraction.
 *
 * The compact register of the lifecycle grammar, for the two surfaces where a
 * arc is not the subject — the session masthead's title line and the Arcs card's
 * session rows. There a session is the subject and the arc is one fact about
 * it, so the reading is three marks wide and cannot grow:
 *
 *   - one pill — the whole arc as a single stop of color, breathing while the
 *     work is live;
 *   - the {@link ArcPhaseMark} — WHERE the arc is, as a glyph;
 *   - the step fraction, when the plan has steps to count.
 *
 * The order is the full register's, one scale down: the graphic that stands for
 * the whole life first, then the glyph naming the phase, then the count. The
 * pill is the mark's tie to the identity run it follows, so it is the mark that
 * touches it.
 *
 * The arc's NAME is not here. Both hosts already render it: the identity run's
 * own `^<arc>` sits immediately to the left, and a second spelling of a name
 * already on the line is a second thing to keep in step.
 *
 * The whole track — five cells and one tick per step — belongs to the surfaces
 * whose subject IS the arc: the Arcs card, the Changes shade's
 * arc lane, and the ARC placard. The track appeared on six surfaces at once
 * and on the two narrow ones it collided with the marks beside it; this is the
 * reading those two get instead. One grammar, two registers.
 *
 * Laws: [L06] phase and state are `data-*` the CSS paints; [L19] `.tsx`/`.css`
 * pair, `data-slot`; [L20] composes `ArcPhaseMark`, `TugStepFraction`, and
 * `TugTooltip`.
 *
 * @module components/arcs/arc-lifecycle-mark
 */

import "./arc-lifecycle-mark.css";

import React from "react";

import { useOffscreenMotionHold } from "@/lib/motion-guard";
import {
  arcAsked,
  arcCellWord,
  arcModelStop,
  arcWordCountsSteps,
} from "@/lib/arc-track-model";

import { ArcPhaseMark, arcPhaseWord } from "./arc-phase-mark";
import { TugStepFraction } from "../tugways/tug-step-fraction";
import { TugTooltip } from "../tugways/tug-tooltip";
import { arcCellState, type ArcTrackModel } from "../tugways/tug-arc-track";

/**
 * The fraction the mark shows, or null when the plan has no steps.
 *
 * The step in progress while one is; otherwise how much of the plan is closed
 * — so a walked plan reads `10/10` rather than going blank at the moment the
 * reader most wants the number. That is the UNWORDED mark's reading, beside
 * an instrument that says the phase; a worded mark drops the count once the
 * walk is over ({@link arcWordCountsSteps}). Pure.
 */
export function arcMarkFraction(
  model: ArcTrackModel,
): { current: number; total: number } | null {
  const steps = model.steps;
  if (steps === null) return null;
  return { current: steps.current ?? steps.done, total: steps.total };
}

export interface ArcLifecycleMarkProps {
  model: ArcTrackModel;
  /**
   * `rail` beside other rails (the Arcs card's rows); `read` on a reading
   * surface; `row` at the trailing edge of a row of text, where the larger
   * pill is set beside its word and its step count at the row's own text
   * size.
   * @selector .arc-lifecycle-mark[data-size="rail" | "read" | "row"]
   */
  size?: "rail" | "read" | "row";
  /** The arc's name, for the accessible sentence. */
  name?: string;
  /**
   * The pair the six characters count, when the host has one of its own.
   *
   * The masthead counts the declared RUN — the selection somebody asked for —
   * which is a different number from the plan's own pair whenever a run is a
   * slice of a plan. Omitted, the mark counts the plan, which is what the pill
   * and the glyph beside it describe.
   */
  fraction?: { current: number; total: number } | null;
  /**
   * Whether the phase is said in words after the glyph — the Z2 ARC cell's
   * own word (`Auditing`, `Audit` at rest, `Stopped`), eliding when the host
   * runs out of room. For a host with no instrument beside it to say the
   * phase; the masthead's tier says it already. A worded mark counts steps
   * only while the arc is walking its plan, so an arc under audit reads
   * `Auditing` and never `Auditing 6/6` — nor a bare `6/6` when the word has
   * elided.
   * @default false
   */
  showWord?: boolean;
}

export function ArcLifecycleMark({
  model,
  size = "rail",
  name,
  fraction: fractionOverride,
  showWord = false,
}: ArcLifecycleMarkProps): React.ReactElement {
  const state = arcCellState(model, model.phase);
  const counted =
    fractionOverride !== undefined ? fractionOverride : arcMarkFraction(model);
  // Said in words, the phase owns the reading once the walk is over: the
  // count is `Executing`'s object and no other word's.
  const fraction = showWord && !arcWordCountsSteps(model) ? null : counted;
  const word = arcPhaseWord(model);
  // The pill breathes for as long as the arc is not stopped
  // (`arc-lifecycle-mark.css`), and the motion registry hears it so the
  // render-cost probe reads while it does ([D7]).
  // It is stilled while its row is out of the Arcs card's view
  // (`lib/motion-guard/offscreen.ts`), and a stilled pill holds nothing
  // until it returns.
  const rootRef = React.useRef<HTMLSpanElement | null>(null);
  useOffscreenMotionHold(rootRef, model.stopped === null);
  // `Executing step 3 of 6` — the fraction reads as the verb's object, the
  // same order the line puts it in ([B02]). A stop's clause already ends in a
  // reason, so the number that follows it needs its own separator or the two
  // run together into one phrase.
  const sentence =
    (name !== undefined ? `${name} · ` : "") +
    word +
    (fraction !== null
      ? `${model.stopped !== null ? " · " : " "}step ${fraction.current} of ${fraction.total}`
      : "");
  return (
    // ONE tooltip, over the whole reading. The glyph is the part a reader is
    // most likely to point at and the least likely to decode unaided, so a
    // tooltip that covered only the pill left the one mark that needed a word
    // silent. Wrapping all three also keeps a single Radix slot: two nested
    // `asChild` tooltips is a thing this codebase has been bitten by.
    <TugTooltip content={sentence}>
      <span
        ref={rootRef}
        className="arc-lifecycle-mark"
        data-slot="arc-lifecycle-mark"
        data-size={size}
        data-phase={model.phase}
        data-stopped={model.stopped !== null ? "true" : undefined}
        data-asked={arcAsked(model) ? "true" : undefined}
        data-stop={arcModelStop(model)?.kind}
        data-worded={showWord ? "true" : undefined}
        aria-label={sentence}
      >
        <span
          className="arc-lifecycle-mark-pill"
          data-slot="arc-lifecycle-mark-pill"
          data-phase={model.phase}
          data-state={state}
        />
        {/* One pixel proud of the pill's own band, the same relation the
            full register's glyph keeps to the track. */}
        <ArcPhaseMark model={model} size={size === "rail" ? 9 : 11} />
        {showWord ? (
          <span
            className="arc-lifecycle-mark-word"
            data-slot="arc-lifecycle-mark-word"
            aria-hidden="true"
          >
            {arcCellWord(model)}
          </span>
        ) : null}
        {fraction !== null ? (
          <TugStepFraction current={fraction.current} total={fraction.total} />
        ) : null}
      </span>
    </TugTooltip>
  );
}
