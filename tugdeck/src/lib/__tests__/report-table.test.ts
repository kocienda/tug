import { describe, expect, test } from "bun:test";

import { KINDS, NOW_MS, SCREENSHOT } from "@/mockups/mockup-report-audit-fixtures";

import {
  FAILURE_PREVIEW_CHARS,
  FAILURE_PREVIEW_LINES,
  failurePreview,
  formatSecs,
  reportTable,
  unitWord,
  type ReportCallState,
  type ReportRow,
  type ReportTable,
} from "../report-model";
import type { Run, RunUnit } from "../report-store";
import type { RunShape } from "../run-shape";

const NOW = 100_000;

function file(name: string, index: number, rest: Partial<RunUnit>): RunUnit {
  return { name, index, status: "pending", ...rest };
}

const rowsOf = (runs: Run[], state: ReportCallState, callFailed = false): ReportRow[] =>
  reportTable({ runs }, state, NOW, { callFailed }).rows;

const rowOf = (run: Run, state: ReportCallState, callFailed = false): ReportRow => rowsOf([run], state, callFailed)[0]!;

/** An app-test chunk mid-run: four landed (one red), two in flight, four to come. */
const MID_RUN: Run = {
  runId: "r",
  label: "app-test",
  text: "at0339 FAIL",
  done: 4,
  total: 10,
  failures: 1,
  unit: "file",
  jobs: 2,
  units: [
    file("at0277", 0, { status: "pass", secs: 7, median: 6 }),
    file("at0303", 1, { status: "pass", secs: 9, median: 8 }),
    file("at0310", 2, { status: "pass", secs: 5, median: 5 }),
    file("at0339", 3, { status: "fail", secs: 14, median: 9, title: "clears", message: "timed out" }),
    file("at0341", 4, { status: "running", startedAtMs: NOW - 12_000, median: 9 }),
    file("at0352", 5, { status: "running", startedAtMs: NOW - 31_000, median: 11 }),
    file("at0360", 6, { median: 7 }),
    file("at0366", 7, { median: 6 }),
    file("at0372", 8, { median: 8 }),
    file("at0381", 9, { median: 12 }),
  ],
};

const PASSED = [file("a", 0, { status: "pass" }), file("b", 1, { status: "pass" })];

/** A whole run of two files that said it finished. */
const WHOLE: Run = { runId: "w", label: "loop", done: 2, total: 2, unit: "file", finished: true, units: PASSED };

describe("the time left", () => {
  test("is the medians left, a running file's less what it has spent, over the jobs", () => {
    // Pending 7+6+8+12 = 33; at0341 9-12 → 0; at0352 11-31 → 0. Over 2 jobs, 16.5.
    expect(rowOf(MID_RUN, "running").left).toBe("~17s left");
    expect(rowOf(MID_RUN, "finished").left).toBeUndefined();
  });

  test("takes a unit no median knows at the typical one", () => {
    const units = MID_RUN.units!.map((u) => (u.name === "at0372" || u.name === "at0381" ? { ...u, median: undefined } : u));
    // The typical median is (6+8+5+9+9+11+7+6)/8 = 7.625, so (7+6+7.625×2)/2 = 14.1.
    expect(rowOf({ ...MID_RUN, units }, "running").left).toBe("~14s left");
  });
});

describe("the end of a run", () => {
  test("a listed unit still to land never reported, whatever the call did", () => {
    const units = [file("a", 0, { status: "pass" }), file("b", 1, { status: "running", startedAtMs: NOW }), file("c", 2, {})];
    for (const callFailed of [false, true]) {
      const row = rowOf({ ...WHOLE, done: 1, total: 3, units }, "finished", callFailed);
      expect(row.units.map((u) => u.status)).toEqual(["pass", "unreported", "unreported"]);
    }
  });

  test("a phase in hand resolves by the call's outcome, and needs no word that it finished", () => {
    const units = [file("compile", 0, { status: "pass", secs: 61 }), file("sign", 1, { status: "running", startedAtMs: NOW })];
    const build: Run = { runId: "b", label: "build-app", done: 1, total: 2, unit: "phase", units };
    const read = (callFailed: boolean) => {
      const row = rowOf(build, "finished", callFailed);
      return [row.units[1]?.status, row.state];
    };
    expect(read(false)).toEqual(["pass", "passed"]);
    expect(read(true)).toEqual(["fail", "failed"]);
    const never = { ...build, units: [units[0]!, file("sign", 1, {})] };
    expect(rowOf(never, "finished").state, "one that never began is not landed").toBe("stopped");
  });

  test("the verdict names the unit and what went wrong", () => {
    const verdict = (run: Partial<Run>, callFailed = false) => rowOf({ ...WHOLE, ...run }, "finished", callFailed).verdict;
    expect(verdict({})).toBe("2 files passed");
    expect(verdict({ finished: undefined })).toBe("the run did not say it finished");
    const recovered = [file("a", 0, { status: "pass", history: "red in the last 2 runs" }), PASSED[1]!];
    expect(verdict({ units: recovered })).toBe("2 files passed · 1 recovered");
    const mixed = [...PASSED, file("c", 2, { status: "skipped" }), file("d", 3, { status: "running" }), file("e", 4, {})];
    expect(verdict({ done: 3, total: 5, units: mixed })).toBe("3 of 5 files reported · 2 never reported");
    const reds = [PASSED[0]!, file("b", 1, { status: "fail" }), file("c", 2, { status: "stalled" }), file("d", 3, {})];
    expect(verdict({ done: 3, total: 4, units: reds })).toBe("1 of 4 files failed, 1 stalled · 1 never reported");
    const tally: Partial<Run> = { unit: "test", done: 800, total: 1412, failures: 0, units: [] };
    expect(verdict(tally)).toBe("800 of 1,412 tests reported");
    expect(verdict({ ...tally, done: 0, total: 0 })).toBe("no tests");
  });

  test("the verdict of what passes and fails nothing is its count", () => {
    const wait: Run = { runId: "w", unit: "probe", done: 23, text: "waiting 5s" };
    expect(rowOf({ ...wait, finished: true }, "finished").verdict).toBe("held after 23 tries");
    expect(rowOf(wait, "finished", true).verdict).toBe("did not hold after 23 tries");
    // A probe that held ends the wait short of the size it expected.
    const watch: Run = { runId: "s", unit: "byte", done: 2_360_000_000, total: 8_000_000_000 };
    expect(rowOf({ ...watch, finished: true }, "finished")).toMatchObject({ state: "passed", verdict: "held at 2.4 GB of 8.0 GB" });
    expect(rowOf(watch, "finished", true).verdict).toBe("did not hold at 2.4 GB of 8.0 GB");
    const tsc: Run = { runId: "t", unit: "error", done: 0, total: 0, failures: 0, finished: true, units: [] };
    expect(rowOf(tsc, "finished").verdict).toBe("no errors");
  });

  test("only a failed run has a next act, which names its reds without running it again", () => {
    const act = (label: string, unit: string, callFailed = true) =>
      rowOf({ ...WHOLE, label, unit }, "finished", callFailed).nextAct;
    expect(act("app-test", "file")).toBe("see the Failures section");
    expect(act("rust", "test")).toBe("tugtool test last --failures");
    expect(act("bun", "file")).toBe("tugtool test last --failures");
    expect(act("arc verify", "surface")).toBeNull();
    expect(act("rust", "test", false)).toBeNull();
  });
});

describe("what a press opens", () => {
  test("every unit of a run that lists them, and nothing of one that sends its reds", () => {
    expect(rowOf(MID_RUN, "running").results.map((u) => u.name)).toEqual(MID_RUN.units!.map((u) => u.name));
    const red = file("x::y", 40, { status: "fail" });
    expect(rowOf({ runId: "t", unit: "test", done: 9, total: 90, failures: 1, units: [red] }, "running").results).toEqual([]);
    // One test, and it failed: the red is a row already.
    expect(rowOf({ runId: "t", unit: "test", done: 1, total: 1, failures: 1, units: [red] }, "finished").results).toEqual([]);
  });
});

describe("runs that share a row", () => {
  const BUILD: Run = {
    runId: "b",
    label: "build-app",
    unit: "phase",
    done: 1,
    total: 2,
    units: [file("build", 0, { status: "pass", secs: 40 }), file("sign", 1, { status: "running", startedAtMs: NOW - 5_000 })],
  };
  const surfaces = (deck: RunUnit["status"]): Run => ({
    runId: "v",
    label: "arc verify",
    unit: "surface",
    nests: true,
    done: 1,
    total: 3,
    units: [file("docs", 0, { status: "pass" }), file("deck", 1, { status: deck }), file("rust", 2, {})],
  });

  test("a run of phases is one row with the counting run beside it, before it or after", () => {
    const files = { ...MID_RUN, runId: "f" };
    for (const runs of [[BUILD, files], [files, BUILD]]) {
      const rows = rowsOf(runs, "running");
      expect(rows.map((row) => row.runId)).toEqual(["f"]);
      expect(rows[0]?.phases.map((u) => u.name)).toEqual(["build", "sign"]);
      expect(rows[0]?.results).toHaveLength(12);
      expect(rows[0]?.count, "it lists its files, so it counts them").toBe("4/10 files");
    }
    expect(rowsOf([BUILD], "running").map((row) => row.count)).toEqual(["1/2 phases"]);
    // The row is one element from its first report on, whichever run joins it.
    expect([[BUILD], [BUILD, MID_RUN], [MID_RUN, BUILD]].map((runs) => rowsOf(runs, "running")[0]?.key)).toEqual([
      BUILD.runId,
      BUILD.runId,
      MID_RUN.runId,
    ]);
    // Under one label it is the same reporter's run.
    expect(rowsOf([BUILD, { ...files, label: "build-app" }], "running")).toHaveLength(2);
  });

  test("a red that is a phase stands under its run, and one the run counted does not", () => {
    const failed = { ...BUILD, units: [BUILD.units![0]!, file("sign", 1, { status: "fail" })] };
    const tests: Run = { runId: "t", label: "golden", unit: "test", done: 40, total: 90, failures: 0 };
    const reds = (...runs: Run[]) => rowsOf(runs, "running").map((row) => [row.reds.map((u) => u.name), row.redsArePhases]);
    expect(reds(failed)).toEqual([[["sign"], true]]);
    expect(reds(failed, tests)).toEqual([[["sign"], true]]);
    expect(reds(failed, MID_RUN), "its own files name what failed").toEqual([[["at0339"], false]]);
  });

  test("the phase in hand lands once the first listed unit begins", () => {
    const pending = { ...MID_RUN, units: MID_RUN.units!.map((u) => ({ ...u, status: "pending" as const })) };
    expect(rowsOf([BUILD, pending], "running")[0]?.phases.map((u) => u.status)).toEqual(["pass", "running"]);
    expect(rowsOf([BUILD, MID_RUN], "running")[0]?.phases.map((u) => u.status)).toEqual(["pass", "pass"]);
  });

  test("beside a run that lists nothing, the row counts and draws the phases it opens to", () => {
    const tests: Run = { runId: "t", label: "golden", unit: "test", done: 40, total: 90, failures: 0, text: "maps" };
    const read = (phase: Run, run: Run) => {
      const [row] = rowsOf([phase, run], "running");
      return { state: row!.state, count: row!.count, kind: row!.track.kind, opens: row!.results.length, now: row!.description };
    };
    const during = { state: "running", count: "1/2 phases", kind: "stages", opens: 2, now: "sign" } as const;
    expect(read(BUILD, tests)).toEqual(during);
    expect(read(BUILD, { ...tests, done: 90, finished: true }), "not over before its phases are").toEqual(during);
    // The phases are done and the tests are not: the line says how far those are.
    const built = { ...BUILD, done: 2, finished: true, units: PASSED };
    expect(read(built, tests)).toMatchObject({ state: "running", count: "2 phases", now: "40 of 90 tests · maps" });
    expect(read(built, { ...tests, done: 90, finished: true })).toMatchObject({ state: "passed", count: "2 phases" });
  });

  test("a run of phases beside a wait keeps a row of its own, whichever came first", () => {
    const under = { under: { runId: "v", slot: 1 } };
    const wait: Run = { runId: "w", label: "lab slot", unit: "probe", done: 64, finished: true, ...under };
    const lab = { ...BUILD, ...under };
    for (const kids of [[lab, wait], [wait, lab]]) {
      const [row] = rowsOf([surfaces("running"), ...kids], "running");
      expect(row!.children.map((c) => [c.underName, c.row.runId]).sort()).toEqual([["deck", "b"], ["deck", "w"]]);
    }
  });

  test("runs under one unit are one child, and children stand in the order of their units", () => {
    const at = (slot: number) => ({ under: { runId: "v", slot } });
    const runs = [
      surfaces("running"),
      { ...MID_RUN, runId: "rust-run", ...at(2) },
      { ...BUILD, ...at(1) },
      { ...MID_RUN, runId: "deck-run", ...at(1) },
    ];
    const [row, ...rest] = rowsOf(runs, "running");
    expect(rest).toEqual([]);
    expect(row!.children.map((c) => [c.underName, c.row.runId, c.row.phases.length])).toEqual([
      ["deck", "deck-run", 2],
      ["rust", "rust-run", 0],
    ]);
  });

  test("a child is over once its unit has landed, and stays when the call is", () => {
    const child: Run = { ...MID_RUN, runId: "c", under: { runId: "v", slot: 1 } };
    const read = (deck: RunUnit["status"], state: ReportCallState) =>
      rowsOf([surfaces(deck), child], state)[0]!.children.map((c) => [c.underName, c.row.state]);
    expect(read("running", "running")).toEqual([["deck", "running"]]);
    expect(read("fail", "running")).toEqual([["deck", "failed"]]);
    expect(read("fail", "finished")).toEqual([["deck", "failed"]]);
  });

  test("a failed call is the last row's, and no child's and no earlier run's", () => {
    const child: Run = { ...WHOLE, under: { runId: "v", slot: 0 } };
    const [verify] = rowsOf([surfaces("pass"), child], "finished", true);
    expect([verify!.state, verify!.children[0]!.row.state]).toEqual(["failed", "passed"]);
    const two = rowsOf([{ ...WHOLE, runId: "1" }, { ...WHOLE, runId: "2" }], "finished", true);
    expect(two.map((row) => row.state)).toEqual(["passed", "failed"]);
  });

  test("a run that said it passed keeps its verdict when another run of the failed call was the red one", () => {
    const red: Run = { ...WHOLE, runId: "1", failures: 1, units: [PASSED[0]!, file("b", 1, { status: "fail" })] };
    const last: Run = { ...WHOLE, runId: "2" };
    const read = (runs: Run[]) => rowsOf(runs, "finished", true).map((row) => row.state);
    expect(read([red, last])).toEqual(["failed", "passed"]);
    expect(rowsOf([red, last], "running").map((row) => row.state), "as it stood while the call ran").toEqual(read([red, last]));
    // One that never said so is where the call ended.
    expect(read([red, { ...last, finished: undefined }])).toEqual(["failed", "failed"]);
  });

  test("a run whose parent is not in the list is a row of its own", () => {
    expect(rowsOf([{ ...MID_RUN, under: { runId: "gone", slot: 0 } }], "running")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Every kind of run, as the audit's mockup poses them
// ---------------------------------------------------------------------------

const SPECIMENS = [...SCREENSHOT, ...KINDS];

/** What each specimen's runs are posted with, now that a reporter says. */
const POSTED: Record<string, RunShape | Pick<Run, "shape" | "wait">> = {
  smoke: "items",
  cells: "items",
  tally: "items",
  reds: "items",
  verify: "items",
  "verify-rust": "items",
  "verify-deck": "items",
  stages: "stages",
  "ci-audit": "stages",
  errors: "open",
  amount: "amount",
  levels: "levels",
  open: "open",
  bytes: { shape: "amount", wait: { elapsedMs: 99_000, leftMs: 117_000, said: "38 MB/s" } },
  wait: { shape: "wait", wait: { elapsedMs: 138_000, said: "not yet · exit 7" } },
};

function posted(run: Run): Run {
  const said = POSTED[run.runId] ?? "items";
  return { ...run, ...(typeof said === "string" ? { shape: said } : said) };
}

const tableOf = (id: string, runs?: Run[]): ReportTable => {
  const specimen = SPECIMENS.find((s) => s.id === id)!;
  return reportTable({ runs: runs ?? [...specimen.entry.runs] }, specimen.live ? "running" : "finished", NOW_MS, {
    callFailed: specimen.callFailed === true,
  });
};

/** A table without the runs it was read from. */
function drawn({ rows }: ReportTable): unknown {
  const strip = ({ run: _run, children, ...row }: ReportRow): unknown => ({
    ...row,
    children: children.map((c) => ({ underName: c.underName, row: strip(c.row) })),
  });
  return rows.map(strip);
}

describe("every kind of run", () => {
  test("is one row, which says its own words", () => {
    const read = Object.fromEntries(
      KINDS.map(({ id }) => {
        const { rows } = tableOf(id);
        expect(rows).toHaveLength(1);
        const { state, track, count, spent, aside } = rows[0]!;
        return [id, [state, track.kind, count, spent, aside]];
      }),
    );
    expect(read).toEqual({
      "items-cells": ["running", "items", "13/28 files", "1m 30s", "at0323-card.test.ts and 2 more · ~31s left"],
      "items-tally": ["running", "items", "550/1,204 tests", "34s", "session_ledger"],
      reds: ["failed", "items", "28 files", "3m 16s", "→ see the Failures section"],
      stages: ["running", "stages", "1/5 phases", "47s", "compile · ~55s left"],
      phased: ["running", "stages", "5/7 phases", "2m 35s", "third-party-notices"],
      nested: ["running", "items", "1/3 surfaces", "2m 20s", "deck · ~3m 44s left"],
      errors: ["failed", "open", "2 errors", "38s", ""],
      amount: ["running", "amount", "1,200/8,000 rows", "21s", "customers.csv"],
      bytes: ["running", "amount", "3.8 GB/8.2 GB", "1m 39s", "38 MB/s · ~1m 57s left"],
      levels: ["running", "levels", "12/28 movies", "41m 24s", "h1, serial · base, run 3"],
      wait: ["running", "wait", "10 tries", "2m 18s", "not yet · exit 7"],
      open: ["running", "open", "414 pages", "1m 23s", "docs/layout/painter"],
    });
  });

  test("reads the same whether its reporter said its shape or is older than the word", () => {
    for (const { id, entry } of SPECIMENS) {
      expect({ id, table: drawn(tableOf(id, entry.runs.map(posted))) }).toEqual({ id, table: drawn(tableOf(id)) });
    }
  });

  test("a green run says what is usual, and its count and dot the rest", () => {
    expect(tableOf("smoke").rows[0]!.aside).toBe("usually 17s");
  });

  test("the lanes of a live call that finished are settled, and each in hand says what it is on", () => {
    const { rows } = tableOf("ci");
    expect(rows.map((row) => [row.label, row.state])).toEqual([
      ["lint-audit", "running"],
      ["lint-ts", "passed"],
      ["lint-rust", "passed"],
      ["rust", "passed"],
      ["bun test · tugproto", "passed"],
      ["bun test · tugcode", "passed"],
      ["bun test · tugembed", "passed"],
      ["bun test · app-test-logic", "passed"],
      ["bun test · tugdeck-scripts", "passed"],
      ["bun test · tugdeck", "running"],
    ]);
    // It began 123 s ago and last reported 43 s ago.
    expect(rows[3]!.spent).toBe("1m 20s");
    expect(rows[0]!.aside).toBe("third-party-notices");
    expect(rows.filter((row) => row.state === "passed").map((row) => row.aside)).toEqual(Array(8).fill(""));
  });
});

describe("what the rows of a call that is over say", () => {
  test("each its own: nothing for a pass, the next act for a red, and why one stopped", () => {
    const runs = [WHOLE, { ...WHOLE, runId: "2", label: "rust", unit: "test", failures: 1 }, { ...WHOLE, runId: "3", finished: undefined }];
    expect(reportTable({ runs }, "finished", NOW).rows.map((row) => [row.state, row.aside])).toEqual([
      ["passed", ""],
      ["failed", "The command failed · → tugtool test last --failures"],
      ["stopped", "The run did not say it finished"],
    ]);
  });

  test("a bare count speaks for itself, and a pass with nothing to add says nothing", () => {
    const aside = (run: Partial<Run>, callFailed = false) =>
      reportTable({ runs: [{ runId: "r", done: 9, total: 9, finished: true, ...run }] }, "finished", NOW, { callFailed })
        .rows[0]!.aside;
    expect(aside({ unit: "row", text: "every row read" })).toBe("every row read");
    expect(aside({ unit: "row" })).toBe("");
    expect(aside({ unit: "row", done: 4, text: "row 4" })).toBe("Stopped at row 4");
    expect(aside({ unit: "error", done: 0, total: 0, failures: 0, units: [] })).toBe("");
    expect(aside({ unit: "file", units: PASSED, done: 2, total: 2 }, true)).toContain("The command failed");
  });

  test("a call with no runs has nothing to say", () => {
    expect(reportTable({ runs: [] }, "running", NOW)).toEqual({ rows: [] });
  });
});

test("words and times read as a person would say them", () => {
  expect(unitWord("file", 1)).toBe("file");
  expect(["phase", "pass", "try", "patch", "day"].map((u) => unitWord(u, 2))).toEqual(["phases", "passes", "tries", "patches", "days"]);
  expect([5, 250, 16.5].map(formatSecs)).toEqual(["5s", "4m 10s", "17s"]);
});

describe("failurePreview", () => {
  test("a failure inside the budget comes back whole and uncut", () => {
    const p = failurePreview("drag > lands", "Expected 1\nReceived 0");
    expect(p).toEqual({ title: "drag > lands", message: "Expected 1\nReceived 0", cut: false, lines: 3 });
  });

  test("a unit with neither title nor message has nothing to fold", () => {
    expect(failurePreview(undefined, undefined)).toEqual({ cut: false, lines: 0 });
  });

  test("a long message is cut at the line budget the title left", () => {
    const message = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const p = failurePreview("t", message);
    expect(p.cut).toBe(true);
    expect(p.lines).toBe(41);
    expect(p.title).toBe("t");
    const shown = (p.message ?? "").split("\n");
    expect(shown.length).toBe(FAILURE_PREVIEW_LINES - 1);
    expect(shown[shown.length - 1]).toBe(`line ${FAILURE_PREVIEW_LINES - 2}…`);
  });

  test("one enormous line is cut at the character budget", () => {
    const p = failurePreview(undefined, "x".repeat(5000));
    expect(p.cut).toBe(true);
    expect(p.lines).toBe(1);
    expect(p.message).toBe(`${"x".repeat(FAILURE_PREVIEW_CHARS)}…`);
  });

  test("a title that spends the budget holds the whole message back", () => {
    const title = `just app-test-changed ${"'tugdeck/src/some/file.ts' ".repeat(200)}`;
    const p = failurePreview(title, "exit 1");
    expect(p.cut).toBe(true);
    expect(p.message).toBeUndefined();
    expect(p.title?.endsWith("…")).toBe(true);
    expect((p.title ?? "").length).toBeLessThanOrEqual(FAILURE_PREVIEW_CHARS + 1);
  });

  test("the cut never splits a surrogate pair", () => {
    const p = failurePreview(undefined, `${"x".repeat(FAILURE_PREVIEW_CHARS - 1)}😀 tail`);
    expect(p.message).toBe(`${"x".repeat(FAILURE_PREVIEW_CHARS - 1)}…`);
  });
});
