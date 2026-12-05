import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import {
  aheadHandable,
  aheadOrder,
  cardsToMake,
  installMakeAhead,
  MAKE_AHEAD_QUIET_MS,
  nextAhead,
  pendingAhead,
  switchSettled,
  type AheadFacts,
  type HandableFacts,
} from "../body-make-ahead";
import { bodyCardsStore } from "../body-cards-store";
import type { IDeckManagerStore } from "../../deck-manager-store";

const base: AheadFacts = {
  activeSpaceId: "home",
  spaceOrder: ["home", "a", "b", "c"],
  recency: ["home"],
  mounted: new Set(["home"]),
  cards: [{ cardId: "h1", spaceId: "home", state: "painted" }],
  unhanded: [],
  switching: false,
  kept: new Set(),
};

describe("body-make-ahead", () => {
  test("a pending workspace's cards are made at once, while another page loads", () => {
    const f: AheadFacts = {
      ...base,
      mounted: new Set(["home", "new"]),
      cards: [
        { cardId: "h1", spaceId: "home", state: "creating" },
        { cardId: "n1", spaceId: "new", state: "unmade" },
        { cardId: "n2", spaceId: "new", state: "creating" },
      ],
      unhanded: [{ cardId: "n0", spaceId: "new" }],
    };
    expect(pendingAhead(f, "new")).toEqual({ kind: "make", spaceId: "new", cardIds: ["n0", "n1"] });
    // The ordinary pass, which waits for nothing to be loading, makes nothing.
    expect(nextAhead(f)).toBeNull();
  });

  test("a pending workspace is never in the ordinary pass's order", () => {
    const f: AheadFacts = { ...base, spaceOrder: ["home"], mounted: new Set(["home", "new"]), unhanded: [{ cardId: "n0", spaceId: "new" }] };
    expect(aheadOrder(f)).toEqual([]);
    expect(nextAhead(f)).toBeNull();
  });

  test("nothing is made for no pending workspace, or one with every page asked for", () => {
    expect(pendingAhead(base, undefined)).toBeNull();
    const f: AheadFacts = { ...base, mounted: new Set(["home", "new"]), cards: [...base.cards, { cardId: "n1", spaceId: "new", state: "painted" }] };
    expect(pendingAhead(f, "new")).toBeNull();
  });

  test("parked spaces go the most recently shown first, then the rest in the list's order", () => {
    expect(aheadOrder({ ...base, recency: ["home", "c", "gone"] })).toEqual(["c", "a", "b"]);
  });

  test("nothing is made while a page is loading", () => {
    expect(nextAhead({ ...base, cards: [{ cardId: "h1", spaceId: "home", state: "creating" }] })).toBeNull();
    expect(nextAhead({ ...base, cards: [{ cardId: "h1", spaceId: "home", state: "ready" }] })).toBeNull();
  });

  test("the pass mounts nothing: a parked space not mounted is passed over", () => {
    expect(nextAhead({ ...base, unhanded: [{ cardId: "a0", spaceId: "a" }] })).toBeNull();
  });

  test("a mounted space's unmade cards are made, and never an evicted one", () => {
    const f: AheadFacts = {
      ...base,
      mounted: new Set(["home", "a"]),
      cards: [
        ...base.cards,
        { cardId: "a1", spaceId: "a", state: "unmade" },
        { cardId: "a2", spaceId: "a", state: "evicted" },
        { cardId: "a3", spaceId: "a", state: "painted" },
      ],
    };
    expect(nextAhead(f)).toEqual({ kind: "make", spaceId: "a", cardIds: ["a1"] });
  });

  test("a mounted space's cards not yet handed off are made first", () => {
    const f: AheadFacts = {
      ...base,
      mounted: new Set(["home", "a"]),
      cards: [...base.cards, { cardId: "a1", spaceId: "a", state: "unmade" }],
      unhanded: [{ cardId: "a0", spaceId: "a" }],
    };
    expect(nextAhead(f)).toEqual({ kind: "make", spaceId: "a", cardIds: ["a0", "a1"] });
  });

  test("an evicted card is not made again, and the pass moves on", () => {
    const f: AheadFacts = {
      ...base,
      mounted: new Set(["home", "a"]),
      cards: [...base.cards, { cardId: "a1", spaceId: "a", state: "evicted" }],
      unhanded: [{ cardId: "b0", spaceId: "b" }],
    };
    const g: AheadFacts = { ...f, mounted: new Set(["home", "a", "b"]) };
    expect(nextAhead(g)).toEqual({ kind: "make", spaceId: "b", cardIds: ["b0"] });
  });

  test("with every space made, nothing", () => {
    expect(nextAhead({ ...base, mounted: new Set(["home", "a", "b", "c"]) })).toBeNull();
  });

  test("a switch that has not settled makes nothing ahead", () => {
    const f: AheadFacts = { ...base, mounted: new Set(["home", "a"]), unhanded: [{ cardId: "a0", spaceId: "a" }] };
    expect(nextAhead(f)).toEqual({ kind: "make", spaceId: "a", cardIds: ["a0"] });
    expect(nextAhead({ ...f, switching: true })).toBeNull();
  });

  test("a switch settles once none of the arriving workspace's pages is loading", () => {
    const at = (state: NonNullable<AheadFacts["cards"][number]["state"]>) =>
      switchSettled({ activeSpaceId: "a", cards: [
        { cardId: "a1", spaceId: "a", state },
        { cardId: "a2", spaceId: "a", state: "painted" },
      ] });
    expect(at("creating")).toBe(false);
    expect(at("ready")).toBe(false);
    for (const state of ["painted", "failed", "evicted", "unmade"] as const) expect(at(state)).toBe(true);
  });

  test("a parked workspace's loading page does not hold a switch", () => {
    expect(switchSettled({ activeSpaceId: "a", cards: [
      { cardId: "a1", spaceId: "a", state: "painted" },
      { cardId: "b1", spaceId: "b", state: "creating" },
    ] })).toBe(true);
  });

  test("a space holding a kept card goes before a more recently shown one", () => {
    const f: AheadFacts = {
      ...base,
      recency: ["home", "a"],
      mounted: new Set(["home", "a", "b"]),
      unhanded: [
        { cardId: "a0", spaceId: "a" },
        { cardId: "b0", spaceId: "b" },
      ],
      kept: new Set(["b0"]),
    };
    expect(nextAhead(f)).toEqual({ kind: "make", spaceId: "b", cardIds: ["b0"] });
    expect(aheadOrder(f, (id) => id === "b")).toEqual(["b", "a", "c"]);
  });

  test("within a space, kept cards come first", () => {
    const f = {
      unhanded: [{ cardId: "a0", spaceId: "a" }, { cardId: "a1", spaceId: "a" }],
      cards: [{ cardId: "a2", spaceId: "a", state: "unmade" as const }],
      kept: new Set(["a2", "a1"]),
    };
    expect(cardsToMake(f, "a")).toEqual(["a1", "a2", "a0"]);
  });

  test("a bound Session card is made ahead only when it resumes and is kept or running", () => {
    const session: HandableFacts = { mountKind: false, sessionCard: true, ledgerLoaded: true, row: undefined, kept: false };
    const idle = { resumes: true, alive: false };
    expect(aheadHandable({ ...session, row: idle }), "idle and not running").toBe(false);
    expect(aheadHandable({ ...session, row: idle, kept: true }), "kept").toBe(true);
    expect(aheadHandable({ ...session, row: { resumes: true, alive: true } }), "running").toBe(true);
    expect(aheadHandable({ ...session, row: { resumes: false, alive: false }, kept: true }), "a row that would spawn fresh").toBe(false);
    expect(aheadHandable({ ...session, ledgerLoaded: false, kept: true }), "before the ledger answers").toBe(false);
    expect(aheadHandable({ ...session, sessionCard: false, row: idle, kept: true }), "not a card the shell hands off").toBe(false);
    expect(aheadHandable(session), "unbound, as the shown deck's are").toBe(true);
    expect(aheadHandable({ ...session, mountKind: true, sessionCard: false }), "a mount kind").toBe(true);
  });
});

describe("installMakeAhead", () => {
  const scope = globalThis as { window?: unknown };
  let savedWindow: unknown;

  beforeEach(() => {
    savedWindow = scope.window;
    scope.window = {};
    bodyCardsStore._reset();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    bodyCardsStore._reset();
    scope.window = savedWindow;
  });

  test("a pass that found nothing runs again when a dependency moves and a card is now kept", () => {
    const decks: Record<string, { cards: { id: string; componentId: string }[] }> = {
      home: { cards: [] },
      p: { cards: [{ id: "s1", componentId: "session" }] },
    };
    const deck = {
      getSpacesSnapshot: () => ({ activeSpaceId: "home", spaces: [{ id: "home" }, { id: "p" }], mountedSpaceIds: ["home", "p"] }),
      getSpaceDeck: (spaceId: string) => decks[spaceId] ?? null,
      spaceOf: (cardId: string) => (cardId === "s1" ? "p" : null),
      subscribeSpaces: () => () => {},
    } as unknown as IDeckManagerStore;
    let kept: ReadonlySet<string> = new Set();
    const listeners = new Set<() => void>();
    const handed: string[] = [];
    const ahead = installMakeAhead({
      deck,
      handable: (cardId) => kept.has(cardId),
      handOff: (cardId) => {
        handed.push(cardId);
      },
      release: () => {},
      kept: () => kept,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    try {
      jest.advanceTimersByTime(MAKE_AHEAD_QUIET_MS + 1);
      expect(handed, "nothing kept: nothing made").toEqual([]);
      kept = new Set(["s1"]);
      for (const listener of listeners) listener();
      jest.advanceTimersByTime(MAKE_AHEAD_QUIET_MS + 1);
      expect(handed, "kept: made on the next quiet moment").toEqual(["s1"]);
    } finally {
      ahead.release();
    }
    expect(listeners.size, "its subscription is released").toBe(0);
  });
});
