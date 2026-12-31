import { describe, expect, test } from "bun:test";

import { jobRun, narrowJobProgressReading, type JobProgressReading } from "../job-progress-model";
import { reportTable, type ReportRow } from "../report-model";
import { ReportStore, type Report } from "../report-store";

const NOW = 1_000_000;

const VAE: JobProgressReading = {
  format: "tqdm",
  name: "flito_vae.safetensors",
  percent: 40,
  done: 408e6,
  total: 1.02e9,
  unit: "B",
  rate: 200e6,
  elapsedSecs: 2,
  leftSecs: 3,
};

/** The row a reading makes, 2 s after the first one. */
function figure(
  reading: JobProgressReading,
  state: "running" | "finished" = "running",
  opts: { callFailed?: boolean; jobCompleted?: boolean } = {},
): ReportRow {
  const entry: Report = { toolUseId: "t", runs: [jobRun(reading, NOW - 2000, NOW)] };
  return reportTable(entry, state, NOW, opts).rows[0]!;
}

function said({ state, label, count, description, spent, left, track }: ReportRow) {
  return { state, label, count, description, spent, left, track };
}

describe("a job's download, as a row", () => {
  test("bytes are an amount, with the rate as its line and the time left beside the time", () => {
    expect(said(figure(VAE))).toEqual({
      state: "running",
      label: "flito_vae.safetensors",
      count: "408 MB of 1.0 GB",
      description: "200 MB/s",
      spent: "2s",
      left: "~3s left",
      track: { kind: "amount", fill: 0.4 },
    });
  });

  test("with no estimate of its own, the time left comes from the rate", () => {
    const f = figure({ format: "curl", done: 100e6, total: 400e6, unit: "B", rate: 10e6 });
    expect(f.label).toBe("download");
    expect(f.left).toBe("~30s left");
  });

  test("a count with no total is open, in the tool's own unit", () => {
    const f = figure({ format: "tqdm", name: "steps", done: 37, unit: "it", rate: 4.5 });
    expect(said(f)).toMatchObject({ count: "37 items", description: "4.5 items/s", track: { kind: "open" } });
    expect(figure({ format: "tqdm", done: 3, total: 9, unit: " files" }).count).toBe("3 of 9 files");
  });

  test("a line with only a percent says the percent, and never a whole one early", () => {
    expect(said(figure({ format: "tqdm", percent: 62.4 }))).toMatchObject({
      count: "62%",
      track: { kind: "amount", fill: 0.62 },
    });
    expect(figure({ format: "tqdm", percent: 99.9 }).count).toBe("99%");
    expect(figure({ format: "tqdm", percent: 130 }).count).toBe("100%");
  });

  test("it ends as its last reading left it", () => {
    const whole = { ...VAE, percent: 100, done: 1.02e9, leftSecs: 0 };
    expect(said(figure(whole, "finished"))).toMatchObject({ state: "passed", count: "1.0 GB", description: "Finished", spent: "2s", left: undefined });
    expect(said(figure(VAE, "finished"))).toMatchObject({
      state: "stopped",
      count: "408 MB of 1.0 GB",
      description: "The job ended at this reading",
      track: { kind: "amount", fill: 0.4 },
    });
    expect(said(figure(VAE, "finished", { callFailed: true }))).toMatchObject({
      state: "failed",
      description: "The command failed",
    });
  });

  test("one that never said how much there was passed only if its job is known to have", () => {
    const open = { format: "tqdm", done: 37, unit: "it" };
    expect(said(figure(open, "finished", { jobCompleted: true }))).toMatchObject({ state: "passed", count: "37 items" });
    expect(said(figure(open, "finished"))).toMatchObject({ state: "stopped", description: "The job ended at this reading" });
  });

  test("only a reading with a format narrows", () => {
    expect(narrowJobProgressReading({ format: "tqdm", percent: 1 })).not.toBeNull();
    expect(narrowJobProgressReading({ percent: 1 })).toBeNull();
    expect(narrowJobProgressReading(null)).toBeNull();
    expect(narrowJobProgressReading([1])).toBeNull();
  });
});

describe("ReportStore — a job's download", () => {
  const at = (percent: number): JobProgressReading => ({ format: "tqdm", percent });

  test("the newest reading is the call's run, timed from the first", () => {
    const store = new ReportStore();
    let heard = 0;
    store.subscribe("tu", () => (heard += 1));
    // The launch's result closed the call's reports before the first reading.
    store.close("tu");
    store.applyJobProgress("tu", at(10), 1000, true);
    store.applyJobProgress("tu", at(20), 2000, true);
    expect(store.get("tu")?.runs).toHaveLength(1);
    expect(store.get("tu")?.runs[0]).toMatchObject({ done: 20, firstAtMs: 1000, reportAtMs: 2000 });
    expect(heard).toBe(2);
    expect(store.get("other")).toBeNull();
  });

  test("the job's end keeps it, and takes the reading that follows", () => {
    const store = new ReportStore();
    store.applyJobProgress("tu", at(90), 1000, true);
    store.close("tu");
    expect(store.get("tu")).toBeNull();
    expect(store.getSettled("tu")?.runs[0]?.done).toBe(90);
    store.applyJobProgress("tu", at(100), 2000, false);
    expect(store.get("tu")).toBeNull();
    expect(store.getSettled("tu")?.runs[0]).toMatchObject({ done: 100, firstAtMs: 1000 });
  });

  test("a command that reported first has no download; one that reports later stands beneath it", () => {
    const store = new ReportStore();
    store.applyReport({ tool_use_id: "own", text: "x", run_id: "r", run_ord: 0 }, 1000);
    store.applyJobProgress("own", at(10), 2000, true);
    expect(store.get("own")?.runs.map((r) => r.runId)).toEqual(["r"]);

    store.applyJobProgress("tu", at(10), 1000, true);
    store.applyReport({ tool_use_id: "tu", text: "x", run_id: "r", run_ord: 0 }, 2000);
    store.applyJobProgress("tu", at(30), 3000, true);
    expect(store.get("tu")?.runs.map((r) => [r.runId, r.done])).toEqual([["job", 30], ["r", undefined]]);
  });

  test("a reload gives it back from the record, drawn as it was live", () => {
    const live = new ReportStore();
    live.applyJobProgress("tu", VAE, 1000, true);
    live.applyJobProgress("tu", VAE, 3000, true);
    live.close("tu");
    const reloaded = new ReportStore();
    reloaded.restoreSettled("tu", [{ job_reading: VAE, first_at_ms: 1000, at_ms: 3000 }], 9000);
    expect(reloaded.getSettled("tu")?.runs).toEqual(live.getSettled("tu")!.runs);
  });
});

describe("a run with no unit, before, at and after its call's end", () => {
  test("is one row throughout, live and from the record", () => {
    const store = new ReportStore();
    const frame = { label: "ingest", text: "batch 12", done: 12, total: 240, run_id: "r", run_ord: 0, seq: 1, first_at_ms: 1000 };
    const drawn = (entry: Report | null, state: "running" | "finished") => {
      const { count, track, description } = reportTable(entry!, state, 5000).rows[0]!;
      return { count, track, description };
    };
    store.applyReport({ tool_use_id: "t", ...frame }, 1000);
    const track = { kind: "amount" as const, fill: 0.05 };
    expect(drawn(store.get("t"), "running")).toEqual({ count: "12 of 240 items", track, description: "batch 12" });
    store.close("t");
    const ended = { count: "12 of 240 items", track, description: "Stopped at batch 12" };
    expect(drawn(store.getSettled("t"), "finished")).toEqual(ended);

    const reloaded = new ReportStore();
    reloaded.restoreSettled("t", [{ ...frame, at_ms: 1000 }], 9000);
    expect(drawn(reloaded.getSettled("t"), "finished")).toEqual(ended);
  });
});
