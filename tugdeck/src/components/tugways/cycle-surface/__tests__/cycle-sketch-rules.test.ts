/**
 * cycle-lines, the sketch half — what a seal is called and which dot it
 * wears, and what a sketch's reading holds.
 */

import { describe, expect, test } from "bun:test";

import { sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import {
  cycleReadingMaxBlock,
  cycleSealDot,
  cycleSealName,
  cycleSketchOwnWant,
  cycleSketchRelated,
  cycleSketchUnseen,
  cycleSketchVersionsWords,
} from "@/components/tugways/cycle-surface/cycle-lines";
import type {
  CycleRead,
  CycleReadAct,
  CycleReadSketch,
  CycleReadVersion,
} from "@/components/tugways/cycle-surface/cycle-read";

function sketch(letter: string, more: Partial<CycleReadSketch> = {}): CycleReadSketch {
  return {
    letter,
    key: sketchKey(letter),
    want: `Want ${letter}`,
    text: `Text ${letter}`,
    entries: [],
    standing: "own",
    ...more,
  };
}

const act = (id: string, on: string): CycleReadAct => ({
  id,
  on,
  mark: "Rewritten",
  what: "Rewrote it",
  why: "The conversation moved on",
  when: "today",
  evidence: [],
});

function readOf(sketches: CycleReadSketch[], acts: CycleReadAct[] = []): CycleRead {
  const read: Partial<CycleRead> = { sketches, entries: [], keeper: { acts, pins: [] } };
  return read as CycleRead;
}

const version = (id: string): CycleReadVersion => ({ id, want: `Was ${id}`, text: "", when: "earlier" });

describe("a seal's name and dot", () => {
  test("it is named by its letter and what the sketch wants", () => {
    expect(cycleSealName(sketch("B"))).toBe("Sketch B: Want B");
  });

  test("a sketch the store holds no text for is named by its letter alone", () => {
    expect(cycleSealName(sketch("B", { want: "" }))).toBe("Sketch B");
  });

  test("a keeper change nobody has opened is a fresh dot, and goes once it is seen", () => {
    const a = sketch("A");
    const read = readOf([a], [act("k1", a.key)]);
    expect(cycleSealDot(read, new Set(), a)).toBe("fresh");
    expect(cycleSealDot(read, new Set(["k1"]), a)).toBeUndefined();
  });

  test("a proposal waiting on the user is a dot that stays until it is answered", () => {
    const a = sketch("A");
    const b = sketch("B", { standing: "proposed", follows: "A" });
    const read = readOf([a, b]);
    expect(cycleSealDot(read, new Set(), b)).toBe("proposed");
    expect(cycleSealDot(read, new Set(), a)).toBeUndefined();
  });
});

describe("a reading's head", () => {
  test("a sketch never rewritten has one version", () => {
    expect(cycleSketchVersionsWords(sketch("A"))).toBe("1 version");
  });

  test("the version that stands is counted with the earlier ones", () => {
    expect(cycleSketchVersionsWords(sketch("A", { versions: [version("v2"), version("v1")] }))).toBe("3 versions");
  });
});

describe("what a sketch follows and is followed by", () => {
  const a = sketch("A");
  const b = sketch("B", { follows: "A", standing: "follows" });
  const c = sketch("C", { follows: "A", standing: "follows" });
  const read = readOf([a, b, c]);

  test("a follower names the sketch it follows", () => {
    expect(cycleSketchRelated(read, b).parent?.letter).toBe("A");
    expect(cycleSketchRelated(read, b).followers).toEqual([]);
  });

  test("a followed sketch names its followers in the cycle's order", () => {
    const related = cycleSketchRelated(read, a);
    expect(related.parent).toBeUndefined();
    expect(related.followers.map((s) => s.letter)).toEqual(["B", "C"]);
  });

  test("a sketch that follows one the cycle does not hold has no parent to name", () => {
    expect(cycleSketchRelated(readOf([b]), b).parent).toBeUndefined();
  });
});

describe("a want of its own", () => {
  const a = sketch("A");

  test("a waiting proposal gives its reason and the letter it would keep following", () => {
    const b = sketch("B", { standing: "proposed", follows: "A", proposed: "It names a different outcome" });
    expect(cycleSketchOwnWant(b, a)).toEqual({ kind: "proposed", reason: "It names a different outcome", parent: "A" });
  });

  test("a confirmed proposal gives its reason and who decided", () => {
    const b = sketch("B", { standing: "own", proposed: "It names a different outcome", confirmed: "yesterday" });
    expect(cycleSketchOwnWant(b, undefined)).toEqual({
      kind: "confirmed",
      reason: "It names a different outcome",
      words: "Proposed by the model. You confirmed it, yesterday.",
    });
  });

  test("a sketch nobody proposed anything about says nothing", () => {
    expect(cycleSketchOwnWant(a, undefined)).toBeNull();
    expect(cycleSketchOwnWant(sketch("B", { standing: "follows", follows: "A" }), a)).toBeNull();
  });
});

describe("what raising a reading marks seen", () => {
  test("the keeper's unopened changes to that sketch, and no other's", () => {
    const a = sketch("A");
    const b = sketch("B");
    const read = readOf([a, b], [act("k1", a.key), act("k2", b.key), act("k3", a.key)]);
    expect(cycleSketchUnseen(read, new Set(["k3"]), a)).toEqual(["k1"]);
    expect(cycleSketchUnseen(read, new Set(["k1", "k3"]), a)).toEqual([]);
  });
});

describe("how tall a reading stands", () => {
  test("three fifths of the box it is read within, in whole px", () => {
    expect(cycleReadingMaxBlock(800)).toBe(480);
    expect(cycleReadingMaxBlock(333)).toBe(199);
  });

  test("a box with no height gives none", () => {
    expect(cycleReadingMaxBlock(0)).toBe(0);
  });
});
