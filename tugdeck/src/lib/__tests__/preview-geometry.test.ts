/**
 * The app-wide preview's panel takes the window, keeps the item's
 * proportions, never draws an image past its natural width, and never
 * narrows below the width its controls need.
 *
 * @covers tugdeck/src/lib/preview-geometry.ts
 */

import { describe, expect, test } from "bun:test";
import { previewPanelSize } from "../preview-geometry";

const WINDOW = { width: 1600, height: 1000 };
const CHROME = { width: 50, height: 120 };
// With the default 48px margin: 1454px across for the item, 784px down.

describe("the preview panel's size", () => {
  test("a wide item is held by the room across", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME, aspect: 3 })).toEqual({ width: 1454 + 50, itemMaxHeight: 784 });
  });

  test("a tall item is held by the room down, at its proportions", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME, aspect: 0.5 }).width).toBe(392 + 50);
  });

  test("an image is never drawn past its natural width", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME, aspect: 1.5, naturalWidth: 600 }).width).toBe(600 + 50);
  });

  test("a PDF, with no natural width, takes all the room its proportions allow", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME, aspect: 1.5 }).width).toBe(1176 + 50);
  });

  test("a small image keeps the panel wide enough for its controls", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME, aspect: 1, naturalWidth: 40 }).width).toBe(360 + 50);
  });

  test("a window narrower than that minimum gives the panel what room there is", () => {
    expect(previewPanelSize({ viewport: { width: 400, height: 1000 }, chrome: CHROME, aspect: 1, naturalWidth: 40 }).width).toBe(254 + 50);
  });

  test("an item whose proportions are not yet known reads as square", () => {
    expect(previewPanelSize({ viewport: WINDOW, chrome: CHROME }).width).toBe(784 + 50);
  });
});
