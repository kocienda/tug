/**
 * A body going dormant while hidden, and catching up when shown.
 *
 * The page's visibility store (`lib/body-visibility-store.ts`) says when a
 * body has been hidden past its delay. Then the body stops working on
 * behalf of nobody: it empties its session subscription — tugcast sends it
 * nothing of any session, so its ingest worker has nothing to ingest, parse
 * or publish — stills its loops through the motion switch, and withdraws any
 * surface it raises over the deck. It keeps its DOM and its stores, so a
 * reveal shows what it had. And it writes its bag once as it sleeps, so a
 * draft typed before it went quiet is on disk while it sleeps, and a crash
 * then loses nothing an eviction would have kept.
 *
 * Shown again, it asks its session for what it missed
 * (`CodeSessionStore.catchUp`) and then re-scopes its subscription; a card
 * whose session the ledger shows closed or failed has nothing to ask, and
 * wakes at once. Its loops run again from the moment it is shown, before
 * the ask: a page the user is looking at moves, whether or not its session
 * has answered. The rest of it stays dormant — surface withheld, `card.facts`
 * saying so — until that catch-up's bracket closes, and then wakes.
 *
 * Its content box is never lidded for any of this. A revealed body shows
 * what it had, and the catch-up lands in place a few display periods later,
 * as any live card takes a frame: a card that slept idle has nothing to
 * catch up, and blanking it to hide one that slept mid-turn traded a blank
 * box on every reveal for a late landing on a few. A landing that moves
 * something a reader sees is the transcript's to land still.
 *
 * A sleeping body the shell keeps awake (`kept`: its session started while
 * it was hidden) catches up the same way without being shown, and when that
 * catch-up closes while it is still hidden it says it has painted its
 * content (`paintedHidden`), so the host knows its layer is current again
 * and the picture standing for it can come down.
 *
 * The decisions are {@link nextDormancy}, pure over the visibility snapshot,
 * so they are unit tests over data; {@link installBodyDormancy} wires them to
 * the page.
 *
 * Laws: [L22] the store is subscribed to directly, not through React; [L06]
 * the loops are stilled by the motion switch's root attribute, not by state.
 *
 * @module body/body-dormancy
 */

import type { BodyVisibilitySnapshot } from "../lib/body-visibility-store";
import { bodyVisibilityStore, type BodyVisibilityStore } from "../lib/body-visibility-store";

/** Where the page's dormancy stands. */
export interface DormancyState {
  /** The session subscription is dropped: the page hears nothing of its session. */
  readonly asleep: boolean;
  /** Shown again and asking for what it missed; still dormant until it has it. */
  readonly catchingUp: boolean;
}

export const AWAKE: DormancyState = { asleep: false, catchingUp: false };

/** What the page does on a step. */
export type DormancyAct = "sleep" | "catch-up" | "wake" | null;

/**
 * The next state, and what to do, for a visibility snapshot. A hidden body
 * that the store calls dormant sleeps; a sleeping body that is shown catches
 * up, and so does one the shell keeps awake while it is hidden; a body the
 * store no longer calls dormant — it woke — is awake, and one caught up says
 * so through {@link caughtUp}.
 */
export function nextDormancy(
  state: DormancyState,
  visibility: Pick<BodyVisibilitySnapshot, "shown" | "dormant"> & { readonly kept?: boolean },
): { state: DormancyState; act: DormancyAct } {
  if (state.asleep) {
    if (visibility.shown || visibility.kept === true) return { state: { asleep: false, catchingUp: true }, act: "catch-up" };
    return { state, act: null };
  }
  if (state.catchingUp) return { state, act: null };
  if (visibility.dormant && !visibility.shown) return { state: { asleep: true, catchingUp: false }, act: "sleep" };
  return { state, act: null };
}

/** The catch-up's bracket closed: the page wakes. */
export function caughtUp(state: DormancyState): { state: DormancyState; act: DormancyAct } {
  if (!state.catchingUp) return { state, act: null };
  return { state: AWAKE, act: "wake" };
}

/**
 * Whether a card's session can answer a catch-up, by its ledger row's state
 * and its subprocess (`deck.cards` `sessionState`), read as tugcast reads
 * them: it skips a replay for a session whose child is idle, errored or
 * closed, so a closed or failed row, and a live one whose child the
 * supervisor last said was gone (`childless`), would leave the page waiting
 * out the store's deadline under its lid; it has nothing new to show, and
 * wakes at once. A session the shell holds no row for is asked: the store's
 * deadline is the horizon for a session that does not answer.
 */
export function sessionAnswersCatchUp(state: "live" | "closed" | "failed" | "childless" | null | undefined): boolean {
  return state !== "closed" && state !== "failed" && state !== "childless";
}

/** What dormancy does to the page, each the page's own. */
export interface BodyDormancyEffects {
  /** Re-apply the session subscription; it reads {@link InstalledBodyDormancy.asleep}. */
  rescope(): void;
  /** Still the page's loops, or let them run. */
  stillLoops(on: boolean): void;
  /** Withdraw the page's deck-scope surface, or draw it again. */
  withholdSurface(on: boolean): void;
  /** Write the card's bag to disk now, as a save-state call does. */
  saveBag(): void;
  /**
   * Tell the card's session it sleeps, before the subscription empties: an
   * open bracket's deadlines stop until the reveal, which starts them again.
   */
  sleepSession(): void;
  /**
   * Ask the card's session for what it missed, and call `done` once the
   * answer's bracket has closed — at once for a card with no session, or
   * one whose session is closed or failed. Called before {@link rescope}.
   * Returns a release for the wait.
   */
  catchUp(done: () => void): () => void;
  /**
   * A catch-up closed while the page is still hidden: say its content has
   * painted, on the next frame, as a paint as shown does.
   */
  paintedHidden(): void;
}

export interface InstalledBodyDormancy {
  /** Whether the page's session subscription is dropped. */
  readonly asleep: boolean;
  release(): void;
}

/** Follow the page's visibility store and carry out what {@link nextDormancy} decides. */
export function installBodyDormancy(
  effects: BodyDormancyEffects,
  store: Pick<BodyVisibilityStore, "getSnapshot" | "subscribe" | "wake"> = bodyVisibilityStore,
): InstalledBodyDormancy {
  let state = AWAKE;
  let releaseWait: (() => void) | null = null;
  const act = (next: { state: DormancyState; act: DormancyAct }): void => {
    state = next.state;
    switch (next.act) {
      case "sleep":
        // The bag first, captured from the DOM as it stands.
        effects.saveBag();
        effects.sleepSession();
        effects.stillLoops(true);
        effects.withholdSurface(true);
        effects.rescope();
        return;
      case "catch-up":
        // The loops first: the page is on screen, and what moves on it
        // moves now, not when its session has answered. Then the ask, then
        // the subscription: a body scoped to nothing
        // hears no acknowledgement, and the store sets aside whatever the
        // session says between the two until the bracket that answers opens.
        effects.stillLoops(false);
        releaseWait = effects.catchUp(() => {
          releaseWait = null;
          act(caughtUp(state));
          if (!store.getSnapshot().shown) effects.paintedHidden();
        });
        effects.rescope();
        return;
      case "wake":
        // The surface first (the loops ran from the catch-up): waking
        // re-arms the store's clock, and a body hidden again past its delay
        // goes back to sleep inside `wake()`, which must be the last word.
        effects.withholdSurface(false);
        store.wake();
        return;
      case null:
        return;
    }
  };
  const follow = (): void => act(nextDormancy(state, store.getSnapshot()));
  const unsubscribe = store.subscribe(follow);
  follow();
  return {
    get asleep() {
      return state.asleep;
    },
    release() {
      unsubscribe();
      releaseWait?.();
    },
  };
}
