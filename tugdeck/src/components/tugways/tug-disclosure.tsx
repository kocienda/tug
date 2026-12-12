/**
 * TugDisclosure — the chevron that says which way a fold stands.
 *
 * A collapsed thing points right and an open one points down. Every fold in
 * the deck that draws its own twist — a JSON tree node, a search result's
 * file, a diff hunk's cue, a session picker group — drew the same pair of
 * glyphs from the same test, so this is that mark once. It is **controlled
 * and inert**: `open` says which glyph shows, and the press that moves
 * the fold belongs to the row, cue or line the mark sits in, because that is
 * the target the reader aims at and the element that already carries
 * `aria-expanded`. The mark is `aria-hidden` for the same reason — the state
 * is announced by its owner, not by a picture of it.
 *
 * An owner that keeps its fold state on the DOM rather than in a prop passes
 * `open="owner"`: the mark then draws the closed glyph and its owner's
 * stylesheet turns it a quarter when the owner's `aria-expanded` reads true —
 * the way `TugFoldHeader` draws its chevron, in both of its modes.
 *
 * Its colour is its owner's: the root takes `currentColor`, so a caller's
 * class on it (or on the owner) tints it the way the hand-drawn twists were.
 *
 * Laws: [L06] the glyph follows a prop and `data-expanded`, never state;
 * [L19] `.tsx`/`.css` pair, `data-slot`, `forwardRef`, `cn()`, `...rest`.
 *
 * @module components/tugways/tug-disclosure
 */

import "./tug-disclosure.css";

import React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import type { TugSize } from "./tug-vocabulary";

/** The size names a disclosure mark takes. */
export type TugDisclosureSize = Extract<TugSize, "2xs" | "xs" | "sm" | "md">;

/** The glyph width in px each size name draws. */
const DISCLOSURE_GLYPH_PX: Record<TugDisclosureSize, number> = {
  "2xs": 11,
  xs: 12,
  sm: 14,
  md: 16,
};

/** Props for {@link TugDisclosure}. */
export interface TugDisclosureProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  /**
   * Whether the fold this mark belongs to is open, or `"owner"` when the
   * owner's stylesheet turns the closed glyph from its own `aria-expanded`.
   */
  open: boolean | "owner";
  /** The glyph's size name. Omitted, the icon's own default. */
  size?: TugDisclosureSize;
}

/** A right-or-down chevron for a fold whose press lives on its owner. */
export const TugDisclosure = React.forwardRef<HTMLSpanElement, TugDisclosureProps>(
  function TugDisclosure({ open, size, className, ...rest }, ref) {
    const Glyph = open === true ? ChevronDown : ChevronRight;
    return (
      <span
        ref={ref}
        data-slot="tug-disclosure"
        data-expanded={open === "owner" ? "owner" : open ? "true" : "false"}
        aria-hidden="true"
        className={cn("tug-disclosure", className)}
        {...rest}
      >
        <Glyph size={size === undefined ? undefined : DISCLOSURE_GLYPH_PX[size]} aria-hidden />
      </span>
    );
  },
);
