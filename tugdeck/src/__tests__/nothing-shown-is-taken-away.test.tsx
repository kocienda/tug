/**
 * Recorded turns of both engines, replayed frame by frame through the real
 * session store and the real tool blocks: what a block shows while its call
 * runs is still there when the call, and then the turn, has ended ([L44]).
 *
 * The Claude frames are every probe of the newest golden capture that makes a
 * tool call. The Codex frames are the probes of the newest app-server capture
 * that {@link CODEX_PROBES} names, put through the mapping tugcode uses.
 * Neither recording holds a report, because the server adds those to an
 * engine's frames, so in the recordings {@link REPORTING} names, the shapes a
 * command can report are posted between the Bash call's start and its result.
 *
 * Every turn is replayed twice: with its blocks as they mount, and with every
 * block opened, where a call's output stands in the block. After each frame
 * the blocks are read for the parts around their bodies, by `data-slot`; for
 * each row of a report, which must be the same element with the same cells; and
 * for the lines in an open body. A part may change its words and its colour
 * where it stands, and may be added. Heights are not read here, since jsdom
 * lays nothing out: `at1028` reads those in the app.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "./jsdom-deck";
import type { TugConnection } from "@/connection";
import type { ToolUseMessage } from "@/lib/code-session-store";
import {
  FIXTURE_IDS,
  listGoldenProbes,
  listGoldenVersions,
  loadGoldenProbe,
} from "@/lib/code-session-store/testing/golden-catalog";
import { initSync } from "../../crates/tugmark-wasm/pkg/tugmark_wasm.js";

const substrate = installJsdom();

beforeAll(() => {
  initSync({ module: readFileSync(join(import.meta.dir, "../../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm")) });
});
afterAll(() => substrate.restore());

const TUG = "tug-nothing-taken-away";

type Frame = Record<string, unknown> & { type: string };

/** Frames of prose and accounts, which touch no tool block. */
const PROSE = new Set(["assistant_text", "thinking_text", "streaming_usage", "cost_update", "rate_limit_event"]);

interface Recording {
  name: string;
  frames: Frame[];
}

/** What the engine answers a call it runs in the background with, whose words the capture redacted. */
function backgroundSentence(result: Record<string, unknown>): string {
  const [id, path] = [FIXTURE_IDS.TASK_ID, String(result.backgroundOutputPath)];
  return result.timedOutAfterMs === undefined
    ? `Command running in background with ID: ${id}. Output is being written to: ${path}. You will be notified when it completes.`
    : `${String(result.stdout)}\nCommand did not complete within its 3s timeout and was moved to the background (ID: ${id}). Output is being written to: ${path}. You will be notified when it completes.`;
}

/** Put back the redacted sentence that makes a call a job. */
function restoreJobs(frames: Frame[]): Frame[] {
  return frames.map((frame, i) => {
    const structured = frames[i + 1]?.structured_result as Record<string, unknown> | undefined;
    return frame.type === "tool_result" && structured?.backgroundTaskId !== undefined
      ? { ...frame, output: backgroundSentence(structured) }
      : frame;
  });
}

// ---------------------------------------------------------------------------
// The recordings
// ---------------------------------------------------------------------------

function claudeRecordings(): Recording[] {
  const captures = listGoldenVersions().filter((v) => /^v\d+\.\d+\.\d+$/.test(v));
  const newest = captures.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0]!;
  return listGoldenProbes(newest)
    .map((probe) => ({ name: `claude ${probe}`, frames: restoreJobs([...loadGoldenProbe(newest, probe).events] as Frame[]) }))
    .filter((r) => r.frames.some((f) => f.type === "tool_use"));
}

/** One probe of each kind: most of the capture is one short turn again under other permissions. */
const CODEX_PROBES = ["turn-shell-and-patch", "stream-output", "open-untrusted", "hook-decisions", "sub-agents"];

// Named by variables, so the deck's type check does not take in tugcode's sources.
const CODEX_FIXTURE = "../../../tugcode/src/__tests__/codex-fixture";
const CODEX_MAPPING = "../../../tugcode/src/codex/mapping";

async function codexRecordings(): Promise<Recording[]> {
  const { recordedNotifications } = (await import(CODEX_FIXTURE)) as {
    recordedNotifications(probe: string): Array<{ method: string; params: unknown }>;
  };
  const { CodexMapper } = (await import(CODEX_MAPPING)) as {
    CodexMapper: new () => { notification(method: string, params: unknown): Frame[] };
  };
  return CODEX_PROBES.map((probe) => {
    const mapper = new CodexMapper();
    return {
      name: `codex ${probe}`,
      frames: recordedNotifications(probe).flatMap((n) => mapper.notification(n.method, n.params)),
    };
  });
}

/** The recordings whose command reports: a plain call of each engine, and the two ways a call becomes a job. */
const REPORTING = [
  "claude test-09-bash-auto-approved",
  "claude test-41-bg-bash-clean",
  "claude test-48-bash-timeout-move",
  "codex stream-output",
];

/** What a command can say of itself while it runs, in every shape it has. */
function reports(toolUseId: string): Frame[] {
  let seq = 0;
  const post = (run: string, rest: Record<string, unknown>): Frame => ({
    type: "report",
    tool_use_id: toolUseId,
    run_id: `${toolUseId}-${run}`,
    seq: (seq += 1),
    ...rest,
  });
  const files = (statuses: string[], rest: Record<string, unknown> = {}): Frame =>
    post("files", {
      label: "checks",
      text: "checking",
      done: statuses.filter((s) => s !== "running" && s !== "pending").length,
      total: statuses.length,
      failures: statuses.filter((s) => s === "fail").length,
      unit: "file",
      nests: true,
      units: statuses.map((status, index) => ({
        name: `check-${index}`,
        index,
        status,
        ...(status === "fail" ? { title: "it settles", message: "timed out" } : {}),
      })),
      ...rest,
    });
  const inner = (done: number): Frame =>
    post("inner", {
      label: "types",
      text: `step ${done}`,
      done,
      total: 2,
      unit: "step",
      under: { run_id: `${toolUseId}-files`, slot: 0 },
      units: [0, 1].map((index) => ({ name: `step-${index}`, index, status: index < done ? "pass" : "running" })),
    });
  const crawl = (done: number): Frame => post("crawl", { label: "crawl", text: `page ${done}`, done, total: 9 });
  const lane = (statuses: string[]): Frame =>
    post("lane", {
      label: "lane",
      shape: "stages",
      text: "",
      done: statuses.filter((s) => s !== "running" && s !== "pending").length,
      total: 2,
      unit: "phase",
      units: statuses.map((status, index) => ({ name: `phase-${index}`, index, status })),
    });
  return [
    lane(["running", "pending"]),
    crawl(3),
    post("scan", { label: "scan", text: "reading", done: 4 }),
    post("server", { label: "server", text: "waiting 5s · not yet", unit: "probe", done: 2, limit_ms: 60_000 }),
    post("bench", {
      label: "bench",
      text: "run 1",
      unit: "level",
      levels: [
        { name: "movie", n: 1, total: 3 },
        { name: "run", n: 1, total: 3 },
      ],
    }),
    files(["running", "pending", "pending"]),
    inner(0),
    inner(2),
    files(["pass", "fail", "running"]),
    lane(["fail", "running"]),
    crawl(8),
    files(["pass", "fail", "pass"], { finished: true }),
    // The call goes on past a run that has finished.
    crawl(9),
  ];
}

// ---------------------------------------------------------------------------
// What a block shows
// ---------------------------------------------------------------------------

/** The rows of a report: a run, one under it, a counter, a result and a red. */
const ROWS = new Set([
  "report-figure",
  "report-figure-child",
  "report-figure-level",
  "report-figure-row",
  "report-figure-red",
]);
/** What a row is made of. It may gain a part, such as the press that opens it. */
const CELLS = ["lead", "count", "time", "track", "wall", "description"];
/** The rows {@link reports} comes to: seven runs, two counters and two reds. */
const ROWS_REPORTED = 11;
/**
 * What may leave, since the header is one row and stands as tall without it:
 * the running clock, which stops as the time the call took, and the Stop
 * button, which has nothing left to stop once its job is over.
 */
const HEADER_READINGS = new Set(["tool-call-header-elapsed", "tool-call-header-duration", "bash-stop-job"]);
/** What an open box says until there is output to put in it. */
const PLACEHOLDER = "No output yet";

interface Reading {
  /** How many the block has of each part outside its body, by `data-slot`. */
  parts: Map<string, number>;
  /** The parts of each row of a report, and what kind of bar it has. */
  rows: Map<Element, string[]>;
  /** The lines in the block's open body. */
  lines: string[];
}

function read(block: Element): Reading {
  const parts = new Map<string, number>();
  const rows = new Map<Element, string[]>();
  const lines: string[] = [];
  const walk = (el: Element, inBody: boolean): void => {
    const slot = el.getAttribute("data-slot");
    if (slot !== null && HEADER_READINGS.has(slot)) return;
    if (slot !== null && !inBody) parts.set(slot, (parts.get(slot) ?? 0) + 1);
    if (slot !== null && ROWS.has(slot)) {
      const cells = CELLS.filter((cell) => el.getElementsByClassName(`tug-progress-row-${cell}`).length > 0);
      const kind = el.querySelector(".tug-progress-row-track")?.getAttribute("data-kind");
      rows.set(el, [slot, ...(kind ? [`${kind} bar`] : []), ...cells]);
      return;
    }
    const body = inBody || slot === "tool-block-body";
    for (const child of el.childNodes) {
      if (child.nodeType === 1) walk(child as Element, body);
      else if (body) lines.push(...(child.textContent ?? "").split("\n"));
    }
  };
  walk(block, false);
  return { parts, rows, lines: lines.filter((l) => l.trim() !== "" && l !== PLACEHOLDER) };
}

/** What `before` showed that `now` does not. */
function missing(before: Reading, now: Reading): string[] {
  const text = now.lines.join("\n");
  return [
    ...[...before.parts].filter(([slot, n]) => (now.parts.get(slot) ?? 0) < n).map(([slot]) => slot),
    ...[...before.rows].flatMap(([row, had]) => {
      const has = now.rows.get(row);
      if (has === undefined) return [`a row was unmounted (${had.join(", ")})`];
      return had.filter((part) => !has.includes(part)).map((part) => `${had[0]}'s ${part}`);
    }),
    ...before.lines.filter((line) => !text.includes(line)).map((line) => `the line ${JSON.stringify(line)}`),
  ];
}

// ---------------------------------------------------------------------------
// The replay
// ---------------------------------------------------------------------------

interface Replay {
  /** Everything any block stopped showing. */
  lost: string[];
  blocks: number;
  /** The report rows drawn in all, and the lines a call streamed into an open box. */
  rows: number;
  /** Whether a finished run was seen with its verdict while its call went on. */
  settled: boolean;
  streamed: string[];
}

async function replay(recording: Recording, open: boolean): Promise<Replay> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { CodeSessionStore } = await import("@/lib/code-session-store");
  const { ConnectionLifecycle } = await import("@/lib/connection-lifecycle");
  const { TestFrameChannel } = await import("@/lib/code-session-store/testing/mock-feed-store");
  const { FeedId } = await import("@/protocol");
  const { dispatchToolCallState } = await import(
    "@/components/tugways/cards/session-assistant-renderer-dispatch"
  );
  await import("@/components/tugways/cards/session-assistant-renderer-registrations");
  const { collapseDefaultForMessage } = await import("@/components/tugways/cards/blocks/tool-collapse-defaults");
  const { ToolBlockHistoryCollapse, ToolCallMetaProvider, ToolUseIdContext } = await import(
    "@/components/tugways/blocks/collapse-context"
  );
  const { TugTooltipProvider } = await import("@/components/tugways/tug-tooltip");
  const { ReportContext } = await import("@/components/tugways/blocks/report-context");

  const conn = new TestFrameChannel();
  const session = new CodeSessionStore({
    conn: conn as unknown as TugConnection,
    lifecycle: new ConnectionLifecycle(),
    tugSessionId: TUG,
    sessionMode: "new",
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  /** Every call of the session, each mounted as the transcript mounts it. */
  const draw = (): React.ReactElement => {
    const snap = session.getSnapshot();
    const cutShort = new Set<string>();
    const calls = [...snap.transcript, ...(snap.activeTurn === null ? [] : [snap.activeTurn])].flatMap((turn) => {
      const made = turn.messages.filter((m): m is ToolUseMessage => m.kind === "tool_use");
      if ("turnEndReason" in turn && turn.turnEndReason !== "complete") made.forEach((m) => cutShort.add(m.messageKey));
      return made;
    });
    const children = new Map<string, ToolUseMessage[]>();
    for (const call of calls) {
      if (call.parentToolUseId === undefined) continue;
      children.set(call.parentToolUseId, [...(children.get(call.parentToolUseId) ?? []), call]);
    }
    return (
      <ReportContext.Provider value={session.reports}>
        <TugTooltipProvider>
          {calls
            .filter((call) => call.parentToolUseId === undefined)
            .map((call) => {
              const cut = cutShort.has(call.messageKey);
              const { Component, props } = dispatchToolCallState(call, 0, children, session, false, cut);
              return (
                <div key={call.messageKey} data-call={call.messageKey} data-tool={call.toolName}>
                  <ToolUseIdContext.Provider value={call.toolUseId}>
                    <ToolCallMetaProvider
                      toolUseId={call.toolUseId}
                      toolName={call.toolName}
                      status={call.status}
                      startedAtMs={call.createdAt}
                      toolWallMs={call.toolWallMs}
                    >
                      <ToolBlockHistoryCollapse
                        toolUseId={call.toolUseId}
                        defaultCollapsed={open ? false : collapseDefaultForMessage(call)}
                      >
                        <Component {...props} />
                      </ToolBlockHistoryCollapse>
                    </ToolCallMetaProvider>
                  </ToolUseIdContext.Provider>
                </div>
              );
            })}
        </TugTooltipProvider>
      </ReportContext.Provider>
    );
  };

  const last = new Map<string, Reading>();
  const lost = new Set<string>();
  const rows = new Set<Element>();
  let settled = false;
  const streamed = new Set<string>();
  const take = async (frames: Frame[]): Promise<void> => {
    await act(async () => {
      for (const frame of frames) conn.dispatchDecoded(FeedId.CODE_OUTPUT, { ...frame, tug_session_id: TUG });
      root.render(draw());
    });
    // Output is painted on the frame after it lands.
    if (frames.some((f) => f.type === "tool_output_delta")) {
      await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
    }
    for (const el of host.querySelectorAll("[data-call]")) {
      const key = el.getAttribute("data-call")!;
      const now = read(el);
      for (const row of now.rows.keys()) rows.add(row);
      settled ||=
        el.querySelector('[data-slot="report-figures"][data-state="running"] > [data-state="failed"]') !== null;
      const live = el.querySelector('[data-slot="tool-live-output"]')?.textContent ?? "";
      for (const line of live.split("\n")) if (line !== "") streamed.add(line);
      const before = last.get(key);
      last.set(key, now);
      if (before === undefined) continue;
      for (const gone of missing(before, now)) {
        lost.add(`${el.getAttribute("data-tool")}, at ${frames[frames.length - 1]!.type}: ${gone}`);
      }
    }
  };

  let reporting = REPORTING.includes(recording.name);
  // Prose changes no block, so it is taken with the next frame that may. A
  // result and its structured half are sent as one.
  let held: Frame[] = [];
  let asked = false;
  for (const [i, frame] of recording.frames.entries()) {
    if (!asked) session.send("replay", []);
    asked = frame.type !== "turn_complete";
    held.push(frame);
    if (PROSE.has(frame.type) || recording.frames[i + 1]?.type === "tool_use_structured") continue;
    await take(held);
    held = [];
    const ready = frame.type === "tool_use" && Object.keys((frame.input ?? {}) as object).length > 0;
    if (ready && frame.tool_name === "Bash" && reporting) {
      reporting = false;
      for (const report of reports(String(frame.tool_use_id))) await take([report]);
    }
  }
  if (held.length > 0) await take(held);
  await act(async () => root.unmount());
  host.remove();
  return { lost: [...lost], blocks: last.size, rows: rows.size, settled, streamed: [...streamed] };
}

const recordings = [...claudeRecordings(), ...(await codexRecordings())];

describe("what a block shows while its call runs is there when it has ended", () => {
  test("the recordings that report are there", () => {
    expect(REPORTING.filter((name) => !recordings.some((r) => r.name === name))).toEqual([]);
  });

  for (const recording of recordings) {
    for (const open of [false, true]) {
      test(`${recording.name}, ${open ? "opened" : "as it mounts"}`, async () => {
        const { lost, blocks, rows, settled, streamed } = await replay(recording, open);
        expect(blocks).toBeGreaterThan(0);
        expect(lost).toEqual([]);
        // What the replay is about was drawn: the report's rows, a run that
        // settled in a live call, and the streamed lines.
        const reported = REPORTING.includes(recording.name);
        expect(rows).toBe(reported ? ROWS_REPORTED : 0);
        expect(settled).toBe(reported);
        const streams = open && recording.frames.some((f) => f.type === "tool_output_delta");
        expect(streamed.length > 0).toBe(streams);
      });
    }
  }
});
