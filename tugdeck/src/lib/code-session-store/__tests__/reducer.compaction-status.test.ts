/**
 * Reducer tests for `compaction_status`: a compaction in the middle of a turn
 * is said while it runs, and stops being said however it ends.
 */

import { describe, expect, it } from "bun:test";

import {
  createInitialState,
  reduce,
  type CodeSessionState,
} from "@/lib/code-session-store/reducer";
import type { CodeSessionEvent } from "@/lib/code-session-store/events";
import { sessionSessionPhaseKey } from "@/lib/code-session-store/session-phase-visual";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";

const STARTED: CodeSessionEvent = { type: "compaction_status", active: true };
const ENDED: CodeSessionEvent = { type: "compaction_status", active: false };

function applyAll(events: ReadonlyArray<CodeSessionEvent>): CodeSessionState {
  let state = createInitialState(FIXTURE_IDS.TUG_SESSION_ID, "test", "new");
  for (const event of events) state = reduce(state, event).state;
  return state;
}

const SEND = {
  type: "send",
  text: "go",
  atoms: [],
  content: [],
  turnKey: "k1",
  route: "❯",
} as unknown as CodeSessionEvent;

function key(state: CodeSessionState): string {
  return sessionSessionPhaseKey({ ...state, transportState: "online" });
}

describe("reducer — compaction_status", () => {
  it("reads Compacting while one runs and the turn's own phase after", () => {
    const sent = applyAll([SEND]);
    const during = reduce(sent, STARTED).state;
    expect(during.phase).toBe(sent.phase);
    expect(key(during)).toBe("compacting");
    expect(key(reduce(during, ENDED).state)).toBe(sent.phase);
  });

  it("ends at the boundary, at the turn's end, and when a replay opens", () => {
    const during = applyAll([SEND, STARTED]);
    const ends: CodeSessionEvent[] = [
      { type: "compact_boundary", trigger: "auto" },
      { type: "turn_complete", msg_id: "m1", result: "success" } as unknown as CodeSessionEvent,
      { type: "replay_started" } as unknown as CodeSessionEvent,
    ];
    for (const end of ends) expect(reduce(during, end).state.compacting).toBe(false);
  });

  it("is not a stalled network, and the watch starts again once it is over", () => {
    const during = applyAll([SEND, STARTED]);
    expect(reduce(during, { type: "tick_stream_stall" }).state.streamStalled).toBe(false);
    expect(reduce(during, ENDED).effects).toMatchObject([
      { kind: "schedule_timer", name: "stream_stall" },
    ]);
  });
});
