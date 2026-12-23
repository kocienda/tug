/**
 * The recorded `codex app-server` traffic, for tests.
 *
 * `scripts/codex-capture.ts` drives a real Codex through a set of named
 * probes and writes every line either side sent to
 * `capabilities-codex/<version>/traffic.jsonl`. These helpers read the capture
 * of the version `capabilities-codex/LATEST` names, so a test asserts against
 * what Codex said rather than against a hand-written imitation of it.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import type { After, Transport } from "../codex/client.ts";
import { CodexEngine, type CodexEngineOptions } from "../codex/engine.ts";

/**
 * A line of the recorded capture, or a message a test scripts, read without
 * a shape: a test names the field it is about and nothing else.
 */
export type Json = any;

export interface RecordedLine {
  /** Which app-server process of the capture the line belongs to. */
  proc: string;
  probe: string;
  dir: "send" | "recv" | "stderr";
  msg: Json;
}

const CAPTURE_ROOT = resolve(import.meta.dir, "..", "..", "..", "capabilities-codex");

let cached: RecordedLine[] | null = null;

/** Every recorded line, in order. */
export function recordedTraffic(): RecordedLine[] {
  if (cached !== null) return cached;
  const version = readFileSync(join(CAPTURE_ROOT, "LATEST"), "utf8").trim();
  const text = readFileSync(join(CAPTURE_ROOT, version, "traffic.jsonl"), "utf8");
  cached = text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as RecordedLine);
  return cached;
}

/** What a probe's own verdict recorded, for what never crosses the protocol: what a hook was sent. */
export function recordedNote(probe: string): Json {
  const version = readFileSync(join(CAPTURE_ROOT, "LATEST"), "utf8").trim();
  const { probes } = JSON.parse(readFileSync(join(CAPTURE_ROOT, version, "summary.json"), "utf8"));
  const verdict = probes.find((p: Json) => p.name === probe);
  if (verdict?.ok !== true) throw new Error(`the capture has no good verdict for ${probe}`);
  return verdict.note;
}

/** The notifications Codex sent during a probe, in order. */
export function recordedNotifications(probe: string): Array<{ method: string; params: Json }> {
  return recordedTraffic()
    .filter((line) => line.probe === probe && line.dir === "recv")
    .map((line) => line.msg)
    .filter((msg) => typeof msg?.method === "string" && msg.id === undefined)
    .map((msg) => ({ method: msg.method as string, params: msg.params }));
}

/** The result Codex gave the first request of `method` the capture sent. */
export function recordedResult(method: string): Json {
  const lines = recordedTraffic();
  const at = lines.findIndex((line) => line.dir === "send" && line.msg?.method === method);
  if (at < 0) throw new Error(`the capture sent no ${method}`);
  const sent = lines[at]!;
  const answer = lines
    .slice(at + 1)
    .find(
      (line) =>
        line.proc === sent.proc &&
        line.dir === "recv" &&
        line.msg?.id === sent.msg.id &&
        line.msg?.method === undefined,
    );
  if (answer === undefined) throw new Error(`the capture has no answer to ${method}`);
  return answer.msg.result;
}

/** The result one process of a probe was given for the first `method` it sent. */
export function recordedProbeResult(probe: string, proc: string, method: string): Json {
  const lines = recordedTraffic();
  const sent = lines.find(
    (line) => line.probe === probe && line.proc === proc && line.dir === "send" && line.msg?.method === method,
  );
  if (sent === undefined) throw new Error(`${probe}/${proc} sent no ${method}`);
  const answer = lines.find(
    (line) =>
      line.probe === probe &&
      line.proc === proc &&
      line.dir === "recv" &&
      line.msg?.id === sent.msg.id &&
      line.msg?.method === undefined,
  );
  if (answer === undefined) throw new Error(`${probe}/${proc} has no answer to ${method}`);
  return answer.msg.result;
}

/** Everything Codex sent during a probe that names a method, in order: notifications and requests. */
export function recordedInbound(probe: string): Array<{ method: string; params: Json; id?: number | string }> {
  return recordedTraffic()
    .filter((line) => line.probe === probe && line.dir === "recv")
    .map((line) => line.msg)
    .filter((msg) => typeof msg?.method === "string")
    .map((msg) => ({ method: msg.method as string, params: msg.params, ...(msg.id !== undefined ? { id: msg.id } : {}) }));
}

/** What Tug's side of the capture sent for `method` during a probe. */
export function recordedSent(probe: string, method: string): Json[] {
  return recordedTraffic()
    .filter((line) => line.probe === probe && line.dir === "send" && line.msg?.method === method)
    .map((line) => line.msg.params);
}

/**
 * A transport that answers the handshake's requests from the recorded
 * traffic and keeps everything the engine sent.
 */
export class ScriptedTransport implements Transport {
  onLine: (line: string) => void = () => {};
  onClose: () => void = () => {};
  readonly sent: Json[] = [];
  closedWith: number | null = null;
  /** Requests answered with an error instead of the recording. */
  refuse = new Set<string>();
  /** Requests never answered at all, as a hung Codex leaves them. */
  silent = new Set<string>();
  /** Requests answered by the script rather than the recording. */
  answers = new Map<string, (params: Json) => Json>();

  send(line: string): void {
    const msg = JSON.parse(line);
    this.sent.push(msg);
    if (typeof msg.method !== "string" || msg.id === undefined) return;
    if (this.silent.has(msg.method)) return;
    if (this.refuse.has(msg.method)) {
      this.reply({ id: msg.id, error: { code: -32000, message: "refused by the script" } });
      return;
    }
    const scripted = this.answers.get(msg.method);
    if (scripted !== undefined) {
      this.reply({ id: msg.id, result: scripted(msg.params) });
      return;
    }
    if (msg.method === "initialize" || msg.method === "model/list" || msg.method === "thread/start") {
      this.reply({ id: msg.id, result: recordedResult(msg.method) });
    } else if (msg.method === "thread/resume") {
      const recorded = recordedResult("thread/resume");
      this.reply({ id: msg.id, result: { ...recorded, thread: { ...recorded.thread, id: msg.params.threadId } } });
    } else if (msg.method === "turn/start") {
      this.reply({ id: msg.id, result: { turn: { id: "turn-scripted", status: "inProgress" } } });
    } else {
      this.reply({ id: msg.id, result: {} });
    }
  }

  /** Answers arrive on a later tick, as they do from a process. */
  private reply(msg: Json): void {
    queueMicrotask(() => this.onLine(JSON.stringify(msg)));
  }

  /** Deliver a notification as Codex would. */
  push(method: string, params: Json): void {
    this.onLine(JSON.stringify({ method, params }));
  }

  /** Deliver a request as Codex would. */
  ask(id: number | string, method: string, params: Json): void {
    this.onLine(JSON.stringify({ id, method, params }));
  }

  /** Deliver one recorded line, whichever it is. */
  deliver(line: { method: string; params: Json; id?: number | string }): void {
    if (line.id !== undefined) this.ask(line.id, line.method, line.params);
    else this.push(line.method, line.params);
  }

  requests(method: string): Json[] {
    return this.sent.filter((m) => m.method === method);
  }

  /** What the engine answered a request of Codex's with. */
  answerTo(id: number | string): Json | undefined {
    return this.sent.find((m) => m.method === undefined && m.id === id);
  }

  async close(graceMs: number): Promise<void> {
    this.closedWith = graceMs;
  }
}

/**
 * A clock a test holds: every deadline armed on it waits until the test
 * fires it, so no test waits on real time.
 */
export class HeldClock {
  private readonly timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];

  readonly after: After = (ms, fn) => {
    const timer = { ms, fn, live: true };
    this.timers.push(timer);
    return () => {
      timer.live = false;
    };
  };

  /** The horizons still armed, in the order they were armed. */
  armed(): number[] {
    return this.timers.filter((t) => t.live).map((t) => t.ms);
  }

  /** Let every armed deadline of `ms` run out. */
  expire(ms: number): void {
    for (const timer of this.timers) {
      if (!timer.live || timer.ms !== ms) continue;
      timer.live = false;
      timer.fn();
    }
  }
}

/** A Codex engine on a scripted transport, past its handshake. */
export async function openedEngine(
  overrides: Partial<CodexEngineOptions> & { transport?: ScriptedTransport } = {},
) {
  const { transport: given, ...options } = overrides;
  const transport = given ?? new ScriptedTransport();
  const frames: OutboundMessage[] = [];
  const engine = new CodexEngine({
    projectDir: "/work/project",
    sessionId: "tug-session-1",
    sessionMode: "new",
    accessToken: "a-token",
    emit: (msg) => frames.push(msg),
    openTransport: () => transport,
    // No plugin directory: these tests are not about the instructions.
    pluginDir: "/nonexistent-tug-plugin",
    journalPath: null,
    sessionsDbPath: null,
    ...options,
  });
  await engine.handshake(1);
  return { engine, transport, frames };
}

/** Let the scripted transport's answers arrive. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
