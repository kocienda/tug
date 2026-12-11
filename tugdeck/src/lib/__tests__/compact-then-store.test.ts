/**
 * CompactThenStore — tugcast's `compact_then` sideband frames read into one
 * entry per session, and the dismiss sent as a control frame.
 */

import { describe, expect, it } from "bun:test";

import { CompactThenStore, compactThenReturnLine, parseCompactThenPayload } from "../compact-then-store";
import { FeedId, type ContentBlock } from "@/protocol";

const CONTENT: ContentBlock[] = [{ type: "text", text: "and then fix the parser" }];

function frame(fields: Record<string, unknown>): Record<string, unknown> {
  return { type: "compact_then", tug_session_id: "s1", ...fields };
}

const HELD = frame({ state: "held", content: CONTENT, queued_at: 1_765_450_000_000, compactor: "sonnet" });
const RETURNED = frame({ state: "returned", content: CONTENT, reason: "canceled" });

describe("parseCompactThenPayload", () => {
  it("reads none, held and returned frames", () => {
    expect(parseCompactThenPayload(frame({ state: "none" }))).toEqual({ session: "s1", entry: null });
    expect(parseCompactThenPayload(HELD)).toEqual({
      session: "s1",
      entry: { state: "held", content: CONTENT, queuedAt: 1_765_450_000_000, compactor: "sonnet", reason: null },
    });
    expect(parseCompactThenPayload(RETURNED)).toEqual({
      session: "s1",
      entry: { state: "returned", content: CONTENT, queuedAt: 0, compactor: null, reason: "canceled" },
    });
  });

  it("reads a held frame compacting on the current model as a null compactor", () => {
    expect(parseCompactThenPayload(frame({ state: "held", content: CONTENT, queued_at: 5, compactor: null }))?.entry?.compactor).toBeNull();
  });

  it("rejects other types, a missing session, an unknown state and missing content", () => {
    expect(parseCompactThenPayload({ ...HELD, type: "auto_resume" })).toBeNull();
    const { tug_session_id: _s, ...noSession } = HELD;
    expect(parseCompactThenPayload(noSession)).toBeNull();
    expect(parseCompactThenPayload(frame({ state: "holding", content: CONTENT }))).toBeNull();
    expect(parseCompactThenPayload(frame({ state: "held" }))).toBeNull();
    expect(parseCompactThenPayload(null)).toBeNull();
  });
});

describe("CompactThenStore", () => {
  it("notifies only when an entry changes", () => {
    const store = new CompactThenStore();
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    store.ingest(HELD);
    expect(notified).toBe(1);
    const held = store.get("s1");
    expect(held?.state).toBe("held");

    // The re-publish at a card's bind says the same thing: nothing moves, and
    // the entry keeps its identity.
    store.ingest({ ...HELD });
    expect(notified).toBe(1);
    expect(store.get("s1")).toBe(held);

    store.ingest(RETURNED);
    expect(notified).toBe(2);
    expect(store.get("s1")?.reason).toBe("canceled");

    store.ingest(frame({ state: "none" }));
    expect(notified).toBe(3);
    expect(store.get("s1")).toBeNull();

    // `none` for a session that holds nothing moves nothing.
    store.ingest(frame({ state: "none" }));
    store.ingest({ type: "auto_resume", tug_session_id: "s1", state: "none" });
    expect(notified).toBe(3);
  });

  it("keeps each session's entry apart", () => {
    const store = new CompactThenStore();
    store.ingest(HELD);
    store.ingest({ ...RETURNED, tug_session_id: "s2" });
    expect(store.get("s1")?.state).toBe("held");
    expect(store.get("s2")?.state).toBe("returned");
  });

  it("dismiss sends compact_then_dismiss for the session", () => {
    const store = new CompactThenStore();
    const sent: Array<{ feedId: number; json: Record<string, unknown> }> = [];
    store._setSinkForTest(() => ({
      send: (feedId, payload) => {
        sent.push({ feedId, json: JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown> });
      },
    }));
    expect(store.dismiss("s1")).toBe(true);
    expect(sent).toEqual([{ feedId: FeedId.CONTROL, json: { action: "compact_then_dismiss", tug_session_id: "s1" } }]);
  });

  it("dismiss with no connection says so and sends nothing", () => {
    const store = new CompactThenStore();
    store._setSinkForTest(() => null);
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(store.dismiss("s1")).toBe(false);
    } finally {
      console.warn = warn;
    }
  });
});

describe("compactThenReturnLine", () => {
  it("says only where the prompt went after a compaction that ran", () => {
    for (const reason of ["canceled", "failed", "ended", null]) {
      expect(compactThenReturnLine(reason)).toBe("Your prompt is back in the composer");
    }
  });

  it("says why a refused request never started", () => {
    expect(compactThenReturnLine("busy")).toBe(
      "Couldn't start /compact-then — a turn is already running; your prompt is back in the composer",
    );
    expect(compactThenReturnLine("not_live")).toContain("the session isn't running");
    expect(compactThenReturnLine("dispatch_failed")).toContain("the session didn't take the message");
  });
});
