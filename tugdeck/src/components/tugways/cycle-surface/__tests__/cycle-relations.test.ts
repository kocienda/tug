/**
 * cycle-relations — which entries stand which way to an opened one, and the
 * two words it is said in.
 */

import { describe, expect, it } from "bun:test";

import type { CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleHoldsWords, cycleRelationsAfter, cycleRelationsBefore, type CycleRelation } from "@/components/tugways/cycle-surface/cycle-relations";

const entry = (n: number, waits: number[] = [], openWaits: number[] = waits): CycleReadEntry =>
  ({ n, waits, openWaits, state: openWaits.length > 0 ? "waiting" : "ready" }) as unknown as CycleReadEntry;
const spike = (n: number, effect: "blocks" | "informs"): CycleReadEntry => ({ ...entry(n), kind: "spike", spike: { effect } }) as unknown as CycleReadEntry;

const said = (relations: readonly CycleRelation[]) => relations.map(({ heading, entries }) => [heading, ...entries.map((e) => e.n)]);

describe("cycle relations", () => {
  it("says what blocks an entry, what informs it, and what no longer blocks it", () => {
    const one = entry(5, [1, 2, 3, 9], [2]);
    const read = { entries: [entry(1), entry(2), spike(3, "informs"), entry(4), one] };
    // 9 is a number the cycle does not hold.
    expect(said(cycleRelationsBefore(read, one))).toEqual([["Blocked by:", 2], ["Informed by:", 3], ["No longer blocked by:", 1]]);
    expect(cycleRelationsBefore(read, entry(4))).toEqual([]);
  });

  it("says what an entry blocks until the wait is met", () => {
    const one = entry(1);
    expect(said(cycleRelationsAfter({ entries: [one, entry(2, [1]), entry(3, [1], [])] }, one))).toEqual([
      ["Blocking:", 2],
      ["No longer blocking:", 3],
    ]);
  });

  it("leaves out a dropped entry, which waits for nothing", () => {
    const one = entry(1);
    const dropped = { ...entry(2, [1]), state: "dropped" } as CycleReadEntry;
    expect(cycleRelationsAfter({ entries: [one, dropped] }, one)).toEqual([]);
  });

  it("says a question informs what waits on it when it holds nothing back, and counts either", () => {
    const [informs, blocks] = [spike(1, "informs"), spike(2, "blocks")];
    const read = { entries: [informs, blocks, entry(3, [1, 2], [2]), entry(4, [2])] };
    expect(said(cycleRelationsAfter(read, informs))).toEqual([["Informing:", 3]]);
    expect([cycleHoldsWords(read, informs), cycleHoldsWords(read, blocks), cycleHoldsWords(read, spike(8, "blocks"))]).toEqual([
      "Informs 1",
      "Blocks 2",
      undefined,
    ]);
    const answered = { entries: [blocks, entry(3, [2], [])] };
    expect(cycleHoldsWords(answered, blocks)).toBeUndefined();
  });
});
