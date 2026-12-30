// stub-replay.ts — deterministic transcript replay for harness tests.
//
// When tugcode launches with `--stub-transcript=<path>`, main.ts
// routes the IPC loop through this module instead of SessionManager.
// The replay engine loads a structured transcript at startup,
// emits a synthetic ProtocolAck + SessionInit on protocol_init, and
// then maps each incoming UserMessage to the matching turn's
// recorded outputs.
//
// ## Why a dedicated replay engine
//
// Production tugcode spawns claude and shuttles stream-json bytes
// between the model and tugcast. That path is non-deterministic
// (model output varies turn-to-turn) and slow (model latency).
// Tests that need deterministic IPC sequences — especially EM-card
// tests where the harness asserts on streamed text content —
// cannot use the live path. Replay is the alternative: capture a
// real transcript once via `scripts/capture-tugcode-transcript.ts`,
// commit it, replay it deterministically across test runs.
//
// ## Format
//
// The transcript is a single JSON document at `--stub-transcript=<path>`:
//
// ```json
// {
//   "schemaVersion": 1,
//   "tugcodeVersion": "0.8.0",
//   "turns": [
//     {
//       "index": 0,
//       "outputs": [
//         { "type": "assistant_text", ... },
//         { "type": "turn_complete", ... }
//       ],
//       "description": "hello world"
//     }
//   ]
// }
// ```
//
// `paceMs`, when present, is the delay between one output and the
// next within a turn — a token cadence, so a turn streams rather than
// arriving as one burst. Absent or zero, a turn's outputs are emitted in
// one loop, as they always were.
//
// `answersCatchUp: false` leaves a catch-up unanswered: a `request_replay`
// carrying `afterTurn` gets no bracket at all, as when the answer is lost
// on its way to a dormant body. Absent or true, it is answered as below.
//
// `keepsTranscript: true` answers a read of the whole session, as a card
// opened again makes, from the turns finished so far. Absent or false, that
// read is an empty bracket: a stub session keeps no JSONL.
//
// Schema version mismatch produces a hard error at load time. The
// `tugcodeVersion` field is informational at this Pass 7B scope —
// runtime version-handshake / mismatch handling is deferred to a
// follow-up.
//
// ## Matching strategy
//
// Turn matching is index-based: the N-th `user_message` arriving
// over stdin advances to turn N's outputs. The transcript's
// `turns[].index` field MUST equal the array index for the turn
// to be considered well-formed (the load step verifies this).
// This makes replay invariant to the prompt content — the user
// can change their input message between capture and replay
// without invalidating the transcript, as long as turn ordering
// is preserved.
//
// Out-of-bounds turns (more user_messages than the transcript
// covers) emit an `error` event with `recoverable: false` and
// shut down. Underrun (fewer user_messages than turns) is fine
// — extra turns are simply not played.
//
// ## Rotations
//
// A `session_command` of `new` is announced as production announces it: a
// `session_segment` naming the parent and a freshly minted id, then the
// `session_init` that records it. The turn cursor carries over, so one
// transcript, named for the session the card opened on, plays through every
// stage an arc seats on that card.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AssistantText,
  ErrorEvent,
  OutboundMessage,
  ProtocolAck,
  SessionInit,
  ThinkingText,
  ToolApprovalRequest,
  ToolUse,
  ToolResult,
  ToolUseStructured,
  TurnCancelled,
  TurnComplete,
  Question,
  ControlRequestForward,
  SystemMetadata,
  CostUpdate,
  CompactBoundary,
  CompactSummary,
  ApiRetry,
  ControlRequestCancel,
  ResumeFailed,
  ContentBlockStart,
} from "./types.ts";
import { IPC_VERSION } from "./types.ts";
import { errorFrame } from "./ipc.ts";
import { buildReplayTurnTelemetry, turnAfterHeld, ZERO_TURN_COST } from "./replay.ts";
import type { ContentBlock, ReplayAfterTurn, ReplayWindow, SessionStageSpec, UserMessage } from "@tugproto/inbound";
import type { SessionEngine, UserMessageOutcome } from "./engine.ts";

/**
 * The `user_message` that opened a turn: its content and its submission id,
 * which a replayed opener carries back as production's JSONL replay does, so
 * the deck can tell a replayed copy of a message from a second message.
 */
export interface StubTurnOpener {
  readonly content: ContentBlock[];
  readonly submissionId?: string;
}

/**
 * Schema version of the transcript document. Bumped when the
 * `TugcodeTranscript` shape changes incompatibly. A transcript
 * with a higher schemaVersion than this constant is rejected at
 * load time.
 */
export const TRANSCRIPT_SCHEMA_VERSION = 1 as const;

/**
 * One replay turn — the outputs to emit when the N-th
 * `user_message` arrives. `index` MUST equal the array position
 * of this turn in `TugcodeTranscript.turns` (verified at load).
 */
export interface TugcodeTurn {
  index: number;
  /** Optional human-readable hint for debugging — not consumed at runtime. */
  description?: string;
  outputs: TranscriptOutboundMessage[];
}

/**
 * Outbound messages a transcript may carry. Subset of the full
 * `OutboundMessage` union — `protocol_ack` and `session_init` are
 * synthesized by the replay engine itself, not authored in the
 * transcript.
 */
export type TranscriptOutboundMessage =
  | AssistantText
  | ToolUse
  | ToolResult
  | ToolApprovalRequest
  | Question
  | TurnComplete
  | TurnCancelled
  | ErrorEvent
  | ThinkingText
  | ControlRequestForward
  | SystemMetadata
  | CostUpdate
  | CompactBoundary
  | CompactSummary
  | ApiRetry
  | ToolUseStructured
  | ControlRequestCancel
  | ResumeFailed
  | ContentBlockStart;

/**
 * The transcript document loaded from `--stub-transcript=<path>`.
 */
export interface TugcodeTranscript {
  schemaVersion: number;
  tugcodeVersion: string;
  /**
   * Milliseconds between one output and the next within a turn. Absent
   * or zero emits a turn's outputs at once.
   */
  paceMs?: number;
  /**
   * False leaves every `afterTurn` read unanswered — no bracket at all, as
   * when a catch-up's answer is lost. Absent or true answers it.
   */
  answersCatchUp?: boolean;
  /**
   * True answers a read of the session's tail — a launch, a card opened again
   * — from the finished turns. Absent or false it reads back empty.
   */
  keepsTranscript?: boolean;
  turns: TugcodeTurn[];
}

/**
 * The environment variable naming a directory of per-session stub
 * transcripts. tugcast spawns every session's tugcode itself, so a test
 * that wants one card's session replayed — rather than run against
 * claude — cannot pass `--stub-transcript`. It sets this variable on the
 * app instead, and writes `<dir>/<session id>.json` for each session it
 * wants stubbed; every other session runs live.
 */
export const STUB_TRANSCRIPT_DIR_ENV = "TUGCODE_STUB_TRANSCRIPT_DIR";

/**
 * The stub transcript this session replays under
 * {@link STUB_TRANSCRIPT_DIR_ENV}, or `undefined` when the variable is
 * unset or holds no transcript for `sessionId`.
 */
export function stubTranscriptForSession(
  env: Record<string, string | undefined>,
  sessionId: string,
): string | undefined {
  const dir = env[STUB_TRANSCRIPT_DIR_ENV];
  if (dir === undefined || dir === "") return undefined;
  const path = join(dir, `${sessionId}.json`);
  return existsSync(path) ? path : undefined;
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

/**
 * Load and validate a transcript from `path`. Throws a descriptive
 * `Error` on:
 *   - file read / parse failure
 *   - missing required fields
 *   - schema version mismatch
 *   - turns whose `index` does not match their array position
 *
 * The thrown errors carry their reason in the message so the caller
 * (main.ts) can write a single `error` IPC event and exit cleanly.
 */
export function loadTranscript(path: string): TugcodeTranscript {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`stub-replay: failed to read transcript at ${path}: ${err}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`stub-replay: transcript at ${path} is not valid JSON: ${err}`);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(
      `stub-replay: transcript at ${path} must be a JSON object`,
    );
  }
  const obj = parsed as Record<string, unknown>;
  const sv = obj.schemaVersion;
  if (typeof sv !== "number") {
    throw new Error(
      `stub-replay: transcript at ${path} missing numeric schemaVersion`,
    );
  }
  if (sv !== TRANSCRIPT_SCHEMA_VERSION) {
    throw new Error(
      `stub-replay: transcript schemaVersion ${sv} is not supported (expected ${TRANSCRIPT_SCHEMA_VERSION})`,
    );
  }
  if (typeof obj.tugcodeVersion !== "string") {
    throw new Error(
      `stub-replay: transcript at ${path} missing string tugcodeVersion`,
    );
  }
  if (!Array.isArray(obj.turns)) {
    throw new Error(
      `stub-replay: transcript at ${path} missing turns[] array`,
    );
  }
  const turns: TugcodeTurn[] = [];
  for (let i = 0; i < obj.turns.length; i++) {
    const t = obj.turns[i];
    if (typeof t !== "object" || t === null) {
      throw new Error(`stub-replay: turn ${i} is not an object`);
    }
    const turn = t as Record<string, unknown>;
    if (turn.index !== i) {
      throw new Error(
        `stub-replay: turn ${i} has index=${turn.index} (must equal array position)`,
      );
    }
    if (!Array.isArray(turn.outputs)) {
      throw new Error(`stub-replay: turn ${i} missing outputs[] array`);
    }
    turns.push({
      index: i,
      description: typeof turn.description === "string" ? turn.description : undefined,
      outputs: turn.outputs as TranscriptOutboundMessage[],
    });
  }
  const pace = obj.paceMs;
  if (pace !== undefined && (typeof pace !== "number" || !(pace >= 0))) {
    throw new Error(
      `stub-replay: transcript at ${path} has paceMs=${String(pace)} (must be a number >= 0)`,
    );
  }
  const answers = obj.answersCatchUp;
  if (answers !== undefined && typeof answers !== "boolean") {
    throw new Error(
      `stub-replay: transcript at ${path} has answersCatchUp=${String(answers)} (must be a boolean)`,
    );
  }
  const keeps = obj.keepsTranscript;
  if (keeps !== undefined && typeof keeps !== "boolean") {
    throw new Error(
      `stub-replay: transcript at ${path} has keepsTranscript=${String(keeps)} (must be a boolean)`,
    );
  }
  return {
    schemaVersion: sv,
    tugcodeVersion: obj.tugcodeVersion,
    paceMs: pace,
    ...(answers !== undefined ? { answersCatchUp: answers } : {}),
    ...(keeps !== undefined ? { keepsTranscript: keeps } : {}),
    turns,
  };
}

/**
 * A turn's end as production replays it: with its cost, here nothing. tugcast
 * lays the turn's recorded timing over that, and the deck refuses an end with
 * timing and no cost, so one sent bare would leave the turn open.
 */
function asReplayed(end: TurnComplete): TurnComplete {
  return { telemetry: buildReplayTurnTelemetry({ ...ZERO_TURN_COST }, null, "complete"), ...end };
}

/** A replayed opener's content and submission id, or empty content for a turn dispatched with none. */
function openerFields(opener: StubTurnOpener | undefined): { content: ContentBlock[]; submissionId?: string } {
  if (opener === undefined) return { content: [] };
  return opener.submissionId === undefined
    ? { content: opener.content }
    : { content: opener.content, submissionId: opener.submissionId };
}

// ---------------------------------------------------------------------------
// Replay engine
// ---------------------------------------------------------------------------

/**
 * Stateful turn dispatcher. One instance per tugcode lifetime.
 * Tracks the current turn index; advances on each `dispatchTurn`
 * call. `synthesizeHandshake` runs once at startup to emit the
 * non-turn ProtocolAck + SessionInit.
 */
export class StubReplayEngine implements SessionEngine {
  private readonly transcript: TugcodeTranscript;
  private readonly emit: (msg: OutboundMessage) => void;
  /** The segment the engine is on; a rotation moves it. */
  private sessionId: string;
  private nextTurnIndex = 0;
  /** The paced turns, chained so a second turn never interleaves the first. */
  private pacing: Promise<void> = Promise.resolve();
  /**
   * What the turn dispatched last has put on the wire so far — the record
   * {@link requestInflight} describes it from, as production tugcode
   * describes its turn from `ActiveTurn`.
   */
  private turnSent: OutboundMessage[] = [];
  /**
   * Every turn that has put its end on the wire, in order: what a replay
   * with a `turnRange` or an `afterTurn` reads back, as production reads its
   * JSONL.
   */
  private turnsDone: OutboundMessage[][] = [];
  /** Whether the turn dispatched last has put its end on the wire (true before any). */
  private turnEnded = true;
  /** The opener of the turn dispatched last, and of each finished turn beside {@link turnsDone}. */
  private turnOpener: StubTurnOpener | undefined;
  private turnsDoneOpeners: (StubTurnOpener | undefined)[] = [];

  constructor(args: {
    transcript: TugcodeTranscript;
    sessionId: string;
    emit: (msg: OutboundMessage) => void;
  }) {
    this.transcript = args.transcript;
    this.emit = args.emit;
    this.sessionId = args.sessionId;
  }

  /**
   * Emit the protocol_ack + session_init pair that production
   * tugcode emits during `SessionManager.initialize()`. The
   * replay path skips claude-spawn entirely; we still need these
   * frames so tugcast / tugdeck see a valid handshake.
   */
  synthesizeHandshake(protocolVersion: number): void {
    const ack: ProtocolAck = {
      type: "protocol_ack",
      version: protocolVersion,
      session_id: this.sessionId,
      ipc_version: IPC_VERSION,
    };
    this.emit(ack);
    const init: SessionInit = {
      type: "session_init",
      session_id: this.sessionId,
      ipc_version: IPC_VERSION,
    };
    this.emit(init);
  }

  /**
   * Emit the next turn's outputs. Called by main.ts on each
   * UserMessage receipt. Out-of-bounds turns produce an `error`
   * event and signal "should exit" via the return value.
   *
   * @returns `true` when the turn dispatched cleanly; `false` when
   *          the engine has exhausted its turns (caller should
   *          shut down).
   */
  dispatchTurn(opener?: StubTurnOpener): boolean {
    if (this.nextTurnIndex >= this.transcript.turns.length) {
      const err: ErrorEvent = errorFrame(
        "stub_replay_exhausted",
        `stub-replay: user_message ${this.nextTurnIndex} exceeds transcript length ${this.transcript.turns.length}`,
        false,
      );
      // A paced turn may still be streaming: the error follows its last
      // output rather than landing in the middle of it.
      if ((this.transcript.paceMs ?? 0) > 0) {
        this.pacing = this.pacing.then(() => this.emit(err));
      } else {
        this.emit(err);
      }
      return false;
    }
    const turn = this.transcript.turns[this.nextTurnIndex];
    this.nextTurnIndex++;
    const paceMs = this.transcript.paceMs ?? 0;
    if (paceMs <= 0) {
      this.turnSent = [];
      this.turnEnded = false;
      this.turnOpener = opener;
      for (const output of turn.outputs) {
        this.sendTurnOutput(output);
      }
      return true;
    }
    this.pacing = this.pacing.then(async () => {
      this.turnSent = [];
      this.turnEnded = false;
      this.turnOpener = opener;
      for (let i = 0; i < turn.outputs.length; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, paceMs));
        // An interrupt ended the turn between two outputs: the rest of it
        // never streams, as a real turn stops at claude's `result`.
        if (this.turnEnded) return;
        this.sendTurnOutput(turn.outputs[i]);
      }
    });
    return true;
  }

  /**
   * Answer `interrupt` as production tugcode does ({@link SessionManager.handleInterrupt}):
   * a paced turn still streaming stops where it stands and closes with a
   * `turn_cancelled` carrying the text it had sent, and an interrupt that
   * finds no turn in flight gets the `interrupt_noop` receipt. Without this a
   * stub session's interrupt was a silent no-op — `dispatchInbound` reaches
   * the absent `SessionManager` — so a stubbed turn could not be stopped,
   * and every quit with one streaming waited out the deck's whole interrupt
   * bound before it went on.
   */
  interrupt(): void {
    if (this.turnEnded) {
      this.emit({
        type: "interrupt_noop",
        tug_session_id: this.sessionId,
        reason: "no_turn",
        ipc_version: IPC_VERSION,
      } as OutboundMessage);
      return;
    }
    let msgId = "";
    let seq = 0;
    let partial = "";
    for (const output of this.turnSent) {
      if ("msg_id" in output && typeof output.msg_id === "string") msgId = output.msg_id;
      if ("seq" in output && typeof output.seq === "number") seq = Math.max(seq, output.seq + 1);
      if (output.type === "assistant_text") partial = output.is_partial ? partial + output.text : output.text;
    }
    const cancelled: TurnCancelled = {
      type: "turn_cancelled",
      msg_id: msgId,
      seq,
      partial_result: partial.length > 0 ? partial : "User interrupted",
      ipc_version: IPC_VERSION,
    };
    this.sendTurnOutput(cancelled);
  }

  private sendTurnOutput(output: OutboundMessage): void {
    this.turnSent.push(output);
    this.emit(output);
    if (output.type === "turn_complete" || output.type === "turn_cancelled") {
      this.turnEnded = true;
      this.turnsDone.push([...this.turnSent]);
      this.turnsDoneOpeners.push(this.turnOpener);
    }
  }

  /**
   * Answer `request_inflight` as production tugcode does: a bracket marked
   * `inflight_only` around a snapshot of the turn dispatched last, in flight
   * or finished. The snapshot is composed the way
   * `emitInflightTurnFromActiveTurn` composes one — its opener marked
   * `inflightSnapshot`, each block opened and its text whole as it now
   * stands, and the turn's end if it has been sent — from what this engine
   * has emitted, so a card whose socket dropped mid-turn reads what it
   * missed. Emitted at once, beside a paced turn still streaming.
   */
  requestInflight(): void {
    this.emit({ type: "replay_started", inflight_only: true, ipc_version: IPC_VERSION } as OutboundMessage);
    if (this.turnSent.length > 0) this.emitSnapshot(this.turnSent, this.turnOpener);
    this.emit({ type: "replay_complete", count: 0, ipc_version: IPC_VERSION } as OutboundMessage);
  }

  /**
   * A turn as a snapshot of what it has put on the wire: its opener marked
   * `inflightSnapshot`, each block opened and its text whole as it now
   * stands, and its end if it has been sent.
   */
  private emitSnapshot(sent: readonly OutboundMessage[], opener: StubTurnOpener | undefined): void {
    this.emit({
      type: "add_user_message",
      ...openerFields(opener),
      inflightSnapshot: true,
      ipc_version: IPC_VERSION,
    } as unknown as OutboundMessage);
    const blocks = new Map<string, { start: ContentBlockStart | null; text: AssistantText | null; whole: string }>();
    let end: OutboundMessage | null = null;
    for (const output of sent) {
      if (output.type === "content_block_start") {
        const key = `${output.msg_id}:${output.block_index}`;
        const block = blocks.get(key) ?? { start: null, text: null, whole: "" };
        block.start = output;
        blocks.set(key, block);
      } else if (output.type === "assistant_text") {
        const key = `${output.msg_id}:${output.block_index}`;
        const block = blocks.get(key) ?? { start: null, text: null, whole: "" };
        block.whole = output.is_partial ? block.whole + output.text : output.text;
        block.text = output;
        blocks.set(key, block);
      } else if (output.type === "turn_complete" || output.type === "turn_cancelled") {
        end = output;
      }
    }
    for (const block of blocks.values()) {
      if (block.start !== null) this.emit(block.start);
      if (block.text !== null) {
        this.emit({ ...block.text, text: block.whole, is_partial: false, status: "streaming" });
      }
    }
    if (end !== null) this.emit(end);
  }

  /**
   * Answer `request_replay`. A stub session keeps no JSONL, so a read of the
   * session — a launch, an open — has nothing to read back, and says so the
   * way production tugcode does for a session with nothing to read: an empty
   * bracket. Without it a stub card never finishes its first read, which a
   * real one always does.
   *
   * A read of a `turnRange`, or of an `afterTurn` — a dormant body catching
   * up on what it missed — is answered from the turns this engine has
   * finished, as production answers from its JSONL: each finished turn in the
   * range as replay carries a committed one (its opener, each block whole,
   * its end), then a snapshot of a turn still streaming, and the window the
   * bracket covered. An `afterTurn` is placed as production places it: after
   * the newest finished turn carrying a named msg-id, else one turn before
   * the count the card holds.
   *
   * The bracket names the ask it answers, as production's does. A
   * transcript with `answersCatchUp: false` answers no `afterTurn` read.
   * One with `keepsTranscript: true` answers a read of the session from its
   * finished turns, the last of them when the read names how many, each
   * turn's end as a replay carries it ({@link asReplayed}).
   */
  answerReplay(window?: ReplayWindow, askId?: string): void {
    if (this.transcript.answersCatchUp === false && window !== undefined && "afterTurn" in window) return;
    const named = askId === undefined ? {} : { ask_id: askId };
    this.emit({ type: "replay_started", ...named, ipc_version: IPC_VERSION } as OutboundMessage);
    const total = this.turnsDone.length;
    const whole = window === undefined || "lastTurns" in window;
    if (whole && this.transcript.keepsTranscript !== true) {
      this.emit({ type: "replay_complete", count: 0, ...named, ipc_version: IPC_VERSION } as OutboundMessage);
      return;
    }
    const [rawFirst, rawEnd] =
      window === undefined
        ? [0, total]
        : "lastTurns" in window
          ? [total - window.lastTurns, total]
          : "turnRange" in window
            ? window.turnRange
            : [this.turnAfter(window.afterTurn), total];
    const first = Math.max(0, Math.min(Math.floor(rawFirst), total));
    const end = Math.max(first, Math.min(Math.floor(rawEnd), total));
    for (let i = first; i < end; i++) {
      this.emit({ type: "add_user_message", ...openerFields(this.turnsDoneOpeners[i]), ipc_version: IPC_VERSION } as unknown as OutboundMessage);
      for (const output of this.turnsDone[i]) {
        if (output.type === "assistant_text" && output.is_partial) continue;
        this.emit(whole && output.type === "turn_complete" ? asReplayed(output) : output);
      }
    }
    if (!this.turnEnded && this.turnSent.length > 0) this.emitSnapshot(this.turnSent, this.turnOpener);
    this.emit({
      type: "replay_complete",
      count: end - first,
      firstLoadedTurnIndex: first,
      totalTurns: total,
      hasOlder: first > 0,
      ...named,
      ipc_version: IPC_VERSION,
    } as unknown as OutboundMessage);
  }

  /** The first finished turn after the newest one the card names, placed by production's {@link turnAfterHeld}. */
  private turnAfter(held: ReplayAfterTurn): number {
    const turnOf = new Map<string, number>();
    this.turnsDone.forEach((outputs, i) => {
      for (const m of outputs) if ("msg_id" in m && typeof m.msg_id === "string" && m.msg_id !== "") turnOf.set(m.msg_id, i);
    });
    return turnAfterHeld(held, this.turnsDone.length, turnOf);
  }

  // ---- The engine interface ---------------------------------------------
  //
  // The required part of `SessionEngine`, mapped onto the methods above. The
  // optional verbs are absent but one: a stub session has no permissions,
  // model, folders, tasks or rewind, and drops them as it always has.

  /** The handshake: the synthesized `protocol_ack` and `session_init`. */
  async handshake(version: number): Promise<void> {
    this.synthesizeHandshake(version);
  }

  /**
   * The next recorded turn. Past the last one the engine emits its error and
   * is exhausted, once any paced turn still streaming has put out its end.
   */
  async submitUserMessage(msg: UserMessage): Promise<UserMessageOutcome> {
    const ok = this.dispatchTurn({
      content: msg.content,
      ...(typeof msg.submission_id === "string" ? { submissionId: msg.submission_id } : {}),
    });
    if (ok) return "taken";
    await this.paced;
    return "exhausted";
  }

  /**
   * Start a fresh session, as production's `newSession` does: a turn still
   * streaming ends cancelled, then the new segment is announced, with the
   * stage's facts when an arc originated it, ahead of the `session_init` that
   * records it. A stub cannot fork or continue, and drops both.
   */
  async handleSessionCommand(command: "fork" | "continue" | "new", stage?: SessionStageSpec): Promise<void> {
    if (command !== "new") return;
    if (!this.turnEnded) this.interrupt();
    const parentSessionId = this.sessionId;
    this.sessionId = crypto.randomUUID();
    this.emit({
      type: "session_segment",
      kind: stage ? "rotation" : "new",
      parentSessionId,
      newSessionId: this.sessionId,
      ...(stage
        ? {
            stage: stage.name,
            model: "",
            ...(stage.document !== undefined ? { document: stage.document } : {}),
            ...(stage.arc !== undefined ? { arc: stage.arc } : {}),
            ...(stage.steps !== undefined ? { steps: stage.steps } : {}),
            ...(stage.prompt !== undefined ? { prompt: stage.prompt } : {}),
            ...(stage.submission_id !== undefined ? { submission_id: stage.submission_id } : {}),
          }
        : {}),
      ipc_version: IPC_VERSION,
    });
    this.emit({ type: "session_init", session_id: this.sessionId, ipc_version: IPC_VERSION });
  }

  /** A stub turn has no queued message to take back, so `retract` changes nothing. */
  handleInterrupt(_retract: boolean): void {
    this.interrupt();
  }

  /** A read of the session; a stub has no lineage or relocation to follow. */
  async runReplay(
    window?: ReplayWindow,
    _lineage?: unknown,
    _relocation?: unknown,
    askId?: string,
  ): Promise<void> {
    this.answerReplay(window, askId);
  }

  /** A stub read is answered at once, so there is never one to cancel. */
  cancelReplay(): void {}

  /** A stub runs nothing that needs stopping. */
  async shutdown(_opts?: { graceMs?: number }): Promise<void> {}

  /** Resolves when every paced turn dispatched so far has emitted its last output. */
  get paced(): Promise<void> {
    return this.pacing;
  }

  /**
   * Read-only accessor for the engine's current turn cursor.
   * Useful in tests that need to assert dispatch progress.
   */
  get currentTurnIndex(): number {
    return this.nextTurnIndex;
  }
}
