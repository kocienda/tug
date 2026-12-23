/**
 * The column a card's page draws by across a bullseye: the shell's word while
 * it stands, kept on the way out until the pane has narrowed to it, and the
 * share of the pane's width over it on each side.
 *
 * @covers tugdeck/src/body/bullseye-column.ts
 */

import { describe, expect, test } from "bun:test";

import { bullseyeColumnHeld, bullseyeSlack } from "../bullseye-column";

describe("bullseyeColumnHeld", () => {
  test("the shell's word is the column, whatever the pane's width", () => {
    expect(bullseyeColumnHeld(800, null, 800, null)).toBe(800);
    expect(bullseyeColumnHeld(1000, 800, 1230, null)).toBe(1000);
  });

  test("a column no longer told is kept while the pane is still wider than it", () => {
    expect(bullseyeColumnHeld(null, 800, 1230, null)).toBe(800);
  });

  test("it is let go once the pane is no wider, to the view's rounding", () => {
    expect(bullseyeColumnHeld(null, 800, 800, null)).toBeNull();
    expect(bullseyeColumnHeld(null, 800, 800.5, null)).toBeNull();
    expect(bullseyeColumnHeld(null, 800, 675, null)).toBeNull();
    // A Wide card's column is its own width, so there is nothing to wait for.
    expect(bullseyeColumnHeld(null, 1230, 1230, null)).toBeNull();
  });

  test("a pane bound for a wider place than its column does not keep the column there", () => {
    // Wide chosen for a Comfy card in bullseye: it is already as wide as it will be.
    expect(bullseyeColumnHeld(null, 800, 1230, 1230)).toBeNull();
    // A width between: the text goes to it at once, and the pane follows.
    expect(bullseyeColumnHeld(null, 800, 1230, 1000)).toBe(1000);
    expect(bullseyeColumnHeld(null, 1000, 1000, 1000)).toBeNull();
    // A card wider than the band, going back out to its own width.
    expect(bullseyeColumnHeld(null, 1000, 1000, 1500)).toBeNull();
    // A Slim one keeps the column until the pane is under it.
    expect(bullseyeColumnHeld(null, 800, 1230, 675)).toBe(800);
  });

  test("a card that was never told one has none, however wide it is", () => {
    expect(bullseyeColumnHeld(null, null, 1600, null)).toBeNull();
  });
});

describe("bullseyeSlack", () => {
  test("half of what the pane has over the column goes to each side", () => {
    expect(bullseyeSlack(800, 1230)).toBe(215);
  });

  test("a pane that has not grown yet, or is narrower, has none", () => {
    expect(bullseyeSlack(800, 800)).toBe(0);
    expect(bullseyeSlack(800, 675)).toBe(0);
  });
});
