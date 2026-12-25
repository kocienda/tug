/**
 * TugActivityLine — the beat's ACTIVITY reading: the operation running now, set on
 * its own line with a trailing accessory past it.
 *
 * Internal building block — app code should use TugSessionRow instead.
 *
 * The component owns the typography and the geometry — face, size, weight,
 * tracking, the declared baseline, the stacked leading — and nothing else.
 * Mount sites supply content: the string and a trailing accessory (the
 * activity sparkline). They contribute no type rules of their own, so the
 * masthead and the Cards card row cannot drift apart, and a change made once
 * in `tug-activity-line.css` lands on both.
 *
 * One level, one layout. The HEADLINE level — the session's standing goal,
 * with its `›` separator, its pinned/give-way widths and its `inline` bar —
 * is gone: [D132] retired the headline chain, the written sentence above the
 * line replaced it, and no surface rendered either. The preset ladder went
 * with them; its shipping rung is the CSS's own numbers now.
 *
 * The component's one typographic rule of its own is an exception to a
 * general one: the activity truncates in the MIDDLE, not at the end — a
 * command identifies itself at the head and names what it acts on at the
 * tail, and an end ellipsis throws the second away (see
 * {@link useMiddleTruncation}).
 *
 * Laws: [L06] appearance is CSS and data attributes, never React state;
 *       [L16] every color rule declares its rendering surface;
 *       [L19] `.tsx`/`.css` pair, `data-slot="tug-activity-line"`;
 *       [L20] the accessory is the caller's own component, and keeps its own
 *       tokens.
 *
 * @module components/tugways/internal/tug-activity-line
 */

import "./tug-activity-line.css";

import React from "react";

import { cn } from "@/lib/utils";
import type { TugPresentation } from "../tug-vocabulary";
import { useMiddleTruncation } from "./middle-truncation";

/**
 * What the activity level says when it has nothing to say. The level ALWAYS
 * renders, so the band occupies the same space whether or not the session it
 * reports on has an operation running yet.
 *
 * Ordinary content, set exactly like the run it stands in for: a lifecycle word
 * wearing its own weight or tone would be the reader's one inconsistent run.
 */
const ACTIVITY_FALLBACK = "None";

/**
 * How much of a middle-truncated activity goes to the head. A command reads
 * left to right and identifies itself early, but the thing it acts on — the
 * file, the test, the artifact — is at the tail, so the split leans only
 * slightly toward the head rather than halving.
 */
const HEAD_FRACTION = 0.55;

export interface TugActivityLineProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /**
   * Where the line is seated. `masthead` is a pane's title bar: the run takes
   * the chrome title ink at the ladder's third-line step and the trailing
   * accessory the full title ink, so the line reads on the tinted band
   * without its host restyling it.
   * @selector [data-presentation="masthead"]
   * @default "default"
   */
  presentation?: Extract<TugPresentation, "default" | "masthead">;
  /**
   * Where the activity gives way when it does not fit. `middle` keeps both
   * ends of the string — what is running and what it is running on; `end` is
   * the plain CSS ellipsis.
   * @selector [data-truncated="true"]
   * @default "middle"
   */
  truncate?: "middle" | "end";
  /**
   * The most lines the activity may wrap to. Omitted (or 1), the run is one
   * line and gives way by {@link truncate}. Above one, the run wraps and is
   * clamped at this many lines with an end ellipsis, and the line's box grows
   * to what the run has ink for, the declared baseline step its floor, so the
   * first baseline stays where a one-line run puts it. A wrapped run never
   * overflows its width, so the middle truncation finds nothing to elide.
   * @selector [data-max-lines]
   */
  maxLines?: number;
  /**
   * The operation running now. Omitting it does not drop the level — the run
   * reads `None`, set exactly like any other activity string.
   */
  activity?: React.ReactNode;
  /** Trailing accessory — the activity sparkline, or its popover trigger. */
  trailing?: React.ReactNode;
  /**
   * Props for the element wrapping the run. The gesture surface for anything
   * that acts on the reading as a whole — a right-click copy hangs its ref and
   * handler here, so the copy target is the text and not the sparkline beside
   * it.
   */
  stageProps?: React.ComponentProps<"span">;
}

export const TugActivityLine = React.forwardRef<HTMLDivElement, TugActivityLineProps>(
  function TugActivityLine(
    {
      truncate = "middle",
      presentation = "default",
      maxLines,
      activity,
      trailing,
      stageProps,
      className,
      style,
      ...rest
    },
    ref,
  ) {
    // The ACTIVITY level is never absent: a line with nothing to say holds its
    // space and says so, because an activity line that drops it changes the height of the
    // row carrying it — and rows must not resize themselves midstream as
    // sessions come and go quiet.
    const activityNode =
      activity !== undefined && activity !== null ? activity : ACTIVITY_FALLBACK;
    const wraps = maxLines !== undefined && maxLines > 1;
    return (
      <div
        ref={ref}
        data-slot="tug-activity-line"
        className={cn("tug-activity-line", className)}
        style={
          wraps
            ? ({
                ["--tugx-activity-line-max-lines" as string]: String(maxLines),
                ...style,
              } as React.CSSProperties)
            : style
        }
        {...rest}
        data-presentation={presentation === "masthead" ? "masthead" : undefined}
        data-max-lines={wraps ? String(maxLines) : undefined}
      >
        <span className="tug-activity-line-line">
          <Run activity={activityNode} truncate={truncate} stageProps={stageProps} />
          <span className="tug-activity-line-trailing">{trailing}</span>
        </span>
      </div>
    );
  },
);

/* ---------------------------------------------------------------------------
 * Run — the activity on its line
 * ---------------------------------------------------------------------------*/

/** The activity, in the stage element the caller hangs its gestures on. */
function Run({
  activity,
  truncate,
  stageProps,
}: {
  activity: React.ReactNode;
  truncate: "middle" | "end";
  stageProps?: React.ComponentProps<"span">;
}): React.ReactElement {
  const { className: stageClassName, ...stageRest } = stageProps ?? {};
  return (
    <span className={cn("tug-activity-line-stage", stageClassName)} {...stageRest}>
      <ActivityRun truncate={truncate}>{activity}</ActivityRun>
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * ActivityRun — the run that gives way, and how
 * ---------------------------------------------------------------------------*/

/**
 * The activity, carrying both readings of itself: the full one as given
 * (markup and all), and a shortened one written by {@link useMiddleTruncation}
 * when the full one does not fit. Which is visible is a data attribute; both
 * stay in the DOM, so the accessibility tree and a text copy always see the
 * whole string.
 */
function ActivityRun({
  truncate,
  children,
}: {
  truncate: "middle" | "end";
  children: React.ReactNode;
}): React.ReactElement {
  const runRef = React.useRef<HTMLSpanElement | null>(null);
  const fullRef = React.useRef<HTMLSpanElement | null>(null);
  const cutRef = React.useRef<HTMLSpanElement | null>(null);
  useMiddleTruncation({ runRef, fullRef, cutRef }, HEAD_FRACTION, truncate === "middle");
  return (
    <span
      ref={runRef}
      className="tug-activity-line-run tug-activity-line-activity"
      data-slot="tug-activity-line-activity"
    >
      <span ref={fullRef} className="tug-activity-line-activity-full">{children}</span>
      <span ref={cutRef} className="tug-activity-line-activity-clipped" aria-hidden="true" />
    </span>
  );
}
