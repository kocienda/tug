/**
 * body-kept.test.ts — which cards are kept awake, and when the shell tells
 * the host.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { installBodyKept, keptCardIds, KEPT_PHASE_KEYS, sessionCardIdsOf, setKeptOverride, setUnkeptOverride, type KeptDeck } from "../body-kept";

const KEPT = [
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "compacting",
  "waking",
  "interrupting",
  "awaiting_approval",
  "wheel",
];

afterEach(() => {
  setKeptOverride(null);
  setUnkeptOverride(null);
});

describe("keptCardIds", () => {
  test("every live-turn key keeps a card, waiting on the user included", () => {
    for (const key of KEPT) {
      expect(keptCardIds(["c1"], () => key), key).toEqual(["c1"]);
    }
    expect([...KEPT_PHASE_KEYS].sort()).toEqual([...KEPT].sort());
  });

  test("a resting key, a catch-up or a restore keeps nothing", () => {
    for (const key of ["idle", "done", "ready", "replaying", "restoring", "error"]) {
      expect(keptCardIds(["c1"], () => key), key).toEqual([]);
    }
  });

  test("the set is sorted and holds each card once", () => {
    const phases: Record<string, string> = { c3: "streaming", c1: "tool_work", c2: "idle" };
    expect(keptCardIds(["c3", "c1", "c2", "c3"], (id) => phases[id] ?? "idle")).toEqual(["c1", "c3"]);
  });
});

/** A watcher over hand-set phases, with every post recorded. */
function rig(cardIds: string[], phases: Record<string, string>) {
  const posts: string[][] = [];
  let listener: (() => void) | null = null;
  const release = installBodyKept({
    sessionCardIds: () => cardIds,
    phaseOf: (id) => phases[id] ?? "idle",
    subscribe: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    post: (ids) => posts.push(ids),
  });
  return { posts, move: () => listener?.(), release, listening: () => listener !== null };
}

describe("installBodyKept", () => {
  test("posts the set once at install, even when it is empty", () => {
    const { posts, release } = rig(["c1"], {});
    expect(posts).toEqual([[]]);
    release();
  });

  test("posts again only when the set changes", () => {
    const phases: Record<string, string> = { c1: "idle", c2: "idle" };
    const { posts, move, release } = rig(["c1", "c2"], phases);
    move();
    expect(posts.length).toBe(1);
    phases.c2 = "streaming";
    move();
    phases.c2 = "tool_work";
    move();
    expect(posts).toEqual([[], ["c2"]]);
    phases.c2 = "idle";
    move();
    expect(posts).toEqual([[], ["c2"], []]);
    release();
  });

  test("the override is unioned in and posts at once; null takes it back out", () => {
    const { posts, release } = rig(["c1", "c2"], { c2: "streaming" });
    setKeptOverride(["c9", "c2"]);
    expect(posts[posts.length - 1]).toEqual(["c2", "c9"]);
    setKeptOverride(null);
    expect(posts[posts.length - 1]).toEqual(["c2"]);
    release();
  });

  test("a held card is never posted, whatever its phase; all holds every card; null lets go", () => {
    const { posts, release } = rig(["c1", "c2"], { c1: "streaming", c2: "tool_work" });
    setUnkeptOverride(["c1"]);
    expect(posts[posts.length - 1]).toEqual(["c2"]);
    setUnkeptOverride("all");
    expect(posts[posts.length - 1]).toEqual([]);
    setUnkeptOverride(null);
    expect(posts[posts.length - 1]).toEqual(["c1", "c2"]);
    release();
  });

  test("the release lets go of the sources and the override", () => {
    const { posts, release, listening } = rig(["c1"], {});
    release();
    expect(listening()).toBe(false);
    setKeptOverride(["c1"]);
    expect(posts).toEqual([[]]);
  });
});

describe("keepAll (Settings → Performance → Keep hidden cards live)", () => {
  test("is posted beside the set, off when the source is absent, and a change alone posts again", () => {
    const posts: { cardIds: string[]; keepAll: boolean }[] = [];
    let keepAll = false;
    let listener: (() => void) | null = null;
    const release = installBodyKept({
      sessionCardIds: () => ["c1"],
      phaseOf: () => "idle",
      keepAll: () => keepAll,
      subscribe: (l) => {
        listener = l;
        return () => {
          listener = null;
        };
      },
      post: (cardIds, all) => posts.push({ cardIds, keepAll: all }),
    });
    const move = () => listener?.();
    expect(posts).toEqual([{ cardIds: [], keepAll: false }]);
    keepAll = true;
    move();
    move();
    expect(posts).toEqual([
      { cardIds: [], keepAll: false },
      { cardIds: [], keepAll: true },
    ]);
    keepAll = false;
    move();
    expect(posts[posts.length - 1]).toEqual({ cardIds: [], keepAll: false });
    release();

    const bare: boolean[] = [];
    const releaseBare = installBodyKept({
      sessionCardIds: () => [],
      phaseOf: () => "idle",
      subscribe: () => () => {},
      post: (_ids, all) => bare.push(all),
    });
    expect(bare).toEqual([false]);
    releaseBare();
  });
});

describe("sessionCardIdsOf", () => {
  test("reads Session cards of every workspace, parked ones included", () => {
    const decks: Record<string, { id: string; componentId: string }[]> = {
      s1: [
        { id: "a", componentId: "session" },
        { id: "t", componentId: "text" },
      ],
      s2: [{ id: "b", componentId: "session" }],
    };
    const deck: KeptDeck = {
      getSpacesSnapshot: () => ({ spaces: [{ id: "s1" }, { id: "s2" }, { id: "s3" }] }),
      getSpaceDeck: (id) => (decks[id] ? { cards: decks[id] } : null),
      subscribeSpaces: () => () => {},
      subscribe: () => () => {},
    };
    expect(sessionCardIdsOf(deck, "session")).toEqual(["a", "b"]);
  });
});
