/**
 * `TugFoldHeader` — the press that opens and closes a fold.
 *
 * A `TugPressable` row that says which way its fold stands: it carries
 * `aria-expanded`, names the region it folds with `aria-controls`, and
 * draws a `TugDisclosure` chevron at its leading or trailing edge, or none
 * when the fold's cue lives elsewhere in the row. Everything else about the
 * row — its layout, its ink, its hover — is the site's, through its class.
 *
 * Two ways to hold the fold's state:
 *  - **Controlled.** Pass `expanded`; the header writes it, and a press
 *    calls `onToggle` with the state the owner should move to.
 *  - **On the DOM.** Pass `defaultExpanded` instead; a press flips the
 *    header's own `aria-expanded` attribute and calls `onToggle` with the
 *    state it now reads, and no React state is involved. This is for a fold
 *    that is the reader's glance rather than the view's state, whose owner
 *    hides its region by CSS off that attribute.
 *
 * The chevron is the closed glyph, turned a quarter by this stylesheet off
 * the header's `aria-expanded`, so it reads the same in both modes and
 * turns rather than jumps.
 *
 * Laws:
 *  - [L06] the fold's look follows `aria-expanded` through CSS; the DOM mode
 *    keeps the state on the element, never in React.
 *  - [L19] file pair, module docstring, exported props interface,
 *    `data-slot="tug-fold-header"` unless the site names its own.
 *  - [L20] owns no token family and reaches into no other component's.
 *
 * @module components/tugways/tug-fold-header
 */

import "./tug-fold-header.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugDisclosure, type TugDisclosureSize } from "./tug-disclosure";
import { TugPressable, type TugPressableProps } from "./tug-pressable";

/** Where the header draws its chevron. */
export type TugFoldHeaderChevron = "leading" | "trailing" | "none";

/**
 * A fold header toggles its fold; it takes no chain `action`, because a base
 * button given one takes its chain branch and never runs the toggle.
 */
export interface TugFoldHeaderProps extends Omit<TugPressableProps, "look" | "onToggle" | "action"> {
  /** The fold's state, when the owner holds it. */
  expanded?: boolean;
  /**
   * The fold's first state, when the header holds it on the DOM. Ignored
   * when `expanded` is given.
   * @default false
   */
  defaultExpanded?: boolean;
  /** The id of the region this header folds, written as `aria-controls`. */
  controls?: string;
  /**
   * Where the chevron sits, or `none` when the fold's cue lives elsewhere.
   * @default "leading"
   */
  chevron?: TugFoldHeaderChevron;
  /** The chevron's size name. */
  chevronSize?: TugDisclosureSize;
  /** A class for the chevron, for a site that tints or aligns it. */
  chevronClassName?: string;
  /** Called on each press with the state the fold moves to. */
  onToggle?: (expanded: boolean, event: React.MouseEvent<HTMLButtonElement>) => void;
}

export const TugFoldHeader = React.forwardRef<HTMLButtonElement, TugFoldHeaderProps>(
  function TugFoldHeader(
    {
      expanded,
      defaultExpanded = false,
      controls,
      chevron = "leading",
      chevronSize,
      chevronClassName,
      onToggle,
      onClick,
      className,
      children,
      ...rest
    },
    ref,
  ) {
    const controlled = expanded !== undefined;
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (controlled) {
        onToggle?.(!expanded, event);
        return;
      }
      const header = event.currentTarget;
      const next = header.getAttribute("aria-expanded") !== "true";
      header.setAttribute("aria-expanded", next ? "true" : "false");
      onToggle?.(next, event);
    };
    const mark =
      chevron === "none" ? null : (
        <TugDisclosure
          open="owner"
          size={chevronSize}
          className={cn("tug-fold-header-chevron", chevronClassName)}
        />
      );
    return (
      <TugPressable
        ref={ref}
        data-slot="tug-fold-header"
        {...rest}
        className={cn("tug-fold-header", className)}
        // In the DOM mode the value written here never changes, so React
        // never rewrites the attribute a press has flipped.
        aria-expanded={controlled ? expanded : defaultExpanded}
        aria-controls={controls}
        onClick={handleClick}
      >
        {chevron === "leading" ? mark : null}
        {children}
        {chevron === "trailing" ? mark : null}
      </TugPressable>
    );
  },
);
