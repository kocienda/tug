/**
 * summarize-work-store — whether finished work is given a written line, as one
 * page-wide fact.
 *
 * The setting is a tugbank value (`settings-api.ts`), on unless it was turned
 * off. While it is off no line is asked for, and none already written is
 * shown: a row says what its calls came to, by count.
 *
 * It watches the bank's change callback; nothing here looks on a timer.
 *
 * @module lib/summarize-work-store
 */

import { parseSummarizeWork, SUMMARIZE_WORK_KEY, TRANSCRIPT_DOMAIN } from "@/settings-api";
import type { CodeSessionStore } from "./code-session-store";
import { useSyncExternalStore } from "./gesture-scope";
import type { WorkSummaries } from "./transcript-rows/work-summary";
import type { TugbankClient } from "./tugbank-client";

/** What the store asks of the bank. */
export type SummarizeWorkBank = Pick<TugbankClient, "get" | "onDomainChanged">;

export class SummarizeWorkStore {
  private on = true;
  private readonly listeners = new Set<() => void>();
  private detach: (() => void) | null = null;

  /** Read the bank now and follow it from here on. Call once per page. */
  install(client: SummarizeWorkBank): void {
    this.detach?.();
    const follow = (): void => this.set(parseSummarizeWork(client.get(TRANSCRIPT_DOMAIN, SUMMARIZE_WORK_KEY)));
    follow();
    this.detach = client.onDomainChanged((domain) => {
      if (domain === TRANSCRIPT_DOMAIN) follow();
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): boolean => this.on;

  private set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    for (const listener of this.listeners) listener();
  }
}

/** The page's one reading of the switch. */
export const summarizeWorkStore = new SummarizeWorkStore();

const NO_SUMMARIES: WorkSummaries = Object.freeze({});
const followNothing = (): (() => void) => () => {};

/** The written lines a title may show: the session's, or none while the switch is off. */
export function shownSummaries(on: boolean, written: WorkSummaries): WorkSummaries {
  return on ? written : NO_SUMMARIES;
}

/** {@link shownSummaries} of `session`, kept current while `following`. */
export function useShownSummaries(session: CodeSessionStore, following = true): WorkSummaries {
  const on = useSyncExternalStore(
    following ? summarizeWorkStore.subscribe : followNothing,
    summarizeWorkStore.getSnapshot,
  );
  const written = useSyncExternalStore(
    following ? session.subscribe : followNothing,
    () => session.getSnapshot().workSummaries,
  );
  return shownSummaries(on, written);
}
