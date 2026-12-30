/**
 * TugMiddleCut — a name on one line, giving up its middle when it is longer
 * than its room.
 *
 * A test's name, a path and a run's label are told from their neighbours by
 * their end, so the cut keeps both ends evenly. The whole text is in a tooltip
 * that opens only when something was cut.
 *
 * Laws: [L06] the cut is an attribute and text written to the DOM
 *       (`internal/middle-truncation.ts`), [L19] `.tsx`/`.css` pair
 *
 * @module components/tugways/tug-middle-cut
 */

import "./tug-middle-cut.css";

import React from "react";

import { cn } from "@/lib/utils";

import { useMiddleTruncation } from "./internal/middle-truncation";
import { TugTooltip } from "./tug-tooltip";

/** Half and half: a name says where it lives first and what it is last. */
const HEAD_FRACTION = 0.5;

/** The parts whose overflow says the line is showing less than it holds. */
const CUT_PARTS = ".tug-middle-cut-run, .tug-middle-cut-full";

export interface TugMiddleCutProps
  extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /** The whole name. */
  text: string;
}

export const TugMiddleCut = React.forwardRef<HTMLSpanElement, TugMiddleCutProps>(function TugMiddleCut(
  { text, className, ...rest },
  ref,
) {
  const runRef = React.useRef<HTMLSpanElement | null>(null);
  const fullRef = React.useRef<HTMLSpanElement | null>(null);
  const cutRef = React.useRef<HTMLSpanElement | null>(null);
  useMiddleTruncation({ runRef, fullRef, cutRef }, HEAD_FRACTION);
  return (
    <TugTooltip content={text} truncated={CUT_PARTS}>
      <span ref={ref} data-slot="tug-middle-cut" className={cn("tug-middle-cut", className)} {...rest}>
        <span ref={runRef} className="tug-middle-cut-run">
          <span ref={fullRef} className="tug-middle-cut-full">{text}</span>
          <span ref={cutRef} className="tug-middle-cut-cut" aria-hidden="true" />
        </span>
      </span>
    </TugTooltip>
  );
});
