/**
 * agent-restart.test.ts — a background agent restarted by `SendMessage`,
 * over the REAL probe capture (`claude` 2.1.335: flagless launch, finish,
 * `SendMessage` restart, progress, finish) and the agent's own two-run
 * transcript from the same probe.
 *
 * Pins three things: the `task_started` frame carries the wire's
 * `is_backgrounded` / `run_id` / `owned_by_subagent` / `parent_task_id`;
 * a restart answer is read from its `resumedAgentId` and nothing else;
 * and a restart's tailer streams only the second run's calls, under the
 * `SendMessage` call, while the first run's tailer reads none of them.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { appendFile, copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SessionManager,
  buildTaskStartedMessage,
  buildWakeStartedMessage,
  extractAgentResume,
  extractAsyncLaunch,
  readSubagentTranscripts,
} from "../session.ts";
import {
  type JsonlEntry,
  type SubagentTranscript,
  splitSubagentRuns,
  splitSubagentTranscriptsIntoRuns,
  translateJsonlSession,
} from "../replay.ts";
import { SubagentTailer } from "../subagent-tail.ts";
import type { OutboundMessage } from "../types.ts";

const FIXTURE_DIR = join(import.meta.dir, "fixtures", "agent-restart");
const AGENT_ID = "a0d7f29090112c6fc";
const AGENT_CALL = "toolu_019NTRsWa8hSYLzF5MUTRFS3";
const SEND_MESSAGE_CALL = "toolu_01BnLTDXVz4xWy9A2y8ApKou";
const FIRST_RUN_BASH = "toolu_01WAQvYjV8XLt5zVQLE8wc9b";
const SECOND_RUN_BASH = ["toolu_018Zv6hHsibdWYcm7CNhgxWm", "toolu_01QftERrmwkv6HepTwkJRFf6"];

/** The probe's wire lines, unwrapped from their `{t, line}` capture envelope. */
function wire(): Array<Record<string, unknown>> {
  return readFileSync(join(FIXTURE_DIR, "wire.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => (JSON.parse(l) as { line: Record<string, unknown> }).line);
}

function resumeAnswer(): Record<string, unknown> {
  const answer = wire().find(
    (e) =>
      (e.tool_use_result as Record<string, unknown> | undefined)?.resumedAgentId !==
      undefined,
  );
  if (answer === undefined) throw new Error("probe lost its restart answer");
  return answer;
}

/** The agent's transcript split at the second run's opening prompt. */
function transcriptRuns(): { first: string; second: string } {
  const lines = readFileSync(join(FIXTURE_DIR, `agent-${AGENT_ID}.jsonl`), "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  const boundary = lines.findIndex(
    (l, i) => i > 0 && typeof (JSON.parse(l) as { message?: { content?: unknown } }).message?.content === "string",
  );
  if (boundary <= 0) throw new Error("transcript lost its second run");
  return {
    first: lines.slice(0, boundary).join("\n") + "\n",
    second: lines.slice(boundary).join("\n") + "\n",
  };
}

/** The `tool_use` ids among a set of frames, and every parent they name. */
function callsOf(frames: OutboundMessage[]): { ids: string[]; parents: Set<unknown> } {
  const ids: string[] = [];
  const parents = new Set<unknown>();
  for (const f of frames as unknown as Array<Record<string, unknown>>) {
    if (f.parent_tool_use_id !== undefined) parents.add(f.parent_tool_use_id);
    if (f.type === "tool_use" && typeof f.tool_use_id === "string") ids.push(f.tool_use_id);
  }
  return { ids, parents };
}

const tempDirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "agent-restart-"));
  tempDirs.push(dir);
  return dir;
}
afterAll(async () => {
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true });
});

describe("buildTaskStartedMessage carries the run and background fields", () => {
  test("the restart's task_started says backgrounded, with a new run under the same task", () => {
    const started = wire().filter(
      (e) => e.subtype === "task_started" && e.task_id === AGENT_ID,
    );
    expect(started.length).toBe(2);
    const [launch, restart] = started.map((e) => buildTaskStartedMessage(e, "s")!);
    expect(launch.is_backgrounded).toBe(true);
    expect(launch.tool_use_id).toBe(AGENT_CALL);
    expect(restart.is_backgrounded).toBe(true);
    expect(restart.tool_use_id).toBe(SEND_MESSAGE_CALL);
    expect(typeof restart.run_id).toBe("string");
    expect(restart.run_id).not.toBe(launch.run_id);
    expect(launch.owned_by_subagent).toBeUndefined();
  });

  test("a subagent's own Bash task says so, and names the agent's task", () => {
    const own = wire().find(
      (e) => e.subtype === "task_started" && e.owned_by_subagent === true,
    )!;
    const frame = buildTaskStartedMessage(own, "s")!;
    expect(frame.owned_by_subagent).toBe(true);
    expect(frame.parent_task_id).toBe(AGENT_ID);
    expect(frame.is_backgrounded).toBe(false);
  });
});

describe("a subagent's own task wakes nothing", () => {
  const notes = () => wire().filter((e) => e.subtype === "task_notification");

  test("the notification for the agent's own Bash call opens no wake", () => {
    const owned = notes().filter((e) => e.owned_by_subagent === true);
    expect(owned.length).toBeGreaterThan(0);
    for (const e of owned) expect(buildWakeStartedMessage(e, "s")).toBeNull();
  });

  test("the agent's own finish still wakes the session, once per run", () => {
    const finishes = notes().filter((e) => e.task_id === AGENT_ID);
    expect(finishes).toHaveLength(2);
    for (const e of finishes) {
      expect(buildWakeStartedMessage(e, "s")?.wake_trigger.task_id).toBe(AGENT_ID);
    }
  });
});

describe("extractAgentResume", () => {
  test("reads the restart answer as the SendMessage call and the agent", () => {
    expect(extractAgentResume(resumeAnswer())).toEqual({
      parentToolUseId: SEND_MESSAGE_CALL,
      agentId: AGENT_ID,
    });
  });

  test("a SendMessage answer with no resumedAgentId starts nothing", () => {
    const answer = resumeAnswer();
    const { resumedAgentId: _r, ...rest } = answer.tool_use_result as Record<string, unknown>;
    expect(extractAgentResume({ ...answer, tool_use_result: rest })).toBeUndefined();
  });

  test("the launch echo is a launch, not a restart", () => {
    const echo = wire().find((e) => extractAsyncLaunch(e) !== undefined)!;
    expect(extractAgentResume(echo)).toBeUndefined();
  });
});

describe("a restarted run is tailed from where the first run ended", () => {
  test("the restart's tailer emits only the second run's calls, under the SendMessage call", async () => {
    const file = join(await tempDir(), `agent-${AGENT_ID}.jsonl`);
    const { first, second } = transcriptRuns();
    await writeFile(file, first);
    const startOffset = Buffer.byteLength(first);

    const firstFrames: OutboundMessage[] = [];
    const firstRun = new SubagentTailer({
      parentToolUseId: AGENT_CALL,
      agentId: AGENT_ID,
      outputFile: file,
      emit: (f) => firstFrames.push(f),
      nextSeq: () => 0,
    });
    await firstRun.poll();
    expect(callsOf(firstFrames).ids).toEqual([FIRST_RUN_BASH]);

    // The restart is answered: the first run is capped where the file
    // stood, and the second run's tailer begins there.
    firstRun.capAt(startOffset);
    const frames: OutboundMessage[] = [];
    const secondRun = new SubagentTailer({
      parentToolUseId: SEND_MESSAGE_CALL,
      toolName: "SendMessage",
      startOffset,
      agentId: AGENT_ID,
      outputFile: file,
      emit: (f) => frames.push(f),
      nextSeq: () => 0,
    });
    await appendFile(file, second);
    await secondRun.poll();
    await firstRun.poll();

    const { ids, parents } = callsOf(frames);
    expect(ids).toEqual(SECOND_RUN_BASH);
    expect([...parents]).toEqual([SEND_MESSAGE_CALL]);
    // The first run read nothing past its cap.
    expect(callsOf(firstFrames).ids).toEqual([FIRST_RUN_BASH]);

    // A rewind goes back to the run's start, never into the first run.
    secondRun.resetForReplay();
    const before = frames.length;
    await secondRun.poll();
    expect(callsOf(frames.slice(before)).ids).toEqual(SECOND_RUN_BASH);

    await secondRun.stop(true);
    const structured = frames.find(
      (f) => (f as { type: string }).type === "tool_use_structured",
    ) as unknown as Record<string, unknown>;
    expect(structured.tool_use_id).toBe(SEND_MESSAGE_CALL);
    expect(structured.tool_name).toBe("SendMessage");
    await firstRun.stop(false);
  });
});

describe("SessionManager starts a run's tailer on the restart answer", () => {
  interface Internals {
    handleClaudeLine(line: string): void;
    subagentTailers: Map<string, SubagentTailer>;
  }

  test("after the launch's run finishes, the answer opens a tailer at the file's end", async () => {
    const dir = await tempDir();
    const file = join(dir, `${AGENT_ID}.output`);
    const { first } = transcriptRuns();
    await writeFile(file, first);

    const manager = new SessionManager(
      dir,
      crypto.randomUUID(),
    ) as unknown as Internals;
    const echo = wire().find((e) => extractAsyncLaunch(e) !== undefined)!;
    const tur = echo.tool_use_result as Record<string, unknown>;
    manager.handleClaudeLine(
      JSON.stringify({ ...echo, tool_use_result: { ...tur, outputFile: file } }),
    );
    const launched = manager.subagentTailers.get(AGENT_ID)!;
    expect(launched.parentToolUseId).toBe(AGENT_CALL);
    await launched.stop(false);
    manager.subagentTailers.delete(AGENT_ID);

    manager.handleClaudeLine(JSON.stringify(resumeAnswer()));
    const restarted = manager.subagentTailers.get(AGENT_ID)!;
    expect(restarted).not.toBe(launched);
    expect(restarted.parentToolUseId).toBe(SEND_MESSAGE_CALL);
    expect(restarted.toolName).toBe("SendMessage");
    expect(restarted.outputFile).toBe(file);
    expect(restarted.startOffset).toBe(Buffer.byteLength(first));

    // A second delivery of the answer finds the run already tailed.
    manager.handleClaudeLine(JSON.stringify(resumeAnswer()));
    expect(manager.subagentTailers.get(AGENT_ID)).toBe(restarted);
    await restarted.stop(false);
    manager.subagentTailers.clear();
  });

  test("an agent no launch named here is found where the replay path finds it", async () => {
    const dir = await tempDir();
    const manager = new SessionManager(dir, crypto.randomUUID()) as unknown as Internals;
    manager.handleClaudeLine(JSON.stringify(resumeAnswer()));
    const restarted = manager.subagentTailers.get(AGENT_ID)!;
    expect(
      restarted.outputFile.endsWith(
        join(String(resumeAnswer().session_id), "subagents", `agent-${AGENT_ID}.jsonl`),
      ),
    ).toBe(true);
    expect(restarted.startOffset).toBe(0);
    await restarted.stop(false);
    manager.subagentTailers.clear();
  });
});

describe("replay splits a restarted agent's transcript into runs", () => {
  /** The probe's session replayed with its subagent transcript, as a resume reads them. */
  async function replay(): Promise<Array<Record<string, unknown>>> {
    const dir = await tempDir();
    for (const name of [`agent-${AGENT_ID}.jsonl`, `agent-${AGENT_ID}.meta.json`]) {
      await copyFile(join(FIXTURE_DIR, name), join(dir, name));
    }
    const subagents = await readSubagentTranscripts(dir);
    expect(subagents).toHaveLength(1);
    const jsonl = readFileSync(join(FIXTURE_DIR, "main.jsonl"), "utf8");
    const out: Array<Record<string, unknown>> = [];
    for await (const m of translateJsonlSession(
      { kind: "ok", jsonl, claudeSessionId: "2e47c06f", subagents },
      { disableYield: true },
    )) {
      out.push(m as unknown as Record<string, unknown>);
    }
    return out;
  }

  test("the transcript holds two runs, split at the coordinator message", async () => {
    const dir = await tempDir();
    for (const name of [`agent-${AGENT_ID}.jsonl`, `agent-${AGENT_ID}.meta.json`]) {
      await copyFile(join(FIXTURE_DIR, name), join(dir, name));
    }
    const [transcript] = await readSubagentTranscripts(dir);
    const runs = splitSubagentRuns(transcript.entries);
    expect(runs).toHaveLength(2);
    expect(runs[0][0].promptId).not.toBe(runs[1][0].promptId);
  });

  test("each run's calls land under the call that started it", async () => {
    const frames = await replay();
    const parentOf = new Map<string, unknown>();
    for (const f of frames) {
      if (f.type === "tool_use" && typeof f.tool_use_id === "string") {
        parentOf.set(f.tool_use_id, f.parent_tool_use_id);
      }
    }
    expect(parentOf.get(FIRST_RUN_BASH)).toBe(AGENT_CALL);
    for (const id of SECOND_RUN_BASH) expect(parentOf.get(id)).toBe(SEND_MESSAGE_CALL);
    // Each run's calls follow the call that started it.
    const order = frames
      .filter((f) => f.type === "tool_use")
      .map((f) => f.tool_use_id);
    expect(order.indexOf(FIRST_RUN_BASH)).toBeGreaterThan(order.indexOf(AGENT_CALL));
    expect(order.indexOf(SECOND_RUN_BASH[0])).toBeGreaterThan(order.indexOf(SEND_MESSAGE_CALL));
  });

  test("each call gets its own run's report, and the restart echo is dropped", async () => {
    const frames = await replay();
    const structured = (id: string) =>
      frames.filter((f) => f.type === "tool_use_structured" && f.tool_use_id === id);
    const [agent] = structured(AGENT_CALL);
    expect(structured(AGENT_CALL)).toHaveLength(1);
    expect(agent.tool_name).toBe("Agent");
    expect((agent.structured_result as Record<string, unknown>).totalToolUseCount).toBe(1);

    const sends = structured(SEND_MESSAGE_CALL);
    expect(sends).toHaveLength(1);
    expect(sends[0].tool_name).toBe("SendMessage");
    const result = sends[0].structured_result as Record<string, unknown>;
    expect(result.resumedAgentId).toBe(AGENT_ID);
    expect(result.totalToolUseCount).toBe(SECOND_RUN_BASH.length);
    expect(Array.isArray(result.content) && (result.content as unknown[]).length).toBeGreaterThan(0);
  });

  test("the deck's recorded replay frames are this translator's output", async () => {
    // `replay-frames.jsonl` feeds the deck's subagent-resume-replay test;
    // it must stay what the translator emits for this probe.
    const recorded = readFileSync(join(FIXTURE_DIR, "replay-frames.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as unknown);
    expect(JSON.parse(JSON.stringify(await replay()))).toEqual(recorded);
  });
});

/**
 * The run boundary is the coordinator's message, paired with a restart
 * answer by time — never a change of `promptId`. The entry shapes are the
 * recorded ones (liven drawing agents, `claude` 2.1.33x): an image the
 * agent reads leaves an `isMeta` string-content companion under a new
 * `promptId` mid-run; a second restart reuses the previous run's
 * `promptId`; and a message queued to a running agent is delivered as a
 * coordinator message with no restart answer behind it.
 */
describe("runs are split at restarts, not at prompt ids", () => {
  const AGENT = "ae6dec3a4579ff430";
  let n = 0;
  const entry = (fields: Record<string, unknown>): JsonlEntry =>
    ({ uuid: `u${n++}`, agentId: AGENT, isSidechain: true, ...fields }) as JsonlEntry;
  const prompt = (ts: string, promptId: string, text: string) =>
    entry({ type: "user", timestamp: ts, promptId, message: { role: "user", content: text } });
  const coordinator = (ts: string, promptId: string) =>
    entry({
      type: "user",
      timestamp: ts,
      promptId,
      isMeta: true,
      origin: { kind: "coordinator" },
      message: { role: "user", content: "The coordinator sent a message while you were working: go on" },
    });
  const image = (ts: string, promptId: string) =>
    entry({
      type: "user",
      timestamp: ts,
      promptId,
      isMeta: true,
      turnCompanion: true,
      message: { role: "user", content: "[Image: original 4000x2000, displayed at 2000x1000.]" },
    });
  const call = (ts: string, id: string) =>
    entry({
      type: "assistant",
      timestamp: ts,
      message: { role: "assistant", content: [{ type: "tool_use", id, name: "Read", input: {} }] },
    });
  const transcript = (entries: JsonlEntry[]): SubagentTranscript => ({
    meta: { toolUseId: "toolu_agent" },
    entries,
  });
  const restart = (toolUseId: string, ts: string) => ({ toolUseId, atMs: Date.parse(ts) });
  const owners = (runs: SubagentTranscript[]) =>
    new Map(
      runs.flatMap((r) =>
        r.entries
          .filter((e) => e.type === "assistant")
          .map((e) => [
            (e.message!.content as Array<{ id: string }>)[0].id,
            r.meta.toolUseId,
          ]),
      ),
    );

  test("an image companion mid-run is not a restart", () => {
    const runs = splitSubagentTranscriptsIntoRuns(
      [
        transcript([
          prompt("2026-12-04T18:12:39.597Z", "p1", "draw"),
          call("2026-12-04T18:13:00.000Z", "c1"),
          image("2026-12-04T18:13:01.000Z", "p-img"),
          call("2026-12-04T18:13:02.000Z", "c2"),
          coordinator("2026-12-04T18:41:41.186Z", "p2"),
          call("2026-12-04T18:41:45.000Z", "c3"),
        ]),
      ],
      new Map([[AGENT, [restart("toolu_send", "2026-12-04T18:41:41.188Z")]]]),
    );
    const owner = owners(runs);
    expect(owner.get("c1")).toBe("toolu_agent");
    expect(owner.get("c2")).toBe("toolu_agent");
    expect(owner.get("c3")).toBe("toolu_send");
  });

  test("a second restart that reuses the run's prompt id is still its own run", () => {
    const runs = splitSubagentTranscriptsIntoRuns(
      [
        transcript([
          prompt("2026-12-04T18:12:39.597Z", "p1", "draw"),
          call("2026-12-04T18:13:00.000Z", "c1"),
          coordinator("2026-12-04T18:41:41.186Z", "p2"),
          call("2026-12-04T18:41:45.000Z", "c2"),
          coordinator("2026-12-04T19:00:33.522Z", "p2"),
          call("2026-12-04T19:00:40.000Z", "c3"),
        ]),
      ],
      new Map([
        [
          AGENT,
          [
            restart("toolu_send1", "2026-12-04T18:41:41.188Z"),
            restart("toolu_send2", "2026-12-04T19:00:33.526Z"),
          ],
        ],
      ]),
    );
    const owner = owners(runs);
    expect(owner.get("c1")).toBe("toolu_agent");
    expect(owner.get("c2")).toBe("toolu_send1");
    expect(owner.get("c3")).toBe("toolu_send2");
  });

  test("a message queued to a running agent stays in its run and takes no restart", () => {
    const runs = splitSubagentTranscriptsIntoRuns(
      [
        transcript([
          prompt("2026-11-14T14:27:29.700Z", "p1", "split"),
          call("2026-11-14T14:27:30.000Z", "c1"),
          coordinator("2026-11-14T14:27:34.267Z", "p1"),
          call("2026-11-14T14:27:35.000Z", "c2"),
          coordinator("2026-11-14T15:00:00.002Z", "p3"),
          call("2026-11-14T15:00:05.000Z", "c3"),
        ]),
      ],
      new Map([[AGENT, [restart("toolu_send", "2026-11-14T15:00:00.000Z")]]]),
    );
    const owner = owners(runs);
    expect(owner.get("c1")).toBe("toolu_agent");
    expect(owner.get("c2")).toBe("toolu_agent");
    expect(owner.get("c3")).toBe("toolu_send");
  });
});
