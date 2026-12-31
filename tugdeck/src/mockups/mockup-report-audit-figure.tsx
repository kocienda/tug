
/**
 * TodayFigure — the three-line progress figure the product drew a run with
 * before its rows, and its one-line form: a frozen copy, for the audit's
 * "Today" plates alone.
 *
 * @module mockups/mockup-report-audit-figure
 */
import "./mockup-report-audit-figure.css";

import React from "react";

import { useOffscreenMotionHold } from "@/lib/motion-guard";
import {
  isProgressBand,
  overallProgressTrack,
  progressTrackMarks,
  type ProgressMark,
  type TugProgressLevel,
  type TugProgressSingleTrack,
  type TugProgressTrack,
} from "@/lib/progress-track";
import { createNumberFormatter } from "@/lib/tug-format";
import { cn } from "@/lib/utils";

import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugTooltip } from "@/components/tugways/tug-tooltip";

export type TodayFigureState = "running" | "passed" | "failed" | "stopped";

export type TodayFigureLayout = "track" | "line";

export interface TodayFigureProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** What the work is called. */
  label: string;
  /**
   * Whether the work is still going, or how it ended.
   * @selector [data-state="running"] | [data-state="passed"] | [data-state="failed"] | [data-state="stopped"]
   */
  state: TodayFigureState;
  /** How far along it is, in words: `12 of 28 files`. */
  count: string;
  /**
   * The shape of the work, and how much of it is done.
   * @selector [data-kind="items"] | [data-kind="stages"] | [data-kind="amount"] | [data-kind="levels"] | [data-kind="wait"] | [data-kind="open"]
   */
  track: TugProgressTrack;
  /** What is in hand, or how it ended. The `track` layout keeps its line when this is absent. */
  description?: string;
  /** How many failed. Drawn by the `track` layout when there are any. */
  failed?: number;
  /** The time taken, and the time left where it is known. Drawn by the `track` layout. */
  time?: string;
  /**
   * `track` is the whole figure over a full-width track. `line` is one row, for
   * a sidebar, a list, or a run nested under another.
   * @selector [data-layout="track"] | [data-layout="line"]
   * @default "track"
   */
  layout?: TodayFigureLayout;
}

const DOT: Record<
  TodayFigureState,
  { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }
> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
  stopped: { tone: "caution", state: "stopped" },
};

const NUMBER = createNumberFormatter({ decimals: 0, grouping: true });

const percent = (fraction: number): string => `${fraction * 100}%`;

export const TodayFigure = React.forwardRef<HTMLDivElement, TodayFigureProps>(
  function TodayFigure(
    { label, state, count, track, description, failed = 0, time, layout = "track", className, ...rest },
    ref,
  ) {
    const line = layout === "line";
    return (
      <div
        ref={ref}
        data-slot="mra-figure"
        className={cn("mra-figure", className)}
        {...rest}
        data-state={state}
        data-layout={layout}
        data-kind={track.kind}
      >
        <div className="mra-figure-head">
          <TugProgressIndicator variant="pulsing-dot" size={10} {...DOT[state]} aria-label={state} />
          <TugMiddleCut text={label} className="mra-figure-label" />
          {line ? <FigureTrack track={overallProgressTrack(track)} state={state} /> : null}
          <span className="mra-figure-count">{count}</span>
          {!line && failed > 0 ? (
            <span className="mra-figure-failed">{NUMBER.format(failed)} failed</span>
          ) : null}
          {!line && time !== undefined ? (
            <span className="mra-figure-time">{time}</span>
          ) : null}
        </div>
        {line ? null : (
          <>
            {track.kind === "levels" ? (
              <FigureLevels levels={track.levels} state={state} />
            ) : (
              <FigureTrack track={track} state={state} />
            )}
            <TugMiddleCut text={description ?? ""} className="mra-figure-description" />
          </>
        )}
      </div>
    );
  },
);

/* ---------------------------------------------------------------------------
 * The track
 * ---------------------------------------------------------------------------*/

/**
 * One line of one height, whatever fills it. The count beside it says the same
 * in words, so it is hidden from a screen reader.
 */
function FigureTrack({
  track,
  state,
}: {
  track: TugProgressSingleTrack;
  state: TodayFigureState;
}): React.ReactElement {
  const marks = progressTrackMarks(track);
  // The marks in hand pulse (`mra-figure.css`): the motion registry
  // hears it, and a track out of view is stilled.
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  useOffscreenMotionHold(trackRef, state === "running" && marks.some(isInHand));
  return (
    <div
      ref={trackRef}
      className="mra-figure-track"
      data-kind={track.kind}
      data-band={isProgressBand(track) ? "" : undefined}
      style={{ "--mra-figure-marks": Math.max(1, marks.length) } as React.CSSProperties}
      aria-hidden="true"
    >
      {marks.map((mark, i) => (
        <Mark key={i} mark={mark} />
      ))}
      {track.kind !== "open" ? null : state === "running" ? (
        <TugProgressIndicator variant="bar" state="running" tone="action" size={8} />
      ) : (
        <Mark mark={{ part: "fill", fill: 1 }} />
      )}
    </div>
  );
}

/** Whether a running track's mark is one that pulses. */
function isInHand(mark: ProgressMark): boolean {
  return mark.part === "fill" || (mark.part !== "try" && mark.status === "running");
}

function Mark({ mark }: { mark: ProgressMark }): React.ReactElement {
  switch (mark.part) {
    case "cell":
      return (
        <span className="mra-figure-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />
      );
    case "stage":
      return (
        <TugTooltip content={mark.name}>
          <span className="mra-figure-stage" data-status={mark.status} style={{ flexGrow: mark.grow }}>
            <span className="mra-figure-fill" style={{ width: percent(mark.fill) }} />
          </span>
        </TugTooltip>
      );
    case "fill":
      return <span className="mra-figure-fill" style={{ width: percent(mark.fill) }} />;
    case "try":
      return <span className="mra-figure-try" style={{ left: percent(mark.at) }} />;
  }
}

/* ---------------------------------------------------------------------------
 * Levels
 * ---------------------------------------------------------------------------*/

function FigureLevels({
  levels,
  state,
}: {
  levels: readonly TugProgressLevel[];
  state: TodayFigureState;
}): React.ReactElement {
  return (
    <div className="mra-figure-levels">
      {levels.map((level, i) => (
        <React.Fragment key={i}>
          <TugMiddleCut text={level.name} className="mra-figure-level-name" />
          <FigureTrack track={level.track} state={state} />
          <TugMiddleCut text={level.description} className="mra-figure-level-description" />
        </React.Fragment>
      ))}
    </div>
  );
}
