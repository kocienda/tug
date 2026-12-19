/**
 * ArcCallsign — an arc's callsign in a run of text: its cycle's emblem and its
 * lane number, in a stadium of the lane's hue.
 *
 * An arc on a cycle runs in a lane: its entry's number on the cycle, and the
 * chart series hue that number keys (`lib/arc-lane.ts`). Every arc on one
 * cycle wears the cycle's emblem, so the mark says which cycle and which lane
 * at once. It sits immediately before `^name` wherever an arc that has a lane
 * is named, so a panel's identity run and the cycle's arc row say the same
 * mark. It is not a second spelling of the name: `TugArcSigil` stays the one
 * spelling, and the mark is composed beside it by its callers.
 *
 * The drawing is `TugCallsign`'s, in its atom form with no dot; this module
 * sizes it for a line of text and says which callsign an arc wears. Two
 * components, because a caller either already holds the entry or holds only
 * the arc:
 *
 * - `ArcCallsign` is presentational: given the number and the cycle's emblem,
 *   it draws the mark.
 * - `ArcCallsignOf` is a leaf subscription: given the arc's name (and its
 *   owner key, when the caller has it), it resolves the lane through the
 *   cycles and draws the mark, or nothing for an arc on no cycle.
 *
 * Presentational and not pressable. The row or run it sits in is the control.
 *
 * Laws: [L02] the lane is read through `useCycles` (`useSyncExternalStore`);
 *       [L06] the hue is `TugCallsign`'s CSS keyed on `data-hue`;
 *       [L19] `.tsx`/`.css` pair, `data-slot`; [L20] owns
 *       `--tugx-arc-callsign-*`.
 *
 * @module components/arcs/arc-callsign
 */

import "./arc-callsign.css";

import React from "react";

import { laneCallsign, useCallsign } from "@/lib/callsign";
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

export interface ArcCallsignOfProps {
  /** The arc's short name, without the `^`. */
  name: string;
  /** The arc's owner key, when the caller holds it: it decides over the name. */
  ownerId?: string | null;
  className?: string;
}

/** The callsign of the arc named `name`, or nothing when the arc is on no cycle. */
export function ArcCallsignOf({ name, ownerId, className }: ArcCallsignOfProps): React.ReactElement | null {
  const callsign = useCallsign({ arcName: name, arcOwnerId: ownerId ?? null });
  if (callsign.lane === null) return null;
  return (
    <TugCallsign
      data-slot="arc-callsign"
      form="atom"
      callsign={callsign}
      aria-hidden="true"
      className={cn("arc-callsign", className)}
    />
  );
}
