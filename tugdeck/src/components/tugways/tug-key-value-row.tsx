/**
 * TugKeyValueRow — one key and its value.
 *
 * Three layouts:
 *
 *  - `inline` (default) — a field: `key: value` on one baseline-aligned line,
 *    the key a small calm label with its colon, the value filling the rest and
 *    wrapping rather than overflowing. The dominant case, a tool block's
 *    `until: ready` or `path: /wt/x`.
 *  - `stacked` — the same field with the key on its own line above the value,
 *    for a value that is a block element and cannot share a line (an embedded
 *    `TugMarkdownBlock`).
 *  - `grid` — the row draws no box of its own: its root is `display: contents`
 *    and its cells fall straight onto the PARENT's grid (a legend's three
 *    tracks, a usage column's leader track). The key is the caller's, unstyled
 *    and without a colon; a middle `detail` cell (a dotted leader, a percent,
 *    or an empty spacer that keeps the columns) and a `trailing` cell are
 *    drawn when their prop is given, and `null` draws an empty one that holds
 *    its track. A caller that wants the row to be its own grid or flex line
 *    puts a class on the root that says so; the rule is zero-specificity so
 *    that class wins without a fight.
 *
 * In the field layouts the colon is part of the key's text rather than a
 * pseudo-element, so it copies cleanly when the field is selected, and the
 * value carries its own typography: a `<code>` value is set mono.
 *
 * Laws: [L06] appearance in CSS, the layout a `data-layout` attribute; [L19]
 * `.tsx`/`.css` pair, `data-slot`, `forwardRef`, `cn()`, `...rest`; [L20] no
 * tokens of its own — the key's ink is `TugLabel`'s, and in the grid layout
 * each caller's classes on the cells carry the ink.
 *
 * @module components/tugways/tug-key-value-row
 */

import "./tug-key-value-row.css";

import React from "react";

import { TugLabel } from "./tug-label";
import { cn } from "@/lib/utils";

/** How a key-and-value row lays itself out — see {@link TugKeyValueRow}. */
export type TugKeyValueRowLayout = "inline" | "stacked" | "grid";

/** Props for {@link TugKeyValueRow}. */
export interface TugKeyValueRowProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** The key. The field layouts append its colon; pass the bare word. */
  label: React.ReactNode;
  /** The value. */
  children: React.ReactNode;
  /**
   * `inline` puts key and value on one line, `stacked` puts the key above,
   * and `grid` lays the cells on the parent's grid.
   * @selector [data-layout="inline"] | [data-layout="stacked"]
   * @default "inline"
   */
  layout?: TugKeyValueRowLayout;
  /** A middle cell (`grid` only); `null` draws an empty one that holds its track. */
  detail?: React.ReactNode;
  /** A trailing cell (`grid` only); `null` draws an empty one that holds its track. */
  trailing?: React.ReactNode;
  /** Classes for the key cell. */
  labelClassName?: string;
  /** Classes for the middle cell. */
  detailClassName?: string;
  /** Classes for the value cell. */
  valueClassName?: string;
  /** Classes for the trailing cell. */
  trailingClassName?: string;
}

/** One key and its value: a field on a line, a field stacked, or cells on the parent's grid. */
export const TugKeyValueRow = React.forwardRef<HTMLDivElement, TugKeyValueRowProps>(
  function TugKeyValueRow(
    {
      label,
      children,
      layout = "inline",
      detail,
      trailing,
      labelClassName,
      detailClassName,
      valueClassName,
      trailingClassName,
      className,
      ...rest
    },
    ref,
  ) {
    if (layout !== "grid") {
      return (
        <div
          ref={ref}
          data-slot="tug-key-value-row"
          data-layout={layout}
          className={cn("tug-key-value-row", className)}
          {...rest}
        >
          <TugLabel
            size="sm"
            volume="calm"
            className={cn("tug-key-value-row-label", labelClassName)}
          >
            {label}:
          </TugLabel>
          <div
            className={cn("tug-key-value-row-value", valueClassName)}
            data-slot="tug-key-value-row-value"
          >
            {children}
          </div>
        </div>
      );
    }
    return (
      <div
        ref={ref}
        data-slot="tug-key-value-row"
        className={cn("tug-key-value-row", className)}
        {...rest}
      >
        <span className={cn("tug-key-value-row-label", labelClassName)}>{label}</span>
        {detail !== undefined ? (
          <span
            className={cn("tug-key-value-row-detail", detailClassName)}
            aria-hidden={detail === null ? true : undefined}
          >
            {detail}
          </span>
        ) : null}
        <span className={cn("tug-key-value-row-value", valueClassName)}>{children}</span>
        {trailing !== undefined ? (
          <span className={cn("tug-key-value-row-trailing", trailingClassName)}>
            {trailing}
          </span>
        ) : null}
      </div>
    );
  },
);
