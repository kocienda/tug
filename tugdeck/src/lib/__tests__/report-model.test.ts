import { describe, expect, test } from "bun:test";

import { failureRuns, landingOrder, reportTable, type ReportCallEnd, type ReportCallState, type ReportRow } from "../report-model";
import { ReportStore, type Report, type ReportFrame, type Run, type RunLevel, type RunUnit } from "../report-store";

const NOW = 1_000_000;

function row(name: string, index: number, rest: Partial<RunUnit> = {}): RunUnit {
  return { name, index, status: "pending", ...rest };
}

const rowsOf = (entry: Report, state: ReportCallState, nowMs: number, end?: ReportCallEnd): ReportRow[] =>
  reportTable(entry, state, nowMs, end).rows;

/** The one row of a call that carried `run` alone. */
function figure(run: Partial<Run>, state: ReportCallState, callFailed = false): ReportRow {
  const entry = { toolUseId: "t", runs: [{ runId: "r", ...run }] };
  const rows = rowsOf(entry, state, NOW, { callFailed });
  expect(rows.length).toBe(1);
  return rows[0]!;
}

/** What the row says in words. */
function said(f: ReportRow) {
  return { state: f.state, count: f.count, description: f.description, failed: f.failed };
}

const FILES: Run = {
  runId: "r",
  label: "app-test",
  text: "c FAIL",
  unit: "file",
  done: 3,
  total: 6,
  failures: 1,
  units: [
    row("a", 0, { status: "pass" }),
    row("b", 1, { status: "pass" }),
    row("c", 2, { status: "fail", title: "expected 3 rows, found 2\nat line 9" }),
    row("d", 3, { status: "running" }),
    row("e", 4, { status: "running" }),
    row("f", 5),
  ],
};

const landed = (n: number): RunUnit[] =>
  Array.from({ length: n }, (_, i) => row(`f${i}`, i, { status: "pass" }));

describe("items", () => {
  test("a listed run is a mark each, and its line names one unit in flight and how many more", () => {
    const f = figure(FILES, "running");
    expect(f.label).toBe("app-test");
    expect(said(f)).toEqual({ state: "running", count: "3/6 files", description: "d and 1 more", failed: 1 });
    expect(f.track).toEqual({
      kind: "items",
      items: ["pass", "pass", "fail", "running", "running", "pending"],
    });
  });

  test("one unit in flight is named alone, and with none the run's own line stands", () => {
    const units = FILES.units!.map((u) => (u.name === "e" ? row("e", 4) : u));
    expect(figure({ ...FILES, units }, "running").description).toBe("d");
    const between = units.map((u) => (u.name === "d" ? row("d", 3) : u));
    expect(figure({ ...FILES, units: between }, "running").description).toBe("c FAIL");
  });

  test("ended with a red, the line says which and why, in one line", () => {
    const f = figure(FILES, "finished");
    expect(said(f)).toEqual({
      state: "failed",
      count: "3/6 files",
      description: "c: expected 3 rows, found 2",
      failed: 1,
    });
    const items = "items" in f.track ? f.track.items : [];
    expect(items).toEqual(["pass", "pass", "fail", "unreported", "unreported", "unreported"]);
  });

  test("a red with no reason still says what became of it", () => {
    const one = (status: RunUnit["status"]) =>
      figure({ unit: "file", done: 1, total: 1, units: [row("a", 0, { status })] }, "finished");
    expect(one("fail").description).toBe("a failed");
    expect(one("stalled").description).toBe("a stalled");
    expect(one("error").track).toEqual({ kind: "items", items: ["fail"] });
  });

  test("a suite that sends only its reds is a tally, of one shape before and after the first red", () => {
    const suite: Run = { runId: "r", label: "rust", unit: "test", done: 800, total: 1204, failures: 0, text: "session_ledger" };
    const clean = figure(suite, "running");
    expect(clean.track).toEqual({ kind: "items", total: 1204, passed: 800, failed: 0 });
    expect(clean.count).toBe("800/1,204 tests");
    expect(clean.description).toBe("session_ledger");
    const red = figure({ ...suite, failures: 3, units: [row("x::y", 40, { status: "fail" })] }, "running");
    expect(red.track).toEqual({ kind: "items", total: 1204, passed: 797, failed: 3 });
    expect(red.failed).toBe(3);
  });

  test("recovered and skipped units are said at the end", () => {
    const units = [
      row("a", 0, { status: "pass", history: "red in the last run" }),
      row("b", 1, { status: "skipped" }),
    ];
    const f = figure({ unit: "file", done: 2, total: 2, finished: true, units, text: "b SKIP" }, "finished");
    expect(said(f)).toEqual({ state: "passed", count: "2 files", description: "Finished · 1 recovered · 1 skipped", failed: 0 });
  });

  test("the room a count needs is its total written twice, the same from the first report to the end", () => {
    const room = (run: Partial<Run>, state: ReportCallState = "running") => figure({ label: "r", ...run }, state).countRoom;
    const tests = { unit: "test", total: 1229, failures: 0 };
    expect([
      room({ ...tests, done: 0 }),
      room({ ...tests, done: 987, failures: 2 }),
      room({ ...tests, done: 1229, finished: true }, "finished"),
    ]).toEqual(Array(3).fill("1,229/1,229 tests"));
    expect(room({ shape: "stages", unit: "phase", total: 3, units: [row("bundle", 0, { status: "running" })] })).toBe("3/3 phases");
    expect(room({ unit: "byte", done: 408e6, total: 1e9 }), "a size is widest with its decimal, in megabytes").toBe("99.9 MB/1.0 GB");
    expect(room({ unit: "percent", done: 4, total: 100 })).toBe("100%");
    expect([room({ unit: "page", done: 412 }), room({ shape: "wait", unit: "probe", done: 3 })], "with no total there is none").toEqual(["", ""]);
  });

  test("errors are counted by their reds alone", () => {
    const tsc: Run = { runId: "r", label: "tsc", unit: "error", done: 0, total: 0, failures: 0, units: [] };
    expect(figure(tsc, "running").count).toBe("no errors yet");
    const red = { ...tsc, done: 3, total: 3, failures: 3, units: [row("a.ts(1,14)", 0, { status: "fail", message: "not assignable" })] };
    expect(said(figure(red, "finished"))).toEqual({
      state: "failed",
      count: "3 errors",
      description: "a.ts(1,14): not assignable",
      failed: 0,
    });
    expect(figure(red, "finished").track).toEqual({ kind: "open" });
  });
});

describe("what a row may claim", () => {
  const whole: Run = { runId: "r", unit: "file", done: 2, total: 2, units: landed(2) };

  test("only a finished, fully landed run has passed", () => {
    expect(figure({ ...whole, finished: true }, "finished").state).toBe("passed");
    expect(figure(whole, "running").state).toBe("running");
    expect(said(figure(whole, "finished"))).toMatchObject({
      state: "stopped",
      description: "The run did not say it finished",
    });
    expect(said(figure({ ...whole, finished: true }, "finished", true))).toMatchObject({
      state: "failed",
      description: "The command failed",
    });
    const short = { ...whole, total: 3, finished: true, units: [...landed(2), row("c", 2, { status: "running" })] };
    expect(said(figure(short, "finished"))).toMatchObject({
      state: "stopped",
      count: "2/3 files",
      description: "1 never reported",
    });
  });

  test("a run that said it finished settles while its call goes on", () => {
    const run = { ...whole, finished: true, firstAtMs: NOW - 65_000, reportAtMs: NOW - 5_000 };
    const live = figure(run, "running");
    expect(live).toEqual(figure(run, "finished"));
    expect(live).toMatchObject({ state: "passed", spent: "1m 00s", count: "2 files" });
    const red = { ...run, failures: 1, units: [landed(1)[0]!, row("b", 1, { status: "fail" })] };
    expect(figure(red, "running").state).toBe("failed");
    const short = { ...run, total: 3, units: [...landed(2), row("c", 2)] };
    expect(figure(short, "running"), "one it planned never reported").toMatchObject({ state: "stopped" });
  });

  test("the same holds of a run that names no unit", () => {
    const count: Run = { runId: "r", done: 240, total: 240, text: "every trace drawn" };
    expect(figure(count, "finished").state).toBe("stopped");
    expect(said(figure({ ...count, finished: true }, "finished"))).toMatchObject({
      state: "passed",
      description: "every trace drawn",
    });
    expect(figure({ ...count, done: 200, finished: true }, "finished").state).toBe("stopped");
  });

  test("a frame that arrives late changes no mark that has landed", () => {
    const store = new ReportStore();
    const post = (seq: number, statuses: RunUnit["status"][]) =>
      store.applyReport(
        {
          tool_use_id: "t",
          run_id: "r",
          unit: "file",
          total: 2,
          done: statuses.filter((s) => s === "pass").length,
          units: statuses.map((status, index) => ({ name: `f${index}`, index, status })),
          seq,
        } as ReportFrame,
        NOW,
      );
    const read = () => rowsOf(store.get("t")!, "running", NOW)[0]!;
    post(1, ["running", "pending"]);
    post(3, ["pass", "running"]);
    const before = read();
    post(2, ["running", "running"]);
    expect(read()).toEqual(before);
    expect(before.track).toEqual({ kind: "items", items: ["pass", "running"] });
  });

  test("a name that repeats is a mark for each time it ran", () => {
    const units = [row("a", 0, { status: "pass" }), row("a #2", 1, { status: "fail" }), row("a #3", 2, { status: "running" })];
    expect(figure({ unit: "file", done: 2, total: 3, units }, "running").track).toEqual({
      kind: "items",
      items: ["pass", "fail", "running"],
    });
  });

  test("an unnumbered finish reaches the row through the store", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", label: "traces", done: 5, total: 5, finished: true } as ReportFrame, NOW);
    expect(rowsOf(store.get("t")!, "finished", NOW)[0]!.state).toBe("passed");
  });
});

describe("stages", () => {
  const BUILD: Run = {
    runId: "r",
    label: "build-app",
    unit: "phase",
    done: 1,
    total: 3,
    units: [
      row("compile", 0, { status: "pass", secs: 90, median: 60 }),
      row("bundle", 1, { status: "running", startedAtMs: NOW - 10_000, median: 40 }),
      row("sign", 2),
    ],
  };

  test("each is as wide as its median, which landing does not change", () => {
    const f = figure(BUILD, "running");
    expect(said(f)).toEqual({ state: "running", count: "1/3 phases", description: "bundle", failed: 0 });
    expect(f.track).toEqual({
      kind: "stages",
      stages: [
        { name: "compile", weight: 60, status: "pass" },
        { name: "bundle", weight: 40, status: "running", fill: 0.25 },
        { name: "sign", weight: 50, status: "pending" },
      ],
    });
  });

  test("one past its median is not drawn whole", () => {
    const units = [row("compile", 0, { status: "running", startedAtMs: NOW - 90_000, median: 60 })];
    const { track } = figure({ ...BUILD, total: 1, units }, "running");
    expect(track.kind === "stages" && track.stages[0]!.fill).toBe(0.95);
  });

  test("a phase not named yet holds its place", () => {
    const { track } = figure({ ...BUILD, units: BUILD.units!.slice(0, 2) }, "running");
    expect(track.kind === "stages" && track.stages.map((s) => s.status)).toEqual(["pass", "running", "pending"]);
  });

  test("the call's end lands the phase in hand, and never one that had not begun", () => {
    const last = { ...BUILD, total: 2, units: BUILD.units!.slice(0, 2) };
    expect(said(figure(last, "finished"))).toMatchObject({ state: "passed", count: "2 phases", description: "Finished" });
    expect(said(figure(last, "finished", true))).toMatchObject({ state: "failed", description: "bundle failed" });
    expect(said(figure(BUILD, "finished"))).toMatchObject({
      state: "stopped",
      count: "2/3 phases",
      description: "1 never started",
    });
  });

  test("phases that come before the units are named until the first unit starts", () => {
    const runs = [
      { ...BUILD, runId: "b" },
      { ...FILES, done: 0, failures: 0, units: FILES.units!.map((u) => row(u.name, u.index!)) },
    ];
    const rows = rowsOf({ toolUseId: "t", runs }, "running", NOW);
    expect(rows.map((f) => [f.label, f.description])).toEqual([["app-test", "bundle"]]);
  });
});

describe("amounts and open work", () => {
  test("a count is an amount, with its own noun or a plain one", () => {
    const run: Partial<Run> = { label: "tube traces", done: 96, total: 240, text: "B3a from its formulas" };
    const f = figure({ ...run, unit: "trace" }, "running");
    expect(f.track).toEqual({ kind: "amount", fill: 0.4 });
    expect(said(f)).toMatchObject({ count: "96/240 traces", description: "B3a from its formulas" });
    expect(figure(run, "running").count).toBe("96/240 items");
    expect(figure(run, "running").track).toEqual(f.track);
    expect(figure(run, "finished").description).toBe("Stopped at B3a from its formulas");
    expect(figure(run, "finished", true).description).toBe("Failed at B3a from its formulas");
  });

  test("a total that grew leaves the track at its furthest and the words at the true count", () => {
    const build: Partial<Run> = { label: "swift build", unit: "step", done: 102, total: 296, furthest: 0.5, text: "Kit" };
    const amount = figure(build, "running");
    expect(amount.count).toBe("102/296 steps");
    expect(amount.track).toEqual({ kind: "amount", fill: 0.5 });
    // Reporting its reds from the start, as a wrapped build does.
    const tally = { ...build, failures: 0, units: [] };
    expect(figure(tally, "running").track).toEqual({ kind: "items", total: 296, passed: 148, failed: 0 });
    // Past its furthest the count is the track.
    expect(figure({ ...tally, done: 200 }, "running").track).toEqual({ kind: "items", total: 296, passed: 200, failed: 0 });
  });

  test("a count with no total is open, and says how many", () => {
    const run: Partial<Run> = { label: "crawl", done: 1412, text: "docs/layout" };
    expect(figure(run, "running").track).toEqual({ kind: "open" });
    expect(figure(run, "running").count).toBe("1,412 items");
    expect(figure({ ...run, unit: "page" }, "finished").count).toBe("1,412 pages");
    expect(figure({ ...run, done: 1, unit: "page" }, "finished").count).toBe("1 page");
    expect(figure({ ...run, done: 0, unit: "page" }, "finished").count).toBe("no pages");
  });

  test("a line with no count is still a row, and counts nothing", () => {
    const f = figure({ text: "compiling" }, "running");
    expect(f.label).toBe("progress");
    expect(said(f)).toEqual({ state: "running", count: "", description: "compiling", failed: 0 });
    expect(f.track).toEqual({ kind: "open" });
  });

  test("bytes are an amount: the rate is the line, and the time left is with the time", () => {
    const watch: Partial<Run> = {
      label: "weights",
      unit: "byte",
      done: 2_360_000_000,
      total: 8_000_000_000,
      text: "waiting 1m 20s · 2.4 GB of 8.0 GB · 42.7 MB/s · ~2m 10s left",
      firstAtMs: NOW - 80_000,
      reportAtMs: NOW,
    };
    const f = figure(watch, "running");
    expect(f.track).toEqual({ kind: "amount", fill: 0.295 });
    expect(said(f)).toEqual({ state: "running", count: "2.4 GB/8.0 GB", description: "42.7 MB/s", failed: 0 });
    expect([f.spent, f.left]).toEqual(["1m 20s", "~2m 10s left"]);
    expect(said(figure({ ...watch, done: 8_000_000_000, finished: true }, "finished"))).toMatchObject({
      state: "passed",
      count: "8.0 GB",
      description: "Finished",
    });
    const unknown = figure({ ...watch, total: undefined, text: "waiting 1m 20s · 2.4 GB · 42.7 MB/s" }, "running");
    expect(unknown.track).toEqual({ kind: "open" });
    expect(said(unknown)).toMatchObject({ count: "2.4 GB", description: "42.7 MB/s" });
  });
});

describe("loops inside loops", () => {
  const level = (name: string, n: number, total: number, rest: Partial<RunLevel> = {}): RunLevel => ({
    name,
    n,
    total,
    pass: 0,
    failed: [],
    ...(n > 0 ? { item: `${name} ${n}` } : {}),
    ...rest,
  });
  /** A bench of 4 movies, 2 runs each, on the second run of the third. */
  const BENCH: Partial<Run> = {
    label: "bench",
    unit: "level",
    done: 2,
    total: 4,
    failures: 0,
    units: [],
    text: "run 2",
    levels: [level("movie", 3, 4, { item: "h3" }), level("run", 2, 2, { pass: 2 })],
  };
  const levelsOf = (f: ReportRow) => (f.track.kind === "levels" ? f.track : { fill: -1, levels: [] });
  const items = (f: ReportRow) =>
    levelsOf(f).levels.map((l) => ("items" in l.track ? l.track.items : l.track));

  test("a track for each counter, counted by the outermost, and the line says where every one is", () => {
    const f = figure(BENCH, "running");
    expect(said(f)).toEqual({ state: "running", count: "2/4 movies", description: "h3, run 2", failed: 0 });
    expect(levelsOf(f).levels.map((l) => [l.name, l.description])).toEqual([["Movie", "h3"], ["Run", "run 2"]]);
    expect(items(f)).toEqual([["pass", "pass", "running", "pending"], ["pass", "running"]]);
    expect(levelsOf(f).fill).toBe((2 + 1 / 2) / 4);
  });

  test("a new pass empties the inner track and the whole goes on forward", () => {
    const next = [level("movie", 4, 4), level("run", 0, 2, { pass: 3 })];
    const f = figure({ ...BENCH, done: 3, levels: next }, "running");
    expect(items(f)).toEqual([["pass", "pass", "pass", "running"], ["pending", "pending"]]);
    expect(levelsOf(f).fill).toBe(3 / 4);
    expect(levelsOf(f).fill).toBeGreaterThan(levelsOf(figure(BENCH, "running")).fill);
    expect(f.description).toBe("movie 4");
  });

  test("finished with the outermost whole it passed, with the places a retry did not need left as they were", () => {
    const last = [level("movie", 4, 4), level("try", 1, 3, { pass: 3 })];
    const f = figure({ ...BENCH, done: 4, levels: last, finished: true }, "finished");
    expect(said(f)).toEqual({ state: "passed", count: "4 movies", description: "Finished", failed: 0 });
    expect(items(f)).toEqual([["pass", "pass", "pass", "pass"], ["pass", "pending", "pending"]]);
    expect(levelsOf(f).fill).toBe(1);
  });

  test("one that never said it finished, or finished early, is not green and says where it stopped", () => {
    const cut = figure(BENCH, "finished");
    expect(said(cut)).toMatchObject({ state: "stopped", description: "Stopped at h3, run 2" });
    expect(items(cut)[0]).toEqual(["pass", "pass", "unreported", "unreported"]);
    const early = figure({ ...BENCH, done: 3, finished: true }, "finished");
    expect(said(early)).toMatchObject({ state: "stopped", count: "3/4 movies" });
  });

  test("a call that failed failed at the place in hand", () => {
    const f = figure(BENCH, "finished", true);
    expect(said(f)).toMatchObject({ state: "failed", description: "Failed at h3, run 2" });
    expect(items(f)).toEqual([["pass", "pass", "fail", "unreported"], ["pass", "fail"]]);
  });

  test("a failure stays on the outer track after the inner pass it fell in", () => {
    const levels = [level("movie", 3, 4, { failed: [1] }), level("run", 1, 2, { pass: 2 })];
    const units = [row("h1, run 2", 0, { status: "fail", title: "a frame differs" })];
    const f = figure({ ...BENCH, failures: 1, units, levels }, "running");
    expect(f.failed).toBe(1);
    expect(items(f)).toEqual([["fail", "pass", "running", "pending"], ["running", "pending"]]);
    const over = figure({ ...BENCH, failures: 1, units, levels, done: 4, finished: true }, "finished");
    expect(said(over)).toMatchObject({ state: "failed", description: "h1, run 2: a frame differs", failed: 1 });
  });

  test("as many reds as the outermost counter has places are not its places", () => {
    const units = [0, 1, 2, 3].map((i) => row(`h1, run ${i}`, i, { status: "fail" }));
    const f = figure({ ...BENCH, failures: 4, units }, "running");
    expect(f.listed).toBe(false);
    expect(f.count).toBe("2/4 movies");
  });

  test("a counter of very many places is a tally", () => {
    const f = figure({ ...BENCH, levels: [level("row", 5001, 9000, { failed: [7] })] }, "running");
    expect(items(f)).toEqual([{ kind: "items", total: 9000, passed: 4999, failed: 1 }]);
  });
});

describe("waits", () => {
  const wait: Partial<Run> = { label: "server", unit: "probe", done: 22, text: "waiting 5m 15s · not yet · exit 7" };

  test("a wait counts its tries and never a pass or a fail", () => {
    const f = figure(wait, "running");
    expect(said(f)).toEqual({ state: "running", count: "22 tries", description: "not yet · exit 7", failed: 0 });
    // A reporter that does not say how long the wait may take leaves its end unknown.
    expect(f.track).toEqual({ kind: "open" });
    expect(figure({ ...wait, done: 1 }, "running").count).toBe("1 try");
  });

  test("one that says how long it may take is drawn against that, and holds where it ended", () => {
    const timed = { ...wait, limitMs: 600_000, firstAtMs: NOW - 300_000, reportAtMs: NOW - 150_000 };
    expect(figure(timed, "running").track).toMatchObject({ kind: "wait", fill: 0.5 });
    expect(figure({ ...timed, finished: true }, "finished").track).toMatchObject({ kind: "wait", fill: 0.25 });
    expect(figure({ ...timed, limitMs: 60_000 }, "running").track).toMatchObject({ kind: "wait", fill: 1 });
  });

  test("one that sends its fields is read from them, and not from its sentence", () => {
    const fields: Partial<Run> = {
      ...wait,
      shape: "wait",
      text: "a sentence nobody parses · ~9s left",
      limitMs: 600_000,
      wait: { elapsedMs: 240_000, leftMs: 65_000, said: "exit 7" },
      firstAtMs: NOW - 200_000,
      reportAtMs: NOW - 60_000,
    };
    const f = figure(fields, "running");
    expect(f).toMatchObject({ description: "exit 7", spent: "5m 00s", left: "~1m 05s left", count: "22 tries" });
    // Asked 22 times, evenly from its start to its latest report.
    expect(f.track).toMatchObject({ kind: "wait", fill: 0.5 });
    const tries = f.track.kind === "wait" ? (f.track.tries ?? []) : [];
    expect([tries.length, tries[0], tries[21]!.toFixed(3), (tries[1]! * 21).toFixed(3)]).toEqual([22, 0, "0.400", "0.400"]);
    const once = figure({ ...fields, done: 1 }, "running").track;
    expect(once).toMatchObject({ tries: [0] });
    const held = figure({ ...fields, finished: true }, "running");
    expect(held).toMatchObject({ state: "passed", description: "exit 7", spent: "4m 00s", left: undefined });
  });

  test("a wait on a size counts bytes, which are no tries, and one of many tries draws none", () => {
    const timed: Partial<Run> = {
      shape: "wait",
      limitMs: 600_000,
      wait: { elapsedMs: 300_000 },
      firstAtMs: NOW - 300_000,
      reportAtMs: NOW,
    };
    const watched = figure({ ...timed, unit: "byte", done: 5_000_000_000 }, "running");
    expect([watched.count, watched.track]).toEqual(["5.0 GB", { kind: "wait", fill: 0.5 }]);
    expect(figure({ ...timed, unit: "probe", done: 5_000 }, "running").track).toEqual({ kind: "wait", fill: 0.5 });
  });

  test("a run of things called probes is no wait once its reporter says so", () => {
    const f = figure({ unit: "probe", shape: "items", done: 2, total: 3, failures: 0, units: [] }, "running");
    expect(f.count).toBe("2/3 probes");
    expect(f.track).toEqual({ kind: "items", total: 3, passed: 2, failed: 0 });
  });

  test("it says whether the condition held", () => {
    const held = { ...wait, finished: true, text: "held after 5m 20s · the machine is quiet" };
    expect(said(figure(held, "finished"))).toMatchObject({
      state: "passed",
      count: "held after 22 tries",
      description: "the machine is quiet",
    });
    expect(figure({ ...held, text: "held after 5m 20s" }, "finished").description).toBe("The condition held");
    expect(said(figure(wait, "finished", true))).toMatchObject({
      state: "failed",
      failed: 0,
      description: "Did not hold: not yet · exit 7",
    });
    expect(said(figure(wait, "finished"))).toMatchObject({ state: "stopped", description: "Stopped before it held" });
  });
});

describe("the time", () => {
  test("runs to now, then holds at the last report", () => {
    const run = { ...FILES, firstAtMs: NOW - 65_000, reportAtMs: NOW - 5_000 };
    expect(figure(run, "running").spent).toBe("1m 05s");
    expect(figure(run, "finished").spent).toBe("1m 00s");
    expect(figure(FILES, "running").spent).toBeUndefined();
  });

  test("the recorded medians say what is left", () => {
    const units = [row("a", 0, { status: "pass", median: 5 }), row("b", 1, { median: 9 })];
    const f = figure({ unit: "file", done: 1, total: 2, units, firstAtMs: NOW - 5_000 }, "running");
    expect([f.spent, f.left]).toEqual(["5s", "~9s left"]);
  });
});

describe("the order reds are drawn in", () => {
  test("the first to fail keeps its place, whatever fails after it", () => {
    const seen = landingOrder([], ["d"]);
    expect(landingOrder(seen, ["a", "d"]), "planned earlier, failed later").toEqual(["d", "a"]);
    expect(landingOrder(["d", "a"], ["a", "b", "d"])).toEqual(["d", "a", "b"]);
    expect(landingOrder(["d"], ["a"]), "one that no longer stands is not drawn").toEqual(["a"]);
  });
});

describe("a call with several runs", () => {
  test("each is a row in order, a run with no unit among them", () => {
    const runs: Run[] = [{ runId: "one", label: "fetch", done: 3 }, { ...FILES, runId: "two" }];
    const rows = rowsOf({ toolUseId: "t", runs }, "running", NOW);
    expect(rows.map((f) => [f.runId, f.track.kind])).toEqual([["one", "open"], ["two", "items"]]);
  });

  test("a run under another's unit is that row's child, with a verdict of its own", () => {
    const parent: Run = {
      runId: "v",
      label: "verify",
      unit: "surface",
      nests: true,
      done: 1,
      total: 2,
      units: [row("deck", 0, { status: "pass" }), row("rust", 1, { status: "running" })],
    };
    const deck: Run = { runId: "d", label: "bun", unit: "file", done: 2, total: 2, finished: true, units: landed(2), under: { runId: "v", slot: 0 } };
    const rust: Run = { runId: "u", label: "cargo", done: 4, text: "tugcore", under: { runId: "v", slot: 1 } };
    const read = (state: ReportCallState, callFailed: boolean) => {
      const rows = rowsOf({ toolUseId: "t", runs: [parent, rust, deck] }, state, NOW, { callFailed });
      expect(rows.map((f) => f.runId)).toEqual(["v"]);
      return rows[0]!.children.map((c) => [c.underName, c.row.label, c.row.state]);
    };
    expect(read("running", false)).toEqual([["deck", "bun", "passed"], ["rust", "cargo", "running"]]);
    expect(read("finished", true)).toEqual([["deck", "bun", "passed"], ["rust", "cargo", "stopped"]]);
  });
});

describe("failureRuns", () => {
  /** The locations bracketed, so a run lost or doubled shows. */
  const parted = (text: string): string =>
    failureRuns(text).map((run) => (run.location ? `[${run.text}]` : run.text)).join("");

  test("parts a location from the words around it", () => {
    expect(parted("at src/lib/a.ts:12:4, twice")).toBe("at [src/lib/a.ts:12:4], twice");
    expect(parted("at0707-bash.test.ts:436:52")).toBe("[at0707-bash.test.ts:436:52]");
  });

  test("leaves words, times and a path with no line as they are", () => {
    for (const text of ["it settles › at 10:30:15", "reads src/lib/a.ts whole", ""]) {
      expect(failureRuns(text).some((run) => run.location)).toBe(false);
      expect(parted(text)).toBe(text);
    }
  });
});
