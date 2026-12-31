/**
 * paced-reading — a reading of a store that changes no faster than an eye can
 * follow.
 *
 * A store can pass through a state in a few milliseconds, and words drawn for
 * that long are a flash and not a reading. So each reading shown stands for a
 * least time. One that comes sooner waits its turn, and when the time is up
 * the store is read again, so what was passed through meanwhile is never shown
 * and what is shown then is true. A change that is `urgent`, or only `more` of
 * what is shown, waits for nothing.
 *
 * It sets one timer, for the moment a reading that is already waiting falls
 * due, and none while nothing waits.
 *
 * @module lib/paced-reading
 */

import { createSubscribable } from "@/lib/subscribable";

export interface PacedReadingOptions<T> {
  subscribe: (changed: () => void) => () => void;
  read: () => T;
  /** Whether two readings draw the same, in which case the one shown is kept. */
  same: (shown: T, next: T) => boolean;
  /** Whether `next` is shown at once, however briefly `shown` has stood. */
  urgent: (shown: T, next: T) => boolean;
  /** Whether `next` is `shown` with a detail moved on: shown at once, and its time is not begun again. */
  more: (shown: T, next: T) => boolean;
  /** How long a reading stands before one that is not urgent takes its place. */
  standMs: number;
}

/** The two halves `useSyncExternalStore` takes. */
export interface PacedReading<T> {
  subscribe: (changed: () => void) => () => void;
  getSnapshot: () => T;
}

export function pacedReading<T>(options: PacedReadingOptions<T>): PacedReading<T> {
  const { subscribe, read, same, urgent, more, standMs } = options;
  const listeners = createSubscribable();
  let shown = read();
  let shownAt = performance.now();
  let due: ReturnType<typeof setTimeout> | null = null;
  let leave: (() => void) | null = null;

  const settle = (): void => {
    if (due !== null) clearTimeout(due);
    due = null;
  };
  const show = (next: T, at: number): void => {
    settle();
    shown = next;
    shownAt = at;
    listeners.notify();
  };
  const look = (): void => {
    const next = read();
    if (same(shown, next)) return settle();
    const now = performance.now();
    if (more(shown, next)) return show(next, shownAt);
    if (urgent(shown, next)) return show(next, now);
    const left = shownAt + standMs - now;
    if (left <= 0) return show(next, now);
    due ??= setTimeout(() => {
      due = null;
      look();
    }, left);
  };

  return {
    subscribe: (changed) => {
      const forget = listeners.subscribe(changed);
      if (leave === null) {
        leave = subscribe(look);
        look();
      }
      return () => {
        forget();
        if (listeners.listenerCount > 0) return;
        leave?.();
        leave = null;
        settle();
      };
    },
    getSnapshot: () => shown,
  };
}
