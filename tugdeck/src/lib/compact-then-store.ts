/**
 * CompactThenStore — each session's `/compact-then` prompt, as tugcast last
 * published it.
 *
 * `/compact-then <prompt>` compacts the conversation and then sends the
 * prompt as the user's own turn. tugcast holds the prompt while the
 * compaction runs, and hands it back unsent when the compaction is canceled
 * or fails, when the session ends under it, or when the request is refused.
 * It publishes each change on SESSION_SIDEBAND as a `compact_then` frame
 * (`state: "none"` when the session holds nothing), and sends it again when a
 * card binds, so a reloaded or reopened card still draws the held row and
 * still gets a returned prompt back. This store keeps the latest entry per
 * session; the card reads its own.
 *
 * A `returned` entry stays in tugcast until a card has put the prompt back
 * in its composer and sends `compact_then_dismiss` ({@link dismiss}), so a
 * failure with no card open is not lost.
 *
 * **Laws:** [L02] external state enters React through useSyncExternalStore.
 *
 * @module lib/compact-then-store
 */

import { encodeCompactThenDismiss, FeedId, type ContentBlock, type Frame } from "../protocol";
import type { TugConnection } from "../connection";
import { getConnection } from "./connection-singleton";
import { defaultDecode } from "./feed-store";
import { Subscribable } from "./subscribable";

/** One session's `/compact-then` prompt, held or handed back. */
export interface CompactThenEntry {
  state: "held" | "returned";
  /** The prompt's content blocks, as the card put them on the wire. */
  content: ContentBlock[];
  /** When tugcast took the prompt, epoch milliseconds; 0 when unsaid. */
  queuedAt: number;
  /** The model selector the compaction switched to; `null` for the current model. */
  compactor: string | null;
  /**
   * Why a returned prompt came back: `canceled`, `failed`, `ended`, `busy`,
   * `not_live` or `dispatch_failed`. `null` on a held entry.
   */
  reason: string | null;
}

/**
 * Read a `compact_then` sideband payload: the session it is for, and its
 * entry (`null` for `state: "none"`). `null` for any other payload, or one
 * that does not parse. Pure and exported for the store's tests.
 */
export function parseCompactThenPayload(
  payload: unknown,
): { session: string; entry: CompactThenEntry | null } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p.type !== "compact_then" || typeof p.tug_session_id !== "string") return null;
  const session = p.tug_session_id;
  if (p.state === "none") return { session, entry: null };
  if (p.state !== "held" && p.state !== "returned") return null;
  if (!Array.isArray(p.content)) return null;
  return {
    session,
    entry: {
      state: p.state,
      content: p.content as ContentBlock[],
      queuedAt: typeof p.queued_at === "number" ? p.queued_at : 0,
      compactor: typeof p.compactor === "string" ? p.compactor : null,
      reason: p.state === "returned" && typeof p.reason === "string" ? p.reason : null,
    },
  };
}

/** Whether two entries say the same thing, so a re-published frame moves nothing. */
function sameEntry(a: CompactThenEntry, b: CompactThenEntry): boolean {
  return (
    a.state === b.state &&
    a.queuedAt === b.queuedAt &&
    a.compactor === b.compactor &&
    a.reason === b.reason &&
    JSON.stringify(a.content) === JSON.stringify(b.content)
  );
}

/** Where a dismiss goes: the page's connection, or null when it has none. */
export interface CompactThenFrameSink {
  send: (feedId: Frame["feedId"], payload: Uint8Array) => void;
}

export class CompactThenStore extends Subscribable {
  private _bySession = new Map<string, CompactThenEntry>();
  private _sink: () => CompactThenFrameSink | null = getConnection;

  /**
   * The session's entry, or `null` when it has none. The same object until
   * the entry changes, so a reader can key once-per-entry work on it. (L02)
   */
  get = (session: string): CompactThenEntry | null => this._bySession.get(session) ?? null;

  /**
   * Apply one sideband payload; anything that is not a `compact_then` frame
   * is ignored, and a frame that says what the store already holds (the
   * re-publish at a card's bind) notifies nobody.
   */
  ingest = (payload: unknown): void => {
    const parsed = parseCompactThenPayload(payload);
    if (parsed === null) return;
    if (parsed.entry === null) {
      if (!this._bySession.delete(parsed.session)) return;
    } else {
      const held = this._bySession.get(parsed.session);
      if (held !== undefined && sameEntry(held, parsed.entry)) return;
      this._bySession.set(parsed.session, parsed.entry);
    }
    this.notify();
  };

  /**
   * Listen to the connection's SESSION_SIDEBAND frames, every session's: the
   * store is app-level and each card reads its own session's entry. Returns
   * the unsubscribe.
   */
  attach(connection: TugConnection): () => void {
    return connection.onFrame(FeedId.SESSION_SIDEBAND, (bytes: Uint8Array) => {
      let payload: unknown;
      try {
        payload = defaultDecode(bytes);
      } catch {
        return;
      }
      this.ingest(payload);
    });
  }

  /**
   * Tell tugcast a returned prompt is back in the composer, so it drops the
   * entry. tugcast answers with `state: "none"`, which is what clears the
   * entry here. `false` when the page has no connection to send on.
   */
  dismiss = (session: string): boolean => {
    const sink = this._sink();
    if (sink === null) {
      console.warn("compact_then_dismiss not sent: no connection", { session });
      return false;
    }
    const frame = encodeCompactThenDismiss(session);
    sink.send(frame.feedId, frame.payload);
    return true;
  };

  /** Test-only: where a dismiss goes. @internal */
  _setSinkForTest(sink: () => CompactThenFrameSink | null): void {
    this._sink = sink;
  }
}

/** The page's one store, attached to its connection by the deck manager and the body's page. */
export const compactThenStore = new CompactThenStore();

/** Why tugcast refused to start, in words, keyed by the reason it sent. */
const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  busy: "a turn is already running",
  holding: "a prompt is already waiting on a compaction",
  not_live: "the session isn't running",
  dispatch_failed: "the session didn't take the message",
};

/**
 * The bulletin a card shows when it puts a returned prompt back in its
 * composer. A compaction that ran and did not finish (canceled, failed, or
 * a session that ended under it) says only where the prompt went; a request
 * tugcast refused says why it never started. Pure, for the store's tests.
 */
export function compactThenReturnLine(reason: string | null): string {
  const words = reason === null ? undefined : REFUSAL_WORDS[reason];
  return words === undefined
    ? "Your prompt is back in the composer"
    : `Couldn't start /compact-then — ${words}; your prompt is back in the composer`;
}
