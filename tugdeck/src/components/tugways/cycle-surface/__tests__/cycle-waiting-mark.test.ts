/**
 * The waiting mark's choice: which session an entry's badge reads, which of a
 * session's phases put the "!" there, and how a mark's name says so.
 */

import { describe, expect, test } from "bun:test";

import {
  cycleBadgeSession,
  cyclePhaseWaits,
  cycleTileLabel,
  type CycleMapTileState,
} from "@/components/tugways/cycle-surface/cycle-map";
import { SESSION_PHASE_LABELS, type SessionPhaseKey } from "@/lib/code-session-store/session-phase-visual";

describe("the waiting mark", () => {
  test("it stands for every phase the session dot calls Awaiting, and no other", () => {
    const phases = Object.keys(SESSION_PHASE_LABELS) as SessionPhaseKey[];
    expect(phases.filter(cyclePhaseWaits)).toEqual(phases.filter((p) => SESSION_PHASE_LABELS[p] === "Awaiting"));
    expect(phases.filter(cyclePhaseWaits)).toHaveLength(1);
  });

  test("a session whose arc is ready to join is asking nothing", () => {
    expect(cyclePhaseWaits("ready")).toBe(false);
  });

  test("only a running entry reads its session", () => {
    const states: CycleMapTileState[] = ["joined", "running", "dropped", "ready", "waiting", "unbriefed"];
    expect(states.filter((s) => cycleBadgeSession(s, "sess-1") !== "")).toEqual(["running"]);
    expect(cycleBadgeSession("running", undefined)).toBe("");
  });

  test("a mark's name says the wait last, and is untouched without one", () => {
    expect(cycleTileLabel("Search · Running", true)).toBe("Search · Running, waiting for an answer");
    expect(cycleTileLabel("Search · Running", false)).toBe("Search · Running");
  });
});
