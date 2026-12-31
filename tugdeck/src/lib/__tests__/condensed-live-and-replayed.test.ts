/**
 * The same session, told live and then replayed from what was recorded of it,
 * condenses the same turns.
 *
 * Each story is told once, on a set clock. Live, the store hears tugcode's
 * frames and the user's presses. Replayed, a new store hears what claude's
 * transcript holds, with the two times tugcast adds from its ledger: when each
 * prompt was pressed, and when the card saw each turn end. The two readings are
 * then compared row by row.
 */

import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import type { TugConnection } from "@/connection";
import { CodeSessionStore } from "@/lib/code-session-store";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import { SessionTranscriptDataSource } from "@/lib/session-transcript-data-source";
import { FeedId } from "@/protocol";

const TUG = FIXTURE_IDS.TUG_SESSION_ID;
const EPOCH = Date.UTC(2026, 10, 2, 9, 0, 0);
/** How long before the card sees a turn end claude writes the turn's last record. */
const WRITTEN_BEFORE_MS = 40;

type Frame = Record<string, unknown>;

/** A card's store and the rows it draws from. */
function card() {
  const conn = new TestFrameChannel();
  const store = new CodeSessionStore({
    conn: conn as unknown as TugConnection,
    lifecycle: new ConnectionLifecycle(),
    tugSessionId: TUG,
    sessionMode: "resume",
  });
  const rows = new SessionTranscriptDataSource(store);
  return {
    store,
    hear: (frame: Frame) => conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...frame, tug_session_id: TUG }),
    /** The user prompts that went on the wire, as tugcast records them. */
    pressed: () =>
      conn.recordedFrames
        .map((frame) => frame.decoded as Frame)
        .filter((frame) => frame?.type === "user_message")
        .map((frame) => ({ submissionId: frame.submission_id, submittedAt: frame.submitted_at })),
    /** Each finished turn's work by the call it made, and whether it is condensed. */
    condensed: () => {
      const said: Record<string, boolean | undefined> = {};
      for (let i = 0; i < rows.numberOfItems(); i += 1) {
        const row = rows.rowAt(i);
        if (row.kind !== "assistant" || row.turn === undefined) continue;
        for (const message of row.turn.messages.slice(row.messageStart, row.messageEnd)) {
          if (message.kind === "tool_use") said[message.toolUseId] = row.workCondensed;
        }
      }
      return said;
    },
  };
}

const work = (id: string): Frame[] => [
  { type: "content_block_start", msg_id: id, block_index: 0, kind: "tool_use", tool_use_id: id, tool_name: "Read" },
  { type: "tool_use", msg_id: id, tool_use_id: id, tool_name: "Read", input: { file_path: "/a.ts" }, seq: 0 },
  { type: "tool_result", tool_use_id: id, output: "ok", is_error: false },
  { type: "assistant_text", msg_id: id, block_index: 1, text: `did ${id}`, is_partial: false, rev: 0, seq: 0, status: "complete" },
];

const NO_COST = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  totalCostUsd: 0,
};

/** Tells one session live and keeps what a replay of it would hold. */
class Told {
  private readonly live = card();
  private readonly recorded: Frame[] = [];
  private now = EPOCH;

  /** Move the clock to `at` milliseconds into the story. */
  private at(at: number): void {
    this.now = EPOCH + at;
    setSystemTime(new Date(this.now));
  }

  /** The user presses send. */
  press(at: number, text: string): this {
    this.at(at);
    this.live.store.send(text, []);
    return this;
  }

  /** claude takes in the oldest prompt it has not, and does its work. */
  takes(at: number, id: string): this {
    this.at(at);
    const { submissionId, submittedAt } = this.live.pressed()[this.taken]!;
    this.taken += 1;
    if (this.live.store.getSnapshot().activeTurn === null) {
      this.live.hear({ type: "command_lifecycle", submissionId, state: "started" });
      this.live.hear({ type: "follow_on_started", submissionId, content: [{ type: "text", text: id }] });
    }
    this.recorded.push({
      type: "add_user_message",
      content: [{ type: "text", text: id }],
      submissionId,
      submittedAt,
      timestamp: this.now,
    });
    return this.works(id);
  }
  private taken = 0;

  /** The wheel opens a turn with a prompt of its own. */
  wheel(at: number, id: string): this {
    this.at(at);
    this.live.hear({ type: "tug_notice", origin: "wheel", text: id });
    this.recorded.push({
      type: "add_user_message",
      content: [{ type: "text", text: id }],
      origin: "wheel",
      timestamp: this.now,
    });
    return this.works(id);
  }

  private works(id: string): this {
    for (const frame of work(id)) {
      this.live.hear(frame);
      this.recorded.push(frame);
    }
    return this;
  }

  /** The card sees the turn whose work is `id` end. */
  ends(at: number, id: string): this {
    this.at(at);
    const end = { type: "turn_complete", msg_id: id, seq: 0, result: "success" };
    this.live.hear(end);
    this.recorded.push({
      ...end,
      timestamp: this.now - WRITTEN_BEFORE_MS,
      telemetry: {
        cost: NO_COST,
        wallClockMs: 1,
        awaitingApprovalMs: 0,
        transportDowntimeMs: 0,
        activeMs: 1,
        ttftMs: null,
        ttftcMs: null,
        reconnectCount: 0,
        maxStreamGapMs: 0,
        sessionInitTokens: null,
        endedAt: this.now,
      },
    });
    return this;
  }

  /** What is condensed live, and in a card that hears the session replayed a day later. */
  readings(): { live: object; replayed: object } {
    const live = this.live.condensed();
    setSystemTime(new Date(this.now + 86_400_000));
    const again = card();
    again.hear({ type: "replay_started" });
    for (const frame of this.recorded) again.hear(frame);
    again.hear({ type: "replay_complete", count: this.recorded.length });
    return { live, replayed: again.condensed() };
  }
}

const both = (condensed: Record<string, boolean>) => ({ live: condensed, replayed: condensed });

describe("a session replayed condenses the turns it condensed live", () => {
  afterEach(() => {
    setSystemTime();
  });

  test("the last turn stands, and the next prompt condenses the turns before it", () => {
    const told = new Told().press(0, "a").takes(10, "a").ends(1_000, "a");
    expect(told.readings()).toEqual(both({ a: false }));
    told.press(2_000, "b").takes(2_010, "b").ends(3_000, "b");
    expect(told.readings()).toEqual(both({ a: true, b: false }));
  });

  test("a turn followed only by the wheel's prompt stands", () => {
    const told = new Told().press(0, "a").takes(10, "a").ends(1_000, "a").wheel(2_000, "w").ends(3_000, "w");
    expect(told.readings()).toEqual(both({ a: false, w: false }));
  });

  test("a prompt queued while the turn ran condenses nothing, and nor does one queued during its own", () => {
    const told = new Told().press(0, "a").takes(10, "a").press(500, "b").ends(1_000, "a").takes(1_010, "b");
    told.press(1_500, "c").ends(2_000, "b");
    told.takes(2_010, "c").ends(3_000, "c");
    expect(told.readings()).toEqual(both({ a: false, b: false, c: false }));
    told.press(4_000, "d").takes(4_010, "d").ends(5_000, "d");
    expect(told.readings()).toEqual(both({ a: true, b: true, c: true, d: false }));
  });

  test("a press right at the turn's end falls on the side the card saw", () => {
    // Pressed after claude wrote its last record and before the card saw the end.
    const before = new Told().press(0, "a").takes(10, "a").press(980, "b").ends(1_000, "a").takes(1_010, "b");
    before.ends(2_000, "b");
    expect(before.readings()).toEqual(both({ a: false, b: false }));
    const after = new Told().press(0, "a").takes(10, "a").ends(1_000, "a").press(1_001, "b").takes(1_010, "b");
    after.ends(2_000, "b");
    expect(after.readings()).toEqual(both({ a: true, b: false }));
  });
});
