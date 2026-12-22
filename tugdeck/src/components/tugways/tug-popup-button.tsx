/**
 * TugPopupButton — convenience popup button composing TugPopupMenu + TugButton.
 *
 * TugPopupButton is a macOS-style popup button with a fixed visual identity:
 *   emphasis="outlined", role="option", ChevronDown trailing icon.
 *
 * These defaults are intentionally not configurable. Callers who need a
 * different trigger appearance use TugPopupMenu directly with their own trigger.
 *
 * TugPopupButton is the popup menu's preset: it draws the outlined chevron
 * trigger and hands its items to `TugPopupMenu` carrying their `action` and
 * `value`, so activating an item dispatches it through the responder chain
 * from the menu itself [L11]. Menu items are typed against `TugAction`, so
 * misspellings are compile errors, as they are in
 * `TugEditorContextMenu`. Value-picker use cases share a single
 * action across all items (typically `"set-value"`) and differ by the
 * item's `value` field; semantic-action use cases can carry a different
 * action per item.
 *
 * ## Known limitation: continuation ordering
 *
 * The menu dispatches an item's action and runs any returned continuation
 * at the moment of the pick, which is the end of the confirmation blink,
 * just before the menu closes. This differs from the `TugEditorContextMenu`
 * precedent in one detail: the precedent dispatches **before** the blink so
 * the continuation can fire **after** the visual feedback completes (the
 * "button press, then result" UX). Here dispatch and continuation run
 * together after the blink. For the value pickers this serves (font size,
 * theme, emphasis, role, tab add) it does not matter — their handlers
 * return no continuation. A consumer that needs a side effect deferred past
 * the blink has no such window here; the blink has already played when the
 * handler runs.
 *
 * Styling delegated to TugButton (trigger appearance) and TugPopupMenu (dropdown).
 * The component owns a small CSS file only for the optional `topLabel` stack
 * (label-above-control) — when `topLabel` is unset, no wrapping or styles
 * are applied and the composition stays pure.
 *
 * ## Service-popup semantics via composition
 *
 * TugPopupButton inherits the **service** popup role through
 * composition. Activating the trigger opens a Radix dropdown that
 * grabs DOM focus via `FocusScope`; on close, the engine focus trap
 * `TugPopupMenu` pushes (its `onCloseAutoFocus` teardown writer)
 * restores focus to the responder that owned it before the popup
 * opened — typically the editor or form control the user was working
 * in. (Escape is owned by the engine's Escape ladder via the trap's
 * `onEscapeDismiss`.)
 *
 * Consumers do NOT pick a role at the call site and do NOT pass an
 * `onCloseAutoFocus` override: the trap owns close-focus
 * restoration. A consumer who needs custom close behavior calls
 * `manager.focusResponder(targetId)` directly inside the menu-item
 * handler before the menu closes. Stacking a second `onCloseAutoFocus` on top of the binding
 * is unsupported.
 *
 * The trigger-discipline correctness invariant is satisfied by the
 * underlying `TugButton`'s `data-tug-focus="refuse"` attribute, which
 * `pane-focus-controller` reads to skip responder-chain promotion on
 * trigger clicks. As a result, `manager.getFirstResponder()` at
 * `captureOnOpen` time returns the prior responder (e.g., the
 * editor), not the trigger button — and the close-restore lands on
 * the right place.
 *
 * Laws: [L11] controls emit actions, [L19] component authoring guide
 *
 * ## Width-stabilized mode
 *
 * A value picker whose labels differ in length changes width every time its
 * value changes, and moves whatever is laid out beside it. `stableWidth`
 * turns that off: the face stacks every item's label in one grid cell under
 * the visible one, so the browser sizes the cell to the longest of them with
 * no measuring and no state [L06]. The stacked labels are `visibility:
 * hidden` and `aria-hidden`, which keeps them out of the accessibility tree
 * and out of Find, so only the visible label is read. It is opt-in, so no
 * existing picker's width moves.
 */

import "./tug-popup-button.css";

import React from "react";
import { ChevronDown } from "lucide-react";
import { TugButton } from "./internal/tug-button";
import type { TugButtonSize } from "./internal/tug-button";
import { TugPopupMenu } from "./tug-popup-menu";
import type { TugPopupMenuItem } from "./tug-popup-menu";
import type { TugAction } from "./action-vocabulary";
import type { FocusPolicy } from "./focus-manager";
import { cn } from "@/lib/utils";

// ---- Types ----

/**
 * Payload types supported by the `value` field of a `TugPopupButtonItem`.
 *
 * Matches the runtime-narrowable payload shapes handled by
 * `useResponderForm`'s binding slots: booleans (toggle), strings
 * (selectValue, setValueString, selectTab, closeTab, addTab,
 * toggleSectionSingle), numbers (setValueNumber), and string arrays
 * (setValueStringArray, toggleSectionMulti). If a new slot is added to
 * the form hook with a different payload shape, extend this union.
 *
 * This constraint is what gives `TugPopupButtonItem<V>` its compile-time
 * homogeneity guarantee — see the docstring on the interface itself.
 */
export type TugPopupButtonPayload = boolean | number | string | string[];

/**
 * A single item in a TugPopupButton menu. Activating the item dispatches
 * `action` through the responder chain, carrying `value` as the payload.
 *
 * - For value pickers (font size, theme, emphasis, ...), all items share a
 *   single `action` such as `"set-value"` and differ by the `value` field.
 * - For semantic-action menus (file operations, tab add, ...), each item
 *   can carry a distinct `action`.
 *
 * This mirrors the `TugEditorContextMenuItem` precedent introduced in A1,
 * with the addition of an optional `value` payload field. The precedent's
 * type-safety guarantee is preserved: `action` is `TugAction`, so
 * misspellings are compile errors and autocomplete surfaces the vocabulary.
 *
 * ## Payload homogeneity via generic parameter `V`
 *
 * `TugPopupButtonItem` is parameterized by a payload type `V` bounded to
 * `TugPopupButtonPayload`. A single items array must be homogeneous —
 * every item's `value` has the same type as every other item's `value`
 * in that array. This closes the A2.5 loophole where an array of mixed
 * string/number items could silently misroute to the wrong
 * `useResponderForm` slot.
 *
 * ### Default is `never`, not `unknown`
 *
 * The default type parameter is `never` — a deliberate choice to force
 * consumers to annotate their items at the declaration site. Writing
 * `TugPopupButtonItem[]` without a type argument resolves to
 * `TugPopupButtonItem<never>[]`, which only accepts items with
 * `value: undefined` (semantic-action items with no payload). Any
 * consumer that passes values must annotate explicitly:
 *
 * ```ts
 * // Font-size picker: numeric payload
 * const FONT_SIZE_OPTIONS: TugPopupButtonItem<number>[] = [
 *   { action: TUG_ACTIONS.SET_VALUE, value: 12, label: "12 px" },
 *   { action: TUG_ACTIONS.SET_VALUE, value: 14, label: "14 px" },
 *   // { action: TUG_ACTIONS.SET_VALUE, value: "16", label: "16 px" }  // ← compile error
 * ];
 * ```
 *
 * TypeScript will also infer `V` from an items literal passed inline to
 * `TugPopupButton`, so explicit annotation at the declaration site is
 * only required when the items array is a named `const` declared
 * separately from the component usage. Inline literals with mixed
 * payload types will fail inference (no single `V` satisfies both a
 * number and a string), resulting in a compile error.
 *
 * ## Remaining consumer discipline
 *
 * The `senderId → form hook slot` correspondence is still a runtime
 * string match — `TugPopupButtonItem<number>` doesn't force the consumer
 * to bind the senderId to `setValueNumber` rather than `setValueString`
 * at the form hook site. If the slot is wrong, the runtime narrower in
 * `use-responder-form.tsx` drops the payload and logs an `unbound
 * sender` dev warning. The compile-time guarantee is homogeneity; the
 * runtime guardrail is the dev warning.
 */
export interface TugPopupButtonItem<V extends TugPopupButtonPayload = never> {
  /**
   * The responder-chain action to dispatch when the item is activated.
   * Typed against `TugAction` so misspellings are compile errors.
   */
  action: TugAction;
  /**
   * Optional payload shipped as the dispatched event's `value` field.
   * The payload type is the generic parameter `V`, constrained to
   * `TugPopupButtonPayload`. For pure semantic-action items, `value`
   * can be omitted; for value pickers, all items in a single array
   * must share the same `V`.
   */
  value?: V;
  /** Display label for this item. */
  label: string;
  /** Optional icon node rendered before the label. */
  icon?: React.ReactNode;
  /** Whether this item is disabled. Disabled items are not interactive. */
  disabled?: boolean;
  /**
   * Checkmark state, for a menu that shows what is chosen. Set it on every
   * item of such a menu, so the labels align; omit it for no check column.
   */
  selected?: boolean;
}

/**
 * Props for TugPopupButton.
 *
 * TugPopupButton always renders a TugButton with emphasis="outlined",
 * role="option", and a ChevronDown trailing icon.
 * These are fixed; pass label, items, optional senderId and size/className.
 *
 * Parameterized by payload type `V` — flows from `items: TugPopupButtonItem<V>[]`
 * via inference or explicit annotation at the usage site.
 */
export interface TugPopupButtonProps<V extends TugPopupButtonPayload = never>
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "onClick" | "onSelect" | "onChange" | "role" | "value" | "type"
  > {
  /** Label content rendered inside the trigger button. */
  label: React.ReactNode;
  /**
   * Optional heading rendered above the trigger button. When unset, no
   * wrapping element is rendered. Mirrors `TugBox` `labelPosition="above"`
   * styling so settings popups read as labelled form fields.
   */
  topLabel?: string;
  /** List of items to display in the popup menu. */
  items: TugPopupButtonItem<V>[];
  /**
   * Stable opaque sender id for chain dispatches. Auto-derived via
   * `useId()` if omitted. Parent responders disambiguate multi-popup
   * forms by matching this id in their action handler bindings. [L11]
   */
  senderId?: string;
  /** Trigger button size. Default: "md". */
  size?: TugButtonSize;
  /**
   * Hold the trigger at the width of its widest item, so changing the value
   * never changes the button's width. Default: false.
   */
  stableWidth?: boolean;
  /** The menu content's test id. */
  menuTestId?: string;

  // ---- Focus engine ----

  /**
   * Focus group this popup's trigger is authored into. When set, the
   * trigger registers as a focusable and becomes a single stop in the engine's
   * Tab walk; when omitted, the trigger stays a plain native focus stop. Supplied
   * by the surface that owns the Tab order. Forwarded verbatim to the underlying
   * {@link TugButton} trigger.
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

// ---- TugPopupButton ----

/**
 * TugPopupButton -- convenience composition of TugPopupMenu + TugButton.
 *
 * Renders a styled TugButton (outlined-option, ChevronDown)
 * as the trigger for a TugPopupMenu. The button trigger is passed via the
 * TugPopupMenu `trigger` ReactNode prop, implementing the architectural
 * inversion where the trigger owns the menu. [D02, D04]
 *
 * Use TugPopupButton for configuration controls that need a standard
 * macOS-style popup button appearance (muted border, neutral color, chevron).
 * Use TugPopupMenu directly when the trigger needs custom appearance
 * (e.g., tab bar buttons, icon-only triggers); its items dispatch the same
 * way when they carry an `action`.
 *
 * On item activation the menu dispatches `{action, value, sender,
 * phase: "discrete"}` to the parent responder with continuation support;
 * a returned continuation runs at once, before the menu closes.
 */
function TugPopupButtonImpl<V extends TugPopupButtonPayload = never>(
  {
    label,
    topLabel,
    items,
    senderId,
    size = "md",
    stableWidth = false,
    className,
    menuTestId,
    focusGroup,
    focusOrder,
    focusPolicy,
    ...rest
  }: TugPopupButtonProps<V>,
  ref: React.ForwardedRef<HTMLButtonElement>,
): React.ReactElement {
  // The menu's items carry each item's action and value, so the menu
  // dispatches the pick itself [L11]; the id is the array index.
  const menuItems: TugPopupMenuItem[] = items.map((item, index) => ({
    id: String(index),
    action: item.action,
    value: item.value,
    label: item.label,
    icon: item.icon,
    disabled: item.disabled,
    selected: item.selected,
  }));

  const trigger = (
    <TugButton
      ref={ref}
      data-slot="tug-popup-button"
      className={cn("tug-popup-button", className)}
      {...rest}
      emphasis="outlined"
      role="option"
      size={size}
      trailing={<ChevronDown size={12} />}
      // The macOS popup-button key contract: ↓ / ↑ and any printable character
      // open the menu, alongside Space / Return.
      menuTrigger
      focusGroup={focusGroup}
      focusOrder={focusOrder}
      focusPolicy={focusPolicy}
    >
      {stableWidth ? <TugPopupButtonStableLabel label={label} items={items} /> : label}
    </TugButton>
  );

  const menu = (
    <TugPopupMenu
      trigger={trigger}
      items={menuItems}
      senderId={senderId}
      data-testid={menuTestId}
    />
  );

  if (topLabel === undefined) return menu;

  return (
    <div className="tug-popup-button-stack">
      <span className="tug-popup-button-top-label">{topLabel}</span>
      {menu}
    </div>
  );
}

/**
 * The face of a width-stabilized popup button: the visible label and every
 * item's label stacked in one grid cell. Only the visible one paints; the
 * rest hold the cell open to the widest of them and are hidden from the
 * accessibility tree and from Find.
 */
export function TugPopupButtonStableLabel({
  label,
  items,
}: {
  label: React.ReactNode;
  items: ReadonlyArray<{ label: string }>;
}): React.ReactElement {
  return (
    <span className="tug-popup-button-stable" data-slot="tug-popup-button-stable">
      <span className="tug-popup-button-stable-visible">{label}</span>
      {items.map((item, index) => (
        <span key={index} className="tug-popup-button-stable-reserve" aria-hidden="true">
          {item.label}
        </span>
      ))}
    </span>
  );
}

/**
 * The popup button. Its element is the trigger button in both of its shapes —
 * with a `topLabel` the trigger sits in a label stack, and the ref, the
 * caller's `className` and every native prop still reach the trigger.
 */
export const TugPopupButton = React.forwardRef(TugPopupButtonImpl) as <
  V extends TugPopupButtonPayload = never,
>(
  props: TugPopupButtonProps<V> & { ref?: React.Ref<HTMLButtonElement> },
) => React.ReactElement;
