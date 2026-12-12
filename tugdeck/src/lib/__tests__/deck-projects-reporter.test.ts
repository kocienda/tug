/**
 * The project report's derivation: which cards the deck holds across every
 * workspace, and which projects those cards name.
 */

import { describe, expect, test } from "bun:test";

import type { DeckState } from "../../layout-tree";
import type { SpacesSnapshot } from "../../spaces";
import {
  deckCardIds,
  deckProjectDirs,
  type DeckCensusView,
} from "../deck-projects-reporter";

function deckOf(...ids: string[]): DeckState {
  return {
    cards: ids.map((id) => ({ id, componentId: "session", title: id })),
    panes: [],
  } as unknown as DeckState;
}

function viewOf(
  active: DeckState,
  activeSpaceId: string,
  parked: Record<string, DeckState | null>,
): DeckCensusView {
  const spaces = [activeSpaceId, ...Object.keys(parked)].map((id) => ({
    id,
    name: id,
  }));
  return {
    getSnapshot: () => active,
    getSpacesSnapshot: () =>
      ({
        spaces,
        activeSpaceId,
        mountedSpaceIds: [],
        mountedDecks: new Map(),
      }) as SpacesSnapshot,
    getSpaceDeck: (id: string) => parked[id] ?? null,
  };
}

describe("deckCardIds", () => {
  test("reads the active deck and every parked workspace's deck", () => {
    const view = viewOf(deckOf("a", "b"), "s1", {
      s2: deckOf("c"),
      s3: deckOf("d", "e"),
    });
    expect(deckCardIds(view)).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("reads the active workspace from its live deck, never its saved one", () => {
    const view = viewOf(deckOf("live"), "s1", {});
    // A saved deck for the active id would be stale; it is never asked for.
    const asked: string[] = [];
    const counting: DeckCensusView = {
      ...view,
      getSpaceDeck: (id) => {
        asked.push(id);
        return deckOf("stale");
      },
    };
    expect(deckCardIds(counting)).toEqual(["live"]);
    expect(asked).toEqual([]);
  });

  test("names a card once however many decks hold it, and skips a missing deck", () => {
    const view = viewOf(deckOf("a"), "s1", { s2: deckOf("a", "b"), s3: null });
    expect(deckCardIds(view)).toEqual(["a", "b"]);
  });
});

describe("deckProjectDirs", () => {
  test("is the sorted set of absolute projects the cards name", () => {
    const projects: Record<string, string | null> = {
      a: "/work/tug",
      b: "/work/buckaroo",
      c: "/work/tug",
      d: null,
      e: "relative/dir",
      f: "",
    };
    expect(
      deckProjectDirs(Object.keys(projects), (id) => projects[id] ?? null),
    ).toEqual(["/work/buckaroo", "/work/tug"]);
  });

  test("is empty when no card names a project", () => {
    expect(deckProjectDirs(["a", "b"], () => null)).toEqual([]);
  });
});
