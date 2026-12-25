/**
 * spike-read — how an opened spike's options stand, what its answer suggests
 * dropping, and what it says of the entries that stay dropped.
 */

import { describe, expect, test } from "bun:test";

import { readSpike, spikeTriedWords, type SpikePlace } from "@/components/tugways/cycle-surface/spike-read";
import type { SpikeWire } from "@/lib/changeset-types";

const spike = (over: Partial<SpikeWire> = {}): SpikeWire => ({
  id: "4d5e6f70",
  title: "Where do articles live?",
  question: "Where do articles live?",
  state: "open",
  effect: "blocks",
  options: [
    { n: 1, label: "On disk", found: "Opens in 40 ms", drops: [2, 4] },
    { n: 2, label: "In memory", drops: [3] },
    { n: 3, label: "Neither" },
  ],
  created: "2026-12-25T10:00:00Z",
  updated: "2026-12-25T10:00:00Z",
  ...over,
});

type Entry = SpikePlace["entries"][number];
const entry = (n: number, state: Entry["state"]): Entry => ({ n, title: `Entry ${n}`, state });

const place = (states: Entry["state"][], suggested: number[] = []): SpikePlace => ({
  entries: states.map((state, i) => entry(i + 2, state)),
  suggested,
});

const answered = (over: Partial<SpikeWire> = {}): SpikeWire => spike({ state: "answered", answer: 1, ...over });

describe("readSpike", () => {
  test("an open question has every option open, each saying what it would drop", () => {
    const read = readSpike(spike(), place(["waiting", "waiting", "ready"]));
    expect(read.options).toEqual([
      { n: 1, label: "On disk", found: "Opens in 40 ms", drops: "Suggests dropping 2 · Entry 2 and 4 · Entry 4", standing: "open" },
      { n: 2, label: "In memory", drops: "Suggests dropping 3 · Entry 3", standing: "open" },
      { n: 3, label: "Neither", standing: "open" },
    ]);
    expect(read.suggestions).toEqual([]);
    expect(read.staysDropped).toBeUndefined();
  });

  test("an answer passes over the other options, and its drops are asked about one by one", () => {
    const read = readSpike(answered(), place(["ready", "ready", "ready"], [2, 4]));
    expect(read.options.map((o) => o.standing)).toEqual(["answer", "passed", "passed"]);
    // The answer's own drops have rows, so its option does not list them too.
    expect(read.options.map((o) => o.drops)).toEqual([undefined, "Suggests dropping 3 · Entry 3", undefined]);
    expect(read.suggestions).toEqual([
      { n: 2, text: "Drop 2 · Entry 2?", standing: "suggested", mayDrop: true },
      { n: 4, text: "Drop 4 · Entry 4?", standing: "suggested", mayDrop: true },
    ]);
  });

  test("a kept entry can still be dropped, and a dropped one has nothing left to press", () => {
    const read = readSpike(answered({ kept: [4] }), place(["dropped", "ready", "ready"]));
    expect(read.suggestions).toEqual([
      { n: 2, text: "Dropped 2 · Entry 2", standing: "dropped", mayDrop: false },
      { n: 4, text: "Kept 4 · Entry 4", standing: "kept", mayDrop: true },
    ]);
  });

  test("nothing is suggested of an entry that is running or has landed", () => {
    expect(readSpike(answered(), place(["running", "ready", "joined"])).suggestions).toEqual([]);
  });

  test("asked again, it says which entries stay dropped", () => {
    expect(readSpike(spike(), place(["dropped", "ready", "ready"])).staysDropped).toBe(
      "2 · Entry 2 stays dropped, whatever the answer.",
    );
    expect(readSpike(spike(), place(["dropped", "dropped", "ready"])).staysDropped).toBe(
      "2 · Entry 2 and 3 · Entry 3 stay dropped, whatever the answer.",
    );
    // An option no longer suggests a drop that is already made.
    expect(readSpike(spike(), place(["dropped", "ready", "ready"])).options[0]!.drops).toBe("Suggests dropping 4 · Entry 4");
    // While it is answered, the drop has a row of its own instead.
    expect(readSpike(answered(), place(["dropped", "ready", "ready"])).staysDropped).toBeUndefined();
  });

  test("a spike given up has no answer and names nothing as staying dropped", () => {
    const read = readSpike(spike({ state: "dropped" }), place(["dropped", "ready", "ready"]));
    expect(read.options.map((o) => o.standing)).toEqual(["open", "open", "open"]);
    expect(read.staysDropped).toBeUndefined();
  });

  test("on no cycle, or naming an entry the cycle does not hold, it says nothing of drops", () => {
    expect(readSpike(answered())).toEqual({
      options: [
        { n: 1, label: "On disk", found: "Opens in 40 ms", standing: "answer" },
        { n: 2, label: "In memory", standing: "passed" },
        { n: 3, label: "Neither", standing: "passed" },
      ],
      suggestions: [],
    });
  });
});

test("what was tried says which way", () => {
  expect(spikeTriedWords({ by: "mockup", name: "Shelf heights" })).toBe("Mockup · Shelf heights");
  expect(spikeTriedWords({ by: "code", name: "a read of 10,000 files" })).toBe("Code test · a read of 10,000 files");
});
