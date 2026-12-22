/**
 * TugSegmentedControl — a row of segments that picks one value or a set of them.
 *
 * Original component — no Radix wrapper. ARIA, keyboard navigation, and focus
 * management are hand-implemented. The `selection` prop chooses the mode, and
 * each mode keeps the semantics it has always had:
 *
 *  - **`"single"`** (default) — mutually exclusive. The root is
 *    `role="radiogroup"` and each segment `role="radio"` with `aria-checked`.
 *    The selected segment paints its own pill; `animated` swaps that for a
 *    sliding indicator moved imperatively through DOM refs in a layout effect.
 *  - **`"multiple"`** — independent toggles. The root is `role="toolbar"` and
 *    each segment a toggle button with `aria-pressed`; zero or more are on.
 *
 * Control semantics (L11): the control holds no value of its own. A single
 * control dispatches `selectValue` with the chosen segment's `string` value; a
 * multiple control dispatches `setValue` with the whole new `string[]` (the
 * catch-all action, since a set is not a single selection). Both carry a stable
 * `sender` id; parent responders register the handler with `useResponder` and
 * switch on `event.sender`. There is no `onValueChange` callback prop.
 *
 * Keyboard follows the Tug model: the control is one stop, a movement cursor
 * traverses the segments under the arrows, and Space commits the cursor segment
 * (select it, or toggle it). A single control's `commit="live"` commits on
 * every arrow move instead. A pointer click dispatches directly.
 *
 * Laws: [L06] appearance via CSS/DOM refs, [L11] controls emit actions,
 *       [L15] token-driven states, [L16] pairings declared,
 *       [L19] component authoring guide
 * Decisions: [D03] appearance via stylesheet injection, [D05] component token naming
 */

import "./tug-segmented-control.css";
import type { TugCommit, TugSize } from "./tug-vocabulary";

import React, { useCallback, useId } from "react";
import { cn } from "@/lib/utils";
import { useTugBoxDisabled } from "./internal/tug-box-context";
import {
  TugGroupRole,
  buildRoleStyle,
  renderGroupItemContent,
} from "./internal/tug-group-utils";
import { TugTooltip } from "./tug-tooltip";
import { useControlDispatch } from "./use-control-dispatch";
import { TUG_ACTIONS } from "./action-vocabulary";
import { useComponentStatePreservation } from "./use-component-state-preservation";
import { useItemGroupKeyboard } from "./use-item-group-keyboard";
import { composeEventHandlers } from "./internal/compose-event-handlers";
import type { FocusPolicy } from "./focus-manager";

// ---- Types ----

/** Segmented control size names. */
export type TugSegmentedControlSize = Extract<TugSize, "2xs" | "xs" | "sm" | "md" | "lg">;

/**
 * Visual emphasis. Selects the *paint* of the control; the *scale* is
 * controlled separately by `size`. The two compose.
 *
 *  - `"default"` — fielded look: framing pill with a saturated selection fill
 *    matching the (role-aware) `--tugx-segment-on-color`. Use when the control
 *    is the prominent one in its region.
 *  - `"ghost"` — quiet look: no framing pill, a neutral selection fill,
 *    uppercase/letter-spaced labels matching `TugPushButton`'s CTA typography,
 *    and bracket marks at the ends. Role-driven coloring is suppressed. Use
 *    beside ghost-style push buttons in dense action rows.
 *
 * @selector [data-emphasis="<emphasis>"]
 * @default "default"
 */
export type TugSegmentedControlEmphasis = "default" | "ghost";

/**
 * Semantic role for the selection fill. Omit for the theme's selection color;
 * an explicit role overrides with a semantic signal color, and the focus marks
 * follow it. No visible effect under `emphasis="ghost"`.
 *
 * @selector [data-role="<role>"]
 */
export type TugSegmentedControlRole = TugGroupRole;

/** One segment. */
export interface TugSegmentedControlItem {
  /** Unique value for this segment. */
  value: string;
  /** Display label. Optional — omit for icon-only items. */
  label?: string;
  /** Icon node (typically a Lucide icon). */
  icon?: React.ReactNode;
  /** Where to place the icon relative to the label.
   *  @default "left" */
  iconPosition?: "left" | "right" | "both";
  /**
   * Accessible label. Required when `label` is omitted (icon-only). A single
   * control writes it only on an icon-only segment; a multiple control writes
   * it on every segment that names one.
   */
  "aria-label"?: string;
  /** Disables this segment individually. */
  disabled?: boolean;
  /**
   * Hover/focus tooltip content for this segment. Omit for no tooltip.
   * Rendered by the shared `TugTooltip`, so the segments read the same as the
   * icon buttons they sit beside.
   */
  tooltip?: React.ReactNode;
  /** Keyboard shortcut badge shown in this segment's tooltip. Ignored without `tooltip`. */
  tooltipShortcut?: string;
  /**
   * A second line under the label: what is known of the choice (a version, a
   * state, the reason it cannot be chosen). When any segment carries one,
   * every segment is two lines tall, drawn on the two-line chip scale a
   * two-line `TugPushButton` uses (the label as its caption, the detail as
   * its content line), and one without a detail keeps its line
   * empty.
   * @selector [data-lines="2"] on the root; `.tug-segmented-control-item-detail`
   */
  detail?: React.ReactNode;
}

/** Props both selection modes take. */
interface TugSegmentedControlCommonProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "role" | "defaultValue" | "onChange"> {
  /** The segments, in order. */
  items: TugSegmentedControlItem[];
  /**
   * Stable identifier passed as `event.sender` on every action this control
   * dispatches. Parent responders use it to tell controls apart. Defaults to a
   * `useId()`-derived string — set it when the parent needs a predictable id.
   */
  senderId?: string;
  /**
   * Visual size.
   * @selector .tug-segmented-control-2xs | .tug-segmented-control-xs | .tug-segmented-control-sm | .tug-segmented-control-md | .tug-segmented-control-lg
   * @default "md"
   */
  size?: TugSegmentedControlSize;
  /**
   * Visual emphasis. See {@link TugSegmentedControlEmphasis}.
   * @selector [data-emphasis="<emphasis>"]
   * @default "default"
   */
  emphasis?: TugSegmentedControlEmphasis;
  /**
   * Semantic role color for the selection fill.
   * @selector [data-role="<role>"]
   */
  role?: TugSegmentedControlRole;
  /**
   * Disables every segment.
   * @selector [data-disabled]
   */
  disabled?: boolean;
  /**
   * The segment's horizontal padding, as a space-scale token. OVERRIDES the
   * `size`'s default padding when set — tighter, to keep a many-segment control
   * narrow, or looser, for prominence. Unset → the size default.
   * @selector [data-side-padding="2xs" | "xs" | "sm" | "md" | "lg"]
   */
  sidePadding?: "2xs" | "xs" | "sm" | "md" | "lg";
  /**
   * How the segments divide the control's width.
   *
   * - `"equal"` (default) — every segment is exactly as wide as the widest
   *   one's text. Rock-steady, and right when the labels are close in length.
   * - `"proportional"` — every segment gets its own text's width plus an EQUAL
   *   share of the leftover, so one long label no longer sets the measure for
   *   all of them. The leftover is the whole mechanism, so this variant fills
   *   its row rather than hugging its labels.
   *
   * @selector [data-widths="proportional"]
   * @default "equal"
   */
  widths?: "equal" | "proportional";
  /** Accessible label for the control. */
  "aria-label"?: string;
  /**
   * Opt into the Component State Preservation Protocol ([D13], [A9]). When
   * provided (and rendered inside a card), the value is captured into
   * `bag.components[componentStatePreservationKey]` at every save trigger. The
   * control is controlled-only, so the parent that owns `value` is the source
   * of truth and restores it through its own saved state.
   */
  componentStatePreservationKey?: string;

  // ---- Focus engine ----

  /**
   * Focus group this control is authored into. When set, the control registers
   * as a **single item-container stop** in the engine's Tab walk: Tab lands the
   * ring on the control with the movement cursor on a segment, arrows move the
   * cursor and Space commits it. When omitted, the segments stay plain native
   * stops outside the engine.
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Defaults to 0 (registration order breaks ties). */
  focusOrder?: number;
  /**
   * Walk policy when registered: `accept` (default) is an ordinary Tab stop;
   * `skip` is reachable only in accessibility mode.
   */
  focusPolicy?: FocusPolicy;
}

/** A control that picks one value. */
export interface TugSegmentedControlSingleProps extends TugSegmentedControlCommonProps {
  /**
   * Selection mode.
   * @selector [data-selection="single"]
   * @default "single"
   */
  selection?: "single";
  /**
   * The selected value.
   * @selector [data-state="on"] on the selected segment
   */
  value: string;
  /**
   * Animate a sliding indicator between selections.
   * @selector .tug-segmented-control-animated
   * @default false
   */
  animated?: boolean;
  /**
   * Dispatch `selectValue` when the ALREADY-SELECTED segment is chosen again.
   * Off by default; opt in when re-choosing is itself a gesture (a responder
   * that answers the same value by re-running its settle). Applies to pointer
   * clicks and to the keyboard commit alike.
   * @default false
   */
  reselect?: boolean;
  /**
   * Keyboard commit timing. `deferred` (default): arrows rove a cursor, Space
   * commits, so moving past options never changes the value. `live`: every
   * arrow move commits the cursor segment — only where changing the choice is
   * cheap and side-effect-free.
   * @default "deferred"
   */
  commit?: TugCommit;
}

/** A control that picks a set of values. */
export interface TugSegmentedControlMultipleProps extends TugSegmentedControlCommonProps {
  /**
   * Selection mode.
   * @selector [data-selection="multiple"]
   */
  selection: "multiple";
  /**
   * The values that are on.
   * @selector [data-state="on"] on each segment that is on
   */
  value: string[];
  animated?: never;
  reselect?: never;
  commit?: never;
}

/** TugSegmentedControl props: one value, or a set of them. */
export type TugSegmentedControlProps =
  | TugSegmentedControlSingleProps
  | TugSegmentedControlMultipleProps;

/** Serialized shape of `TugSegmentedControl`'s preserved state. */
interface TugSegmentedControlState {
  value: string | string[];
}

// ---- TugSegmentedControl ----

export const TugSegmentedControl = React.forwardRef<HTMLDivElement, TugSegmentedControlProps>(
  function TugSegmentedControl(props, ref) {
    const {
      selection = "single",
      items,
      value,
      senderId,
      size = "md",
      emphasis = "default",
      role,
      disabled = false,
      animated = false,
      sidePadding,
      widths = "equal",
      className,
      style,
      "aria-label": ariaLabel,
      componentStatePreservationKey,
      focusGroup,
      focusOrder = 0,
      focusPolicy,
      reselect = false,
      commit = "deferred",
      onKeyDown: callerOnKeyDown,
      ...rest
    } = props;
    const multiple = selection === "multiple";
    const boxDisabled = useTugBoxDisabled();
    const effectiveDisabled = disabled || boxDisabled;

    // Role injection — the selection fill uses toggle-primary tokens. [L06]
    const roleStyle = buildRoleStyle("segment", role);

    // Refs for each segment button — indexed to match items array.
    const segmentRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
    // The sliding indicator, rendered only by an animated single control.
    const indicatorRef = React.useRef<HTMLDivElement>(null);
    // Latest value and items, read from the ResizeObserver callback so a resize
    // that lands after a change picks up the right segment without re-creating
    // the observer.
    const valueRef = React.useRef(value);
    valueRef.current = value;
    const itemsRef = React.useRef(items);
    itemsRef.current = items;

    const isOn = (itemValue: string): boolean =>
      Array.isArray(value) ? value.includes(itemValue) : itemValue === value;

    // Imperative measure: write the indicator's transform and width from the
    // selected segment's live box. Returns early unless an indicator is mounted,
    // so a control without one reads no layout geometry [L06].
    const measureIndicator = React.useCallback(() => {
      const liveValue = valueRef.current;
      if (Array.isArray(liveValue)) return;
      const activeIndex = itemsRef.current.findIndex((item) => item.value === liveValue);
      if (activeIndex === -1) return;
      const segEl = segmentRefs.current[activeIndex];
      const indEl = indicatorRef.current;
      if (!segEl || !indEl) return;
      indEl.style.transform = `translateX(${segEl.offsetLeft}px)`;
      indEl.style.width = `${segEl.offsetWidth}px`;
    }, []);

    // Re-measure on every value or items change, before paint, so the
    // indicator never shows a stale position.
    React.useLayoutEffect(() => {
      measureIndicator();
    }, [value, items, measureIndicator]);

    // A single control observes its segments' sizes so the indicator stays
    // glued to the selected one across font load, container resize and any
    // layout that settles after first paint. Keyed on the items' VALUES, not
    // the array: a caller that builds its items afresh each render would
    // otherwise get a new observer, and a new observer delivers once on attach —
    // a forced read of every segment on the next rendering update [L06].
    const itemsKey = items.map((item) => item.value).join("\u0000");
    React.useLayoutEffect(() => {
      if (multiple) return;
      const segs = segmentRefs.current.filter(
        (el): el is HTMLButtonElement => el !== null,
      );
      if (segs.length === 0) return;
      const observer = new ResizeObserver(measureIndicator);
      for (const seg of segs) observer.observe(seg);
      return () => observer.disconnect();
    }, [itemsKey, measureIndicator, multiple]);

    // Chain dispatch [L11]: a single control sends `selectValue` with the
    // chosen value, a multiple control `setValue` with the whole new set.
    const { dispatch: controlDispatch } = useControlDispatch();
    const fallbackId = useId();
    const effectiveSenderId = senderId ?? fallbackId;
    const dispatchSelectValue = useCallback(
      (nextValue: string) => {
        controlDispatch({
          action: TUG_ACTIONS.SELECT_VALUE,
          value: nextValue,
          sender: effectiveSenderId,
          phase: "discrete",
        });
      },
      [controlDispatch, effectiveSenderId],
    );
    const toggleValue = useCallback(
      (itemValue: string) => {
        const current = Array.isArray(value) ? value : [];
        const next = current.includes(itemValue)
          ? current.filter((v) => v !== itemValue)
          : [...current, itemValue];
        controlDispatch({
          action: TUG_ACTIONS.SET_VALUE,
          value: next,
          sender: effectiveSenderId,
          phase: "discrete",
        });
      },
      [value, controlDispatch, effectiveSenderId],
    );

    // Opt-in Component State Preservation Protocol. Hook no-ops when
    // `componentStatePreservationKey` is undefined. Controlled-only — the
    // parent owns `value` and carries its own saved state via [A9]. [D13]
    useComponentStatePreservation<TugSegmentedControlState>({
      componentStatePreservationKey,
      captureState: () => ({ value: Array.isArray(value) ? [...value] : value }),
    });

    // ---- Item-container keyboard ----
    //
    // One stop in the engine Tab walk; arrows move a movement cursor over the
    // enabled segments (the ring stays on the control), Space commits the
    // cursor segment. Tab-into lands the cursor on the selected segment of a
    // single control, on the first segment of a multiple one.
    const autoFocusId = useId();
    const enabledSegments = useCallback((): { el: HTMLButtonElement; value: string }[] => {
      const out: { el: HTMLButtonElement; value: string }[] = [];
      itemsRef.current.forEach((item, index) => {
        if (effectiveDisabled || item.disabled) return;
        const el = segmentRefs.current[index];
        if (el) out.push({ el, value: item.value });
      });
      return out;
    }, [effectiveDisabled]);

    const keyCommit: TugCommit = multiple ? "deferred" : commit;
    const { attachRoot, onKeyDown, syncItems, setCursor } = useItemGroupKeyboard({
      id: autoFocusId,
      group: focusGroup ?? "",
      order: focusOrder,
      policy: focusPolicy,
      register: focusGroup !== undefined,
      commit: keyCommit,
      collectItems: () => enabledSegments().map((s) => s.el),
      initialIndex: () => {
        if (Array.isArray(value)) return 0;
        const idx = enabledSegments().findIndex((s) => s.value === value);
        return idx >= 0 ? idx : 0;
      },
      onSelect: (element) => {
        const next = element?.getAttribute("data-segment-value");
        if (next == null) return;
        if (multiple) toggleValue(next);
        else if (next !== value || reselect) dispatchSelectValue(next);
      },
      ...(keyCommit === "live"
        ? {
            onMove: (element: Element | null) => {
              const next = element?.getAttribute("data-segment-value");
              if (next != null && next !== value) dispatchSelectValue(next);
            },
          }
        : {}),
    });

    // Re-sync the cursor's range when the item set changes.
    React.useLayoutEffect(() => {
      syncItems();
    }, [items, syncItems]);

    const setRootRef = useCallback(
      (node: HTMLDivElement | null) => {
        attachRoot(node);
        if (typeof ref === "function") ref(node);
        else if (ref !== null && ref !== undefined) {
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [ref, attachRoot],
    );

    const showIndicator = !multiple && animated;
    // Two-line segments: one detail anywhere makes every segment two lines,
    // so the row keeps one height.
    const twoLines = items.some((item) => item.detail !== undefined);

    return (
      <div
        ref={setRootRef}
        data-slot="tug-segmented-control"
        className={cn(
          "tug-segmented-control",
          `tug-segmented-control-${size}`,
          showIndicator && "tug-segmented-control-animated",
          className,
        )}
        style={{ ...roleStyle, ...style }}
        tabIndex={focusGroup !== undefined ? 0 : undefined}
        {...rest}
        data-selection={selection}
        role={multiple ? "toolbar" : "radiogroup"}
        aria-label={ariaLabel}
        aria-disabled={effectiveDisabled || undefined}
        data-role={role}
        data-emphasis={emphasis}
        data-side-padding={sidePadding}
        data-widths={widths === "equal" ? undefined : widths}
        data-lines={twoLines ? "2" : undefined}
        data-disabled={effectiveDisabled || undefined}
        onKeyDown={composeEventHandlers(callerOnKeyDown, onKeyDown)}
      >
        {/* Sliding indicator — only an animated single control needs the
            imperatively positioned overlay. Otherwise the selected segment
            paints its own pill in CSS, reading no layout geometry [L06]. */}
        {showIndicator ? (
          <div
            ref={indicatorRef}
            className="tug-segmented-control-indicator"
            aria-hidden="true"
          />
        ) : null}

        {items.map((item, index) => {
          const on = isOn(item.value);
          const isDisabled = effectiveDisabled || item.disabled;
          const isIconOnly = item.icon && !item.label;

          const segment = (
            <button
              ref={(el) => { segmentRefs.current[index] = el; }}
              type="button"
              {...(multiple
                ? { "aria-pressed": on, "aria-label": item["aria-label"] }
                : {
                    role: "radio",
                    "aria-checked": on,
                    "aria-disabled": isDisabled || undefined,
                    "aria-label": isIconOnly ? item["aria-label"] : undefined,
                  })}
              disabled={isDisabled}
              data-segment-value={item.value}
              data-state={on ? "on" : "off"}
              className={cn(
                "tug-segmented-control-item",
                isIconOnly && "tug-segmented-control-item-icon-only",
              )}
              tabIndex={-1}
              data-tug-focus="refuse"
              onClick={() => {
                if (isDisabled) return;
                const idx = enabledSegments().findIndex((s) => s.value === item.value);
                if (idx >= 0) setCursor(idx);
                if (multiple) toggleValue(item.value);
                else if (!on || reselect) dispatchSelectValue(item.value);
              }}
            >
              {twoLines ? (
                <span className="tug-segmented-control-item-lines">
                  <span className="tug-segmented-control-item-title">
                    {renderGroupItemContent({ label: item.label, icon: item.icon, iconPosition: item.iconPosition })}
                  </span>
                  <span className="tug-segmented-control-item-detail">
                    {item.detail ?? "\u00a0"}
                  </span>
                </span>
              ) : (
                renderGroupItemContent({ label: item.label, icon: item.icon, iconPosition: item.iconPosition })
              )}
            </button>
          );

          return item.tooltip !== undefined ? (
            <TugTooltip
              key={item.value}
              content={item.tooltip}
              shortcut={item.tooltipShortcut}
            >
              {segment}
            </TugTooltip>
          ) : (
            <React.Fragment key={item.value}>{segment}</React.Fragment>
          );
        })}
      </div>
    );
  },
);
