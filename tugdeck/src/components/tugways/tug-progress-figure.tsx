/**
 * TugProgressFigure — how far a piece of work has got, whatever kind it is.
 *
 * One anatomy for every kind of progress: a dot, a name, a count in words, the
 * time, one track of one height, and one line for what is in hand or how it
 * ended. Only the track's fill changes, and `track.kind` names which of the
 * six shapes it is:
 *
 *   - `items`  — named things, each with a result: a cell each, or a band of
 *                them past `PROGRESS_CELLS_UP_TO`
 *   - `stages` — a fixed order of unlike steps, each as wide as its weight
 *   - `amount` — how much of how much, a count or bytes
 *   - `levels` — loops inside loops, a track per counter, outermost first
 *   - `wait`   — the time spent of the time allowed, a tick per try
 *   - `open`   — work of unknown size
 *
 * A figure is mounted once and stays: it is as tall when its work has passed,
 * failed or stopped as it was while the work ran, so ending changes colour and
 * words and nothing beneath it moves. That is why the last line is drawn even
 * when it is empty. The action colour is work in hand, and it pulses for as
 * long as the run does; green and red are verdicts and nothing else.
 *
 * The marks a track is drawn from are `lib/progress-track.ts`'s, a pure reading
 * a model can make without this component.
 *
 * The caller words the count (`12 of 28 files`), the time and the line, since
 * only it knows the nouns. The figure never writes a bare `N/M`.
 *
 * Its sibling is {@link TugLinearGauge}, a level read against its limits with
 * the value handed in by the caller. This is the same kind of passive surface,
 * for work that starts and ends. The dot and the open track's moving bar are
 * {@link TugProgressIndicator}'s own.
 *
 * Laws: [L06] state, kind and status are `data-*` the CSS paints, and a fill's
 *       length is an inline width, [L13] the pulse is a CSS loop,
 *       [L16] pairings declared, [L17] aliases resolve in one hop,
 *       [L19] component authoring guide, [L20] owns
 *       `--tugx-progress-figure-*`, [L26] one component through every state
 * Decisions: [D220] red and green at two lightnesses
 *
 * @module components/tugways/tug-progress-figure
 */

import "./tug-progress-figure.css";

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

import { useMiddleTruncation } from "./internal/middle-truncation";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "./tug-progress-indicator";
import { TugTooltip } from "./tug-tooltip";

export type TugProgressFigureState = "running" | "passed" | "failed" | "stopped";

export type TugProgressFigureLayout = "track" | "line";

export interface TugProgressFigureProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** What the work is called. */
  label: string;
  /**
   * Whether the work is still going, or how it ended.
   * @selector [data-state="running"] | [data-state="passed"] | [data-state="failed"] | [data-state="stopped"]
   */
  state: TugProgressFigureState;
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
  layout?: TugProgressFigureLayout;
}

const DOT: Record<
  TugProgressFigureState,
  { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }
> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
  stopped: { tone: "caution", state: "stopped" },
};

const NUMBER = createNumberFormatter({ decimals: 0, grouping: true });

const percent = (fraction: number): string => `${fraction * 100}%`;

export const TugProgressFigure = React.forwardRef<HTMLDivElement, TugProgressFigureProps>(
  function TugProgressFigure(
    { label, state, count, track, description, failed = 0, time, layout = "track", className, ...rest },
    ref,
  ) {
    const line = layout === "line";
    return (
      <div
        ref={ref}
        data-slot="tug-progress-figure"
        className={cn("tug-progress-figure", className)}
        {...rest}
        data-state={state}
        data-layout={layout}
        data-kind={track.kind}
      >
        <div className="tug-progress-figure-head">
          <TugProgressIndicator variant="pulsing-dot" size={10} {...DOT[state]} aria-label={state} />
          <TugTooltip content={label} truncated>
            <span className="tug-progress-figure-label">{label}</span>
          </TugTooltip>
          {line ? <FigureTrack track={overallProgressTrack(track)} state={state} /> : null}
          <span className="tug-progress-figure-count">{count}</span>
          {!line && failed > 0 ? (
            <span className="tug-progress-figure-failed">{NUMBER.format(failed)} failed</span>
          ) : null}
          {!line && time !== undefined ? (
            <span className="tug-progress-figure-time">{time}</span>
          ) : null}
        </div>
        {line ? null : (
          <>
            {track.kind === "levels" ? (
              <FigureLevels levels={track.levels} state={state} />
            ) : (
              <FigureTrack track={track} state={state} />
            )}
            <TugTooltip content={description ?? ""} truncated={DESCRIPTION_CUT}>
              <div className="tug-progress-figure-description">
                <DescriptionRun text={description ?? ""} />
              </div>
            </TugTooltip>
          </>
        )}
      </div>
    );
  },
);

/* ---------------------------------------------------------------------------
 * The last line
 * ---------------------------------------------------------------------------*/

/** Half and half: a test's name says where it lives first and what it is last. */
const DESCRIPTION_HEAD_FRACTION = 0.5;

/** The parts whose overflow says the line is showing less than it holds. */
const DESCRIPTION_CUT = ".tug-progress-figure-description-run, .tug-progress-figure-description-full";

/** What is in hand, giving up its middle when it is longer than its line. */
function DescriptionRun({ text }: { text: string }): React.ReactElement {
  const runRef = React.useRef<HTMLSpanElement | null>(null);
  const fullRef = React.useRef<HTMLSpanElement | null>(null);
  const cutRef = React.useRef<HTMLSpanElement | null>(null);
  useMiddleTruncation({ runRef, fullRef, cutRef }, DESCRIPTION_HEAD_FRACTION);
  return (
    <span ref={runRef} className="tug-progress-figure-description-run">
      <span ref={fullRef} className="tug-progress-figure-description-full">{text}</span>
      <span ref={cutRef} className="tug-progress-figure-description-cut" aria-hidden="true" />
    </span>
  );
}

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
  state: TugProgressFigureState;
}): React.ReactElement {
  const marks = progressTrackMarks(track);
  // The marks in hand pulse (`tug-progress-figure.css`): the motion registry
  // hears it, and a track out of view is stilled.
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  useOffscreenMotionHold(trackRef, state === "running" && marks.some(isInHand));
  return (
    <div
      ref={trackRef}
      className="tug-progress-figure-track"
      data-kind={track.kind}
      data-band={isProgressBand(track) ? "" : undefined}
      style={{ "--tugx-progress-figure-marks": Math.max(1, marks.length) } as React.CSSProperties}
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
        <span className="tug-progress-figure-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />
      );
    case "stage":
      return (
        <TugTooltip content={mark.name}>
          <span className="tug-progress-figure-stage" data-status={mark.status} style={{ flexGrow: mark.grow }}>
            <span className="tug-progress-figure-fill" style={{ width: percent(mark.fill) }} />
          </span>
        </TugTooltip>
      );
    case "fill":
      return <span className="tug-progress-figure-fill" style={{ width: percent(mark.fill) }} />;
    case "try":
      return <span className="tug-progress-figure-try" style={{ left: percent(mark.at) }} />;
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
  state: TugProgressFigureState;
}): React.ReactElement {
  return (
    <div className="tug-progress-figure-levels">
      {levels.map((level, i) => (
        <React.Fragment key={i}>
          <span className="tug-progress-figure-level-name">{level.name}</span>
          <FigureTrack track={level.track} state={state} />
          <TugTooltip content={level.description} truncated>
            <span className="tug-progress-figure-level-description">{level.description}</span>
          </TugTooltip>
        </React.Fragment>
      ))}
    </div>
  );
}
