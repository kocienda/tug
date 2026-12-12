/**
 * ArcLaneSeal — an arc's lane number, ringed in its lane's colour.
 *
 * An arc on a cycle runs in a lane: its entry's number on the cycle, and the
 * chart series hue that number keys (`lib/arc-lane.ts`). The seal says both at
 * once, and sits immediately before `^name` wherever an arc that has a lane is
 * named, so a panel's identity run and the cycle's arc row say the same number
 * in the same colour. It is not a second spelling of the name: `TugArcSigil`
 * stays the one spelling, and the seal is composed beside it by its callers.
 *
 * Two components, because a caller either already holds the entry or holds
 * only the arc:
 *
 * - `ArcLaneSeal` is presentational: given the number, it draws the seal.
 * - `ArcLaneSealOf` is a leaf subscription: given the arc's name (and its owner
 *   key, when the caller has it), it resolves the lane through the cycles and
 *   draws the seal, or nothing for an arc on no cycle.
 *
 * Presentational and not pressable. The row or run it sits in is the control.
 * The ring and its palette are `TugSeal`'s; this module only says which hue a
 * lane number keys, and sizes the ring for a run of text.
 *
 * Laws: [L02] the lane is read through `useCycles` (`useSyncExternalStore`);
 *       [L06] the colour is `TugSeal`'s CSS keyed on `data-hue`;
 *       [L19] `.tsx`/`.css` pair, `data-slot`; [L20] owns
 *       `--tugx-arc-lane-seal-*`.
 *
 * @module components/arcs/arc-lane-seal
 */

import "./arc-lane-seal.css";

import React from "react";

import { laneHue, useArcLane } from "@/lib/arc-lane";
import { cn } from "@/lib/utils";
import { TugSeal } from "@/components/tugways/tug-seal";

export interface ArcLaneSealProps extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /** The arc's entry number on its cycle, from 1. */
  n: number;
}

export const ArcLaneSeal = React.forwardRef<HTMLSpanElement, ArcLaneSealProps>(function ArcLaneSeal(
  { n, className, ...rest },
  ref,
) {
  return (
    <TugSeal
      ref={ref}
      data-slot="tug-arc-lane-seal"
      hue={laneHue(n)}
      aria-hidden="true"
      className={cn("tug-arc-lane-seal", className)}
      {...rest}
    >
      {n}
    </TugSeal>
  );
});

export interface ArcLaneSealOfProps {
  /** The arc's short name, without the `^`. */
  name: string;
  /** The arc's owner key, when the caller holds it: it decides over the name. */
  ownerId?: string | null;
  className?: string;
}

/** The seal of the arc named `name`, or nothing when the arc is on no cycle. */
export function ArcLaneSealOf({ name, ownerId, className }: ArcLaneSealOfProps): React.ReactElement | null {
  const lane = useArcLane(name, ownerId);
  if (lane === null) return null;
  return <ArcLaneSeal n={lane.n} {...(className !== undefined ? { className } : {})} />;
}
