/**
 * unsettled-work-store — the stretches of a session's work whose title is not
 * yet the one it will keep: the stretch is unfinished, or a line was asked for
 * and has not been answered. Their titles are held to one line, so a long
 * counted one never opens room that a short written one leaves empty.
 *
 * Written by the watch that asks for the lines (`work-summary-requests.ts`),
 * read by the heads. A session nobody watches has none, and its titles are
 * shown whole.
 *
 * Laws: [L02] read through `useSyncExternalStore`.
 *
 * @module lib/unsettled-work-store
 */

import { useSyncExternalStore } from "./gesture-scope";
import { type WorkStretch, workStretchKey } from "./transcript-rows/work-summary";

export class UnsettledWorkStore {
  private keys: ReadonlySet<string> = new Set();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Whether the stretch of this key (`workStretchKey`) is among them. */
  has(key: string): boolean {
    return this.keys.has(key);
  }

  /** Replace them all. Nobody is told when they are the same. */
  set(keys: ReadonlySet<string>): void {
    if (keys.size === this.keys.size && [...keys].every((key) => this.keys.has(key))) return;
    this.keys = keys;
    for (const listener of this.listeners) listener();
  }
}

/** Whether the title of `stretch` may still be replaced, kept current. */
export function useWorkUnsettled(
  { unsettledWork }: { readonly unsettledWork: UnsettledWorkStore },
  stretch: WorkStretch,
): boolean {
  const key = workStretchKey(stretch);
  return useSyncExternalStore(unsettledWork.subscribe, () => unsettledWork.has(key));
}
