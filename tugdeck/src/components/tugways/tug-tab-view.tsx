/**
 * TugTabView — vertical master/detail tab layout.
 *
 * A fixed set of named panels behind a sidebar list: the master column on the
 * left names the sections, the detail area on the right shows the selected
 * one. The macOS System Settings shape — a vertical tab layout, where the tab
 * strip is a list and the panels are pages, not a stack.
 *
 * **Only the selected panel exists.** An unselected `TugTabViewItem` renders
 * nothing, so a panel's stores are constructed when it is selected and torn
 * down when the selection leaves — the same lifecycle Radix gives accordion
 * content, without Radix.
 *
 * **The detail area owns the scroller.** The root fills its container and
 * never grows past it; the sidebar stays put while the detail scrolls, with
 * `overflow-y: scroll` so the bar's lane is always taken and never lands on
 * content, whichever section is showing. A host card
 * built on this fills its pane (`height: 100%`) rather than letting the
 * pane's own scroller run.
 *
 * Per [L11], TugTabView is a control: selecting a tab — by click or by the
 * keyboard cursor — dispatches `selectTab` through the responder chain, where
 * the enclosing surface's responder (typically a `useResponderForm`
 * `selectTab` binding) updates the selected value. The component is fully
 * controlled; it holds no selection state of its own.
 *
 * The sidebar is a vertical `TugTabs`, so its look, selection and keyboard
 * are the tab strip's: authored into a `focusGroup` it is a single
 * item-container stop, and arrows move the cursor and switch the panel live,
 * so the cursor always rides the selection. Native `div` props land on the
 * root.
 *
 * Laws: [L06] appearance via CSS and DOM attributes; [L11] controls emit
 * actions, responders handle them; [L16] pairings declared in the CSS; [L19]
 * component authoring guide.
 */

import "./tug-tab-view.css";

import React, { useContext, useId } from "react";
import { cn } from "@/lib/utils";
import { TugTabs } from "@/components/tugways/tug-tabs";
import type { FocusPolicy } from "@/components/tugways/focus-manager";

// ---- Context ----

/**
 * Threads the selected value from `TugTabView` down to each `TugTabViewItem`,
 * which uses it to decide whether its panel exists at all.
 */
const TabViewValueContext = React.createContext<string>("");

// ---- Props ----

export interface TugTabViewProps extends Omit<React.ComponentPropsWithoutRef<"div">, "children"> {
  /**
   * The selected item's value (controlled — there is no uncontrolled mode).
   * @selector [data-state="open"] on the matching panel,
   *           [data-active="true"] on the matching tab
   */
  value: string;
  /**
   * Stable opaque sender id for chain dispatches. Auto-derived via `useId()`
   * if omitted. Parent responders disambiguate multiple tab views by matching
   * this id in their `selectTab` handler bindings. [L11]
   */
  senderId?: string;
  /** TugTabViewItem children — one per section, in sidebar order. */
  children: React.ReactNode;

  // ---- Focus engine ([P01], [P02]) ----

  /**
   * Focus group the sidebar is authored into ([P02]). When set, the list
   * registers as a **single item-container stop** in the engine's Tab walk:
   * the container ring lands on the list, the cursor ring on the selected
   * tab, and arrows move the cursor **and switch the panel live** ([P08]).
   * When omitted, the tabs stay plain non-focusable buttons.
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

export interface TugTabViewItemProps {
  /** Unique identifier for this item within the tab view. */
  value: string;
  /** Sidebar label for this item. */
  label: string;
  /** Optional sidebar icon, rendered before the label. */
  icon?: React.ReactNode;
  /**
   * Disables this item: its tab renders dimmed and unselectable, and the
   * keyboard cursor skips it.
   * @selector [aria-disabled="true"] on the tab
   * @default false
   */
  disabled?: boolean;
  /** Additional CSS class names for the panel element. */
  className?: string;
  /** Panel content, mounted only while this item is selected. */
  children: React.ReactNode;
  /** Forwarded to the panel element (e.g. `data-testid`). */
  [key: `data-${string}`]: string | undefined;
}

// ---- TugTabView ----

/**
 * The sidebar is built from the children's own props — each
 * `TugTabViewItem` declares its `value`/`label`/`icon` once and the root
 * reads them, so the tab and its panel can never disagree about what a
 * section is called.
 */
interface TabSpec {
  value: string;
  label: string;
  icon: React.ReactNode | undefined;
  disabled: boolean;
}

function collectTabSpecs(children: React.ReactNode): TabSpec[] {
  const specs: TabSpec[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<TugTabViewItemProps>(child)) return;
    const { value, label, icon, disabled } = child.props;
    if (typeof value !== "string" || typeof label !== "string") return;
    specs.push({ value, label, icon, disabled: disabled === true });
  });
  return specs;
}

export const TugTabView = React.forwardRef<HTMLDivElement, TugTabViewProps>(
  function TugTabView(
    {
      value,
      senderId,
      className,
      children,
      focusGroup,
      focusOrder = 0,
      focusPolicy,
      ...rest
    }: TugTabViewProps,
    ref,
  ) {
    const specs = collectTabSpecs(children);
    // The sender id is shared by the list's dispatch and the two regions'
    // scroll keys, so it is settled here rather than inside `TugTabs`.
    const fallbackSenderId = useId();
    const effectiveSenderId = senderId ?? fallbackSenderId;

    return (
      <div
        ref={ref}
        className={cn("tug-tab-view", className)}
        data-slot="tug-tab-view"
        {...rest}
      >
        <TugTabs
          className="tug-tab-view-list"
          orientation="vertical"
          items={specs}
          value={value}
          senderId={effectiveSenderId}
          focusGroup={focusGroup}
          focusOrder={focusOrder}
          focusPolicy={focusPolicy}
          // Both regions scroll independently, so both carry their own scroll
          // identity — keyed off the sender id so two tab views in one card
          // cannot collide.
          data-tug-scroll-key={`${effectiveSenderId}/tab-list`}
          data-testid="tug-tab-view-list"
        />
        <div
          className="tug-tab-view-detail"
          data-tug-scroll-key={`${effectiveSenderId}/tab-detail`}
        >
          <TabViewValueContext.Provider value={value}>
            {children}
          </TabViewValueContext.Provider>
        </div>
      </div>
    );
  },
);

// ---- TugTabViewItem ----

/**
 * One section of a `TugTabView`: a sidebar entry (declared by props, rendered
 * by the parent) plus the panel it opens. Renders `null` while unselected —
 * the panel's subtree does not exist until the section is chosen.
 */
export function TugTabViewItem({
  value,
  label: _label,
  icon: _icon,
  disabled: _disabled,
  className,
  children,
  ...rest
}: TugTabViewItemProps) {
  const selected = useContext(TabViewValueContext);
  if (selected !== value) return null;
  return (
    <div
      data-slot="tug-tab-view-panel"
      className={cn("tug-tab-view-panel", className)}
      {...rest}
      role="tabpanel"
      data-state="open"
    >
      {children}
    </div>
  );
}
