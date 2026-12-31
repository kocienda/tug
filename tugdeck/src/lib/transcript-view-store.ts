/**
 * transcript-view-store — how every transcript is drawn, condensed or verbose,
 * as one page-wide fact.
 *
 * The setting is a tugbank value (`settings-api.ts`). This store watches its
 * domain and does two things with it:
 *
 *  - stamps {@link TRANSCRIPT_CONDENSED_ATTRIBUTE} on `<html>` while
 *    transcripts are condensed, so what that hides or shows is CSS's to say
 *    ([L06]).
 *  - answers the value for the readers that need it as data: what rows a turn
 *    has, what Find projects of them, and what a side model is asked ([L02]).
 *
 * The attribute is stamped before any listener is told, so a reader that
 * renders on the news finds the page's CSS already in step with it.
 *
 * A page that never reads a bank, as a shared transcript's does not, stays
 * verbose: every call as its own block.
 *
 * It watches the bank's change callback; nothing here looks on a timer.
 *
 * @module lib/transcript-view-store
 */

import {
  parseTranscriptView,
  TRANSCRIPT_DOMAIN,
  TRANSCRIPT_VIEW_KEY,
  type TranscriptView,
} from "@/settings-api";
import { useSyncExternalStore } from "./gesture-scope";
import type { TugbankClient } from "./tugbank-client";

export type { TranscriptView };

/** What the store asks of the bank. */
export type TranscriptViewBank = Pick<TugbankClient, "get" | "onDomainChanged">;

/** Present on `<html>` while transcripts are condensed; absent while they are verbose. */
export const TRANSCRIPT_CONDENSED_ATTRIBUTE = "data-transcript-condensed";

export class TranscriptViewStore {
  private view: TranscriptView = "verbose";
  private readonly listeners = new Set<() => void>();
  private detach: (() => void) | null = null;

  /** Read the bank now and follow it from here on. Call once per page. */
  install(client: TranscriptViewBank): void {
    this.detach?.();
    const follow = (): void => this.set(parseTranscriptView(client.get(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY)));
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

  getSnapshot = (): TranscriptView => this.view;

  private set(next: TranscriptView): void {
    if (typeof document !== "undefined") {
      document.documentElement.toggleAttribute(TRANSCRIPT_CONDENSED_ATTRIBUTE, next === "condensed");
    }
    if (next === this.view) return;
    this.view = next;
    for (const listener of this.listeners) listener();
  }
}

/** The page's one reading of the setting. */
export const transcriptViewStore = new TranscriptViewStore();

/** The page's transcript view, kept current. */
export function useTranscriptView(): TranscriptView {
  return useSyncExternalStore(transcriptViewStore.subscribe, transcriptViewStore.getSnapshot);
}
