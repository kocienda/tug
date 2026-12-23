/**
 * TugAccordion — Collapsible content sections.
 *
 * Wraps @radix-ui/react-accordion. Supports single and multiple open modes,
 * chevron rotation indicator, variant-driven border styles (separator, outline,
 * inset, plain), and TugBox disabled cascade. Animation uses CSS keyframes
 * with Radix's content-height variable, timed by component tokens that scale
 * with `--tug-timing`.
 *
 * ## Headers
 *
 * A header is the trigger (a Radix `<button>`) and, beside it, an optional
 * `trailing` cell for live controls — a menu, a verb row, an atom — which are
 * never nested inside the button. A press anywhere on the header that is not on
 * one of those controls toggles the section, so the whole row is the target.
 * The chevron leads or trails (`chevron`); headers may stick to the top of the
 * scroll container (`stickyHeaders`).
 *
 * ## Option-press
 *
 * On a multiple-open accordion, an Option-press on a header moves every sibling
 * the way the pressed section moves — open all, or close all — as a macOS
 * outline does. The rules live in `tug-accordion-press.ts`. A modifier is an
 * accelerator, never the only door: a surface that offers bulk moves names them
 * in its own menu.
 *
 * Per [L11], TugAccordion is a control: when the user expands or collapses
 * an item, it dispatches a `toggleSection` action through the responder
 * chain. The payload's `value` is `string` for `type="single"` and
 * `string[]` for `type="multiple"`; the responder handler narrows on the
 * shape. Uncontrolled accordions still dispatch — Radix's internal state
 * stays in sync regardless of whether anyone observes the dispatch.
 *
 * ## Single-mode collapse-all sentinel
 *
 * For `type="single" collapsible`, when the user collapses the currently
 * open item (closing all items), Radix reports the new value as an empty
 * string `""`. TugAccordion forwards that sentinel verbatim in the
 * `toggleSection` dispatch, so handlers bound via
 * `useResponderForm.toggleSectionSingle` must treat `""` as "no open
 * section." This is a deliberate passthrough of Radix's convention —
 * don't map it to `null` or `undefined` at the dispatch layer, because
 * doing so would lose the ability to represent the distinct "user
 * explicitly collapsed the section" event.
 *
 * Laws: [L06] appearance via CSS, [L11] controls emit actions; responders
 *       handle actions, [L14] Radix Presence owns DOM lifecycle — use
 *       CSS keyframes, [L16] pairings declared, [L19] component authoring guide
 */

import "./tug-accordion.css";
import type { TugDensity } from "./tug-vocabulary";

import React, {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import * as Accordion from "@radix-ui/react-accordion";
import { ChevronDown, ChevronRight } from "lucide-react";
import { multiToggled, siblingsToggled, singleToggled, type SectionOpener } from "./tug-accordion-press";
import { cn } from "@/lib/utils";
import { TugIconButton } from "./tug-icon-button";
import { useTugBoxDisabled } from "./internal/tug-box-context";
import { useControlDispatch } from "./use-control-dispatch";
import { TUG_ACTIONS } from "./action-vocabulary";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "./use-component-state-preservation";
import { useItemGroupKeyboard } from "./use-item-group-keyboard";
import { useFocusManager } from "./use-focusable";
import { FocusModeContext } from "./focus-manager";
import type { FocusPolicy } from "./focus-manager";

// ---- Focus engine context ----

/**
 * Threads the engine state from `TugAccordion` (which owns the registration, the
 * movement cursor, and the descend wiring) down to each `TugAccordionItem`. The
 * accordion is one item-container stop: Tab lands the ring on the
 * accordion, arrows move a cursor over headers, Space toggles the cursor
 * section, and Enter **descends** into an open section's content (a pushed
 * non-trapped scope). Each item's content is wrapped in the section's own focus
 * **mode** (`scopeIdFor(value)`) so its inner controls become reachable once the
 * user descends. Inert (engine off) unless the accordion was authored into a
 * `focusGroup`.
 */
interface AccordionFocusContextValue {
  /** True when the accordion is registered as an engine focus stop. */
  focusEngineActive: boolean;
  /** The pushed-scope id for a section value (so its content joins that mode). */
  scopeIdFor: (value: string) => string;
  /** Move the cursor to a header (e.g. a pointer click). */
  notifyCursor: (value: string) => void;
  /** Where the chevron sits. */
  chevron: TugAccordionChevron;
  /**
   * Toggle a section from a header press. `allSiblings` (an Option-press) moves
   * every sibling with it on a multiple-open accordion.
   */
  pressHeader: (value: string, allSiblings: boolean) => void;
  /** A press Radix toggles by itself is about to land on a header. */
  notifyPress: (value: string, by: SectionOpener) => void;
}

const AccordionFocusContext = React.createContext<AccordionFocusContextValue>({
  focusEngineActive: false,
  scopeIdFor: () => "",
  notifyCursor: () => {},
  chevron: "trailing",
  pressHeader: () => {},
  notifyPress: () => {},
});

// ---- TugAccordion Props (discriminated union) ----

/** Single-mode accordion: one item open at a time. */
export interface TugAccordionSingleProps {
  /** One item open at a time. */
  type: "single";
  /**
   * Currently open item (controlled).
   * @selector [data-state="open"] on the matching item
   */
  value?: string;
  /** Initial open item (uncontrolled). */
  defaultValue?: string;
  /**
   * Allow all items to be closed simultaneously.
   * @default false
   */
  collapsible?: boolean;
}

/** Multiple-mode accordion: any combination of items may be open. */
export interface TugAccordionMultipleProps {
  /** Any combination of items open simultaneously. */
  type: "multiple";
  /**
   * Currently open items (controlled).
   * @selector [data-state="open"] on matching items
   */
  value?: string[];
  /** Initial open items (uncontrolled). */
  defaultValue?: string[];
}

/** Border variant for the accordion. */
export type TugAccordionVariant = "separator" | "outline" | "inset" | "plain";

/** An item's header treatment. `section` rules the header off from what stands above it and mutes its ink, for a section among sections. */
export type TugAccordionItemVariant = "default" | "section";

/** Where a header's chevron sits: after the line (default), before it as an outline's twist, or at the header's very end, after its trailing controls. */
export type TugAccordionChevron = "trailing" | "leading" | "end";

/** How much room a trigger takes: a padded row, or one line of its own text. */
export type TugAccordionDensity = TugDensity;

/** Shared props merged with the discriminated union. */
export interface TugAccordionSharedProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "defaultValue" | "dir"> {
  /**
   * Border style for items.
   * - "separator" — divider lines between items (default)
   * - "outline" — single border around the entire group
   * - "inset" — each item has its own border with rounded corners, gap between
   * - "plain" — no borders
   * @selector .tug-accordion-separator | .tug-accordion-outline | .tug-accordion-inset | .tug-accordion-plain
   * @default "separator"
   */
  variant?: TugAccordionVariant;
  /**
   * `compact` strips the trigger to one line of its own text, for an
   * accordion that is a fold at the foot of something rather than a list.
   * @selector [data-density="compact"]
   * @default "regular"
   */
  density?: TugAccordionDensity;
  /**
   * Where each header's chevron sits. `leading` draws an outline's twist before
   * the line — pointing right when closed, down when open — for an accordion
   * whose headers carry controls at their trailing edge. `end` draws it at the
   * header's far edge, after those controls, so the line's own lead (an
   * emblem, a tile) stands on the content's edge below it; a press on it is a
   * press on the header, which toggles the section.
   * @selector [data-chevron="leading"] | [data-chevron="end"]
   * @default "trailing"
   */
  chevron?: TugAccordionChevron;
  /**
   * Headers stick to the top of the nearest scroll container while their
   * section scrolls under them. The header paints the ambient surface so the
   * content passes beneath it. An `outline` or `inset` variant clips its
   * items, which defeats sticking; use `separator` or `plain`.
   * @selector [data-sticky-headers]
   * @default false
   */
  stickyHeaders?: boolean;
  /**
   * The inset a section's content stands in. `regular` (default) pads it
   * from the header and the edges; `none` draws it flush, for a host whose
   * content lays out its own edges (a card of nested sections). This
   * accordion's own sections only: a nested accordion chooses for itself.
   * @selector [data-content-inset="none"]
   * @default "regular"
   */
  contentInset?: "regular" | "none";
  /**
   * Disables all items. Merges with TugBox disabled cascade.
   * @selector [data-disabled]
   * @default false
   */
  disabled?: boolean;
  /**
   * Stable opaque sender id for chain dispatches. Auto-derived via `useId()`
   * if omitted. Parent responders disambiguate multi-accordion forms by
   * matching this id in their `toggleSection` handler bindings. [L11]
   */
  senderId?: string;
  /** TugAccordionItem children. */
  children: React.ReactNode;
  /**
   * Opt the accordion into the Component State Preservation Protocol
   * ([D13], [A9]). When provided (and rendered inside a card), the
   * open section value is captured into
   * `bag.components[componentStatePreservationKey]` at every save
   * trigger and reapplied on the next mount.
   *
   * Controlled (`value` prop provided): restore dispatches a
   * `toggleSection` action through the responder chain so the
   * parent state owner updates — best-effort, since the parent is
   * the source of truth. In uncontrolled mode, the accordion mirrors
   * Radix's open value in its own `useState` so restore can
   * programmatically update it.
   *
   * Preserved shape: `{ value: string }` for `type="single"`,
   * `{ value: string[] }` for `type="multiple"`. Restore validates
   * the shape against the current `props.type` and silently drops
   * mismatches (a payload from a re-typed accordion).
   *
   * Absence of `componentStatePreservationKey` means "not preserved"
   * — gallery demos and tests that render the accordion outside a
   * card stay unaffected.
   */
  componentStatePreservationKey?: string;

  // ---- Focus engine ----

  /**
   * Focus group this accordion is authored into. When set, the accordion
   * registers as a **single item-container stop** in the engine's Tab walk: Tab
   * lands the ring on the accordion with the movement cursor on the first header,
   * Up/Down/Home/End move the cursor (replacing Radix's built-in arrow roving),
   * Space toggles the cursor section, and Enter **descends** into an open
   * section's content (a non-trapped scope; Escape ascends). When omitted, the
   * headers stay plain native Tab stops with Radix's own arrow roving. Supplied
   * by the surface that owns the Tab order.
   */
  focusGroup?: string;
  /** Order within {@link focusGroup}. Defaults to 0 (registration order breaks ties). */
  focusOrder?: number;
  /**
   * Walk policy when registered: `accept` (default) is an ordinary Tab stop;
   * `skip` is reachable only in accessibility mode.
   */
  focusPolicy?: FocusPolicy;
  /**
   * Move the section under the keyboard cursor one place up or down, on ⌥↑ /
   * ⌥↓. The host owns the order: it answers `true` when it moved the section
   * (the cursor then follows it to its new place) and `false` when that
   * section does not move there. Only with {@link focusGroup}. Absent, the
   * keys do nothing here.
   */
  onMoveSection?: (value: string, direction: "up" | "down") => boolean;
  /**
   * The user's own press is opening this one section, by a pointer or by a
   * key. It is said beside the `toggleSection` the press dispatches, for a
   * host that does something more when a person opens a section. It is never
   * said of a section closing, of an Option-press, which moves every sibling,
   * or of a change to `value`.
   */
  onOpenSection?: (value: string, by: SectionOpener) => void;
}

/** TugAccordion props — discriminated union of single/multiple modes plus shared props. */
export type TugAccordionProps = (TugAccordionSingleProps | TugAccordionMultipleProps) &
  TugAccordionSharedProps;

/** Serialized shape of `TugAccordion`'s preserved open value. */
interface TugAccordionState {
  /** Open section id for `type="single"` (or `""` collapsed-all);
   *  array of open section ids for `type="multiple"`. */
  value: string | string[];
}

// ---- TugAccordion ----

export const TugAccordion = React.forwardRef<HTMLDivElement, TugAccordionProps>(
  function TugAccordion(props, ref) {
    const {
      variant = "separator",
      density = "regular",
      chevron = "trailing",
      stickyHeaders = false,
      contentInset = "regular",
      disabled = false,
      senderId,
      className,
      children,
      componentStatePreservationKey,
      focusGroup,
      focusOrder = 0,
      focusPolicy,
      onMoveSection,
      onOpenSection,
      ...rest
    } = props;

    const boxDisabled = useTugBoxDisabled();
    const effectiveDisabled = disabled || boxDisabled;

    // Chain dispatch [L11]: targeted dispatch of `toggleSection` to
    // the parent responder. Single-mode payload is `string` (the open
    // item id, or "" when collapsed); multi-mode payload is `string[]`.
    // Uncontrolled accordions still dispatch — Radix tracks the open
    // set internally and we just notify the chain.
    const { dispatch: controlDispatch } = useControlDispatch();
    const fallbackSenderId = useId();
    const effectiveSenderId = senderId ?? fallbackSenderId;

    // When the parent supplies `value`, it owns the source of truth
    // (classic controlled mode). When it doesn't, Radix normally owns
    // internal state via `defaultValue` — but that state is opaque
    // to us, so we can't programmatically restore it. To keep opt-in
    // state preservation working cleanly in the uncontrolled case,
    // mirror Radix's value in our own `useState` and pass it back to
    // Radix as `value`. The user still clicks the same elements;
    // `handleValueChange` keeps the mirror in sync.
    //
    // The discriminated union (`type="single"` vs `"multiple"`) gives
    // the preserved shape two variants. Mirror it as
    // `string | string[]` and narrow at each access site by
    // `props.type`. [L11]
    const isExternallyControlled = props.value !== undefined;
    const savedAccordionState = useSavedComponentState<TugAccordionState>(
      componentStatePreservationKey,
    );
    const [internalValue, setInternalValue] = useState<string | string[]>(
      () => {
        if (props.type === "single") {
          if (typeof savedAccordionState?.value === "string") {
            return savedAccordionState.value;
          }
          return props.defaultValue ?? "";
        }
        if (
          Array.isArray(savedAccordionState?.value) &&
          savedAccordionState.value.every((v) => typeof v === "string")
        ) {
          return savedAccordionState.value as string[];
        }
        return props.defaultValue ?? [];
      },
    );
    const effectiveValue = isExternallyControlled
      ? (props.value as string | string[])
      : internalValue;

    const handleSingleValueChange = useCallback(
      (value: string) => {
        if (!isExternallyControlled) {
          setInternalValue(value);
        }
        controlDispatch({
          action: TUG_ACTIONS.TOGGLE_SECTION,
          value,
          sender: effectiveSenderId,
          phase: "discrete",
        });
      },
      [controlDispatch, effectiveSenderId, isExternallyControlled],
    );
    const handleMultiValueChange = useCallback(
      (value: string[]) => {
        if (!isExternallyControlled) {
          setInternalValue(value);
        }
        controlDispatch({
          action: TUG_ACTIONS.TOGGLE_SECTION,
          value,
          sender: effectiveSenderId,
          phase: "discrete",
        });
      },
      [controlDispatch, effectiveSenderId, isExternallyControlled],
    );

    // Opt-in Component State Preservation Protocol. The hook no-ops
    // when `componentStatePreservationKey` is undefined, so standalone
    // / gallery uses remain unaffected. Capture reads the
    // `effectiveValue` source of truth; the mount-in-saved-state half
    // lives above in `useState`'s initializer. [D13] / [A9].
    useComponentStatePreservation<TugAccordionState>({
      componentStatePreservationKey,
      captureState: () => ({ value: effectiveValue }),
    });

    // ---- Item-container keyboard ----
    //
    // When authored into a focus group, the accordion is one stop in the engine
    // Tab walk: the ring stays on the accordion (never a header), a movement
    // cursor traverses the headers under Up/Down/Home/End, Space toggles the
    // cursor section, and Enter **descends** into an open section's content. The
    // descended content lives in the section's own focus mode (`scopeIdFor`), so
    // pushing that scope makes its inner controls the walk. `preventDefault()` on
    // a handled arrow key skips Radix's composed arrow handler.
    const focusEngineActive = focusGroup !== undefined;
    const autoFocusId = useId();
    const rootRef = useRef<HTMLDivElement | null>(null);
    const manager = useFocusManager();

    const scopeIdFor = useCallback(
      (value: string): string => `${autoFocusId}-section-${value}`,
      [autoFocusId],
    );

    // Enabled trigger headers in DOM order (each carries `data-accordion-value`).
    // This accordion's own: a nested accordion's headers sit inside a section's
    // content, in that section's focus mode, and are never this cursor's.
    const enabledTriggers = useCallback((): HTMLElement[] => {
      const root = rootRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>("[data-accordion-value]"),
      ).filter(
        (el) =>
          el.closest(".tug-accordion") === root &&
          !(el as HTMLButtonElement).disabled &&
          el.getAttribute("aria-disabled") !== "true",
      );
    }, []);
    const valueOf = (el: Element | null): string =>
      el?.getAttribute("data-accordion-value") ?? "";

    // Toggle the section's open state — the same effect as a header click,
    // routed through the chain so the controlled `value` owner updates.
    const isSectionOpen = useCallback(
      (value: string): boolean =>
        props.type === "single"
          ? effectiveValue === value
          : (effectiveValue as string[]).includes(value),
      [props.type, effectiveValue],
    );
    const notifyPress = useCallback(
      (value: string, by: SectionOpener) => {
        if (!isSectionOpen(value)) onOpenSection?.(value, by);
      },
      [isSectionOpen, onOpenSection],
    );
    const toggleSection = useCallback(
      (value: string, by: SectionOpener) => {
        notifyPress(value, by);
        if (props.type === "single") {
          handleSingleValueChange(singleToggled(effectiveValue as string, value));
        } else {
          handleMultiValueChange(multiToggled(effectiveValue as string[], value));
        }
      },
      [props.type, effectiveValue, handleSingleValueChange, handleMultiValueChange, notifyPress],
    );

    // The sections of THIS accordion a press could open, in order — never a
    // nested accordion's, which sit inside a section's content, and never a
    // disabled section or one with nothing to open (`empty`).
    const siblingValues = useCallback((): string[] => {
      const root = rootRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(".tug-accordion-item"),
      )
        .filter(
          (el) =>
            el.closest(".tug-accordion") === root &&
            !el.hasAttribute("data-disabled") &&
            !el.hasAttribute("data-empty"),
        )
        .map((el) => el.getAttribute("data-accordion-item-value") ?? "")
        .filter((v) => v !== "");
    }, []);

    // A header press: one section, or (Option, multiple-open) every sibling.
    const pressHeader = useCallback(
      (value: string, allSiblings: boolean) => {
        if (allSiblings && props.type === "multiple") {
          handleMultiValueChange(
            siblingsToggled(effectiveValue as string[], siblingValues(), value),
          );
          return;
        }
        toggleSection(value, "pointer");
      },
      [props.type, effectiveValue, siblingValues, handleMultiValueChange, toggleSection],
    );

    // The section content's first engine focusable (only present when open).
    const sectionFirstFocusable = useCallback((triggerEl: Element | null): Element | null => {
      const item = triggerEl?.closest(".tug-accordion-item");
      return item?.querySelector("[data-tug-focusable]") ?? null;
    }, []);

    // Carry an Enter-press through an expand into the descend once the content
    // has mounted (a completed effect below). Holds the pending section value.
    const pendingDescendRef = useRef<string | null>(null);
    const completeDescend = useCallback(
      (value: string) => {
        if (manager === null) return;
        const trigger = enabledTriggers().find((el) => valueOf(el) === value) ?? null;
        const inner = sectionFirstFocusable(trigger);
        const innerId = inner?.getAttribute("data-tug-focusable");
        if (!innerId) return; // no navigable content — stay on the headers
        manager.pushFocusMode(scopeIdFor(value), { trapped: false });
        manager.place(null, { kind: "focusable", id: innerId }, {
          modality: "keyboard",
        });
        pendingDescendRef.current = null;
      },
      [manager, enabledTriggers, sectionFirstFocusable, scopeIdFor],
    );

    const {
      attachRoot,
      onKeyDown: focusKeyDown,
      syncItems,
      setCursor,
      cursorElement,
    } = useItemGroupKeyboard({
      id: autoFocusId,
      group: focusGroup ?? "",
      order: focusOrder,
      policy: focusPolicy,
      register: focusEngineActive,
      collectItems: enabledTriggers,
      initialIndex: () => 0,
      // Descendable when the cursor section is open and has navigable content.
      currentItemDescendable: () => {
        const el = cursorElement();
        return el?.getAttribute("data-state") === "open" && sectionFirstFocusable(el) !== null;
      },
      // Space, and Enter on a non-descendable section: toggle expand/collapse.
      onSelect: (element) => toggleSection(valueOf(element), "keyboard"),
      // Enter on an open section with content: descend into it.
      onDescend: (element) => {
        const value = valueOf(element);
        if (!isSectionOpen(value)) {
          toggleSection(value, "keyboard"); // expand first; the effect completes the descend
        }
        pendingDescendRef.current = value;
        completeDescend(value);
      },
      // ⌥↑ / ⌥↓: move the cursor's section, when the host orders them.
      ...(onMoveSection !== undefined
        ? {
            onKey: (event: KeyboardEvent, element: Element | null): boolean => {
              if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return false;
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
              const value = valueOf(element);
              if (value === "") return false;
              // The key is the accordion's whether or not the section moved:
              // at an end it stays put, and nothing else reads ⌥↑ here.
              // The cursor's destination is set before the host commits,
              // since a host may draw the new order synchronously.
              pendingCursorRef.current = value;
              if (!onMoveSection(value, event.key === "ArrowUp" ? "up" : "down")) {
                pendingCursorRef.current = null;
              }
              return true;
            },
          }
        : {}),
    });

    // A section moved by ⌥↑/↓ keeps the cursor: once the host has drawn the
    // new order, the cursor goes to the section's new place.
    const pendingCursorRef = useRef<string | null>(null);
    useLayoutEffect(() => {
      const pending = pendingCursorRef.current;
      if (pending === null) return;
      const index = enabledTriggers().findIndex((el) => valueOf(el) === pending);
      if (index < 0) return;
      pendingCursorRef.current = null;
      setCursor(index);
    });

    // Complete a pending descend once the expanded content (and its focusables)
    // have mounted — re-runs whenever the open set changes.
    useLayoutEffect(() => {
      const pending = pendingDescendRef.current;
      if (pending !== null && isSectionOpen(pending)) {
        completeDescend(pending);
      }
    }, [effectiveValue, isSectionOpen, completeDescend]);

    // Keep the cursor's range current as the children change.
    const childCount = React.Children.count(children);
    useLayoutEffect(() => {
      if (focusEngineActive) syncItems();
    }, [focusEngineActive, childCount, syncItems]);

    const setRootRef = useCallback(
      (node: HTMLDivElement | null) => {
        rootRef.current = node;
        attachRoot(node);
        if (typeof ref === "function") ref(node);
        else if (ref !== null && ref !== undefined) {
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [ref, attachRoot],
    );

    // A pointer click on a header parks the cursor on it (Radix toggles).
    const notifyCursor = useCallback(
      (value: string) => {
        const idx = enabledTriggers().findIndex((el) => valueOf(el) === value);
        if (idx >= 0) setCursor(idx);
      },
      [enabledTriggers, setCursor],
    );

    const focusCtx: AccordionFocusContextValue = {
      focusEngineActive,
      scopeIdFor,
      notifyCursor,
      chevron,
      pressHeader,
      notifyPress,
    };

    // Build Radix-compatible props with effectiveDisabled, our internal
    // onValueChange, and the controlled `value` injected. The
    // discriminated union is preserved via `props.type` so the right
    // callback shape and value type go to Radix.
    //
    // `defaultValue` is intentionally dropped from the spread when
    // `componentStatePreservationKey` is set — Radix would otherwise
    // treat the component as uncontrolled (preferring `defaultValue`
    // over `value`). Since we always pass `value` here, the prop
    // redundantly survives but does nothing; stripping it via
    // destructure removes the surface ambiguity for future readers.
    const radixSingleRest = props.type === "single"
      ? (() => {
          const r = rest as Record<string, unknown>;
          const { defaultValue: _dv, value: _v, ...rrest } = r;
          return rrest;
        })()
      : rest;
    const radixMultiRest = props.type === "multiple"
      ? (() => {
          const r = rest as Record<string, unknown>;
          const { defaultValue: _dv, value: _v, ...rrest } = r;
          return rrest;
        })()
      : rest;
    const rootProps =
      props.type === "single"
        ? ({
            ...radixSingleRest,
            disabled: effectiveDisabled,
            value: effectiveValue as string,
            onValueChange: handleSingleValueChange,
          } as React.ComponentPropsWithoutRef<typeof Accordion.Root>)
        : ({
            ...radixMultiRest,
            disabled: effectiveDisabled,
            value: effectiveValue as string[],
            onValueChange: handleMultiValueChange,
          } as React.ComponentPropsWithoutRef<typeof Accordion.Root>);

    return (
      <Accordion.Root
        ref={setRootRef}
        data-slot="tug-accordion"
        data-density={density === "compact" ? "compact" : undefined}
        data-chevron={chevron === "trailing" ? undefined : chevron}
        data-sticky-headers={stickyHeaders ? "" : undefined}
        data-content-inset={contentInset === "none" ? "none" : undefined}
        // Any section open: a host whose own element reads the fold (a
        // preview that stands down while the full text is shown) reads it here.
        data-open={
          (Array.isArray(effectiveValue) ? effectiveValue.length > 0 : effectiveValue !== "") || undefined
        }
        className={cn(
          "tug-accordion",
          `tug-accordion-${variant}`,
          className,
        )}
        {...rootProps}
        // The accordion root is the single Tab stop and the ring target when the
        // engine owns the Tab order; the cursor moves over the headers.
        tabIndex={focusEngineActive ? 0 : rootProps.tabIndex}
        // When the engine owns the Tab order, our handler replaces Radix's arrow
        // roving (it `preventDefault`s, which skips Radix's composed handler);
        // otherwise Radix's own keydown handler is left untouched.
        onKeyDown={focusEngineActive ? focusKeyDown : rootProps.onKeyDown}
      >
        <AccordionFocusContext.Provider value={focusCtx}>
          {children}
        </AccordionFocusContext.Provider>
      </Accordion.Root>
    );
  },
);

/* ---------------------------------------------------------------------------
 * TugAccordionItem
 * ---------------------------------------------------------------------------*/

/**
 * What counts as a live control in a header's controls cell: a press that lands
 * in one is that control's, and never toggles the section. A control that is
 * not one of these elements opts in with `data-accordion-press="own"`.
 */
const HEADER_LIVE_CONTROL =
  'button, a[href], input, select, textarea, [role="button"], [role="menuitem"], ' +
  '[role="link"], [contenteditable="true"], [data-accordion-press="own"]';

/** TugAccordionItem props. */
export interface TugAccordionItemProps {
  /** Unique identifier for this item within the accordion. */
  value: string;
  /**
   * Trigger content — the clickable header. Accepts ReactNode (string or layout).
   */
  trigger: React.ReactNode;
  /**
   * Collapsible content revealed when the item is open.
   * @selector [data-state="open"] | [data-state="closed"]
   */
  children: React.ReactNode;
  /**
   * Disables this item individually.
   * @selector [data-disabled]
   * @default false
   */
  disabled?: boolean;
  /** Additional CSS class names. */
  className?: string;
  /**
   * The item's `data-slot`, for a host whose item is also one of its own
   * named parts (a cycle, an arc line). The accordion finds its items by
   * their `tug-accordion-item` class, never by this slot.
   * @default "tug-accordion-item"
   */
  "data-slot"?: string;
  /**
   * Live controls drawn at the header's trailing edge, beside the trigger and
   * never inside it — an options menu, a verb row, an atom. A press on one of
   * them is the control's own; a press anywhere else on the header toggles the
   * section.
   * @selector [data-has-trailing] on the header
   */
  trailing?: React.ReactNode;
  /**
   * Which part of the header takes the row. `trigger` (default) gives the
   * trigger the width and the {@link trailing} cell its own size at the
   * trailing edge; `trailing` shrinks the trigger to its chevron and gives
   * the trailing cell the rest, for a header whose line is itself made of
   * live parts (atoms, a verb row) that must not sit inside the trigger's
   * button.
   * @selector [data-fill="trailing"] on the header
   * @default "trigger"
   */
  fill?: "trigger" | "trailing";
  /**
   * The section has nothing to open. The header keeps its chevron, dimmed, so
   * every row's edge is the same, and a press on it does nothing; unlike
   * `disabled`, the header's controls stay live and the row is not dimmed.
   * @selector [data-empty] on the item and the header
   * @default false
   */
  empty?: boolean;
  /**
   * What the section opens is drawn by its host somewhere else, such as on a
   * map above the accordion. The header toggles as any other does and the item
   * says it is open, but it draws no content and no chevron, since nothing
   * opens under it.
   * @selector [data-elsewhere] on the item
   * @default false
   */
  elsewhere?: boolean;
  /**
   * The header's treatment. `section` draws a hairline rule above the header
   * and mutes its ink, for a section of a card that is a stack of sections.
   * @selector [data-variant="section"] on the item
   * @default "default"
   */
  variant?: TugAccordionItemVariant;
  /**
   * A press anywhere on the item, bubbled from its header or content: how
   * a host makes the section carryable (`useBlockReorder`'s arm, with a
   * header handle). It never replaces the header's own press.
   */
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
}

export const TugAccordionItem = React.forwardRef<HTMLDivElement, TugAccordionItemProps>(
  function TugAccordionItem(
    { value, trigger, children, disabled, className, trailing, fill = "trigger", empty = false, elsewhere = false, variant = "default", ...rest },
    ref,
  ) {
    // Engine wiring, when the parent accordion is engine-driven. The trigger
    // carries `data-accordion-value` for the parent's DOM-query cursor, is never
    // a Tab stop (`tabIndex=-1` — the accordion root is the one stop), and keeps
    // `data-tug-focus="refuse"` so a click toggles without stealing the key view.
    // A click parks the cursor on the header. The content is wrapped in the
    // section's own focus **mode** so its inner controls become the walk once the
    // user descends. Inert when the accordion is not in a focus group.
    const { focusEngineActive, scopeIdFor, notifyCursor, chevron, pressHeader, notifyPress } = useContext(
      AccordionFocusContext,
    );
    const triggerFocusProps = focusEngineActive
      ? {
          "data-accordion-value": value,
          "data-tug-focus": "refuse" as const,
          tabIndex: -1,
        }
      : {};

    // The trigger's press. A plain press is Radix's own toggle; an Option-press
    // is taken here (`preventDefault` skips Radix's composed handler) and moves
    // every sibling. Either way the engine cursor parks on the header.
    const onTriggerClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled || empty) return;
      if (focusEngineActive) notifyCursor(value);
      if (event.altKey) {
        event.preventDefault();
        pressHeader(value, true);
        return;
      }
      // A key's click carries no press count.
      notifyPress(value, event.detail > 0 ? "pointer" : "keyboard");
    };

    // A press on the header outside the trigger: on a live control it is the
    // control's; anywhere else — the controls cell's own padding and gaps — it
    // toggles, so the whole row is the target. A press in a control's portal (a
    // menu opened from the header) bubbles here through React but is not on
    // the header, so it is not a header press.
    const onHeaderClick = (event: React.MouseEvent<HTMLHeadingElement>) => {
      if (disabled || empty || event.defaultPrevented) return;
      const target = event.target as Element;
      const header = event.currentTarget;
      if (!header.contains(target)) return;
      if (target.closest(".tug-accordion-trigger") !== null) return;
      const control = target.closest(HEADER_LIVE_CONTROL);
      if (control !== null && header.contains(control)) return;
      if (focusEngineActive) notifyCursor(value);
      pressHeader(value, event.altKey);
    };

    // The end chevron's press: a ghost icon button of its own, outside the
    // trigger, whose click is the header's toggle. A button, so a press on it
    // never arms a section carry and never takes focus (TugIconButton refuses
    // click focus); `tabIndex=-1` because the accordion root is the one stop.
    const onEndChevronClick = (event?: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled || empty) return;
      if (focusEngineActive) notifyCursor(value);
      pressHeader(value, event?.altKey === true);
    };

    const chevronMark =
      chevron === "leading" ? (
        <ChevronRight className="tug-accordion-chevron" aria-hidden="true" />
      ) : (
        <ChevronDown className="tug-accordion-chevron" aria-hidden="true" />
      );

    const content = <div className="tug-accordion-content-inner">{children}</div>;

    return (
      <Accordion.Item
        ref={ref}
        data-slot="tug-accordion-item"
        value={value}
        disabled={disabled}
        className={cn("tug-accordion-item", className)}
        {...rest}
        data-accordion-item-value={value}
        data-empty={empty ? "" : undefined}
        data-elsewhere={elsewhere ? "" : undefined}
        data-variant={variant === "section" ? "section" : undefined}
      >
        <Accordion.Header
          className="tug-accordion-header"
          data-has-trailing={trailing !== undefined ? "" : undefined}
          data-fill={fill === "trailing" ? "trailing" : undefined}
          data-empty={empty ? "" : undefined}
          onClick={onHeaderClick}
        >
          <Accordion.Trigger
            className="tug-accordion-trigger"
            {...triggerFocusProps}
            {...(empty ? { disabled: true } : {})}
            onClick={onTriggerClick}
          >
            {chevron === "leading" && !elsewhere ? chevronMark : null}
            <span className="tug-accordion-trigger-content">{trigger}</span>
            {chevron === "trailing" && !elsewhere ? chevronMark : null}
          </Accordion.Trigger>
          {trailing !== undefined ? (
            <div
              className="tug-accordion-header-trailing"
              data-slot="tug-accordion-header-trailing"
            >
              {trailing}
            </div>
          ) : null}
          {chevron === "end" && !elsewhere ? (
            <TugIconButton
              className="tug-accordion-end-chevron"
              data-slot="tug-accordion-end-chevron"
              size="xs"
              emphasis="ghost"
              icon={chevronMark}
              aria-label="Open or close"
              tabIndex={-1}
              disabled={disabled === true || empty}
              onClick={onEndChevronClick}
            />
          ) : null}
        </Accordion.Header>
        {elsewhere ? null : (
          <Accordion.Content className="tug-accordion-content">
            {focusEngineActive ? (
              <FocusModeContext.Provider value={scopeIdFor(value)}>
                {content}
              </FocusModeContext.Provider>
            ) : (
              content
            )}
          </Accordion.Content>
        )}
      </Accordion.Item>
    );
  },
);
