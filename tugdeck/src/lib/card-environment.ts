/**
 * card-environment.ts — what a component hears from the card, the app and
 * the page it lives in, as plain subscriptions over the pipes that already
 * carry it.
 *
 * Nothing here is a source of truth. A card's moments come from its
 * {@link CardLifecycle}, the app's from its {@link AppLifecycle}, the page's
 * visibility from `body-visibility-store`, and the card's fold from the deck
 * store. Each function below subscribes to one of those and calls back, so the
 * library's environment hooks (`components/tugways/use-environment.ts`) are a
 * layout effect around a function a unit test can drive with a fake pipe.
 *
 * **What a body page receives.** A card's content renders in its own page, and
 * a body's `CardLifecycle` is told only the did-phase: construction, activate,
 * deactivate, resize and move (`body/body-card-deck.ts`, `body/body-main.ts`).
 * Every will-phase moment and the destruction moment are raised in the shell.
 * So the moments a component can count on are the did-phase ones, and a
 * card's content going away is its page unloading as much as its card closing:
 * {@link observeCardEnvironment} delivers `cardWillBeginDestruction` for
 * either, once. The app's moments reach every page: the host sends each
 * `app-lifecycle` frame to every page, and each body answers it with its own
 * `AppLifecycle` (`AppDelegate.sendLifecycle`, `body/body-main.ts`).
 *
 * **Timing.** Every callback here runs synchronously, on the call stack of the
 * moment. That is the difference from `useCardDelegate` and `useAppDelegate`,
 * which defer their delegate to the next macrotask to step past a gesture's
 * focus lock: a component that must close, save or re-read before anything
 * else runs needs the moment itself, and the unload in particular has no next
 * task to defer to.
 *
 * @module lib/card-environment
 */

import type { AppLifecycle, TugAppDelegate } from "./app-lifecycle";
import type { BodyVisibilitySnapshot } from "./body-visibility-store";
import type { CardLifecycle, TugCardDelegate } from "./card-lifecycle";

/** The page's `pagehide`, as much of `window` as the card environment reads. */
export interface PageUnloadSource {
  addEventListener(type: "pagehide", listener: () => void): void;
  removeEventListener(type: "pagehide", listener: () => void): void;
}

/**
 * Subscribe `cardId`'s moments, calling the delegate `delegate()` returns at
 * each one. The delegate is read at the moment, so a caller holding it in a
 * ref never re-subscribes for a new object.
 *
 * `cardDidActivate` and `cardDidFinishConstruction` are answered at once when
 * the card is already active or already built, the lifecycle's own initial
 * sync. `cardWillBeginDestruction` fires once, for the card closing or for
 * `page` unloading, whichever comes first.
 */
export function observeCardEnvironment(
  lifecycle: CardLifecycle,
  cardId: string,
  delegate: () => TugCardDelegate,
  page: PageUnloadSource | null,
): () => void {
  let gone = false;
  const call = (method: keyof TugCardDelegate) => (id: string): void => {
    const fn = delegate()[method];
    if (fn === undefined) return;
    try {
      fn(id);
    } catch (err) {
      console.error(`card environment ${method} threw:`, err);
    }
  };
  const goAway = (): void => {
    if (gone) return;
    gone = true;
    call("cardWillBeginDestruction")(cardId);
  };
  const unsubs = [
    lifecycle.observeCardDidFinishConstruction(cardId, call("cardDidFinishConstruction")),
    lifecycle.observeCardWillActivate(cardId, call("cardWillActivate")),
    lifecycle.observeCardDidActivate(cardId, call("cardDidActivate")),
    lifecycle.observeCardWillDeactivate(cardId, call("cardWillDeactivate")),
    lifecycle.observeCardDidDeactivate(cardId, call("cardDidDeactivate")),
    lifecycle.observeCardWillMove(cardId, call("cardWillMove")),
    lifecycle.observeCardDidMove(cardId, call("cardDidMove")),
    lifecycle.observeCardWillResize(cardId, call("cardWillResize")),
    lifecycle.observeCardDidResize(cardId, call("cardDidResize")),
    lifecycle.observeCardWillBeginDestruction(cardId, goAway),
  ];
  page?.addEventListener("pagehide", goAway);
  return () => {
    for (const unsub of unsubs) unsub();
    page?.removeEventListener("pagehide", goAway);
  };
}

/** Whether `cardId` is the card the user is in: the deck's first responder. */
export function cardActiveOf(lifecycle: CardLifecycle, cardId: string): boolean {
  return lifecycle.getFirstResponderCardId() === cardId;
}

/**
 * Call `onChange` whenever `cardId` activates or deactivates. Its argument-free
 * shape is a `useSyncExternalStore` subscription's, with
 * {@link cardActiveOf} as the snapshot.
 */
export function observeCardActive(
  lifecycle: CardLifecycle,
  cardId: string,
  onChange: () => void,
): () => void {
  const unsubActivate = lifecycle.observeCardDidActivate(cardId, () => onChange());
  const unsubDeactivate = lifecycle.observeCardDidDeactivate(cardId, () => onChange());
  return () => {
    unsubActivate();
    unsubDeactivate();
  };
}

/** Anything that says when it may have changed. */
export interface ChangeSource {
  subscribe(onChange: () => void): () => void;
}

/**
 * Call `onFold(folded)` each time `isFolded()` changes, read after every
 * change `source` announces. The deck store announces far more than folds, so
 * the reading is compared against the last one and only a change is passed
 * on; the fold the card is in at subscribe time is the baseline, not news.
 */
export function observeCardFold(
  source: ChangeSource,
  isFolded: () => boolean,
  onFold: (folded: boolean) => void,
): () => void {
  let last = isFolded();
  return source.subscribe(() => {
    const folded = isFolded();
    if (folded === last) return;
    last = folded;
    onFold(folded);
  });
}

/** A chain dispatch, as much of it as dismissal reads. */
export interface DismissalDispatch {
  readonly sender?: unknown;
}

/** The pipes a transient surface's dismissal listens on; any may be absent. */
export interface DismissalPipes<E extends DismissalDispatch> {
  readonly cardLifecycle: CardLifecycle | null;
  readonly appLifecycle: AppLifecycle | null;
  /** The surface's card, or `null` for a surface in no card. */
  readonly cardId: string | null;
  /** The card's fold, read after each deck change. */
  readonly fold: { readonly source: ChangeSource; readonly isFolded: () => boolean } | null;
  /** The responder chain, or `null` to leave chain traffic alone. */
  readonly chain: { observeDispatch(observer: (event: E) => void): () => void } | null;
}

/**
 * Close a transient surface — a popover, a menu, a tooltip, a popup list —
 * on every moment that leaves it standing over something that has moved on:
 * its card deactivating, moving or folding, the app resigning, and any chain
 * dispatch `ignoreDispatch` does not claim as the surface's own. A surface in
 * no card closes when any card deactivates, since whatever card it stood over
 * is no longer the one the user is in.
 *
 * `close` may be called more than once; each surface's close is idempotent.
 */
export function observeTransientDismissal<E extends DismissalDispatch>(
  pipes: DismissalPipes<E>,
  close: () => void,
  ignoreDispatch: (event: E) => boolean = () => false,
): () => void {
  const unsubs: Array<() => void> = [];
  const { cardLifecycle, appLifecycle, cardId, fold, chain } = pipes;
  if (cardLifecycle !== null) {
    unsubs.push(cardLifecycle.observeCardDidDeactivate(cardId, () => close()));
    if (cardId !== null) {
      unsubs.push(cardLifecycle.observeCardDidMove(cardId, () => close()));
    }
  }
  if (cardId !== null && fold !== null) {
    unsubs.push(observeCardFold(fold.source, fold.isFolded, (folded) => {
      if (folded) close();
    }));
  }
  if (appLifecycle !== null) {
    unsubs.push(appLifecycle.observeApplicationDidResignActive(close));
  }
  if (chain !== null) {
    unsubs.push(chain.observeDispatch((event) => {
      if (!ignoreDispatch(event)) close();
    }));
  }
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

/**
 * Subscribe every app moment, calling the delegate `delegate()` returns at
 * each one. App moments are transitions with no state to replay, so nothing
 * fires at subscribe time.
 */
export function observeAppEnvironment(
  lifecycle: AppLifecycle,
  delegate: () => TugAppDelegate,
): () => void {
  const call = (method: keyof TugAppDelegate) => (): void => {
    const fn = delegate()[method];
    if (fn === undefined) return;
    try {
      fn();
    } catch (err) {
      console.error(`app environment ${method} threw:`, err);
    }
  };
  const unsubs = [
    lifecycle.observeApplicationWillBecomeActive(call("applicationWillBecomeActive")),
    lifecycle.observeApplicationDidBecomeActive(call("applicationDidBecomeActive")),
    lifecycle.observeApplicationWillResignActive(call("applicationWillResignActive")),
    lifecycle.observeApplicationDidResignActive(call("applicationDidResignActive")),
    lifecycle.observeApplicationWillHide(call("applicationWillHide")),
    lifecycle.observeApplicationDidHide(call("applicationDidHide")),
    lifecycle.observeApplicationWillUnhide(call("applicationWillUnhide")),
    lifecycle.observeApplicationDidUnhide(call("applicationDidUnhide")),
  ];
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

/**
 * Whether anyone can see the page a component is in: `shown` while the host
 * paints it, `hidden` once the host has hidden it (a parked or folded body),
 * and `dormant` once it has been hidden long enough to stop working, until it
 * has caught up again. The shell page is always `shown`.
 */
export type TugPageVisibility = "shown" | "hidden" | "dormant";

/** The page's visibility, read off the body visibility store's snapshot. */
export function pageVisibilityOf(snapshot: BodyVisibilitySnapshot): TugPageVisibility {
  if (snapshot.dormant) return "dormant";
  return snapshot.shown ? "shown" : "hidden";
}
