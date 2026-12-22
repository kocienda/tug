/**
 * TugSegmentedBadge — a choice among a few named things, each shown with what
 * is known of it.
 *
 * Every segment is two lines: the thing's name over a detail, which is a
 * fact about it (a version, a state) or, for a segment that cannot be chosen,
 * the reason. A segment may carry a `caution`, drawn as a warning mark after
 * its detail, for a fact the reader should look into.
 *
 * It is `TugSegmentedControl`'s single selection, asked for the same way and
 * answering the same way: controlled by `value`, it holds none of its own and
 * dispatches `selectValue` with the chosen segment's value and its `senderId`
 * ([L11]). The keyboard is the control's: one stop, arrows move a cursor,
 * Space commits. The badge adds only what a segment says; the two lines are
 * drawn by the control from its items' `detail`.
 *
 * Sibling: `TugSegmentedControl` (single selection).
 *
 * Laws: [L06] appearance via CSS and DOM, [L11] controls emit actions,
 *       [L19] component authoring guide, [L20] composes `TugSegmentedControl`
 *       and `TugTooltip` through it, each keeping its own tokens
 */

import "./tug-segmented-badge.css";

import React from "react";
import { TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";
import type { FocusPolicy } from "./focus-manager";
import {
  TugSegmentedControl,
  type TugSegmentedControlItem,
  type TugSegmentedControlSize,
} from "./tug-segmented-control";

/** One segment of the badge. */
export interface TugSegmentedBadgeItem {
  /** Unique value for this segment. */
  value: string;
  /** The thing's name: the first line. */
  label: string;
  /**
   * What is known of it: the second line. Omit when nothing is known, and
   * the line shows a dash.
   */
  detail?: string;
  /**
   * Mark the detail as something to look into.
   * @selector .tug-segmented-badge-caution
   */
  caution?: boolean;
  /** This segment cannot be chosen; its `detail` says why. */
  disabled?: boolean;
  /** Hover/focus tooltip for this segment: the long form of its detail. */
  tooltip?: React.ReactNode;
}

export interface TugSegmentedBadgeProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "role" | "defaultValue" | "onChange"> {
  /** The segments, in order. */
  items: TugSegmentedBadgeItem[];
  /**
   * The selected value.
   * @selector [data-state="on"] on the selected segment
   */
  value: string;
  /** Stable `event.sender` on the `selectValue` this badge dispatches. */
  senderId?: string;
  /**
   * Visual size, as `TugSegmentedControl`'s.
   * @default "sm"
   */
  size?: TugSegmentedControlSize;
  /**
   * Disables every segment.
   * @selector [data-disabled]
   */
  disabled?: boolean;
  /** Accessible label for the choice. */
  "aria-label"?: string;
  /** Focus group this badge is authored into, as one stop. */
  focusGroup?: string;
  /** Order within {@link focusGroup}. */
  focusOrder?: number;
  /** Walk policy when registered. */
  focusPolicy?: FocusPolicy;
}

/** What a segment's second line shows when nothing is known of it. */
export const SEGMENTED_BADGE_NO_DETAIL = "—";

/** The text of a segment's second line. */
export function segmentedBadgeDetail(item: TugSegmentedBadgeItem): string {
  return item.detail !== undefined && item.detail.length > 0
    ? item.detail
    : SEGMENTED_BADGE_NO_DETAIL;
}

/**
 * The badge's segments as the control's items: every segment carries a
 * detail, so every segment is two lines.
 */
export function segmentedBadgeItems(items: TugSegmentedBadgeItem[]): TugSegmentedControlItem[] {
  return items.map((item) => ({
    value: item.value,
    label: item.label,
    disabled: item.disabled,
    tooltip: item.tooltip,
    detail: (
      <>
        <span className="tug-segmented-badge-detail">{segmentedBadgeDetail(item)}</span>
        {item.caution === true ? (
          <TriangleAlert className="tug-segmented-badge-caution" aria-label="Needs a look" />
        ) : null}
      </>
    ),
  }));
}

export const TugSegmentedBadge = React.forwardRef<HTMLDivElement, TugSegmentedBadgeProps>(
  function TugSegmentedBadge(
    {
      items,
      value,
      senderId,
      size = "sm",
      disabled = false,
      "aria-label": ariaLabel,
      focusGroup,
      focusOrder,
      focusPolicy,
      className,
      ...rest
    },
    ref,
  ) {
    return (
      <div
        ref={ref}
        data-slot="tug-segmented-badge"
        className={cn("tug-segmented-badge", className)}
        {...rest}
        data-disabled={disabled || undefined}
      >
        <TugSegmentedControl
          items={segmentedBadgeItems(items)}
          value={value}
          senderId={senderId}
          size={size}
          disabled={disabled}
          aria-label={ariaLabel}
          focusGroup={focusGroup}
          focusOrder={focusOrder}
          focusPolicy={focusPolicy}
        />
      </div>
    );
  },
);
