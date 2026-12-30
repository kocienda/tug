/**
 * The rules a running turn keeps, checked at every beat of both real scripts.
 */

import { describe, expect, test } from "bun:test";

import { AUDIT, lastOf, rowsAt, STEP_ONE, type Row } from "../mockup-transcript-evolution-model";

const size = (row: Row): number =>
  row.type === "group" ? row.calls.length + row.history.reduce((sum, one) => sum + one.items.length, 0) : row.type === "records" ? row.calls.length : 1;

describe("a running turn's rows", () => {
  for (const [name, script] of [
    ["the green turn", STEP_ONE],
    ["the troubled turn", AUDIT],
  ] as const) {
    test(`${name}: no row moves, leaves or loses anything, at any beat`, () => {
      let before = rowsAt(script, 0).rows;
      for (let beat = 1; beat <= script.length; beat += 1) {
        const after = rowsAt(script, beat).rows;
        expect(after.length).toBeGreaterThanOrEqual(before.length);
        before.forEach((row, index) => {
          expect(after[index].key).toBe(row.key);
          expect(size(after[index])).toBeGreaterThanOrEqual(size(row));
        });
        // Only the last row that was there may have gained a call.
        before.slice(0, -1).forEach((row, index) => {
          const now = after[index];
          if (row.type === "group" && now.type === "group") expect(now.calls.length).toBe(row.calls.length);
        });
        before = after;
      }
    });
  }

  test("the green turn ends as six rows and three quiet lines", () => {
    const { rows, calls } = rowsAt(STEP_ONE, STEP_ONE.length);
    expect(calls).toBe(21);
    expect(rows.filter((row) => row.type === "group").map((row) => (row.type === "group" ? `${row.kind}:${row.calls.length}` : ""))).toEqual([
      "read:10",
      "check:2",
      "read:1",
      "edit:1",
      "edit:2",
      "check:2",
    ]);
    expect(rows.filter((row) => row.type === "records").length).toBe(3);
  });

  test("the latest checks row holds every run of its checks", () => {
    const { rows } = rowsAt(STEP_ONE, STEP_ONE.length);
    const last = lastOf(rows.filter((row) => row.type === "group" && row.kind === "check"));
    expect(last?.type === "group" ? last.history : []).toEqual([
      { name: "Type check", items: ["good", "good"] },
      { name: "Unit tests", items: ["good", "good"] },
    ]);
  });

  test("a red is made good only once a later run of it is green", () => {
    const checks = (beat: number) =>
      rowsAt(AUDIT, beat).rows.flatMap((row) => (row.type === "group" && row.kind === "check" ? [row.madeGood] : []));
    // Both reds in, nothing green yet.
    expect(checks(5)).toEqual([false, false]);
    // The selection ran green and named at1050: the lone rerun is made good, the verify is not yet.
    expect(checks(15)).toEqual([false, true, true, false]);
    // The verify ran green.
    expect(checks(AUDIT.length)).toEqual([true, true, true, false, false]);
  });
});
