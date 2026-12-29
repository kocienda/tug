/**
 * What a folded Cycles & Arcs card says: its lines, the cycles they leave
 * out, and the discs a line has room for.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type { CycleWire, WorkspacesChangesetSnapshot } from "@/lib/changeset-types";
import type { CycleMapTile, CycleMapTileState } from "@/components/tugways/cycle-surface/cycle-map";
import { projectArcsCard } from "../arcs-projection";
import { foldedCycles, foldedDiscs, foldedDiscSlots, type FoldedCycles } from "../cycles-card-folded";
import { cyclesCardItems, type CyclesCardItem } from "../cycles-card-scope";

const DATA = golden as WorkspacesChangesetSnapshot;
const PROJECT = DATA.projects[0]!;
const GOLDEN = PROJECT.cycles![0]!;

const cycle = (id: string, rest: Partial<CycleWire> = {}): CycleWire => ({ ...GOLDEN, id, name: `Cycle ${id[0]}`, ...rest });
const A = cycle("aaaaaaaa");
const B = cycle("bbbbbbbb");
const C = cycle("cccccccc");
const D = cycle("dddddddd");

/** A card of named cycles, over a frame where these are open and closed. */
function items(held: CycleWire[], open: CycleWire[], closed: CycleWire[] = []): CyclesCardItem[] {
  const source = projectArcsCard(
    { ...DATA, projects: [{ ...PROJECT, cycles: open, closed_cycles: closed, closed_more: 0 }] },
    { session: null, lineOf: () => null },
  );
  return cyclesCardItems({ all: false, held: held.map((c) => ({ id: c.id, name: c.name, dir: c.project_dir })) }, source);
}

const said = ({ lines, more }: FoldedCycles): [string[], number] => [
  lines.map((line) => (line.kind === "words" ? line.words : `${line.name ?? "-"}:${line.tiles.length}`)),
  more,
];

describe("the lines", () => {
  const n = GOLDEN.entries.length;

  test("one cycle is its discs, the read's own tiles, and leaves its name to the masthead", () => {
    const held = items([A], [A]);
    const folded = foldedCycles(held);
    expect(said(folded)).toEqual([[`-:${n}`], 0]);
    const [line] = folded.lines;
    const [item] = held;
    expect(line?.kind === "discs" && item?.kind === "open" && line.tiles === item.read.tiles).toBe(true);
  });

  test("several are named, in the card's order, and the ones past the band are counted", () => {
    expect(said(foldedCycles(items([B, A], [A, B])))).toEqual([[`Cycle b:${n}`, `Cycle a:${n}`], 0]);
    expect(said(foldedCycles(items([A, B, C, D], [A, B, C, D])))).toEqual([[`Cycle a:${n}`, `Cycle b:${n}`], 2]);
  });

  test("a cycle that is not open says why", () => {
    expect(said(foldedCycles(items([A], [], [A])))).toEqual([["Cycle a is closed."], 0]);
    expect(said(foldedCycles(items([A], [cycle("aaaaaaaa", { shelved: "2026-11-30T09:00:00Z" })])))).toEqual([["Cycle a is shelved."], 0]);
    expect(said(foldedCycles(items([A], [])))).toEqual([["Cycle a is in no open project."], 0]);
  });

  test("a card that holds none has no lines", () => {
    expect(said(foldedCycles([]))).toEqual([[], 0]);
  });
});

describe("the discs of a line", () => {
  const tiles = (...states: CycleMapTileState[]): CycleMapTile[] =>
    states.map((state, i) => ({ n: i + 1, waits: [], from: [], state, label: "" }));
  const run = (count: number, landed: number): CycleMapTile[] =>
    tiles(...Array.from({ length: count }, (_, i): CycleMapTileState => (i < landed ? "joined" : "waiting")));
  const shown = (all: CycleMapTile[], slots: number): [number, number[], number] => {
    const { before, tiles: some, after } = foldedDiscs(all, slots);
    return [before, some.map((t) => t.n), after];
  };

  test("all of them when they fit", () => {
    expect(shown(run(5, 2), 5)).toEqual([0, [1, 2, 3, 4, 5], 0]);
  });

  test("a cycle just begun shows its start, and one all landed its end", () => {
    expect(shown(run(9, 0), 5)).toEqual([0, [1, 2, 3], 6]);
    expect(shown(run(9, 9), 5)).toEqual([6, [7, 8, 9], 0]);
  });

  test("otherwise the first unsettled entry is in view, after the one before it", () => {
    expect(shown(run(9, 4), 5)).toEqual([3, [4, 5, 6], 3]);
    expect(shown(tiles("joined", "dropped", "joined", "running", "ready", "waiting"), 5)).toEqual([2, [3, 4, 5], 1]);
  });

  test("every disc is drawn or counted, at any width", () => {
    for (let slots = 1; slots < 12; slots += 1) {
      for (let landed = 0; landed <= 9; landed += 1) {
        const { before, tiles: some, after } = foldedDiscs(run(9, landed), slots);
        expect(before + some.length + after).toBe(9);
        expect(Math.min(before, after)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  test("a name and a count of more cycles each take room from the discs", () => {
    expect(foldedDiscSlots(508, { named: false, more: false })).toBe(13);
    expect(foldedDiscSlots(508, { named: true, more: false })).toBe(8);
    expect(foldedDiscSlots(508, { named: true, more: true })).toBe(6);
    expect(foldedDiscSlots(0, { named: true, more: true })).toBe(3);
  });
});
