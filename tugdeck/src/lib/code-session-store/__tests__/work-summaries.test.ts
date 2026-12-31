/**
 * The lines written for finished stretches of work: how the card asks for one,
 * and how the store holds what comes back.
 */

import { describe, expect, test } from "bun:test";

import type { TugConnection } from "@/connection";
import { CodeSessionStore } from "@/lib/code-session-store";
import type { WorkSummariesEvent } from "@/lib/code-session-store/events";
import { createInitialState, reduce } from "@/lib/code-session-store/reducer";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import { type WorkScope, workStretchKey } from "@/lib/transcript-rows/work-summary";
import { FeedId } from "@/protocol";

const fresh = () => createInitialState("sess-work", "work", "new");
const key = (scope: WorkScope, firstCall: string, lastCall: string): string =>
  workStretchKey({ scope, firstCall, lastCall });
const frame = (...summaries: [WorkScope, string, string, string][]): WorkSummariesEvent => ({
  type: "work_summaries",
  summaries: summaries.map(([scope, firstCall, lastCall, text]) => ({ scope, firstCall, lastCall, text })),
});

describe("work_summaries", () => {
  test("a line is held by its first call, its last and its kind", () => {
    const { state, effects } = reduce(
      fresh(),
      frame(["row", "a", "b", "Traced the inset"], ["row", "a", "c", "Fixed the inset"], ["turn", "a", "b", "Did it all"]),
    );
    expect(state.workSummaries).toEqual({
      [key("row", "a", "b")]: "Traced the inset",
      [key("row", "a", "c")]: "Fixed the inset",
      [key("turn", "a", "b")]: "Did it all",
    });
    expect(effects).toEqual([]);
  });

  test("the first line stays, and a frame that brings nothing changes nothing", () => {
    const first = reduce(fresh(), frame(["row", "a", "b", "Traced the inset"])).state;
    expect(reduce(first, frame(["row", "a", "b", "A second answer"])).state).toBe(first);
    expect(reduce(first, frame()).state).toBe(first);
  });

  test("an empty line says none was written, gives way to one that comes, and replaces none", () => {
    const none = reduce(fresh(), frame(["row", "a", "b", ""])).state;
    expect(none.workSummaries).toEqual({ [key("row", "a", "b")]: "" });
    expect(reduce(none, frame(["row", "a", "b", ""])).state).toBe(none);
    const written = reduce(none, frame(["row", "a", "b", "Traced the inset"])).state;
    expect(written.workSummaries).toEqual({ [key("row", "a", "b")]: "Traced the inset" });
    expect(reduce(written, frame(["row", "a", "b", ""])).state).toBe(written);
  });

  test("a replayed line is held, so a reload reads it back", () => {
    const replaying = { ...fresh(), phase: "replaying" as const };
    expect(reduce(replaying, frame(["row", "a", "b", "Traced the inset"])).state.workSummaries).toEqual({
      [key("row", "a", "b")]: "Traced the inset",
    });
  });
});

describe("the request on the wire", () => {
  test("names the stretch and its work, and the answer reaches the snapshot", () => {
    const conn = new TestFrameChannel();
    const store = new CodeSessionStore({
      conn: conn as unknown as TugConnection,
      lifecycle: new ConnectionLifecycle(),
      tugSessionId: "sess-work",
      sessionMode: "new",
    });
    store.askWorkSummary({ scope: "row", firstCall: "a", lastCall: "b", work: ["Read: a.ts"], said: "Let me look." });
    const asked = conn.recordedFramesExcludingStateChange.filter((sent) => sent.feedId === FeedId.CONTROL);
    expect(asked.map((sent) => JSON.parse(new TextDecoder().decode(sent.decoded as Uint8Array)))).toEqual([
      {
        action: "write_work_summary",
        tug_session_id: "sess-work",
        scope: "row",
        first_call: "a",
        last_call: "b",
        work: ["Read: a.ts"],
        said: "Let me look.",
      },
    ]);
    conn.dispatchDecoded(FeedId.CODE_OUTPUT, {
      type: "work_summaries",
      tug_session_id: "sess-work",
      summaries: [{ scope: "row", first_call: "a", last_call: "b", text: "Traced the inset" }],
    });
    expect(store.getSnapshot().workSummaries).toEqual({ [key("row", "a", "b")]: "Traced the inset" });
    store.dispose();
  });
});
