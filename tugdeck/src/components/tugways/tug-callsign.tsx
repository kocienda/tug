/**
 * TugCallsign — a session's graphical callsign: its phase dot, its emblem,
 * and its lane number while it runs an arc.
 *
 * What it draws comes from a resolved {@link Callsign} (`@/lib/callsign`):
 *
 * - **A lane:** the emblem and the bold lane number centred in a flush 1.5px
 *   stadium of the lane's hue, its top and bottom lying on the host's own
 *   outer edge. A cycle with no emblem yet draws the bare number there.
 * - **No lane:** the bare emblem, with no stadium — a loose session.
 * - **Neither:** the dot alone.
 *
 * Two forms:
 *
 * - `capsule` (default): the dot in the left end and the mark after it, in a
 *   stadium outline of its own, 22 or 26px tall. It leads a masthead or a row.
 *   With a lane the stadium's trailing cap is the capsule's right end.
 * - `atom`: the dot, a 4px gap, then the mark, laid inside a host's pill, the
 *   session atom, whose 1px edge the stadium lies on. The host sets
 *   `--tugx-callsign-height` to its own height and sets its label 1px after.
 *
 * The dot is the host's to pass, as `dot`: liveness is a subscription of its
 * own (`TugSessionPhaseDot`), and this component subscribes to nothing. The
 * capsule gives the dot a 16px box, the atom a 12px one.
 *
 * Presentational and not pressable. A host that presses wraps it.
 *
 * Laws: [L06] form, size and hue are `data-*`, never React state; [L16]
 *       pairings declared; [L19] component authoring guide; [L20] owns
 *       `--tugx-callsign-*`.
 *
 * @module components/tugways/tug-callsign
 */

import "./tug-callsign.css";

import React from "react";

import type { Callsign } from "@/lib/callsign";
import { cn } from "@/lib/utils";

/** {@link TugCallsign}'s two forms. */
export type TugCallsignForm = "capsule" | "atom";

/** The capsule's two heights, in px. */
export type TugCallsignSize = 22 | 26;

export interface TugCallsignProps extends React.ComponentPropsWithoutRef<"span"> {
  /** What to draw: the emblem, and the lane while the session runs an arc. */
  callsign: Callsign;
  /**
   * @selector [data-form="capsule"] | [data-form="atom"]
   * @default "capsule"
   */
  form?: TugCallsignForm;
  /**
   * The capsule's height. The atom takes its host's height instead.
   * @selector [data-size="22"] | [data-size="26"]
   * @default 22
   */
  size?: TugCallsignSize;
  /** The session's phase dot, drawn in the leading end. */
  dot?: React.ReactNode;
  /** The callsign's `data-slot`. Defaults to `"tug-callsign"`. */
  "data-slot"?: string;
}

/** The words a callsign is read as: the emblem's name, then the lane number. */
export function callsignWords(callsign: Callsign): string {
  const words = [callsign.emblem?.name, callsign.lane?.n].filter((w) => w !== undefined);
  return words.join(" ");
}

export const TugCallsign = React.forwardRef<HTMLSpanElement, TugCallsignProps>(function TugCallsign(
  { callsign, form = "capsule", size = 22, dot, "data-slot": dataSlot = "tug-callsign", className, ...rest },
  ref,
) {
  const { emblem, lane } = callsign;
  const Icon = emblem?.icon;
  const words = callsignWords(callsign);
  const hasMark = emblem !== null || lane !== null;
  return (
    <span
      ref={ref}
      data-slot={dataSlot}
      className={cn("tug-callsign", className)}
      {...rest}
      role={words.length > 0 ? "img" : undefined}
      aria-label={words.length > 0 ? words : undefined}
      data-form={form}
      data-size={form === "capsule" ? size : undefined}
      data-hue={lane?.hue}
    >
      {dot !== undefined ? <span className="tug-callsign-dot">{dot}</span> : null}
      {hasMark ? (
        <span className="tug-callsign-mark" aria-hidden="true">
          {Icon !== undefined ? (
            <span className="tug-callsign-emblem">
              <Icon size="1em" strokeWidth={2} aria-hidden="true" />
            </span>
          ) : null}
          {lane !== null ? <span className="tug-callsign-number">{lane.n}</span> : null}
        </span>
      ) : null}
    </span>
  );
});
