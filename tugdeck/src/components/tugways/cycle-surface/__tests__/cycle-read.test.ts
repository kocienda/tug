/**
 * cycle-read — the one projection of a cycle, over the golden frame and small
 * cycles built from it.
 *
 * These are the cycle rules the shade's model and the Cycles & Arcs card's
 * projection each held, asserted on the one function that replaces both.
 * Where the two disagreed the one answer is asserted and the change is named
 * at the assertion.
 *
 * Covered: here and elsewhere through the session's line, a running entry
 * bound to nobody, a running entry's arc among branches and paperwork, waits,
 * the sentences and the tiles, an entry's own name, every sketch's row and
 * seal, the list's order, lineage as the wire has it, the header and the
 * footer's facts at start, midway and rest, and the keeper's parts.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import { standInCycle } from "@/components/tugways/cards/session-cycle-shade-model";
import { CYCLE_MAP_PORT, entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type {
  ArcChangesetEntry,
  CycleEntryWire,
  CycleWire,
  WorkspacesChangesetSnapshot,
  SpikeWire,
} from "@/lib/changeset-types";

import {
  cycleArcLookup,
  cycleDropAllItems,
  cycleEntryBriefing,
  cycleDropAllWords,
  cycleFinishedWords,
  cycleMayShelve,
  cycleDropName,
  cycleMayDrop,
  cycleWhenText,
  NO_CYCLE_ARCS,
  readCycle,
  type CycleReadContext,
} from "../cycle-read";

const DATA = golden as WorkspacesChangesetSnapshot;
const GOLDEN = DATA.projects[0]!.cycles![0]!;

/** Bound on the golden's running entry, and the cycle's writer. */
const WRITER = "sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901";
const OWNER = "tugarc/fix-join#1723500000000-a1b2c3";
const STRANGER = "sess-stranger";

const noLines = (): string | null => null;
const LOOKUP = cycleArcLookup(DATA);

/** A Session card bound to the golden's running arc. */
const ctx = (over: Partial<CycleReadContext> = {}): CycleReadContext => ({
  session: WRITER,
  boundOwnerId: OWNER,
  lookup: LOOKUP,
  lineOf: noLines,
  whenOf: (iso) => iso,
  ...over,
});

/** A surface whose session is another one, bound to no arc. */
const away = (over: Partial<CycleReadContext> = {}): CycleReadContext =>
  ctx({ session: STRANGER, boundOwnerId: null, ...over });

const entry = (n: number, state: CycleEntryWire["state"], over: Partial<CycleEntryWire> = {}): CycleEntryWire => ({
  n,
  brief: `briefs/${n}.md`,
  waits: [],
  added: "2026-11-20T10:00:00Z",
  state,
  ...over,
});

const cycle = (entries: CycleEntryWire[], over: Partial<CycleWire> = {}): CycleWire => ({
  ...GOLDEN,
  id: "0000beef",
  name: "Small",
  entries,
  sketches: [],
  landed: entries.filter((e) => e.state === "joined").length,
  ...over,
});

/** The golden cycle with some entries rewritten. */
const goldenWith = (rewrite: (e: CycleEntryWire) => CycleEntryWire, over: Partial<CycleWire> = {}): CycleWire => ({
  ...GOLDEN,
  entries: GOLDEN.entries.map(rewrite),
  ...over,
});

describe("the sessions of an entry", () => {
  const at = "2026-12-20T10:00:00Z";
  const arc = { name: "a", created: at };
  const only = (e: CycleEntryWire) => readCycle(cycle([e]), away()).entries[0]!;

  test("a running arc has its live session and no record of who worked it", () => {
    const read = only(entry(1, "running", { arc, bound_session: "s-live", worked_by: [{ session_id: "s-old", at }] }));
    expect(read.session).toBe("s-live");
    expect(read.workedBy).toBeUndefined();
  });

  test("a landed arc names each session that worked it, and none as live", () => {
    const read = only(
      entry(1, "joined", {
        arc,
        worked_by: [
          { session_id: "s-1", callsign: "able-ant", at },
          { session_id: "s-2", at },
        ],
      }),
    );
    expect(read.session).toBeUndefined();
    expect(read.workedBy).toEqual([
      { session: "s-1", callsign: "able-ant", at },
      { session: "s-2", at },
    ]);
  });

  test("a landed arc whose sessions are private or were never recorded names none", () => {
    expect(only(entry(1, "joined", { arc })).workedBy).toBeUndefined();
    expect(only(entry(1, "joined", { arc, worked_by: [] })).workedBy).toBeUndefined();
  });

  test("the session that queued it is named with its turn when there is one", () => {
    expect(only(entry(1, "ready", { kind: "arc", stated_by: { session: "s-q", turn: 3 } })).startedFrom).toEqual({
      session: "s-q",
      turn: 3,
      subject: { cycle: "0000beef", entry: 1 },
    });
    expect(only(entry(1, "ready", { stated_by: { session: "s-q" } })).startedFrom).toEqual({ session: "s-q" });
    expect(only(entry(1, "ready")).startedFrom).toBeUndefined();
  });
});

describe("here and elsewhere", () => {
  const running = (c: CycleReadContext) => readCycle(GOLDEN, c).entries[1]!;

  test("the bound arc's entry is here, whatever segment the frame names", () => {
    expect(running(ctx({ session: "sess-rotated" })).where).toBe("here");
  });

  test("an entry bound to this session's segment is here", () => {
    expect(running(ctx({ boundOwnerId: null })).where).toBe("here");
    // The sidebar card passes the session it follows and knows no bound arc.
    expect(running({ session: WRITER, lookup: LOOKUP, lineOf: noLines }).where).toBe("here");
  });

  test("an entry bound to a sibling segment is here through the line", () => {
    const lineOf = (id: string): string | null => (id === WRITER || id === "sess-sibling" ? "line-1" : null);
    expect(running(ctx({ session: "sess-sibling", boundOwnerId: null, lineOf })).where).toBe("here");
    // A segment whose line is the other id itself.
    expect(running(ctx({ session: "line-1", boundOwnerId: null, lineOf })).where).toBe("here");
    expect(running(ctx({ session: STRANGER, boundOwnerId: null, lineOf })).where).toBe("elsewhere");
  });

  test("an entry bound to another session is elsewhere", () => {
    expect(running(away()).where).toBe("elsewhere");
    expect(running(away()).sentence).toBe("Running in another session");
    expect(running(ctx({ session: null, boundOwnerId: null })).where).toBe("elsewhere");
  });

  test("a running entry bound to nobody is running with no one to name", () => {
    const { bound_session: _s, bound_callsign: _c, ...unbound } = GOLDEN.entries[1]!;
    const read = readCycle(cycle([unbound]), away());
    expect(read.entries[0]!.where).toBe("unbound");
    expect(read.entries[0]!.sentence).toBe("Running");
  });

  test("a cycle names its project only when the surface gives one", () => {
    expect(readCycle(GOLDEN, ctx()).project).toBeUndefined();
    expect(readCycle(GOLDEN, ctx({ project: "" })).project).toBeUndefined();
    expect(readCycle(GOLDEN, ctx({ project: "tugtool" })).project).toBe("tugtool");
  });

  test("a spike and a checklist are read by their own names, and the server says which waits are met", () => {
    const { spikes, checklists } = DATA.projects[0]!;
    const work = { brief: "", added: "2026-12-20T10:00:00Z" };
    const read = readCycle(
      cycle([
        entry(1, "done", { ...work, kind: "spike", work_id: spikes![0]!.id, spike: spikes![0]! }),
        entry(2, "ready", { ...work, kind: "checklist", work_id: checklists![0]!.id, checklist: checklists![0]! }),
        entry(3, "waiting", { waits: [1, 2], open_waits: [2] }),
        entry(4, "done", { ...work, kind: "checklist", work_id: "00ff00ff" }),
      ]),
      away(),
    );
    expect(read.entries.map((e) => e.title)).toEqual([spikes![0]!.title, "Bugs", "3.md", "Checklist"]);
    expect(read.entries.map((e) => e.sentence)).toEqual(["Answered", "Open", "Blocked by 2", "All settled"]);
    expect(read.entries[2]!.openWaits).toEqual([2]);
    // An answer is a check on the map, and no landing in the count.
    expect(read.tiles[0]!.state).toBe("joined");
    expect(read.landed).toBe(0);
  });

  test("only an entry that has not started may be dropped", () => {
    const states = ["joined", "running", "dropped", "ready", "waiting", "stub"] as const;
    const small = cycle(states.map((state, i) => entry(i + 1, state, state === "waiting" ? { waits: [2] } : {})));
    const may = readCycle(small, away()).entries.map((e) => [e.state, cycleMayDrop(e)]);
    expect(may).toEqual([
      ["joined", false],
      ["running", false],
      ["dropped", false],
      ["ready", true],
      ["waiting", true],
      ["stub", true],
    ]);
  });

  test("only a sketch no entry came from, and not yet dropped, may be dropped", () => {
    const sketch = (letter: string, dropped?: string) => ({
      letter,
      id: `sk-${letter}`,
      added: "2026-11-20T10:00:00Z",
      ...(dropped !== undefined ? { dropped } : {}),
    });
    const small = cycle([entry(1, "dropped", { from: ["A"] })], {
      sketches: [sketch("A"), sketch("B"), sketch("C", "2026-11-21T09:00:00Z")],
    });
    const read = readCycle(small, away());
    // A has an entry, and a dropped entry still names its sketch: the
    // writer refuses the sketch and points at the entry.
    expect(read.sketches.map((s) => [s.letter, s.dropped === true, cycleMayDrop(s)])).toEqual([
      ["A", false, false],
      ["B", false, true],
      ["C", true, false],
    ]);
    // Every sketch has a row to be read and dropped on, entry or none.
    expect(read.keys).toEqual([sketchKey("A"), entryKey(1), sketchKey("B"), sketchKey("C")]);
    expect(cycleDropName(read.sketches[1]!)).toBe("B");
    expect(cycleDropName(read.entries[0]!)).toBe("1");
  });

  test("a finished cycle reads as tugcast says it is, and its band counts what landed and what was dropped", () => {
    const done = readCycle(cycle([entry(1, "joined"), entry(2, "joined"), entry(3, "dropped")], { finished: true }), away());
    expect(done.finished).toBe(true);
    expect(cycleFinishedWords(done)).toBe("Finished: 2 landed, 1 dropped. Nothing is running or waiting, and no stubs are left.");
    // The same entries on a cycle the wire does not call finished, as a
    // closed one is not: no band is offered.
    expect(readCycle(cycle([entry(1, "joined"), entry(2, "dropped")]), away()).finished).toBe(false);
    expect(cycleFinishedWords(readCycle(cycle([entry(1, "joined")]), away()))).toBe(
      "Finished: 1 landed, 0 dropped. Nothing is running or waiting, and no stubs are left.",
    );
    // An answered spike never landed, and a list says its items.
    const kinds = cycle(
      [entry(1, "joined"), entry(2, "done", { kind: "spike", brief: "" }), entry(3, "done", { kind: "checklist", brief: "" })],
      { finished: true, checked: 3, items: 3 },
    );
    expect(cycleFinishedWords(readCycle(kinds, away()))).toBe(
      "Finished: 1 landed, 1 answered, 3/3 checked, 0 dropped. Nothing is running or waiting, and no stubs are left.",
    );
  });

  test("a spike and a checklist are counted beside the arcs, never in them", () => {
    const read = readCycle(
      cycle(
        [
          entry(1, "joined"),
          entry(2, "ready"),
          entry(3, "ready", { kind: "spike", brief: "" }),
          entry(4, "ready", { kind: "checklist", brief: "" }),
        ],
        { questions: 1, checked: 3, items: 7 },
      ),
      away(),
    );
    expect([read.landed, read.total, read.landedText]).toEqual([1, 2, "1/2 landed · 1 open question · 3/7 checked"]);
    // With no arc at all, an answered question still leaves the cycle at rest.
    const answered = readCycle(cycle([entry(1, "done", { kind: "spike", brief: "" })]), away());
    expect([answered.landedText, answered.atRest]).toEqual(["0/0 landed", true]);
  });

  // The same guarantee as when the control was named Close: the rule of where
  // it stands and what it names is unchanged, and Shelve stands with it.
  test("Drop All stands only with no arc running and something left to drop, names what it drops, and Shelve stands with it", () => {
    const sketch = (letter: string, dropped?: string) => ({
      letter,
      id: `sk-${letter}`,
      added: "2026-11-20T10:00:00Z",
      ...(dropped !== undefined ? { dropped } : {}),
    });
    const drops = (wire: ReturnType<typeof cycle>) => cycleDropAllItems(readCycle(wire, away()));

    // One landed, one ready: the ready one is what is left.
    const one = drops(cycle([entry(1, "joined"), entry(2, "ready")]));
    expect(one).toEqual({ entries: [2], sketches: [] });
    expect(cycleDropAllWords(one!)).toBe("Drop entry 2");

    // Waiting entries and a pending sketch go with it; a sketch with an
    // entry and one already dropped do not.
    const several = drops(
      cycle([entry(1, "joined", { from: ["A"] }), entry(2, "ready"), entry(3, "waiting", { waits: [2] }), entry(4, "dropped")], {
        sketches: [sketch("A"), sketch("B"), sketch("C", "2026-11-21T09:00:00Z")],
      }),
    );
    expect(several).toEqual({ entries: [2, 3], sketches: ["B"] });
    expect(cycleDropAllWords(several!)).toBe("Drop entries 2 and 3 and sketch B");
    expect(cycleDropAllWords({ entries: [2, 3, 5], sketches: ["B", "D"] })).toBe("Drop entries 2, 3 and 5 and sketches B and D");
    expect(cycleDropAllWords({ entries: [], sketches: ["B"] })).toBe("Drop sketch B");

    // An arc running: no Drop All and no Shelve, whatever else is left.
    expect(drops(cycle([entry(1, "running"), entry(2, "ready")]))).toBeNull();
    // Nothing left to drop: no Drop All. Such a cycle is closed, or has no entry yet.
    expect(drops(cycle([entry(1, "joined"), entry(2, "dropped")]))).toBeNull();
    expect(drops(cycle([]))).toBeNull();
    // A cycle with only a pending sketch can be closed of it.
    expect(drops(cycle([entry(1, "joined")], { sketches: [sketch("A")] }))).toEqual({ entries: [], sketches: ["A"] });

    // Shelve is offered exactly where Drop All is.
    const shelve = (wire: ReturnType<typeof cycle>) => cycleMayShelve(readCycle(wire, away()));
    expect(shelve(cycle([entry(1, "joined"), entry(2, "ready")]))).toBe(true);
    expect(shelve(cycle([entry(1, "running"), entry(2, "ready")]))).toBe(false);
    expect(shelve(cycle([entry(1, "joined"), entry(2, "dropped")]))).toBe(false);
  });

  test("an arc in another project carries its project and the commit it joined as", () => {
    const landed = entry(1, "joined", {
      name: "folio-site",
      arc: { name: "folio-site", created: "2026-12-14T23:36:24.765Z", project: "/work/tug-site" },
      joined_as: "02e09cd",
    });
    const read = readCycle(cycle([landed, entry(2, "ready")]), away()).entries;
    expect(read[0]!.arcProject).toBe("/work/tug-site");
    expect(read[0]!.joinedAs).toBe("02e09cd");
    expect(read[1]!.arcProject).toBeUndefined();
    expect(read[1]!.joinedAs).toBeUndefined();
  });

  test("an entry whose brief is in another project carries that project, and its tile names it", () => {
    const there = entry(1, "ready", {
      brief: "briefs/site-brief.md",
      project: "/work/tug-site",
      brief_path: "/work/tug-site/briefs/site-brief.md",
      brief_title: "The site",
    });
    const wire = cycle([there, entry(2, "waiting", { brief: "briefs/site-brief.md", waits: [1] })]);
    const read = readCycle(wire, away());
    expect(read.entries[0]).toMatchObject({
      title: "The site",
      brief: "briefs/site-brief.md",
      briefPath: "/work/tug-site/briefs/site-brief.md",
      project: "/work/tug-site",
    });
    expect(read.tiles[0]!.label).toBe("The site · in tug-site · Ready to start");
    // The cycle's own project is left unsaid.
    expect(read.entries[1]!.project).toBeUndefined();
    expect(read.tiles[1]!.label).not.toContain(" · in ");
    // The stale note tells two projects' briefs at one path apart.
    const stale = (briefs: string[]) =>
      readCycle({ ...wire, stale: { at: "2026-11-27T10:00:00Z", landed: [1], briefs } }, away()).keeper.stale?.ahead;
    expect(stale(["briefs/site-brief.md"])).toEqual([2]);
    expect(stale(["/work/tug-site/briefs/site-brief.md"])).toEqual([1]);
  });

  test("an entry that is not running is nowhere", () => {
    expect(readCycle(GOLDEN, ctx()).entries[0]!.where).toBeNull();
  });

  test("a running entry is elsewhere only when the surface's session is not its own", () => {
    const read = (session: string | null) => readCycle(GOLDEN, { session, lookup: LOOKUP, lineOf: noLines });
    expect(read(WRITER).entries[1]!.where).toBe("here");
    expect(read("sess-other").entries[1]!.where).toBe("elsewhere");
    // Where it runs is said in words, never drawn as a dot on the tile.
    expect(read("sess-other").tiles[1]!.label).toBe("Fix the join · Running in another session");
    expect(readCycle(GOLDEN, away()).entries.filter((e) => e.where === "elsewhere").length).toBe(1);
    // [B06] of the one-cycle-surface brief: what "running here" means is the
    // shade's rule on both surfaces. The Cycles & Arcs card's projection drew
    // no dot when it followed no session; the shade's rule calls an entry
    // bound to a session elsewhere whenever that session is not the
    // surface's, and a surface with no session is not it.
    expect(read(null).entries[1]!.where).toBe("elsewhere");
  });
});

describe("a running entry's arc", () => {
  test("its track is its arc row's, found by owner key", () => {
    // The golden's row declares no steps: the arc's line draws the track's
    // phases with no ticks. The map's tile takes no track; it wears the
    // pulsing dot of a working session instead.
    const bare = readCycle(GOLDEN, ctx());
    expect(bare.entries[1]!.arcEntry?.owner_id).toBe(OWNER);
    expect(bare.entries[1]!.ownerId).toBe(OWNER);
    expect(bare.entries[1]!.track?.steps).toBeNull();
    expect(bare.entries[1]!.steps).toEqual([]);

    const steps = [
      { title: "one", status: "done" },
      { title: "two", status: "withdrawn" },
      { title: "three", status: "in progress" },
      { title: "four", status: "pending" },
    ];
    const row: ArcChangesetEntry = { ...(LOOKUP.arcs.get(OWNER) as ArcChangesetEntry), steps };
    const stepped = readCycle(GOLDEN, ctx({ lookup: { arcs: new Map([[OWNER, row]]), plans: new Map() } }));
    // The track's own reading of the ledger: a withdrawn row is a tick of its own.
    expect(stepped.entries[1]!.track?.steps).toMatchObject({ done: 2, total: 4 });
    expect(stepped.entries[1]!.steps).toEqual(steps);
    // Only a running entry reads a row, and only it has a track.
    expect(stepped.entries[0]!.arcEntry).toBeNull();
    expect(stepped.entries[0]!.track).toBeNull();
    expect(stepped.entries.filter((e) => e.track !== null).length).toBe(1);
    // A running entry whose arc is not in the frame has no track.
    expect(readCycle(GOLDEN, ctx({ lookup: NO_CYCLE_ARCS })).entries[1]!.track).toBeNull();
  });

  test("the match is on the owner key, never on the arc's name", () => {
    // The same name under another generation's key is another arc.
    const other = goldenWith((e) => (e.n === 2 ? { ...e, owner_id: "tugarc/fix-join#999-ffffff" } : e));
    const running = readCycle(other, away()).entries[1]!;
    expect(running.arc).toBe("fix-join");
    expect(running.arcEntry).toBeNull();
    expect(running.track).toBeNull();
  });

  test("an arc that is still documents is found too, and its track is its paperwork's", () => {
    // The shade's model looked among arcs with a branch only, so a devising
    // arc had no track there; the card's looked among both. One lookup now.
    const planKey = DATA.projects[0]!.document_arcs![0]!.owner_id;
    const devising = goldenWith((e) => (e.n === 2 ? { ...e, owner_id: planKey } : e));
    const running = readCycle(devising, ctx({ boundOwnerId: planKey })).entries[1]!;
    expect(running.arcEntry).toBeNull();
    expect(running.planEntry?.owner_id).toBe(planKey);
    // Its track comes from the paperwork's counters.
    expect(running.track?.steps).toMatchObject({ done: 1, total: 5 });
    expect(running.where).toBe("here");
  });

  test("the lookup holds each arc once, the first in snapshot order", () => {
    const twice: WorkspacesChangesetSnapshot = { ...DATA, projects: [DATA.projects[0]!, DATA.projects[0]!] };
    const lookup = cycleArcLookup(twice);
    expect(lookup.arcs.size).toBe(LOOKUP.arcs.size);
    expect(lookup.plans.size).toBe(LOOKUP.plans.size);
    expect(lookup.arcs.get(OWNER)).toBe(LOOKUP.arcs.get(OWNER)!);
  });
});

describe("entries and tiles", () => {
  test("a brief's link is its path on disk, and a brief no longer there has none", () => {
    const read = readCycle(
      cycle([entry(1, "ready", { brief_path: "/u/proj/briefs/1.md" }), entry(2, "ready")]),
      ctx(),
    );
    expect(read.entries.map((e) => e.brief)).toEqual(["briefs/1.md", "briefs/2.md"]);
    expect(read.entries.map((e) => e.briefPath)).toEqual(["/u/proj/briefs/1.md", undefined]);
  });

  test("each entry's sentence says how it stands", () => {
    const here = readCycle(GOLDEN, ctx()).entries;
    expect(here.map((e) => e.sentence)).toEqual([
      "Joined",
      "Running in this session",
      "after the release",
      "Blocked by 2, 3",
    ]);
    // A met wait is not named: entry 3 waits on 1, which has joined.
    expect(here[2]!.openWaits).toEqual([]);
    expect(here[3]!.openWaits).toEqual([2, 3]);
  });

  test("a wait already joined, or on a number the cycle does not hold, is not open", () => {
    // [B06] of the one-cycle-surface brief: the shade's model counted a wait
    // on a number the cycle does not hold as open; the card's ignored it,
    // and that is the one answer.
    const fourth = readCycle(goldenWith((e) => (e.n === 4 ? { ...e, waits: [1, 3, 9] } : e)), away()).entries[3]!;
    // 1 has joined, and 9 is not in the cycle.
    expect(fourth.openWaits).toEqual([3]);
    expect(fourth.sentence).toBe("Blocked by 3");
    // The record's waits are kept whole for the map.
    expect(fourth.waits).toEqual([1, 3, 9]);
  });

  test("a ready entry with no note is ready to start, and entries read in number order", () => {
    const read = readCycle(cycle([entry(2, "waiting", { waits: [1] }), entry(1, "ready")]), ctx());
    expect(read.entries.map((e) => e.key)).toEqual([entryKey(1), entryKey(2)]);
    expect(read.entries.map((e) => e.sentence)).toEqual(["Ready to start", "Blocked by 1"]);
  });

  test("tiles carry state, waits and sketches, and no corner dot", () => {
    const here = readCycle(GOLDEN, ctx()).tiles;
    expect(here.map((t) => t.state)).toEqual(["joined", "running", "ready", "waiting"]);
    expect(here[0]!.from).toEqual(["A"]);
    expect(here[1]!.from).toEqual([]);
    expect(here[3]!.waits).toEqual([2, 3]);
    expect(readCycle(GOLDEN, away()).tiles.every((t) => !("elsewhere" in t) && !("dot" in t))).toBe(true);
  });

  describe("spikes and checklists on the map", () => {
    const { spikes, checklists } = DATA.projects[0]!;
    const work = { brief: "", added: "2026-12-20T10:00:00Z" };
    const spike = (n: number, state: CycleEntryWire["state"], over: Partial<CycleEntryWire> = {}, informs = false) =>
      entry(n, state, {
        ...work,
        kind: "spike",
        spike: { ...spikes![0]!, state: state === "done" ? "answered" : "open", effect: informs ? "informs" : "blocks" },
        ...over,
      });
    const list = (n: number, state: CycleEntryWire["state"], items: ("open" | "done" | "dropped" | "sketched")[]) =>
      entry(n, state, {
        ...work,
        kind: "checklist",
        checklist: { ...checklists![0]!, state: "open", items: items.map((s, i) => ({ n: i + 1, text: "x", state: s })) },
      });
    const read = (entries: CycleEntryWire[]) => readCycle(cycle(entries), away());

    test("one waited on is in the graph, and one nothing waits on is on the shelf, apart from the stubs", () => {
      const stub = { text: "the motion pass", brief: "briefs/direction.md" };
      const r = read([
        spike(1, "ready"),
        entry(2, "waiting", { waits: [1] }),
        list(3, "ready", ["open"]),
        entry(4, "stub", { brief: "", stub }),
        spike(5, "ready"),
      ]);
      expect(r.shelves.map((s) => [s.key, s.members])).toEqual([["beside", [3, 5]]]);
      expect(r.planes.stubs.map((s) => s.n)).toEqual([4]);
      expect(r.planes.briefed.map((s) => s.n)).toEqual([1, 2]);
      expect(r.tiles.map((t) => t.kind)).toEqual(["spike", undefined, "checklist", undefined, "spike"]);
      expect(r.tiles[0]!.label).toStartWith("Spike · ");
      expect(r.tiles[0]!.label).toEndWith(" · Waiting for an answer");
    });

    test("a question says where its answer is, and runs on the map while a session finds it", () => {
      const at = (more: Partial<SpikeWire>, over: Partial<CycleEntryWire> = {}) => {
        const made = spike(1, "ready", over);
        const r = read([{ ...made, spike: { ...made.spike!, ...more } }]);
        return [r.entries[0]!.sentence, r.tiles[0]!.state];
      };
      expect(at({})).toEqual(["Waiting for an answer", "ready"]);
      expect(at({ taken_by: "s", taken_live: true })).toEqual(["Running in a session", "running"]);
      expect(at({ taken_by: "s" })).toEqual(["Waiting for an answer", "ready"]);
      expect(at({ taken_by: "s", taken_live: true, lean: 1 })).toEqual(["Ready for your answer", "ready"]);
      expect(at({}, { note: "after the beta" })).toEqual(["after the beta", "ready"]);
    });

    test("answering, dropping or asking again moves no mark", () => {
      const at = (state: CycleEntryWire["state"]) => {
        const r = read([entry(1, "joined"), spike(2, state, { waits: [1] }), entry(3, "waiting", { waits: [2] }), spike(4, state)]);
        return { shelves: r.shelves, waits: r.tiles.map((t) => t.waits) };
      };
      expect(at("done")).toEqual(at("ready"));
      expect(at("dropped")).toEqual(at("ready"));
      expect(at("ready").shelves.map((s) => s.members)).toEqual([[4]]);
    });

    test("a wait on a spike that informs is drawn as that spike's own waits, and the record's stay", () => {
      const r = read([entry(1, "ready"), spike(2, "waiting", { waits: [1] }, true), entry(3, "waiting", { waits: [2] })]);
      expect(r.shelves.map((s) => s.members)).toEqual([[2]]);
      expect(r.tiles[2]!.waits).toEqual([1]);
      expect(r.entries[2]!.waits).toEqual([2]);
    });

    test("an opened spike has its record and the drops still suggested, and an arc says no kind", () => {
      const r = read([spike(1, "done", { suggested: [2] }), entry(2, "ready"), list(3, "ready", ["open"])]);
      expect(r.entries.map((e) => e.kind)).toEqual(["spike", undefined, "checklist"]);
      expect(r.entries[0]!.spike?.id).toBe(spikes![0]!.id);
      expect(r.entries[0]!.suggested).toEqual([2]);
    });

    test("a ready arc is next before an earlier question, and a question before a waiting arc", () => {
      expect(read([spike(1, "ready"), entry(2, "ready")]).next?.n).toBe(2);
      expect(read([entry(1, "waiting", { waits: [2] }), spike(2, "ready")]).next?.n).toBe(2);
    });

    test("a checklist's square is as full as its items are settled, however each was", () => {
      const r = read([list(1, "ready", ["done", "dropped", "sketched", "open"]), list(2, "ready", []), list(3, "done", ["done"])]);
      expect(r.tiles.map((t) => t.filled)).toEqual([0.75, 0, 1]);
      expect(r.tiles[2]!.state).toBe("joined");
    });
  });

  test("an entry is titled by its brief's title, else its file, never its arc", () => {
    // The first two carry arcs and are still titled by their briefs.
    expect(readCycle(GOLDEN, ctx()).entries.map((e) => e.title)).toEqual([
      "The arc cockpit",
      "Fix the join",
      "arc-hardening-brief.md",
      "arc-polish-brief.md",
    ]);
    const titled = goldenWith((e) => (e.n === 3 ? { ...e, brief_title: "Harden the arc" } : e));
    expect(readCycle(titled, ctx()).entries[2]!.title).toBe("Harden the arc");
  });

  test("a stub is titled by the work it holds, says it is one, and is counted beside the scoped work", () => {
    const stub = { text: "the motion pass", brief: "briefs/direction.md", brief_title: "Direction" };
    const small = cycle([
      entry(1, "joined"),
      entry(2, "stub", { brief: "", stub, waits: [1] }),
      entry(3, "stub", { brief: "", stub: { ...stub, text: "the CSS pass" }, group: "CSS" }),
    ]);
    const read = readCycle(small, away());
    expect([read.landed, read.total, read.stubs, read.landedText]).toEqual([1, 1, 2, "1/1 landed · 2 stubs"]);
    expect(read.entries.map((e) => [e.title, e.sentence])).toEqual([
      ["1.md", "Joined"],
      ["the motion pass", "Stub"],
      ["the CSS pass", "Stub"],
    ]);
    expect(read.entries[1]!.stub).toEqual({ text: "the motion pass", brief: "briefs/direction.md", briefTitle: "Direction" });
    expect([read.entries[1]!.group, read.entries[2]!.group]).toEqual([undefined, "CSS"]);
    expect(read.entries[0]!.stub).toBeUndefined();
    expect(read.tiles.map((t) => t.state)).toEqual(["joined", "stub", "stub"]);
    expect(read.tiles[1]!.label).toBe("the motion pass · Stub");
    // No stub stands on a shelf: both are in the stubs' graph, whatever their group.
    expect(read.shelves).toEqual([]);
    expect(read.planes.stubs.filter((s) => s.n < CYCLE_MAP_PORT).map((s) => s.n)).toEqual([2, 3]);
    expect(readCycle(cycle([entry(1, "joined")]), away()).planes.stubs).toEqual([]);
    expect(read.atRest).toBe(false);
  });

  test("the stubs are a plane of their own, with a port for each wait across, and the ready ones are named", () => {
    const stub = { text: "the motion pass", brief: "briefs/direction.md" };
    const read = readCycle(
      cycle([
        entry(1, "joined"),
        entry(2, "ready"),
        entry(3, "stub", { brief: "", stub, waits: [1] }),
        entry(4, "stub", { brief: "", stub, waits: [3], group: "CSS" }),
        entry(5, "stub", { brief: "", stub, waits: [2] }),
        entry(6, "stub", { brief: "", stub: { ...stub, taken_by: "sess-b" } }),
        entry(7, "waiting", { waits: [2, 4] }),
      ]),
      away(),
    );
    const numbered = (plane: typeof read.planes.stubs) => plane.map((s) => [s.n, s.waits]);
    expect(numbered(read.planes.stubs)).toEqual([
      [CYCLE_MAP_PORT + 1, []],
      [CYCLE_MAP_PORT + 2, []],
      [3, [CYCLE_MAP_PORT + 1]],
      [4, [3]],
      [5, [CYCLE_MAP_PORT + 2]],
      [6, []],
    ]);
    expect(numbered(read.planes.briefed)).toEqual([
      [CYCLE_MAP_PORT + 4, []],
      [1, []],
      [2, []],
      [7, [2, CYCLE_MAP_PORT + 4]],
    ]);
    // A wait on a landed entry is met, so 3 is ready; 4 and 5 wait, and 6 is being briefed already.
    expect(read.briefable).toEqual([3]);
    // Each tile says the same, and a stub's tile carries its group.
    expect(read.tiles.filter((t) => t.briefable === true).map((t) => t.n)).toEqual([3]);
    expect(read.tiles.filter((t) => t.group !== undefined).map((t) => [t.n, t.group])).toEqual([[4, "CSS"]]);
    expect(read.shelves).toEqual([]);
    const none = readCycle(cycle([entry(1, "joined")]), away());
    expect([none.planes.stubs, none.briefable]).toEqual([[], []]);
  });

  test("a stub a live session took up says it is being briefed, and offers no Brief", () => {
    const stub = { text: "the motion pass", brief: "briefs/direction.md" };
    const read = readCycle(
      cycle([
        entry(1, "joined"),
        entry(2, "stub", { brief: "", stub: { ...stub, taken_by: "sess-b", taken_callsign: "brainy-croc" } }),
        entry(3, "stub", { brief: "", stub }),
      ]),
      away(),
    );
    expect(read.entries.map((e) => e.sentence)).toEqual(["Joined", "Briefing…", "Stub"]);
    expect(read.entries[1]!.stub).toEqual({ ...stub, takenBy: "sess-b", takenCallsign: "brainy-croc" });
    expect(read.entries.map(cycleEntryBriefing)).toEqual([false, true, false]);
    // It is stopped before it can be dropped, alone or with the rest.
    expect(read.entries.map(cycleMayDrop)).toEqual([false, false, true]);
    expect(cycleDropAllItems(read)).toBeNull();
    expect(read.tiles[1]!.label).toBe("the motion pass · Briefing…");
  });

  test("each tile names its entry, then says where it stands", () => {
    expect(readCycle(GOLDEN, ctx()).tiles.map((t) => t.label)).toEqual([
      "The arc cockpit · Joined",
      "Fix the join · Running in this session",
      "arc-hardening-brief.md · after the release",
      "arc-polish-brief.md · Blocked by 2, 3",
    ]);
  });

  test("each tile carries what its hover's copy says: its name, its arc, and the session bound to it", () => {
    const tiles = readCycle(GOLDEN, ctx()).tiles;
    expect(tiles.map((t) => t.title)).toEqual([
      "The arc cockpit",
      "Fix the join",
      "arc-hardening-brief.md",
      "arc-polish-brief.md",
    ]);
    expect(tiles.map((t) => t.arc)).toEqual(readCycle(GOLDEN, ctx()).entries.map((e) => e.arc));
    expect(tiles[1]).toMatchObject({ arc: "fix-join", session: "odd-kiln" });
    expect(tiles.filter((t) => t.session !== undefined).map((t) => t.n)).toEqual([2]);
  });

  test("a cycle's tint rides its read beside its emblem, and one outside the eight is the ink", () => {
    expect(readCycle(GOLDEN, ctx()).tint).toBeUndefined();
    expect(readCycle({ ...GOLDEN, emblem: "anchor", tint: 6 }, ctx()).tint).toBe(6);
    expect(readCycle({ ...GOLDEN, emblem: "anchor", tint: 0 }, ctx()).tint).toBeUndefined();
  });

  test("an entry's own name is the label a person gave it, ahead of its brief's title", () => {
    const run = cycle([
      entry(1, "running", { label: "Animals", name: "cast-animals", brief_title: "The cast: 100 more members" }),
      entry(2, "ready", { label: "People", name: "cast-people", brief_title: "The cast: 100 more members" }),
      entry(3, "waiting", { waits: [2], label: "" }),
    ]);
    const read = readCycle(run, away());
    expect(read.entries.map((e) => e.label)).toEqual(["Animals", "People", undefined]);
    // Two arcs from one brief no longer read the same.
    expect(read.tiles.map((t) => t.label)).toEqual([
      "Animals · The cast: 100 more members · Running",
      "People · The cast: 100 more members · Ready to start",
      "3.md · Blocked by 2",
    ]);
    // The name an arc command takes is the one the entry was queued under, else its arc's.
    expect(read.entries.map((e) => e.name)).toEqual(["cast-animals", "cast-people", undefined]);
    expect(readCycle(GOLDEN, ctx()).entries[0]!.name).toBe("arc-cockpit");
  });

  test("a row carries what it draws: the arc, the session, the note and whether a list named it", () => {
    const read = readCycle(goldenWith((e) => (e.n === 1 ? { ...e, listed: false } : e)), ctx());
    expect(read.entries[0]).toMatchObject({ arc: "arc-cockpit", brief: "briefs/arc-cockpit-brief.md", unlisted: true });
    expect(read.entries[1]).toMatchObject({ arc: "fix-join", session: WRITER, callsign: "odd-kiln" });
    expect(read.entries[1]!.unlisted).toBeUndefined();
    expect(read.entries[2]!.note).toBe("after the release");
    expect(read.entries[2]!.arc).toBeUndefined();
  });
});

describe("sketches", () => {
  test("a sketch's row carries its words and the entries that came from it", () => {
    const read = readCycle(GOLDEN, ctx());
    const sketch = read.sketches[0]!;
    expect(sketch.key).toBe(sketchKey("A"));
    expect(sketch.entries).toEqual([1]);
    expect(sketch.want.length).toBeGreaterThan(0);
    expect(sketch.text.startsWith(sketch.want)).toBe(true);
    expect(read.seals).toEqual([{ letter: "A", want: sketch.want }]);
  });

  test("a seal's want is the sketch's, or its letter when the sketch was not read", () => {
    expect(readCycle(GOLDEN, ctx()).seals).toEqual([
      { letter: "A", want: "See every arc of a cycle from the session working one of them." },
    ]);
    const unread = cycle([], { sketches: [{ letter: "B", id: "0a0a0a0a", added: "2026-11-20T10:00:00Z" }] });
    const read = readCycle(unread, ctx());
    expect(read.seals).toEqual([{ letter: "B", want: "Sketch B" }]);
    // The store holds no text for it: the row has a letter and no words.
    expect(read.sketches[0]).toMatchObject({ letter: "B", want: "", text: "", entries: [] });
  });

  test("a letter an entry names that the cycle does not record still has a row and a seal", () => {
    // [B06] of the one-cycle-surface brief: the shade's model did not list
    // such a letter; the card's did, and that is the one answer.
    const read = readCycle(goldenWith((e) => (e.n === 4 ? { ...e, from: ["C"] } : e)), ctx());
    expect(read.sketches.map((s) => s.letter)).toEqual(["A", "C"]);
    expect(read.seals.map((s) => s.letter)).toEqual(["A", "C"]);
    expect(read.keys).toContain(sketchKey("C"));
    expect(read.heads.get("C")).toEqual([4]);
  });

  test("a sketch heads the entries that came from it and wait on no other that did", () => {
    const chain = cycle(
      [entry(1, "joined", { from: ["A"] }), entry(2, "ready", { from: ["A"], waits: [1] }), entry(3, "ready", { from: ["A"] })],
      { sketches: [{ letter: "A", id: "0a0a0a0a", added: "2026-11-20T10:00:00Z" }] },
    );
    expect(readCycle(chain, ctx()).heads.get("A")).toEqual([1, 3]);
  });
});

describe("the list's order", () => {
  const sketches = ["A", "B", "C"].map((letter) => ({ letter, id: "0a0a0a0a", added: "2026-11-20T10:00:00Z" }));
  const three = cycle(
    [entry(1, "joined", { from: ["A"] }), entry(2, "ready", { from: ["A", "B"] }), entry(3, "waiting", { waits: [2] })],
    { sketches },
  );

  test("each sketch sits before the first entry that came from it, the rest last", () => {
    expect(readCycle(three, ctx()).keys).toEqual([
      sketchKey("A"),
      entryKey(1),
      sketchKey("B"),
      entryKey(2),
      entryKey(3),
      sketchKey("C"),
    ]);
    expect(readCycle(GOLDEN, ctx()).keys).toEqual([sketchKey("A"), entryKey(1), entryKey(2), entryKey(3), entryKey(4)]);
  });

  test("a later sketch stands before the first entry that came from it", () => {
    const later = goldenWith((e) => (e.n === 3 ? { ...e, from: ["B", "A"] } : e), {
      sketches: [...GOLDEN.sketches!, { letter: "B", id: "0b0b0b0b", added: "2026-11-22T10:00:00Z" }],
    });
    expect(readCycle(later, ctx()).keys).toEqual([
      sketchKey("A"),
      entryKey(1),
      entryKey(2),
      sketchKey("B"),
      entryKey(3),
      entryKey(4),
    ]);
  });

  test("a sketch no entry came from is listed after the entries", () => {
    const extra = goldenWith((e) => e, {
      sketches: [...GOLDEN.sketches!, { letter: "B", id: "0b0b0b0b", added: "2026-11-22T10:00:00Z" }],
    });
    const read = readCycle(extra, ctx());
    expect(read.keys).toEqual([sketchKey("A"), entryKey(1), entryKey(2), entryKey(3), entryKey(4), sketchKey("B")]);
    expect(read.seals.map((s) => s.letter)).toEqual(["A", "B"]);
  });

  test("the stand-in cycle of one reads A to 1, running here, with its arc's row", () => {
    const bound = {
      ownerId: OWNER,
      name: "fix-join",
      projectDir: "/u/proj/",
      boundSession: WRITER,
      documents: {
        brief: "/u/proj/.tug/arcs/fix-join/brief.md",
        brief_title: "Fix the join",
        sketch_text: "Join should keep the branch.\n\nKeep the branch until the user discards it.\n",
      },
    };
    const read = readCycle(standInCycle(bound), ctx());
    expect(read.keys).toEqual([sketchKey("A"), entryKey(1)]);
    expect(read.entries[0]!.where).toBe("here");
    expect(read.entries[0]!.title).toBe("Fix the join");
    expect(read.entries[0]!.arcEntry?.owner_id).toBe(OWNER);
    // With no sketch it is the tile alone.
    const bare = standInCycle({ ...bound, documents: { brief: "/u/proj/.tug/arcs/fix-join/brief.md" } });
    expect(readCycle(bare, ctx()).keys).toEqual([entryKey(1)]);
  });
});

describe("lineage, as the wire has it", () => {
  // The golden's sketch as it was first written: no earlier version.
  const { versions: _versions, ...FIRST } = GOLDEN.sketches![0]!;
  const two = goldenWith((e) => (e.n === 3 ? { ...e, from: ["B"] } : e), {
    sketches: [
      {
        ...FIRST,
        written: "afterwards",
        sources: [
          { session: WRITER, turn: 4, words: "Every arc is an island." },
          { session: WRITER, turn: 9 },
        ],
      },
      { letter: "B", id: "0b0b0b0b", added: "2026-11-22T10:00:00Z" },
    ],
  });
  const read = readCycle(two, ctx());

  test("a wire that links no sketch to another makes each a want of its own, in its own colour", () => {
    expect(read.chains.get("A")).toEqual(["A"]);
    expect(read.chains.get("B")).toEqual(["B"]);
    expect(read.hues.get("A")).toBe(1);
    expect(read.hues.get("B")).toBe(2);
  });

  test("no row follows, proposes or has versions when nothing on the wire says so", () => {
    for (const sketch of read.sketches) {
      expect(sketch.follows).toBeUndefined();
      expect(sketch.proposed).toBeUndefined();
      expect(sketch.confirmed).toBeUndefined();
      expect(sketch.versions).toBeUndefined();
    }
  });

  test("a sketch's sources and how it was written are the wire's", () => {
    expect(read.sketches[0]!.written).toBe("afterwards");
    expect(read.sketches[0]!.sources).toEqual([
      { session: WRITER, turn: 4, said: "Every arc is an island." },
      { session: WRITER, turn: 9, said: "" },
    ]);
    expect(read.sketches[1]!.written).toBeUndefined();
    expect(read.sketches[1]!.sources).toBeUndefined();
    // When each was put on the cycle, through the surface's own wording of an instant.
    expect(read.sketches.map((s) => s.when)).toEqual(["2026-11-20T10:01:00Z", "2026-11-22T10:00:00Z"]);
    expect(readCycle(two, ctx({ whenOf: () => "Nov 20" })).sketches[0]!.when).toBe("Nov 20");
    // Text that is not an instant is shown as it is.
    expect(cycleWhenText("Nov 26")).toBe("Nov 26");
  });

  test("a ninth want takes the first colour again", () => {
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    const many = cycle([], { sketches: letters.map((letter) => ({ letter, id: "0a0a0a0a", added: "" })) });
    const hues = readCycle(many, ctx()).hues;
    expect(letters.map((l) => hues.get(l))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 1]);
  });
});

describe("the header and the footer's facts", () => {
  test("the header names the cycle and counts what landed", () => {
    const read = readCycle(GOLDEN, ctx());
    expect(read.id).toBe("3f9a1c2e");
    expect(read.name).toBe("Arc hardening");
    expect(read.landedText).toBe("1/4 landed");
    expect(read.entries.map((e) => e.state)).toEqual(["joined", "running", "ready", "waiting"]);
  });

  test("a dropped entry is in the total, never landed, and stays in its place", () => {
    const given = readCycle(cycle([entry(1, "joined"), entry(2, "dropped", { waits: [1] }), entry(3, "ready")]), away());
    expect(given.landedText).toBe("1/3 landed");
    expect(given.atRest).toBe(false);
    expect(given.entries[1]!.sentence).toBe("Dropped");
    expect(given.tiles.map((t) => t.state)).toEqual(["joined", "dropped", "ready"]);
  });

  test("a cycle of one reads like any other", () => {
    const solo = readCycle({ ...GOLDEN, entries: [GOLDEN.entries[1]!] }, ctx());
    expect(solo.landedText).toBe("0/1 landed");
    expect(solo.tiles.map((t) => t.n)).toEqual([2]);
    expect(solo.entries[0]!.title).toBe("Fix the join");
    expect(solo.entries[0]!.arcEntry?.owner_id).toBe(OWNER);
    expect(readCycle({ ...GOLDEN, entries: GOLDEN.entries.slice(0, 2) }, ctx()).landedText).toBe("1/2 landed");
  });

  test("at the start: nothing landed, nothing here, the first ready entry next", () => {
    const start = readCycle(cycle([entry(1, "ready"), entry(2, "ready"), entry(3, "waiting", { waits: [1] })]), away());
    expect(start.name).toBe("Small");
    expect(start.landedText).toBe("0/3 landed");
    expect(start.atRest).toBe(false);
    expect(start.now).toBeNull();
    expect(start.elsewhere).toEqual([]);
    expect(start.next?.n).toBe(1);
    expect(start.next?.note).toBeUndefined();
    expect(start.nextMore).toBe(1);
  });

  test("midway, in the running session: its entry now, the noted ready entry next", () => {
    const read = readCycle(GOLDEN, ctx());
    expect(read.now?.n).toBe(2);
    expect(read.elsewhere).toEqual([]);
    expect(read.next?.n).toBe(3);
    expect(read.next?.note).toBe("after the release");
    expect(read.nextMore).toBe(0);
  });

  test("midway, from another session: no arc here, one running elsewhere", () => {
    const read = readCycle(GOLDEN, away());
    expect(read.now).toBeNull();
    // The footer names the session that work runs in, with its chip.
    expect(read.elsewhere).toEqual([{ id: WRITER, tag: "odd-kiln" }]);
  });

  test("the footer names each other session once, in entry order", () => {
    const two = cycle([
      entry(1, "running", { owner_id: "tugarc/a#1", bound_session: "sess-a", bound_callsign: "able-ant" }),
      entry(2, "running", { owner_id: "tugarc/b#1", bound_session: "sess-b" }),
      entry(3, "running", { owner_id: "tugarc/c#1", bound_session: "sess-a", bound_callsign: "able-ant" }),
    ]);
    expect(readCycle(two, away()).elsewhere).toEqual([
      { id: "sess-a", tag: "able-ant" },
      { id: "sess-b", tag: null },
    ]);
    expect(readCycle(two, away({ session: "sess-a" })).elsewhere).toEqual([{ id: "sess-b", tag: null }]);
  });

  test("midway with nothing ready: nothing is next, and the cycle is not at rest", () => {
    const stuck = readCycle(
      cycle([entry(1, "running", { owner_id: "tugarc/x#1", bound_session: WRITER }), entry(2, "waiting", { waits: [1] })]),
      away(),
    );
    expect(stuck.next).toBeNull();
    expect(stuck.atRest).toBe(false);
  });

  test("at rest: everything landed or dropped, nothing now and nothing next", () => {
    const landed = readCycle(cycle([entry(1, "joined"), entry(2, "joined", { waits: [1] })]), away());
    expect(landed.atRest).toBe(true);
    expect(landed.landedText).toBe("2/2 landed");
    expect(landed.now).toBeNull();
    expect(landed.next).toBeNull();
    const dropped = readCycle(cycle([entry(1, "joined"), entry(2, "dropped")]), away());
    expect(dropped.atRest).toBe(true);
    expect(dropped.landedText).toBe("1/2 landed");
    expect(dropped.next).toBeNull();
    // A cycle with no entry names no work, and is not at rest.
    expect(readCycle(cycle([]), away()).atRest).toBe(false);
  });
});

describe("the keeper's parts, from what the wire has", () => {
  // The golden cycle as the keeper never touched it.
  const { acts: _acts, corrections: _corrections, ...QUIET } = GOLDEN;

  test("a cycle the keeper left alone has nothing to say", () => {
    expect(readCycle(QUIET, ctx()).keeper).toEqual({ acts: [], pins: [] });
  });

  test("the stale note names what landed and the entries ahead whose briefs it predates", () => {
    const stale = goldenWith((e) => e, {
      stale: {
        at: "2026-11-27T10:00:00Z",
        landed: [1],
        briefs: ["briefs/arc-polish-brief.md", "briefs/arc-cockpit-brief.md", "briefs/gone-brief.md"],
      },
    });
    // Entry 1 has joined, so its brief is not ahead; no entry holds the third.
    expect(readCycle(stale, ctx()).keeper.stale).toEqual({ landed: [1], ahead: [4] });
    // A note none of whose briefs is still ahead flags nothing.
    const spent = goldenWith((e) => e, {
      stale: { at: "2026-11-27T10:00:00Z", landed: [1], briefs: ["briefs/arc-cockpit-brief.md"] },
    });
    expect(readCycle(spent, ctx()).keeper.stale).toBeUndefined();
  });

  test("the last run shows only when it failed or a change was dropped or refused", () => {
    const at = "2026-11-28T09:00:00Z";
    const withRun = (last_run: CycleWire["last_run"]) => readCycle(goldenWith((e) => e, { last_run }), ctx()).keeper.run;
    expect(withRun({ at, outcome: "ran", returned: 2, applied: 2 })).toBeUndefined();
    expect(withRun({ at, outcome: "off" })).toBeUndefined();
    expect(withRun({ at, outcome: "failed", error: "the model returned no changes" })).toEqual({
      when: at,
      failed: "the model returned no changes",
      rejected: [],
    });
    expect(
      withRun({
        at,
        outcome: "ran",
        returned: 2,
        applied: 1,
        rejected: [{ change: "ground", how: "refused", reason: "it cited a turn the keeper was not shown" }],
      }),
    ).toEqual({ when: at, rejected: [{ what: "ground", reason: "it cited a turn the keeper was not shown" }] });
  });

  test("an act that names no row and has no id is on none, so the read holds none", () => {
    const acted: CycleWire = {
      ...QUIET,
      acts: [{ at: "2026-11-27T10:00:00Z", kind: "ground", what: "Wrote sketch A from the turns that settled it" }],
    };
    const keeper = readCycle(acted, ctx()).keeper;
    expect(keeper.acts).toEqual([]);
    expect(keeper.pins).toEqual([]);
  });

  test("the golden's act with a subject is on its row, and its correction on the sketch it names", () => {
    const keeper = readCycle(GOLDEN, ctx()).keeper;
    expect(keeper.acts.map((a) => [a.id, a.on, a.mark])).toEqual([
      ["5c1e0a9b3d7f2468", entryKey(2), "Matched by the keeper"],
    ]);
    expect(keeper.acts[0]!.when).toBe("2026-11-22T13:00:00Z");
    // The correction on the cycle itself has no row.
    expect(keeper.pins.map((p) => p.on)).toEqual([sketchKey("A")]);
  });

  test("a correction that names no turn has no source line", () => {
    const told: CycleWire = {
      ...QUIET,
      corrections: [
        { kind: "taken-off", subject: { on: "entry", n: 3 }, holds: "Arc x stays off the queue", session: WRITER },
      ],
    };
    expect(readCycle(told, ctx()).keeper.pins).toEqual([{ on: entryKey(3), holds: "Arc x stays off the queue" }]);
  });
});
