/**
 * Whether anyone can see this body, and whether it has gone dormant.
 *
 * The host decides what shows and tells each body page through
 * `onBodyVisibility` (`host/declarations/lifecycle.ts`): shown while its
 * container paints, a sibling behind its pane's active card included; hidden
 * once the host has hidden it, a parked or folded body. This store keeps that
 * fact for the page's readers, and runs the clock it implies: a body hidden
 * for {@link DORMANT_AFTER_MS} goes dormant by itself.
 *
 * Dormant is sticky in one direction. Being shown again cancels a clock that
 * has not fired, but a body that has gone dormant stays dormant until it says
 * it has caught up ({@link BodyVisibilityStore.wake}), because the frames
 * between the show and the catch-up are still the stale ones.
 *
 * A body the shell keeps awake (`kept`: its session is working, or waiting on
 * the user) runs no clock while it is kept, however long it is hidden, so it
 * never sleeps on its own; the host keeps it awake on its side too. Let go
 * while hidden (its session went Idle), its clock counts from that moment
 * (`restFrom`) rather than from when it was hidden: the rest starts there.
 *
 * Host plumbing for one page, so not a bus store: no other page reads a
 * body's visibility, and a replica would make every page a reader of every
 * other's for no reader.
 *
 * The clock is injected, so the store and its timing are plain unit tests.
 *
 * Laws: [L02] read through `useSyncExternalStore`; [L22] the body's own
 * dormancy work subscribes to the store directly.
 *
 * @module lib/body-visibility-store
 */

import type { BodyVisibility } from "../host/declarations/lifecycle";
import { Subscribable } from "./subscribable";

/**
 * How long a body stays hidden before it goes dormant: five minutes, the
 * host's own `BodyLifecycle.dormantAfter`, and the two move together. A body
 * the host has hidden (a parked workspace's card, a folded pane) keeps its
 * page, but after this long it stops working on behalf of nobody: it empties
 * its session subscription, so tugcast sends it nothing and its ingest
 * worker, hearing nothing, idles with its model kept, and the page catches up
 * when it is shown again. Dormancy costs nothing but the memory the page
 * already holds, so the delay buys only a reveal without a catch-up: long
 * enough that a fold and an unfold, or a short bounce between workspaces,
 * never pay one; a workspace left longer sleeps. A constant: the app-tests
 * shorten it through the harness's `bodyDelays` seam, never a preference.
 */
export const DORMANT_AFTER_MS = 300_000;

/** What the store says of the page. */
export interface BodyVisibilitySnapshot {
  /** Whether the host has the body shown. */
  readonly shown: boolean;
  /** When `shown` last changed, wall-clock ms (the host's `since`). */
  readonly since: number;
  /** Hidden past the dormant delay, and not yet caught up since. */
  readonly dormant: boolean;
  /** The shell keeps the card awake, so no dormant clock runs. */
  readonly kept: boolean;
  /**
   * When the shell last let the card go while it was hidden, wall-clock ms
   * on the page's clock; 0 when it never has. The clock counts from the
   * later of this and `since`.
   */
  readonly restFrom: number;
}

/** The clock the dormant timer runs on: wall-clock ms and one-shot timers. */
export interface DormantClock {
  now(): number;
  setTimeout(fire: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const SYSTEM_CLOCK: DormantClock = {
  now: () => Date.now(),
  setTimeout: (fire, ms) => setTimeout(fire, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Before the host has said anything the page is taken as shown: a bound page is being looked at. */
const INITIAL: BodyVisibilitySnapshot = { shown: true, since: 0, dormant: false, kept: false, restFrom: 0 };

export class BodyVisibilityStore extends Subscribable {
  private snapshot: BodyVisibilitySnapshot = INITIAL;
  private timer: unknown = null;

  constructor(
    private readonly clock: DormantClock = SYSTEM_CLOCK,
    private dormantAfterMs: number = DORMANT_AFTER_MS,
  ) {
    super();
  }

  getSnapshot = (): BodyVisibilitySnapshot => this.snapshot;

  /** The delay the clock runs to. */
  get delayMs(): number {
    return this.dormantAfterMs;
  }

  /**
   * The host's word. Hidden arms the clock from `since`; shown cancels it.
   * A hidden body the host declares `dormant` is dormant at once, whatever
   * the page's own clock has done: the host's clock is the one WebKit cannot
   * freeze, and it has already told tugcast to send this body nothing.
   * `kept` alone moving is a change: a kept body arms no clock, and one no
   * longer kept while hidden arms it again, counted from now.
   */
  apply(
    visibility: Pick<BodyVisibility, "shown" | "since"> & { readonly dormant?: boolean; readonly kept?: boolean },
  ): void {
    const current = this.snapshot;
    const declared = visibility.dormant === true && !visibility.shown;
    const kept = visibility.kept === true;
    if (
      current.shown === visibility.shown &&
      current.since === visibility.since &&
      current.kept === kept &&
      (!declared || current.dormant)
    ) {
      return;
    }
    this.snapshot = {
      ...current,
      shown: visibility.shown,
      since: visibility.since,
      dormant: current.dormant || declared,
      kept,
      restFrom: current.kept && !kept && !visibility.shown ? this.clock.now() : current.restFrom,
    };
    this.rearm();
    this.notify();
  }

  /**
   * A new delay. A hidden body's clock is re-armed against it, still counted
   * from when it began to rest, so a delay shortened past the time already spent
   * hidden makes it dormant at once.
   */
  setDormantAfterMs(ms: number): void {
    if (ms === this.dormantAfterMs) return;
    this.dormantAfterMs = ms;
    this.rearm();
  }

  /** The body has caught up: it leaves dormant. A no-op on a body that is not. */
  wake(): void {
    if (!this.snapshot.dormant) return;
    this.snapshot = { ...this.snapshot, dormant: false };
    this.rearm();
    this.notify();
  }

  /** Stop the clock, for a page going away. */
  dispose(): void {
    this.disarm();
  }

  private rearm(): void {
    this.disarm();
    const { shown, since, dormant, kept, restFrom } = this.snapshot;
    if (shown || dormant || kept) return;
    const remaining = Math.max(0, this.dormantAfterMs - (this.clock.now() - Math.max(since, restFrom)));
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.snapshot.shown || this.snapshot.dormant || this.snapshot.kept) return;
      this.snapshot = { ...this.snapshot, dormant: true };
      this.notify();
    }, remaining);
  }

  private disarm(): void {
    if (this.timer === null) return;
    this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}

/** This page's store. Only a body page is ever told anything; the shell's reads as shown. */
export const bodyVisibilityStore = new BodyVisibilityStore();
