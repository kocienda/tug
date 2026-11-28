/**
 * changeset-types — the cycle entry guard accepts an entry from a server that
 * sends the queued-work fields and one from a server that predates them, and
 * refuses a field of the wrong type rather than letting it through.
 */

import { describe, test, expect } from "bun:test";

import { isCycleEntryWire, isCycleWire } from "../changeset-types";

const bare = {
  n: 1,
  brief: "briefs/one.md",
  waits: [],
  added: "2026-11-27T00:00:00.000Z",
  state: "ready",
};

const queued = {
  ...bare,
  brief_id: "0a1b2c3d",
  name: "alpha",
  label: "the first",
  stated_by: { session: "sess-q", turn: 3 },
  listed: true,
};

describe("isCycleEntryWire", () => {
  test("accepts an entry with and without the queued-work fields", () => {
    expect(isCycleEntryWire(bare)).toBe(true);
    expect(isCycleEntryWire(queued)).toBe(true);
    expect(isCycleEntryWire({ ...queued, stated_by: { session: "sess-q" } })).toBe(true);
  });

  test("refuses a field of the wrong type", () => {
    expect(isCycleEntryWire({ ...queued, listed: "yes" })).toBe(false);
    expect(isCycleEntryWire({ ...queued, stated_by: { turn: 3 } })).toBe(false);
    expect(isCycleEntryWire({ ...queued, name: 4 })).toBe(false);
  });
});

describe("isCycleWire", () => {
  const cycle = {
    id: "3f9a1c2e",
    name: "Cycle",
    created: "2026-11-27T00:00:00.000Z",
    updated: "2026-11-27T00:00:00.000Z",
    project_dir: "/u/src/proj",
    entries: [queued],
    landed: 0,
  };

  test("reads the run's counts when they are sent, and passes without them", () => {
    expect(isCycleWire(cycle)).toBe(true);
    expect(isCycleWire({ ...cycle, run_landed: 0, run_total: 1 })).toBe(true);
    expect(isCycleWire({ ...cycle, run_total: "1" })).toBe(false);
  });

  test("reads the keeper's last run, and refuses one of the wrong shape", () => {
    const last_run = {
      at: "2026-11-28T10:00:00Z",
      outcome: "ran",
      returned: 2,
      applied: 1,
      rejected: [{ change: "pin", how: "dropped", reason: "cites a turn it was not shown" }],
    };
    expect(isCycleWire({ ...cycle, last_run })).toBe(true);
    expect(
      isCycleWire({ ...cycle, last_run: { at: last_run.at, outcome: "failed", error: "no model" } }),
    ).toBe(true);
    expect(isCycleWire({ ...cycle, last_run: { ...last_run, rejected: [{ change: "pin" }] } })).toBe(
      false,
    );
    expect(isCycleWire({ ...cycle, last_run: { ...last_run, outcome: 3 } })).toBe(false);
  });

  const kept = {
    ...cycle,
    entries: [{ ...queued, listed_as: "alpha-listed", adopted_from: "0123abcd" }],
    sketches: [
      {
        letter: "A",
        id: "9e8d7c6b",
        added: "2026-11-27T00:00:00.000Z",
        written: "afterwards",
        sources: [{ session: "sess-s", turn: 4, words: "Show the cycle." }],
      },
    ],
    acts: [
      {
        at: "2026-11-27T00:00:01.000Z",
        kind: "match-entry",
        what: "Matched the listed arc to the one that opened.",
        why: "the names agree",
        evidence: [{ session: "sess-k", turn: 2 }, { session: "sess-j" }],
      },
    ],
    stale: { at: "2026-11-27T00:00:02.000Z", landed: [2], briefs: ["briefs/one.md"] },
  };

  test("accepts a cycle with every keeper field, and one with none", () => {
    expect(isCycleWire(kept)).toBe(true);
    expect(isCycleWire(cycle)).toBe(true);
  });

  test("refuses a keeper field of the wrong shape", () => {
    expect(isCycleWire({ ...kept, acts: "the log" })).toBe(false);
    expect(isCycleWire({ ...kept, stale: { ...kept.stale, landed: ["2"] } })).toBe(false);
    expect(
      isCycleWire({
        ...kept,
        sketches: [{ ...kept.sketches[0], sources: [{ session: "sess-s" }] }],
      }),
    ).toBe(false);
    expect(isCycleWire({ ...kept, entries: [{ ...queued, listed_as: 1 }] })).toBe(false);
  });
});
