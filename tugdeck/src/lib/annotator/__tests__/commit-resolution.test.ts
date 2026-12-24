/**
 * CommitResolutionStore unit tests — what it asks, what it makes of an
 * answer, and which sessions one answer serves.
 *
 * The connection is a recorder: `send` keeps each query and `answer` plays
 * tugcast's reply to the last one back through the real `FeedStore`.
 */

import { beforeEach, describe, expect, mock, test } from "bun:test";

import { FeedId } from "../../../protocol";
import type { TugConnection } from "../../../connection";
import type { GitCommitFilesPayload } from "../../git-commit-files-store";
import { setConnection as _realSetConnection } from "../../connection-singleton";

// `getConnection` is pinned to a local so another suite's process-wide mock
// cannot reach the store's send path; the real setter is handed back, which is
// what every importer after this one is owed.
const realSetConnection = _realSetConnection;
let active: Recorder | null = null;
mock.module("../../connection-singleton", () => ({
  getConnection: () => active,
  setConnection: realSetConnection,
}));

const { CommitResolutionStore } = await import("../commit-resolution");

const HOME = "/work/home";
const OTHER = "/work/other";
const FULL = "63de5762a9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5";
const SHORT = FULL.slice(0, 8);

interface Query {
  root: string;
  requestId: string;
  sha: string;
  elsewhere: boolean;
  session: string | null;
}

class Recorder {
  private readonly callbacks: Array<(payload: Uint8Array) => void> = [];
  readonly queries: Query[] = [];

  onFrame(feedId: number, callback: (payload: Uint8Array) => void): () => void {
    if (feedId === FeedId.GIT_COMMIT_FILES) this.callbacks.push(callback);
    return () => {};
  }

  send(_feedId: number, bytes: Uint8Array): void {
    this.queries.push(JSON.parse(new TextDecoder().decode(bytes)) as Query);
  }

  /** Answer the query sent last. */
  answer(over: Partial<GitCommitFilesPayload>): void {
    const query = this.queries[this.queries.length - 1]!;
    const payload = {
      request_id: query.requestId,
      workspace_key: "ws",
      sha: query.sha,
      no_repo: false,
      files: [],
      ...over,
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    for (const callback of this.callbacks) callback(bytes);
  }
}

let wire: Recorder;
let store: InstanceType<typeof CommitResolutionStore>;

beforeEach(() => {
  wire = new Recorder();
  active = wire;
  store = new CommitResolutionStore(HOME, "ws", wire as unknown as TugConnection);
});

const FILES = [{ path: "a.ts", status: "modified", added: 1, removed: 0 }];

describe("CommitResolutionStore", () => {
  test("a question names the session and asks for the wider search", () => {
    expect(store.lookup(SHORT, "s-1")).toEqual({ state: "pending" });
    expect(wire.queries).toHaveLength(1);
    expect(wire.queries[0]).toMatchObject({
      root: HOME,
      sha: SHORT,
      elsewhere: true,
      session: "s-1",
    });
    store.lookup(SHORT, "s-1");
    expect(wire.queries).toHaveLength(1);
  });

  test("a commit of the project's own is every session's answer", () => {
    store.lookup(SHORT, "s-1");
    store.lookup(SHORT, "s-2");
    wire.answer({ full_sha: FULL, root: HOME, subject: "fix it", files: FILES });

    const verdict = store.lookup(SHORT, "s-1");
    expect(verdict).toMatchObject({
      state: "confirmed",
      sha: FULL,
      root: HOME,
      elsewhere: false,
      paths: ["a.ts"],
      facts: { subject: "fix it" },
    });
    expect(store.lookup(SHORT, "s-2")).toEqual(verdict);
    expect(store.lookup(SHORT, null)).toEqual(verdict);
    expect(wire.queries).toHaveLength(1);
  });

  test("a commit found elsewhere is kept for the session that asked", () => {
    store.lookup(SHORT, "s-1");
    wire.answer({ full_sha: FULL, root: OTHER, files: FILES });
    expect(store.lookup(SHORT, "s-1")).toMatchObject({
      state: "confirmed",
      sha: FULL,
      root: OTHER,
      elsewhere: true,
    });

    expect(store.lookup(SHORT, "s-2")).toEqual({ state: "pending" });
    expect(wire.queries).toHaveLength(2);
    expect(wire.queries[1]!.session).toBe("s-2");
    wire.answer({});
    expect(store.lookup(SHORT, "s-2")).toEqual({ state: "missing" });
    expect(store.lookup(SHORT, "s-1").state).toBe("confirmed");
  });

  test("a surface with no session asks as none", () => {
    store.lookup(SHORT, null);
    expect(wire.queries[0]!.session).toBeNull();
  });

  test("a commit that changed no files is still a commit", () => {
    store.lookup(SHORT, "s-1");
    wire.answer({ full_sha: FULL, root: HOME, subject: "merge" });
    expect(store.lookup(SHORT, "s-1")).toMatchObject({
      state: "confirmed",
      paths: [],
    });
  });

  test("an answer notifies, and one from no repository does not", () => {
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    store.lookup(SHORT, "s-1");
    wire.answer({ no_repo: true });
    expect(store.lookup(SHORT, "s-1")).toEqual({ state: "unknown" });
    expect(notified).toBe(0);
    store.lookup("deadbeef", "s-1");
    wire.answer({});
    expect(notified).toBe(1);
  });
});
