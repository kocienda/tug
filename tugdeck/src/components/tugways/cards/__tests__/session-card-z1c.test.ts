/**
 * Pure-logic tests for the `sessionZ1CContent` helper ([D19] /
 * `#spec-z1c`).
 *
 * The helper resolves the per-phase indicator content for SessionZ1C
 * — returns `{label}` for the five active phases and `null` for
 * the five non-indicator states (`awaiting_approval` because the
 * pending dialog is the affordance; `interruptInFlight === true`
 * because the interrupt is instant from the user's POV and Z1B
 * paints the end-state; `idle` / `replaying` / `errored` because
 * there is no in-flight work to indicate).
 *
 * Visibility is gated structurally by the parent `AssistantTurnCell`
 * (Z1C is mounted only when `!isCommitted` on the assistant row),
 * so there is no visibility helper to pin here.
 */

import { describe, expect, test } from "bun:test";

import { sessionZ1CContent } from "../session-card-z1c";
import type { CodeSessionPhase } from "@/lib/code-session-store/types";

describe("sessionZ1CContent — active phases", () => {
  test("submitting → 'Submitting…'", () => {
    expect(sessionZ1CContent("submitting", false)).toEqual({
      label: "Submitting…",
    });
  });

  test("awaiting_first_token → 'Thinking…'", () => {
    expect(sessionZ1CContent("awaiting_first_token", false)).toEqual({
      label: "Thinking…",
    });
  });

  test("streaming → 'Streaming…'", () => {
    expect(sessionZ1CContent("streaming", false)).toEqual({
      label: "Streaming…",
    });
  });

  test("tool_work → 'Tool work…'", () => {
    expect(sessionZ1CContent("tool_work", false)).toEqual({
      label: "Tool work…",
    });
  });

  test("waking → 'Waking…'", () => {
    expect(sessionZ1CContent("waking", false)).toEqual({
      label: "Waking…",
    });
  });
});

describe("sessionZ1CContent — a running compaction", () => {
  test("is said in words over every live phase", () => {
    for (const phase of ["submitting", "awaiting_first_token", "streaming", "tool_work", "waking"] as const) {
      expect(sessionZ1CContent(phase, false, true)).toEqual({
        label: "Compacting context",
        compacting: true,
      });
    }
  });

  test("says nothing over a stop, a dialog or a settled card", () => {
    expect(sessionZ1CContent("tool_work", true, true)).toBeNull();
    for (const phase of ["awaiting_approval", "idle", "replaying", "errored"] as const) {
      expect(sessionZ1CContent(phase, false, true)).toBeNull();
    }
  });
});

describe("sessionZ1CContent — non-indicator phases (slot collapses)", () => {
  test("awaiting_approval → null (the pending dialog is the affordance)", () => {
    expect(sessionZ1CContent("awaiting_approval", false)).toBeNull();
  });

  test("idle → null", () => {
    expect(sessionZ1CContent("idle", false)).toBeNull();
  });

  test("replaying → null", () => {
    expect(sessionZ1CContent("replaying", false)).toBeNull();
  });

  test("errored → null", () => {
    expect(sessionZ1CContent("errored", false)).toBeNull();
  });
});

describe("sessionZ1CContent — interruptInFlight precedence", () => {
  test("interruptInFlight=true overrides every phase to null (interrupt is instant; Z1B paints end-state)", () => {
    const phases: CodeSessionPhase[] = [
      "idle",
      "submitting",
      "awaiting_first_token",
      "streaming",
      "tool_work",
      "awaiting_approval",
      "replaying",
      "waking",
      "errored",
    ];
    for (const phase of phases) {
      expect(sessionZ1CContent(phase, true)).toBeNull();
    }
  });
});
