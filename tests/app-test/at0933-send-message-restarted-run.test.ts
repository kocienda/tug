/**
 * at0933-send-message-restarted-run.test.ts — a `SendMessage` that
 * restarts a finished background agent draws the restarted run in its own
 * block, and JOBS lists the run as running while it works.
 *
 * Every frame comes from one recorded probe of `claude` 2.1.335
 * (`tugcode/src/__tests__/fixtures/agent-restart/`): a flagless `Agent`
 * launch that finishes, then a `SendMessage` to the same agent, whose
 * `task_started` keeps the task id and names the `SendMessage` call, and
 * whose answer carries `resumedAgentId`. The second run's calls are read
 * from the agent's own transcript in the same probe, after the run's
 * opening prompt, and arrive parent-linked to the `SendMessage` call, the
 * way tugcode's restart tailer streams them.
 *
 * Asserted: once the restart starts, JOBS holds two rows for the one task,
 * the launch's completed and the restart's running; the `SendMessage`
 * block, collapsed when it mounted, opens on its run and draws the run's
 * calls inside it as they arrive, and none of them under the `Agent`
 * block; the header carries the run's call count; and at the run's end
 * the block shows its final report and the row reads completed.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/send-message-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/task-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/tool-collapse-defaults.ts
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const FEED_CODE_OUTPUT = 0x40;

const SID = "at0933-A";
const AGENT_ID = "a0d7f29090112c6fc";
const AGENT_CALL = "toolu_019NTRsWa8hSYLzF5MUTRFS3";
const SEND_MESSAGE_CALL = "toolu_01BnLTDXVz4xWy9A2y8ApKou";
const REPORT = "the restarted run is done";

const FIXTURE_DIR = join(import.meta.dir, "..", "..", "tugcode", "src", "__tests__", "fixtures", "agent-restart");
const SEND_BLOCK = `[data-slot="send-message-tool-block"][data-tool-use-id="${SEND_MESSAGE_CALL}"]`;
const AGENT_BLOCK = `[data-slot="task-tool-block"][data-tool-use-id="${AGENT_CALL}"]`;
const SEND_SUMMARY = `${SEND_BLOCK} [data-slot="tool-call-header-summary"]`;
const JOBS_CELL = '[data-slot="tug-status-cell"][data-priority="jobs"]';
const JOB_ROW = '[data-slot="session-jobs-popover-row"]';

type Raw = Record<string, unknown>;

const wire: Raw[] = readFileSync(join(FIXTURE_DIR, "wire.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.length > 0)
  .map((l) => (JSON.parse(l) as { line: Raw }).line);
const agentLines: Raw[] = readFileSync(join(FIXTURE_DIR, `agent-${AGENT_ID}.jsonl`), "utf8")
  .split("\n")
  .filter((l) => l.length > 0)
  .map((l) => JSON.parse(l) as Raw);

function system(subtype: string, pred: (e: Raw) => boolean = () => true): Raw[] {
  return wire.filter((e) => e.type === "system" && e.subtype === subtype && pred(e));
}

function callInput(id: string): Raw {
  for (const e of wire) {
    if (e.type !== "assistant") continue;
    for (const b of (e.message as Raw).content as Raw[]) {
      if (b.type === "tool_use" && b.id === id) return b.input as Raw;
    }
  }
  throw new Error(`probe lost the call ${id}`);
}

function answerOf(id: string): { text: string; structured: unknown } {
  for (const e of wire) {
    if (e.type !== "user") continue;
    const content = (e.message as Raw).content;
    if (!Array.isArray(content)) continue;
    for (const b of content as Raw[]) {
      if (b.type === "tool_result" && b.tool_use_id === id) {
        const text = Array.isArray(b.content)
          ? (b.content as Raw[]).map((c) => String(c.text ?? "")).join("")
          : String(b.content ?? "");
        return { text, structured: e.tool_use_result };
      }
    }
  }
  throw new Error(`probe lost the answer to ${id}`);
}

/** The second run's calls, after the run's opening prompt, with their results. */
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
      if (b.type === "tool_use") {
        calls.push({ id: String(b.id), name: String(b.name), input: b.input as Raw, output: outputs.get(String(b.id)) ?? "" });
      }
    }
  }
  return calls;
}

function startedFrame(raw: Raw): Raw {
  const out: Raw = { type: "task_started" };
  for (const k of ["session_id", "task_id", "tool_use_id", "description", "task_type", "subagent_type", "is_backgrounded", "run_id"]) {
    if (raw[k] !== undefined) out[k] = raw[k];
  }
  return out;
}

function finishedFrame(raw: Raw): Raw {
  const patch = raw.patch as Raw;
  return { type: "task_updated", session_id: raw.session_id, task_id: raw.task_id, status: patch.status, end_time: Date.now() };
}

function frame(app: App, decoded: Raw): Promise<unknown> {
  return app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });
}

function count(card: BodyApp, selector: string): Promise<number> {
  return card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

function rowStatuses(card: BodyApp): Promise<string[]> {
  return card.evalJS<string[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(JOB_ROW)})).map((r) => r.getAttribute("data-status") || "")`,
  );
}

/** One tool call of the parent turn: its `tool_use` and its answer. */
async function parentCall(app: App, msg: string, id: string, name: string): Promise<void> {
  await frame(app, { type: "tool_use", msg_id: msg, tool_use_id: id, tool_name: name, input: callInput(id), seq: 1 });
}

describe.skipIf(!SHOULD_RUN)("AT0933: a SendMessage that restarts an agent draws its run", () => {
  test(
    "the restarted run's calls and report land in the SendMessage block, and JOBS lists it running",
    async () => {
      const starts = system("task_started", (e) => e.task_id === AGENT_ID);
      const finishes = system("task_updated", (e) => e.task_id === AGENT_ID);
      const calls = secondRunCalls();
      expect(starts.length).toBe(2);
      expect(finishes.length).toBe(2);
      expect(calls.length).toBeGreaterThan(0);

      const app = await launchTugApp({ testName: "at0933-restarted-run" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 800 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");

        // ── The first run: a flagless launch that finishes ───────────────
        await app.driveSession("A", { op: "send", text: "launch the agent" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await parentCall(app, `${SID}-m1`, AGENT_CALL, "Agent");
        await frame(app, startedFrame(starts[0]));
        const launch = answerOf(AGENT_CALL);
        await frame(app, { type: "tool_result", tool_use_id: AGENT_CALL, is_error: false, output: launch.text });
        await frame(app, { type: "turn_complete", msg_id: `${SID}-m1`, result: "success", seq: 2 });
        await frame(app, finishedFrame(finishes[0]));

        // ── The restart ──────────────────────────────────────────────────
        await app.driveSession("A", { op: "send", text: "send it another message" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u2` });
        await parentCall(app, `${SID}-m2`, SEND_MESSAGE_CALL, "SendMessage");
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SEND_BLOCK)})`, {
          timeoutMs: 10_000,
        });
        await frame(app, startedFrame(starts[1]));
        const restart = answerOf(SEND_MESSAGE_CALL);
        await frame(app, {
          type: "tool_use_structured",
          tool_use_id: SEND_MESSAGE_CALL,
          tool_name: "SendMessage",
          structured_result: restart.structured,
        });
        await frame(app, { type: "tool_result", tool_use_id: SEND_MESSAGE_CALL, is_error: false, output: restart.text });
        await frame(app, { type: "turn_complete", msg_id: `${SID}-m2`, result: "success", seq: 3 });

        // JOBS: the launch's row completed, the restart's running.
        await card.evalJS<boolean>(
          `(function () { const c = document.querySelector(${JSON.stringify(JOBS_CELL)}); if (c === null) return false; c.click(); return true; })()`,
        );
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(JOB_ROW)}).length === 2`,
          { timeoutMs: 10_000 },
        );
        expect((await rowStatuses(card)).sort(), "one row per run").toEqual(["completed", "running"]);

        // ── The run's calls stream in under the SendMessage call ─────────
        for (const c of calls) {
          await frame(app, {
            type: "tool_use",
            msg_id: `${SID}-run-${c.id}`,
            tool_use_id: c.id,
            tool_name: c.name,
            input: c.input,
            parent_tool_use_id: SEND_MESSAGE_CALL,
            seq: 1,
          });
          await frame(app, { type: "tool_result", tool_use_id: c.id, is_error: false, output: c.output });
        }
        const inSend = calls.map((c) => `${SEND_BLOCK} [data-tool-use-id="${c.id}"]`).join(", ");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(inSend)}).length === ${calls.length}`,
          { timeoutMs: 10_000 },
        );
        const inAgent = calls.map((c) => `${AGENT_BLOCK} [data-tool-use-id="${c.id}"]`).join(", ");
        expect(await count(card, inAgent), "the launch's block holds none of the second run").toBe(0);
        const summary = await card.evalJS<string>(
          `(document.querySelector(${JSON.stringify(SEND_SUMMARY)}) || { textContent: "" }).textContent`,
        );
        expect(summary, "the header counts the run's calls").toContain(String(calls.length));
        expect((await rowStatuses(card)).sort(), "the run is still running").toEqual(["completed", "running"]);

        // ── The run ends with its report ─────────────────────────────────
        await frame(app, {
          type: "tool_use_structured",
          tool_use_id: SEND_MESSAGE_CALL,
          tool_name: "SendMessage",
          structured_result: {
            status: "completed",
            content: [{ type: "text", text: REPORT }],
            totalToolUseCount: calls.length,
          },
        });
        await frame(app, finishedFrame(finishes[1]));
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(SEND_BLOCK)}) || { textContent: "" }).textContent.includes(${JSON.stringify(REPORT)})`,
          { timeoutMs: 10_000 },
        );
        await card.waitForCondition<boolean>(
          `Array.from(document.querySelectorAll(${JSON.stringify(JOB_ROW)})).every((r) => r.getAttribute("data-status") === "completed")`,
          { timeoutMs: 10_000 },
        );
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
