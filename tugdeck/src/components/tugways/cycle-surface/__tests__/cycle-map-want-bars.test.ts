/**
 * wantBarsTell — a cycle draws its want bars only when its sketches wear two
 * or more want colours; one want would put the same bar under every entry.
 */

import { describe, expect, test } from "bun:test";

import { wantBarsTell } from "@/components/tugways/cycle-surface/cycle-map";

describe("wantBarsTell", () => {
  test("no sketches: no bars", () => {
    expect(wantBarsTell([])).toBe(false);
  });

  test("one want, however many sketches follow it: no bars", () => {
    expect(wantBarsTell([1, 1, 1, 1, 1, 1, 1])).toBe(false);
  });

  test("two wants: bars", () => {
    expect(wantBarsTell([1, 1, 2])).toBe(true);
  });

  test("a hue that is no series does not count as a want colour", () => {
    expect(wantBarsTell([1, undefined, 0, 9, 1.5])).toBe(false);
    expect(wantBarsTell([undefined, 3, 8])).toBe(true);
  });
});
