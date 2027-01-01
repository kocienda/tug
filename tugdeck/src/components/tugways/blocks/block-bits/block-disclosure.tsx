/**
 * `BlockDisclosure` — the fold header + accent-colored label expand
 * affordance used by tool-block wrappers that want to surface "earlier
 * history" / "hidden args" / "full output" without spending React state.
 *
 * The summary row is a `TugFoldHeader` holding its state on the DOM: a
 * press flips the header's own `aria-expanded`, the header turns its
 * chevron off that attribute, and this stylesheet hides the body off it
 * too, so the open/close stays presentational ([L06] clean — no
 * `useState`, no `useReducer`, no observer). The header is a real button,
 * so the keyboard and the accessibility tree read it as one, and it names
 * the body it folds with `aria-controls`.
 *
 * Composition:
 *
 *     <BlockDisclosure summary="show 4 earlier lines">
 *       <pre>{earlierLines}</pre>
 *     </BlockDisclosure>
 *
 * Default-closed. Pass `defaultOpen` to flip the initial state — but
 * note this is an *initial* attribute (an uncontrolled DOM default),
 * not a controlled prop. Once mounted, the user's open/close action
 * lives in the DOM, never in React state.
 *
 * Laws:
 *  - [L06] no React state for appearance — `aria-expanded` lives on the
 *    header; CSS turns the chevron and hides the body off it.
 *  - [L19] file pair (`.tsx` + `.css`), exported props interface,
 *    `data-slot="tool-block-disclosure"`.
 *  - [L20] no `--tugx-block-disclosure-*` tokens — typography
 *    and color use the seven-slot system directly
 *    (`--tug7-element-tone-text-normal-active-rest` for the
 *    interactive accent on the summary label).
 *
 * @module components/tugways/blocks/block-bits/block-disclosure
 */

import "./block-disclosure.css";

import React from "react";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";

import { cn } from "@/lib/utils";

export interface BlockDisclosureProps {
  /**
   * The summary text rendered next to the chevron — typically a
   * verb phrase like `"show 4 earlier lines"` or `"show full
   * args"`. A `React.ReactNode` so callers can build richer summary
   * content (e.g. a pluralized count + a code snippet) when needed.
   */
  summary: React.ReactNode;
  /** Disclosure body — what the user reveals on expand. */
  children?: React.ReactNode;
  /**
   * Initial open state of the fold. Pass `true` to render expanded by
   * default. This is an uncontrolled
   * default, not a controlled prop — once mounted, the open state
   * lives in the DOM.
   * @default false
   */
  defaultOpen?: boolean;
  /** Forwarded class name for cascade-scoped customization. */
  className?: string;
}

export const BlockDisclosure: React.FC<BlockDisclosureProps> = ({
  summary,
  children,
  defaultOpen = false,
  className,
}) => {
  const bodyId = React.useId();
  return (
    <div
      className={cn("tool-block-disclosure", className)}
      data-slot="tool-block-disclosure"
    >
      <TugFoldHeader
        className="tool-block-disclosure-summary"
        data-slot="tool-block-disclosure-summary"
        data-type-role="line"
        defaultOpen={defaultOpen}
        controls={bodyId}
        chevron="leading"
        chevronSize="sm"
        chevronClassName="tool-block-disclosure-chevron"
      >
        <span className="tool-block-disclosure-summary-text">{summary}</span>
      </TugFoldHeader>
      <div
        id={bodyId}
        className="tool-block-disclosure-body"
        data-slot="tool-block-disclosure-body"
      >
        {children}
      </div>
    </div>
  );
};
