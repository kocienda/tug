/**
 * What the engine badge's segments say: on the card, the running engine's
 * version and drift and the other engine's version or the reason it cannot be
 * chosen; in Settings, each engine's installed version.
 */

import { describe, expect, test } from "bun:test";

import { engineReadiness, heldByArc, unavailableEngines } from "@/lib/engine-readiness";
import { codexUnavailableShort, type OpenaiAuthSnapshot } from "@/lib/openai-auth-store";

import { canRequestSwitch, defaultEngineBadgeItems, engineBadgeItems, switchQuestion } from "../session-engine-control";

const ready: OpenaiAuthSnapshot = {
  installed: "0.179.0",
  floor: "0.166.0",
  command: null,
  versionProbed: true,
  signedIn: true,
  email: null,
  planType: null,
  account: "plan",
  keyLastFour: null,
  environmentKey: false,
  addingKey: false,
  keyUnchecked: false,
  accountError: null,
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
  summary: { count: 0 },
};

/** Every engine's readiness, with Claude Code `claudeInstalled` and Codex in use, as `openai` says. */
const known = (openai: OpenaiAuthSnapshot, claudeInstalled: string | null = "2.1.311") =>
  engineReadiness({ claudeInstalled, openai, codexInUse: true });

/** The same with Codex installed, logged in, and not in use. */
const withoutCodex = engineReadiness({ claudeInstalled: "2.1.311", openai: ready, codexInUse: false });
const NOT_IN_USE = {
  value: "codex",
  label: "OpenAI Codex",
  detail: "Not in use",
  disabled: true,
  tooltip: "OpenAI Codex is not in use. Add it in Configure Tug",
};

describe("Codex not in use", () => {
  test("it cannot be chosen, on the card or in Settings, and says where to add it", () => {
    expect(unavailableEngines(withoutCodex, "short")).toEqual({ codex: "Not in use" });
    expect(engineBadgeItems(onClaude, withoutCodex)[1]).toEqual(NOT_IN_USE);
    expect(defaultEngineBadgeItems(withoutCodex)[1]).toEqual(NOT_IN_USE);
    expect(
      canRequestSwitch("codex", "claude", true, engineBadgeItems(onClaude, withoutCodex)),
    ).toBe(false);
  });

  test("it says so before anything it is missing, and an arc does not hide it", () => {
    const absent = engineReadiness({
      claudeInstalled: null,
      openai: { ...ready, installed: null },
      codexInUse: false,
    });
    expect(unavailableEngines(absent, "short")).toEqual({ codex: "Not in use" });
    expect(unavailableEngines(heldByArc(withoutCodex, "claude", "search-index"), "short")).toEqual({
      codex: "Not in use",
    });
  });

  test("a session already running on it keeps its segment and can move to Claude Code", () => {
    const onCodex = { engine: "codex", displayVersion: "0.179.0", summary: { count: 0 } };
    const items = engineBadgeItems(onCodex, withoutCodex);
    expect(items[1]).toEqual({
      value: "codex",
      label: "OpenAI Codex",
      detail: "0.179.0",
      caution: false,
    });
    expect(canRequestSwitch("claude", "codex", true, items)).toBe(true);
  });
});

describe("unavailableEngines", () => {
  test("names each engine that cannot be chosen, in short or in full, and no other", () => {
    const signedOut = known({ ...ready, signedIn: false, account: null });
    expect(unavailableEngines(signedOut, "short")).toEqual({ codex: "Log in" });
    expect(unavailableEngines(signedOut, "reason")).toEqual({ codex: "Log in to ChatGPT" });
    expect(unavailableEngines(known(ready), "short")).toEqual({});
    // Claude Code with no version known yet can still be chosen.
    expect(unavailableEngines(known(ready, null), "short")).toEqual({});
  });
});

describe("heldByArc", () => {
  test("an arc running on the card holds every engine but its own, and says so", () => {
    const held = heldByArc(known(ready), "claude", "search-index");
    expect(unavailableEngines(held, "short")).toEqual({ codex: "Arc running" });
    const [claude, codex] = engineBadgeItems(onClaude, held);
    expect(claude?.disabled).toBeUndefined();
    expect(codex).toEqual({
      value: "codex",
      label: "OpenAI Codex",
      detail: "Arc running",
      disabled: true,
      tooltip:
        "The arc search-index is running on this card. Stop it or let it finish, then switch to OpenAI Codex",
    });
    expect(canRequestSwitch("codex", "claude", true, engineBadgeItems(onClaude, held))).toBe(false);
    expect(unavailableEngines(heldByArc(known(ready), "codex", "search-index"), "short")).toEqual({
      claude: "Arc running",
    });
  });

  test("with no arc nothing is held, and an engine missing something says that first", () => {
    expect(heldByArc(known(ready), "claude", null)).toEqual(known(ready));
    const signedOut = known({ ...ready, signedIn: false, account: null });
    expect(unavailableEngines(heldByArc(signedOut, "claude", "search-index"), "short")).toEqual({
      codex: "Log in",
    });
  });
});

describe("codexUnavailableShort", () => {
  test("each missing thing in a word or two, in the order to do them", () => {
    expect(codexUnavailableShort({ ...ready, versionProbed: false })).toBe("Checking…");
    expect(codexUnavailableShort({ ...ready, installed: null })).toBe("Not installed");
    expect(codexUnavailableShort({ ...ready, installed: "0.160.2" })).toBe("Update needed");
    expect(codexUnavailableShort({ ...ready, signedIn: false, account: null })).toBe("Log in");
    expect(codexUnavailableShort({ ...ready, account: null })).toBe("Choose account");
    expect(codexUnavailableShort(ready)).toBeNull();
  });
});

describe("engineBadgeItems", () => {
  test("the running engine shows its version; the other, the version it would run", () => {
    expect(engineBadgeItems(onClaude, known(ready))).toEqual([
      { value: "claude", label: "Claude Code", detail: "2.1.311", caution: false },
      { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
    ]);
  });

  test("drift adds its count and a caution to the running engine", () => {
    const [claude] = engineBadgeItems({ ...onClaude, summary: { count: 2 } }, known(ready));
    expect(claude).toEqual({
      value: "claude",
      label: "Claude Code",
      detail: "2.1.311 · 2 events",
      caution: true,
    });
  });

  test("an engine that cannot be chosen is disabled and says why, short and long", () => {
    const [, codex] = engineBadgeItems(onClaude, known({ ...ready, installed: null }));
    expect(codex).toEqual({
      value: "codex",
      label: "OpenAI Codex",
      detail: "Not installed",
      disabled: true,
      tooltip: "Install Codex",
    });
    const [, signedOut] = engineBadgeItems(onClaude, known({ ...ready, signedIn: false, account: null }));
    expect(signedOut?.detail).toBe("Log in");
    expect(signedOut?.tooltip).toBe("Log in to ChatGPT");
  });

  test("the engine a session runs on stays choosable whatever the gate says", () => {
    const [claude, codex] = engineBadgeItems(
      { engine: "codex", displayVersion: "0.179.0", summary: { count: 0 } },
      known({ ...ready, signedIn: false, account: null }, null),
    );
    expect(codex?.disabled).toBeUndefined();
    expect(codex?.detail).toBe("0.179.0");
    expect(claude?.detail).toBeUndefined();
  });
});

describe("canRequestSwitch", () => {
  const offered = engineBadgeItems(onClaude, known(ready));
  const signedOut = engineBadgeItems(onClaude, known({ ...ready, signedIn: false, account: null }));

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
    expect(defaultEngineBadgeItems(known(ready))).toEqual([
      { value: "claude", label: "Claude Code", detail: "2.1.311" },
      { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
    ]);
  });

  test("a missing Codex says so once the probe has answered, and nothing before", () => {
    expect(defaultEngineBadgeItems(known({ ...ready, installed: null }, null))[1]?.detail).toBe(
      "Not installed",
    );
    expect(
      defaultEngineBadgeItems(known({ ...ready, installed: null, versionProbed: false }, null))[1]?.detail,
    ).toBeUndefined();
    expect(defaultEngineBadgeItems(known(ready, null))[0]?.detail).toBeUndefined();
  });
});

describe("switchQuestion", () => {
  test("asks one question, naming the engine it moves to", () => {
    expect(switchQuestion("claude")).toBe("Switch session to Claude Code?");
    expect(switchQuestion("codex")).toBe("Switch session to OpenAI Codex?");
  });
});
