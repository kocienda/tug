import { describe, expect, test } from "bun:test";

import {
  jobProgressFraction,
  jobProgressParts,
  narrowJobProgressReading,
} from "../job-progress-model";
import { ReportStore } from "../report-store";

describe("job progress — a background job's download, as its block draws it", () => {
  test("a tqdm download reads its name, bytes, rate and time left", () => {
    const reading = {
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
    expect(jobProgressFraction(reading)).toBe(0.4);
    expect(jobProgressParts(reading)).toEqual({
      title: "flito_vae.safetensors",
      percent: "40%",
      amount: "408 MB of 1.0 GB",
      rate: "200 MB/s",
      left: "a few seconds left",
    });
  });

  test("with no estimate of its own, the time left comes from the rate", () => {
    const reading = { format: "curl", done: 100e6, total: 400e6, unit: "B", rate: 10e6 };
    expect(jobProgressFraction(reading)).toBe(0.25);
    expect(jobProgressParts(reading)).toEqual({
      title: "100 MB of 400 MB",
      percent: "25%",
      amount: "",
      rate: "10.0 MB/s",
      left: "about 30 s left",
    });
  });

  test("a count with no total has no fraction, and reads as counted", () => {
    const reading = { format: "tqdm", name: "steps", done: 37, unit: "it", rate: 4.5 };
    expect(jobProgressFraction(reading)).toBeNull();
    expect(jobProgressParts(reading)).toEqual({
      title: "steps",
      percent: "",
      amount: "37 it",
      rate: "4.5 it/s",
      left: "",
    });
  });

  test("a line with only a percent says the percent", () => {
    const reading = { format: "tqdm", percent: 62.4 };
    expect(jobProgressFraction(reading)).toBeCloseTo(0.624);
    expect(jobProgressParts(reading)).toEqual({ title: "", percent: "62%", amount: "", rate: "", left: "" });
  });

  test("the fraction stays inside the bar", () => {
    expect(jobProgressFraction({ format: "tqdm", percent: 130 })).toBe(1);
    expect(jobProgressFraction({ format: "tqdm", done: 5, total: 0 })).toBeNull();
  });

  test("only a reading with a format narrows", () => {
    expect(narrowJobProgressReading({ format: "tqdm", percent: 1 })).not.toBeNull();
    expect(narrowJobProgressReading({ percent: 1 })).toBeNull();
    expect(narrowJobProgressReading(null)).toBeNull();
    expect(narrowJobProgressReading([1])).toBeNull();
  });
});

describe("ReportStore — a job's progress line", () => {
  test("the newest reading is held for its call and heard by its subscribers", () => {
    const store = new ReportStore();
    let heard = 0;
    store.subscribe("tu", () => (heard += 1));
    store.applyJobProgress("tu", { format: "tqdm", percent: 10 });
    store.applyJobProgress("tu", { format: "tqdm", percent: 20 });
    expect(store.getJobProgress("tu")?.percent).toBe(20);
    expect(heard).toBe(2);
    expect(store.getJobProgress("other")).toBeNull();
  });

  test("a reading lands after the launch's result closed the call's reports", () => {
    const store = new ReportStore();
    store.close("tu");
    store.applyJobProgress("tu", { format: "tqdm", percent: 10 });
    expect(store.getJobProgress("tu")?.percent).toBe(10);
  });

  test("the job's end takes its bar down, and says so", () => {
    const store = new ReportStore();
    store.applyJobProgress("tu", { format: "tqdm", percent: 90 });
    let heard = 0;
    store.subscribe("tu", () => (heard += 1));
    store.close("tu");
    expect(store.getJobProgress("tu")).toBeNull();
    expect(heard).toBe(1);
  });

  test("a reset clears every bar", () => {
    const store = new ReportStore();
    store.applyJobProgress("a", { format: "tqdm", percent: 1 });
    let heard = 0;
    store.subscribe("a", () => (heard += 1));
    store.clear();
    expect(store.getJobProgress("a")).toBeNull();
    expect(heard).toBe(1);
  });
});
