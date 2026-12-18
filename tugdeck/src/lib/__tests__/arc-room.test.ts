/**
 * The parked Join… reveal's decisions: when a seated card is ready to be
 * revealed into join mode, when it is the wrong room, and what a reveal that
 * runs out of time says.
 */

import { describe, expect, it } from "bun:test";

import {
  joinRevealHorizonReason,
  joinRevealRequestOf,
  joinRevealStep,
} from "@/lib/arc-room";
import type { CardSessionBinding } from "@/lib/card-session-binding-store";

function binding(arc?: { id: string; name: string }): CardSessionBinding {
  return {
    tugSessionId: "sess-1",
    projectDir: "/work/demo",
    workspaceKey: "/work/demo",
    sessionMode: "resume",
    ...(arc !== undefined ? { arc } : {}),
  } as CardSessionBinding;
}

describe("joinRevealStep", () => {
  it("waits until the card has bound", () => {
    expect(joinRevealStep(undefined, "arc-1")).toEqual({ kind: "wait" });
  });

  it("waits while the card is bound without its arc", () => {
    expect(joinRevealStep(binding(), "arc-1")).toEqual({ kind: "wait" });
  });

  it("reveals once the card wears the arc", () => {
    expect(joinRevealStep(binding({ id: "arc-1", name: "demo" }), "arc-1")).toEqual({
      kind: "reveal",
    });
  });

  it("refuses a card that wears another arc, naming it", () => {
    expect(joinRevealStep(binding({ id: "arc-2", name: "other" }), "arc-1")).toEqual({
      kind: "refuse",
      reason: "its card is bound to arc other",
    });
  });
});

describe("joinRevealHorizonReason", () => {
  it("says the card never opened when it never bound", () => {
    expect(joinRevealHorizonReason(undefined)).toBe("its card did not open in time");
  });

  it("says the arc never bound when the card did", () => {
    expect(joinRevealHorizonReason(binding())).toBe("its card opened without the arc bound");
  });
});

describe("joinRevealRequestOf", () => {
  it("reads a whole request", () => {
    expect(joinRevealRequestOf({ arc: "demo", arcId: "arc-1", voice: "sess-1" })).toEqual({
      arc: "demo",
      arcId: "arc-1",
      voice: "sess-1",
    });
  });

  it("reads anything less as no request", () => {
    expect(joinRevealRequestOf(undefined)).toBeNull();
    expect(joinRevealRequestOf({ arc: "demo", voice: "sess-1" })).toBeNull();
    expect(joinRevealRequestOf({ arc: "", arcId: "arc-1", voice: "sess-1" })).toBeNull();
    expect(joinRevealRequestOf({ arc: "demo", arcId: "arc-1" })).toBeNull();
  });
});
