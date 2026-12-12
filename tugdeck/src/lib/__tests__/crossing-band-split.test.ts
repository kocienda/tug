/**
 * Where a held section splits a whole card's picture: at its bottom, when the
 * scroller shows everything it holds and the bottom falls inside its box;
 * otherwise the scroller's own bottom stands.
 */

import { describe, expect, test } from "bun:test";

import { splitAfterTop } from "../crossing-band";

describe("splitAfterTop", () => {
  const box = { top: 40, bottom: 640 };

  test("splits at the held section's bottom inside a scroller that shows everything", () => {
    expect(splitAfterTop(320, box, true)).toBe(320);
  });

  test("a scroller that hides some of what it holds keeps its own bottom: the rows below are not where the picture had them", () => {
    expect(splitAfterTop(320, box, false)).toBeNull();
  });

  test("a section ending at or past the scroller's edges cannot split the picture", () => {
    expect(splitAfterTop(40, box, true)).toBeNull();
    expect(splitAfterTop(640, box, true)).toBeNull();
    expect(splitAfterTop(700, box, true)).toBeNull();
  });
});
