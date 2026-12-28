/**
 * The marks a progress track is drawn from. What the figure looks like, and
 * that it is one height in every state, is read in the running app (at0966).
 */

import { describe, expect, it } from "bun:test";

import {
  isProgressBand,
  overallProgressTrack,
  PROGRESS_CELLS_UP_TO,
  progressTrackMarks,
  type TugProgressItemStatus,
} from "../progress-track";

describe("progressTrackMarks — items", () => {
  it("is a cell for each item, neighbours unmerged, up to the limit", () => {
    const items: TugProgressItemStatus[] = ["pass", "pass", "fail", "running", "pending"];
    expect(progressTrackMarks({ kind: "items", items })).toEqual(
      items.map((status) => ({ part: "cell", status, grow: 1 })),
    );
    const full = { kind: "items" as const, items: Array.from({ length: PROGRESS_CELLS_UP_TO }, () => "pass" as const) };
    expect(isProgressBand(full)).toBe(false);
    expect(progressTrackMarks(full)).toHaveLength(PROGRESS_CELLS_UP_TO);
  });

  it("past the limit is a band that keeps each red where it fell", () => {
    const items = Array.from({ length: 100 }, (_, i): TugProgressItemStatus =>
      i === 40 ? "fail" : i < 60 ? "pass" : "pending",
    );
    expect(isProgressBand({ kind: "items", items })).toBe(true);
    expect(progressTrackMarks({ kind: "items", items })).toEqual([
      { part: "cell", status: "pass", grow: 40 },
      { part: "cell", status: "fail", grow: 1 },
      { part: "cell", status: "pass", grow: 19 },
      { part: "cell", status: "pending", grow: 40 },
    ]);
  });

  it("is a band when only the tallies are known, with what has not landed left empty", () => {
    const track = { kind: "items" as const, total: 1204, passed: 550, failed: 3 };
    expect(isProgressBand(track)).toBe(true);
    expect(progressTrackMarks(track)).toEqual([
      { part: "cell", status: "pass", grow: 550 },
      { part: "cell", status: "fail", grow: 3 },
      { part: "cell", status: "pending", grow: 651 },
    ]);
    expect(progressTrackMarks({ kind: "items", total: 12, passed: 12, failed: 0 })).toEqual([
      { part: "cell", status: "pass", grow: 12 },
    ]);
  });
});

describe("progressTrackMarks — the other shapes", () => {
  it("fills a landed stage whole, one in hand by its share, and any other not at all", () => {
    const marks = progressTrackMarks({
      kind: "stages",
      stages: [
        { name: "generate", weight: 6, status: "pass" },
        { name: "compile", weight: 58, status: "running", fill: 0.25 },
        { name: "sign", weight: 9, status: "pending" },
      ],
    });
    expect(marks.map((m) => m.part === "stage" && [m.name, m.grow, m.fill])).toEqual([
      ["generate", 6, 1],
      ["compile", 58, 0.25],
      ["sign", 9, 0],
    ]);
  });

  it("never fills past the track, whatever it is told", () => {
    const fills = [0.4, 1.7, -1, Number.NaN].map((fill) => progressTrackMarks({ kind: "amount", fill }));
    expect(fills).toEqual([0.4, 1, 0, 0].map((fill) => [{ part: "fill", fill }]));
  });

  it("ticks a wait's tries until they would be a solid bar", () => {
    expect(progressTrackMarks({ kind: "wait", fill: 0.5, tries: [0, 0.25] })).toEqual([
      { part: "fill", fill: 0.5 },
      { part: "try", at: 0 },
      { part: "try", at: 0.25 },
    ]);
    const tries = Array.from({ length: PROGRESS_CELLS_UP_TO + 1 }, (_, i) => i / 100);
    expect(progressTrackMarks({ kind: "wait", fill: 0.7, tries })).toEqual([{ part: "fill", fill: 0.7 }]);
  });

  it("claims nothing for work of unknown size", () => {
    expect(progressTrackMarks({ kind: "open" })).toEqual([]);
  });

  it("stands for a nested run on one line by the whole run's fill", () => {
    expect(overallProgressTrack({ kind: "levels", fill: 0.3, levels: [] })).toEqual({ kind: "amount", fill: 0.3 });
  });
});
