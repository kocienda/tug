/**
 * The three lines at the top of a full-size Cycles & Arcs card: on one cycle,
 * on several, on all open ones, and on none.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type {
  ArcChangesetEntry,
  ArcRunState,
  CycleEntryWire,
  CycleWire,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import { projectArcsCard } from "../arcs-projection";
import { cyclesCardHeader } from "../cycles-card-header";
import { cyclesCardItems, settleCyclesScope, CYCLES_SCOPE_ALL, type CyclesCardScope } from "../cycles-card-scope";

const DATA = golden as WorkspacesChangesetSnapshot;
const PROJECT = DATA.projects[0]!;
const GOLDEN = PROJECT.cycles![0]!;
const ARC = PROJECT.changesets.find((one): one is ArcChangesetEntry => one.kind === "arc")!;

const joined = (n: number): CycleEntryWire => ({ n, brief: `briefs/${n}.md`, waits: [], added: "", state: "joined" });
const ready = (n: number): CycleEntryWire => ({ ...joined(n), state: "ready" });
const running = (n: number): CycleEntryWire => ({ ...joined(n), state: "running", owner_id: `arc-${n}` });

const cycle = (id: string, name: string, entries: CycleEntryWire[], more: Partial<CycleWire> = {}): CycleWire => ({
  id,
  name,
  created: GOLDEN.created,
  updated: GOLDEN.updated,
  project_dir: "/work/arthur",
  created_by: GOLDEN.created_by,
  entries,
  landed: entries.filter((e) => e.state === "joined").length,
  ...more,
});
const sketch = (letter: string, want?: string, more = {}) => ({
  letter,
  id: `sketch-${letter}`,
  added: "",
  ...(want !== undefined ? { want } : {}),
  ...more,
});

const named = (...cycles: CycleWire[]): CyclesCardScope => ({
  all: false,
  held: cycles.map((c) => ({ id: c.id, name: c.name, dir: c.project_dir })),
});

interface Frame {
  open?: CycleWire[];
  closed?: CycleWire[];
  /** The arcs that run, by number: how each stands. */
  arcs?: Record<number, Partial<ArcChangesetEntry>>;
}

/** The header of a card on `scope` once it has read a frame of these cycles. */
function header(scope: CyclesCardScope, { open = [], closed = [], arcs = {} }: Frame) {
  const source = projectArcsCard(
    {
      ...DATA,
      projects: [
        {
          ...PROJECT,
          project_dir: "/work/arthur",
          display_name: "arthur",
          cycles: open,
          closed_cycles: closed,
          closed_more: 0,
          document_arcs: [],
          changesets: Object.entries(arcs).map(([n, how]) => {
            const { arc: _arc, ...rest } = ARC;
            return { ...rest, owner_id: `arc-${n}`, stage: "implementing", steps: [], ...how } as ArcChangesetEntry;
          }),
        },
      ],
    } as WorkspacesChangesetSnapshot,
    { session: null, lineOf: () => null },
  );
  const settled = settleCyclesScope(scope, source);
  return cyclesCardHeader(settled, cyclesCardItems(settled, source));
}

const run = (more: Partial<ArcRunState> = {}): ArcRunState => ({ stage: "implement", ...more }) as ArcRunState;

const LISTS = cycle("aaaaaaaa", "Live lists", [joined(1), joined(2), running(3)], {
  emblem: "headphones",
  tint: 4,
  sketches: [sketch("A", "See who is connected."), sketch("B", "Something later.")],
});
const NOTES = cycle("bbbbbbbb", "Notes", [joined(1), ready(2)]);

describe("one cycle", () => {
  test("its emblem, project and name; what its first sketch wants; and how it stands", () => {
    expect(header(named(LISTS), { open: [LISTS, NOTES], arcs: { 3: { arc: run() } } })).toEqual({
      kind: "card-masthead",
      title: "arthur: Live lists",
      description: "See who is connected.",
      emblem: { id: "aaaaaaaa", emblem: "headphones", tint: 4, landedText: "2/3 landed" },
      detail: "2/3 landed. Arc 3 is running",
    });
  });

  test("the arc that needs the user is named before one that is only running", () => {
    const two = cycle("aaaaaaaa", "Live lists", [joined(1), running(2), running(3), ready(4)]);
    const detail = (arcs: Frame["arcs"]) => header(named(two), { open: [two], arcs }).detail;
    const stopped = run({ stopped: "error" } as Partial<ArcRunState>);
    expect(detail({ 2: { arc: run() }, 3: { arc: run({ question: "Which one?" }) } })).toBe("1/4 landed. Arc 3 is waiting on you");
    expect(detail({ 2: { arc: stopped }, 3: { arc: run({ question: "Which one?" }) } })).toBe("1/4 landed. Arc 3 is waiting on you");
    expect(detail({ 2: { arc: run({ question: "This?" }) }, 3: { arc: run({ question: "Or this?" }) } })).toBe(
      "1/4 landed. Arcs 2 and 3 are waiting on you",
    );
    expect(detail({ 2: { arc: run() }, 3: { arc: stopped } })).toBe("1/4 landed. Arc 3 is stopped");
    expect(detail({ 2: { arc: run() }, 3: { stage: "audited", arc: run({ done: true }) } })).toBe(
      "1/4 landed. Arc 3 is waiting to be joined",
    );
    expect(detail({ 2: { arc: run() }, 3: { stage: "joining", arc: run({ done: true }) } })).toBe("1/4 landed. Arcs 2 and 3 are running");
  });

  test("with nothing running, what can start; and a finished cycle says so", () => {
    expect(header(named(NOTES), { open: [NOTES] }).detail).toBe("1/2 landed. Arc 2 is ready to start");
    const done = cycle("cccccccc", "Done", [joined(1)], { finished: true });
    expect(header(named(done), { open: [done] }).detail).toBe("1/1 landed. Finished");
  });

  test("the want is the first sketch's that still stands and has words, on one line", () => {
    const of = (...sketches: NonNullable<CycleWire["sketches"]>) => {
      const one = cycle("aaaaaaaa", "Live lists", [ready(1)], { sketches });
      const { description, descriptionStandIn } = header(named(one), { open: [one] });
      return [description, descriptionStandIn];
    };
    expect(of(sketch("A", "Dropped.", { dropped: "2026-12-01T00:00:00Z" }), sketch("B"), sketch("C", "Two\nlines."))).toEqual([
      "Two lines.",
      undefined,
    ]);
    expect(of(sketch("A"))).toEqual(["No sketch says what this is for", true]);
  });

  test("a closed one keeps its want and says when it closed", () => {
    const closed = { ...LISTS, entries: [joined(1)], landed: 1, closed_at: "2026-12-20T12:00:00Z" };
    const lines = header(named(closed), { closed: [closed] });
    expect(lines.title).toBe("arthur: Live lists");
    expect(lines.description).toBe("See who is connected.");
    expect(lines.emblem?.emblem).toBe("headphones");
    expect(lines.detail).toStartWith("1/1 landed. Closed ");
  });

  test("a shelved one says so where its want would be", () => {
    const shelved = { ...LISTS, shelved: "2026-12-20T12:00:00Z" };
    expect(header(named(shelved), { open: [shelved] })).toMatchObject({
      title: "arthur: Live lists",
      description: "Shelved",
      descriptionStandIn: true,
      detail: "2/3 landed",
    });
  });

  test("beside a closed one, the open one's arc is still named with its cycle", () => {
    const closed = { ...NOTES, entries: [joined(1)], closed_at: "2026-12-20T12:00:00Z" };
    const lines = header(named(LISTS, closed), { open: [LISTS], closed: [closed], arcs: { 3: { arc: run() } } });
    expect(lines.detail).toBe("3/4 landed. Arc 3 of Live lists is running");
  });

  test("one in no frame is still named, and the second line says why there is no more", () => {
    expect(header(named(LISTS), {})).toEqual({
      kind: "card-masthead",
      title: "arthur: Live lists",
      description: "In no open project",
      descriptionStandIn: true,
      icon: "GitBranch",
    });
  });
});

describe("several cycles", () => {
  test("the choice, the names, the counts together, and which cycle's arc needs the user", () => {
    const frame = { open: [LISTS, NOTES], arcs: { 3: { arc: run({ question: "Which one?" }) } } };
    expect(header(named(LISTS, NOTES), frame)).toEqual({
      kind: "card-masthead",
      title: "2 Cycles",
      description: "Live lists, Notes",
      icon: "GitBranch",
      detail: "3/5 landed. Arc 3 of Live lists is waiting on you",
    });
    expect(header(CYCLES_SCOPE_ALL, frame).title).toBe("All Open Cycles");
  });
});

describe("all open, and none", () => {
  test("one open cycle is the card's one cycle, since it has no head below", () => {
    expect(header(CYCLES_SCOPE_ALL, { open: [NOTES] }).title).toBe("arthur: Notes");
  });

  test("with nothing to draw, the header says which nothing it is", () => {
    const none = { kind: "card-masthead", descriptionStandIn: true, icon: "GitBranch" };
    expect(header(CYCLES_SCOPE_ALL, {})).toEqual({ ...none, title: "All Open Cycles", description: "No open cycles" } as never);
    expect(header(named(), { open: [NOTES] })).toEqual({ ...none, title: "Cycles & Arcs", description: "No cycle chosen" } as never);
  });
});
