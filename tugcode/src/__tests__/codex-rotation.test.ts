// A new session in place on Codex: the wheel seating a stage, and a `/new`.
//
// What Claude's rotation promises, Codex's must too
// (`session-stage-rotation.test.ts`, `rotation-cancels-open-turn.test.ts`):
// the segment is announced before the `session_init` that seats it, the
// process carries the arc and the session's own id, a plain `/new` clears the
// arc, a prompt sent right behind the command reaches the new session, and a
// turn the rotation retires is cancelled rather than lost.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { turnLimitsPath } from "../codex/access.ts";
import { CodexEngine, type CodexEngineOptions } from "../codex/engine.ts";
import { hookCommand } from "../codex/home.ts";
import { CodexJournal } from "../codex/journal-writer.ts";
import { drainPendingWrites } from "../ipc.ts";
import { type HistoryRoots, historyRootsFromEnv, jsonlPathFor } from "../journal.ts";
import type { SessionStageSpec, UserMessage } from "../types.ts";
import { unwrapReplayBatches } from "./capture-ipc.ts";
import { recordedProbeResult, recordedResult, ScriptedTransport, settle } from "./codex-fixture.ts";

const TUGTOOL = "/Applications/Tug.app/Contents/MacOS/tugtool";
const CARD = "tug-session-1";
const STAGE: SessionStageSpec = {
  name: "implement",
  document: ".tug/arcs/some/brief.md",
  arc: "some-arc",
};

type Loose = Record<string, any>;

/** One process Codex was started as, and what it was started with. */
interface Launched {
  transport: ScriptedTransport;
  env: Record<string, string>;
  token: string;
}

let root: string;
let hostArc: string | undefined;

/** Where the engine's histories go, and one thread's file under it. */
const roots = (): HistoryRoots => ({ ...historyRootsFromEnv(), codex: join(root, "threads") });
const journalOf = (thread: string) => jsonlPathFor("codex", roots(), realpathSync(join(root, "project")), thread);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tug-codex-rotation-"));
  mkdirSync(join(root, "project"));
  mkdirSync(join(root, "tugplug-codex"));
  writeFileSync(join(root, "tugplug-codex", "graphics.md"), "Charts are a fence.\n");
  // A suite run from inside an arc stage inherits that stage's arc.
  hostArc = process.env.TUG_ARC;
  process.env.TUG_ARC = "the-arc-tugcode-inherited";
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (hostArc === undefined) delete process.env.TUG_ARC;
  else process.env.TUG_ARC = hostArc;
});

/**
 * An engine whose every process is a transport of its own, as a real one's
 * is: each new thread has an id of its own, and a process that is closed
 * leaves its unanswered requests to fail.
 */
async function opened(overrides: Partial<CodexEngineOptions> = {}, script: (launched: Launched, n: number) => void = () => {}) {
  const launched: Launched[] = [];
  const frames: OutboundMessage[] = [];
  let threads = 0;
  const recorded = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list");
  const hook = { ...recorded.data[0].hooks[0], command: hookCommand(TUGTOOL), trustStatus: "trusted" };
  const start = recordedResult("thread/start");
  const engine = new CodexEngine({
    projectDir: join(root, "project"),
    sessionId: CARD,
    sessionMode: "new",
    accessToken: "a-token",
    emit: (msg) => frames.push(msg),
    openTransport: (token, env) => {
      const transport = new ScriptedTransport();
      const close = transport.close.bind(transport);
      transport.close = async (graceMs) => {
        await close(graceMs);
        transport.onClose();
      };
      transport.answers.set("hooks/list", () => ({ data: [{ ...recorded.data[0], hooks: [hook] }] }));
      transport.answers.set("thread/start", () => ({
        ...start,
        thread: { ...start.thread, id: `thread-${++threads}` },
      }));
      const process = { transport, env: env ?? {}, token };
      launched.push(process);
      script(process, launched.length);
      return transport;
    },
    pluginDir: join(root, "tugplug"),
    historyRoots: roots(),
    sessionsDbPath: null,
    codexRoot: join(root, "codex"),
    tugtool: TUGTOOL,
    hookApproves: async () => false,
    ...overrides,
  });
  await engine.handshake(1);
  const live = () => launched.at(-1)!;
  const of = (type: string): Loose[] => frames.filter((f) => f.type === type) as Loose[];
  return { engine, frames, launched, live, of };
}

const say = (text: string, id?: string): UserMessage =>
  ({ type: "user_message", content: [{ type: "text", text }], ...(id !== undefined ? { submission_id: id } : {}) }) as UserMessage;

/** Every request of `method` any process was sent, with the process it went to. */
const sentTo = (launched: Launched[], method: string) =>
  launched.flatMap((l, n) => l.transport.requests(method).map((m) => ({ n, params: m.params })));

describe("the process a session runs on", () => {
  test("carries the thread's own id from birth, which the first process could not", async () => {
    const { launched, live, of } = await opened();
    const id = of("session_init")[0]!.session_id;
    expect(id).toBe("thread-1");
    expect(live().env.TUG_SESSION_ID).toBe(id);
    expect(live().env).not.toHaveProperty("TUG_ARC");

    // The one that opened it put it on disk by naming it, and ended first.
    const [first, second] = launched;
    expect(launched).toHaveLength(2);
    expect(first!.transport.requests("thread/name/set")[0].params.threadId).toBe(id);
    expect(first!.transport.closedWith).not.toBeNull();
    expect(second!.transport.requests("thread/start")).toHaveLength(0);
    // No turn has put its instructions on file, so they are given again.
    expect(second!.transport.requests("thread/resume")[0].params).toMatchObject({
      threadId: id,
      developerInstructions: expect.stringContaining("Charts are a fence."),
      approvalPolicy: first!.transport.requests("thread/start")[0].params.approvalPolicy,
    });
  });

  test("is the only one a resumed thread needs, since its id is known", async () => {
    const { launched, live } = await opened({ sessionMode: "resume", resumeThreadId: "thread-had-turns" });
    expect(launched).toHaveLength(1);
    expect(live().env.TUG_SESSION_ID).toBe("thread-had-turns");
  });

  test("a resumed thread is given its instructions only when it has had no turn", async () => {
    const resume = { sessionMode: "resume", resumeThreadId: "thread-back" } as const;
    const asked = async () => {
      const { launched } = await opened(resume);
      return launched[0]!.transport.requests("thread/resume")[0].params;
    };
    expect(await asked()).toHaveProperty("developerInstructions");

    const journal = journalOf("thread-back");
    mkdirSync(dirname(journal), { recursive: true });
    writeFileSync(journal, "");
    expect(await asked()).not.toHaveProperty("developerInstructions");
  });

  test("has an API key for as long as the engine lives, and a plan's token only at the start", async () => {
    const key = await opened({ account: "key" });
    await key.engine.handleSessionCommand("new");
    expect(key.live().env.ACCESS_TOKEN).toBe("a-token");

    const plan = await opened({ account: "plan" });
    await plan.engine.handleSessionCommand("new");
    expect(plan.live().env).not.toHaveProperty("ACCESS_TOKEN");
    expect(plan.live().token).toBe("");
  });
});

describe("a stage seated on Codex", () => {
  test("is announced as lineage, then seated, on a fresh process that names its arc", async () => {
    const { engine, frames, launched, live } = await opened();
    engine.handleModelChange("gpt-stage");
    const from = frames.length;
    await engine.handleSessionCommand("new", {
      ...STAGE,
      effort: "high",
      steps: "2-4",
      prompt: "/tugplug:arc-implement some-arc",
      submission_id: "0f3c1e5a-1b2c-4d5e-8f90-000000000001",
    });

    const said = frames.slice(from) as Loose[];
    expect(said.map((f) => f.type)).toEqual([
      "session_segment",
      "session_init",
      "system_metadata",
      "session_capabilities",
    ]);
    expect(said[0]).toEqual({
      type: "session_segment",
      kind: "rotation",
      parentSessionId: "thread-1",
      newSessionId: "thread-2",
      stage: "implement",
      model: "gpt-stage",
      document: ".tug/arcs/some/brief.md",
      arc: "some-arc",
      steps: "2-4",
      prompt: "/tugplug:arc-implement some-arc",
      submission_id: "0f3c1e5a-1b2c-4d5e-8f90-000000000001",
      ipc_version: 2,
    });
    expect(said[1]!.session_id).toBe("thread-2");
    expect(said[2]).toMatchObject({ session_id: "thread-2", model: "gpt-stage", engine: "codex" });
    expect(said[3]!.models.length).toBeGreaterThan(0);

    expect(live().env).toMatchObject({ TUG_SESSION_ID: "thread-2", TUG_ARC: "some-arc" });
    expect(launched.slice(0, -1).every((l) => l.transport.closedWith !== null)).toBe(true);
    expect(live().transport.closedWith).toBeNull();

    engine.submitUserMessage(say("go"));
    expect(live().transport.requests("turn/start")[0].params).toMatchObject({
      threadId: "thread-2",
      model: "gpt-stage",
      effort: "high",
    });
  });

  test("a stage or a hand-back on `default` runs on Codex's own default, never on a model by that name", async () => {
    const { engine, live, of } = await opened();
    const own = of("system_metadata").at(-1)!.model;
    expect(own).toMatch(/^gpt-/);
    engine.handleModelChange("gpt-stage");
    await engine.handleSessionCommand("new", STAGE);
    engine.handleModelChange("default");
    expect(of("system_metadata").at(-1)!.model).toBe(own);
    engine.submitUserMessage(say("go"));
    expect(live().transport.requests("turn/start")[0].params.model).toBe(own);
  });

  test("a resumed card, whose thread may be on any model, takes the default Codex lists", async () => {
    const listed = recordedResult("model/list").data.find((m: Loose) => m.isDefault).id;
    const { engine, of } = await opened(
      { sessionMode: "resume", resumeThreadId: "thread-had-turns" },
      ({ transport }) => {
        const answer = transport.answers.get("thread/resume");
        transport.answers.set("thread/resume", (params: Loose) => ({
          ...(answer?.(params) ?? { thread: { id: params.threadId } }),
          model: "gpt-stage",
        }));
      },
    );
    expect(of("system_metadata").at(-1)!.model).toBe("gpt-stage");
    engine.handleModelChange("default");
    expect(of("system_metadata").at(-1)!.model).toBe(listed);
  });

  test("names the stage it replaced as its parent, and leaves the effort it was not given", async () => {
    const { engine, of } = await opened({ initialEffort: "medium" });
    await engine.handleSessionCommand("new", STAGE);
    await engine.handleSessionCommand("new", { name: "audit", arc: "some-arc" });
    expect(of("session_segment").map((s) => [s.parentSessionId, s.newSessionId, s.stage])).toEqual([
      ["thread-1", "thread-2", "implement"],
      ["thread-2", "thread-3", "audit"],
    ]);
    expect(of("session_capabilities").at(-1)!.effort).toBe("medium");
  });

  test("is given its compaction line in tokens of its own model's window, on every process that opens it", async () => {
    const { engine, launched } = await opened({
      modelWindows: async () => new Map([["gpt-stage", 258_400], ["gpt-other", 475_000]]),
    });
    const limits = (from: number) =>
      ["thread/start", "thread/resume"].flatMap((method) =>
        sentTo(launched.slice(from), method).map((r) => r.params.config?.model_auto_compact_token_limit),
      );
    // The card's own session, like a stage that is given no line, has Codex's default.
    expect(limits(0)).toEqual([undefined, undefined]);

    engine.handleModelChange("gpt-stage");
    let from = launched.length;
    await engine.handleSessionCommand("new", { ...STAGE, autocompact_pct: 85 });
    expect(limits(from)).toEqual([219_640, 219_640]);

    engine.handleModelChange("gpt-other");
    from = launched.length;
    await engine.handleSessionCommand("new", { ...STAGE, autocompact_pct: 85 });
    expect(limits(from)).toEqual([403_750, 403_750]);

    // A stage with no line has Codex's, and so has a model nobody can size.
    from = launched.length;
    await engine.handleSessionCommand("new", { name: "audit", arc: "some-arc" });
    engine.handleModelChange("gpt-unlisted");
    await engine.handleSessionCommand("new", { ...STAGE, autocompact_pct: 85 });
    expect(limits(from)).toEqual([undefined, undefined, undefined, undefined]);
  });

  test("the card is told each thread's window once, when Codex first reports it, and again if it changes", async () => {
    const { engine, live, of } = await opened();
    const report = (modelContextWindow: number) =>
      live().transport.push("thread/tokenUsage/updated", {
        turnId: "turn-1",
        tokenUsage: { last: { inputTokens: 10, outputTokens: 2 }, modelContextWindow },
      });
    expect(of("context_breakdown")).toEqual([]);
    report(258_400);
    report(258_400);
    expect(of("context_breakdown")).toEqual([
      { type: "context_breakdown", tug_session_id: CARD, context_max: 258_400, categories: [], ipc_version: 2 },
    ]);
    report(475_000);
    await engine.handleSessionCommand("new", STAGE);
    // The new session has a record of its own to fill, though the window is the same.
    report(475_000);
    expect(of("context_breakdown").map((f) => f.context_max)).toEqual([258_400, 475_000, 475_000]);
  });

  test("a rotation with no arc behind it names none", async () => {
    const { engine, live, of } = await opened();
    await engine.handleSessionCommand("new", { name: "review" });
    const segment = of("session_segment")[0]!;
    expect(segment).toMatchObject({ kind: "rotation", stage: "review" });
    for (const absent of ["arc", "document", "steps", "prompt", "submission_id"]) {
      expect(segment).not.toHaveProperty(absent);
    }
    expect(live().env).not.toHaveProperty("TUG_ARC");
  });

  test("a prompt sent right behind it reaches the new thread and no other", async () => {
    const { engine, launched, of } = await opened();
    // The loop awaits neither, so the prompt is taken while the old process is still going.
    const rotation = engine.handleSessionCommand("new", STAGE);
    const prompt = engine.submitUserMessage(say("/tugplug:arc-implement some-arc"));
    await rotation;
    expect(await prompt).toBe("taken");
    expect(sentTo(launched, "turn/start").map((t) => [t.n, t.params.threadId])).toEqual([
      [launched.length - 1, "thread-2"],
    ]);
    expect(of("error")).toEqual([]);
  });

  test("each session's history is its own, and the retired turn is closed in the one it ran in", async () => {
    const { engine } = await opened();
    engine.submitUserMessage(say("first", "sub-1"));
    await settle();
    await engine.handleSessionCommand("new", STAGE);
    engine.submitUserMessage(say("second", "sub-2"));

    const records = (thread: string): Loose[] =>
      readFileSync(journalOf(thread), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
    const before = records("thread-1");
    expect(before.every((r) => r.sessionId === "thread-1")).toBe(true);
    expect(before[0]!.uuid).toBe("sub-1");
    expect(before.at(-1)!.message.stop_reason).toBe("end_turn");
    const after = records("thread-2");
    expect(after.map((r) => [r.uuid, r.sessionId, r.parentUuid])).toEqual([["sub-2", "thread-2", null]]);
  });
});

describe("a plain /new", () => {
  test("starts a line of its own and leaves the arc behind", async () => {
    const { engine, live, of } = await opened();
    await engine.handleSessionCommand("new", STAGE);
    expect(live().env.TUG_ARC).toBe("some-arc");

    await engine.handleSessionCommand("new");
    expect(of("session_segment").at(-1)).toEqual({
      type: "session_segment",
      kind: "new",
      parentSessionId: "thread-2",
      newSessionId: "thread-3",
      ipc_version: 2,
    });
    expect(live().env.TUG_SESSION_ID).toBe("thread-3");
    expect(live().env).not.toHaveProperty("TUG_ARC");
  });

  test("a continue, which Codex has no counterpart to, changes nothing", async () => {
    const { engine, frames, launched } = await opened();
    const before = [frames.length, launched.length];
    await engine.handleSessionCommand("continue", STAGE);
    expect([frames.length, launched.length]).toEqual(before);
    expect(engine.submitUserMessage(say("still here"))).toBe("taken");
  });

  test("replaces a Codex that had died", async () => {
    const { engine, live, of } = await opened();
    live().transport.onClose();
    expect(engine.submitUserMessage(say("anyone?"))).toBe("exhausted");
    await engine.handleSessionCommand("new");
    expect(of("session_init").at(-1)!.session_id).toBe("thread-2");
    expect(engine.submitUserMessage(say("hello"))).toBe("taken");
  });
});

describe("a turn open when the session is replaced", () => {
  /** An engine with a turn Codex has named and not ended. */
  async function running() {
    const run = await opened();
    run.engine.submitUserMessage(say("work"));
    await settle();
    run.live().transport.push("turn/started", { threadId: "thread-1", turn: { id: "turn-1", status: "inProgress" } });
    return run;
  }

  test("ends as a recovery cancel, and never as an error", async () => {
    const { engine, frames, of } = await running();
    await engine.handleSessionCommand("new", STAGE);
    await settle();
    expect(of("turn_cancelled")).toEqual([expect.objectContaining({ msg_id: "turn-1", is_recovery: true })]);
    expect(of("error")).toEqual([]);
    const types = frames.map((f) => f.type);
    expect(types.indexOf("turn_cancelled")).toBeLessThan(types.indexOf("session_segment"));
  });

  test("keeps the user's own stop as theirs", async () => {
    const { engine, of } = await running();
    engine.handleInterrupt(false);
    await engine.handleSessionCommand("new", STAGE);
    expect(of("turn_cancelled")).toHaveLength(1);
    expect(of("turn_cancelled")[0]).not.toHaveProperty("is_recovery");
  });

  test("one Codex never answered leaves no failure behind, and its watchdogs go with it", async () => {
    const run = await opened({}, ({ transport }) => transport.silent.add("turn/start"));
    run.engine.submitUserMessage(say("work"));
    await run.engine.handleSessionCommand("new");
    await settle();
    expect(run.of("turn_cancelled")).toHaveLength(1);
    expect(run.of("error")).toEqual([]);
    expect(run.engine.submitUserMessage(say("next"))).toBe("taken");
    expect(run.live().transport.requests("turn/start")).toHaveLength(1);
  });

  test("takes the messages still waiting behind it, and says so", async () => {
    const { engine, live, of } = await opened();
    live().transport.silent.add("turn/steer");
    engine.submitUserMessage(say("work"));
    await settle();
    const id = "0f3c1e5a-1b2c-4d5e-8f90-0000000000aa";
    engine.submitUserMessage(say("and this", id));
    await engine.handleSessionCommand("new");
    expect(of("command_lifecycle").map((f) => f.state)).toEqual(["queued", "discarded"]);
    expect(live().transport.requests("turn/start")).toHaveLength(0);
  });

  test("takes its skill's limits with it", async () => {
    const { engine } = await opened();
    const path = turnLimitsPath(join(root, "codex", "home"), CARD);
    engine.submitUserMessage(say("work"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{"skill":"tugplug:brief","mustNot":["edit"]}\n');
    await engine.handleSessionCommand("new");
    expect(existsSync(path)).toBe(false);
  });

  test("a session with none open emits no cancel", async () => {
    const { engine, of } = await opened();
    await engine.handleSessionCommand("new", STAGE);
    expect(of("turn_cancelled")).toEqual([]);
    expect(of("error")).toEqual([]);
  });
});

/** What `run` writes to tugcast, which is where a replay goes. */
async function written(run: () => Promise<void>): Promise<OutboundMessage[]> {
  const lines: string[] = [];
  const write = Bun.write;
  (Bun as Loose).write = async (dest: unknown, data: unknown) => {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data as Uint8Array);
    if (dest === Bun.stdout) lines.push(...text.split("\n").filter((line) => line.length > 0));
    return text.length;
  };
  try {
    await run();
    await drainPendingWrites();
  } finally {
    (Bun as Loose).write = write;
  }
  return unwrapReplayBatches(lines.map((line) => JSON.parse(line) as OutboundMessage));
}

describe("a session forked from another", () => {
  const PARENT = "thread-parent";
  const PROMPT = "0f3c1e5a-1b2c-4d5e-8f90-0000000000b1";

  /** Give the parent a turn on file, in `project`, and Codex a way to fork it. */
  const parentIn = (project: string) => {
    const path = jsonlPathFor("codex", roots(), realpathSync(project), PARENT);
    const journal = new CodexJournal({ path, sessionId: PARENT, cwd: realpathSync(project) });
    journal.userTurn([{ type: "text", text: "remember the blue door" }], "default", PROMPT);
    journal.frame({ type: "assistant_text", msg_id: "m1", text: "I will.", is_partial: false } as OutboundMessage);
    journal.frame({ type: "turn_complete", msg_id: "m1", result: "success" } as OutboundMessage);
    journal.close();
    return path;
  };
  const forks = ({ transport }: Launched) => {
    const start = recordedResult("thread/start");
    transport.answers.set("thread/fork", () => ({ ...start, thread: { ...start.thread, id: "thread-fork" } }));
  };
  const records = (path: string): Loose[] =>
    readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));

  /** A card that moved here from `elsewhere`. */
  const moved = async (overrides: Partial<CodexEngineOptions> = {}, script = forks) => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    const parentJournal = parentIn(elsewhere);
    const relocation = { parentClaudeId: PARENT, parentProjectDir: elsewhere };
    return { ...(await opened({ relocation, ...overrides }, script)), parentJournal, elsewhere };
  };

  test("by a directory change is Codex's fork, announced before the init that seats it", async () => {
    const { launched, live, frames, of } = await moved();
    const [first, second] = launched;
    expect(launched).toHaveLength(2);
    const asked = first!.transport.requests("thread/fork")[0].params;
    expect(asked).toMatchObject({ threadId: PARENT, cwd: join(root, "project") });
    // The parent's instructions come with its history.
    expect(asked).not.toHaveProperty("developerInstructions");
    expect(second!.transport.requests("thread/resume")[0].params).toMatchObject({ threadId: "thread-fork" });
    expect(second!.transport.requests("thread/resume")[0].params).not.toHaveProperty("developerInstructions");
    expect(sentTo(launched, "thread/start")).toEqual([]);
    expect(live().env.TUG_SESSION_ID).toBe("thread-fork");

    expect(of("session_segment")).toEqual([
      { type: "session_segment", kind: "relocate", parentSessionId: PARENT, newSessionId: "thread-fork", ipc_version: 2 },
    ]);
    const types = frames.map((f) => f.type);
    expect(types.indexOf("session_segment")).toBeLessThan(types.indexOf("session_init"));
    expect(of("session_init")[0]!.session_id).toBe("thread-fork");
  });

  test("begins its journal with the parent's, as records of its own", async () => {
    const { parentJournal } = await moved();
    const before = records(parentJournal);
    const carried = records(journalOf("thread-fork"));
    expect(carried.map((r) => r.uuid)).toEqual(before.map((r) => r.uuid));
    expect(carried.map((r) => r.message)).toEqual(before.map((r) => r.message));
    expect(new Set(carried.map((r) => r.sessionId))).toEqual(new Set(["thread-fork"]));
    expect(new Set(carried.map((r) => r.cwd))).toEqual(new Set([realpathSync(join(root, "project"))]));
    expect(before.every((r) => r.sessionId === PARENT)).toBe(true);
  });

  test("replays what was said before the move, then the move, then what was said since", async () => {
    const { engine, live, elsewhere } = await moved();
    const shown = async () => {
      const replayed: Loose[] = await written(() => engine.runReplay());
      return replayed
        .filter((f) => f.type === "add_user_message" || f.type === "replay_relocation")
        .map((f) => (f.type === "add_user_message" ? f.promptUuid : f.from_dir));
    };
    expect(await shown()).toEqual([PROMPT, elsewhere]);

    const next = "0f3c1e5a-1b2c-4d5e-8f90-0000000000b2";
    engine.submitUserMessage(say("which door?", next));
    await settle();
    live().transport.push("turn/completed", {
      threadId: "thread-fork",
      turn: { id: "turn-scripted", status: "completed" },
    });
    await settle();
    expect(await shown()).toEqual([PROMPT, elsewhere, next]);
  });

  test("goes back to its own thread when its process is started again", async () => {
    const { launched, of } = await moved({ resumeThreadId: "thread-fork" });
    expect(sentTo(launched, "thread/fork")).toEqual([]);
    expect(launched[0]!.transport.requests("thread/resume")[0].params.threadId).toBe("thread-fork");
    expect(of("session_segment")).toEqual([]);
    expect(of("session_init")[0]!.session_id).toBe("thread-fork");
  });

  test("a move Codex will not fork fails, and does not open an empty session", async () => {
    const failed = moved({}, ({ transport }) => void transport.refuse.add("thread/fork"));
    await expect(failed).rejects.toThrow("refused by the script");
    expect(existsSync(journalOf("thread-fork"))).toBe(false);
  });

  test("in place keeps the card's settings and the conversation", async () => {
    parentIn(join(root, "project"));
    const { engine, frames, launched, live } = await opened(
      { sessionMode: "resume", resumeThreadId: PARENT },
      forks,
    );
    engine.handleModelChange("gpt-chosen");
    const from = frames.length;
    await engine.handleSessionCommand("fork");
    const said = frames.slice(from) as Loose[];
    expect(said.map((f) => f.type)).toEqual([
      "session_segment",
      "session_init",
      "system_metadata",
      "session_capabilities",
    ]);
    expect(said[0]).toMatchObject({ kind: "fork", parentSessionId: PARENT, newSessionId: "thread-fork" });
    expect(said[2]).toMatchObject({ session_id: "thread-fork", model: "gpt-chosen" });
    expect(sentTo(launched, "thread/fork")).toHaveLength(1);
    expect(live().env.TUG_SESSION_ID).toBe("thread-fork");
    expect(records(journalOf("thread-fork")).map((r) => r.uuid)).toContain(PROMPT);
  });

  test("in place before any turn is a new thread, since there is nothing to carry", async () => {
    const { engine, launched, of } = await opened({}, forks);
    await engine.handleSessionCommand("fork");
    expect(sentTo(launched, "thread/fork")).toEqual([]);
    expect(of("session_segment")).toEqual([
      expect.objectContaining({ kind: "fork", parentSessionId: "thread-1", newSessionId: "thread-2" }),
    ]);
  });
});

describe("a session that cannot be replaced", () => {
  test("says so once, seats nothing, and has no more turns", async () => {
    const { engine, of } = await opened({}, ({ transport }, n) => {
      if (n > 2) transport.refuse.add("thread/start");
    });
    const rotation = engine.handleSessionCommand("new", STAGE);
    const prompt = engine.submitUserMessage(say("go"));
    await rotation;
    expect(of("error")).toEqual([expect.objectContaining({ message: expect.stringContaining("Codex could not be started") })]);
    expect(of("session_segment")).toEqual([]);
    expect(await prompt).toBe("exhausted");
  });

  test("one ended while it was being replaced starts nothing more", async () => {
    const { engine, launched, of } = await opened();
    const rotation = engine.handleSessionCommand("new", STAGE);
    const before = launched.length;
    await engine.shutdown();
    await rotation;
    expect(launched.length).toBe(before);
    expect(of("error")).toEqual([]);
    expect(of("session_segment")).toEqual([]);
  });
});
