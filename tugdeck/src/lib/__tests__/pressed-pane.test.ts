/**
 * pressedPaneOf — the shell's judgement of a chrome verb from a card's page:
 * the pane it acts on, or the one reason it is refused.
 */

import { describe, expect, test } from "bun:test";
import type { DeckState } from "../../layout-tree";
import { pressedPaneOf } from "../pane-verbs";

const state = {
  panes: [
    { id: "pane-a", cardIds: ["card-1", "card-2"] },
    { id: "pane-b", cardIds: ["card-3"] },
  ],
} as unknown as DeckState;

const shown = (): boolean => true;
const parked = (): boolean => false;

describe("pressedPaneOf", () => {
  test("a shown sender's own pane is the answer", () => {
    expect(pressedPaneOf(state, "card-2", shown)).toEqual({ paneId: "pane-a" });
    expect(pressedPaneOf(state, "card-1", shown, "card-2")).toEqual({ paneId: "pane-a" });
  });

  test("a sender the shell holds no body for is unknown-sender", () => {
    expect(pressedPaneOf(state, null, shown)).toEqual({ refused: "unknown-sender" });
  });

  test("a sender on a workspace the shell counts as parked is not-shown", () => {
    expect(pressedPaneOf(state, "card-1", parked)).toEqual({ refused: "not-shown" });
  });

  test("a sender no pane holds, or a target of another pane, is no-pane", () => {
    expect(pressedPaneOf(state, "card-9", shown)).toEqual({ refused: "no-pane" });
    expect(pressedPaneOf(state, "card-1", shown, "card-3")).toEqual({ refused: "no-pane" });
  });

  test("the first check that fails names the reason", () => {
    expect(pressedPaneOf(state, "card-9", parked)).toEqual({ refused: "not-shown" });
  });
});
