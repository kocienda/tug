/**
 * TugProgressTable — how far several pieces of work have got, a row to each.
 *
 * A row is two lines. The top one is a dot, a name and, at the right, a count
 * in words and the time. The one under it is the bar, alone, from the name's
 * left edge to the time's right. A run, a run under it, a counter, a result and
 * a phase are all that row with the parts they lack left out. A failure has no
 * bar, and is the top line alone:
 *
 *   - {@link TugProgressTable} holds the rows, and draws the one foot line they
 *     share, set off from them by a rule.
 *   - {@link TugProgressRow} is the row. Given `open` it is also the press that
 *     opens what stands under it.
 *   - {@link TugProgressRowGroup} holds rows that belong to another: what a
 *     press opens, or a list of failures.
 *
 * Nothing stands beside a bar, so every bar at one depth is one length in every
 * table of one width, and no name, count or time moves it. The name has the
 * whole of its line less what the count and the time take. Those pack to the
 * right, each behind a rule, as a block header's sections do. A time has room
 * for `00m 00s` whatever it says, and every row keeps the chevron's column, so
 * the times line up whether or not a row opens.
 *
 * A row is as tall when its work has ended as while it ran, and ending changes
 * its colour and its words. A row that gains something to open becomes a press
 * and is drawn afresh; every running mark in a table breathes on the page's one
 * clock, so nothing shows of it.
 *
 * The caller words the count (`12/28 files`) and the time, since only it
 * knows the nouns. The bar's marks are `lib/progress-track.ts`'s.
 *
 * Its sibling is {@link TugProgressIndicator}, the one mark that stands for one
 * piece of work, and a row opens the way {@link TugFoldHeader} does.
 *
 * Laws: [L06] state, kind and status are `data-*` the CSS paints, and a bar's
 *       length is an inline width, [L11] a fold is reported to its owner,
 *       [L13] the pulse is a CSS loop, [L15] no state changes but the fold's,
 *       [L16] pairings declared, [L17] aliases resolve in one hop,
 *       [L19] component authoring guide, [L20] owns `--tugx-progress-table-*`,
 *       [L44] one height in every state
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

export type TugProgressRowLayout = "stacked" | "inline";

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
   * One line under the rows: what is in hand, or how it all ended. Once given
   * it is drawn even when it is empty, so its words come and go in place.
   */
  foot?: string;
  /**
   * Whether the rows say a time. A narrow place whose rows say none, and open
   * nothing, gives those two columns' width to the words and the bar.
   * @selector [data-show-time="false"]
   * @default true
   */
  showTime?: boolean;
}

export const TugProgressTable = React.forwardRef<HTMLDivElement, TugProgressTableProps>(
  function TugProgressTable({ foot, showTime = true, className, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        data-slot="tug-progress-table"
        className={cn("tug-progress-table", className)}
        {...rest}
        data-show-time={showTime ? undefined : "false"}
      >
        {children}
        {foot !== undefined ? <TugMiddleCut text={foot} className="tug-progress-table-foot" /> : null}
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
   * `stacked` is the words over the bar, and keeps the bar's line when there is
   * nothing to draw in it. `inline` is the words alone, for a failure, which
   * has no bar.
   * @selector [data-layout="stacked"] | [data-layout="inline"]
   * @default "stacked"
   */
  layout?: TugProgressRowLayout;
  /**
   * Sets the name in the code face, for a file's or a test's.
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
  /** The shape of the work and how much of it is done. A nested one draws the whole. */
  track?: TugProgressTrack;
  /** A result's wall time, drawn where a run's bar is. */
  wall?: TugProgressRowWall;
  /**
   * Words about it: after the name of an `inline` row, for a failure that says
   * why, and on the bar's line of a `stacked` one.
   */
  description?: string;
  /** How a result came out, in the state's colour: `PASS`. */
  verdict?: string;
  /** How far along it is, in words: `12/28 files`. */
  count?: string;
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
    layout = "stacked",
    mono = false,
    depth = 0,
    showDot = true,
    track,
    wall,
    description,
    verdict,
    count,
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
  const says =
    description !== undefined ? <span className="tug-progress-row-description">{description}</span> : null;
  const words = [
    verdict !== undefined ? <span key="verdict" className="tug-progress-row-verdict">{verdict}</span> : null,
    count !== undefined && count !== "" ? count : null,
  ].filter((part) => part !== null);
  const lines = (
    <>
      <span className="tug-progress-row-top">
        <span className="tug-progress-row-lead">
          {showDot ? (
            <TugProgressIndicator variant="pulsing-dot" size={10} clock="page" {...DOT[state]} />
          ) : (
            <span className="tug-progress-row-no-dot" />
          )}
          <TugMiddleCut text={label} className="tug-progress-row-label" />
          {layout === "inline" ? says : null}
        </span>
        <span className="tug-progress-row-count">
          {words.length > 0 ? (
            <span className="tug-progress-row-words">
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
              <span className="tug-progress-row-failed">{NUMBER.format(failed)} failed</span>
            </span>
          ) : null}
        </span>
        <span className="tug-progress-row-time">{time}</span>
        <span className="tug-progress-row-chevron">
          {open !== undefined ? <ChevronDown aria-hidden="true" /> : null}
        </span>
      </span>
      {layout === "stacked" ? (
        <span className="tug-progress-row-under">
          {track !== undefined ? <RowTrack track={overallProgressTrack(track)} state={state} /> : null}
          {wall !== undefined ? <RowWall wall={wall} /> : null}
          {says}
        </span>
      ) : null}
    </>
  );
  return (
    <div
      ref={ref}
      data-slot="tug-progress-row"
      className={cn("tug-progress-row", className)}
      {...rest}
      data-state={state}
      data-layout={layout}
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
          {lines}
        </TugFoldHeader>
      ) : (
        <div className="tug-progress-row-line">{lines}</div>
      )}
    </div>
  );
});

/* ---------------------------------------------------------------------------
 * The bar
 * ---------------------------------------------------------------------------*/

/** One bar of one height, whatever fills it. The count says the same in words. */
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
      {track.kind !== "open" ? null : state === "running" ? (
        <TugProgressIndicator variant="bar" state="running" tone="action" size={6} />
      ) : (
        <Mark mark={{ part: "fill", fill: 1 }} />
      )}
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
        <span className="tug-progress-row-wall-tick" style={{ left: percent(wall.usual) }} />
      ) : null}
    </span>
  );
}
