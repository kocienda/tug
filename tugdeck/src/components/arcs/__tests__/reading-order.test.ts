/**
 * reading-order — which of the things in a scroller is held still while more
 * arrives around it.
 */

import { describe, expect, it } from "bun:test";

import { readingOrder } from "@/components/arcs/reading-order";

const box = (top: number, bottom: number) => ({ top, bottom });

describe("readingOrder", () => {
  it("takes the innermost thing the edge runs through, then what holds it, then what is beneath", () => {
    const [passed, entry, passage, next, below] = [box(0, 90), box(80, 400), box(95, 300), box(420, 500), box(410, 415)];
    expect(readingOrder([passed, entry, passage, next, below], 100)).toEqual([2, 1, 4, 3]);
  });

  it("takes the first thing beneath an edge that runs through nothing", () => {
    expect(readingOrder([box(0, 90), box(110, 200), box(210, 300)], 100)).toEqual([1, 2]);
  });

  it("leaves out what is not drawn", () => {
    expect(readingOrder([box(100, 100), box(120, 120)], 100)).toEqual([]);
  });
});
