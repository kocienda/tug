/**
 * `BodyKindStrip` — a body kind's pinned identity strip, or the portal of
 * its body-specific actions into a host chrome.
 *
 * Every body kind (file, diff, terminal, path list, JSON tree, todo list,
 * search result, agent transcript) composes the same two shapes:
 *
 *  - **Standalone** — a header `<div>` wearing the block's own header class
 *    beside `.tugx-block-strip` (`styles/tugx-block.css`): an optional
 *    label, the block's identity parts, a spacer, and the actions cluster.
 *  - **Embedded** — no strip; the body-specific actions portal into the
 *    host `BlockChrome`'s actions slot, wrapped in a `BlockActionsCluster`
 *    under the same `data-slot` the standalone cluster carries.
 *
 * This component renders both, and owns the rules the eight kinds used to
 * restate: the label (one line, ellipsized, at the width the kind passes),
 * the spacer, and the embedded reset of the block's frame
 * (`BODY_KIND_ROOT_CLASS`, which each kind's root wears beside its own
 * class). The block keeps its own class names and `data-slot`s on every
 * element, so its DOM reads as it did, and its own stylesheet keeps any
 * rule that is truly its own.
 *
 * It is deliberately not the tool-call header's shell (`BlockStrip`):
 * mounting the strips there would change their DOM.
 *
 * Laws:
 *  - [L06] appearance through CSS; the label width is a static style.
 *  - [L19] component-authoring — `.tsx` + `.css` pair, exported props
 *    interface, this docstring.
 *  - [L20] layout-only; reads the shared `--tugx-block-*` tokens alone.
 *
 * @module components/tugways/body-kinds/affordances/body-kind-strip
 */

import "./body-kind-strip.css";

import React from "react";
import { createPortal } from "react-dom";

import { BlockActionsCluster } from "./block-actions-cluster";

/**
 * The class a body kind's root wears beside its own, so the embedded reset
 * (`[data-embedded="true"]`: no margin, surface, border or radius, sitting
 * flush under a host chrome) is one rule.
 */
export const BODY_KIND_ROOT_CLASS = "tugx-body-kind";

export interface BodyKindStripProps {
  /** Whether the standalone strip is drawn. */
  standalone: boolean;
  /** Whether the block is composed under a host chrome (enables the portal). */
  embedded: boolean;
  /** The host chrome's actions slot, or null before it publishes one. */
  chromeActionsTarget: Element | null;
  /** The block's own header class, worn beside `.tugx-block-strip`. */
  className: string;
  /** The header's `data-slot`. */
  "data-slot": string;
  /** Ref forwarded to the header element. */
  headerRef?: React.Ref<HTMLDivElement>;
  /** Optional label text; omitted when undefined. */
  label?: React.ReactNode;
  /** The label's own class and `data-slot`. */
  labelClassName?: string;
  labelSlot?: string;
  /**
   * The label's maximum width. When given, the shared label rule applies
   * (semibold, block text color, one ellipsized line); when omitted the
   * label wears only its own class, for a kind whose label is styled apart.
   */
  labelWidth?: string;
  /** The block's own spacer class, worn beside the shared spacer rule. */
  spacerClassName: string;
  /** The actions cluster's `data-slot`, standalone and portaled alike. */
  actionsSlot: string;
  /** The standalone cluster's contents; the cluster is omitted when null. */
  actions: React.ReactNode;
  /** The contents portaled when embedded; nothing is portaled when null. */
  portalActions: React.ReactNode;
  /** The identity parts between the label and the spacer. */
  children?: React.ReactNode;
}

export function BodyKindStrip({
  standalone,
  embedded,
  chromeActionsTarget,
  className,
  "data-slot": dataSlot,
  headerRef,
  label,
  labelClassName,
  labelSlot,
  labelWidth,
  spacerClassName,
  actionsSlot,
  actions,
  portalActions,
  children,
}: BodyKindStripProps): React.ReactElement {
  const strip = standalone ? (
    <div
      ref={headerRef}
      className={`${className} tugx-block-strip`}
      data-slot={dataSlot}
    >
      {label !== undefined ? (
        <span
          className={
            labelWidth === undefined
              ? labelClassName
              : `${labelClassName} tugx-body-kind-strip-label`
          }
          data-slot={labelSlot}
          style={labelWidth === undefined ? undefined : { maxWidth: labelWidth }}
        >
          {label}
        </span>
      ) : null}
      {children}
      <span className={`${spacerClassName} tugx-body-kind-strip-spacer`} />
      {actions !== null ? (
        <BlockActionsCluster data-slot={actionsSlot}>{actions}</BlockActionsCluster>
      ) : null}
    </div>
  ) : null;

  const portal =
    embedded && chromeActionsTarget !== null && portalActions !== null
      ? createPortal(
          <BlockActionsCluster data-slot={actionsSlot}>
            {portalActions}
          </BlockActionsCluster>,
          chromeActionsTarget,
        )
      : null;

  return (
    <>
      {strip}
      {portal}
    </>
  );
}
