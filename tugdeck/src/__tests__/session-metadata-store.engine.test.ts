/**
 * The session's engine on the metadata snapshot.
 *
 * `system_metadata.engine` names the engine the session runs on. tugcode
 * names it on the spawn-time and folder frames; claude's `system/init` and
 * the replay's synthesized frame omit it. A frame without it says nothing, so
 * the engine held stands, and a session whose frames never named one reads as
 * Claude, which is what every session before the field ran on.
 */

import { describe, expect, test } from "bun:test";
import { CLAUDE_ENGINE, SessionMetadataStore, engineDisplayName } from "../lib/session-metadata-store";
import { Subscribable } from "../lib/subscribable";

class MockFeedStore extends Subscribable {
  private _data: Map<number, unknown> = new Map();

  getSnapshot(): Map<number, unknown> {
    return this._data;
  }

  emit(feedId: number, payload: unknown): void {
    const next = new Map(this._data);
    next.set(feedId, payload);
    this._data = next;
    this.notify();
  }
}

const FEED_ID = 0x40;

/** A `system_metadata` frame as tugcast forwards it after its merge. */
function frame(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "system_metadata",
    session_id: "sess-engine",
    model: "claude-opus",
    permissionMode: "default",
    cwd: "/u/project",
    ...extra,
  };
}

function store(): { feed: MockFeedStore; meta: SessionMetadataStore } {
  const feed = new MockFeedStore();
  return { feed, meta: new SessionMetadataStore(feed as never, FEED_ID) };
}

describe("the session's engine", () => {
  test("reads as Claude before any frame", () => {
    expect(store().meta.getSnapshot().engine).toBe(CLAUDE_ENGINE);
  });

  test("a frame without the field reads as Claude", () => {
    const { feed, meta } = store();
    feed.emit(FEED_ID, frame());
    expect(meta.getSnapshot().engine).toBe("claude");
  });

  test("a frame that names one is the snapshot's", () => {
    const { feed, meta } = store();
    feed.emit(FEED_ID, frame({ engine: "codex" }));
    expect(meta.getSnapshot().engine).toBe("codex");
  });

  test("a later frame without the field keeps the one already held", () => {
    const { feed, meta } = store();
    feed.emit(FEED_ID, frame({ engine: "codex" }));
    feed.emit(FEED_ID, frame({ model: "claude-sonnet" }));
    expect(meta.getSnapshot().engine).toBe("codex");
  });

  test("Claude is named as Claude Code; an unknown engine by its wire name", () => {
    expect(engineDisplayName(CLAUDE_ENGINE)).toBe("Claude Code");
    expect(engineDisplayName("codex")).toBe("OpenAI Codex");
    expect(engineDisplayName("from-the-future")).toBe("from-the-future");
  });
});

describe("the OpenAI account the session is on", () => {
  test("Claude is on none, whatever a frame says", () => {
    const { feed, meta } = store();
    expect(meta.getSnapshot().account).toBeNull();
    feed.emit(FEED_ID, frame({ engine: "claude", account: "key" }));
    expect(meta.getSnapshot().account).toBeNull();
  });

  test("a Codex session is on the account its frames name", () => {
    const { feed, meta } = store();
    feed.emit(FEED_ID, frame({ engine: "codex", account: "key" }));
    expect(meta.getSnapshot().account).toBe("key");
    // A frame that names none says nothing.
    feed.emit(FEED_ID, frame({ model: "gpt" }));
    expect(meta.getSnapshot().account).toBe("key");
    // A process started on the other account names it.
    feed.emit(FEED_ID, frame({ engine: "codex", account: "plan" }));
    expect(meta.getSnapshot().account).toBe("plan");
  });

  test("a Codex session recorded before the field was on the plan", () => {
    const { feed, meta } = store();
    feed.emit(FEED_ID, frame({ engine: "codex" }));
    expect(meta.getSnapshot().account).toBe("plan");
  });
});
