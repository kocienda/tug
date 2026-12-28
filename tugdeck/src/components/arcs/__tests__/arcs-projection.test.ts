/**
 * The Cycles & Arcs card's projection, over the shared golden snapshot.
 *
 * The golden frame holds one cycle of four entries, one in each state, with a
 * sketch; a live arc its running entry names; and two branchless arcs no
 * entry names. The rules pinned here are the card's own: an arc is drawn
 * once, a cycle of one is a cycle like any other, the followed session is
 * every cycle's session, and a frame with no cycles projects exactly the rows
 * the card drew before it knew of cycles.
 *
 * What a cycle's rows, tiles, sketches and sentences are is `readCycle`'s,
 * and is pinned in `cycle-read.test.ts`. Which rows a press opens, and what
 * several open rows do to the list, is the surface's, pinned in
 * `session-cycle-shade-model.test.ts`: the card no longer holds a fold or a
 * selection of its own.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleWhenText } from "@/components/tugways/cycle-surface/cycle-read";
import { entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { cycleProposalAction, cycleProposalParams } from "@/lib/cycle-proposal";
import type {
  ChecklistWire,
  CycleEntryWire,
  CycleWire,
  SpikeWire,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import {
  arcRowsFromSnapshot,
  cycleEntryRows,
  documentArcRowsFromSnapshot,
  listArcsCard,
  ownDropWords,
  projectArcsCard,
  type ArcsCardSession,
} from "../arcs-projection";

const DATA = golden as WorkspacesChangesetSnapshot;
const GOLDEN_CYCLE = DATA.projects[0]!.cycles![0]!;
/** The session bound on the golden cycle's running entry. */
const BOUND = "sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901";
/** The owner key the running entry and the live arc row share. */
const RUNNING_KEY = "tugarc/fix-join#1723500000000-a1b2c3";

/** A card following `session`, with no line store behind it. */
function following(session: string | null): ArcsCardSession {
  return { session, lineOf: () => null };
}
const NOBODY = following(null);

/** The golden frame with its first project's cycles replaced. */
function withCycles(cycles: CycleWire[]): WorkspacesChangesetSnapshot {
  return {
    ...DATA,
    projects: [{ ...DATA.projects[0]!, cycles }, ...DATA.projects.slice(1)],
  };
}

/** The golden cycle with its entries rewritten. */
function cycleWith(
  entries: CycleEntryWire[],
  rest: Partial<CycleWire> = {},
): CycleWire {
  return { ...GOLDEN_CYCLE, entries, ...rest };
}

function cycleOf(snapshot: WorkspacesChangesetSnapshot, followed: string | null = null): CycleRead {
  return projectArcsCard(snapshot, following(followed)).cycles[0]!;
}

describe("projectArcsCard — no cycles", () => {
  test("projects exactly the rows the card drew before cycles", () => {
    const bare = {
      ...DATA,
      projects: DATA.projects.map(({ cycles: _cycles, ...rest }) => rest),
    };
    const projection = projectArcsCard(bare, NOBODY);
    expect(projection.cycles).toEqual([]);
    expect(projection.arcs).toEqual(arcRowsFromSnapshot(bare));
    expect(projection.plans).toEqual(documentArcRowsFromSnapshot(bare));
    expect(projection.arcs.length).toBeGreaterThan(0);
    expect(projection.empty).toBe(false);
  });

  test("an empty frame is empty", () => {
    const projection = projectArcsCard({ projects: [] }, NOBODY);
    expect(projection).toEqual({
      cycles: [],
      rows: { arcs: new Map(), plans: new Map() },
      arcs: [],
      plans: [],
      questions: [],
      lists: [],
      shelved: [],
      completed: [],
      dropped: [],
      closedMore: [],
      empty: true,
    });
  });
});

describe("projectArcsCard — an arc is drawn once", () => {
  test("a live arc a running entry names is in its cycle and not in the loose list", () => {
    const projection = projectArcsCard(DATA, NOBODY);
    expect(arcRowsFromSnapshot(DATA).map((r) => r.ownerId)).toContain(RUNNING_KEY);
    expect(projection.arcs.map((r) => r.ownerId)).not.toContain(RUNNING_KEY);

    const running = cycleOf(DATA).entries.find((e) => e.n === 2);
    expect(running?.arcEntry?.owner_id).toBe(RUNNING_KEY);
    // The row behind it is still found, for the entry's verbs.
    expect(projection.rows.arcs.get(running!.ownerId!)?.ownerId).toBe(RUNNING_KEY);
  });

  test("the loose arcs keep their order, less the one drawn", () => {
    const projection = projectArcsCard(DATA, NOBODY);
    expect(projection.arcs).toEqual(
      arcRowsFromSnapshot(DATA).filter((r) => r.ownerId !== RUNNING_KEY),
    );
    // No golden entry names a branchless arc, so every paperwork row stays.
    expect(projection.plans).toEqual(documentArcRowsFromSnapshot(DATA));
  });

  test("the match is on the owner key, never on the arc's name", () => {
    // The same name under another generation's key is another arc.
    const other = cycleWith(
      GOLDEN_CYCLE.entries.map((e) =>
        e.n === 2 ? { ...e, owner_id: "tugarc/fix-join#999-ffffff" } : e,
      ),
    );
    const projection = projectArcsCard(withCycles([other]), NOBODY);
    expect(projection.arcs.map((r) => r.ownerId)).toContain(RUNNING_KEY);
    const running = cycleOf(withCycles([other])).entries.find((e) => e.n === 2);
    expect(running?.arcEntry).toBeNull();
  });

  test("a branchless arc a running entry names leaves the paperwork list", () => {
    const planKey = DATA.projects[0]!.document_arcs![0]!.owner_id;
    const cycle = cycleWith(
      GOLDEN_CYCLE.entries.map((e) =>
        e.n === 2 ? { ...e, owner_id: planKey } : e,
      ),
    );
    const snapshot = withCycles([cycle]);
    const projection = projectArcsCard(snapshot, NOBODY);
    expect(projection.plans.map((r) => r.entry.owner_id)).not.toContain(planKey);
    expect(projection.plans.length).toBe(documentArcRowsFromSnapshot(snapshot).length - 1);

    const running = cycleOf(snapshot).entries.find((e) => e.n === 2);
    if (running === undefined) throw new Error("expected the entry");
    expect(running.planEntry?.owner_id).toBe(planKey);
    // Its track comes from the paperwork's counters.
    expect(running.track?.steps).toMatchObject({ done: 1, total: 5 });
    // And its paperwork row is found, for the entry's verbs.
    expect(projection.rows.plans.get(planKey)?.entry.owner_id).toBe(planKey);
  });

  test("a cycle carried by two projects is one cycle", () => {
    const twice: WorkspacesChangesetSnapshot = {
      ...DATA,
      projects: [
        DATA.projects[0]!,
        { ...DATA.projects[1]!, cycles: [GOLDEN_CYCLE] },
      ],
    };
    expect(projectArcsCard(twice, NOBODY).cycles.length).toBe(1);
  });
});

describe("projectArcsCard — a cycle is the one reading of it", () => {
  test("carries the cycle's id, its name and how much has landed", () => {
    const read = cycleOf(DATA);
    expect(read.id).toBe("3f9a1c2e");
    expect(read.name).toBe("Arc hardening");
    expect(read.landedText).toBe("1/4 landed");
    expect(read.entries.map((e) => e.state)).toEqual(["joined", "running", "ready", "waiting"]);
  });

  test("the followed session is the cycle's session: its running entry is here", () => {
    const followed = cycleOf(DATA, BOUND);
    expect(followed.entries[1]!.where).toBe("here");
    expect(followed.now?.n).toBe(2);
  });

  test("a running entry bound to any other session is elsewhere", () => {
    const other = cycleOf(DATA, "sess-other");
    expect(other.entries[1]!.where).toBe("elsewhere");
    expect(other.now).toBeNull();
  });

  // [B06] A card that follows no session used to read a bound running entry as
  // plain "Running". The one projection has one answer for every surface: an
  // entry bound to a session that is not the surface's is elsewhere.
  test("with no session followed, a bound running entry is elsewhere and nothing runs now", () => {
    const none = cycleOf(DATA);
    expect(none.entries[1]!.where).toBe("elsewhere");
    expect(none.now).toBeNull();
  });

  test("a finished cycle keeps its place among the open cycles until it is moved", () => {
    const joined = GOLDEN_CYCLE.entries.map((e) => ({ ...e, state: "joined" as const }));
    const done = cycleWith(joined, { finished: true, landed: joined.length });
    const projection = projectArcsCard(withCycles([done]), NOBODY);
    expect(projection.cycles.map((c) => c.id)).toEqual(["3f9a1c2e"]);
    expect(projection.cycles[0]!.finished).toBe(true);
    expect(projection.completed).toEqual([]);
    // A cycle still under way is not finished.
    expect(cycleOf(DATA).finished).toBe(false);
  });

  test("a shelved cycle is in no tray, and its arcs do not fall to the loose list", () => {
    const shelved = { ...GOLDEN_CYCLE, shelved: "2026-11-30T09:00:00Z" };
    const other = cycleWith([GOLDEN_CYCLE.entries[2]!], { id: "0000aaaa", name: "Other" });
    const projection = projectArcsCard(withCycles([shelved, other]), NOBODY);
    expect(projection.cycles.map((c) => c.id)).toEqual(["0000aaaa"]);
    expect(projection.arcs.map((r) => r.ownerId)).not.toContain(RUNNING_KEY);
    // It is listed apart, with what its row in the disclosure reads.
    expect(projection.shelved).toEqual([
      {
        id: "3f9a1c2e",
        name: "Arc hardening",
        project: DATA.projects[0]!.display_name,
        dir: GOLDEN_CYCLE.project_dir,
        landedText: "1/4 landed",
        landed: 1,
        total: 4,
        questions: 0,
        checked: 0,
        items: 0,
        stubs: 0,
        // An arc is running on it, so Drop All has nothing to drop yet.
        drops: null,
      },
    ]);
    // Unshelved, it is drawn again.
    const back = projectArcsCard(withCycles([GOLDEN_CYCLE, other]), NOBODY);
    expect(back.cycles.map((c) => c.id)).toEqual(["3f9a1c2e", "0000aaaa"]);
    expect(back.shelved).toEqual([]);
  });

  test("a card with only shelved cycles is not empty: the disclosure is what it draws", () => {
    const shelved = { ...GOLDEN_CYCLE, shelved: "2026-11-30T09:00:00Z" };
    const projection = projectArcsCard(withCycles([shelved]), NOBODY);
    expect(projection.cycles).toEqual([]);
    expect(projection.shelved.map((s) => s.id)).toEqual(["3f9a1c2e"]);
    expect(projection.empty).toBe(false);
  });

  test("a shelved cycle's row counts the scoped work, and its stubs beside it", () => {
    const promised = {
      ...GOLDEN_CYCLE,
      shelved: "2026-11-30T09:00:00Z",
      entries: [
        ...GOLDEN_CYCLE.entries,
        { ...GOLDEN_CYCLE.entries[3]!, n: 9, state: "stub" as const, stub: { text: "the motion pass", brief: "briefs/roadmap-brief.md" } },
      ],
    };
    expect(projectArcsCard(withCycles([promised]), NOBODY).shelved[0]!.landedText).toBe("1/4 landed · 1 stub");
  });
});

describe("projectArcsCard — closed cycles", () => {
  /** The golden frame with its first project's closed cycles and remainder set. */
  function withClosed(closed: CycleWire[], more?: number): WorkspacesChangesetSnapshot {
    const first = { ...DATA.projects[0]!, closed_cycles: closed };
    if (more !== undefined) first.closed_more = more;
    return { ...DATA, projects: [first, ...DATA.projects.slice(1)] };
  }
  const closedCycle = (id: string, name: string, landed: number, closedAt: string): CycleWire => ({
    ...GOLDEN_CYCLE,
    id,
    name,
    landed,
    closed_at: closedAt,
  });

  test("a partly dropped cycle is Completed, and one with nothing landed is Dropped", () => {
    const partly = closedCycle("0000c001", "Share Turns", 1, "2026-11-20T10:00:00Z");
    const none = closedCycle("0000d001", "Abandoned", 0, "2026-11-21T10:00:00Z");
    const projection = projectArcsCard(withClosed([partly, none]), NOBODY);
    expect(projection.completed.map((c) => c.id)).toEqual(["0000c001"]);
    expect(projection.dropped.map((c) => c.id)).toEqual(["0000d001"]);
    expect(projection.completed[0]).toEqual({
      id: "0000c001",
      name: "Share Turns",
      project: DATA.projects[0]!.display_name,
      dir: GOLDEN_CYCLE.project_dir,
      landedText: `1/${GOLDEN_CYCLE.entries.length} landed`,
      closedAt: "2026-11-20T10:00:00Z",
      cycle: partly,
    });
    // A closed cycle is in no tray: the open cycles are what they were.
    expect(projection.cycles.map((c) => c.id)).toEqual(
      projectArcsCard(DATA, NOBODY).cycles.map((c) => c.id),
    );
  });

  test("a cycle whose only finished work is an answered question is Completed", () => {
    const base = closedCycle("0000c002", "Which Reader", 0, "2026-11-22T10:00:00Z");
    const answered: CycleWire = {
      ...base,
      entries: [
        { ...base.entries[0]!, state: "dropped" },
        { ...base.entries[1]!, state: "done", kind: "spike" },
      ],
    };
    const projection = projectArcsCard(withClosed([answered]), NOBODY);
    expect(projection.completed.map((c) => c.id)).toEqual(["0000c002"]);
    expect(projection.dropped).toEqual([]);
  });

  test("a closed cycle's row counts the scoped work, and its stubs beside it", () => {
    const base = closedCycle("0000c001", "Share Turns", 1, "2026-11-20T10:00:00Z");
    const promised: CycleWire = {
      ...base,
      entries: [...base.entries, { ...base.entries[3]!, n: 9, state: "stub" }],
      stubs: 1,
    };
    const projection = projectArcsCard(withClosed([promised]), NOBODY);
    expect(projection.completed[0]!.landedText).toBe(`1/${GOLDEN_CYCLE.entries.length} landed · 1 stub`);
  });

  test("both folds are newest closed first", () => {
    const a = closedCycle("0000c001", "A", 1, "2026-11-20T10:00:00Z");
    const b = closedCycle("0000c002", "B", 2, "2026-11-25T10:00:00Z");
    const c = closedCycle("0000c003", "C", 1, "2026-11-22T10:00:00Z");
    const x = closedCycle("0000d001", "X", 0, "2026-11-01T10:00:00Z");
    const y = closedCycle("0000d002", "Y", 0, "2026-11-03T10:00:00Z");
    const projection = projectArcsCard(withClosed([a, x, b, y, c]), NOBODY);
    expect(projection.completed.map((r) => r.name)).toEqual(["B", "C", "A"]);
    expect(projection.dropped.map((r) => r.name)).toEqual(["Y", "X"]);
  });

  test("the frame's remainder carries, once per project", () => {
    const a = closedCycle("0000c001", "A", 1, "2026-11-20T10:00:00Z");
    const projection = projectArcsCard(withClosed([a], 7), NOBODY);
    expect(projection.closedMore).toEqual([
      { project: DATA.projects[0]!.display_name, dir: DATA.projects[0]!.project_dir, count: 7, read: 1 },
    ]);
    expect(projectArcsCard(withClosed([a]), NOBODY).closedMore).toEqual([]);
  });

  test("a read page follows the frame's list, and its remainder replaces the frame's", () => {
    const a = closedCycle("0000c001", "A", 1, "2026-11-20T10:00:00Z");
    const b = closedCycle("0000c002", "B", 1, "2026-11-10T10:00:00Z");
    const x = closedCycle("0000d001", "X", 0, "2026-11-01T10:00:00Z");
    const dir = DATA.projects[0]!.project_dir;
    const paged = projectArcsCard(withClosed([a], 7), NOBODY, new Map([[dir, { cycles: [a, b, x], more: 4, next: 4 }]]));
    expect(paged.completed.map((r) => r.name)).toEqual(["A", "B"]);
    expect(paged.dropped.map((r) => r.name)).toEqual(["X"]);
    expect(paged.closedMore).toEqual([{ project: DATA.projects[0]!.display_name, dir, count: 4, read: 4 }]);
    const done = projectArcsCard(withClosed([a], 7), NOBODY, new Map([[dir, { cycles: [b], more: 0, next: 2 }]]));
    expect(done.closedMore).toEqual([]);
  });

  test("a card with only closed cycles is not empty", () => {
    const only: WorkspacesChangesetSnapshot = {
      projects: [
        {
          ...DATA.projects[0]!,
          changesets: [],
          document_arcs: [],
          cycles: [],
          closed_cycles: [closedCycle("0000d001", "X", 0, "2026-11-01T10:00:00Z")],
        },
      ],
    };
    const projection = projectArcsCard(only, NOBODY);
    expect(projection.cycles).toEqual([]);
    expect(projection.dropped.map((c) => c.id)).toEqual(["0000d001"]);
    expect(projection.empty).toBe(false);
  });
});

describe("projectArcsCard — lineage and the keeper, from the wire", () => {
  // The golden cycle, its entries coming from four sketches: B follows A with
  // a proposal waiting, C was confirmed as a want of its own, D follows C.
  const at = "2026-11-22T12:00:00Z";
  const lineage = cycleWith(
    GOLDEN_CYCLE.entries.map((e) => ({ ...e, from: [["A"], ["B"], ["C"], ["D"]][e.n - 1]! })),
    {
      sketches: [
        GOLDEN_CYCLE.sketches![0]!,
        {
          letter: "B",
          id: "1b2c3d4e",
          added: at,
          want: "Tell the join's failures apart.",
          follows: "A",
          proposal: { reason: "It is separate work.", by: "keeper", at },
        },
        {
          letter: "C",
          id: "2c3d4e5f",
          added: at,
          want: "Offer a retry.",
          confirmed: { reason: "A retry was asked for on its own.", at: "2026-11-23T09:00:00Z" },
        },
        { letter: "D", id: "3d4e5f60", added: at, want: "Retry twice.", follows: "C" },
      ],
      acts: [
        {
          id: "00000000000000b1",
          at,
          kind: "propose",
          subject: { on: "sketch", letter: "B" },
          what: "Proposed sketch B as a want of its own",
          why: "It is separate work.",
          evidence: [{ session: BOUND, turn: 6 }, { session: BOUND }],
        },
        ...GOLDEN_CYCLE.acts!,
        { id: "00000000000000b2", at, kind: "stale", subject: { on: "cycle" }, what: "Said the briefs ahead are stale" },
        { id: "00000000000000b3", at, kind: "remove-queued", subject: { on: "entry", n: 9 }, what: "Took old off the queue" },
      ],
    },
  );
  const projection = projectArcsCard(withCycles([lineage]), NOBODY);
  const read = projection.cycles[0]!;
  const sketch = (letter: string) => read.sketches.find((s) => s.letter === letter)!;

  test("each sketch's line runs back to its want, and takes its want's colour", () => {
    expect(read.chains.get("B")).toEqual(["A", "B"]);
    expect(read.chains.get("C")).toEqual(["C"]);
    expect(read.chains.get("D")).toEqual(["C", "D"]);
    expect(["A", "B", "C", "D"].map((l) => read.hues.get(l))).toEqual([1, 1, 2, 2]);
  });

  test("a waiting proposal is the row's reason, and a confirmed one says when", () => {
    expect(sketch("B").follows).toBe("A");
    expect(sketch("B").proposed).toBe("It is separate work.");
    expect(sketch("B").confirmed).toBeUndefined();
    expect(sketch("C").follows).toBeUndefined();
    expect(sketch("C").proposed).toBe("A retry was asked for on its own.");
    expect(sketch("C").confirmed).toBe(cycleWhenText("2026-11-23T09:00:00Z"));
    // A sketch that only follows has nothing to answer.
    expect(sketch("D").proposed).toBeUndefined();
  });

  test("a sketch carries its record's id, and a letter with no sketch behind it has none", () => {
    expect(sketch("B").id).toBe("1b2c3d4e");
    const bare = projectArcsCard(withCycles([cycleWith(GOLDEN_CYCLE.entries.map((e) => ({ ...e, from: ["Z"] })), { sketches: [] })]), NOBODY);
    expect(bare.cycles[0]!.sketches.map((s) => [s.letter, s.id])).toEqual([["Z", undefined]]);
  });

  test("a sketch's earlier versions are whole, newest first, each with its own id", () => {
    const versions = sketch("A").versions!;
    expect(versions.map((v) => v.id)).toEqual(["0a1b2c3d:v1"]);
    expect(versions[0]!.want).toBe("See every arc of a cycle.");
    expect(versions[0]!.text.startsWith(versions[0]!.want)).toBe(true);
    expect(versions[0]!.source).toBeUndefined();
    expect(sketch("B").versions).toBeUndefined();
  });

  test("an act hangs on the row its subject names, under its own id", () => {
    const acts = read.keeper.acts;
    expect(acts.map((a) => [a.id, a.on])).toEqual([
      ["00000000000000b1", sketchKey("B")],
      ["5c1e0a9b3d7f2468", entryKey(2)],
    ]);
    expect(acts[0]!.mark).toBe("Proposed by the keeper");
    expect(acts[0]!.why).toBe("It is separate work.");
    // Evidence that names no turn has no line to draw.
    expect(acts[0]!.evidence).toEqual([{ session: BOUND, turn: 6, said: "" }]);
    expect(acts[1]!.mark).toBe("Matched by the keeper");
  });

  test("an act with no subject, on the cycle, or on a row the cycle lacks is on no row", () => {
    const ids = read.keeper.acts.map((a) => a.id);
    expect(ids).not.toContain("00000000000000b2");
    expect(ids).not.toContain("00000000000000b3");
    expect(read.keeper.acts.length).toBe(2);
  });

  test("a correction is held on what it concerns, with the words said there", () => {
    expect(read.keeper.pins).toEqual([
      {
        on: sketchKey("A"),
        holds: "The keeper will not write sketch A from its turns again",
        source: { session: BOUND, turn: 14, said: "Leave sketch A as I wrote it." },
      },
    ]);
  });

  test("every cycle on the card names its project, by the project's display name", () => {
    expect(projection.cycles.length).toBeGreaterThan(0);
    const names = new Map(DATA.projects.map((p) => [p.project_dir, p.display_name]));
    for (const cycle of projection.cycles) {
      expect(cycle.project).toBe(names.get(cycle.projectDir)!);
    }
  });

  test("the card knows each cycle's checkout, which an answer to a proposal names", () => {
    const drawn = projection.cycles.find((c) => c.id === lineage.id)!;
    expect(drawn.projectDir).toBe("/Users/dev/src/tugtool");
    expect(cycleProposalAction("own")).toBe("cycle_confirm_want");
    expect(cycleProposalAction("follows")).toBe("cycle_keep_following");
    expect(cycleProposalParams(drawn.projectDir, drawn.id, "B")).toEqual({
      project_dir: "/Users/dev/src/tugtool",
      cycle: "3f9a1c2e",
      letter: "B",
    });
  });
});

describe("projectArcsCard — a cycle of one", () => {
  test("is a cycle like any other: its name, its map and its sketch", () => {
    const solo = cycleWith([GOLDEN_CYCLE.entries[1]!]);
    const read = cycleOf(withCycles([solo]));
    expect(read.id).toBe(GOLDEN_CYCLE.id);
    expect(read.name).toBe(GOLDEN_CYCLE.name);
    expect(read.landedText).toBe("0/1 landed");
    expect(read.tiles.map((t) => t.n)).toEqual([GOLDEN_CYCLE.entries[1]!.n]);
    expect(read.sketches.length).toBe(GOLDEN_CYCLE.sketches?.length ?? 0);
    expect(read.seals.length).toBe(read.sketches.length);
    expect(read.entries[0]!.title).toBe("Fix the join");
    expect(read.entries[0]!.arcEntry?.owner_id).toBe(RUNNING_KEY);
    // Its arc is still drawn once.
    expect(
      projectArcsCard(withCycles([solo]), NOBODY).arcs.map((r) => r.ownerId),
    ).not.toContain(RUNNING_KEY);
  });

  test("a second entry makes it a cycle of two, in the same shape", () => {
    const two = cycleWith(GOLDEN_CYCLE.entries.slice(0, 2));
    expect(cycleOf(withCycles([two])).landedText).toBe("1/2 landed");
  });

  test("a cycle with no entry draws nothing", () => {
    const projection = projectArcsCard(withCycles([cycleWith([])]), NOBODY);
    expect(projection.cycles).toEqual([]);
  });

  test("cycles keep the frame's order", () => {
    const first = cycleWith([GOLDEN_CYCLE.entries[0]!], { id: "aaaaaaaa" });
    const projection = projectArcsCard(withCycles([first, GOLDEN_CYCLE]), NOBODY);
    expect(projection.cycles.map((c) => c.id)).toEqual(["aaaaaaaa", "3f9a1c2e"]);
  });
});

describe("cycleEntryRows", () => {
  test("holds every arc row and every paperwork row by owner key", () => {
    const rows = cycleEntryRows(DATA);
    expect([...rows.arcs.keys()].sort()).toEqual(
      arcRowsFromSnapshot(DATA).map((r) => r.ownerId).sort(),
    );
    expect([...rows.plans.keys()].sort()).toEqual(
      documentArcRowsFromSnapshot(DATA).map((r) => r.entry.owner_id).sort(),
    );
    expect(rows.arcs.get(RUNNING_KEY)?.projectDir).toBe(DATA.projects[0]!.project_dir);
  });
});

describe("listArcsCard — the rows the arrows walk", () => {
  const projection = projectArcsCard(DATA, NOBODY);

  test("the loose arcs lead the paperwork, and a cycle is no row of the list", () => {
    const items = listArcsCard(projection);
    expect(items.map((i): string => i.kind)).toEqual([
      ...projection.arcs.map(() => "arc"),
      ...projection.plans.map(() => "plan"),
    ]);
    // The arc a cycle draws is not walked a second time.
    expect(items.some((i) => i.kind === "arc" && i.row.ownerId === RUNNING_KEY)).toBe(false);
  });

  test("every row has an id of its own, and an arc row keeps its bare owner key", () => {
    const items = listArcsCard(projection);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    for (const item of items) {
      if (item.kind === "arc") expect(item.id).toBe(item.row.ownerId);
    }
  });

  test("with no cycles the list is the arcs and the paperwork, from index 0", () => {
    const bare = projectArcsCard(withCycles([]), NOBODY);
    const items = listArcsCard(bare);
    expect(items.map((i): string => i.kind)).toEqual([
      ...bare.arcs.map(() => "arc"),
      ...bare.plans.map(() => "plan"),
    ]);
  });
});

describe("projectArcsCard — the project's own questions and lists", () => {
  const AT = "2026-12-20T00:00:00Z";
  const spike = (id: string, options: string[]): SpikeWire => ({
    id,
    title: `Question ${id}`,
    question: `Question ${id}`,
    state: "open",
    effect: "blocks",
    options: options.map((label, i) => ({ n: i + 1, label })),
    created: AT,
    updated: AT,
  });
  const list = (id: string, state: ChecklistWire["state"], items: ChecklistWire["items"][number]["state"][]): ChecklistWire => ({
    id,
    name: `List ${id}`,
    state,
    ordered: false,
    items: items.map((s, i) => ({ n: i + 1, text: `Item ${i + 1}`, state: s })),
    created: AT,
    updated: AT,
  });
  const project = { ...DATA.projects[0]!, cycles: [], closed_cycles: [], changesets: [], document_arcs: [], display_name: "one" };
  const snapshot: WorkspacesChangesetSnapshot = {
    projects: [
      {
        ...project,
        project_dir: "/one",
        spikes: [spike("s1", ["A", "B"]), spike("s2", [])],
        checklists: [list("bugs", "standing", ["open", "done", "open"]), list("l1", "open", ["open"])],
      },
      // The same repository under another spelling, and a list of its own.
      {
        ...project,
        project_dir: "/two",
        display_name: "two",
        spikes: [spike("s1", ["A", "B"])],
        checklists: [list("empty", "standing", [])],
      },
    ],
  };
  const projection = projectArcsCard(snapshot, NOBODY);

  test("each is one row, in frame order, naming its project and how it stands", () => {
    expect(projection.questions.map((q) => [q.id, q.title, q.note, q.dir])).toEqual([
      ["s1", "Question s1", "one · 2 options", "/one"],
      ["s2", "Question s2", "one · no options yet", "/one"],
    ]);
    expect(projection.lists.map((l) => [l.id, l.title, l.note, l.dir])).toEqual([
      ["bugs", "List bugs", "one · standing · 2 open", "/one"],
      ["l1", "List l1", "one · 1 open", "/one"],
      ["empty", "List empty", "two · standing · nothing open", "/two"],
    ]);
  });

  test("a card with nothing else is not empty, and neither is a row of the arcs", () => {
    expect(projection.empty).toBe(false);
    expect(listArcsCard(projection)).toEqual([]);
  });

  test("a drop says what goes with it", () => {
    expect(ownDropWords(projection.questions[0]!)).toBe("Drop this question without an answer? Nothing undrops.");
    expect(projection.lists.map(ownDropWords)).toEqual([
      "Drop this list and its 2 open items? Nothing undrops.",
      "Drop this list and its open item? Nothing undrops.",
      "Drop this list? Nothing undrops.",
    ]);
  });
});

describe("projectArcsCard — an arc opened before its entry names it", () => {
  const plan = DATA.projects[0]!.document_arcs![0]!;

  /** The golden cycle with entry 2 not started, queued under `name`. */
  function queuedAs(name: string): WorkspacesChangesetSnapshot {
    return withCycles([
      cycleWith(
        GOLDEN_CYCLE.entries.map((e) => {
          if (e.n !== 2) return e;
          const { owner_id: _owner, bound_session: _bound, ...rest } = e;
          return { ...rest, name, state: "ready" as const };
        }),
      ),
    ]);
  }

  test("the arc is drawn in its cycle, and the entry reads as running", () => {
    const snapshot = queuedAs(plan.display_name);
    const projection = projectArcsCard(snapshot, NOBODY);
    expect(projection.plans.map((r) => r.entry.owner_id)).not.toContain(plan.owner_id);
    const entry = projection.cycles[0]!.entries.find((e) => e.n === 2);
    expect(entry?.state).toBe("running");
    expect(entry?.planEntry?.owner_id).toBe(plan.owner_id);
  });

  test("an entry queued under a name no live arc wears is left as it is", () => {
    const snapshot = queuedAs("no-such-arc");
    const projection = projectArcsCard(snapshot, NOBODY);
    expect(projection.plans.map((r) => r.entry.owner_id)).toContain(plan.owner_id);
    expect(projection.cycles[0]!.entries.find((e) => e.n === 2)?.state).toBe("ready");
  });
});
