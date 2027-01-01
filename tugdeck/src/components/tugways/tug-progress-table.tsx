/**
 * TugProgressTable — how far several pieces of work have got, a row to each.
 *
 * A row is one line, and its bar is the row. The line is a dot, a name and, at
 * the right, a count in words and the time. The bar fills behind those words,
 * from the name to the row's right edge, while the work goes, and fades when it
 * ends, since the dot and the count say how it went. A run, a run under it, a
 * counter, a result, a phase and a failure are all that row with the parts they
 * lack left out:
 *
 *   - {@link TugProgressTable} holds the rows, and draws nothing of its own.
 *   - {@link TugProgressRow} is the row. Given `open` it is also the press that
 *     opens what stands under it.
 *   - {@link TugProgressRowGroup} holds rows that belong to another: what a
 *     press opens, or a list of failures.
 *
 * A bar takes no width from the words, so every bar at one depth is one length
 * in every table of one width, and no name, count or time moves it. Every other
 * row of a list keeps a faint ground in the bar's box, to lead the eye from a
 * name to its count. The name has the whole of the line less what the count and
 * the time take, and words about the work follow it in what is left, the first
 * to give way. Either is cut in its middle when it is too long, and a count
 * never is.
 *
 * The count, the time and the chevron are columns that every row of the table
 * shares, through its groups and what its rows open, each as wide as the widest
 * in it. One rule stands between the count and the time. A row whose caller
 * says the widest its count will be (`countRoom`) holds the column at that, so
 * it does not move as the work goes, though a first failure may widen it. A box
 * a caller stands between the table and its rows must be a subgrid across all
 * the columns.
 *
 * A row is as tall when its work has ended as while it ran, and ending changes
 * its colour and its words. A row that gains something to open becomes a press
 * and is drawn afresh; every running dot and every mark in hand pulses on the
 * page's one clock, so nothing shows of it.
 *
 * The caller words the count (`12/28 files`) and the time, since only it
 * knows the nouns. The bar's marks are `lib/progress-track.ts`'s.
 *
 * Its sibling is {@link TugProgressIndicator}, the one mark that stands for one
 * piece of work, and a row opens the way {@link TugFoldHeader} does.
 *
 * Laws: [L06] state, kind and status are `data-*` the CSS paints, and a bar's
 *       length is an inline width, [L11] a fold is reported to its owner,
 *       [L13] the bar's fade is a CSS transition, [L15] no state changes but the
 *       fold's,
 *       [L16] pairings declared, [L17] aliases resolve in one hop,
 *       [L19] component authoring guide, [L20] owns `--tugx-progress-table-*`,
 *       [L44] one height in every state. The words are typed by role:
 *       `tuglaws/transcript-type.md`
 * Decisions: [D220] red and green at two lightnesses
 *
 * @module components/tugways/tug-progress-table
 */

import "./tug-progress-table.css";

import { ChevronDown } from "lucide-react";
import React from "react";

import { useOffscreenMotionHold } from "@/lib/motion-guard";
import { joinPageClock } from "@/lib/page-clock";

import {
  isProgressBand,
  overallProgressTrack,
  progressTrackMarks,
  type ProgressMark,
  type TugProgressItemStatus,
  type TugProgressSingleTrack,
  type TugProgressTrack,
} from "@/lib/progress-track";
import { createNumberFormatter } from "@/lib/tug-format";
import { cn } from "@/lib/utils";

import { TugFoldHeader } from "./tug-fold-header";
import { TugMiddleCut } from "./tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "./tug-progress-indicator";
import { TugTooltip } from "./tug-tooltip";

/** How a run stands, or how one of its results does. */
export type TugProgressRowState = "passed" | "failed" | "stopped" | "error" | TugProgressItemStatus;

/** A result's wall time, as shares 0…1 of the longest in its list. */
export interface TugProgressRowWall {
  spent: number;
  /** What it usually takes, drawn as a tick. */
  usual?: number;
}

/** The dot each state wears, and what it is called: the one table of it. */
const DOT: Record<
  TugProgressRowState,
  { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState; "aria-label": string }
> = {
  pending: { tone: "inherit", state: "stopped", "aria-label": "pending" },
  running: { tone: "action", state: "running", "aria-label": "running" },
  passed: { tone: "success", state: "completed", "aria-label": "passed" },
  pass: { tone: "success", state: "completed", "aria-label": "passed" },
  failed: { tone: "danger", state: "aborted", "aria-label": "failed" },
  fail: { tone: "danger", state: "aborted", "aria-label": "failed" },
  error: { tone: "danger", state: "aborted", "aria-label": "error" },
  stalled: { tone: "caution", state: "aborted", "aria-label": "stalled" },
  stopped: { tone: "caution", state: "stopped", "aria-label": "stopped" },
  skipped: { tone: "inherit", state: "stopped", "aria-label": "skipped" },
  unreported: { tone: "caution", state: "stopped", "aria-label": "no report" },
};

/** The tone a verdict takes from how its result came out; a result not in yet has none. */
const VERDICT_TONE: Partial<Record<TugProgressRowState, "good" | "bad" | "caution">> = {
  passed: "good",
  pass: "good",
  failed: "bad",
  fail: "bad",
  error: "bad",
  stalled: "caution",
  stopped: "caution",
  unreported: "caution",
};

/** As large as a dot can be with its pulse, 1.75 of it, inside a 24 px row. */
const DOT_PX = 13;

/** The breath of a mark in hand, as the stylesheet names it. */
const BREATH = "tug-progress-table-breath";

const NUMBER = createNumberFormatter({ decimals: 0, grouping: true });

const percent = (fraction: number): string =>
  `${(Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0) * 100}%`;

/* ---------------------------------------------------------------------------
 * TugProgressTable
 * ---------------------------------------------------------------------------*/

export interface TugProgressTableProps extends React.ComponentPropsWithoutRef<"div"> {
  /**
   * Whether the rows say a time. A narrow place whose rows say none gives the
   * column's width to the words.
   * @selector [data-show-time="false"]
   * @default true
   */
  showTime?: boolean;
}

export const TugProgressTable = React.forwardRef<HTMLDivElement, TugProgressTableProps>(
  function TugProgressTable({ showTime = true, className, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        data-slot="tug-progress-table"
        className={cn("tug-progress-table", className)}
        {...rest}
        data-type-depth="inner"
        data-show-time={showTime ? undefined : "false"}
      >
        {children}
      </div>
    );
  },
);

/* ---------------------------------------------------------------------------
 * TugProgressRowGroup
 * ---------------------------------------------------------------------------*/

export interface TugProgressRowGroupProps extends React.ComponentPropsWithoutRef<"div"> {
  /**
   * How many rows show before the group scrolls. Absent, it never does.
   * @selector [data-max-rows]
   */
  maxRows?: number;
}

export const TugProgressRowGroup = React.forwardRef<HTMLDivElement, TugProgressRowGroupProps>(
  function TugProgressRowGroup({ maxRows, className, style, children, ...rest }, ref) {
    const vars = maxRows === undefined ? {} : { "--tugx-progress-table-max-rows": maxRows };
    return (
      <div
        ref={ref}
        data-slot="tug-progress-row-group"
        className={cn("tug-progress-row-group", className)}
        {...rest}
        data-max-rows={maxRows}
        style={{ ...vars, ...style }}
      >
        {children}
      </div>
    );
  },
);

/* ---------------------------------------------------------------------------
 * TugProgressRow
 * ---------------------------------------------------------------------------*/

export interface TugProgressRowProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** What the work is called. */
  label: string;
  /**
   * Whether the work is still going, or how it ended.
   * @selector [data-state="<state>"]
   */
  state: TugProgressRowState;
  /**
   * Says the name is a file's or a test's, which is a literal.
   * @selector [data-mono="true"]
   * @default false
   */
  mono?: boolean;
  /**
   * How many rows it stands under.
   * @default 0
   */
  depth?: number;
  /**
   * Whether the dot is drawn. A row with none, a counter of the run above it,
   * reads quieter and keeps the dot's place.
   * @selector [data-show-dot="false"]
   * @default true
   */
  showDot?: boolean;
  /**
   * The shape of the work and how much of it is done, shown behind the words
   * while `state` is `running`. A nested one draws the whole.
   */
  track?: TugProgressTrack;
  /** A result's wall time, drawn where a run's bar is. It is a measure, and stays. */
  wall?: TugProgressRowWall;
  /**
   * Words about it, after the name: what is in hand, how it ended, why it
   * failed. They give way before the name does.
   */
  description?: string;
  /**
   * Says the description is a failure's own words, which are read as the line
   * and not as an aside to it.
   * @default false
   */
  failureWords?: boolean;
  /** How a result came out, in the state's colour: `PASS`. */
  verdict?: string;
  /** How far along it is, in words: `12/28 files`. */
  count?: string;
  /**
   * The widest `count` is expected to be: `28/28 files`. Its column has that
   * much room from the start.
   */
  countRoom?: string;
  /**
   * How many failed, in red after the count.
   * @default 0
   */
  failed?: number;
  /** The time taken. */
  time?: string;
  /**
   * Whether what stands under the row is open. Given, the row is the press that
   * opens it and wears a chevron; absent, there is nothing to open.
   * @selector [aria-expanded="true"] | [aria-expanded="false"]
   */
  open?: boolean;
  /** Called on a press with the state to move to. */
  onOpenChange?: (open: boolean) => void;
  /** The id of what the row opens. */
  controls?: string;
}

export const TugProgressRow = React.forwardRef<HTMLDivElement, TugProgressRowProps>(function TugProgressRow(
  {
    label,
    state,
    mono = false,
    depth = 0,
    showDot = true,
    track,
    wall,
    description,
    failureWords = false,
    verdict,
    count,
    countRoom,
    failed = 0,
    time,
    open,
    onOpenChange,
    controls,
    className,
    style,
    ...rest
  },
  ref,
) {
  const words = [
    verdict !== undefined ? (
      <span key="verdict" className="tug-progress-row-verdict" data-type-role="key" data-type-tone={VERDICT_TONE[state]}>
        {verdict}
      </span>
    ) : null,
    count !== undefined && count !== "" ? count : null,
  ].filter((part) => part !== null);
  const line = (
    <>
      {track !== undefined ? <RowTrack track={overallProgressTrack(track)} state={state} /> : null}
      {wall !== undefined ? <RowWall wall={wall} /> : null}
      <span className="tug-progress-row-lead">
        {showDot ? (
          <TugProgressIndicator variant="pulsing-dot" size={DOT_PX} clock="page" {...DOT[state]} />
        ) : (
          <span className="tug-progress-row-no-dot" />
        )}
        <TugMiddleCut
          text={label}
          className="tug-progress-row-label"
          data-type-role={mono ? "literal" : showDot ? "name" : "aside"}
        />
        {description !== undefined ? (
          <TugMiddleCut
            text={description}
            className="tug-progress-row-description"
            data-type-role={failureWords ? "line" : "aside"}
            data-empty={description === "" ? "" : undefined}
          />
        ) : null}
      </span>
      <span className="tug-progress-row-count">
        {words.length > 0 || failed > 0 ? (
          <span data-type-role="measure">
            {words.length > 0 ? (
              <span className="tug-progress-row-words" data-room={countRoom}>
                {words.map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 ? " · " : null}
                    {part}
                  </React.Fragment>
                ))}
              </span>
            ) : null}
            {failed > 0 ? (
              <span className="tug-progress-row-reds">
                {words.length > 0 ? " · " : null}
                <span className="tug-progress-row-failed" data-type-role="measure" data-type-tone="bad">
                  {NUMBER.format(failed)} failed
                </span>
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="tug-progress-row-time">
        {time !== undefined && time !== "" ? <span data-type-role="measure">{time}</span> : null}
      </span>
      <span className="tug-progress-row-chevron">
        {open !== undefined ? <ChevronDown aria-hidden="true" /> : null}
      </span>
    </>
  );
  return (
    <div
      ref={ref}
      data-slot="tug-progress-row"
      className={cn("tug-progress-row", className)}
      {...rest}
      data-state={state}
      data-mono={mono ? "true" : undefined}
      data-show-dot={showDot ? undefined : "false"}
      style={{ "--tugx-progress-table-depth": depth, ...style } as React.CSSProperties}
    >
      {open !== undefined ? (
        <TugFoldHeader
          open={open}
          onOpenChange={onOpenChange}
          controls={controls}
          chevron="none"
          className="tug-progress-row-line"
        >
          {line}
        </TugFoldHeader>
      ) : (
        <div className="tug-progress-row-line">{line}</div>
      )}
    </div>
  );
});

/* ---------------------------------------------------------------------------
 * The bar
 * ---------------------------------------------------------------------------*/

/**
 * One box behind the words, whatever fills it. The count says the same in
 * words. When the work ends its marks stay and the stylesheet fades them out;
 * movement stops, since there is none left to show.
 */
function RowTrack({
  track,
  state,
}: {
  track: TugProgressSingleTrack;
  state: TugProgressRowState;
}): React.ReactElement {
  const marks = progressTrackMarks(track);
  // The marks in hand pulse (`tug-progress-table.css`): the motion registry
  // hears it, and a bar out of view is stilled.
  const trackRef = React.useRef<HTMLSpanElement | null>(null);
  useOffscreenMotionHold(trackRef, state === "running" && marks.some(isInHand));
  return (
    <span
      ref={trackRef}
      className="tug-progress-row-track"
      data-kind={track.kind}
      data-band={isProgressBand(track) ? "" : undefined}
      style={{ "--tugx-progress-table-marks": Math.max(1, marks.length) } as React.CSSProperties}
      onAnimationStart={(event) => {
        if (event.animationName === BREATH) joinPageClock(event.target as Element);
      }}
      aria-hidden="true"
    >
      {marks.map((mark, i) => (
        <Mark key={i} mark={mark} />
      ))}
      {track.kind === "open" && state === "running" ? (
        <TugProgressIndicator variant="bar" state="running" tone="action" size={3} />
      ) : null}
    </span>
  );
}

/** Whether a running bar's mark is one that pulses. */
function isInHand(mark: ProgressMark): boolean {
  return mark.part === "fill" || (mark.part !== "try" && mark.status === "running");
}

function Mark({ mark }: { mark: ProgressMark }): React.ReactElement {
  switch (mark.part) {
    case "cell":
      return <span className="tug-progress-row-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />;
    case "stage":
      return (
        <TugTooltip content={mark.name}>
          <span className="tug-progress-row-stage" data-status={mark.status} style={{ flexGrow: mark.grow }}>
            <span className="tug-progress-row-fill" style={{ width: percent(mark.fill) }} />
          </span>
        </TugTooltip>
      );
    case "fill":
      return <span className="tug-progress-row-fill" style={{ width: percent(mark.fill) }} />;
    case "try":
      return <span className="tug-progress-row-try" style={{ left: percent(mark.at) }} />;
  }
}

function RowWall({ wall }: { wall: TugProgressRowWall }): React.ReactElement {
  return (
    <span className="tug-progress-row-wall" aria-hidden="true">
      <span className="tug-progress-row-wall-bar" style={{ width: percent(wall.spent) }} />
      {wall.usual !== undefined ? (
        <span className="tug-progress-row-wall-tick" style={{ left: `min(${percent(wall.usual)}, 100% - 2px)` }} />
      ) : null}
    </span>
  );
}
