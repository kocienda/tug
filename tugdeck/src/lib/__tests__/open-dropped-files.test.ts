/**
 * The choices a drop of files on open canvas makes before any card moves:
 * which paths open, where each goes, and which open card counts as already
 * holding a path.
 */

import { describe, expect, test } from "bun:test";
import type { DeckState } from "@/layout-tree";
import {
  DROP_OPEN_LIMIT,
  seatIndexAt,
  droppedPathsToOpen,
  heldToActiveDeck,
} from "../open-dropped-files";

function deckOf(...cardIds: string[]): DeckState {
  return { cards: cardIds.map((id) => ({ id })) } as unknown as DeckState;
}

describe("droppedPathsToOpen", () => {
  test("keeps drop order", () => {
    expect(droppedPathsToOpen(["/b.md", "/a.png", "/c.txt"])).toEqual(["/b.md", "/a.png", "/c.txt"]);
  });

  test("opens no more than the limit and leaves the rest", () => {
    const paths = Array.from({ length: 8 }, (_, i) => `/f${i}.md`);
    expect(DROP_OPEN_LIMIT).toBe(5);
    expect(droppedPathsToOpen(paths)).toEqual(["/f0.md", "/f1.md", "/f2.md", "/f3.md", "/f4.md"]);
  });

  test("a path dropped twice opens once, at its first place", () => {
    expect(droppedPathsToOpen(["/a.md", "/b.md", "/a.md"])).toEqual(["/a.md", "/b.md"]);
  });

  test("the limit counts distinct paths", () => {
    const paths = ["/a.md", "/a.md", "/b.md", "/c.md", "/d.md", "/e.md", "/f.md"];
    expect(droppedPathsToOpen(paths)).toEqual(["/a.md", "/b.md", "/c.md", "/d.md", "/e.md"]);
  });
});

describe("seatIndexAt", () => {
  test("a card from another slot takes the gap as its index", () => {
    expect(seatIndexAt(["x", "y"], "z", 1)).toBe(1);
    expect(seatIndexAt([], "z", 0)).toBe(0);
  });

  test("a card dropped on the gap just after itself stays where it stands", () => {
    // Members [x, y]; the gap between them is 1. Among the others ([y]), x
    // keeps its place at 0 rather than hopping past y.
    expect(seatIndexAt(["x", "y"], "x", 1)).toBe(0);
  });

  test("a card moving later in its own slot is one fewer along", () => {
    // Members [x, y, z]; the gap after z is 3, which among [y, z] is the end.
    expect(seatIndexAt(["x", "y", "z"], "x", 3)).toBe(2);
  });

  test("a card moving earlier in its own slot takes the gap as its index", () => {
    expect(seatIndexAt(["x", "y", "z"], "z", 0)).toBe(0);
    expect(seatIndexAt(["x", "y", "z"], "z", 1)).toBe(1);
  });
});

describe("heldToActiveDeck", () => {
  test("a hit in the active deck stands", () => {
    expect(heldToActiveDeck("card-a", deckOf("card-a", "card-b"))).toBe("card-a");
  });

  test("a hit only in a parked workspace does not", () => {
    expect(heldToActiveDeck("card-parked", deckOf("card-a"))).toBeNull();
  });

  test("no hit is no holder", () => {
    expect(heldToActiveDeck(null, deckOf("card-a"))).toBeNull();
    expect(heldToActiveDeck(undefined, deckOf("card-a"))).toBeNull();
  });
});
