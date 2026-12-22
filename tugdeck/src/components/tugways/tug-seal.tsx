/**
 * TugSeal — a letter or a number in a ring of a series hue.
 *
 * A seal names one member of a small set by its mark (a sketch's letter, an
 * arc's lane number) and, by the hue of its edge, the line it belongs to. The
 * hue is a chart series tone, 1 to 8, which tells one line from another and
 * carries no meaning of its own; past eight the caller wraps, and the mark is
 * what keeps two same-hued seals apart. With no hue the edge is the data tone.
 *
 * Two variants:
 *
 * - `ring` (default): a fixed circle around the mark, in the host's ink, on the
 *   host's ground. It leads a row or sits in a run of text.
 * - `tile`: the mark padded to its own width on the raised ground, in the
 *   default ink, with the edge drawn round it. It stands among a map's tiles.
 *
 * Presentational and not pressable. A host that presses wraps it; the row or
 * the press is the control.
 *
 * Laws: [L06] hue and variant are `data-*`, never React state; [L16] pairings
 *       declared; [L19] component authoring guide; [L20] owns `--tugx-seal-*`.
 *
 * @module components/tugways/tug-seal
 */

import "./tug-seal.css";

import React from "react";

import { cn } from "@/lib/utils";

/** {@link TugSeal}'s two variants. */
export type TugSealVariant = "ring" | "tile";

export interface TugSealProps extends React.ComponentPropsWithoutRef<"span"> {
  /**
   * The series hue of the seal's edge, 1 to 8. Absent, the edge is the data
   * tone.
   * @selector [data-hue="1" | … | "8"]
   */
  hue?: number;
  /**
   * @selector [data-variant="ring"] | [data-variant="tile"]
   * @default "ring"
   */
  variant?: TugSealVariant;
  /**
   * The seal is the face of a button: it washes lightly in its hue while the
   * pointer is on the button and more strongly while it is pressed.
   * @selector [data-pressable]
   * @default false
   */
  pressable?: boolean;
  /** The seal's `data-slot`. Defaults to `"tug-seal"`. */
  "data-slot"?: string;
}

export const TugSeal = React.forwardRef<HTMLSpanElement, TugSealProps>(function TugSeal(
  { hue, variant = "ring", pressable = false, "data-slot": dataSlot = "tug-seal", className, children, ...rest },
  ref,
) {
  return (
    <span
      ref={ref}
      data-slot={dataSlot}
      className={cn("tug-seal", className)}
      {...rest}
      data-hue={hue}
      data-variant={variant}
      data-pressable={pressable ? "" : undefined}
    >
      {children}
    </span>
  );
});
