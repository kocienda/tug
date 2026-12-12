/**
 * use-environment.ts — the library's hooks for hearing the card, the app and
 * the page a component lives in.
 *
 * One hook per thing a component may need to hear:
 *
 * - {@link useCardActive}: whether its card is the one the user is in.
 * - {@link useCardEnvironment}: its card's moments — activated, deactivated,
 *   moved, resized, going away — as a `TugCardDelegate`.
 * - {@link useCardFolded}: whether its card's pane is folded.
 * - {@link useAppEnvironment}: the app's moments — active or resigned, hidden
 *   or shown — as a `TugAppDelegate`.
 * - {@link usePageVisibility}: whether its page is shown, hidden or dormant.
 * - {@link useTransientDismissal}: the one dismissal contract every transient
 *   surface — popover, menu, tooltip, popup list — closes on.
 *
 * Each is a thin reader over the pipe or store that already carries the fact
 * (`lib/card-environment.ts` holds the subscriptions), so none is a second
 * source of truth. A component reaches for one of these rather than a window
 * listener or an observer of its own: `blur`, `focus` and `visibilitychange`
 * on the window say what the web view saw, while these say what the deck and
 * the host decided.
 *
 * In a body page a card's will-phase moments never arrive; the did-phase ones
 * and the page unloading do (`lib/card-environment.ts` says which). The
 * delegate hooks call back synchronously, on the moment's own call stack,
 * where `useCardDelegate` and `useAppDelegate` defer to the next task.
 *
 * Outside a card (a gallery, a fixture, the shell's own chrome) the card hooks
 * read as an inactive, open card and deliver nothing; outside a body the page
 * reads as shown.
 *
 * Laws: [L02] state enters through `useSyncExternalStore`; [L03] the
 * subscriptions a moment depends on install in `useLayoutEffect`; [L07] the
 * delegate and the dismissal's callbacks are read through refs, so a new
 * object never re-subscribes; [L11] chain dismissal observes the chain rather
 * than taking a callback; [L22] each hook observes its store or pipe directly.
 *
 * @module components/tugways/use-environment
 */

import { useCallback, useContext, useLayoutEffect, useRef } from "react";

import { useAppLifecycle, type TugAppDelegate } from "@/lib/app-lifecycle";
import { bodyVisibilityStore } from "@/lib/body-visibility-store";
import {
  cardActiveOf,
  observeAppEnvironment,
  observeCardActive,
  observeCardEnvironment,
  observeTransientDismissal,
  pageVisibilityOf,
  type TugPageVisibility,
} from "@/lib/card-environment";
import { isCardFolded, useIsCardFolded } from "@/lib/card-fold";
import { CardIdContext } from "@/lib/card-id-context";
import { useCardLifecycle, type TugCardDelegate } from "@/lib/card-lifecycle";
import { getCardDeck } from "@/lib/deck-store-registry";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { ActionEvent } from "./responder-chain";
import { useResponderChain } from "./responder-chain-provider";

export type { TugPageVisibility } from "@/lib/card-environment";

/** Whether the enclosing card is the deck's first responder. */
export function useCardActive(): boolean {
  const lifecycle = useCardLifecycle();
  const cardId = useContext(CardIdContext);
  const subscribe = useCallback(
    (onChange: () => void) =>
      lifecycle === null || cardId === null
        ? () => {}
        : observeCardActive(lifecycle, cardId, onChange),
    [lifecycle, cardId],
  );
  const getSnapshot = useCallback(
    () => lifecycle !== null && cardId !== null && cardActiveOf(lifecycle, cardId),
    [lifecycle, cardId],
  );
  return useSyncExternalStore(subscribe, getSnapshot);
}

/**
 * Hear the enclosing card's moments. `cardWillBeginDestruction` arrives once,
 * when the card closes or its page unloads.
 */
export function useCardEnvironment(delegate: TugCardDelegate): void {
  const lifecycle = useCardLifecycle();
  const cardId = useContext(CardIdContext);
  const delegateRef = useRef(delegate);
  useLayoutEffect(() => {
    delegateRef.current = delegate;
  }, [delegate]);
  useLayoutEffect(() => {
    if (lifecycle === null || cardId === null) return;
    return observeCardEnvironment(lifecycle, cardId, () => delegateRef.current, window);
  }, [lifecycle, cardId]);
}

/** Whether the enclosing card's pane is folded. */
export function useCardFolded(): boolean {
  return useIsCardFolded(useContext(CardIdContext));
}

/** Hear the app's moments: becoming active, resigning, hiding and unhiding. */
export function useAppEnvironment(delegate: TugAppDelegate): void {
  const lifecycle = useAppLifecycle();
  const delegateRef = useRef(delegate);
  useLayoutEffect(() => {
    delegateRef.current = delegate;
  }, [delegate]);
  useLayoutEffect(() => {
    if (lifecycle === null) return;
    return observeAppEnvironment(lifecycle, () => delegateRef.current);
  }, [lifecycle]);
}

const subscribePage = (onChange: () => void): (() => void) => bodyVisibilityStore.subscribe(onChange);
const pageSnapshot = (): TugPageVisibility => pageVisibilityOf(bodyVisibilityStore.getSnapshot());

/** Whether the page the component is in is shown, hidden or dormant. */
export function usePageVisibility(): TugPageVisibility {
  return useSyncExternalStore(subscribePage, pageSnapshot);
}

/** How a transient surface takes part in {@link useTransientDismissal}. */
export interface TugTransientDismissalOptions {
  /** Whether the surface is standing; nothing is observed while it is not. */
  readonly open: boolean;
  /** Close the surface. Called synchronously, and possibly more than once. */
  readonly close: () => void;
  /**
   * A chain dispatch the surface claims as its own — an item it is
   * activating, a control inside it reporting a value — and so does not
   * close on. Read at the dispatch.
   */
  readonly ignoreDispatch?: (event: ActionEvent) => boolean;
  /** `false` leaves chain traffic alone; every other moment still closes. */
  readonly dismissOnChainActivity?: boolean;
}

/**
 * Close a transient surface on the moments that leave it standing over
 * something that has moved on: its card deactivating, moving or folding, the
 * app resigning, and a chain dispatch it does not claim. What is particular to
 * a surface — Escape, a press outside it, a scroll that strands its referent —
 * stays the surface's own.
 *
 * Outside a card the surface closes when any card deactivates; outside a
 * responder chain it does not hear the chain.
 */
export function useTransientDismissal(options: TugTransientDismissalOptions): void {
  const { open, dismissOnChainActivity = true } = options;
  const cardLifecycle = useCardLifecycle();
  const appLifecycle = useAppLifecycle();
  const cardId = useContext(CardIdContext);
  const manager = useResponderChain();
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  }, [options]);
  useLayoutEffect(() => {
    if (!open) return;
    const deck = getCardDeck();
    return observeTransientDismissal<ActionEvent>(
      {
        cardLifecycle,
        appLifecycle,
        cardId,
        fold: deck === null || cardId === null ? null : { source: deck, isFolded: () => isCardFolded(cardId) },
        chain: dismissOnChainActivity ? manager : null,
      },
      () => optionsRef.current.close(),
      (event) => optionsRef.current.ignoreDispatch?.(event) ?? false,
    );
  }, [open, dismissOnChainActivity, cardLifecycle, appLifecycle, cardId, manager]);
}
