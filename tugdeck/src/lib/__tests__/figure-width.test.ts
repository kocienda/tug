/**
 * The card width a figure needs, worked out from an entry as it is laid out.
 *
 * @covers tugdeck/src/lib/figure-width.ts
 */

import { describe, expect, test } from "bun:test";

import { cardWidthFor, type EntryPlace } from "../figure-width";

/** A Comfy card at zoom 1: 28 of padding and lane, a 39 gutter, the rest its body. */
const COMFY: EntryPlace = { card: 800, body: 733, gutter: 39, slack: 0, zoom: 1 };

describe("cardWidthFor", () => {
  test("the figure, the card's own padding, and the lane kept clear on both sides", () => {
    // 28 beside the entry, 1000 of figure, 12 of lane, and a px for rounding.
    expect(cardWidthFor(1000, COMFY)).toBe(28 + 1000 + 12 + 1);
  });

  test("the same answer from a card of any width, in bullseye and out", () => {
    const needs = cardWidthFor(1000, COMFY);
    expect(cardWidthFor(1000, { ...COMFY, card: 1230, body: 1163 })).toBe(needs);
    // In bullseye the card has grown and the text has not: the rest is slack.
    expect(cardWidthFor(1000, { ...COMFY, card: 1040, slack: 120 })).toBe(needs);
  });

  test("a zoomed transcript needs room for the figure as it is drawn", () => {
    const zoomed: EntryPlace = { card: 800, body: 716.25, gutter: 48.75, slack: 0, zoom: 1.25 };
    expect(cardWidthFor(1000, zoomed)).toBe(Math.ceil(35 + 1250 + 15 + 1));
  });
});
