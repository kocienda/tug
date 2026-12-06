/**
 * cycle-lines — which arcs a glance shows on each host, what a line says, and
 * where a dot goes.
 */

import { describe, expect, test } from "bun:test";

import { entryKey } from "@/components/tugways/cycle-map-layout";
import {
  CYCLE_RUNNING_LINES,
  cycleArcFootAtoms,
  cycleArcNotes,
  cycleArcStandsWords,
  cycleArcsInHand,
  cycleCardKeeps,
  cycleCardLines,
  cycleCountWords,
  cycleKeeperTrouble,
  cycleLedgerKeeps,
  cycleLedgerPress,
  cycleLineDot,
  cycleLineMark,
  cycleLineMuted,
  cycleLineShowsTitle,
  cycleLineShortTitle,
  cycleLineTitle,
  cycleMapLead,
  cycleNoArcWords,
  CYCLE_SHADE_REST,
  CYCLE_SHADE_REST_OPEN,
  cycleShadeRest,
  cycleShadeChosen,
  cycleShadeKeeps,
  cycleShadeLine,
  pressCycleCardLine,
  pressCycleCardTile,
  pressCycleShadeGround,
  pressCycleShadeLine,
  pressCycleShadeTile,
} from "@/components/tugways/cycle-surface/cycle-lines";
import type { CycleRead, CycleReadEntry, CycleReadKeeper } from "@/components/tugways/cycle-surface/cycle-read";
import type { ArcTrackModel } from "@/lib/arc-track-model";

function entry(
  n: number,
  state: CycleReadEntry["state"],
  more: Partial<CycleReadEntry> = {},
): CycleReadEntry {
  return {
    n,
    key: entryKey(n),
    title: `Entry ${n}`,
    brief: `briefs/e${n}-brief.md`,
    waits: [],
    openWaits: [],
    from: ["A"],
    state,
    where: null,
    sentence: state,
    arcEntry: null,
    planEntry: null,
    track: null,
    steps: [],
    ...more,
  };
}

/** A read of these entries: `now` is the one running here, `next` the first ready. */
function readOf(entries: CycleReadEntry[], keeper: CycleReadKeeper = { acts: [], pins: [] }): CycleRead {
  const read: Partial<CycleRead> = {
    entries,
    total: entries.length,
    sketches: [],
    now: entries.find((e) => e.where === "here") ?? null,
    next: entries.find((e) => e.state === "ready") ?? null,
    keeper,
  };
  return read as CycleRead;
}

const numbers = (entries: readonly CycleReadEntry[]): number[] => entries.map((e) => e.n);

/** Stands in for a track: the rules pass it through and never read it. */
const TRACK = {} as ArcTrackModel;

describe("cycleArcsInHand on the card", () => {
  const two = readOf([
    entry(1, "joined"),
    entry(2, "running"),
    entry(3, "ready"),
    entry(4, "running"),
    entry(5, "waiting", { openWaits: [4] }),
  ]);

  test("asked with no setting, the card takes the one the module ships", () => {
    expect(cycleArcsInHand(two, "rail")).toEqual(cycleArcsInHand(two, "rail", CYCLE_RUNNING_LINES));
  });

  test("set to every, each running arc has a line, in number order", () => {
    expect(numbers(cycleArcsInHand(two, "rail", "every"))).toEqual([2, 4]);
  });

  test("set to first, only the first running arc has a line", () => {
    expect(numbers(cycleArcsInHand(two, "rail", "first"))).toEqual([2]);
  });

  test("with nothing running, the first ready entry is the line, under either setting", () => {
    const read = readOf([entry(1, "joined"), entry(2, "waiting", { openWaits: [3] }), entry(3, "ready"), entry(4, "ready")]);
    expect(numbers(cycleArcsInHand(read, "rail", "every"))).toEqual([3]);
    expect(numbers(cycleArcsInHand(read, "rail", "first"))).toEqual([3]);
  });

  test("with nothing running or ready, the first waiting entry is the line", () => {
    const read = readOf([entry(1, "dropped"), entry(2, "waiting"), entry(3, "waiting", { openWaits: [2] })]);
    expect(numbers(cycleArcsInHand(read, "rail"))).toEqual([2]);
  });

  test("with no entry left to land there is no line", () => {
    expect(cycleArcsInHand(readOf([entry(1, "joined"), entry(2, "dropped")]), "rail")).toEqual([]);
    expect(cycleArcsInHand(readOf([]), "rail")).toEqual([]);
  });
});

describe("cycleArcsInHand on the shade", () => {
  test("the one line is the session's own arc, ahead of an earlier arc running elsewhere", () => {
    const read = readOf([entry(1, "running", { where: "elsewhere" }), entry(2, "running", { where: "here" })]);
    expect(numbers(cycleArcsInHand(read, "shade", "every"))).toEqual([2]);
    expect(numbers(cycleArcsInHand(read, "shade", "first"))).toEqual([2]);
  });

  test("with none of its own, the first running arc, and never more than one line", () => {
    const read = readOf([entry(1, "running", { where: "elsewhere" }), entry(2, "running", { where: "unbound" })]);
    expect(numbers(cycleArcsInHand(read, "shade", "every"))).toEqual([1]);
  });

  test("with nothing running, the first ready entry, then the first waiting", () => {
    expect(numbers(cycleArcsInHand(readOf([entry(1, "waiting"), entry(2, "ready")]), "shade"))).toEqual([2]);
    expect(numbers(cycleArcsInHand(readOf([entry(1, "joined"), entry(2, "waiting")]), "shade"))).toEqual([2]);
  });
});

describe("cycleNoArcWords", () => {
  test("a cycle that is only a sketch says no arc has come yet", () => {
    expect(cycleNoArcWords({ total: 0 })).toBe("No arc yet");
  });

  test("a cycle whose arcs are all settled says nothing is left to land", () => {
    expect(cycleNoArcWords({ total: 2 })).toBe("Nothing left to land. A sketch has no arc yet.");
  });
});

describe("cycleLineTitle", () => {
  test("the entry's own name where it has one", () => {
    expect(cycleLineTitle({ label: "Build the index", title: "Search" })).toBe("Build the index");
  });

  test("else its brief's title", () => {
    expect(cycleLineTitle({ title: "Search" })).toBe("Search");
  });
});

describe("cycleLineShortTitle", () => {
  test("what stands before the title's first colon", () => {
    expect(cycleLineShortTitle({ title: "The painter in depth: fixups before a camera and sets" })).toBe(
      "The painter in depth",
    );
  });

  test("the whole title when it has no colon", () => {
    expect(cycleLineShortTitle({ title: "First brief" })).toBe("First brief");
  });

  test("the whole title when nothing stands before its colon", () => {
    expect(cycleLineShortTitle({ title: ": only a subtitle" })).toBe(": only a subtitle");
  });

  test("the entry's own name over its brief's title", () => {
    expect(cycleLineShortTitle({ label: "Index: the build", title: "Search" })).toBe("Index");
  });
});

describe("cycleLineMark", () => {
  test("a running arc with a track ends in its track", () => {
    expect(cycleLineMark(entry(1, "running", { track: TRACK }))).toEqual({ kind: "track", track: TRACK });
  });

  test("a running arc with no track yet says Running", () => {
    expect(cycleLineMark(entry(1, "running"))).toEqual({ kind: "state", state: "running" });
  });

  test("ready, joined and dropped are said as their state", () => {
    expect(cycleLineMark(entry(1, "ready"))).toEqual({ kind: "state", state: "ready" });
    expect(cycleLineMark(entry(1, "joined"))).toEqual({ kind: "state", state: "joined" });
    expect(cycleLineMark(entry(1, "dropped"))).toEqual({ kind: "state", state: "dropped" });
  });

  test("a waiting arc names only the waits still open", () => {
    expect(cycleLineMark(entry(3, "waiting", { waits: [1, 2], openWaits: [2] }))).toEqual({
      kind: "words",
      text: "after 2",
    });
  });

  test("open waits that run on are written as a range", () => {
    expect(cycleLineMark(entry(6, "waiting", { openWaits: [2, 3, 4, 5] }))).toEqual({
      kind: "words",
      text: "after 2–5",
    });
  });

  test("two that follow one another stay two, and a gap parts them", () => {
    expect(cycleLineMark(entry(6, "waiting", { openWaits: [2, 3, 5] }))).toEqual({
      kind: "words",
      text: "after 2, 3, 5",
    });
  });

  test("a waiting arc with no wait open says Waiting", () => {
    expect(cycleLineMark(entry(2, "waiting", { waits: [1] }))).toEqual({ kind: "words", text: "Waiting" });
  });
});

describe("cycleLineShowsTitle", () => {
  test("on the card a line that ends in its track has no title", () => {
    expect(cycleLineShowsTitle(entry(1, "running", { track: TRACK }), "rail")).toBe(false);
  });

  test("on the shade the same line shows its title beside its track", () => {
    expect(cycleLineShowsTitle(entry(1, "running", { track: TRACK }), "shade")).toBe(true);
  });

  test("on the card every line with no track keeps its title", () => {
    for (const state of ["running", "ready", "waiting", "joined", "dropped"] as const) {
      expect(cycleLineShowsTitle(entry(1, state), "rail")).toBe(true);
    }
  });
});

describe("cycleLineMuted", () => {
  test("only a dropped entry's line is muted", () => {
    expect(cycleLineMuted(entry(1, "dropped"))).toBe(true);
    expect(cycleLineMuted(entry(1, "joined"))).toBe(false);
    expect(cycleLineMuted(entry(1, "waiting"))).toBe(false);
  });
});

const ACT = { mark: "Placed by the keeper", what: "", why: "", when: "", evidence: [] };

describe("cycleArcStandsWords", () => {
  const kept = { status: "joined" as const, documents: [{ kind: "tasks", path: "/p/tasks.md" }] };

  test("an arc with steps shows them, and no sentence", () => {
    for (const state of ["running", "ready", "waiting", "joined", "dropped"] as const) {
      expect(cycleArcStandsWords(entry(1, state), 3, kept)).toBeNull();
    }
  });

  test("a running arc with no steps yet is devising its plan", () => {
    expect(cycleArcStandsWords(entry(1, "running"), 0, undefined)).toBe(
      "Devising its plan. Its steps appear once the plan is written.",
    );
  });

  test("a ready arc says it is ready, and a dropped one how it comes back", () => {
    expect(cycleArcStandsWords(entry(1, "ready"), 0, undefined)).toBe(
      "Ready to start: everything it waits on has landed.",
    );
    expect(cycleArcStandsWords(entry(1, "dropped"), 0, undefined)).toBe(
      "Dropped. Starting its brief again brings it back.",
    );
  });

  test("a waiting arc names the waits still open", () => {
    expect(cycleArcStandsWords(entry(4, "waiting", { waits: [1, 2, 3], openWaits: [2, 3] }), 0, undefined)).toBe(
      "Waits on 2, 3.",
    );
    expect(cycleArcStandsWords(entry(4, "waiting", { waits: [1] }), 0, undefined)).toBe("Waiting.");
  });

  test("a joined arc says nothing until its record answers", () => {
    expect(cycleArcStandsWords(entry(1, "joined", { arc: "search-index" }), 0, undefined)).toBeNull();
  });

  test("a joined arc whose record kept no documents says its steps cannot be shown", () => {
    const none = "No documents were kept for this arc, so its steps cannot be shown.";
    expect(cycleArcStandsWords(entry(1, "joined", { arc: "a" }), 0, { status: "absent", documents: [] })).toBe(none);
    expect(cycleArcStandsWords(entry(1, "joined", { arc: "a" }), 0, { status: "joined", documents: [] })).toBe(none);
  });

  test("a joined arc with documents and no steps kept no step list", () => {
    expect(cycleArcStandsWords(entry(1, "joined", { arc: "a" }), 0, kept)).toBe("This arc kept no step list.");
  });

  test("a joined entry with no arc to ask by does not wait for a record", () => {
    expect(cycleArcStandsWords(entry(1, "joined"), 0, undefined)).toBe("This arc kept no step list.");
  });
});

describe("cycleArcNotes", () => {
  test("an ordinary arc has no note", () => {
    expect(cycleArcNotes({}, entry(1, "running"))).toEqual({});
  });

  test("an entry's own note is the gate the user owes", () => {
    expect(cycleArcNotes({}, entry(2, "waiting", { note: "Needs your mood board" }))).toEqual({
      gate: "Needs your mood board",
    });
  });

  test("a brief older than unlisted work that landed says so, on the entries still ahead", () => {
    const keeper = { stale: { landed: [4], ahead: [5] } };
    expect(cycleArcNotes(keeper, entry(5, "ready"))).toEqual({
      stale: "Arc 4 landed on no list after this brief was last changed. The brief may need another look.",
    });
    expect(cycleArcNotes(keeper, entry(6, "ready"))).toEqual({});
  });

  test("several unlisted arcs are named together", () => {
    const keeper = { stale: { landed: [4, 6], ahead: [7] } };
    expect(cycleArcNotes(keeper, entry(7, "waiting")).stale).toBe(
      "Arcs 4, 6 landed on no list after this brief was last changed. The brief may need another look.",
    );
  });

  test("an unlisted arc says it is not part of the planned work", () => {
    expect(cycleArcNotes({}, entry(4, "joined", { unlisted: true }))).toEqual({
      unlisted: "Not part of this cycle's planned work: it was added when the arc opened.",
    });
  });
});

describe("cycleArcFootAtoms", () => {
  test("a running arc's foot has its arc, its session and its brief's file", () => {
    const running = entry(2, "running", { arc: "search-query", session: "s-1", briefPath: "/p/briefs/e2-brief.md" });
    expect(cycleArcFootAtoms(running)).toEqual({
      arc: "search-query",
      session: "s-1",
      brief: { path: "/p/briefs/e2-brief.md" },
    });
  });

  test("a joined arc keeps its arc and names no session", () => {
    const joined = entry(1, "joined", { arc: "search-index", session: "s-1", briefPath: "/p/b.md" });
    expect(cycleArcFootAtoms(joined)).toEqual({ arc: "search-index", brief: { path: "/p/b.md" } });
  });

  test("an entry that has not started has only its brief", () => {
    expect(cycleArcFootAtoms(entry(3, "ready", { briefPath: "/p/b.md" }))).toEqual({ brief: { path: "/p/b.md" } });
  });

  test("a brief no longer on disk is named, not linked", () => {
    expect(cycleArcFootAtoms(entry(3, "waiting"))).toEqual({ brief: { name: "briefs/e3-brief.md" } });
  });
});

describe("where a dot goes", () => {
  const entries = [
    entry(1, "joined"),
    entry(2, "running"),
    entry(3, "ready"),
    entry(4, "waiting", { openWaits: [3] }),
  ];
  const keeper: CycleReadKeeper = {
    acts: [{ ...ACT, id: "a3", on: entryKey(3) }],
    pins: [],
    stale: { landed: [1], ahead: [4] },
  };
  const read = readOf(entries, keeper);

  test("an arc's line wears the dot its map tile wears", () => {
    expect(cycleLineDot(read, new Set(), entries[2]!)).toBe("fresh");
    expect(cycleLineDot(read, new Set(), entries[3]!)).toBe("stale");
    expect(cycleLineDot(read, new Set(), entries[1]!)).toBeUndefined();
  });
});

describe("the card's name line and its presses", () => {
  test("the count is how many landed of how many there are", () => {
    expect(cycleCountWords({ landed: 3, total: 4 })).toBe("3/4");
    expect(cycleCountWords({ landed: 0, total: 0 })).toBe("0/0");
  });

  test("an open arc stays open while it has a line, and closes when it loses it", () => {
    const hand = [{ key: entryKey(2) }];
    const both = [entryKey(2), entryKey(5)];
    expect(cycleLedgerKeeps(hand, [entryKey(2)])).toEqual([entryKey(2)]);
    expect(cycleLedgerKeeps(hand, both)).toEqual([entryKey(2)]);
    expect(cycleLedgerKeeps([...hand, { key: entryKey(5) }], both)).toBe(both);
    expect(cycleLedgerKeeps(hand, [])).toEqual([]);
  });

  test("a plain press opens one arc alone; Shift opens beside the others, or closes them all", () => {
    const [a, b, c] = ["a", "b", "c"];
    expect(cycleLedgerPress([], a, false)).toEqual([a]);
    expect(cycleLedgerPress([a, b], c, false)).toEqual([c]);
    expect(cycleLedgerPress([a], a, false)).toEqual([]);
    expect(cycleLedgerPress([a, b], a, false)).toEqual([b]);
    expect(cycleLedgerPress([a], b, true)).toEqual([a, b]);
    expect(cycleLedgerPress([], a, true)).toEqual([a]);
    expect(cycleLedgerPress([a, b, c], b, true)).toEqual([]);
  });
});

describe("the card's map: lines in hand and lines pressed open", () => {
  // 1 joined, 2 running, 3 ready, 4 running, 5 waiting.
  const cycle = readOf([
    entry(1, "joined"),
    entry(2, "running"),
    entry(3, "ready"),
    entry(4, "running"),
    entry(5, "waiting", { openWaits: [4] }),
  ]);
  const [e1, e2, e3, e4, e5] = [1, 2, 3, 4, 5].map(entryKey) as [string, string, string, string, string];

  test("with nothing pressed, the lines are the arcs in hand", () => {
    expect(numbers(cycleCardLines(cycle, [], "every"))).toEqual([2, 4]);
    expect(numbers(cycleCardLines(cycle, [], "first"))).toEqual([2]);
  });

  test("an arc pressed open has a line, standing in number order among the arcs in hand", () => {
    expect(numbers(cycleCardLines(cycle, [e1], "every"))).toEqual([1, 2, 4]);
    expect(numbers(cycleCardLines(cycle, [e5, e3], "every"))).toEqual([2, 3, 4, 5]);
  });

  test("an open arc in hand is one line, not two", () => {
    expect(numbers(cycleCardLines(cycle, [e2], "every"))).toEqual([2, 4]);
  });

  test("a key the cycle does not hold draws no line", () => {
    expect(numbers(cycleCardLines(cycle, ["e9", "sA"], "every"))).toEqual([2, 4]);
  });

  test("a plain press on a closed tile opens that arc alone", () => {
    expect(pressCycleCardTile(cycle, [], e1, false)).toEqual([e1]);
    expect(pressCycleCardTile(cycle, [e1, e2], e5, false)).toEqual([e5]);
  });

  test("a plain press on an open arc's tile closes it: a line not in hand goes, a line in hand stays closed", () => {
    const closed = pressCycleCardTile(cycle, [e1], e1, false);
    expect(closed).toEqual([]);
    expect(numbers(cycleCardLines(cycle, closed, "every"))).toEqual([2, 4]);
    const hand = pressCycleCardTile(cycle, [e2], e2, false);
    expect(hand).toEqual([]);
    expect(numbers(cycleCardLines(cycle, hand, "every"))).toEqual([2, 4]);
  });

  test("Shift on a closed tile opens it beside the others; Shift on an open tile closes them all", () => {
    expect(pressCycleCardTile(cycle, [e1], e3, true)).toEqual([e1, e3]);
    expect(pressCycleCardTile(cycle, [e1, e3, e4], e3, true)).toEqual([]);
  });

  test("a press on a seal, or on a tile the cycle no longer holds, leaves the open arcs as they are", () => {
    const open = [e1, e2];
    expect(pressCycleCardTile(cycle, open, "sA", false)).toBe(open);
    expect(pressCycleCardTile(cycle, open, "e9", true)).toBe(open);
  });

  test("a press on a line follows the tile's rule", () => {
    expect(pressCycleCardLine([], e2, false)).toEqual([e2]);
    expect(pressCycleCardLine([e2], e2, false)).toEqual([]);
    expect(pressCycleCardLine([e2], e4, true)).toEqual([e2, e4]);
    expect(pressCycleCardLine([e2, e4], e4, true)).toEqual([]);
  });

  test("an arc that left the cycle is closed; nothing closed gives back the same array", () => {
    const open = [e1, e3];
    expect(cycleCardKeeps(cycle, open)).toBe(open);
    expect(cycleCardKeeps(readOf([entry(1, "joined"), entry(2, "running")]), open)).toEqual([e1]);
  });
});

describe("the shade's one line", () => {
  // 1 landed, 2 running here, 3 running elsewhere, 4 ready, 5 waiting.
  const here = entry(2, "running", { where: "here" });
  const entries = [
    entry(1, "joined"),
    here,
    entry(3, "running", { where: "elsewhere" }),
    entry(4, "ready"),
    entry(5, "waiting", { waits: [4], openWaits: [4] }),
  ];
  const read = { ...readOf(entries), now: here };

  test("with no arc of its session running, the shade rests on the arc in hand, closed, and no tile is selected", () => {
    const notMine = { ...readOf(entries), now: null };
    expect(cycleShadeRest(notMine)).toBe(CYCLE_SHADE_REST);
    expect(cycleShadeLine(read, CYCLE_SHADE_REST.shown)?.n).toBe(2);
    expect(CYCLE_SHADE_REST.open).toBe(false);
    expect(cycleShadeChosen(read, CYCLE_SHADE_REST)).toBeNull();
  });

  test("with its session's own arc running, the shade rests on that arc, open to its steps", () => {
    expect(cycleShadeRest(read)).toBe(CYCLE_SHADE_REST_OPEN);
    expect(cycleShadeLine(read, CYCLE_SHADE_REST_OPEN.shown)?.n).toBe(2);
    expect(CYCLE_SHADE_REST_OPEN.open).toBe(true);
    expect(cycleShadeChosen(read, CYCLE_SHADE_REST_OPEN)).toBe(entryKey(2));
    // Its tile closes it, as it closes any open line.
    expect(pressCycleShadeTile(read, CYCLE_SHADE_REST_OPEN, entryKey(2))).toEqual(CYCLE_SHADE_REST);
  });

  test("a press on another arc's tile puts that arc on the line and opens it", () => {
    const pick = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(4));
    expect(pick).toEqual({ shown: entryKey(4), open: true });
    expect(cycleShadeLine(read, pick.shown)?.n).toBe(4);
    expect(cycleShadeChosen(read, pick)).toBe(entryKey(4));
  });

  test("a press on the tile of the arc on the line opens and closes its steps, and leaves it there", () => {
    const opened = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(2));
    expect(opened).toEqual({ shown: null, open: true });
    expect(cycleShadeChosen(read, opened)).toBe(entryKey(2));
    expect(pressCycleShadeTile(read, opened, entryKey(2))).toEqual({ shown: null, open: false });

    const moved = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(1));
    const closed = pressCycleShadeTile(read, moved, entryKey(1));
    expect(closed).toEqual({ shown: entryKey(1), open: false });
    // A picked arc stays selected while it holds the line, open or closed.
    expect(cycleShadeChosen(read, closed)).toBe(entryKey(1));
  });

  test("selection is one arc: a second tile takes the first one's place", () => {
    const first = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(4));
    const second = pressCycleShadeTile(read, first, entryKey(5));
    expect(second).toEqual({ shown: entryKey(5), open: true });
    expect(cycleShadeChosen(read, second)).toBe(entryKey(5));
  });

  test("a press on the line itself opens and closes it", () => {
    const moved = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(4));
    expect(pressCycleShadeLine(moved)).toEqual({ shown: entryKey(4), open: false });
    expect(pressCycleShadeLine(CYCLE_SHADE_REST)).toEqual({ shown: null, open: true });
  });

  test("a press on the map's ground returns the line to the shade's rest", () => {
    expect(pressCycleShadeGround(read)).toBe(CYCLE_SHADE_REST_OPEN);
    expect(cycleShadeLine(read, pressCycleShadeGround(read).shown)?.n).toBe(2);
    expect(pressCycleShadeGround({ now: null })).toBe(CYCLE_SHADE_REST);
  });

  test("a key that is no arc of the cycle, as a seal's is, leaves the line alone", () => {
    const moved = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(4));
    expect(pressCycleShadeTile(read, moved, "sA")).toBe(moved);
  });

  test("an arc the cycle no longer holds leaves the line to the shade's rest", () => {
    const moved = pressCycleShadeTile(read, CYCLE_SHADE_REST, entryKey(5));
    const without = { ...readOf(entries.slice(0, 4)), now: here };
    expect(cycleShadeKeeps(without, moved)).toBe(CYCLE_SHADE_REST_OPEN);
    expect(cycleShadeKeeps({ ...without, now: null }, moved)).toBe(CYCLE_SHADE_REST);
    expect(cycleShadeKeeps(read, moved)).toBe(moved);
    expect(cycleShadeKeeps(without, CYCLE_SHADE_REST)).toBe(CYCLE_SHADE_REST);
  });

  test("a cycle with nothing left to land has no line until a tile is pressed", () => {
    const done = readOf([entry(1, "joined")]);
    expect(cycleShadeLine(done, null)).toBeNull();
    expect(cycleShadeChosen(done, { shown: null, open: true })).toBeNull();
    const picked = pressCycleShadeTile(done, CYCLE_SHADE_REST, entryKey(1));
    expect(cycleShadeLine(done, picked.shown)?.n).toBe(1);
  });

  test("the map's lead is the least left of its marks", () => {
    expect(cycleMapLead([32, 10, 118])).toBe(10);
    expect(cycleMapLead([32, 140])).toBe(32);
    expect(cycleMapLead([])).toBe(0);
  });
});

describe("the keeper's one caution line", () => {
  test("a keeper that ran cleanly, or never ran, says nothing", () => {
    expect(cycleKeeperTrouble({})).toBeUndefined();
    expect(cycleKeeperTrouble({ run: { when: "today", rejected: [] } })).toBeUndefined();
  });

  test("a failed run gives its reason", () => {
    expect(cycleKeeperTrouble({ run: { when: "today", failed: "the model timed out", rejected: [] } })).toBe(
      "The keeper's last run failed: the model timed out",
    );
  });

  test("a change it could not make is named with why", () => {
    expect(
      cycleKeeperTrouble({ run: { when: "today", rejected: [{ what: "Move entry 3", reason: "it has started" }] } }),
    ).toBe("The keeper could not make a change. Move entry 3: it has started.");
  });

  test("several are counted, and the first is named", () => {
    const rejected = [
      { what: "Move entry 3", reason: "it has started" },
      { what: "Drop sketch B", reason: "an entry came from it" },
    ];
    expect(cycleKeeperTrouble({ run: { when: "today", rejected } })).toBe(
      "The keeper could not make 2 changes. Move entry 3: it has started.",
    );
  });

  test("a failed run outranks a change it could not make", () => {
    const run = { when: "today", failed: "no answer", rejected: [{ what: "Move entry 3", reason: "it has started" }] };
    expect(cycleKeeperTrouble({ run })).toBe("The keeper's last run failed: no answer");
  });
});
