/**
 * A background agent launched without the flag, finished, restarted by
 * `SendMessage` and finished again — through the REAL `CodeSessionStore`.
 *
 * Every frame is built from the raw probe capture of `claude` 2.1.335
 * (`tugcode/src/__tests__/fixtures/agent-restart/wire.jsonl`): the tool
 * calls, their results, and the `task_started` / `task_updated` /
 * `task_progress` / `background_tasks_changed` events, wrapped as tugcode
 * forwards them. The JOBS ledger must hold one row per run: the restart
 * adds a running row under the `SendMessage` call beside the first run's
 * finished row, and its finish ends only that row.
 */

import { beforeAll, describe, expect, it } from "bun:test";

import { CodeSessionStore } from "@/lib/code-session-store";
import { ConnectionLifecycle } from "@/lib/connection-lifecycle";
import type { TugConnection } from "@/connection";
import { TestFrameChannel } from "@/lib/code-session-store/testing/mock-feed-store";
import { FeedId } from "@/protocol";
import {
  composeAgentTranscriptData,
  mergeChildToolCalls,
  narrowAgentStructured,
} from "@/components/tugways/cards/blocks/task-tool-block";
import { sendMessageHasRun } from "@/components/tugways/cards/blocks/send-message-tool-block";
import { collapseDefaultForMessage } from "@/components/tugways/cards/blocks/tool-collapse-defaults";

const TUG = "tug-agent-restart";
const IPC_VERSION = 2;
const AGENT_ID = "a0d7f29090112c6fc";
const AGENT_CALL = "toolu_019NTRsWa8hSYLzF5MUTRFS3";
const SEND_MESSAGE_CALL = "toolu_01BnLTDXVz4xWy9A2y8ApKou";

type Raw = Record<string, unknown>;
let events: Raw[] = [];
/** The agent's own transcript, both runs, as the tailer reads it. */
let agentLines: Raw[] = [];

beforeAll(async () => {
  const path = new URL(
    "../../../tugcode/src/__tests__/fixtures/agent-restart/wire.jsonl",
    import.meta.url,
  ).pathname;
  events = (await Bun.file(path).text())
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => (JSON.parse(l) as { line: Raw }).line);
  const agentPath = new URL(
    `../../../tugcode/src/__tests__/fixtures/agent-restart/agent-${AGENT_ID}.jsonl`,
    import.meta.url,
  ).pathname;
  agentLines = (await Bun.file(agentPath).text())
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as Raw);
});

// -----------------------------------------------------------------------------
// Frames, as tugcode forwards each raw event
// -----------------------------------------------------------------------------

function system(subtype: string, pred: (e: Raw) => boolean = () => true): Raw[] {
  return events.filter((e) => e.type === "system" && e.subtype === subtype && pred(e));
}

function toolCall(id: string): { name: string; input: Raw } {
  for (const e of events) {
    if (e.type !== "assistant") continue;
    const content = (e.message as Raw).content as Raw[];
    for (const block of content) {
      if (block.type === "tool_use" && block.id === id) {
        return { name: String(block.name), input: block.input as Raw };
      }
    }
  }
  throw new Error(`probe lost the call ${id}`);
}

function toolResultText(id: string): string {
  for (const e of events) {
    if (e.type !== "user") continue;
    const content = (e.message as Raw).content;
    if (!Array.isArray(content)) continue;
    for (const block of content as Raw[]) {
      if (block.type === "tool_result" && block.tool_use_id === id) {
        return Array.isArray(block.content)
          ? (block.content as Raw[]).map((b) => String(b.text ?? "")).join("")
          : String(block.content ?? "");
      }
    }
  }
  throw new Error(`probe lost the result of ${id}`);
}

function startedFrame(raw: Raw): Raw {
  const keep = [
    "task_id",
    "tool_use_id",
    "description",
    "task_type",
    "subagent_type",
    "is_backgrounded",
    "run_id",
    "owned_by_subagent",
    "parent_task_id",
  ];
  const out: Raw = { type: "task_started", session_id: "c", ipc_version: IPC_VERSION };
  for (const k of keep) if (raw[k] !== undefined) out[k] = raw[k];
  return out;
}

function updatedFrame(raw: Raw): Raw {
  const patch = raw.patch as Raw;
  return {
    type: "task_updated",
    session_id: "c",
    task_id: raw.task_id,
    status: patch.status,
    ...(typeof patch.end_time === "number" ? { end_time: patch.end_time } : {}),
    ipc_version: IPC_VERSION,
  };
}

function progressFrame(raw: Raw): Raw {
  return {
    type: "task_progress",
    session_id: "c",
    task_id: raw.task_id,
    tool_use_id: raw.tool_use_id,
    description: raw.description ?? "",
    ...(typeof raw.last_tool_name === "string" ? { last_tool_name: raw.last_tool_name } : {}),
    ipc_version: IPC_VERSION,
  };
}

function rosterFrame(raw: Raw): Raw {
  const { type: _t, subtype: _s, ...payload } = raw;
  return { type: "background_tasks_changed", session_id: "c", payload, ipc_version: IPC_VERSION };
}

// -----------------------------------------------------------------------------
// Store helpers
// -----------------------------------------------------------------------------

function makeStore(): { store: CodeSessionStore; conn: TestFrameChannel } {
  const conn = new TestFrameChannel();
  const store = new CodeSessionStore({
    conn: conn as unknown as TugConnection,
    lifecycle: new ConnectionLifecycle(),
    tugSessionId: TUG,
    sessionMode: "new",
  });
  return { store, conn };
}

function emit(conn: TestFrameChannel, frame: Raw): void {
  conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...frame, tug_session_id: TUG });
}

/** Open a turn and its call, as the store sees a live tool_use. */
function openCall(store: CodeSessionStore, conn: TestFrameChannel, msgId: string, id: string): void {
  const call = toolCall(id);
  store.send(`turn ${msgId}`, []);
  emit(conn, {
    type: "content_block_start",
    msg_id: msgId,
    block_index: 0,
    kind: "tool_use",
    tool_use_id: id,
    tool_name: call.name,
    ipc_version: IPC_VERSION,
  });
  emit(conn, {
    type: "tool_use",
    seq: 0,
    msg_id: msgId,
    tool_use_id: id,
    tool_name: call.name,
    input: call.input,
    ipc_version: IPC_VERSION,
  });
}

function answerCall(conn: TestFrameChannel, id: string): void {
  emit(conn, {
    type: "tool_result",
    is_error: false,
    tool_use_id: id,
    output: toolResultText(id),
    ipc_version: IPC_VERSION,
  });
}

function completeTurn(conn: TestFrameChannel, msgId: string): void {
  emit(conn, { type: "turn_complete", seq: 0, msg_id: msgId, result: "success", ipc_version: IPC_VERSION });
}

const rosters = (): Raw[] =>
  system("background_tasks_changed", (e) => Array.isArray(e.tasks) && (e.tasks as Raw[]).length > 0);
const agentStarts = (): Raw[] => system("task_started", (e) => e.task_id === AGENT_ID);
const agentFinishes = (): Raw[] => system("task_updated", (e) => e.task_id === AGENT_ID);
const agentTicks = (call: string): Raw[] =>
  system("task_progress", (e) => e.task_id === AGENT_ID && e.tool_use_id === call);

/** The first run, in the probe's order: launch with no flag, finish. */
function firstRun(store: CodeSessionStore, conn: TestFrameChannel): void {
  openCall(store, conn, "m1", AGENT_CALL);
  emit(conn, rosterFrame(rosters()[0]));
  emit(conn, startedFrame(agentStarts()[0]));
  answerCall(conn, AGENT_CALL);
  completeTurn(conn, "m1");
  emit(conn, updatedFrame(agentFinishes()[0]));
}

/**
 * The second run's calls, as the restart's tailer streams them: each
 * `tool_use` in the agent's transcript after the run's opening prompt
 * (the string-content `user` entry), with its result.
 */
function secondRunCalls(): { id: string; name: string; input: Raw; output: string }[] {
  const boundary = agentLines.findIndex(
    (l, i) => i > 0 && typeof (l.message as Raw | undefined)?.content === "string",
  );
  const run = agentLines.slice(boundary);
  const outputs = new Map<string, string>();
  for (const l of run) {
    const content = (l.message as Raw).content;
    if (!Array.isArray(content)) continue;
    for (const b of content as Raw[]) {
      if (b.type !== "tool_result") continue;
      outputs.set(
        String(b.tool_use_id),
        Array.isArray(b.content)
          ? (b.content as Raw[]).map((c) => String(c.text ?? "")).join("")
          : String(b.content ?? ""),
      );
    }
  }
  const calls: { id: string; name: string; input: Raw; output: string }[] = [];
  for (const l of run) {
    if (l.type !== "assistant") continue;
    for (const b of (l.message as Raw).content as Raw[]) {
      if (b.type !== "tool_use") continue;
      const id = String(b.id);
      calls.push({ id, name: String(b.name), input: b.input as Raw, output: outputs.get(id) ?? "" });
    }
  }
  return calls;
}

/** The restart answer's own structured echo, as tugcode forwards it. */
function restartEcho(): Raw {
  const answer = events.find(
    (e) => (e.tool_use_result as Raw | undefined)?.resumedAgentId !== undefined,
  )!;
  return {
    type: "tool_use_structured",
    tool_use_id: SEND_MESSAGE_CALL,
    tool_name: "SendMessage",
    structured_result: answer.tool_use_result,
    ipc_version: IPC_VERSION,
  };
}

// -----------------------------------------------------------------------------
// Scenarios
// -----------------------------------------------------------------------------

describe("agent restart through the real store", () => {
  it("the probe carries a flagless launch and a SendMessage restart of the same task", () => {
    expect(toolCall(AGENT_CALL).input.run_in_background).toBeUndefined();
    expect(toolCall(SEND_MESSAGE_CALL).name).toBe("SendMessage");
    const [launch, restart] = agentStarts();
    expect(launch.is_backgrounded).toBe(true);
    expect(restart.is_backgrounded).toBe(true);
    expect(restart.tool_use_id).toBe(SEND_MESSAGE_CALL);
  });

  it("a launch gives one running row, and its finish completes it", () => {
    const { store, conn } = makeStore();
    openCall(store, conn, "m1", AGENT_CALL);
    emit(conn, rosterFrame(rosters()[0]));
    emit(conn, startedFrame(agentStarts()[0]));
    let jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ jobId: AGENT_ID, toolUseId: AGENT_CALL, kind: "agent", status: "running" });
    expect(jobs[0].fromRoster).toBeUndefined();

    answerCall(conn, AGENT_CALL);
    completeTurn(conn, "m1");
    emit(conn, updatedFrame(agentFinishes()[0]));
    jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("completed");
  });

  it("a restart adds a running row under the SendMessage call, and its finish ends only that row", () => {
    const { store, conn } = makeStore();
    firstRun(store, conn);
    const firstEnded = store.getSnapshot().jobs[0].endedAtMs;

    openCall(store, conn, "m2", SEND_MESSAGE_CALL);
    emit(conn, rosterFrame(rosters()[1]));
    emit(conn, startedFrame(agentStarts()[1]));
    answerCall(conn, SEND_MESSAGE_CALL);
    // The in-turn tick lands on the restarted run's row.
    emit(conn, progressFrame(agentTicks(SEND_MESSAGE_CALL)[0]));

    let jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ toolUseId: AGENT_CALL, status: "completed", endedAtMs: firstEnded });
    expect(jobs[1]).toMatchObject({
      jobId: AGENT_ID,
      toolUseId: SEND_MESSAGE_CALL,
      kind: "agent",
      status: "running",
    });
    expect(jobs[1].progress).toBeDefined();
    expect(jobs[0].progress).toBeUndefined();

    completeTurn(conn, "m2");
    emit(conn, updatedFrame(agentFinishes()[1]));
    jobs = store.getSnapshot().jobs;
    expect(jobs.map((j) => j.status)).toEqual(["completed", "completed"]);
    expect(jobs[0].endedAtMs).toBe(firstEnded);
  });

  it("with no earlier row, the restart's task_started opens its row inside the turn", () => {
    const { store, conn } = makeStore();
    openCall(store, conn, "m2", SEND_MESSAGE_CALL);
    emit(conn, startedFrame(agentStarts()[1]));
    const jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ toolUseId: SEND_MESSAGE_CALL, status: "running" });
  });

  it("a subagent's own Bash task opens no row", () => {
    const { store, conn } = makeStore();
    openCall(store, conn, "m1", AGENT_CALL);
    const own = system("task_started", (e) => e.owned_by_subagent === true)[0];
    emit(conn, startedFrame(own));
    expect(store.getSnapshot().jobs).toHaveLength(0);
  });

  it("a roster naming a task no row holds opens it, and an empty roster closes nothing", () => {
    const { store, conn } = makeStore();
    emit(conn, rosterFrame(rosters()[0]));
    let jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ jobId: AGENT_ID, kind: "agent", status: "running", fromRoster: true });

    const empty = system("background_tasks_changed", (e) => (e.tasks as Raw[]).length === 0)[0];
    emit(conn, rosterFrame(empty));
    expect(store.getSnapshot().jobs).toHaveLength(1);

    // Its task_started confirms the row and gives it its call.
    openCall(store, conn, "m1", AGENT_CALL);
    emit(conn, startedFrame(agentStarts()[0]));
    jobs = store.getSnapshot().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].toolUseId).toBe(AGENT_CALL);
    expect(jobs[0].fromRoster).toBeUndefined();
  });
});

describe("the SendMessage block draws the run it restarted", () => {
  /** The SendMessage call as the transcript holds it. */
  function sendMessageCall(store: CodeSessionStore) {
    for (const turn of store.getSnapshot().transcript) {
      for (const m of turn.messages) {
        if (m.kind === "tool_use" && m.toolUseId === SEND_MESSAGE_CALL) return m;
      }
    }
    throw new Error("the SendMessage call is not in the transcript");
  }

  /** The block's composition, as `useAgentRun` reads the store. */
  function blockRun(store: CodeSessionStore) {
    const job = store.getSnapshot().jobs.find((j) => j.toolUseId === SEND_MESSAGE_CALL);
    const call = sendMessageCall(store);
    const structured = narrowAgentStructured(job?.agentStructuredResult ?? call.structuredResult);
    const data = composeAgentTranscriptData({}, structured, mergeChildToolCalls(undefined, job?.childCalls));
    return { job, data, call };
  }

  it("streams the run's calls onto its row, then its report, while the echo stays on the call", () => {
    const { store, conn } = makeStore();
    firstRun(store, conn);
    openCall(store, conn, "m2", SEND_MESSAGE_CALL);
    emit(conn, rosterFrame(rosters()[1]));
    emit(conn, startedFrame(agentStarts()[1]));
    emit(conn, restartEcho());
    answerCall(conn, SEND_MESSAGE_CALL);
    completeTurn(conn, "m2");

    // The restart echo is the call's, not the run's report.
    let { job, data, call } = blockRun(store);
    expect((call.structuredResult as Raw).resumedAgentId).toBe(AGENT_ID);
    expect(job?.agentStructuredResult).toBeUndefined();
    expect(sendMessageHasRun(job, data)).toBe(true);
    expect(collapseDefaultForMessage(call)).toBe(false);

    // The run's calls arrive inter-turn, parent-linked to the SendMessage call.
    const calls = secondRunCalls();
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      emit(conn, {
        type: "tool_use",
        seq: 0,
        msg_id: `m-run-${c.id}`,
        tool_use_id: c.id,
        tool_name: c.name,
        input: c.input,
        parent_tool_use_id: SEND_MESSAGE_CALL,
        ipc_version: IPC_VERSION,
      });
      emit(conn, { type: "tool_result", is_error: false, tool_use_id: c.id, output: c.output, ipc_version: IPC_VERSION });
    }
    ({ job, data } = blockRun(store));
    expect(job?.status).toBe("running");
    expect(data?.entries.map((e) => (e.kind === "tool_use" ? e.toolCall.toolUseId : "text"))).toEqual(
      calls.map((c) => c.id),
    );
    // The first run's row holds none of them.
    const first = store.getSnapshot().jobs.find((j) => j.toolUseId === AGENT_CALL);
    expect(first?.childCalls ?? []).toHaveLength(0);

    // The run's report, as the tailer composes it at the end.
    emit(conn, {
      type: "tool_use_structured",
      tool_use_id: SEND_MESSAGE_CALL,
      tool_name: "SendMessage",
      structured_result: {
        status: "completed",
        content: [{ type: "text", text: "second run done" }],
        totalToolUseCount: calls.length,
      },
      ipc_version: IPC_VERSION,
    });
    emit(conn, updatedFrame(agentFinishes()[1]));
    ({ job, data } = blockRun(store));
    expect(job?.status).toBe("completed");
    expect(data?.entries[data.entries.length - 1]).toEqual({ kind: "text", text: "second run done" });
  });

  it("a SendMessage that restarts nothing has no run and stays collapsed", () => {
    const { store, conn } = makeStore();
    openCall(store, conn, "m2", SEND_MESSAGE_CALL);
    emit(conn, { type: "tool_result", is_error: false, tool_use_id: SEND_MESSAGE_CALL, output: "Message sent", ipc_version: IPC_VERSION });
    completeTurn(conn, "m2");
    const { job, data, call } = blockRun(store);
    expect(job).toBeUndefined();
    expect(sendMessageHasRun(job, data)).toBe(false);
    expect(collapseDefaultForMessage(call)).toBe(true);
  });
});
