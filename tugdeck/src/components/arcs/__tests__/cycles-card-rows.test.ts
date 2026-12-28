/**
 * cycles-card-rows — which rows an opened entry or sketch has, what they
 * name, and how it says it stands.
 */

import { describe, expect, it } from "bun:test";

import { cycleEntryNoSteps, cycleEntryRows, cycleEntryStanding, cycleSketchRows, type CycleEntryRow } from "@/components/arcs/cycles-card-rows";
import { entryKey, sketchKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleReadEntry, CycleReadSketch } from "@/components/tugways/cycle-surface/cycle-read";

function entry(n: number, state: CycleReadEntry["state"], more: Partial<CycleReadEntry> = {}): CycleReadEntry {
  return {
    n,
    key: entryKey(n),
    title: `Entry ${n}`,
    brief: `briefs/e${n}.md`,
    briefPath: `/work/briefs/e${n}.md`,
    waits: [],
    openWaits: [],
    from: [],
    state,
    where: null,
    sentence: "how it stands",
    arcEntry: null,
    planEntry: null,
    track: null,
    steps: [],
    ...more,
  };
}

const sketch = (letter: string): CycleReadSketch => ({
  letter,
  key: sketchKey(letter),
  want: `want ${letter}`,
  text: "",
  entries: [],
  standing: "own",
});

const rowsOf = (one: CycleReadEntry, others: CycleReadEntry[] = [], sketches: CycleReadSketch[] = []): CycleEntryRow[] =>
  cycleEntryRows({ entries: [...others, one].sort((a, b) => a.n - b.n), sketches, projectDir: "/work" }, one);
const names = (rows: readonly CycleEntryRow[]): string[] => rows.map((row) => row.name);

describe("cycleEntryRows", () => {
  it("gives a ready entry with nothing more to say its cycle and its brief", () => {
    expect(rowsOf(entry(1, "ready"))).toEqual([{ name: "Cycle" }, { name: "Brief", brief: { path: "/work/briefs/e1.md" } }]);
  });

  it("has every row, in order, when each has something to say", () => {
    const one = entry(2, "running", { arc: "two", session: "s", from: ["A"], group: "Later", note: "a feel check", waits: [1] });
    const rows = rowsOf(one, [entry(1, "joined"), entry(3, "waiting", { waits: [2] })], [sketch("A")]);
    expect(names(rows)).toEqual(["Cycle", "Arc", "Brief", "From", "Group", "Gate", "Waits on", "Needed by"]);
    expect(rows).toContainEqual({ name: "Waits on", entries: [{ key: "e1", text: "1 · Entry 1" }] });
    expect(rows).toContainEqual({ name: "Needed by", entries: [{ key: "e3", text: "3 · Entry 3" }] });
  });

  it("names a running arc's session, and a joined arc's commit where it landed", () => {
    expect(rowsOf(entry(1, "running", { arc: "one", session: "s" }))[1]).toEqual({ name: "Arc", arc: "one", session: "s", root: "/work" });
    expect(rowsOf(entry(1, "joined", { arc: "one", joinedAs: "abc", arcProject: "/other" }))[2]).toEqual({
      name: "Arc",
      arc: "one",
      commit: "abc",
      root: "/other",
    });
  });

  it("names who worked a landed arc in a row of its own, and who queued it", () => {
    const workedBy = [
      { session: "s-1", callsign: "able-ant", at: "2026-12-20T10:00:00Z" },
      { session: "s-2", at: "2026-12-20T11:00:00Z" },
    ];
    const startedFrom = { session: "s-q", turn: 3 };
    const rows = rowsOf(entry(1, "joined", { arc: "one", joinedAs: "abc", workedBy, startedFrom }));
    expect(names(rows)).toEqual(["Cycle", "Arc", "Session", "Started from", "Brief"]);
    expect(rows[1]).toEqual({ name: "Arc", arc: "one", commit: "abc", root: "/work" });
    expect(rows[2]).toEqual({ name: "Session", sessions: workedBy });
    expect(rows[3]).toEqual({ name: "Started from", from: startedFrom });
    // Nobody recorded, or nobody who may be named: no row, not an empty one.
    expect(names(rowsOf(entry(1, "joined", { arc: "one" })))).toEqual(["Cycle", "Arc", "Brief"]);
  });

  it("names the project of work that is not in the cycle's own", () => {
    const project = { name: "Project", text: "tug-site", dir: "/work/tug-site" } as const;
    expect(rowsOf(entry(1, "ready", { project: "/work/tug-site" }))[1]).toEqual(project);
    expect(rowsOf(entry(1, "running", { arc: "one", arcProject: "/work/tug-site" }))[1]).toEqual(project);
    expect(names(rowsOf(entry(1, "ready")))).not.toContain("Project");
    // An arc running in the cycle's project on another project's brief is work here.
    expect(names(rowsOf(entry(1, "running", { arc: "one", project: "/work/tug-site" })))).not.toContain("Project");
  });

  it("says who promised a stub in place of a brief", () => {
    const promised = entry(4, "stub", { group: "Later", stub: { text: "the docs", brief: "briefs/e1.md" } });
    expect(rowsOf(promised)).toEqual([
      { name: "Cycle" },
      { name: "Promised by", brief: { name: "briefs/e1.md" } },
      { name: "Group", text: "Later" },
    ]);
  });

  it("gives a spike a brief only when it was written up in one, and a checklist none", () => {
    const spike = {
      id: "4d5e6f70",
      title: "Where?",
      question: "Where?",
      state: "open",
      effect: "blocks",
      options: [],
      created: "",
      updated: "",
    } as const;
    const wrote = { ...spike, options: [], brief: "briefs/where.md", brief_path: "/work/briefs/where.md" };
    const bare = { brief: "", briefPath: undefined };
    expect(names(rowsOf(entry(1, "ready", { ...bare, kind: "spike", spike: { ...spike, options: [] } })))).toEqual(["Cycle"]);
    expect(rowsOf(entry(1, "ready", { ...bare, kind: "spike", spike: wrote }))[1]).toEqual({
      name: "Brief",
      brief: { path: "/work/briefs/where.md" },
    });
    expect(names(rowsOf(entry(1, "ready", { ...bare, kind: "checklist" })))).toEqual(["Cycle"]);
  });

  it("leaves out a wait on a number, and a sketch, the cycle does not hold", () => {
    expect(names(rowsOf(entry(1, "waiting", { waits: [9], from: ["Z"] })))).toEqual(["Cycle", "Brief"]);
  });
});

describe("cycleSketchRows", () => {
  const a = sketch("A");
  const b: CycleReadSketch = { ...sketch("B"), standing: "follows", follows: "A" };
  const source = { session: "s", turn: 4, said: "go" };

  it("names what it follows, what follows it, what came from it and where it was written", () => {
    const read = { entries: [entry(1, "joined"), entry(2, "ready"), entry(3, "ready")], sketches: [a, b, { ...sketch("C"), follows: "B" }] };
    const rows = cycleSketchRows(read, { ...b, entries: [1, 3], sources: [source] });
    expect(rows.map((row) => row.name)).toEqual(["Cycle", "Follows", "Followed by", "Entries", "Source"]);
    expect(rows[1]).toEqual({ name: "Follows", sketches: [a] });
    expect(rows[3]).toEqual({
      name: "Entries",
      entries: [
        { key: "e1", text: "1 · Entry 1" },
        { key: "e3", text: "3 · Entry 3" },
      ],
    });
    expect(rows[4]).toEqual({ name: "Source", sources: [source] });
  });

  it("says a sketch has no entries yet, unless it was dropped", () => {
    const read = { entries: [], sketches: [a] };
    expect(cycleSketchRows(read, a)).toEqual([{ name: "Cycle" }, { name: "Entries", entries: [] }]);
    expect(cycleSketchRows(read, { ...a, dropped: true })).toEqual([{ name: "Cycle" }]);
  });
});

describe("how an opened entry stands", () => {
  it("leaves a gate's words to the Gate row", () => {
    expect(cycleEntryStanding(entry(1, "ready", { note: "a gate", sentence: "a gate" }))).toBe("Ready to start");
    expect(cycleEntryStanding(entry(1, "ready", { kind: "spike", note: "a gate", sentence: "a gate" }))).toBe("Waiting for an answer");
    expect(cycleEntryStanding(entry(1, "waiting", { note: "a gate", sentence: "a gate" }))).toBe("Not ready");
    expect(cycleEntryStanding(entry(1, "waiting", { note: "a gate", sentence: "Waits on 2" }))).toBe("Waits on 2");
  });

  it("says why a begun arc has no steps, and nothing of one that has not begun", () => {
    expect(cycleEntryNoSteps(entry(1, "running", { arc: "one" }), 0, undefined)).toContain("Devising");
    expect(cycleEntryNoSteps(entry(1, "running", { arc: "one" }), 3, undefined)).toBeNull();
    for (const state of ["ready", "waiting", "stub", "dropped"] as const) {
      expect(cycleEntryNoSteps(entry(1, state), 0, undefined)).toBeNull();
    }
  });
});
