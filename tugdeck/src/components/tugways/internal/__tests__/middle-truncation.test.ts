/** The arithmetic of a middle truncation: which characters survive, and how many. */

import { describe, expect, test } from "bun:test";

import { cutMiddle, longestFit } from "../middle-truncation";

const NAME = "tugtool::folio_cli folio_render_writes_an_svg";
/** Every character one unit wide. */
const mono = (s: string): number => s.length;

describe("middle truncation", () => {
  test("keeps both ends, split as asked", () => {
    expect(cutMiddle("abcdefghij", 4, 0.5)).toBe("ab…ij");
    expect(cutMiddle("abcdefghij", 5, 0.5)).toBe("abc…ij");
  });

  test("keeps as many characters as fit around the ellipsis", () => {
    const keep = longestFit(NAME, 21, 0.5, mono);
    expect(keep).toBe(20);
    expect(cutMiddle(NAME, 20, 0.5)).toBe("tugtool::f…tes_an_svg");
  });

  test("keeps only the ellipsis where nothing else fits, and nothing where that does not", () => {
    expect(longestFit(NAME, 1, 0.5, mono)).toBe(0);
    expect(cutMiddle(NAME, 0, 0.5)).toBe("…");
    expect(longestFit(NAME, 0, 0.5, mono)).toBeNull();
  });
});
