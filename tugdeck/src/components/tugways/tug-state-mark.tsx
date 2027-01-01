/**
 * TugStateMark — a state something is standing in, as a glyph and a phrase.
 *
 * "You stopped it", "Stalled", "Asked", "Compacting": a state that holds
 * until somebody or something moves it. The glyph alone takes the state's
 * tone; the label says the state in a word or two in full ink, and the
 * description says what the label leaves out, muted. A state is never told by
 * colour only, and never by a line of coloured prose.
 *
 * Its sibling is {@link TugQuietLine}, which narrates an event that has
 * happened, one row per event in a transcript. This marks what is true now,
 * wherever there is a line to stand in.
 *
 * Three layouts. `line` stands on any line of text. `band` is for a place
 * with room to act: a tinted ground the width of its host, its edge in the
 * tone, and in `trailing` the one thing that can be done. `run` is a run
 * inside a host's own sentence, in the host's type and ink.
 *
 * Laws: [L06] tone and layout are `data-*` the CSS paints, [L16] pairings
 *       declared, [L19] component authoring guide, [L20] owns
 *       `--tugx-state-mark-*`
 *
 * @module components/tugways/tug-state-mark
 */

import "./tug-state-mark.css";

import React from "react";

import { cn } from "@/lib/utils";

import { TugTooltip } from "./tug-tooltip";
import type { TugTone } from "./tug-vocabulary";

export type TugStateMarkTone = Extract<TugTone, "default" | "danger" | "caution" | "active">;

export type TugStateMarkLayout = "line" | "band" | "run";

export interface TugStateMarkProps extends React.ComponentPropsWithoutRef<"span"> {
  /** The state's glyph. The mark sizes it, so it needs no size of its own. */
  icon: React.ReactNode;
  /** The state, in a word or two. It never wraps, and elides only under `labelGives`. */
  label: React.ReactNode;
  /**
   * The label is somebody's own words, as long as they made them, so it gives
   * way where the host runs out of room and the description keeps its width.
   * @selector [data-label-gives]
   * @default false
   */
  labelGives?: boolean;
  /**
   * What the label leaves out. It elides where its host runs out of room; one
   * given as a string says itself whole in a tooltip then.
   */
  description?: React.ReactNode;
  /**
   * The state's colour, worn by the glyph and by a band's ground. `default`
   * is ordinary ink, for a state that is nobody's fault.
   * @selector [data-tone="default"] | [data-tone="danger"] | [data-tone="caution"] | [data-tone="active"]
   * @default "default"
   */
  tone?: TugStateMarkTone;
  /**
   * Where the mark stands.
   * @selector [data-layout="line"] | [data-layout="band"] | [data-layout="run"]
   * @default "line"
   */
  layout?: TugStateMarkLayout;
  /**
   * How deep the mark stands, which is the size of its words: `read` at the
   * transcript's own line, `inner` everywhere else. A `run` takes its host's.
   * @selector [data-type-depth="read"] | [data-type-depth="inner"]
   * @default "inner"
   */
  depth?: "read" | "inner";
  /** What can be done about the state, at the band's trailing edge. */
  trailing?: React.ReactNode;
}

export const TugStateMark = React.forwardRef<HTMLSpanElement, TugStateMarkProps>(
  function TugStateMark(
    { icon, label, labelGives = false, description, tone = "default", layout = "line", depth = "inner", trailing, className, ...rest },
    ref,
  ) {
    // A run is part of its host's sentence, so its words wear no role of their own.
    const typed = layout !== "run";
    const why = (
      <span className="tug-state-mark-description" data-type-role={typed ? "aside" : undefined}>
        {description}
      </span>
    );
    return (
      <span
        ref={ref}
        data-slot="tug-state-mark"
        className={cn("tug-state-mark", className)}
        {...rest}
        data-tone={tone}
        data-layout={layout}
        data-label-gives={labelGives ? "" : undefined}
        data-type-depth={typed ? depth : undefined}
      >
        <span className="tug-state-mark-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="tug-state-mark-label" data-type-role={typed ? "name" : undefined}>
          {label}
        </span>
        {description === undefined || description === null ? null : (
          <>
            {/* The gap is the layout's; the space is for a copy and a screen reader. */}
            {" "}
            {typeof description === "string" && layout !== "run" ? (
              <TugTooltip content={description} truncated>
                {why}
              </TugTooltip>
            ) : (
              why
            )}
          </>
        )}
        {trailing === undefined || trailing === null ? null : (
          <span className="tug-state-mark-trailing">{trailing}</span>
        )}
      </span>
    );
  },
);
