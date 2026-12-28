/**
 * conversation-watch-client — hears when there is more to read of a running
 * arc's conversation.
 *
 * tugcast watches the histories of the sessions working the arc, and says on
 * `CONVERSATION_WATCH` that a turn has begun or ended or that the arc has
 * moved. The frame carries none of the conversation: whoever hears it reads
 * again. A request names an entry of a cycle, never a session or a file.
 *
 * **Every gap heals by asking again.** A watch is answered once the files are
 * watched, and the answer is itself news, so what was written before then is
 * read. A connection that opens may be to another tugcast, which follows
 * nothing yet, so each is asked for again.
 *
 * Laws: [L27] the last release ends the follow.
 *
 * @module lib/conversation-watch-client
 */

import { FeedId } from "@/protocol";
import type { TugConnection } from "../connection";
import { getConnectionLifecycle } from "./connection-lifecycle";
import { getConnection } from "./connection-singleton";

/** An entry of a cycle: whose work is followed. */
export interface FollowedEntry {
  cycle: string;
  entry: number;
}

const keyOf = ({ cycle, entry }: FollowedEntry): string => `${cycle}/${entry}`;

/** What a page's wire is: the connection, and when one opens. */
export interface WatchWire {
  connection: () => Pick<TugConnection, "send" | "onFrame"> | null;
  onOpen: (heard: () => void) => () => void;
}

export class ConversationWatch {
  private readonly followed = new Map<string, { of: FollowedEntry; listeners: Set<() => void> }>();
  private attached = false;

  constructor(private readonly wire: WatchWire) {}

  /** Call `news` whenever there may be more to read of `of`, until the answer is called. */
  follow(of: FollowedEntry, news: () => void): () => void {
    this.attach();
    const key = keyOf(of);
    const held = this.followed.get(key) ?? { of, listeners: new Set() };
    this.followed.set(key, held);
    held.listeners.add(news);
    this.send({ type: "watch", ...of });
    return () => {
      if (!held.listeners.delete(news) || held.listeners.size > 0) return;
      this.followed.delete(key);
      this.send({ type: "unwatch", ...of });
    };
  }

  private attach(): void {
    const connection = this.wire.connection();
    if (this.attached || connection === null) return;
    this.attached = true;
    connection.onFrame(FeedId.CONVERSATION_WATCH, (payload) => this.deliver(payload));
    this.wire.onOpen(() => {
      this.send({ type: "reset" });
      for (const { of } of this.followed.values()) this.send({ type: "watch", ...of });
    });
  }

  private send(message: Record<string, unknown>): void {
    this.wire.connection()?.send(FeedId.CONVERSATION_WATCH_QUERY, new TextEncoder().encode(JSON.stringify(message)));
  }

  private deliver(payload: Uint8Array): void {
    const news = readNews(payload);
    if (news === null) return;
    const told = news === "all" ? [...this.followed.values()] : [this.followed.get(keyOf(news))];
    for (const held of told) for (const listener of [...(held?.listeners ?? [])]) listener();
  }
}

/** The entry a frame is of, `"all"` when frames were missed, and null for bytes that are neither. */
function readNews(payload: Uint8Array): FollowedEntry | "all" | null {
  let frame: unknown;
  try {
    frame = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (typeof frame !== "object" || frame === null) return null;
  const { type, cycle, entry } = frame as Record<string, unknown>;
  if (type === "resync") return "all";
  return type === "changed" && typeof cycle === "string" && typeof entry === "number" ? { cycle, entry } : null;
}

export const conversationWatch = new ConversationWatch({
  connection: getConnection,
  onOpen: (heard) => getConnectionLifecycle()?.observeConnectionDidOpen(heard) ?? (() => {}),
});
