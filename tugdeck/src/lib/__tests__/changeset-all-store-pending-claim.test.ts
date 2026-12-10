/**
 * ChangesetAllStore — a claim is drawn the moment it is sent.
 *
 * The server moves claimed rows only when its next whole recompose lands, so
 * the store draws each pending claim over the feed's snapshot: the paths leave
 * the unattributed and orphaned buckets and join the claimant's entry at once.
 * A refusal takes the drawing down; an ok leaves it standing until the frame
 * that recompose sends, which is then the truth whatever it says.
 *
 * Drives the real store and verb store through a fake `TugConnection`.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";

import {
  attachChangesetAllStore,
  applyPendingClaims,
  _resetChangesetAllStoreForTest,
  type ChangesetAllStore,
} from "@/lib/changeset-all-store";
import {
  attachChangesetVerbStore,
  _resetChangesetVerbStoreForTest,
} from "@/lib/changeset-verb-store";
import type {
  SessionChangesetEntry,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import { FeedId } from "@/protocol";
import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";

const DATA = golden as WorkspacesChangesetSnapshot;
const SESSION = "sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901";
const WORKSPACE = "a1b2c3d4e5f60718";
const CLAIMED = ["docs/scratch.md", "docs/orphan.md"];

let store: ChangesetAllStore;
let emit: (feed: number, body: unknown) => void;

beforeEach(() => {
  const handlers = new Map<number, ((payload: Uint8Array) => void)[]>();
  const conn = {
    onFrame: (feed: number, cb: (payload: Uint8Array) => void) => {
      handlers.set(feed, [...(handlers.get(feed) ?? []), cb]);
      return () => {};
    },
    sendControlFrame: () => {},
  } as never;
  emit = (feed, body) => {
    const payload = new TextEncoder().encode(JSON.stringify(body));
    for (const handler of handlers.get(feed) ?? []) handler(payload);
  };
  store = attachChangesetAllStore(conn);
  attachChangesetVerbStore(conn);
  emit(FeedId.CHANGESET_ALL, DATA);
});

afterEach(() => {
  _resetChangesetVerbStoreForTest();
  _resetChangesetAllStoreForTest();
});

function project(data: WorkspacesChangesetSnapshot) {
  const found = data.projects.find((p) => p.workspace_key === WORKSPACE);
  if (found === undefined) throw new Error("no project");
  return found;
}

function entryPaths(data: WorkspacesChangesetSnapshot): string[] {
  const entry = project(data).changesets.find(
    (c) => c.kind === "session" && c.owner_id === SESSION,
  ) as SessionChangesetEntry;
  return entry.files.map((f) => f.path);
}

function claimable(data: WorkspacesChangesetSnapshot): string[] {
  const p = project(data);
  return [...p.unattributed.map((f) => f.path), ...(p.orphaned ?? []).map((f) => f.path)];
}

/** The frame the server's recompose sends once the claim has landed. */
function landedFrame(): WorkspacesChangesetSnapshot {
  const data = structuredClone(DATA);
  const p = project(data);
  const entry = p.changesets.find(
    (c) => c.kind === "session" && c.owner_id === SESSION,
  ) as SessionChangesetEntry;
  for (const path of CLAIMED) {
    entry.files.push({
      path,
      git_status: "??",
      op: "claimed",
      origin: "claim",
      shared: false,
      last_touched: 1,
    });
  }
  p.unattributed = p.unattributed.filter((f) => !CLAIMED.includes(f.path));
  p.orphaned = (p.orphaned ?? []).filter((f) => !CLAIMED.includes(f.path));
  return data;
}

const reply = (body: Record<string, unknown>): void => emit(FeedId.CONTROL, body);

describe("a claim drawn ahead of the feed", () => {
  it("moves the rows into the claimant's entry the moment it is sent", () => {
    expect(claimable(store.getSnapshot())).toEqual(CLAIMED);

    store.claimPending(WORKSPACE, SESSION, CLAIMED);

    expect(claimable(store.getSnapshot())).toEqual([]);
    expect(entryPaths(store.getSnapshot())).toEqual(expect.arrayContaining(CLAIMED));
    // The feed's own truth is untouched.
    expect(claimable(store.getFeedSnapshot())).toEqual(CLAIMED);
    expect(store.hasPendingClaim(WORKSPACE)).toBe(true);
  });

  it("puts the rows back when the server refuses the claim", () => {
    store.claimPending(WORKSPACE, SESSION, CLAIMED);

    reply({ action: "changeset_claim_err", project_dir: WORKSPACE, detail: "refused" });

    expect(claimable(store.getSnapshot())).toEqual(CLAIMED);
    expect(store.hasPendingClaim(WORKSPACE)).toBe(false);
  });

  it("puts the rows back when the claim took nothing", () => {
    store.claimPending(WORKSPACE, SESSION, CLAIMED);

    reply({ action: "changeset_claim_ok", project_dir: WORKSPACE, claimed: 0 });

    expect(claimable(store.getSnapshot())).toEqual(CLAIMED);
  });

  it("holds the drawing through a stale frame, and yields to the frame after the ok", () => {
    store.claimPending(WORKSPACE, SESSION, CLAIMED);

    // A recompose already in flight when the claim went out still lists them.
    emit(FeedId.CHANGESET_ALL, structuredClone(DATA));
    expect(claimable(store.getSnapshot())).toEqual([]);

    reply({ action: "changeset_claim_ok", project_dir: WORKSPACE, claimed: 2 });
    expect(claimable(store.getSnapshot())).toEqual([]);

    emit(FeedId.CHANGESET_ALL, landedFrame());
    expect(store.hasPendingClaim(WORKSPACE)).toBe(false);
    expect(store.getSnapshot()).toBe(store.getFeedSnapshot());
    expect(entryPaths(store.getSnapshot())).toEqual(expect.arrayContaining(CLAIMED));
  });

  it("drops a path from the drawing once a frame has moved it", () => {
    store.claimPending(WORKSPACE, SESSION, CLAIMED);

    emit(FeedId.CHANGESET_ALL, landedFrame());

    expect(store.hasPendingClaim(WORKSPACE)).toBe(false);
  });
});

describe("applyPendingClaims", () => {
  it("returns the feed's snapshot itself when nothing is pending", () => {
    expect(applyPendingClaims(DATA, [])).toBe(DATA);
  });

  it("draws nothing for a claimant with no entry to move the files into", () => {
    const pending = [
      { workspaceKey: WORKSPACE, ownerId: "sess-nobody", paths: CLAIMED, replied: false, at: 1 },
    ];
    expect(applyPendingClaims(DATA, pending, () => null)).toBe(DATA);
  });

  it("finds a rotated claimant's entry by its line", () => {
    const data = structuredClone(DATA);
    const entry = project(data).changesets.find(
      (c) => c.kind === "session" && c.owner_id === SESSION,
    ) as SessionChangesetEntry;
    entry.line_id = "line-1";
    const pending = [
      { workspaceKey: WORKSPACE, ownerId: "sess-old-segment", paths: CLAIMED, replied: false, at: 1 },
    ];

    const drawn = applyPendingClaims(data, pending, (id) =>
      id === "sess-old-segment" ? "line-1" : null,
    );

    expect(claimable(drawn)).toEqual([]);
    expect(entryPaths(drawn)).toEqual(expect.arrayContaining(CLAIMED));
  });
});
