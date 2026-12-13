/**
 * session-cycle-shade-model — the rules that turn a cycle into what the cycle shade
 * and the CYCLE cell show, over the golden frame and small cycles built from
 * it.
 *
 * Covered: which cycle a card shows, the stand-in cycle of one, the body's two forms, here and
 * elsewhere through the session's line, a running entry bound to nobody, the
 * tiles and their steps from the arc row, the order of the cycle's keys,
 * the footer at start, midway and rest, and the cell's reading.
 */

import { describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import { entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { cycleArcLookup, readCycle, type CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import type { CycleEntryWire, CycleWire, WorkspacesChangesetSnapshot } from "@/lib/changeset-types";

import {
  chooseCycle,
  cycleCellReading,
  cycleCellWidestFace,
  clampCycleShadeFrac,
  cycleShadeHeightKey,
  cycleShadeForm,
  sameSession,
  standInCycle,
} from "../session-cycle-shade-model";

const DATA = golden as WorkspacesChangesetSnapshot;
const GOLDEN = DATA.projects[0]!.cycles![0]!;

/** Bound on the golden's running entry, and the cycle's writer. */
const WRITER = "sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901";
const OWNER = "tugarc/fix-join#1723500000000-a1b2c3";
const STRANGER = "sess-stranger";

const noLines = (): string | null => null;

/** An arc bound to the writer that no cycle holds yet. */
const BOUND = {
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


/**
 * The one reading of a cycle, as the writer's Session card takes it. The
 * rows, the tiles and the footer are read by `readCycle`, whose own tests
 * hold the rules for them; the tests here that need a reading take it there.
 */
const readOf = (c: CycleWire): CycleRead =>
  readCycle(c, { session: WRITER, boundOwnerId: OWNER, lookup: cycleArcLookup(DATA), lineOf: noLines });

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

describe("which cycle a card shows", () => {
  const other = cycle([entry(1, "ready")], { id: "0000aaaa" });

  test("the bound arc's cycle comes first, wherever it is in the frame", () => {
    expect(chooseCycle([other, GOLDEN], [other, GOLDEN], OWNER)).toBe(GOLDEN);
    // And it need not be among the session's own.
    expect(chooseCycle([other, GOLDEN], [other], OWNER)).toBe(GOLDEN);
  });

  test("a bound arc no cycle holds shows no cycle", () => {
    expect(chooseCycle([other, GOLDEN], [other, GOLDEN], "tugarc/alone#1")).toBeNull();
  });

  test("with no bound arc, the session's most recently changed cycle", () => {
    expect(chooseCycle([GOLDEN, other], [other, GOLDEN], null)).toBe(other);
    expect(chooseCycle([GOLDEN, other], [], null)).toBeNull();
  });

  test("a shelved cycle is chosen from the session's own only when every one is shelved", () => {
    const shelved = { ...other, shelved: "2026-11-30T09:00:00Z" };
    expect(chooseCycle([GOLDEN, shelved], [shelved, GOLDEN], null)).toBe(GOLDEN);
    expect(chooseCycle([shelved], [shelved], null)).toBe(shelved);
    // It is drawn as shelved, and the cell reads its name and no fraction.
    expect(cycleShadeForm(shelved)).toBe("shelved");
    expect(cycleShadeForm(other)).toBe("several");
    expect(cycleCellReading(shelved)).toEqual({ text: "Small", label: "cycle Small, shelved", shelved: true });
  });
});

describe("the body's form", () => {
  // A cycle of one once drew the arc shade's three panels. It now draws the
  // cycle body like any other cycle: the user asked for one design for every
  // cycle, reversing [B11] of briefs/cycle-rollout-brief.md on this point.
  // An arc no cycle holds is drawn as the stand-in cycle of one, so the
  // three panels are gone from the application.
  test("any cycle with an entry draws the cycle body, and nothing draws the hint", () => {
    expect(cycleShadeForm(GOLDEN)).toBe("several");
    expect(cycleShadeForm(cycle([entry(1, "ready")]))).toBe("several");
    expect(cycleShadeForm(standInCycle(BOUND))).toBe("several");
    expect(cycleShadeForm(null)).toBe("none");
    expect(cycleShadeForm(cycle([]))).toBe("none");
  });
});

describe("the stand-in cycle of one", () => {
  test("an arc with a sketch and a brief reads A to 1, named by the brief's title", () => {
    const c = standInCycle(BOUND);
    expect(c.name).toBe("Fix the join");
    expect(c.id).toBe(`arc:${OWNER}`);
    expect(c.landed).toBe(0);
    expect(c.sketches?.map((s) => s.letter)).toEqual(["A"]);
    expect(c.sketches?.[0]?.want).toBe("Join should keep the branch.");
    expect(c.sketches?.[0]?.text).toBe(BOUND.documents?.sketch_text);
    expect(c.entries).toHaveLength(1);
    const only = c.entries[0]!;
    expect(only).toMatchObject({
      n: 1,
      brief: ".tug/arcs/fix-join/brief.md",
      brief_path: "/u/proj/.tug/arcs/fix-join/brief.md",
      brief_title: "Fix the join",
      arc: { name: "fix-join" },
      waits: [],
      from: ["A"],
      state: "running",
      owner_id: OWNER,
      bound_session: WRITER,
    });
    expect(readOf(c).keys).toEqual([sketchKey("A"), entryKey(1)]);
  });

  test("it reads as running here, with its steps from the arc row", () => {
    const [read] = readOf(standInCycle(BOUND)).entries;
    expect(read?.where).toBe("here");
    expect(read?.title).toBe("Fix the join");
    expect(read?.arcEntry?.owner_id).toBe(OWNER);
  });

  test("with no sketch it is the tile alone, and with no title its file name heads it", () => {
    const bare = standInCycle({ ...BOUND, documents: { brief: "/u/proj/.tug/arcs/fix-join/brief.md" } });
    expect(bare.sketches).toEqual([]);
    expect(bare.entries[0]?.from).toEqual([]);
    expect(bare.name).toBe("brief.md");
    expect(readOf(bare).keys).toEqual([entryKey(1)]);
    const none = standInCycle({ ...BOUND, documents: undefined });
    expect(none.entries[0]?.brief).toBe("brief.md");
    expect(none.entries[0]?.brief_path).toBeUndefined();
    expect(none.name).toBe("brief.md");
  });
});

describe("one session under two ids", () => {
  test("two segments of one line are one session, and a line is its own segment's", () => {
    const lineOf = (id: string): string | null => (id === WRITER || id === "sess-sibling" ? "line-1" : null);
    expect(sameSession("sess-sibling", WRITER, lineOf)).toBe(true);
    expect(sameSession("sess-sibling", STRANGER, lineOf)).toBe(false);
    // A segment whose line is the other id itself.
    expect(sameSession("line-1", WRITER, lineOf)).toBe(true);
  });
});

describe("the asset list", () => {
  const sketches = ["A", "B", "C"].map((letter) => ({ letter, id: "0a0a0a0a", added: "2026-11-20T10:00:00Z" }));
  const three = cycle(
    [entry(1, "joined", { from: ["A"] }), entry(2, "ready", { from: ["A", "B"] }), entry(3, "waiting", { waits: [2] })],
    { sketches },
  );
  const keys = readOf(three).keys;

  test("each sketch sits before the first entry that came from it, the rest last", () => {
    expect(keys).toEqual([sketchKey("A"), entryKey(1), sketchKey("B"), entryKey(2), entryKey(3), sketchKey("C")]);
    expect(readOf(GOLDEN).keys).toEqual([sketchKey("A"), entryKey(1), entryKey(2), entryKey(3), entryKey(4)]);
  });

  test("a height set by the grip stays between the floor and the four-fifths cap, kept per card", () => {
    expect(clampCycleShadeFrac(0.5)).toBe(0.5);
    expect(clampCycleShadeFrac(0.95), "the top fifth always shows").toBe(0.8);
    expect(clampCycleShadeFrac(0.05), "room for the header, the map and the footer").toBe(0.25);
    expect(cycleShadeHeightKey("A")).not.toBe(cycleShadeHeightKey("B"));
  });
});

describe("the cell's reading", () => {
  test("a cycle reads landed over its entries and names the cycle", () => {
    expect(cycleCellReading(GOLDEN)).toEqual({
      text: "1/4",
      label: "cycle Arc hardening, 1 of 4 landed",
    });
  });

  test("a cycle of one reads 0/1 or 1/1 like any other", () => {
    expect(cycleCellReading(cycle([entry(1, "running")]))?.text).toBe("0/1");
    expect(cycleCellReading(cycle([entry(1, "joined")], { landed: 1 }))?.text).toBe("1/1");
  });

  test("no cycle has no cycle fraction, whatever the arc", () => {
    expect(cycleCellReading(null)).toBeNull();
  });

  test("unbriefed entries stand beside the fraction as +N, with the full words in the label", () => {
    const promise = { text: "the CSS pass", brief: "briefs/direction.md" };
    const promised = cycle(
      [entry(1, "joined"), entry(2, "unbriefed", { brief: "", promise }), entry(3, "unbriefed", { brief: "", promise })],
      { landed: 1 },
    );
    expect(cycleCellReading(promised)).toEqual({
      text: "1/1 +2",
      label: `cycle ${promised.name}, 1 of 1 landed, 2 to brief`,
    });
  });

  test("the box is sized for the reading's own shape, so +N beside the fraction never moves it", () => {
    expect(cycleCellWidestFace(null)).toBe("0/0");
    expect(cycleCellWidestFace({ text: "1/4", label: "" })).toBe("0/0");
    expect(cycleCellWidestFace({ text: "3/3 +14", label: "" })).toBe("0/0 +00");
    expect(cycleCellWidestFace({ text: "Small", label: "", shelved: true })).toBe("0/0");
  });
});
