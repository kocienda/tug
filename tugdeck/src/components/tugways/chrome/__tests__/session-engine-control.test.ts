/**
 * What the engine badge's segments say: on the card, the running engine's
 * version and drift and the other engine's version or the reason it cannot be
 * chosen; in Settings, each engine's installed version.
 */

import { describe, expect, test } from "bun:test";

import { codexUnavailableShort, type OpenaiAuthSnapshot } from "@/lib/openai-auth-store";

import { canRequestSwitch, defaultEngineBadgeItems, engineBadgeItems } from "../session-engine-control";

const ready: OpenaiAuthSnapshot = {
  installed: "0.179.0",
  floor: "0.166.0",
  versionProbed: true,
  signedIn: true,
  email: null,
  planType: null,
  reason: null,
  authProbed: true,
  signingIn: false,
  signInAlreadyOpen: false,
  signInFailed: false,
  signInError: null,
  firstSignInNotice: false,
};

const onClaude = {
  engine: "claude",
  displayVersion: "2.1.311",
  lastKnownClaudeVersion: "2.1.311",
  summary: { count: 0 },
};

describe("codexUnavailableShort", () => {
  test("each missing thing in a word or two, in the order to do them", () => {
    expect(codexUnavailableShort({ ...ready, versionProbed: false })).toBe("Checking…");
    expect(codexUnavailableShort({ ...ready, installed: null })).toBe("Not installed");
    expect(codexUnavailableShort({ ...ready, installed: "0.160.2" })).toBe("Update needed");
    expect(codexUnavailableShort({ ...ready, signedIn: false })).toBe("Sign in");
    expect(codexUnavailableShort(ready)).toBeNull();
  });
});

describe("engineBadgeItems", () => {
  test("the running engine shows its version; the other, the version it would run", () => {
    expect(engineBadgeItems(onClaude, ready)).toEqual([
      { value: "claude", label: "Claude Code", detail: "2.1.311", caution: false },
      { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
    ]);
  });

  test("drift adds its count and a caution to the running engine", () => {
    const [claude] = engineBadgeItems({ ...onClaude, summary: { count: 2 } }, ready);
    expect(claude).toEqual({
      value: "claude",
      label: "Claude Code",
      detail: "2.1.311 · 2 events",
      caution: true,
    });
  });

  test("an engine that cannot be chosen is disabled and says why, short and long", () => {
    const [, codex] = engineBadgeItems(onClaude, { ...ready, installed: null });
    expect(codex).toEqual({
      value: "codex",
      label: "OpenAI Codex",
      detail: "Not installed",
      disabled: true,
      tooltip: "Install Codex",
    });
    const [, signedOut] = engineBadgeItems(onClaude, { ...ready, signedIn: false });
    expect(signedOut?.detail).toBe("Sign in");
    expect(signedOut?.tooltip).toBe("Sign in with ChatGPT");
  });

  test("the engine a session runs on stays choosable whatever the gate says", () => {
    const [claude, codex] = engineBadgeItems(
      { engine: "codex", displayVersion: "0.179.0", lastKnownClaudeVersion: null, summary: { count: 0 } },
      { ...ready, signedIn: false },
    );
    expect(codex?.disabled).toBeUndefined();
    expect(codex?.detail).toBe("0.179.0");
    expect(claude?.detail).toBeUndefined();
  });
});

describe("canRequestSwitch", () => {
  const offered = engineBadgeItems(onClaude, ready);
  const signedOut = engineBadgeItems(onClaude, { ...ready, signedIn: false });

  test("another engine, an idle session and a live segment are all it takes", () => {
    expect(canRequestSwitch("codex", "claude", true, offered)).toBe(true);
  });

  test("the running engine, a turn in flight, a disabled segment or an unknown engine ask nothing", () => {
    expect(canRequestSwitch("claude", "claude", true, offered)).toBe(false);
    expect(canRequestSwitch("codex", "claude", false, offered)).toBe(false);
    expect(canRequestSwitch("codex", "claude", true, signedOut)).toBe(false);
    expect(canRequestSwitch("gemini", "claude", true, offered)).toBe(false);
  });
});

describe("defaultEngineBadgeItems", () => {
  test("each engine over its installed version, every one choosable", () => {
    expect(defaultEngineBadgeItems("2.1.311", ready)).toEqual([
      { value: "claude", label: "Claude Code", detail: "2.1.311" },
      { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
    ]);
  });

  test("a missing Codex says so once the probe has answered, and nothing before", () => {
    expect(defaultEngineBadgeItems(null, { ...ready, installed: null })[1]?.detail).toBe(
      "Not installed",
    );
    expect(
      defaultEngineBadgeItems(null, { ...ready, installed: null, versionProbed: false })[1]?.detail,
    ).toBeUndefined();
    expect(defaultEngineBadgeItems(null, ready)[0]?.detail).toBeUndefined();
  });
});
