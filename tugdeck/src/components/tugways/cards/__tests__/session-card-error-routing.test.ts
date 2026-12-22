import { describe, expect, it } from "bun:test";

import {
  classifyCardError,
  engineGateDetail,
  engineGateNote,
  isCodexGateDetail,
  type RoutableCardError,
} from "../session-card-error-routing";
import { noticeContent } from "../session-picker-notice-content";

describe("a readiness-gate detail", () => {
  const errored = (message: string): RoutableCardError => ({
    cause: "session_state_errored",
    message,
  });

  it("routes each engine's refusals to the picker", () => {
    for (const message of [
      "auth_required",
      "claude_missing",
      "codex_missing",
      "openai_auth_required",
      "codex_below_floor\nCodex 0.100.0 is installed; Tug needs 0.166.0 or newer.",
    ]) {
      expect(classifyCardError(errored(message))).toBe("auth_gate");
    }
    expect(classifyCardError(errored("crash_budget_exhausted\ncodex_missing"))).toBeNull();
  });

  it("is the message's first line, and the rest is the note", () => {
    const message = "codex_below_floor\nCodex 0.100.0 is installed; Tug needs 0.166.0 or newer.";
    expect(engineGateDetail(message)).toBe("codex_below_floor");
    expect(engineGateNote(message)).toBe("Codex 0.100.0 is installed; Tug needs 0.166.0 or newer.");
    expect(engineGateNote("codex_missing")).toBe("");
    expect(engineGateDetail("something else")).toBeNull();
  });

  it("knows which engine it is about", () => {
    expect(isCodexGateDetail("codex_missing")).toBe(true);
    expect(isCodexGateDetail("codex_below_floor")).toBe(true);
    expect(isCodexGateDetail("openai_auth_required")).toBe(true);
    expect(isCodexGateDetail("auth_required")).toBe(false);
    expect(isCodexGateDetail("claude_missing")).toBe(false);
  });

  it("is worded for the engine that refused", () => {
    const title = (message: string) =>
      noticeContent({ category: "signed_out", message }).title;
    expect(title("codex_missing")).toBe("OpenAI Codex isn’t installed");
    expect(title("openai_auth_required")).toBe("Codex has no account to run on");
    expect(title("claude_missing")).toBe("Claude Code isn’t available");
    expect(title("auth_required")).toBe("You were signed out of Claude");
    const stale = noticeContent({
      category: "signed_out",
      message: "codex_below_floor\nCodex 0.100.0 is installed; Tug needs 0.166.0 or newer.",
    });
    expect(stale.title).toBe("OpenAI Codex needs an update");
    expect(stale.message).toBe(
      "Codex 0.100.0 is installed; Tug needs 0.166.0 or newer. Update Codex, then pick a session below.",
    );
  });
});

describe("classifyCardError", () => {
  it("returns null for no error", () => {
    expect(classifyCardError(null)).toBe(null);
  });

  it("routes a logged-out auth gate to auth_gate", () => {
    const err: RoutableCardError = {
      cause: "session_state_errored",
      message: "auth_required",
    };
    expect(classifyCardError(err)).toBe("auth_gate");
  });

  it("routes a missing-CLI auth gate to auth_gate", () => {
    const err: RoutableCardError = {
      cause: "session_state_errored",
      message: "claude_missing",
    };
    expect(classifyCardError(err)).toBe("auth_gate");
  });

  it("routes resume_failed to resume_failed", () => {
    expect(
      classifyCardError({ cause: "resume_failed", message: "gone" }),
    ).toBe("resume_failed");
  });

  it("leaves a genuine session error unrouted (in-card banner)", () => {
    expect(
      classifyCardError({
        cause: "session_state_errored",
        message: "crash_budget_exhausted",
      }),
    ).toBe(null);
  });

  it("leaves transport_closed unrouted", () => {
    expect(
      classifyCardError({ cause: "transport_closed", message: "" }),
    ).toBe(null);
  });
});
