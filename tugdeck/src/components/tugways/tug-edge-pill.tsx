/**
 * `TugEdgePill` — a notice pinned to an edge of the window: one line, with
 * an optional press that opens what it is about, a trailing button, and a
 * dismiss.
 *
 * The anchor centres the pill on its container's top edge with auto margins
 * over a `fit-content` box, never a transform (a transform would make the
 * anchor a containing block for fixed descendants), and takes no pointer of
 * its own: only the pill does. The pill is square where it meets the edge,
 * 28px tall, with 12px medium text that ellipsizes rather than clips.
 *
 * Several notices share the edge through `TugEdgePillRow`: one anchor,
 * centred the same way, holding the pills side by side in source order. A
 * pill inside a row gives up its own anchor's placement to the row's.
 *
 * Four tones:
 *  - `neutral` (default) — a quiet raised surface; the glyph carries any
 *    colour, so the pill reads as a status rather than an alarm;
 *  - `success` — the same surface, the glyph in the success ink;
 *  - `danger` — the same surface, the glyph and the edge in the danger ink;
 *  - `accent` — the filled accent pair, for a notice that is an offer.
 *
 * The presses are library presses (`TugPressable`): the open press holds the
 * glyph and the label, the button is a text press washed in the pill's own
 * ink, and the dismiss is an `x` inside the pill's fill, so the notice stays
 * one object. Where to portal the pill, and when it shows, is the host's.
 *
 * Two motions are the pill's own. `fading` fades it out over 400ms, for a host
 * that waits the fade out before it hides the pill. A host whose pill lands a
 * run of zoom rectangles marks it `data-zoom` before first paint (the same
 * mark `TugModalPanel` reads), and the pill then holds at nothing through the
 * run's lead and fades in over its end.
 *
 * Laws:
 *  - [L06] tone via `data-tone` and CSS, never React state.
 *  - [L19] file pair, module docstring, exported props, `data-slot`.
 *  - [L20] owns no token family; reads only shipping theme tokens.
 *
 * @module components/tugways/tug-edge-pill
 */

import "./tug-edge-pill.css";

import { X } from "lucide-react";
import React from "react";

import { cn } from "@/lib/utils";
import { TugPressable } from "./tug-pressable";
import { TugTooltip } from "./tug-tooltip";

/** What the pill's colour says — see the module docstring. */
export type TugEdgePillTone = "neutral" | "success" | "danger" | "accent";

/** A trailing text press, such as Try Now. */
export interface TugEdgePillButton {
  label: string;
  onPress: () => void;
  "data-testid"?: string;
}

export interface TugEdgePillProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** @default "neutral" */
  tone?: TugEdgePillTone;
  /** A leading glyph, drawn in the tone's ink. */
  icon?: React.ReactNode;
  /** The one line. */
  label: React.ReactNode;
  /** A tooltip over the label, for what the line has no room to say. */
  tooltip?: string;
  /** When given, the glyph and the label are one press that calls it. */
  onPress?: () => void;
  /** The open press's accessible name. */
  openLabel?: string;
  openTestId?: string;
  /** A trailing text press. */
  button?: TugEdgePillButton;
  /** When given, an `x` at the pill's end calls it. */
  onDismissPress?: () => void;
  /** @default "Dismiss" */
  dismissLabel?: string;
  dismissTestId?: string;
  /** The anchor's `data-slot`. @default "tug-edge-pill-anchor" */
  anchorSlot?: string;
  /** Classes for the anchor. */
  anchorClassName?: string;
  /**
   * Fade the pill out, over 400ms. The host keeps it mounted through the
   * fade and hides it after.
   * @selector .tug-edge-pill[data-fading]
   * @default false
   */
  fading?: boolean;
}

export const TugEdgePill = React.forwardRef<HTMLDivElement, TugEdgePillProps>(
  function TugEdgePill(
    {
      tone = "neutral",
      icon,
      label,
      tooltip,
      onPress,
      openLabel,
      openTestId,
      button,
      onDismissPress,
      dismissLabel = "Dismiss",
      dismissTestId,
      anchorSlot = "tug-edge-pill-anchor",
      anchorClassName,
      fading = false,
      className,
      ...rest
    },
    ref,
  ) {
    const glyph =
      icon === undefined ? null : (
        <span className="tug-edge-pill-glyph" aria-hidden>
          {icon}
        </span>
      );
    const text = <span className="tug-edge-pill-label">{label}</span>;
    const line = tooltip === undefined ? text : <TugTooltip content={tooltip}>{text}</TugTooltip>;
    return (
      <div className={cn("tug-edge-pill-anchor", anchorClassName)} data-slot={anchorSlot}>
        <div
          ref={ref}
          data-slot="tug-edge-pill"
          className={cn("tug-edge-pill", className)}
          {...rest}
          data-tone={tone}
          data-fading={fading ? "" : undefined}
          data-trailing={button !== undefined || onDismissPress !== undefined ? "" : undefined}
        >
          {onPress === undefined ? (
            <>
              {glyph}
              {line}
            </>
          ) : (
            <TugPressable
              className="tug-edge-pill-open"
              data-testid={openTestId}
              aria-label={openLabel}
              onClick={onPress}
            >
              {glyph}
              {line}
            </TugPressable>
          )}
          {button === undefined ? null : (
            <TugPressable
              className="tug-edge-pill-button"
              data-testid={button["data-testid"]}
              onClick={button.onPress}
            >
              {button.label}
            </TugPressable>
          )}
          {onDismissPress === undefined ? null : (
            <TugPressable
              className="tug-edge-pill-dismiss"
              data-testid={dismissTestId}
              aria-label={dismissLabel}
              title={dismissLabel}
              onClick={onDismissPress}
            >
              <X size={12} aria-hidden />
            </TugPressable>
          )}
        </div>
      </div>
    );
  },
);

export interface TugEdgePillRowProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /** The pills, left to right. A child that renders nothing takes no room. */
  children?: React.ReactNode;
}

/**
 * The top edge's one anchor for several notices: centred on the edge, the
 * pills beside each other in source order with a gap between them. It takes
 * no pointer of its own; each pill does.
 */
export function TugEdgePillRow({ children, className, ...rest }: TugEdgePillRowProps): React.ReactElement {
  return (
    <div data-slot="tug-edge-pill-row" className={cn("tug-edge-pill-row", className)} {...rest}>
      {children}
    </div>
  );
}
