/**
 * ArcCallsign — an arc's callsign in a run of text: its cycle's emblem and its
 * lane number, in a stadium of the lane's hue.
 *
 * An arc on a cycle runs in a lane: its entry's number on the cycle, and the
 * chart series hue that number keys (`lib/arc-lane.ts`). Every arc on one
 * cycle wears the cycle's emblem, so the mark says which cycle and which lane
 * at once. It is no longer drawn before `^name`: a session's capsule, which
 * leads every surface that names the session, carries the lane, and a
 * cycle's own surfaces say the lane by its tile or disc, so a second copy
 * beside the name said the same thing twice (`tuglaws/cycles.md`). The
 * Session Emblems mockup draws it to show the surface it replaced.
 *
 * The drawing is `TugCallsign`'s, in its atom form with no dot; this module
 * sizes it for a line of text. `ArcCallsign` is presentational: given the
 * number and the cycle's emblem, it draws the mark.
 *
 * Presentational and not pressable. The row or run it sits in is the control.
 *
 * Laws: [L06] the hue is `TugCallsign`'s CSS keyed on `data-hue`;
 *       [L19] `.tsx`/`.css` pair, `data-slot`; [L20] owns
 *       `--tugx-arc-callsign-*`.
 *
 * @module components/arcs/arc-callsign
 */

import "./arc-callsign.css";

import React from "react";

import { laneCallsign } from "@/lib/callsign";
import { cn } from "@/lib/utils";
import { TugCallsign } from "@/components/tugways/tug-callsign";

export interface ArcCallsignProps extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /** The arc's entry number on its cycle, from 1. */
  n: number;
  /** The cycle's emblem id; absent while the cycle has none yet. */
  emblem?: string | null;
  /** The cycle emblem's tint, a series hue 1 to 8; absent or null for the ink. */
  tint?: number | null;
}

export const ArcCallsign = React.forwardRef<HTMLSpanElement, ArcCallsignProps>(function ArcCallsign(
  { n, emblem, tint, className, ...rest },
  ref,
) {
  const callsign = React.useMemo(() => laneCallsign(n, emblem, null, tint), [n, emblem, tint]);
  return (
    <TugCallsign
      ref={ref}
      data-slot="arc-callsign"
      form="atom"
      callsign={callsign}
      aria-hidden="true"
      className={cn("arc-callsign", className)}
      {...rest}
    />
  );
});

