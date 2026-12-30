/**
 * transcript-view-store — how the transcript draws a turn's work, as one
 * page-wide set of switches.
 *
 * Each switch is a tugbank value (`settings-api.ts`), and all of them share one
 * domain. This store watches that domain once and does two things with it:
 *
 *  - stamps one attribute per switch on `<html>` while that switch is on, so
 *    what a switch hides or shows is CSS's to say ([L06]).
 *  - answers one immutable snapshot of every switch for the readers that need
 *    the values as data: what rows a turn has, and what Find projects of them
 *    ([L02]). The snapshot's identity changes only when a value does.
 *
 * The attributes are stamped before any listener is told, so a reader that
 * renders on the news finds the page's CSS already in step with it.
 *
 * It watches the bank's change callback; nothing here looks on a timer.
 *
 * @module lib/transcript-view-store
 */

import {
  DESCRIBE_COMMANDS_DOMAIN,
  parseTranscriptSwitch,
  TRANSCRIPT_VIEW_KEYS,
  type TranscriptViewKey,
} from "@/settings-api";
import type { TugbankClient } from "./tugbank-client";

/** Every transcript switch, on or off. */
export type TranscriptView = Readonly<Record<TranscriptViewKey, boolean>>;

/** What the store asks of the bank. */
export type TranscriptViewBank = Pick<TugbankClient, "get" | "onDomainChanged">;

/** The attribute present on `<html>` while `key`'s switch is on. */
export function transcriptViewAttribute(key: TranscriptViewKey): string {
  return `data-transcript-${key.replace(/_/g, "-")}`;
}

function readView(read: (key: TranscriptViewKey) => boolean): TranscriptView {
  return Object.freeze(
    Object.fromEntries(TRANSCRIPT_VIEW_KEYS.map((key) => [key, read(key)])),
  ) as TranscriptView;
}

/** Every switch off: a transcript that is only its blocks. */
export const TRANSCRIPT_VIEW_OFF: TranscriptView = readView(() => false);

export class TranscriptViewStore {
  private view = TRANSCRIPT_VIEW_OFF;
  private readonly listeners = new Set<() => void>();
  private detach: (() => void) | null = null;

  /** Read the bank now and follow it from here on. Call once per page. */
  install(client: TranscriptViewBank): void {
    this.detach?.();
    const follow = (): void => {
      this.set(
        readView((key) => parseTranscriptSwitch(client.get(DESCRIBE_COMMANDS_DOMAIN, key))),
      );
    };
    follow();
    this.detach = client.onDomainChanged((domain) => {
      if (domain === DESCRIBE_COMMANDS_DOMAIN) follow();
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
      for (const key of TRANSCRIPT_VIEW_KEYS) {
        document.documentElement.toggleAttribute(transcriptViewAttribute(key), next[key]);
      }
    }
    if (TRANSCRIPT_VIEW_KEYS.every((key) => next[key] === this.view[key])) return;
    this.view = next;
    for (const listener of this.listeners) listener();
  }
}

/** The page's one reading of the switches. */
export const transcriptViewStore = new TranscriptViewStore();
