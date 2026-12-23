/**
 * What a card's figures need of it, on the deck: committed once per change,
 * taken away whole, written on the parked record of a card whose workspace is
 * hidden, and never saved.
 *
 * Read over a real `DeckManager` mounted into a jsdom container.
 *
 * @covers tugdeck/src/deck-manager.ts
 * @covers tugdeck/src/serialization.ts
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { DeckManager } from "../deck-manager";
import type { DeckState } from "../layout-tree";
import { serialize } from "../serialization";
import { installJsdom, mountDeck, unmountDeck, type JsdomSubstrate } from "./jsdom-deck";

const DECK: DeckState = {
  cards: [{ id: "card-1", componentId: "hello", title: "card-1", closable: true }],
  panes: [
    {
      id: "pane-1",
      position: { x: 20, y: 20 },
      size: { width: 600, height: 400 },
      cardIds: ["card-1"],
      activeCardId: "card-1",
      title: "",
      acceptsFamilies: ["standard"],
    },
  ],
  activePaneId: "pane-1",
  imposition: { sidebars: {} },
  hasFocus: true,
};

let substrate: JsdomSubstrate;
let manager: DeckManager;

beforeEach(async () => {
  substrate = installJsdom();
  manager = await mountDeck(substrate, DECK);
});

afterEach(async () => {
  await unmountDeck(substrate, manager);
});

describe("setCardFigureWidth", () => {
  test("a width said again commits nothing, and null takes it away", () => {
    let commits = 0;
    const stop = manager.subscribeSync(() => {
      commits += 1;
    }, "card-figure-width-test");
    manager.setCardFigureWidth("card-1", 1040);
    manager.setCardFigureWidth("card-1", 1040);
    expect(commits).toBe(1);
    expect(manager.getSnapshot().cards[0].figureWidth).toBe(1040);
    manager.setCardFigureWidth("card-1", null);
    manager.setCardFigureWidth("nobody", 900);
    stop();
    expect(commits).toBe(2);
    expect("figureWidth" in manager.getSnapshot().cards[0]).toBe(false);
  });

  test("a parked card's width lands on its workspace's record", () => {
    const one = manager.getSpacesSnapshot().activeSpaceId;
    manager.createSpace("Two");
    manager.setCardFigureWidth("card-1", 1040);
    expect(manager.getSpaceDeck(one)?.cards[0].figureWidth).toBe(1040);
  });

  test("a saved deck does not carry it", () => {
    manager.setCardFigureWidth("card-1", 1040);
    const saved = JSON.stringify(
      serialize({ activeSpaceId: "s", spaces: [{ id: "s", name: "Main", deck: manager.getSnapshot() }] }),
    );
    expect(saved).toContain("card-1");
    expect(saved).not.toContain("figureWidth");
  });
});
