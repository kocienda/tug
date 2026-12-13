/**
 * TugTabs — a strip of tabs over a fixed set of views.
 *
 * A plain tab strip: the caller names its tabs as `items`, says which one is
 * selected with `value`, and handles `selectTab` in its responder. Picking a
 * tab, by a press or by the keyboard cursor, dispatches `selectTab` with the
 * tab's `value` through the responder chain [L11]; the component holds no
 * selection of its own.
 *
 * `orientation` lays the strip across (`"horizontal"`, the default — the help
 * and permission sheets, the DevTools card) or down (`"vertical"` — the
 * Settings card's section list, through `TugTabView`). The two orientations
 * draw from one stylesheet, `tug-tabs.css`, which the pane's tab bar also
 * wears, so a tab looks the same wherever it is drawn [L06].
 *
 * Keyboard: authored into a `focusGroup`, the strip is a single
 * item-container stop in the engine's Tab walk; arrows move the cursor and
 * switch the view live, so the cursor rides the selected tab. The code is
 * `useTabSelection`, shared with the pane's tab bar.
 *
 * Tabs are `div role="tab"` elements that refuse focus; a disabled tab is
 * `aria-disabled="true"`, takes no press, and the cursor skips it.
 *
 * Overflow: a horizontal strip too narrow for its tabs does what the pane's
 * tab bar does, through the one hook they share, `useTabOverflow`. Inactive
 * tabs with an icon first collapse to the icon alone, wearing their label as
 * a tooltip; when that is not enough, tabs from the right leave the strip and
 * a "+N" menu at its end reaches them, picking one dispatching the same
 * `selectTab`. The selected tab always stays whole.
 *
 * Laws: [L06] appearance via CSS and DOM attributes; [L11] controls emit
 * actions; [L16] pairings declared in the CSS; [L19] component authoring
 * guide.
 */

import "./tug-tabs.css";

import React, { useCallback, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { iconNamed } from "@/components/tugways/tug-named-icon";
import { TugTooltip } from "./tug-tooltip";
import { TugPopupMenu, type TugPopupMenuItem } from "./tug-popup-menu";
import { TugButton } from "./internal/tug-button";
import { useTabSelection } from "./use-tab-selection";
import { useTabOverflow } from "./use-tab-overflow";
import { composeEventHandlers } from "./internal/compose-event-handlers";
import type { FocusPolicy } from "./focus-manager";

// ---- Icons ----

/**
 * Fallback icon name used when a tab names none, so every tab draws an icon.
 */
const DEFAULT_TAB_ICON = "Diamond";

/**
 * Resolve a tab's lucide icon by name, falling back to the Diamond. One
 * resolver for every tab and for the Cards card's tool rows, so the two never
 * disagree about a registration's glyph.
 */
export function renderTabIcon(iconName: string | undefined): React.ReactNode {
  const name = iconName ?? DEFAULT_TAB_ICON;
  const IconComponent = iconNamed(name) ?? iconNamed(DEFAULT_TAB_ICON);
  if (!IconComponent) return null;
  return React.createElement(IconComponent, { size: 12 });
}

// ---- Types ----

/** One tab of a `TugTabs` strip. */
export interface TugTabsItem {
  /** The value `selectTab` carries when this tab is picked. */
  value: string;
  /** The tab's label. */
  label: string;
  /** Icon drawn before the label. */
  icon?: React.ReactNode;
  /**
   * Draws the tab dimmed; it takes no press and the cursor skips it.
   * @selector [aria-disabled="true"] on the tab
   */
  disabled?: boolean;
  /** Tooltip raised over the tab. */
  tooltip?: React.ReactNode;
}

export interface TugTabsProps extends Omit<React.ComponentPropsWithoutRef<"div">, "role"> {
  /** The tabs, in strip order. */
  items: readonly TugTabsItem[];
  /**
   * The selected tab's value (controlled).
   * @selector [data-active="true"] on the selected tab
   */
  value: string;
  /**
   * Stable opaque sender id for the `selectTab` dispatch. Auto-derived via
   * `useId()` if omitted. [L11]
   */
  senderId?: string;
  /**
   * Which way the strip runs.
   * @selector [data-orientation]
   * @default "horizontal"
   */
  orientation?: "horizontal" | "vertical";

  // ---- Focus engine ----

  /**
   * Focus group the strip is authored into. When set, the strip registers as
   * a single item-container stop; arrows move the cursor and switch the view
   * live. When omitted, the strip takes no keyboard stop.
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Defaults to 0. */
  focusOrder?: number;
  /**
   * Walk policy when registered: `accept` (default) is an ordinary Tab stop;
   * `skip` is reachable only in accessibility mode.
   */
  focusPolicy?: FocusPolicy;
}

const valueOf = (el: Element | null): string => el?.getAttribute("data-tab-value") ?? "";

/**
 * A tab with no tooltip of its own raises its label as one only while it is
 * collapsed to its icon, read from the live mark `useTabOverflow` writes. [L06]
 */
const suppressUnlessCollapsed = (trigger: Element): boolean =>
  trigger.getAttribute("data-overflow") !== "collapsed";

// ---- TugTabs ----

export const TugTabs = React.forwardRef<HTMLDivElement, TugTabsProps>(function TugTabs(
  {
    items,
    value,
    senderId,
    orientation = "horizontal",
    focusGroup,
    focusOrder = 0,
    focusPolicy,
    className,
    onKeyDown: callerOnKeyDown,
    ...rest
  }: TugTabsProps,
  ref,
) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The tabs the cursor may land on: every enabled tab still in the strip, in
  // DOM order. A tab overflow hid is reached through the menu instead.
  const enabledTabs = useCallback((): HTMLElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>("[data-tab-value]")).filter(
      (el) =>
        el.getAttribute("aria-disabled") !== "true" &&
        el.getAttribute("data-overflow") !== "hidden",
    );
  }, []);

  const focusEngineActive = focusGroup !== undefined;
  const { attachRoot, onKeyDown, syncItems, selectFromPointer } = useTabSelection({
    value,
    senderId,
    items: enabledTabs,
    valueOf,
    focusGroup,
    focusOrder,
    focusPolicy,
  });

  // Keep the cursor's range current as the tabs or the selection change. [L03]
  useLayoutEffect(() => {
    if (focusEngineActive) syncItems();
  }, [focusEngineActive, items.length, value, syncItems]);

  // Overflow, on a horizontal strip only: the hook marks the tabs that
  // collapse or leave [L06] and returns the values of the ones that left, for
  // the menu [D02].
  const horizontal = orientation === "horizontal";
  const { overflowIds } = useTabOverflow(rootRef, {
    ids: items.map((item) => item.value),
    activeId: value,
    idOf: valueOf,
    remeasureKey: items.map((item) => `${item.value}:${item.label}`).join("|"),
    enabled: horizontal,
  });
  const overflowItems: TugPopupMenuItem[] = overflowIds.flatMap((id) => {
    const item = items.find((it) => it.value === id);
    if (item === undefined) return [];
    return [{ id: item.value, label: item.label, icon: item.icon, disabled: item.disabled }];
  });

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      attachRoot(el);
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = el;
    },
    [attachRoot, ref],
  );

  return (
    <div
      ref={setRefs}
      className={cn("tug-tabs", className)}
      data-slot="tug-tabs"
      tabIndex={focusEngineActive ? 0 : undefined}
      {...rest}
      data-orientation={orientation}
      role="tablist"
      aria-orientation={orientation}
      onKeyDown={focusEngineActive ? composeEventHandlers(callerOnKeyDown, onKeyDown) : callerOnKeyDown}
    >
      {items.map((item) => {
        const active = item.value === value;
        const disabled = item.disabled === true;
        const tab = (
          <div
            key={item.value}
            role="tab"
            className="tug-tabs-tab"
            data-tab-value={item.value}
            data-active={active ? "true" : undefined}
            aria-selected={active}
            aria-disabled={disabled ? "true" : undefined}
            tabIndex={-1}
            data-tug-focus="refuse"
            onClick={disabled ? undefined : () => selectFromPointer(item.value)}
          >
            {item.icon !== undefined && item.icon !== null && (
              <span className="tug-tabs-tab-icon" aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span className="tug-tabs-tab-label">{item.label}</span>
          </div>
        );
        if (item.tooltip !== undefined) {
          return (
            <TugTooltip key={item.value} content={item.tooltip}>
              {tab}
            </TugTooltip>
          );
        }
        return horizontal ? (
          <TugTooltip key={item.value} content={item.label} suppressOpen={suppressUnlessCollapsed}>
            {tab}
          </TugTooltip>
        ) : (
          tab
        );
      })}

      {/* The "+N" menu, drawn only while tabs have left the strip. [D02] */}
      {horizontal && overflowItems.length > 0 && (
        <TugPopupMenu
          trigger={
            <TugButton
              emphasis="ghost"
              role="option"
              size="sm"
              className="tug-tabs-overflow-btn"
              aria-label={`${overflowItems.length} more tabs`}
              data-slot="tug-tabs-overflow"
            >
              <span className="tug-tabs-overflow-badge">+{overflowItems.length}</span>
            </TugButton>
          }
          items={overflowItems}
          onSelect={selectFromPointer}
        />
      )}
    </div>
  );
});
