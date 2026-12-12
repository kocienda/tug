/**
 * CycleEntryMark — how a cycle's entry stands, at the trailing edge of its
 * row: Joined, the running arc's lifecycle mark, Ready, or Dropped.
 *
 * It draws at two sizes. `rail` is a strip's: badges at their smallest and
 * the lifecycle mark at its rail size. `row` is a row of text's: the state
 * as a word with its icon at the row's own text size, and the lifecycle mark
 * at its row size, so the state can be read where a badge could not.
 *
 * A waiting entry has no mark; what it waits on says it. A running entry
 * draws the arc's own lifecycle mark from the model the host hands it, so
 * the row and the arc's other faces read one phase; with no model it says
 * Running. The mark is a reading and holds no control: nothing here starts
 * an entry.
 *
 * Composes `TugBadge` and `ArcLifecycleMark`, which keep their own tokens
 * and are sized through their own props; the mark's CSS is its box and the
 * row size's words.
 *
 * Laws: [L06] state and size are `data-*`, [L16] pairings declared,
 *       [L19] component authoring guide, [L20] composed children keep theirs
 *
 * @module components/tugways/cycle-surface/cycle-entry-mark
 */

import "./cycle-entry-mark.css";

import React from "react";
import { Check, Play } from "lucide-react";

import { cn } from "@/lib/utils";

import { ArcLifecycleMark } from "../../arcs/arc-lifecycle-mark";
import type { CycleMapTileState } from "./cycle-map";
import type { ArcTrackModel } from "../tug-arc-track";
import { TugBadge } from "../tug-badge";

export interface CycleEntryMarkProps extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /**
   * How the entry stands.
   * @selector .tug-cycle-entry-mark[data-state="joined" | "running" | "dropped" | "ready"]
   */
  state: CycleMapTileState;
  /**
   * The size the state is drawn at: a strip's, or a row of text's.
   * @selector .tug-cycle-entry-mark[data-size="rail" | "row"]
   * @default "rail"
   */
  size?: "rail" | "row";
  /** The running arc's track model. Read only while `state` is `running`. */
  model?: ArcTrackModel | null;
  /** The arc's name, for the lifecycle mark's accessible sentence. */
  name?: string;
}

export const CycleEntryMark = React.forwardRef<HTMLSpanElement, CycleEntryMarkProps>(function CycleEntryMark(
  { state, size = "rail", model, name, className, ...rest },
  ref,
) {
  if (state === "waiting") return null;
  if (size === "row") {
    return (
      <span
        ref={ref}
        data-slot="tug-cycle-entry-mark"
        className={cn("tug-cycle-entry-mark", className)}
        {...rest}
        data-state={state}
        data-size="row"
      >
        {state === "running" && model != null ? (
          <ArcLifecycleMark model={model} name={name} size="row" showWord />
        ) : (
          <>
            {state === "ready" ? <Play size={13} aria-hidden /> : state === "joined" ? <Check size={14} aria-hidden /> : null}
            {state === "joined" ? "Joined" : state === "ready" ? "Ready" : state === "dropped" ? "Dropped" : "Running"}
          </>
        )}
      </span>
    );
  }
  return (
    <span
      ref={ref}
      data-slot="tug-cycle-entry-mark"
      className={cn("tug-cycle-entry-mark", className)}
      {...rest}
      data-state={state}
      data-size="rail"
    >
      {state === "joined" ? (
        <TugBadge size="xs" emphasis="ghost" role="success">
          Joined
        </TugBadge>
      ) : state === "ready" ? (
        <TugBadge size="xs" emphasis="tinted" role="action">
          Ready
        </TugBadge>
      ) : state === "dropped" ? (
        <TugBadge size="xs" emphasis="ghost" role="inherit">
          Dropped
        </TugBadge>
      ) : model != null ? (
        <ArcLifecycleMark model={model} name={name} size="rail" showWord />
      ) : (
        <TugBadge size="xs" emphasis="ghost" role="accent">
          Running
        </TugBadge>
      )}
    </span>
  );
});
