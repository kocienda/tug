/**
 * rail-card-shell — the shell the Cards, Jots, Arcs and Layout cards stand in.
 *
 * Every rail card is one scroller at its root holding one in-flow content
 * column; a list card adds a positioned wrap for its reorder caret, a toolbar
 * for its filter field, and a `None` line one row high. The rules live once,
 * in `rail-card-shell.css`; the `None` line is the library's `TugStateLine`.
 *
 * The shared elements are components — {@link TugRailCard} (the scroller),
 * {@link TugRailCardContent} (the content column), {@link TugRailCardListWrap}
 * (the list wrap and its caret) and {@link TugRailCardToolbar}. Each takes the
 * card's own class, ref and attributes and passes them through, so a card's
 * rendered element keeps every attribute it had. What lies between and inside
 * them (the toolbar's controls, the error and empty lines, the list, the
 * confirm) differs card to card and stays in each card. The class constants
 * stay exported for the readers that look a rail card up by class.
 *
 * Laws: [L06] appearance through CSS; [L19] the file pair.
 *
 * @module components/tugways/tug-rail-card-shell
 */

import "./tug-rail-card-shell.css";

import React from "react";

import { TugBlockDropCaret } from "@/components/tugways/tug-block-drop-caret";
import { cn } from "@/lib/utils";

/** The card root: the card's one scroller. */
export const RAIL_CARD_CLASS = "rail-card";
/** The content column inside the scroller. */
export const RAIL_CARD_CONTENT_CLASS = "rail-card-content";
/** The reorder caret's positioning context around the list. */
export const RAIL_CARD_LIST_WRAP_CLASS = "rail-card-list-wrap";

/** Props for {@link TugRailCard}. */
export interface TugRailCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Names the root as the card's one scroller for the host's crossing cover,
   * which splits at its bottom edge. Defaults to `true`.
   */
  crossingScroller?: boolean;
  children?: React.ReactNode;
}

/** The rail card's root: the card's one scroller. */
export const TugRailCard = React.forwardRef<HTMLDivElement, TugRailCardProps>(
  function TugRailCard({ className, crossingScroller = true, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        className={cn(RAIL_CARD_CLASS, className)}
        data-crossing-scroller={crossingScroller ? "" : undefined}
        {...rest}
      >
        {children}
      </div>
    );
  },
);

/** Props for {@link TugRailCardContent}. */
export interface TugRailCardContentProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
}

/**
 * The content column inside the scroller: everything the card draws, as one
 * in-flow column whose border-box height is what the rail measures.
 */
export const TugRailCardContent = React.forwardRef<HTMLDivElement, TugRailCardContentProps>(
  function TugRailCardContent({ className, children, ...rest }, ref) {
    return (
      <div ref={ref} className={cn(RAIL_CARD_CONTENT_CLASS, className)} data-card-content="" {...rest}>
        {children}
      </div>
    );
  },
);

/** Props for {@link TugRailCardListWrap}. */
export interface TugRailCardListWrapProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The reorder caret, which the wrap positions. */
  caretRef: React.Ref<HTMLDivElement>;
  /** Marks the wrap while the card's filter narrows the list. */
  filterActive?: boolean;
  /** The list. */
  children?: React.ReactNode;
}

/** The list's wrap: the reorder caret's positioning context, and the caret. */
export const TugRailCardListWrap = React.forwardRef<HTMLDivElement, TugRailCardListWrapProps>(
  function TugRailCardListWrap({ className, caretRef, filterActive = false, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        className={cn(RAIL_CARD_LIST_WRAP_CLASS, className)}
        data-filter-active={filterActive ? "true" : undefined}
        {...rest}
      >
        <TugBlockDropCaret ref={caretRef} />
        {children}
      </div>
    );
  },
);

/** Props for {@link TugRailCardToolbar}. */
export interface TugRailCardToolbarProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The filter field first, then any controls at its trailing end. */
  children?: React.ReactNode;
}

/** The rail card's toolbar: the filter field takes the width. */
export const TugRailCardToolbar = React.forwardRef<HTMLDivElement, TugRailCardToolbarProps>(
  function TugRailCardToolbar({ className, children, ...rest }, ref) {
    return (
      <div ref={ref} className={cn("rail-card-toolbar", className)} {...rest}>
        {children}
      </div>
    );
  },
);
