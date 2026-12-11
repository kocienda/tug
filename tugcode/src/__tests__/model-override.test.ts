/**
 * model-override.test.ts — a transient model switch that is never the user's
 * choice.
 *
 * tugcast compacts a conversation on a cheaper model and then switches back.
 * The switch is a live `set_model` control request, like a model change, but
 * it must not be recorded as the user's model: every respawn tugcode performs
 * re-applies the recorded model as `--model`, so a respawn in the middle of
 * the compaction would otherwise revive claude on the compaction model.
 *
 * The manager runs for real; only the two spawn primitives (`Bun.which`,
 * `Bun.spawn`) are stubbed, and the fake claude's stdin records what is
 * written to it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SessionManager } from "../session.ts";
import { INBOUND_HANDLERS } from "../inbound-dispatch.ts";

const SID = "44444444-4444-4444-4444-444444444444";
const FAKE_CLAUDE = "/usr/local/bin/claude-under-test";

const realWhich = Bun.which;
const realSpawn = Bun.spawn;

/** Every argv `Bun.spawn` was handed since the last reset, in launch order. */
let spawns: string[][] = [];

/** A claude stand-in whose stdin keeps every line written to it. */
function fakeProcess(lines: string[]): unknown {
  return {
    stdin: { write: (s: string) => lines.push(s), flush: () => {}, end: () => {} },
    stdout: null,
    exited: Promise.resolve(0),
    kill: () => {},
    pid: 4242,
  };
}

beforeEach(() => {
  spawns = [];
  (Bun as unknown as { which: unknown }).which = (cmd: string) =>
    cmd === "claude" ? FAKE_CLAUDE : null;
  (Bun as unknown as { spawn: unknown }).spawn = (cmd: string[]) => {
    spawns.push(cmd.slice(1));
    return fakeProcess([]);
  };
});

afterEach(() => {
  (Bun as unknown as { which: unknown }).which = realWhich;
  (Bun as unknown as { spawn: unknown }).spawn = realSpawn;
});

/** A manager with a live fake claude; `lines` collects its stdin. */
function manager(lines: string[]): any {
  const m = new SessionManager(
    "/tmp/tugcode-model-override-" + SID,
    SID,
    "new",
    undefined,
    { sessionsDbPath: null },
  ) as any;
  m.claudeCodeVersion = "2.1.195";
  m.startStdoutDrain = () => {};
  m.claudeProcess = fakeProcess(lines);
  m.claude.signalProcessGroup = () => "gone";
  return m;
}

/** The `set_model` selectors written to stdin, in order. */
function setModels(lines: string[]): string[] {
  return lines
    .map((l) => JSON.parse(l))
    .filter((m) => m.type === "control_request" && m.request.subtype === "set_model")
    .map((m) => m.request.model);
}

function modelFlag(args: string[]): string | null {
  const idx = args.indexOf("--model");
  return idx === -1 ? null : args[idx + 1];
}

describe("handleModelOverride", () => {
  test("an override sends set_model naming it and leaves currentModel alone", () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.handleModelChange("opus");
    lines.length = 0;

    m.handleModelOverride("sonnet");

    expect(setModels(lines)).toEqual(["sonnet"]);
    expect(m.currentModel).toBe("opus");
    expect(m.modelOverride).toBe("sonnet");
  });

  test("a clear sends set_model naming the recorded model", () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.handleModelChange("opus");
    m.handleModelOverride("sonnet");
    lines.length = 0;

    m.handleModelOverride(null);

    expect(setModels(lines)).toEqual(["opus"]);
    expect(m.modelOverride).toBeNull();
    expect(m.currentModel).toBe("opus");
  });

  test("a clear with no recorded model sends default", () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.handleModelOverride("haiku");
    lines.length = 0;

    m.handleModelOverride(null);

    expect(setModels(lines)).toEqual(["default"]);
  });

  test("a second clear writes nothing", () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.handleModelOverride("sonnet");
    m.handleModelOverride(null);
    lines.length = 0;

    m.handleModelOverride(null);

    expect(lines).toEqual([]);
  });

  test("with no live process only the field moves", () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.claudeProcess = null;

    m.handleModelOverride("sonnet");

    expect(lines).toEqual([]);
    expect(m.modelOverride).toBe("sonnet");
  });
});

describe("a respawn while an override is in force", () => {
  test("launches on the recorded model and drops the override", async () => {
    const lines: string[] = [];
    const m = manager(lines);
    m.handleModelChange("opus");
    m.handleModelOverride("sonnet");

    await m.handleEffortChange("high");

    expect(spawns.length).toBe(1);
    expect(modelFlag(spawns[0])).toBe("opus");
    expect(m.modelOverride).toBeNull();
  });
});

describe("the model_override verb", () => {
  test("reaches handleModelOverride through the registry", () => {
    const lines: string[] = [];
    const m = manager(lines);

    INBOUND_HANDLERS.model_override(
      { type: "model_override", model: "sonnet" },
      { sessionManager: m, sessionId: SID, projectDir: "/tmp", writeLine: () => {} },
    );

    expect(setModels(lines)).toEqual(["sonnet"]);
    expect(m.modelOverride).toBe("sonnet");
  });
});
