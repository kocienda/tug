/**
 * Which full-size Cycles & Arcs card answers Show in Card and Open in Card.
 */

import { describe, expect, test } from "bun:test";

import { cardIdentityElsewhere } from "../card-identity";
import { findCardOnCycle, lastUsedCyclesCard } from "../open-cycles-in-card";

const cycle = (id: string) => ({ id, name: `Cycle ${id}`, dir: "/work" });

function deck(cards: Array<{ id: string; componentId: string; content?: unknown }>) {
  return {
    getSnapshot: () => ({ cards: cards.map(({ id, componentId }) => ({ id, componentId })) }) as never,
    getCardState: (cardId: string) => {
      const card = cards.find((c) => c.id === cardId);
      return card?.content === undefined ? undefined : ({ content: card.content } as never);
    },
  };
}

describe("the card used last", () => {
  const store = deck([
    { id: "S", componentId: "session" },
    { id: "C1", componentId: "cycles" },
    { id: "rail", componentId: "dashes" },
    { id: "C2", componentId: "cycles" },
  ]);

  test("is the one activated most recently, past the cards of other kinds and the closed ones", () => {
    expect(lastUsedCyclesCard(store, ["rail", "S", "closed", "C1", "C2"])).toBe("C1");
  });

  test("is the last on the deck when none has been activated, and none when there is none", () => {
    expect(lastUsedCyclesCard(store, ["S"])).toBe("C2");
    expect(lastUsedCyclesCard(deck([{ id: "S", componentId: "session" }]), ["S"])).toBeNull();
  });
});

describe("a card on one cycle", () => {
  test("holds that cycle by name and no other", () => {
    const store = deck([
      { id: "all", componentId: "cycles", content: { scope: { all: true, held: [cycle("a")] } } },
      { id: "two", componentId: "cycles", content: { scope: { all: false, held: [cycle("a"), cycle("b")] } } },
      { id: "new", componentId: "cycles" },
      { id: "other", componentId: "dashes", content: { scope: { all: false, held: [cycle("a")] } } },
      { id: "one", componentId: "cycles", content: { scope: { all: false, held: [cycle("a")] } } },
    ]);
    expect(findCardOnCycle(store, "a")).toBe("one");
    expect(findCardOnCycle(store, "b")).toBeNull();
  });

  test("is read from what a mounted card's page publishes, over the bag it was opened with", () => {
    const store = deck([
      { id: "moved", componentId: "cycles", content: { scope: { all: false, held: [cycle("a")] } } },
      { id: "widened", componentId: "cycles", content: { scope: { all: false, held: [cycle("c")] } } },
    ]);
    cardIdentityElsewhere.set("moved", { title: "Cycle b", onCycle: "b" });
    cardIdentityElsewhere.set("widened", { title: "Cycle c, Cycle d", onCycle: null });
    try {
      expect(findCardOnCycle(store, "a")).toBeNull();
      expect(findCardOnCycle(store, "b")).toBe("moved");
      expect(findCardOnCycle(store, "c")).toBeNull();
    } finally {
      cardIdentityElsewhere.set("moved", null);
      cardIdentityElsewhere.set("widened", null);
    }
  });
});
