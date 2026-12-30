/**
 * `ToolHeaderDetail` — the text a tool block shows in its header's detail
 * column: a command, a pattern, a query, a target.
 *
 * Fourteen tool blocks wrote the same element by hand: a findable `<code>`
 * borrowing `tool-call-header-clamp`, a class internal to
 * `block-header.css`, and most of them wrapped it in a truncation tooltip.
 * This component is that element. It wears its own class,
 * {@link TOOL_HEADER_DETAIL_CLASS}, which the header's collapsed clamp
 * (`block-header.css`), Find's unclamp and the permission dialog's preview
 * cap all name beside the older class, so the text clamps, unclamps and
 * caps exactly as it did.
 *
 * - `data-slot` — the block's own slot for its detail text.
 * - `tooltip` — when given, the text is wrapped in a `TugTooltip`
 *   (`side="bottom"`, `truncated`) showing that string, so a clamped
 *   target can still be read whole on hover.
 * - `ref` — forwarded to the `<code>`, for a block that annotates the text
 *   in place (Bash's paths).
 *
 * Laws: [L06] the clamp is CSS keyed on the header's `data-collapsed`;
 * [L19] exported props interface and this docstring. It paints nothing of
 * its own, so it has no stylesheet.
 *
 * @module components/tugways/blocks/tool-header-detail
 */

import React from "react";

import { TugTooltip } from "@/components/tugways/tug-tooltip";

/** The class a tool header's detail text wears. */
export const TOOL_HEADER_DETAIL_CLASS = "tugx-toolheader-detail-text";

export interface ToolHeaderDetailProps {
  /** The block's slot for its detail text. */
  "data-slot": string;
  /** The full text, shown in a truncation tooltip when given. */
  tooltip?: string;
  /**
   * One of two texts a stylesheet chooses between, so it may be in the DOM
   * and not on screen. Find asks the element's style before counting it.
   */
  switched?: boolean;
  /** Forwarded to the `<code>` element. */
  ref?: React.Ref<HTMLElement>;
  children: React.ReactNode;
}

export function ToolHeaderDetail({
  "data-slot": dataSlot,
  tooltip,
  switched = false,
  ref,
  children,
}: ToolHeaderDetailProps): React.ReactElement {
  const code = (
    <code
      ref={ref}
      data-slot={dataSlot}
      data-tugx-findable=""
      data-tugx-find-switched={switched ? "" : undefined}
      className={TOOL_HEADER_DETAIL_CLASS}
    >
      {children}
    </code>
  );
  if (tooltip === undefined) return code;
  return (
    <TugTooltip content={tooltip} side="bottom" truncated>
      {code}
    </TugTooltip>
  );
}
