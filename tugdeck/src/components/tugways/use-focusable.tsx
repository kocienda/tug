/**
 * useFocusable -- register a component as a focusable in the focus engine.
 *
 * The focus-engine sibling of `useResponder`: where `useResponder` registers
 * a node in the action-routing chain, `useFocusable` registers a stop in the
 * app-authored Tab walk. A component can be both -- the two axes (action
 * routing vs. keyboard target) are independent ([P01]).
 *
 * Tolerant by design, exactly like `useOptionalResponder` ([L26]): inside a
 * `FocusManagerContext` it registers the focusable and writes
 * `data-tug-focusable`; outside one it is a silent no-op so leaf controls can
 * still render in standalone previews and tests without a provider. The
 * returned `focusableRef` and the registration both key off the manager, so a
 * provider transition (null <-> non-null) flips the registration and the
 * attribute without ever replacing the DOM element -- mount identity is
 * preserved.
 *
 * Registration runs in `useLayoutEffect` ([L03]): the focusable must be in the
 * registry before any keyboard handler that walks it can fire. `consumesTab`
 * is held by reference (read live at dispatch time) so a component can toggle
 * its Tab-consuming sub-state without re-registering; structural fields
 * (`id` / `group` / `order` / `policy`) re-register when they change.
 */

import React, { useCallback, useContext, useLayoutEffect, useRef } from "react";
import { FocusManagerContext, FocusModeContext } from "./focus-manager";
import type { FocusPolicy, KeyViewBehavior } from "./focus-manager";
import { CardIdContext } from "@/lib/card-id-context";

// ---- Options / result ----

export interface UseFocusableOptions {
  /** Stable id for this focusable. Should be a constant at the call site. */
  id: string;
  /** Named focus group; the walk sorts by (group ordinal, item order) ([P02]). */
  group: string;
  /** Item order within the group. */
  order: number;
  /** Walk policy. Defaults to `accept`. */
  policy?: FocusPolicy;
  /**
   * Whether to actually register. Defaults to `true`. A control that is only
   * *authored* into the Tab walk by its surrounding surface passes `false`
   * until that surface supplies a group — keeping it a plain native focus stop
   * (the global ring still paints on keyboard focus) without making the app's
   * walk non-empty and thereby suppressing native Tab for its un-authored
   * siblings. The end-state model: a control joins the walk when its surface
   * authors a focus group for it ([P02]).
   */
  register?: boolean;
  /**
   * Transient "I consume Tab right now" predicate (e.g. an editor with an open
   * completion). Held by reference and read live, so toggling it does not
   * re-register the focusable.
   */
  consumesTab?: () => boolean;
  /**
   * The component's key-view behavior ([P01]) — container kind, commit mode,
   * descend/select/act callbacks, and a key-capture predicate. Read live at
   * dispatch time (held by reference), so a component may vary what its current
   * item descends to without re-registering. Omit for a plain focus stop.
   */
  behavior?: () => KeyViewBehavior | null;
}

export interface UseFocusableResult {
  /**
   * Ref callback to attach to the focusable's root DOM element. Writes
   * `data-tug-focusable="<id>"` so the manager can project the key view onto
   * the DOM and resolve the element for a given focusable id.
   */
  focusableRef: (el: Element | null) => void;
}

// ---- useFocusable ----

/**
 * Register the calling component as a focusable. **Tolerant form** -- the only
 * form, matching the focus engine's "every interactive affordance can opt in
 * from anywhere" stance. No-ops outside a `FocusManagerContext`.
 */
export function useFocusable(options: UseFocusableOptions): UseFocusableResult {
  const manager = useContext(FocusManagerContext);
  // The focus mode this focusable belongs to: the surrounding surface's pushed
  // mode (via `useFocusTrap` → `FocusModeContext`), or the base mode in the app
  // shell. A trapped surface's contents thus join its mode and the Tab walk
  // cycles within them ([#cfrunloop-model]).
  const focusMode = useContext(FocusModeContext);
  // The owning card ([P21]): the focusable registers into THIS card's focus
  // context, so the Tab walk over the key card sees only its own stops — never a
  // background card's. `null` outside a card host (gallery / standalone) routes
  // to the manager's default / active context.
  const cardId = useContext(CardIdContext);

  // Latest options, read by the live `consumesTab` proxy without
  // re-registering. Same shape as `useOptionalResponder`'s `optionsRef`.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Tracks the element the ref callback last saw, so a provider transition can
  // remove the attribute from the prior element.
  const currentElementRef = useRef<Element | null>(null);
  // The element THIS hook last stamped. Distinct from `currentElementRef`
  // (which is nulled on every detach): the stamp survives a detach/attach
  // cycle so the unregistered branch below can tell "mine to remove" from
  // "another consumer's stamp on a shared element" — several hooks may hold
  // refs to the same DOM element (e.g. a field component composing an inner
  // input's focusable with its own), and only the writer may un-write.
  const stampedElementRef = useRef<Element | null>(null);

  // Register in the commit phase; unregister on unmount or before re-register.
  // Structural fields are in the dep array so a change re-registers; the
  // function-typed `consumesTab` is intentionally NOT, to avoid thrashing the
  // effect on every render -- it is read live through `optionsRef`.
  const { id, group, order, policy, register = true } = options;
  useLayoutEffect(() => {
    if (manager === null || !register) return;
    const ctx = manager.contextFor(cardId);
    ctx.registerFocusable({
      id,
      group,
      order,
      policy,
      modes: [focusMode],
      consumesTab: () => optionsRef.current.consumesTab?.() ?? false,
      behavior: () => optionsRef.current.behavior?.() ?? null,
    });
    return () => {
      ctx.unregisterFocusable(id);
    };
  }, [manager, cardId, id, group, order, policy, register, focusMode]);

  // A stop authored into a focus group opts into the focus-preservation axis
  // ([card-state-model]): a stable `data-tug-focus-key` (its authored
  // `group:order`, identical every mount — unlike the per-render `useId()`)
  // lets `captureFocus` record it as `{ kind: "dom" }` and `applyBagFocus`
  // resolve the same element on cold-boot restore, carrying the keyboard ring
  // with it. Un-authored stops (no `group`) are not restorable and stay out.
  const focusKey = register && group !== "" ? `${group}:${order}` : null;

  // Stable ref callback that writes `data-tug-focusable` (and the focus-key)
  // only when a manager is in scope. Mirrors `useOptionalResponder`'s
  // `responderRef`: the DOM element is never replaced across a provider
  // transition, only the attribute flips.
  //
  // Idempotent under detach/attach cycles: a `null` call does no DOM work —
  // a detached element is either about to be re-attached (an ancestor
  // recomposed the ref, e.g. a Radix `asChild` slot, which recreates its
  // composed ref every render) or discarded with the attributes on it. The
  // attach call is the single writer: it removes this hook's own stamp when
  // the registration is gone (provider transition to null, `register` off —
  // never another consumer's stamp on a shared element) and otherwise writes
  // only values that actually differ, so a re-attach to the same element with
  // the same registration is zero DOM mutations — no style invalidation, no
  // recalc bill.
  const focusableRef = useCallback(
    (el: Element | null) => {
      if (el) {
        const stamped = stampedElementRef.current;
        if (stamped && stamped !== el) {
          stamped.removeAttribute("data-tug-focusable");
          stamped.removeAttribute("data-tug-focus-key");
          stampedElementRef.current = null;
        }
        if (manager !== null && register) {
          if (el.getAttribute("data-tug-focusable") !== id) {
            el.setAttribute("data-tug-focusable", id);
          }
          if (focusKey !== null) {
            if (el.getAttribute("data-tug-focus-key") !== focusKey) {
              el.setAttribute("data-tug-focus-key", focusKey);
            }
          } else if (el.hasAttribute("data-tug-focus-key")) {
            el.removeAttribute("data-tug-focus-key");
          }
          stampedElementRef.current = el;
        } else if (stampedElementRef.current === el) {
          el.removeAttribute("data-tug-focusable");
          el.removeAttribute("data-tug-focus-key");
          stampedElementRef.current = null;
        }
      }
      currentElementRef.current = el;
    },
    [id, manager, register, focusKey],
  );

  return { focusableRef };
}

/**
 * Returns the nearest `FocusManager`, or `null` outside a provider. Sibling of
 * `useResponderChain`.
 */
export function useFocusManager() {
  return useContext(FocusManagerContext);
}

/**
 * Seed the engine key view onto a focusable by its stable `group:order` focus
 * key, once, when this component mounts ([P12] surface default-seed). For a
 * surface (sheet / popover) whose controls are authored into its trapped focus
 * mode: the default control rests with the ring + its filled promotion the
 * instant the surface opens, and Tab moves the key view from there. Rides a keyboard `place()` on the stop's stable focus key, which realizes
 * immediately if the target is already registered, or the moment it mounts
 * (the engine's declarative late-mount realization, [L03]). No-op outside a
 * `FocusManagerProvider` or when `focusKey` is null.
 */
export function useSeedKeyView(focusKey: string | null): void {
  const manager = useContext(FocusManagerContext);
  // Seed into the OWNING card's context ([P20]/[P21]): a card-modal dialog's
  // default key view must land in its card's universe even when that card is in
  // the background (a request arriving for a non-key card), so reactivation
  // re-establishes the dialog as the card's destination.
  const cardId = useContext(CardIdContext);
  const seededRef = useRef(false);
  useLayoutEffect(() => {
    if (seededRef.current || manager === null || focusKey === null) return;
    seededRef.current = true;
    manager.place(cardId, { kind: "focus-key", focusKey }, { modality: "keyboard" });
  }, [manager, focusKey, cardId]);
}
