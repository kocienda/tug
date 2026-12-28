/**
 * A statement of arcs: the spec parsed by the core's rules, and what each row
 * of a drawn one reads against the cycle and the arc log.
 */

import { describe, expect, test } from "bun:test";

import fixture from "./fixtures/arc-statements.json";
import {
  ARC_COMMAND,
  arcCommandArgs,
  arcCommandText,
  arcNameFromBrief,
  arcRowReading,
  briefHolder,
  entryForArc,
  entryStatedArc,
  landedCycles,
  parseArcStatement,
  refusalWords,
  statementRefusal,
  type ArcRowReading,
  type StatedArc,
} from "@/lib/arc-statement";
import type { CitedArcAnswer } from "@/lib/arc-citation-store";
import type { CycleEntryWire, CycleWire, ProjectChangeset } from "@/lib/changeset-types";
import { isCycleOfProject } from "@/components/tugways/cards/use-arc-statements";

interface FixtureCase {
  name: string;
  /** A fence body; absent on a whole-answer case, which only the core reads. */
  spec?: string;
  answer?: string;
  arcs?: StatedArc[];
  error?: string;
  warnings?: number;
}

describe("parseArcStatement", () => {
  const all = fixture as FixtureCase[];
  const cases = all.filter((c): c is FixtureCase & { spec: string } => c.spec !== undefined);

  test("the shared fixture covers every rule", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(all.some((c) => c.answer !== undefined)).toBe(true);
  });

  for (const c of cases) {
    test(c.name, () => {
      const parsed = parseArcStatement(c.spec);
      if (c.error !== undefined) {
        // Undrawable is an error; refused whole but drawable is `refused`.
        // Either is the core's refusal at the same path.
        const reason = "error" in parsed ? parsed.error : parsed.refused;
        expect(reason).toBeDefined();
        expect(reason?.split(": ")[0]).toBe(c.error);
        return;
      }
      if ("error" in parsed) throw new Error(`${c.name}: ${parsed.error}`);
      expect(parsed.refused).toBeUndefined();
      expect(parsed.arcs).toEqual(c.arcs ?? []);
      expect(parsed.warnings.length).toBe(c.warnings ?? 0);
    });
  }
});

describe("arcCommandText", () => {
  test("is the line the brief skill writes", () => {
    expect(arcCommandText({ name: "cast-files", brief: "briefs/cast.md" })).toBe("/arc cast-files @briefs/cast.md");
  });
});

describe("the command a cycle's entry starts with", () => {
  const command = (entry: { name?: string; brief: string }): string =>
    `/${ARC_COMMAND} ${arcCommandArgs(entryStatedArc(entry))}`;

  test("names the entry by the name it was queued under, and its brief", () => {
    expect(command({ name: "cast-files", brief: "briefs/cast-brief.md" })).toBe("/arc cast-files @briefs/cast-brief.md");
  });

  test("is the line the one writer writes for the same arc", () => {
    const arc = entryStatedArc({ name: "cast-files", brief: "./briefs/cast-brief.md" });
    expect(arc).toEqual({ name: "cast-files", brief: "briefs/cast-brief.md" });
    expect(command({ name: "cast-files", brief: "./briefs/cast-brief.md" })).toBe(arcCommandText(arc));
  });

  test("an entry queued under no name takes the name /arc derives from its brief", () => {
    expect(command({ brief: "briefs/one-door-brief.md" })).toBe("/arc one-door @briefs/one-door-brief.md");
    expect(command({ name: "", brief: "briefs/one-door-brief.md" })).toBe("/arc one-door @briefs/one-door-brief.md");
  });

  test("the derived name is the file's stem, with a trailing -brief removed", () => {
    expect(arcNameFromBrief("briefs/one-door-brief.md")).toBe("one-door");
    expect(arcNameFromBrief("briefs/deep/one-door.md")).toBe("one-door");
    expect(arcNameFromBrief("one-door-brief.md")).toBe("one-door");
    expect(arcNameFromBrief("briefs/-brief.md")).toBe("-brief");
    expect(arcNameFromBrief("briefs/brief-notes.md")).toBe("brief-notes");
  });
});

function entry(n: number, name: string, state: CycleEntryWire["state"]): CycleEntryWire {
  return { n, brief: "briefs/a.md", name, waits: [], added: "2026-11-27T00:00:00Z", state };
}

function cycle(entries: CycleEntryWire[]): CycleWire {
  return {
    id: "bb8f39b5",
    name: "run",
    created: "2026-11-27T00:00:00Z",
    updated: "2026-11-27T00:00:00Z",
    project_dir: "/p",
    entries,
    landed: 0,
  };
}

const PENDING: CitedArcAnswer = { status: "pending" };
const MISSING: CitedArcAnswer = { status: "missing" };

describe("arcRowReading", () => {
  const arc = { name: "one" };

  for (const [state, word, command] of [
    ["ready", "Ready", true],
    ["waiting", "Waiting", true],
    ["running", "Running", false],
    ["joined", "Landed", false],
    ["dropped", "Dropped", false],
  ] as const) {
    test(`an entry ${state} reads ${word}`, () => {
      const reading = arcRowReading(arc, [cycle([entry(1, "one", state)])], PENDING);
      expect(reading).toEqual({ state, word, command });
    });
  }

  test("with no entry, a joined fate reads Landed", () => {
    expect(arcRowReading(arc, [], { status: "found", fate: "joined", joinSha: "abc1234" })).toEqual({
      state: "joined",
      word: "Landed",
      command: false,
    });
  });

  test("with no entry, a live fate reads Running", () => {
    expect(arcRowReading(arc, [], { status: "found", fate: "live" })).toEqual({
      state: "running",
      word: "Running",
      command: false,
    });
  });

  test("with no entry, a discarded fate reads Discarded", () => {
    expect(arcRowReading(arc, [], { status: "found", fate: "discarded" })).toEqual({
      state: "dropped",
      word: "Discarded",
      command: false,
    });
  });

  test("with no entry, a missing or pending answer reads Not queued", () => {
    const none: ArcRowReading = { state: "none", word: "Not queued", command: true };
    expect(arcRowReading(arc, [], MISSING)).toEqual(none);
    expect(arcRowReading(arc, [], PENDING)).toEqual(none);
  });

  test("an entry is preferred over the arc log's answer", () => {
    const reading = arcRowReading(arc, [cycle([entry(1, "one", "ready")])], { status: "found", fate: "joined" });
    expect(reading.word).toBe("Ready");
  });

  test("an unsettled entry is preferred over a settled one of the same name", () => {
    const cycles = [cycle([entry(1, "one", "waiting"), entry(2, "one", "dropped")])];
    expect(arcRowReading(arc, cycles, PENDING).word).toBe("Waiting");
  });

  test("among settled entries of one name the highest number is read", () => {
    const cycles = [cycle([entry(1, "one", "dropped"), entry(3, "one", "joined"), entry(2, "one", "dropped")])];
    expect(arcRowReading(arc, cycles, PENDING).word).toBe("Landed");
  });

  test("an entry named for another arc is not read", () => {
    expect(arcRowReading(arc, [cycle([entry(1, "two", "ready")])], MISSING).word).toBe("Not queued");
  });
});

describe("landedCycles", () => {
  const liveArc = (name: string) => ({ kind: "arc", display_name: name }) as ProjectChangeset["changesets"][number];

  test("the last arc of a run is read as landed from the cycle its join closed", () => {
    const closed = cycle([entry(1, "first", "joined"), entry(2, "last", "joined")]);
    const landed = landedCycles({ closed_cycles: [closed], changesets: [] });
    // The open list no longer holds the cycle, so only the closed one names the arc.
    expect(entryForArc("last", [])).toBeNull();
    expect(arcRowReading({ name: "last" }, landed, { status: "pending" }).word).toBe("Landed");
  });

  test("a name a live arc wears again is not read from a closed cycle", () => {
    const closed = cycle([entry(1, "kept", "joined"), entry(2, "again", "joined")]);
    const landed = landedCycles({ closed_cycles: [closed], changesets: [liveArc("again")] });
    expect(entryForArc("again", landed)).toBeNull();
    expect(entryForArc("kept", landed)?.state).toBe("joined");
  });

  test("a closed cycle whose every entry is live again is left out, and none is none", () => {
    const closed = cycle([entry(1, "again", "dropped")]);
    expect(landedCycles({ closed_cycles: [closed], changesets: [liveArc("again")] })).toEqual([]);
    expect(landedCycles({ changesets: [] })).toEqual([]);
  });
});

describe("isCycleOfProject", () => {
  test("a card's checkout and an arc's worktree inside it share its cycles", () => {
    expect(isCycleOfProject("/u/src/tug", "/u/src/tug")).toBe(true);
    expect(isCycleOfProject("/u/src/tug", "/u/src/tug/")).toBe(true);
    expect(isCycleOfProject("/u/src/tug", "/u/src/tug/.tug/worktrees/work-statement")).toBe(true);
  });

  test("another checkout does not", () => {
    expect(isCycleOfProject("/u/src/tug", "/u/src/tugboat")).toBe(false);
    expect(isCycleOfProject("/u/src/tug", "/u/src")).toBe(false);
  });
});

describe("a refused statement", () => {
  test("naming one brief twice is drawn with both arcs and refused at the later", () => {
    const parsed = parseArcStatement(
      '{"tugarcs": 1, "arcs": [{"name": "a", "brief": "briefs/x.md"}, {"name": "b", "brief": "./briefs/x.md"}]}',
    );
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.refused?.startsWith("arcs[1].brief")).toBe(true);
    expect(parsed.arcs.map((a) => [a.name, a.brief])).toEqual([
      ["a", "briefs/x.md"],
      ["b", "briefs/x.md"],
    ]);
  });

  test("whose waits loop is drawn and refused", () => {
    const parsed = parseArcStatement(
      '{"tugarcs": 1, "arcs": [{"name": "a", "brief": "briefs/a.md", "after": ["b"]}, {"name": "b", "brief": "briefs/b.md"}]}',
    );
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.refused?.startsWith("arcs[")).toBe(true);
    expect(parsed.arcs.length).toBe(2);
  });

  test("that is not JSON is undrawable", () => {
    expect("error" in parseArcStatement("not json")).toBe(true);
  });
});

function on(brief: string, e: Partial<CycleEntryWire> & Pick<CycleEntryWire, "n" | "state">): CycleEntryWire {
  return { brief, waits: [], added: "2026-11-27T00:00:00Z", ...e };
}

describe("briefHolder", () => {
  const arc = { name: "beta", brief: "briefs/x.md" };

  test("an entry queued under another name holds the brief", () => {
    for (const state of ["ready", "waiting"] as const) {
      const held = on("briefs/x.md", { n: 1, state, name: "alpha" });
      expect(briefHolder(arc, [cycle([held])])).toBe(held);
    }
  });

  test("the arc's own queued entry does not, by its name or the name it was listed as", () => {
    expect(briefHolder(arc, [cycle([on("briefs/x.md", { n: 1, state: "ready", name: "beta" })])])).toBeNull();
    expect(
      briefHolder(arc, [cycle([on("briefs/x.md", { n: 1, state: "waiting", name: "q", listed_as: "beta" })])]),
    ).toBeNull();
  });

  test("a running or joined entry holds, named by its arc, even for its own name", () => {
    for (const state of ["running", "joined"] as const) {
      const held = on("./briefs/x.md", { n: 2, state, name: "beta", arc: { name: "beta" } });
      expect(briefHolder(arc, [cycle([held])])).toBe(held);
    }
    const refusal = statementRefusal(
      [{ name: "gamma", brief: "briefs/x.md" }],
      [cycle([on("briefs/x.md", { n: 1, state: "joined", name: "q", arc: { name: "real" } })])],
      null,
    );
    expect(refusal).toBe("arcs[0].brief: briefs/x.md already carries arc real; write a brief of its own for gamma");
  });

  test("a dropped entry, or one with no holder name, holds nothing", () => {
    expect(briefHolder(arc, [cycle([on("briefs/x.md", { n: 1, state: "dropped", name: "alpha" })])])).toBeNull();
    expect(briefHolder(arc, [cycle([on("briefs/x.md", { n: 1, state: "ready" })])])).toBeNull();
  });

  test("a brief in another project is held by its absolute path, never by a relative one", () => {
    const far = on("briefs/x.md", { n: 1, state: "ready", name: "alpha", project: "/work/webbo" });
    expect(briefHolder(arc, [cycle([far])])).toBeNull();
    expect(briefHolder({ name: "beta", brief: "/work/webbo/briefs/x.md" }, [cycle([far])])).toBe(far);
    const near = on("briefs/x.md", { n: 2, state: "ready", name: "alpha", brief_path: "/work/arthur/briefs/x.md" });
    expect(briefHolder({ name: "beta", brief: "/work/arthur/briefs/x.md" }, [cycle([near])])).toBe(near);
    expect(briefHolder({ name: "beta", brief: "/work/webbo/briefs/x.md" }, [cycle([near])])).toBeNull();
  });

  test("an entry on another brief holds nothing", () => {
    expect(briefHolder(arc, [cycle([on("briefs/y.md", { n: 1, state: "ready", name: "alpha" })])])).toBeNull();
  });
});

describe("statementRefusal", () => {
  const queued = on("briefs/x.md", { n: 1, state: "ready", name: "alpha", stated_by: { session: "own" } });

  test("checks only arcs no entry names, and words the first held brief as the core does", () => {
    const cycles = [cycle([queued, on("briefs/z.md", { n: 2, state: "ready", name: "zeta" })])];
    expect(
      statementRefusal(
        [
          { name: "zeta", brief: "briefs/x.md" },
          { name: "beta", brief: "briefs/x.md" },
        ],
        cycles,
        null,
      ),
    ).toBe("arcs[1].brief: briefs/x.md already carries arc alpha; write a brief of its own for beta");
    expect(statementRefusal([{ name: "gamma", brief: "briefs/y.md" }], cycles, null)).toBeNull();
  });

  test("passes over its own session's queued entries the frame no longer names, and no other session's", () => {
    const arcs = [{ name: "beta", brief: "briefs/x.md" }];
    expect(statementRefusal(arcs, [cycle([queued])], "own")).toBeNull();
    expect(statementRefusal(arcs, [cycle([queued])], "other")).not.toBeNull();
    const theirs = { ...queued, stated_by: { session: "other" } };
    expect(statementRefusal(arcs, [cycle([theirs])], "own")).not.toBeNull();
  });

  test("refusalWords drops the leading path", () => {
    expect(refusalWords("arcs[1].brief: briefs/x.md already carries arc alpha")).toBe(
      "briefs/x.md already carries arc alpha",
    );
    expect(refusalWords("arcs[0].after: the waits close a loop through a")).toBe("the waits close a loop through a");
  });
});
