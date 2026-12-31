import { describe, expect, test } from "bun:test";

import { LIVE_OUTPUT_CAP } from "@tugproto/outbound";

import {
  ReportStore,
  REPORT_CAP,
  engineLiveness,
  liveElapsedMs,
  narrowRunUnits,
} from "../report-store";

describe("ReportStore — a running command's reports", () => {
  test("a report with no call lands in the card slot", () => {
    const store = new ReportStore();
    let heard = 0;
    store.subscribe(null, () => heard++);
    store.applyReport({ tool_use_id: null, label: "rust", text: "linking" }, 1000);
    expect(store.get(null)?.runs[0]?.text).toBe("linking");
    expect(store.get(null)?.reportAtMs).toBe(1000);
    expect(heard).toBe(1);
  });

  test("a card-level report keeps why no call claimed it; a call's report has no reason", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: null, label: "rust", text: "a", unattached: "no open run" }, 1000);
    expect(store.get(null)?.unattached).toBe("no open run");
    store.applyReport({ tool_use_id: null, label: "rust", text: "b" }, 2000);
    expect(store.get(null)?.unattached, "a reason is the latest report's, never kept").toBeUndefined();
    store.applyReport({ tool_use_id: "t", label: "rust", text: "c", unattached: "stray" }, 3000);
    expect(store.get("t")?.unattached).toBeUndefined();
  });

  test("a report keeps the call's heartbeat and replaces the last report whole", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 5, 1000);
    store.applyReport({ tool_use_id: "t", label: "rust", text: "a", done: 1, total: 9 }, 2000);
    store.applyReport({ tool_use_id: "t", label: "rust", text: "b" }, 3000);
    const p = store.get("t");
    expect(p?.runs[0]?.text).toBe("b");
    expect(p?.runs[0]?.done).toBeUndefined();
    expect(p?.engineElapsedMs).toBe(5000);
  });

  test("a closed call's report is ignored unless it is a running background job", () => {
    const store = new ReportStore();
    store.close("fg");
    store.applyReport({ tool_use_id: "fg", text: "late" }, 1000, () => false);
    expect(store.get("fg")).toBeNull();

    store.close("bg");
    store.applyReport({ tool_use_id: "bg", text: "still going" }, 1000, (id) => id === "bg");
    expect(store.get("bg")?.runs[0]?.text).toBe("still going");
  });
});

describe("ReportStore — the engine heartbeat", () => {
  test("the elapsed reading carries forward from the last heartbeat", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 125, 1000);
    expect(liveElapsedMs(0, store.get("t"), 3000)).toBe(127000);
  });

  test("with no heartbeat the local clock since the start is the reading", () => {
    expect(liveElapsedMs(1000, null, 4500)).toBe(3500);
    expect(liveElapsedMs(5000, null, 4500)).toBe(0);
  });

  test("a tick older than the heartbeat reads the heartbeat, never less", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 125, 10_000);
    expect(liveElapsedMs(0, store.get("t"), 9_400)).toBe(125_000);
  });

  test("a heartbeat is live under ten seconds old and quiet after", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 1, 1000);
    expect(engineLiveness(store.get("t"), 10_000)).toBe("live");
    expect(engineLiveness(store.get("t"), 12_000)).toBe("quiet");
    expect(engineLiveness(store.get("u"), 12_000)).toBeNull();
  });

  test("a subscriber hears its own key and no other", () => {
    const store = new ReportStore();
    let t = 0;
    let u = 0;
    store.subscribe("t", () => t++);
    store.subscribe("u", () => u++);
    store.applyHeartbeat("t", 1, 1000);
    expect([t, u]).toEqual([1, 0]);
  });

  test("the entry object is stable until it changes", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 1, 1000);
    const first = store.get("t");
    expect(store.get("t")).toBe(first);
    store.applyHeartbeat("t", 2, 2000);
    expect(store.get("t")).not.toBe(first);
  });

  test("after close, a late heartbeat is ignored", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 1, 1000);
    let heard = 0;
    store.subscribe("t", () => heard++);
    store.close("t");
    expect(store.get("t")).toBeNull();
    expect(heard).toBe(1);
    store.applyHeartbeat("t", 2, 2000);
    expect(store.get("t")).toBeNull();
  });

  test("a dropped connection leaves a running call's report, and a later one goes on from it", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "3 of 9", done: 3, total: 9, run_id: "r", seq: 3 }, 1000);
    const held = store.get("t");
    store.transportClosed();
    expect(store.get("t")).toBe(held);
    store.applyReport({ tool_use_id: "t", text: "old", done: 2, total: 9, run_id: "r", seq: 2 }, 2000);
    expect(store.get("t")).toBe(held);
    store.applyReport({ tool_use_id: "t", text: "8 of 9", done: 8, total: 9, run_id: "r", seq: 8 }, 3000);
    expect(store.get("t")?.runs[0]?.done).toBe(8);
  });

  test("a job goes on from the runs its launch settled with", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "bg", text: "first", run_id: "a" }, 1000);
    store.close("bg");
    store.applyReport({ tool_use_id: "bg", text: "second", run_id: "b" }, 2000, () => true);
    expect(store.get("bg")?.runs.map((r) => r.text)).toEqual(["first", "second"]);
  });

  test("the least recently updated call is evicted past the cap", () => {
    const store = new ReportStore();
    for (let i = 0; i <= REPORT_CAP; i++) store.applyHeartbeat(`t${i}`, 1, i);
    expect(store.get("t0")).toBeNull();
    expect(store.get(`t${REPORT_CAP}`)).not.toBeNull();
  });

  test("an evicted call that reported keeps its runs as they stood", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "lost", text: "no result ever came" }, 0);
    for (let i = 0; i < REPORT_CAP; i++) store.applyHeartbeat(`t${i}`, 1, i);
    expect(store.get("lost")).toBeNull();
    expect(store.getSettled("lost")?.runs[0]?.text).toBe("no result ever came");
  });
});

describe("ReportStore — a run that names its unit", () => {
  const ROWS = [
    { name: "at0310", status: "pass", index: 0, passed: 2, total: 2, secs: 5, median: 5 },
    { name: "at0339", status: "fail", index: 1, title: "clears", message: "timed out", history: "red in the last 7" },
    { name: "at0352", status: "running", index: 2, started_at_ms: 1_000, median: 11 },
  ];

  test("its rows are narrowed at the door, and a report without a unit carries none", () => {
    const store = new ReportStore();
    store.applyReport(
      { tool_use_id: "t", label: "app-test", text: "x", done: 2, total: 3, unit: "file", jobs: 4, units: ROWS },
      1000,
    );
    const p = store.get("t")!;
    const run = p.runs[0]!;
    expect(run.unit).toBe("file");
    expect(run.jobs).toBe(4);
    expect(run.units?.map((u) => [u.name, u.status])).toEqual([
      ["at0310", "pass"],
      ["at0339", "fail"],
      ["at0352", "running"],
    ]);
    expect(run.units?.[2]?.startedAtMs).toBe(1_000);
    expect(run.units?.[1]?.history).toBe("red in the last 7");

    store.applyReport({ tool_use_id: "u", text: "y", jobs: 4, units: ROWS }, 1000);
    expect(store.get("u")?.runs[0]?.units).toBeUndefined();
    expect(store.get("u")?.runs[0]?.jobs).toBeUndefined();
  });

  test("two runs under one label are two runs, in first-report order, and the first keeps its rows", () => {
    const store = new ReportStore();
    const rows = (status: string) => [{ name: "a", status, index: 0 }];
    store.applyReport({ tool_use_id: "t", label: "checks", unit: "file", units: rows("pass"), run_id: "r1", run_ord: 0, first_at_ms: 500 }, 1000);
    store.applyReport({ tool_use_id: "t", label: "checks", unit: "file", units: rows("running"), run_id: "r2", run_ord: 1, first_at_ms: 900 }, 2000);
    const p = store.get("t")!;
    expect(p.runs.map((r) => [r.runId, r.ord])).toEqual([["r1", 0], ["r2", 1]]);
    expect(p.runs[0]?.units?.[0]?.status, "the second run left the first one's rows alone").toBe("pass");
    expect(p.runs[1]?.units?.[0]?.status).toBe("running");
    // A later frame of a run replaces that run whole and keeps when it first arrived.
    store.applyReport({ tool_use_id: "t", label: "checks", unit: "file", units: rows("fail"), run_id: "r1", run_ord: 0 }, 3000);
    const again = store.get("t")!;
    expect(again.runs.length).toBe(2);
    expect(again.runs[0]?.units?.[0]?.status).toBe("fail");
    expect(again.runs[0]?.firstAtMs).toBe(500);
    expect(again.runs[0]?.reportAtMs).toBe(3000);
    // The entry's line is the latest frame's.
    expect(again.reportAtMs).toBe(3000);
  });

  test("a frame older than the one held is dropped", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "a landed", done: 1, total: 2, unit: "file", units: ROWS, run_id: "r", seq: 2 }, 1000);
    const held = store.get("t");
    // A frame tugcast published earlier arrives late: its run stays.
    store.applyReport({ tool_use_id: "t", text: "starting", done: 0, total: 2, unit: "file", units: [], run_id: "r", seq: 1 }, 2000);
    store.applyReport({ tool_use_id: "t", text: "again", done: 0, total: 2, unit: "file", units: [], run_id: "r", seq: 2 }, 2500);
    expect(store.get("t")).toBe(held);
    expect(store.get("t")?.runs[0]?.text).toBe("a landed");
    // A later one is applied.
    store.applyReport({ tool_use_id: "t", text: "b landed", done: 2, total: 2, unit: "file", units: ROWS, run_id: "r", seq: 3 }, 3000);
    expect(store.get("t")?.runs[0]?.seq).toBe(3);
    expect(store.get("t")?.runs[0]?.text).toBe("b landed");
  });

  test("a frame with no sequence is applied", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "one", unit: "file", units: ROWS, run_id: "r", seq: 5 }, 1000);
    store.applyReport({ tool_use_id: "t", text: "two", unit: "file", units: ROWS, run_id: "r" }, 2000);
    expect(store.get("t")?.runs[0]?.text).toBe("two");
    expect(store.get("t")?.runs[0]?.seq).toBeUndefined();
    // And a run that holds no sequence takes the next numbered frame.
    store.applyReport({ tool_use_id: "t", text: "three", unit: "file", units: ROWS, run_id: "r", seq: 1 }, 3000);
    expect(store.get("t")?.runs[0]?.text).toBe("three");
  });

  test("a frame with no run id is keyed by its label", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", label: "build", unit: "phase", units: [] }, 1000);
    store.applyReport({ tool_use_id: "t", label: "build", unit: "phase", units: [] }, 2000);
    store.applyReport({ tool_use_id: "t", label: "files", unit: "file", units: [] }, 3000);
    const p = store.get("t")!;
    expect(p.runs.map((r) => r.runId)).toEqual(["label:build", "label:files"]);
    expect(p.runs[0]?.firstAtMs, "the local clock at first arrival").toBe(1000);
  });

  test("a heartbeat before any report makes an entry with no runs", () => {
    const store = new ReportStore();
    store.applyHeartbeat("t", 3, 1000);
    expect(store.get("t")?.runs).toEqual([]);
    store.applyReport({ tool_use_id: "t", label: "rust", text: "x" }, 2000);
    expect(store.get("t")?.runs.length).toBe(1);
    expect(store.get("t")?.engineElapsedMs).toBe(3000);
  });

  test("a phase run and a unit run under one call share the entry as two runs", () => {
    const store = new ReportStore();
    const phase = (status: string) => [
      { name: "build", status: "pass", index: 0, secs: 40 },
      { name: "sign", status, index: 1 },
    ];
    store.applyReport({ tool_use_id: "t", label: "build-app", text: "sign", done: 1, total: 2, unit: "phase", units: phase("running"), run_id: "b", run_ord: 0 }, 1000);
    store.applyReport({ tool_use_id: "t", label: "app-test", text: "x", done: 0, total: 3, unit: "file", units: ROWS, run_id: "f", run_ord: 1 }, 2000);
    store.applyReport({ tool_use_id: "t", label: "build-app", text: "done", done: 2, total: 2, unit: "phase", units: phase("pass"), run_id: "b", run_ord: 0 }, 3000);
    const p = store.get("t")!;
    expect(p.runs.map((r) => [r.label, r.unit])).toEqual([["build-app", "phase"], ["app-test", "file"]]);
    expect(p.runs[0]?.units?.[1]?.status).toBe("pass");
    expect(p.runs[1]?.units?.length).toBe(3);
  });

  test("a nesting run's child is a run carrying the unit it ran under, and outlives the parent's next report and the close", () => {
    const store = new ReportStore();
    const surfaces = (rust: string) => [
      { name: "rust", status: rust, index: 0 },
      { name: "docs", status: "pending", index: 1 },
    ];
    store.applyReport(
      { tool_use_id: "t", label: "arc verify", text: "checking rust", done: 0, total: 2, unit: "surface", units: surfaces("running"), nests: true, run_id: "v", run_ord: 0 },
      1000,
    );
    store.applyReport(
      { tool_use_id: "t", label: "rust", text: "compiling", unit: "test", done: 0, total: 748, units: [], run_id: "c", run_ord: 1, under: { run_id: "v", slot: 0 } },
      2000,
    );
    let p = store.get("t")!;
    expect(p.runs[0]?.nests).toBe(true);
    expect(p.runs[1]?.under).toEqual({ runId: "v", slot: 0 });

    store.applyReport(
      { tool_use_id: "t", label: "arc verify", text: "rust FAIL (747/748)", done: 1, total: 2, failures: 1, unit: "surface", units: surfaces("fail"), nests: true, run_id: "v", run_ord: 0 },
      4000,
    );
    p = store.get("t")!;
    expect(p.runs.map((r) => r.runId)).toEqual(["v", "c"]);
    expect(p.runs[0]?.units?.[0]?.status).toBe("fail");
    expect(p.runs[1]?.label).toBe("rust");

    // The call closes: the settled entry keeps the child under its row.
    store.close("t");
    const settled = store.getSettled("t")!;
    expect(settled.runs.map((r) => r.runId)).toEqual(["v", "c"]);
    expect(settled.runs[1]?.under).toEqual({ runId: "v", slot: 0 });
    expect(settled.runs[1]?.label).toBe("rust");
  });

  test("a row with no name or a status it does not know is dropped; a mistyped field is absent", () => {
    expect(
      narrowRunUnits([
        { name: "a", status: "pass", secs: "7" },
        { status: "pass" },
        { name: "b", status: "exploded" },
        "c",
        null,
      ]),
    ).toEqual([{ name: "a", status: "pass" }]);
    expect(narrowRunUnits({ name: "a" })).toBeUndefined();
  });

  test("`wedged` is no status now, and an unknown status is dropped", () => {
    expect(
      narrowRunUnits([
        { name: "a", status: "wedged", index: 0 },
        { name: "b", status: "stalled", index: 1 },
        { name: "c", status: "frozen", index: 2 },
      ]),
    ).toEqual([{ name: "b", status: "stalled", index: 1 }]);
  });

  test("closing settles a call that reported, with a unit or without, and one that only ran does not", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "x", unit: "file", units: ROWS }, 1000);
    store.applyReport({ tool_use_id: "t", label: "tail", text: "a line" }, 1500);
    store.applyReport({ tool_use_id: "u", text: "y" }, 1000);
    let heard = 0;
    store.subscribe("t", () => heard++);
    store.close("t");
    store.close("u");
    store.applyHeartbeat("quiet", 40, 1000);
    store.close("quiet");
    expect(store.get("t")).toBeNull();
    expect(store.getSettled("t")?.runs[0]?.units?.length).toBe(3);
    expect(store.getSettled("t")?.runs.length).toBe(2);
    expect(store.getSettled("u")?.runs[0]?.text).toBe("y");
    expect(store.getSettled("quiet")).toBeNull();
    expect(heard, "the block hears the close, and reads the settled run on it").toBe(1);
  });

  test("settled runs outlive a cleared transport", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "x", unit: "test", units: [] }, 1);
    store.close("t");
    store.transportClosed();
    expect(store.getSettled("t")?.runs[0]?.unit).toBe("test");
  });

  test("a restored call's runs are its settled entry, even though the call is closed", () => {
    const store = new ReportStore();
    let heard = 0;
    store.subscribe("t", () => heard++);
    store.close("t");
    store.restoreSettled(
      "t",
      [
        { run_id: "v", run_ord: 0, label: "arc verify", text: "done", unit: "surface", units: [{ name: "deck", status: "pass", index: 0 }], nests: true, finished: true, first_at_ms: 100, at_ms: 900 },
        { run_id: "c", run_ord: 1, label: "bun test", text: "748 pass", unit: "test", done: 748, total: 748, units: [], under: { run_id: "v", slot: 0 }, first_at_ms: 200, at_ms: 800 },
        { run_id: "bad", unit: 7 },
        "not a run",
      ],
      5_000,
    );
    const settled = store.getSettled("t")!;
    expect(settled.runs.map((r) => r.runId)).toEqual(["v", "c"]);
    expect(settled.runs[1]?.under).toEqual({ runId: "v", slot: 0 });
    expect(settled.runs[1]?.firstAtMs).toBe(200);
    expect(settled.runs[1]?.reportAtMs).toBe(800);
    expect(settled.runs[0]?.units?.[0]?.status).toBe("pass");
    expect(settled.runs[1]?.text).toBe("748 pass");
    expect(store.get("t")).toBeNull();
    expect(heard, "the block hears the restore").toBe(1);
    store.restoreSettled("u", [{ run_id: "l", text: "a line" }], 5_000);
    expect(store.getSettled("u")?.runs[0]?.text, "a run needs no unit to be restored").toBe("a line");
    store.restoreSettled("none", [], 5_000);
    expect(store.getSettled("none")).toBeNull();
  });

  test("a reader of many calls hears each one settle, and nothing in between", () => {
    const store = new ReportStore();
    let heard = 0;
    const leave = store.subscribeSettled(() => {
      heard += 1;
    });
    store.applyReport({ tool_use_id: "t", run_id: "l", label: "l", text: "a line" } as never, 1);
    expect([heard, store.getSettledVersion()]).toEqual([0, 0]);
    store.close("t");
    store.close("quiet");
    store.restoreSettled("u", [{ run_id: "l", text: "a line" }], 2);
    expect([heard, store.getSettledVersion()]).toEqual([2, 2]);
    leave();
    store.restoreSettled("v", [{ run_id: "l", text: "a line" }], 3);
    expect(heard).toBe(2);
  });

  test("a reader of many calls hears a job's first report, and none after it", () => {
    const store = new ReportStore();
    store.close("job");
    store.applyReport({ tool_use_id: "job", run_id: "l", text: "one" } as never, 1, () => true);
    expect(store.getSettledVersion()).toBe(1);
    store.applyReport({ tool_use_id: "job", run_id: "l", text: "two" } as never, 2, () => true);
    store.applyReport({ tool_use_id: "job", run_id: "m", text: "three" } as never, 3, () => true);
    expect(store.getSettledVersion()).toBe(1);
  });

  test("a restore does not replace a settled entry the page already holds", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "live", unit: "file", units: ROWS, run_id: "r" }, 1000);
    store.close("t");
    const live = store.getSettled("t");
    store.restoreSettled("t", [{ run_id: "r", text: "recorded", unit: "file", units: [] }], 2000);
    expect(store.getSettled("t")).toBe(live);
    expect(store.getSettled("t")?.runs[0]?.text).toBe("live");
  });
});

describe("ReportStore — the shape a reporter said", () => {
  const run = (frame: Record<string, unknown>) => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", label: "x", text: "a", ...frame }, 1000);
    return store.get("t")?.runs[0];
  };

  test("each of the six is kept, and any other word is none", () => {
    for (const shape of ["items", "stages", "levels", "amount", "wait", "open"]) {
      expect(run({ shape })?.shape as string).toBe(shape);
    }
    expect(run({ shape: "pie" })).toBeDefined();
    expect(run({ shape: "pie" })?.shape).toBeUndefined();
    expect(run({})?.shape).toBeUndefined();
  });

  test("a wait's reading is its fields, live and recorded alike", () => {
    const frame = { shape: "wait", limit_ms: 60_000, wait: { elapsed_ms: 2000, left_ms: 500, said: "not yet" } };
    const read = { elapsedMs: 2000, leftMs: 500, said: "not yet" };
    expect(run(frame)?.wait).toEqual(read);
    const store = new ReportStore();
    store.restoreSettled("t", [{ run_id: "label:x", label: "x", text: "a", at_ms: 9, ...frame }], 1000);
    expect(store.getSettled("t")?.runs[0]).toMatchObject({ shape: "wait", wait: read });
    expect(run({ wait: { said: "not yet" } })?.wait, "no time waited is no reading").toBeUndefined();
  });

  test("a job's download carries the shape tugcast read off its bar", () => {
    const store = new ReportStore();
    store.applyJobProgress("t", { format: "tqdm", shape: "amount", percent: 40 }, 1000, true);
    expect(store.get("t")?.runs[0]?.shape).toBe("amount");
  });
});

describe("ReportStore — nested counters", () => {
  const body = {
    run_id: "label:bench",
    label: "bench",
    text: "run 1",
    unit: "level",
    seq: 4,
    levels: [
      { name: "movie", n: 2, total: 3, item: "h2", pass: 0, failed: [1] },
      { name: "run", n: 0, total: 3, pass: 1 },
      { name: "half", n: 1 },
    ],
  };
  const held = [
    { name: "movie", n: 2, total: 3, item: "h2", pass: 0, failed: [1] },
    { name: "run", n: 0, total: 3, pass: 1, failed: [] },
  ];

  test("a live frame and a recorded run read the same, less what is no counter", () => {
    const live = new ReportStore();
    live.applyReport({ ...body, tool_use_id: "t" }, 1);
    expect(live.get("t")?.runs[0]?.levels).toEqual(held);
    const replayed = new ReportStore();
    replayed.restoreSettled("t", [body], 1);
    expect(replayed.getSettled("t")?.runs[0]?.levels).toEqual(held);
  });
});

describe("ReportStore — a record newer than the page", () => {
  test("a call that went on while the page was cut off takes its recorded end", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "t", text: "3", done: 3, total: 9, run_id: "r", seq: 3 }, 1000);
    store.transportClosed();
    store.close("t");
    store.restoreSettled("t", [{ run_id: "r", text: "9", done: 9, total: 9, finished: true, seq: 9, at_ms: 900 }], 2000);
    expect(store.getSettled("t")?.runs[0]).toMatchObject({ done: 9, finished: true });
  });
});

describe("ReportStore — a running call's streamed output", () => {
  test("gathers what arrives and tells the call's subscribers", () => {
    const store = new ReportStore();
    let heard = 0;
    store.subscribe("t", () => heard++);
    expect(store.getOutput("t")).toBeNull();
    store.applyOutput("t", "one\n");
    store.applyOutput("t", "two\n");
    expect(store.getOutput("t")).toEqual({ text: "one\ntwo\n", total: 8, lines: 2 });
    expect(heard).toBe(2);
  });

  test("counts a line once, however its text is cut into pieces", () => {
    const store = new ReportStore();
    const counts = ["on", "e", "\n", "two\nth", "ree", "\n", "\n"].map((piece) => {
      store.applyOutput("t", piece);
      return store.getOutput("t")!.lines;
    });
    expect(counts).toEqual([1, 1, 1, 3, 3, 3, 4]);
  });

  test("goes on counting the lines it no longer holds", () => {
    const store = new ReportStore();
    store.applyOutput("t", "x\n".repeat(LIVE_OUTPUT_CAP));
    store.applyOutput("t", "last\n");
    expect(store.getOutput("t")!.lines).toBe(LIVE_OUTPUT_CAP + 1);
  });

  test("the call's result drops it, and output that arrives after is ignored", () => {
    const store = new ReportStore();
    let heard = 0;
    store.applyOutput("t", "one\n");
    store.subscribe("t", () => heard++);
    store.close("t");
    expect(store.getOutput("t")).toBeNull();
    expect(heard).toBe(1);
    store.applyOutput("t", "late\n");
    expect(store.getOutput("t")).toBeNull();
    expect(heard).toBe(1);
  });

  test("keeps the newest text past its cap, and counts all of it", () => {
    const store = new ReportStore();
    store.applyOutput("t", "a".repeat(LIVE_OUTPUT_CAP));
    store.applyOutput("t", "tail");
    const { text, total } = store.getOutput("t")!;
    expect(text.length).toBe(LIVE_OUTPUT_CAP);
    expect(total).toBe(LIVE_OUTPUT_CAP + 4);
    expect(text.endsWith("atail")).toBe(true);
  });

  test("a dropped connection keeps the output, and the turn's snapshot takes its place", () => {
    const store = new ReportStore();
    store.applyOutput("t", "one\n");
    store.transportClosed();
    expect(store.getOutput("t")?.text).toBe("one\n");
    store.applyOutput("t", "one\ntwo\n");
    expect(store.getOutput("t")).toEqual({ text: "one\ntwo\n", total: 8, lines: 2 });
    store.applyOutput("t", "three\n");
    expect(store.getOutput("t")).toEqual({ text: "one\ntwo\nthree\n", total: 14, lines: 3 });
  });

  test("a snapshot that holds less than was printed does not take the counts back", () => {
    const store = new ReportStore();
    store.applyOutput("t", "x\n".repeat(LIVE_OUTPUT_CAP));
    store.transportClosed();
    store.applyOutput("t", "x\nx\n");
    expect(store.getOutput("t")!.lines).toBe(LIVE_OUTPUT_CAP);
    expect(store.getOutput("t")!.total).toBe(2 * LIVE_OUTPUT_CAP);
  });
});
