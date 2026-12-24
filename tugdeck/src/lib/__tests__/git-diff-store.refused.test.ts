/**
 * `GitDiffStore` — a reply tugcast refused for its size. The real store over a
 * real `FeedStore`: the refusal of the request in flight ends the wait in
 * `error`, and no other refusal touches it.
 */

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import type { TugConnection } from "@/connection";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { FeedStore } from "@/lib/feed-store";
import type { GitDiffStore as GitDiffStoreInstance } from "@/lib/git-diff-store";
import { FeedId } from "@/protocol";

// `getConnection` is pinned to a local, as `git-log-store.test.ts` pins it:
// other suites replace the singleton for the whole process, so the real setter
// cannot be relied on to reach the store. The real setter is handed back.
import { setConnection as _realSetConnection } from "@/lib/connection-singleton";
const realSetConnection = _realSetConnection;
let activeConnection: TugConnection | null = null;
mock.module("@/lib/connection-singleton", () => ({
  getConnection: () => activeConnection,
  setConnection: realSetConnection,
}));

const { GitDiffStore } = await import("@/lib/git-diff-store");

let channel: TestFrameChannel;
let store: GitDiffStoreInstance;

beforeEach(() => {
  channel = new TestFrameChannel();
  activeConnection = channel as unknown as TugConnection;
  store = new GitDiffStore(new FeedStore(activeConnection, [FeedId.GIT_DIFF]), FeedId.GIT_DIFF, "/work/repo");
});

afterEach(() => {
  store.dispose();
});

afterAll(() => {
  activeConnection = null;
});

const requestId = (): string => store.getSnapshot().requestId ?? "";

function refuse(request_id: string, feed: number = FeedId.GIT_DIFF): void {
  channel.dispatchDecoded(FeedId.CONTROL, {
    type: "frame_refused",
    feed,
    request_id,
    size: 20_000_000,
    limit: 16_777_216,
  });
}

function reply(request_id: string): void {
  channel.dispatchDecoded(FeedId.GIT_DIFF, { request_id, files: [] });
}

describe("GitDiffStore — a refused reply", () => {
  test("moves the request in flight to error, saying the diff is too large", () => {
    store.requestDiff();
    expect(store.getSnapshot().phase).toBe("loading");
    refuse(requestId());
    expect(store.getSnapshot().phase).toBe("error");
    expect(store.getSnapshot().error).toBe("This diff is too large to show (20.0 MB).");
  });

  test("leaves a request alone when the refusal answers another, or is another feed's", () => {
    store.requestDiff();
    const superseded = requestId();
    store.requestDiff();
    refuse(superseded);
    refuse(requestId(), FeedId.CODE_OUTPUT);
    expect(store.getSnapshot().phase).toBe("loading");
    reply(requestId());
    expect(store.getSnapshot().phase).toBe("ready");
  });

  test("a later request, narrow enough to send, recovers", () => {
    store.requestDiff();
    refuse(requestId());
    store.requestDiff({ paths: ["src/small.ts"] });
    expect(store.getSnapshot().phase).toBe("loading");
    reply(requestId());
    expect(store.getSnapshot().phase).toBe("ready");
  });

  test("a disposed store hears nothing", () => {
    store.requestDiff();
    const id = requestId();
    store.dispose();
    refuse(id);
    expect(store.getSnapshot().phase).toBe("loading");
  });
});
