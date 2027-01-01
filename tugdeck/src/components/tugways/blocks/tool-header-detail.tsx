/**
 * `ToolHeaderDetail` — the text a tool block shows in its header's detail
 * column: a command, a pattern, a query, a target.
 *
 * Fourteen tool blocks wrote the same element by hand: a findable run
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
 * - `says` — what the text is: a `literal` typed for a machine (a command, a
 *   path, a pattern), which is most of them, a `line` of plain words, or an
 *   `aside` where the whole row is one.
 * - `ref` — forwarded to the outer element, for a block that annotates the
 *   text in place (Bash's paths).
 *
 * The outer element is a line of the header's own type and the text sits in
 * it, so a literal, which is a pixel smaller, keeps the name's baseline on
 * every line (`tuglaws/type-alignment.md` rule (ii)). `ToolHeaderFile` does
 * the same for a header whose detail is a file reference.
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
  /** What the text is. Default `literal`. */
  says?: "literal" | "line" | "aside";
  /** Forwarded to the outer element. */
  ref?: React.Ref<HTMLElement>;
  children: React.ReactNode;
}

export function ToolHeaderDetail({
  "data-slot": dataSlot,
  tooltip,
  switched = false,
  says = "literal",
  ref,
  children,
}: ToolHeaderDetailProps): React.ReactElement {
  const text = (
    <span
      ref={ref}
      data-slot={dataSlot}
      data-tugx-findable=""
      data-tugx-find-switched={switched ? "" : undefined}
      className={TOOL_HEADER_DETAIL_CLASS}
    >
      {says === "literal" ? (
        <code data-type-role="literal">{children}</code>
      ) : (
        <span data-type-role={says}>{children}</span>
      )}
    </span>
  );
  if (tooltip === undefined) return text;
  return (
    <TugTooltip content={tooltip} side="bottom" truncated>
      {text}
    </TugTooltip>
  );
}

/** A file reference as a header's detail: a literal, on the name's baseline. */
export function ToolHeaderFile({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <span className="tool-call-header-file tool-call-header-strut">
      <span data-type-role="literal">{children}</span>
    </span>
  );
}
