/**
 * TugStateLine — the one line a surface shows in place of its content: it is
 * empty, it is busy reading, or the read failed.
 *
 * A list with no rows, a card still loading, a sheet whose read failed: each
 * says so in one quiet line, and every surface that says it reads the same.
 *
 * - `kind` is what the line reports. `empty` (default) is a surface at rest
 *   with nothing in it; `busy` mounts the library's spinner before the words
 *   and is a `role="status"`; `error` is a `role="alert"`. An empty line is
 *   news only when it replaces results a reader asked for (a filter that hid
 *   every row), so its role is the caller's: pass `role="status"` there.
 * - `layout` is where it stands. `line` (default) stands in for a list's first
 *   row, at that row's height; `fill` is centred in the space the content
 *   would have filled — a card, a sheet's body, a pane.
 *
 * The words are the caller's. Every kind shares its layout's ink, so an error
 * line reads as the surface's quiet voice and its role carries the urgency.
 *
 * Laws: [L06] appearance in CSS, the kind and layout as `data-*` attributes;
 * [L13] the busy glyph's motion is `TugProgressIndicator`'s; [L19] `.tsx`/`.css`
 * pair, `data-slot`, `forwardRef`, `cn()`, `...rest`; [L20] composes
 * `TugProgressIndicator`, which keeps its own tokens.
 *
 * @module components/tugways/tug-state-line
 */

import "./tug-state-line.css";

import React from "react";

import { cn } from "@/lib/utils";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";

/** What a {@link TugStateLine} reports. */
export type TugStateLineKind = "empty" | "busy" | "error";

/** Where a {@link TugStateLine} stands. */
export type TugStateLineLayout = "line" | "fill";

/** Props for {@link TugStateLine}. */
export interface TugStateLineProps extends React.HTMLAttributes<HTMLElement> {
  /** What the line reports: `empty` (default), `busy` or `error`. */
  kind?: TugStateLineKind;
  /** `line` (default) is one row high; `fill` is centred in its space. */
  layout?: TugStateLineLayout;
  /** The element: a `div` (default), or a `p` for a sentence in running text. */
  as?: "div" | "p";
  /** The words — `None`, `No matches`, `Loading…`, the failure. */
  children?: React.ReactNode;
}

/** The role a kind carries, unless the caller names one. */
function roleForKind(kind: TugStateLineKind): string | undefined {
  if (kind === "busy") return "status";
  if (kind === "error") return "alert";
  return undefined;
}

/** A surface's empty, busy or error line. */
export const TugStateLine = React.forwardRef<HTMLElement, TugStateLineProps>(
  function TugStateLine(
    { kind = "empty", layout = "line", as = "div", className, children, ...rest },
    ref,
  ) {
    const Element = as;
    return (
      <Element
        ref={ref as React.Ref<HTMLDivElement & HTMLParagraphElement>}
        data-slot="tug-state-line"
        data-kind={kind}
        data-layout={layout}
        role={roleForKind(kind)}
        className={cn("tug-state-line", className)}
        {...rest}
      >
        {kind === "busy" ? (
          <TugProgressIndicator variant="spinner" state="running" size={12} />
        ) : null}
        {children}
      </Element>
    );
  },
);
