/**
 * answerClosePane — the shell's reply to a card page's ×: `closing`,
 * `asking`, or `refused` with a reason, and a close from a card the shell
 * counts as parked carried out on the card's workspace.
 *
 * The shell is a small deck over plain data: two workspaces, each a list of
 * panes, one of them on screen. Closing a pane removes it from the deck on
 * screen, and activating a workspace swaps which one that is, so each test
 * reads the deck it ends with rather than counting calls.
 */

import { describe, expect, test } from "bun:test";
import type { DeckState } from "../../layout-tree";
import { answerClosePane, type ClosePaneShell } from "../close-pane-press";

interface Pane {
  id: string;
  cardIds: string[];
}

interface Deck {
  active: string;
  spaces: Record<string, Pane[]>;
  held: Set<string>;
  refused: string[];
  dirty: Set<string>;
  walkAnswer: "close" | "cancel";
}

function deckOf(spaces: Record<string, Pane[]>, active: string): Deck {
  return { active, spaces, held: new Set(), refused: [], dirty: new Set(), walkAnswer: "close" };
}

function shellOf(deck: Deck, counted: { active: string } = deck): ClosePaneShell {
  const spaceOf = (cardId: string): string | null =>
    Object.keys(deck.spaces).find((s) => deck.spaces[s].some((p) => p.cardIds.includes(cardId))) ?? null;
  return {
    state: () => ({ panes: deck.spaces[deck.active] }) as unknown as DeckState,
    // The shell's idea of the shown workspace, which may trail the screen.
    layerShown: (cardId) => spaceOf(cardId) === counted.active,
    spaceOf,
    activateSpace: (spaceId) => {
      deck.active = spaceId;
      counted.active = spaceId;
    },
    isHeld: (cardId) => deck.held.has(cardId),
    refuseHold: (cardId) => {
      deck.refused.push(cardId);
    },
    guardWalk: (cardIds) =>
      cardIds.some((id) => deck.dirty.has(id)) ? () => Promise.resolve(deck.walkAnswer) : null,
    closePane: (paneId) => {
      deck.spaces[deck.active] = deck.spaces[deck.active].filter((p) => p.id !== paneId);
    },
    log: () => {},
  };
}

const paneIds = (deck: Deck, space: string): string[] => deck.spaces[space].map((p) => p.id);

describe("answerClosePane", () => {
  test("a clean pane on the shown workspace answers closing and goes at once", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1", "c2"] }, { id: "p2", cardIds: ["c3"] }] }, "one");
    expect(answerClosePane(shellOf(deck), "c1")).toEqual({ outcome: "closing" });
    expect(paneIds(deck, "one")).toEqual(["p2"]);
  });

  test("another tab's hold answers asking, speaks the hold, and leaves the pane", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1", "c2"] }] }, "one");
    deck.held.add("c2");
    expect(answerClosePane(shellOf(deck), "c1")).toEqual({ outcome: "asking" });
    expect(deck.refused).toEqual(["c2"]);
    expect(paneIds(deck, "one")).toEqual(["p1"]);
  });

  test("another tab's guard answers asking, and the pane goes when the walk says close", async () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1", "c2"] }] }, "one");
    deck.dirty.add("c2");
    expect(answerClosePane(shellOf(deck), "c1")).toEqual({ outcome: "asking" });
    expect(paneIds(deck, "one")).toEqual(["p1"]);
    await Promise.resolve();
    expect(paneIds(deck, "one")).toEqual([]);
  });

  test("a guard walk the person cancels leaves the pane", async () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1", "c2"] }] }, "one");
    deck.dirty.add("c2");
    deck.walkAnswer = "cancel";
    expect(answerClosePane(shellOf(deck), "c1")).toEqual({ outcome: "asking" });
    await Promise.resolve();
    expect(paneIds(deck, "one")).toEqual(["p1"]);
  });

  test("the sender's own guard is the page's, not the shell's to ask", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1"] }] }, "one");
    deck.dirty.add("c1");
    deck.held.add("c1");
    expect(answerClosePane(shellOf(deck), "c1")).toEqual({ outcome: "closing" });
  });

  test("a sender the shell holds no body for is refused unknown-sender", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1"] }] }, "one");
    expect(answerClosePane(shellOf(deck), null)).toEqual({ outcome: "refused", reason: "unknown-sender" });
    expect(paneIds(deck, "one")).toEqual(["p1"]);
  });

  test("a sender no pane holds is refused no-pane", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1"] }] }, "one");
    expect(answerClosePane(shellOf(deck), "c9")).toEqual({ outcome: "refused", reason: "no-pane" });
  });

  test("a card the shell counts as parked is closed on its own workspace", () => {
    // The screen shows workspace two; the shell still counts one as shown.
    const deck = deckOf(
      { one: [{ id: "p1", cardIds: ["c1"] }], two: [{ id: "p2", cardIds: ["c2"] }, { id: "p3", cardIds: ["c3"] }] },
      "one",
    );
    expect(answerClosePane(shellOf(deck), "c2")).toEqual({ outcome: "closing" });
    expect(deck.active).toBe("two");
    expect(paneIds(deck, "two")).toEqual(["p3"]);
    expect(paneIds(deck, "one")).toEqual(["p1"]);
  });

  test("a parked close still asks another tab's guard first", () => {
    const deck = deckOf({ one: [{ id: "p1", cardIds: ["c1"] }], two: [{ id: "p2", cardIds: ["c2", "c3"] }] }, "one");
    deck.dirty.add("c3");
    expect(answerClosePane(shellOf(deck), "c2")).toEqual({ outcome: "asking" });
    expect(deck.active).toBe("two");
    expect(paneIds(deck, "two")).toEqual(["p2"]);
  });
});
