/** What the folded DevTools card says, on Log and on Telemetry. */

import { describe, expect, test } from "bun:test";

import { FOLDED_LOG_LINES, foldedLogLines, foldedTelemetry } from "@/components/devtools/devtools-card-folded";
import { createInitialState } from "@/lib/code-session-store/reducer";
import { TURN_ENTRY_TELEMETRY_DEFAULTS } from "@/lib/code-session-store/testing/turn-entry-defaults";
import type { TurnEntry } from "@/lib/code-session-store/types";
import { pickInspectionState, type TelemetryInspection } from "@/lib/telemetry-inspection-store";
import type { TugDevLogEntry } from "@/lib/tug-dev-log-store/types";

const entries = (count: number): TugDevLogEntry[] =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1, timestamp: i, level: "info", source: "s", message: `m${i + 1}` }));
const ids = (lines: readonly TugDevLogEntry[]): number[] => lines.map((line) => line.id);

describe("foldedLogLines", () => {
  test("the newest lines, in the order the open card lists them", () => {
    const log = entries(FOLDED_LOG_LINES + 6);
    expect(ids(foldedLogLines(log, false))).toEqual([7, 8, 9, 10]);
    expect(ids(foldedLogLines(log, true))).toEqual([10, 9, 8, 7]);
    expect(log[0]!.id, "the log itself is left as it was").toBe(1);
  });

  test("a short log is shown whole, and an empty one is empty", () => {
    expect(ids(foldedLogLines(entries(2), false))).toEqual([1, 2]);
    expect(foldedLogLines([], true)).toEqual([]);
  });
});

const turn = (key: string, totalCostUsd: number): TurnEntry => ({
  turnKey: key,
  msgId: key,
  messages: [],
  result: "success",
  endedAt: 0,
  ...TURN_ENTRY_TELEMETRY_DEFAULTS,
  cost: { ...TURN_ENTRY_TELEMETRY_DEFAULTS.cost, totalCostUsd, inputTokens: 10 },
});

function inspection(transcript: TurnEntry[], over: Partial<TelemetryInspection["fields"]> = {}): TelemetryInspection {
  const state = pickInspectionState(createInitialState("id", "id", "new"));
  return {
    cardId: "A",
    name: "tug:mighty-cabin",
    fields: {
      phase: "idle",
      transcript,
      tugSessionId: "id",
      displayLabel: "id",
      transportState: "online",
      ...over,
    },
    state,
  };
}

describe("foldedTelemetry", () => {
  test("names the card, its state, its turns and their cost", () => {
    expect(foldedTelemetry(inspection([turn("a", 1), turn("b", 0.5)]))).toEqual({
      title: "tug:mighty-cabin",
      detail: "Idle · 2 turns · cost $1.50",
    });
  });

  test("a session that has not run says so, and a lost wire outranks its phase", () => {
    expect(foldedTelemetry(inspection([]))!.detail).toBe("Idle · no turns yet");
    expect(foldedTelemetry(inspection([turn("a", 0)], { transportState: "offline" }))!.detail).toBe(
      "Disconnected · 1 turn · cost not reported",
    );
  });

  test("nothing followed is nothing to say", () => {
    expect(foldedTelemetry(null)).toBeNull();
  });
});
