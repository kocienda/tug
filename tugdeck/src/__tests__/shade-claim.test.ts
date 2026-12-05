/**
 * A raised shade's claim on its card's member: a click that opens a folded
 * card for a shade lands the unfold and the claim in one commit, a claim
 * repeated costs nothing, a lowered shade's drop gives the record back, and
 * a drop for a card whose workspace was parked lands on the parked record.
 *
 * Read over a real `DeckManager` mounted into a jsdom container.
 *
 * @covers tugdeck/src/deck-manager.ts
 * @covers tugdeck/src/action-dispatch.ts
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { DeckManager } from "../deck-manager";
import type { DeckState } from "../layout-tree";
import { installJsdom, mountDeck, unmountDeck, type JsdomSubstrate } from "./jsdom-deck";

/** Two cards in one split slot, the top one folded. */
function splitSlotDeck(): DeckState {
  const pane = (id: string, cardId: string, y: number, folded: boolean) => ({
    id,
    position: { x: 20, y },
    size: { width: 600, height: 400 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["standard"],
    slot: 0,
    ...(folded ? { folded: true as const } : {}),
  });
  return {
    cards: [
      { id: "card-1", componentId: "hello", title: "card-1", closable: true },
      { id: "card-2", componentId: "hello", title: "card-2", closable: true },
    ],
    panes: [pane("pane-1", "card-1", 20, true), pane("pane-2", "card-2", 440, false)],
    activePaneId: "pane-2",
    imposition: { sidebars: {} },
    hasFocus: true,
  };
}

let substrate: JsdomSubstrate;
let manager: DeckManager;

beforeEach(async () => {
  substrate = installJsdom();
  manager = await mountDeck(substrate, splitSlotDeck());
});

afterEach(async () => {
  await unmountDeck(substrate, manager);
});

function notifies(): { count: () => number; stop: () => void } {
  let n = 0;
  // The synchronous subscribers are told at the commit itself, which is what
  // a settle arms from, so they count commits rather than deferred renders.
  const stop = manager.subscribeSync(() => {
    n += 1;
  }, "shade-claim-test");
  return { count: () => n, stop };
}

describe("a shade's claim on its member", () => {
  test("the unfold made for a shade and its claim land in one commit", () => {
    const seen = notifies();
    manager.unfoldCardForShade("card-1", 700);
    seen.stop();
    expect(seen.count()).toBe(1);
    const state = manager.getSnapshot();
    expect(state.panes.find((p) => p.id === "pane-1")?.folded).toBeUndefined();
    expect(state.shadeReservations).toEqual({ "pane-1": 700 });
  });

  test("a claim re-reported at the same height commits nothing", () => {
    manager.setShadeReservation("pane-2", 640);
    const seen = notifies();
    manager.setShadeReservation("pane-2", 640);
    seen.stop();
    expect(seen.count()).toBe(0);
  });

  test("a report supersedes the bid, and the drop takes the record away", () => {
    manager.setShadeReservation("pane-2", 640);
    manager.setShadeReservation("pane-2", 580);
    expect(manager.getSnapshot().shadeReservations).toEqual({ "pane-2": 580 });
    manager.setShadeReservation("pane-2", null);
    expect("shadeReservations" in manager.getSnapshot()).toBe(false);
  });

  test("a drop for a card whose workspace was parked lands on the parked record", () => {
    manager.setShadeReservation("pane-2", 640);
    const one = manager.getSpacesSnapshot().activeSpaceId;
    manager.createSpace("Two");
    expect(manager.getSpaceDeck(one)?.shadeReservations).toEqual({ "pane-2": 640 });
    manager.setShadeReservation("pane-2", null);
    const parked = manager.getSpaceDeck(one);
    expect(parked !== null && "shadeReservations" in parked).toBe(false);
  });
});
