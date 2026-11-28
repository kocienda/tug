/**
 * `subscribeProjectCycles` — the statement rows' subscription to the
 * aggregate changeset store, including a store attached after the block
 * mounted.
 */

import { afterEach, describe, expect, it } from "bun:test";

import type { TugConnection } from "@/connection";
import { FeedId } from "@/protocol";
import { _resetChangesetAllStoreForTest, attachChangesetAllStore } from "@/lib/changeset-all-store";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { subscribeProjectCycles } from "@/components/tugways/cards/use-arc-statements";

/** A fresh CHANGESET_ALL frame, so the store's snapshot moves. */
function frame(): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ projects: [] }));
}

afterEach(() => {
  _resetChangesetAllStoreForTest();
});

describe("subscribeProjectCycles", () => {
  it("adopts a store attached after it subscribed, and hears its changes", () => {
    let syncs = 0;
    const release = subscribeProjectCycles(() => {
      syncs += 1;
    });
    expect(syncs).toBe(0);

    const channel = new TestFrameChannel();
    const store = attachChangesetAllStore(channel as unknown as TugConnection);
    expect(syncs).toBe(1);

    const before = syncs;
    channel.dispatchFrame(FeedId.CHANGESET_ALL, frame());
    expect(store.getSnapshot().projects).toEqual([]);
    expect(syncs).toBeGreaterThan(before);

    release();
    const after = syncs;
    channel.dispatchFrame(FeedId.CHANGESET_ALL, frame());
    expect(syncs).toBe(after);
  });

  it("released before the store arrives, it never subscribes", () => {
    let syncs = 0;
    const release = subscribeProjectCycles(() => {
      syncs += 1;
    });
    release();
    const channel = new TestFrameChannel();
    attachChangesetAllStore(channel as unknown as TugConnection);
    channel.dispatchFrame(FeedId.CHANGESET_ALL, frame());
    expect(syncs).toBe(0);
  });

  it("subscribes at once to a store already attached", () => {
    const channel = new TestFrameChannel();
    attachChangesetAllStore(channel as unknown as TugConnection);
    let syncs = 0;
    const release = subscribeProjectCycles(() => {
      syncs += 1;
    });
    channel.dispatchFrame(FeedId.CHANGESET_ALL, frame());
    expect(syncs).toBeGreaterThan(0);
    release();
  });
});
