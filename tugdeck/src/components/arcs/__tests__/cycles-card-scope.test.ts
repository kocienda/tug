/**
 * Which cycles a full-size Cycles & Arcs card holds: named ones or all open,
 * what a frame does to that, and what a press on the choice does.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type { CycleWire, WorkspacesChangesetSnapshot } from "@/lib/changeset-types";
import { projectArcsCard } from "../arcs-projection";
import {
  chooseCycles,
  cyclesCardAsks,
  cyclesCardItems,
  cyclesCardTitle,
  cyclesChoiceLabel,
  cyclesChoiceRows,
  CYCLES_CARD_TILES,
  CYCLES_CHOICE_ALL,
  CYCLES_SCOPE_ALL,
  holdCycle,
  parseCyclesScope,
  parseCyclesTile,
  settleCyclesScope,
  withoutClosedCycles,
  type CyclesCardScope,
  type CyclesCardSource,
} from "../cycles-card-scope";

const DATA = golden as WorkspacesChangesetSnapshot;
const PROJECT = DATA.projects[0]!;
const GOLDEN = PROJECT.cycles![0]!;
const DIR = GOLDEN.project_dir;

const cycle = (id: string, rest: Partial<CycleWire> = {}): CycleWire => ({ ...GOLDEN, id, name: `Cycle ${id}`, ...rest });
const A = cycle("aaaaaaaa");
const B = cycle("bbbbbbbb");
const C = cycle("cccccccc");

/** The projection of a frame whose first project has these cycles. */
function frame(open: CycleWire[], closed: CycleWire[] = [], more = 0): CyclesCardSource {
  const snapshot: WorkspacesChangesetSnapshot = {
    ...DATA,
    projects: [{ ...PROJECT, cycles: open, closed_cycles: closed, closed_more: more }],
  };
  return projectArcsCard(snapshot, { session: null, lineOf: () => null });
}

const held = (...cycles: CycleWire[]): CyclesCardScope["held"] =>
  cycles.map((c) => ({ id: c.id, name: c.name, dir: c.project_dir }));
const named = (...cycles: CycleWire[]): CyclesCardScope => ({ all: false, held: held(...cycles) });
const ids = (scope: CyclesCardScope): string[] => scope.held.map((one) => one.id);
const drawn = (scope: CyclesCardScope, source: CyclesCardSource): string[] =>
  cyclesCardItems(scope, source).map((item) => `${item.id[0]}:${item.kind}`);

describe("a frame against the scope", () => {
  test("a card on all open cycles takes in one that starts later; a card on named ones never does", () => {
    const first = settleCyclesScope(CYCLES_SCOPE_ALL, frame([A]));
    expect(ids(first)).toEqual([A.id]);
    expect(ids(settleCyclesScope(first, frame([B, A])))).toEqual([A.id, B.id]);
    const one = named(A);
    expect(settleCyclesScope(one, frame([B, A]))).toBe(one);
  });

  test("the frame's reordering moves nothing on the card", () => {
    const scope = settleCyclesScope(CYCLES_SCOPE_ALL, frame([A, B]));
    expect(settleCyclesScope(scope, frame([B, A]))).toBe(scope);
    expect(drawn(scope, frame([B, A]))).toEqual(["a:open", "b:open"]);
  });

  test("a held cycle that closes stays, whichever way it was held", () => {
    const all = settleCyclesScope(CYCLES_SCOPE_ALL, frame([A, B]));
    const later = frame([B], [A]);
    expect(drawn(settleCyclesScope(all, later), later)).toEqual(["a:closed", "b:open"]);
    expect(drawn(named(A), later)).toEqual(["a:closed"]);
  });

  test("a cycle that closed before the card met it is not taken in", () => {
    const source = frame([B], [A]);
    expect(ids(settleCyclesScope(CYCLES_SCOPE_ALL, source))).toEqual([B.id]);
  });

  test("a finished cycle that has not been moved is still open", () => {
    const source = frame([{ ...A, finished: true }]);
    expect(drawn(named(A), source)).toEqual(["a:open"]);
  });

  test("a shelved cycle is out of view on all open ones and accounted for by name", () => {
    const source = frame([{ ...A, shelved: "2026-11-30T09:00:00Z" }, B]);
    expect(drawn({ all: true, held: held(A, B) }, source)).toEqual(["b:open"]);
    expect(drawn(named(A, B), source)).toEqual(["a:shelved", "b:open"]);
  });

  test("a renamed cycle takes its new name", () => {
    const scope = settleCyclesScope(named(A), frame([{ ...A, name: "Renamed" }]));
    expect(cyclesCardTitle(scope)).toBe("Renamed");
  });

  test("a held cycle past the frame's closed ones is read for, in its own project alone", () => {
    const source = frame([B], [], 30);
    expect(drawn(named(A), source)).toEqual(["a:missing"]);
    expect(cyclesCardItems(named(A), source)[0]).toMatchObject({ reading: true });
    expect(cyclesCardAsks(named(A), source)).toEqual([{ dir: DIR, read: 0 }]);
    expect(cyclesCardAsks(named(B), source)).toEqual([]);
    const elsewhere: CyclesCardScope = { all: false, held: [{ id: A.id, name: "A", dir: "/elsewhere" }] };
    expect(cyclesCardAsks(elsewhere, source)).toEqual([]);
  });
});

describe("the choice", () => {
  test("a cycle pressed on a card of all open ones becomes its one cycle, and more are added and taken out", () => {
    const source = frame([A, B, C]);
    let scope = settleCyclesScope(CYCLES_SCOPE_ALL, source);
    scope = chooseCycles(scope, B.id, source);
    expect(scope).toEqual(named(B));
    scope = chooseCycles(scope, A.id, source);
    expect(ids(scope)).toEqual([B.id, A.id]);
    expect(cyclesChoiceLabel(scope)).toBe("2 Cycles");
    scope = chooseCycles(scope, B.id, source);
    expect(ids(scope)).toEqual([A.id]);
    expect(cyclesChoiceLabel(scope)).toBe(A.name);
    scope = chooseCycles(scope, A.id, source);
    expect(cyclesChoiceLabel(scope)).toBe("None");
  });

  test("a cycle shown from the sidebar joins what the card holds, last, whichever way it holds it", () => {
    const source = frame([B], [A]);
    const [one] = held(A);
    expect(ids(holdCycle(named(B), one!))).toEqual([B.id, A.id]);
    const all = holdCycle(settleCyclesScope(CYCLES_SCOPE_ALL, source), one!);
    expect(all.all).toBe(true);
    expect(drawn(all, source)).toEqual(["b:open", "a:closed"]);
    expect(holdCycle(all, one!)).toBe(all);
  });

  test("All Open keeps what is held and takes in the rest", () => {
    const source = frame([B], [A]);
    const scope = settleCyclesScope(chooseCycles(named(A), CYCLES_CHOICE_ALL, source), source);
    expect(drawn(scope, source)).toEqual(["a:closed", "b:open"]);
  });

  test("the rows check what is chosen, and a named card lists what it holds that is no longer open", () => {
    const source = frame([B, C], [A]);
    expect(cyclesChoiceRows(named(A, B), source).map((r) => [r.label, r.selected])).toEqual([
      ["All Open", false],
      [B.name, true],
      [C.name, false],
      [A.name, true],
    ]);
    const all = settleCyclesScope(CYCLES_SCOPE_ALL, source);
    expect(cyclesChoiceRows(all, source).map((r) => r.selected)).toEqual([true, false, false]);
  });

  test("two cycles of one name are told apart by their project", () => {
    const source = frame([{ ...A, name: "Same" }, { ...B, name: "Same", project_dir: "/w/other" }]);
    expect(cyclesChoiceRows(CYCLES_SCOPE_ALL, source).map((r) => r.label)).toEqual([
      "All Open",
      `Same (${DIR.split("/").pop()})`,
      "Same (other)",
    ]);
  });

  test("Remove Closed takes out the closed ones alone", () => {
    const source = frame([B], [A]);
    expect(withoutClosedCycles(named(A, B), source)).toEqual(named(B));
    const open = named(B);
    expect(withoutClosedCycles(open, source)).toBe(open);
  });
});

describe("what is saved", () => {
  test("a scope comes back as it was", () => {
    const scope = named(A, B);
    expect(parseCyclesScope(JSON.parse(JSON.stringify(scope)))).toEqual(scope);
  });

  test("a tile comes back as it was, and a card that saved none is Titled", () => {
    expect(CYCLES_CARD_TILES.map((one) => parseCyclesTile(one.value))).toEqual(["titled", "discs"]);
    expect(parseCyclesTile(undefined)).toBe("titled");
    expect(parseCyclesTile("detailed")).toBe("titled");
  });

  test("what is not a scope is null, and a bad member is dropped", () => {
    expect(parseCyclesScope(undefined)).toBeNull();
    expect(parseCyclesScope({ all: "yes", held: [] })).toBeNull();
    expect(parseCyclesScope({ all: false, held: [null, { id: "" }, { id: "x" }, { id: "x" }] })).toEqual({
      all: false,
      held: [{ id: "x", name: "x", dir: "" }],
    });
  });
});
