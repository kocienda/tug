/**
 * work-conversation-store.ts — the conversation behind an opened arc or
 * sketch, and the text of its brief, read when it is opened.
 *
 * Both are answers tugcast reads from disk, so both are held the same way
 * ({@link HeldReads}):
 *
 * 1. **Read while someone is reading.** The first reader of a key asks for
 *    it, any others share the answer, and it is let go with the last. So
 *    opening an arc again reads it again, and a session made private since is
 *    refused then, with nothing of it kept here.
 * 2. **A read that failed says so.** It is held as `failed`, and
 *    {@link HeldReads.retry} asks again.
 * 3. **A late answer to a read that was let go is dropped.**
 * 4. **What is read again stands until its answer comes** ({@link
 *    HeldReads.again}), and the answer is merged into it. One that fails
 *    changes nothing.
 *
 * A running arc's conversation is read again when tugcast says there is more
 * of it (`conversation-watch-client`), and once more when the arc has ended.
 *
 * Laws: [L02] a component reads one through `useSyncExternalStore`, whose
 *       subscription is what holds it; [L27] the last release ends the read.
 *
 * @module lib/work-conversation-store
 */

import { useCallback, useLayoutEffect, useRef } from "react";

import { conversationWatch } from "@/lib/conversation-watch-client";
import { readFileFromDisk } from "@/lib/file-io";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  conversationUrl,
  leftOutUrl,
  mergeConversation,
  readLeftOut,
  readWorkConversation,
  type ConversationSubject,
  type LeftOut,
  type WorkConversation,
} from "@/lib/work-conversation";

export type HeldRead<T> =
  /** `again`: it was read once and failed, so what stood for that failure is what is being replaced. */
  | { status: "reading"; again: boolean }
  | { status: "read"; value: T }
  | { status: "failed" };

const READING: HeldRead<never> = { status: "reading", again: false };
const READING_AGAIN: HeldRead<never> = { status: "reading", again: true };
const FAILED: HeldRead<never> = { status: "failed" };

interface Held<T> {
  state: HeldRead<T>;
  readonly listeners: Set<() => void>;
  ask: AbortController;
  /** A read is under way, and whether another is wanted after it. */
  asking: boolean;
  next: boolean;
}

/** Answers held by key, each for as long as something is reading it. */
export class HeldReads<T> {
  private readonly held = new Map<string, Held<T>>();

  /**
   * @param read — answers for a key, and throws when it cannot.
   * @param merge — what stands once a key is read again: `was` itself when there is nothing new.
   */
  constructor(
    private readonly read: (key: string, signal: AbortSignal) => Promise<T>,
    private readonly merge: (was: T, now: T) => T = (_was, now) => now,
  ) {}

  /** Read `key` for as long as the subscription lasts. */
  subscribe(key: string, listener: () => void): () => void {
    let held = this.held.get(key);
    if (held === undefined) {
      held = { state: READING, listeners: new Set(), ask: new AbortController(), asking: false, next: false };
      this.held.set(key, held);
      this.ask(key, held);
    }
    const mine = held;
    mine.listeners.add(listener);
    return () => {
      mine.listeners.delete(listener);
      if (mine.listeners.size > 0 || this.held.get(key) !== mine) return;
      this.held.delete(key);
      mine.ask.abort();
    };
  }

  get(key: string): HeldRead<T> {
    return this.held.get(key)?.state ?? READING;
  }

  /** Ask again for a key whose read failed. */
  retry(key: string): void {
    const held = this.held.get(key);
    if (held?.state.status !== "failed") return;
    this.settle(held, READING_AGAIN);
    this.again(key);
  }

  /** Read a held key again. What stands for it stays until the answer, and one read under way is followed by one more. */
  again(key: string): void {
    const held = this.held.get(key);
    if (held === undefined) return;
    if (held.asking) held.next = true;
    else this.ask(key, held);
  }

  private ask(key: string, held: Held<T>): void {
    const { signal } = held.ask;
    held.asking = true;
    const answered = (state: HeldRead<T>): void => {
      if (signal.aborted) return;
      held.asking = false;
      this.settle(held, state);
      if (!held.next) return;
      held.next = false;
      this.again(key);
    };
    this.read(key, signal).then(
      (now) => {
        const { state } = held;
        const value = state.status === "read" ? this.merge(state.value, now) : now;
        answered(state.status === "read" && value === state.value ? state : { status: "read", value });
      },
      () => answered(held.state.status === "read" ? held.state : FAILED),
    );
  }

  private settle(held: Held<T>, state: HeldRead<T>): void {
    if (held.state === state) return;
    held.state = state;
    for (const listener of [...held.listeners]) listener();
  }
}

/** Keyed by the address that answers, which names the record it is of. */
export const workConversations = new HeldReads<WorkConversation>(async (url, signal) => {
  const answer = await fetch(url, { signal });
  const conversation = answer.ok ? readWorkConversation(await answer.json()) : null;
  if (conversation === null) throw new Error(`no conversation at ${url}: ${answer.status}`);
  return conversation;
}, mergeConversation);

/** What each opened mark stands for, keyed by the address that answers. */
export const leftOuts = new HeldReads<LeftOut>(async (url, signal) => {
  const answer = await fetch(url, { signal });
  const leftOut = answer.ok ? readLeftOut(await answer.json()) : null;
  if (leftOut === null) throw new Error(`nothing left out at ${url}: ${answer.status}`);
  return leftOut;
});

/**
 * When turn `turn` of `session` opened, as `subject`'s conversation has it, or
 * undefined when it can no longer be read. A turn is numbered within its own
 * segment and a card numbers its whole line, so a card is sent to a turn by
 * this instant and never by the number.
 */
export async function turnOpenedAt(
  subject: ConversationSubject,
  session: string,
  turn: number,
): Promise<string | undefined> {
  try {
    const answer = await fetch(leftOutUrl(subject, { session_id: session, first: turn, last: turn }));
    const found = answer.ok ? readLeftOut(await answer.json()) : null;
    return found?.kind === "turns" ? found.turns[0]?.opened_at : undefined;
  } catch {
    return undefined;
  }
}

/** Keyed by the file's path. */
export const briefTexts = new HeldReads<string>(async (path) => {
  const outcome = await readFileFromDisk(path);
  if (!outcome.ok) throw new Error(`no brief at ${path}: ${outcome.error}`);
  return outcome.file.content;
});

const NOTHING = (): void => {};

/** What `reads` holds for `key`, read while the component is mounted. No key reads nothing, and answers undefined. */
export function useHeldRead<T>(reads: HeldReads<T>, key: string | undefined): HeldRead<T> | undefined {
  const subscribe = useCallback(
    (listener: () => void) => (key === undefined ? NOTHING : reads.subscribe(key, listener)),
    [reads, key],
  );
  return useSyncExternalStore(subscribe, () => (key === undefined ? undefined : reads.get(key)));
}

/**
 * An arc's or a sketch's conversation, and how to ask again for one that could
 * not be read. No subject has none. One that is `running` is followed, so each
 * turn is here once it has ended.
 */
export function useWorkConversation(
  subject: ConversationSubject | undefined,
  running = false,
): {
  read: HeldRead<WorkConversation> | undefined;
  retry: () => void;
} {
  const url = subject !== undefined ? conversationUrl(subject) : undefined;
  const read = useHeldRead(workConversations, url);
  const followed = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (url === undefined || subject === undefined || "sketch" in subject || !running) {
      // Its last turn may have ended after the last news of it.
      if (url !== undefined && followed.current === url) workConversations.again(url);
      followed.current = undefined;
      return;
    }
    followed.current = url;
    return conversationWatch.follow(subject, () => workConversations.again(url));
  }, [url, subject, running]);
  const retry = useCallback(() => {
    if (url !== undefined) workConversations.retry(url);
  }, [url]);
  return { read, retry };
}
