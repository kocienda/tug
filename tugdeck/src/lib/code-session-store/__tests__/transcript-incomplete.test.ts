/**
 * `transcriptIncomplete` — a card knows a piece of its transcript is missing
 * from tugcast's `frame_refused` notice, and stops saying so only once a
 * replay has built its whole transcript with nothing refused. Driven through
 * the real store and reducer over the wire-frame channel.
 */

import { describe, it, expect } from "bun:test";

import { CodeSessionStore } from "@/lib/code-session-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import type { TugConnection } from "@/connection";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";
import { FeedId } from "@/protocol";

const TUG = FIXTURE_IDS.TUG_SESSION_ID;
const WHOLE = { firstLoadedTurnIndex: 0, totalTurns: 2, hasOlder: false };

function makeStore(): { store: CodeSessionStore; conn: TestFrameChannel; missing: () => boolean } {
  const conn = new TestFrameChannel();
  const store = new CodeSessionStore({
    conn: conn as unknown as TugConnection,
    lifecycle: new ConnectionLifecycle(),
    tugSessionId: TUG,
    sessionMode: "resume",
  });
  return { store, conn, missing: () => store.getSnapshot().transcriptIncomplete };
}

function emit(conn: TestFrameChannel, evt: Record<string, unknown>): void {
  conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...evt, tug_session_id: TUG });
}

/** tugcast's notice, as `refusal_notice` in `frame_limit.rs` writes it. */
function refuse(conn: TestFrameChannel, over: Record<string, unknown> = {}): void {
  conn.dispatchDecoded(FeedId.CONTROL, {
    type: "frame_refused",
    feed: FeedId.CODE_OUTPUT,
    feed_name: "CodeOutput",
    tug_session_id: TUG,
    frame_type: "replay_batch",
    size: 78_000_000,
    limit: 16_777_216,
    ...over,
  });
}

function turn(conn: TestFrameChannel, n: number): void {
  const msg_id = FIXTURE_IDS.MSG_ID_N(n);
  emit(conn, { type: "add_user_message", content: [{ type: "text", text: `prompt ${n}` }] });
  emit(conn, { type: "assistant_text", status: "complete", msg_id, text: `reply ${n}`, is_partial: false, rev: 0, seq: 0 });
  emit(conn, { type: "turn_complete", seq: 0, msg_id, result: "success" });
}

function replay(conn: TestFrameChannel, body: () => void, complete: Record<string, unknown> = WHOLE): void {
  emit(conn, { type: "replay_started" });
  body();
  emit(conn, { type: "replay_complete", count: 2, ...complete });
}

describe("transcriptIncomplete", () => {
  it("is false for a replay that arrived whole", () => {
    const { conn, missing } = makeStore();
    replay(conn, () => turn(conn, 1));
    expect(missing()).toBe(false);
  });

  it("rises when a batch of the replay is refused, and the close of that replay does not clear it", () => {
    const { conn, missing } = makeStore();
    replay(conn, () => {
      refuse(conn);
      turn(conn, 2);
    });
    expect(missing()).toBe(true);
  });

  it("rises for a live frame, and for one whose type tugcast could not read", () => {
    const { conn, missing } = makeStore();
    replay(conn, () => turn(conn, 1));
    refuse(conn, { frame_type: undefined });
    expect(missing()).toBe(true);
  });

  it("stays false for another session's frame, another feed's, and a one-shot reply's", () => {
    const { conn, missing } = makeStore();
    refuse(conn, { tug_session_id: "another-session" });
    refuse(conn, { feed: FeedId.GIT_DIFF });
    refuse(conn, { frame_type: "skills_inventory", request_id: "si-1" });
    expect(missing()).toBe(false);
  });

  it("clears when a later replay builds the whole transcript without a loss", () => {
    const { store, conn, missing } = makeStore();
    replay(conn, () => refuse(conn));
    expect(missing()).toBe(true);

    replay(conn, () => {
      turn(conn, 1);
      turn(conn, 2);
    });
    expect(missing()).toBe(false);
    expect(store.getSnapshot().transcript).toHaveLength(2);
  });

  it("stands when that later replay loses a piece too, or ends in an error", () => {
    const { conn, missing } = makeStore();
    replay(conn, () => refuse(conn));
    replay(conn, () => refuse(conn));
    expect(missing()).toBe(true);
    replay(conn, () => {}, { error: { kind: "replay_timeout", message: "too slow" } });
    expect(missing()).toBe(true);
  });

  it("stands after a replay read over turns the card already held", () => {
    const { conn, missing } = makeStore();
    replay(conn, () => {
      refuse(conn);
      turn(conn, 2);
    });
    // The held copy of turn 2 is kept, hole or no hole, so nothing here
    // proves the card is whole.
    replay(conn, () => {
      turn(conn, 1);
      turn(conn, 2);
    });
    expect(missing()).toBe(true);
  });

  it("stands after a load-previous, which brings only older turns", () => {
    const { store, conn, missing } = makeStore();
    replay(
      conn,
      () => {
        refuse(conn);
        turn(conn, 7);
      },
      { firstLoadedTurnIndex: 5, totalTurns: 8, hasOlder: true },
    );
    store.beginLoadPreviousBracket();
    replay(conn, () => turn(conn, 3), { firstLoadedTurnIndex: 3, totalTurns: 8, hasOlder: true });
    expect(missing()).toBe(true);
  });

  it("ignores a batch refused under a shadow, which the card was setting aside", () => {
    const { store, conn, missing } = makeStore();
    replay(conn, () => turn(conn, 1));
    store.send("a live turn", []);
    emit(conn, { type: "replay_started" });
    refuse(conn);
    emit(conn, { type: "replay_complete", count: 1 });
    expect(missing()).toBe(false);
  });
});
