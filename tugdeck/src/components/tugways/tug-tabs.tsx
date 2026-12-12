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
 * Laws: [L06] appearance via CSS and DOM attributes; [L11] controls emit
 * actions; [L16] pairings declared in the CSS; [L19] component authoring
 * guide.
 */

import "./tug-tabs.css";

import React, { useCallback, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { iconNamed } from "@/components/tugways/tug-named-icon";
import { TugTooltip } from "./tug-tooltip";
import { useTabSelection } from "./use-tab-selection";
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

  // The tabs the cursor may land on: every enabled tab, in DOM order.
  const enabledTabs = useCallback((): HTMLElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>("[data-tab-value]")).filter(
      (el) => el.getAttribute("aria-disabled") !== "true",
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
      data-orientation={orientation}
      role="tablist"
      aria-orientation={orientation}
      tabIndex={focusEngineActive ? 0 : undefined}
      {...rest}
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
        return item.tooltip !== undefined ? (
          <TugTooltip key={item.value} content={item.tooltip}>
            {tab}
          </TugTooltip>
        ) : (
          tab
        );
      })}
    </div>
  );
});
