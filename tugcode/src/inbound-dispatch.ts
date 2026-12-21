/**
 * inbound-dispatch — the tugcode CODE_INPUT verb registry ([#step-13c1]).
 *
 * Replaces the hand-written `if/else` chain that mirrored the inbound verb
 * union by hand. Each verb maps to one handler entry; {@link dispatchInbound}
 * looks the handler up by `msg.type`. Adding a verb is one registry entry (+
 * its shared payload type in `@tugproto/inbound` + the engine method it calls, in `engine.ts`),
 * never a new dispatch branch — and the shared `isInboundMessage` (derived from
 * the same verb list) gates unknown verbs before they reach here.
 *
 * `protocol_init` and `user_message` are NOT in the registry: they carry the
 * connection handshake and the hot turn path (the engine is made at the
 * handshake, and a turn can exhaust it) and stay special-cased in `main.ts`. The registry owns the
 * config / command / query verbs — the ones whose dispatch was pure boilerplate.
 *
 * Handlers receive a {@link InboundDispatchCtx} (the session's engine plus
 * the loop's `sessionId` / `projectDir` / `writeLine`) so this module needs no
 * module-global state.
 *
 * @module inbound-dispatch
 */

import { claudeHomeFromEnv } from "./claude-home.ts";
import { join } from "node:path";

import type { InboundMessage } from "@tugproto/inbound";
import type { OutboundMessage } from "./types.ts";
import { IPC_VERSION } from "./types.ts";
import type { SessionEngine } from "./engine.ts";
import { errorFrame } from "./ipc.ts";
import { buildSkillsInventory } from "./skills-inventory.ts";
import { buildHooksInventory } from "./hooks-inventory.ts";

/** Ambient state a verb handler may need beyond the message itself. */
export interface InboundDispatchCtx {
  /**
   * The engine running the session; null until one exists. A handler no-ops
   * when there is none, and when the engine lacks the optional method its verb
   * needs it logs the drop once ({@link engineMethod}) and no-ops.
   */
  engine: SessionEngine | null;
  /** This tugcode process's session id (logging / inventory correlation). */
  sessionId: string;
  /** The session's project cwd (inventory roots). */
  projectDir: string;
  /** Emit an outbound IPC frame to stdout. */
  writeLine: (msg: OutboundMessage) => void;
}

/** The verbs the registry owns — everything except the two special-cased ones. */
type RegistryVerb = Exclude<
  InboundMessage["type"],
  "protocol_init" | "user_message"
>;

type InboundHandlers = {
  [V in RegistryVerb]: (
    msg: Extract<InboundMessage, { type: V }>,
    ctx: InboundDispatchCtx,
  ) => void;
};

/** The engine's optional methods: the ones an engine may not carry. */
type OptionalEngineMethod = {
  [K in keyof SessionEngine]-?: undefined extends SessionEngine[K] ? K : never;
}[keyof SessionEngine];

/** The verbs already logged as dropped by this process's engine. */
const droppedVerbs = new Set<string>();

/**
 * The engine's `method`, bound, or undefined when the verb cannot be answered.
 * No engine yet is a quiet no-op: the verb arrived before the handshake made
 * one. An engine without the method is a different fact, that this engine has
 * no answer to the verb, and it is said on stderr by the verb's name, once per
 * verb per process. No error frame goes out: what a user sees for a control
 * their engine lacks belongs to the surface that offers it.
 */
function engineMethod<K extends OptionalEngineMethod>(
  engine: SessionEngine | null,
  verb: RegistryVerb,
  method: K,
): NonNullable<SessionEngine[K]> | undefined {
  if (engine === null) return undefined;
  const fn = engine[method];
  if (typeof fn !== "function") {
    if (!droppedVerbs.has(verb)) {
      droppedVerbs.add(verb);
      console.error(`inbound verb ${verb} dropped: this engine has no ${method}`);
    }
    return undefined;
  }
  return (fn as (...args: never[]) => unknown).bind(engine) as NonNullable<SessionEngine[K]>;
}

/** Forget which verbs were logged as dropped, so a test starts from a fresh process's state. */
export function resetDroppedVerbsForTest(): void {
  droppedVerbs.clear();
}

/** Wrap a rejected fire-and-forget handler in a recoverable `error` frame. */
function reportAsync(
  promise: Promise<unknown> | void,
  label: string,
  writeLine: (msg: OutboundMessage) => void,
): void {
  if (promise instanceof Promise) {
    promise.catch((err) => {
      console.error(`${label}:`, err);
      // The frame goes out through the injected `writeLine` (the ctx's, so a
      // test can capture it); the builder is what logs the site beside it.
      writeLine(errorFrame("inbound_dispatch", `${label}: ${err}`, true));
    });
  }
}

/**
 * The verb registry. Exported so a coverage test can assert it has an entry for
 * every non-special verb in {@link INBOUND_VERBS} — a verb added to the shared
 * contract but not here would otherwise dispatch to `undefined` at runtime.
 */
export const INBOUND_HANDLERS: InboundHandlers = {
  tool_approval: (msg, { engine }) =>
    engineMethod(engine, "tool_approval", "handleToolApproval")?.(msg),
  question_answer: (msg, { engine }) =>
    engineMethod(engine, "question_answer", "handleQuestionAnswer")?.(msg),
  interrupt: (msg, { engine }) =>
    engine?.handleInterrupt(msg.retract === true),
  permission_mode: (msg, { engine }) =>
    engineMethod(engine, "permission_mode", "handlePermissionMode")?.(msg),
  model_change: (msg, { engine }) =>
    engineMethod(engine, "model_change", "handleModelChange")?.(msg.model),
  model_override: (msg, { engine }) =>
    engineMethod(engine, "model_override", "handleModelOverride")?.(msg.model),

  // Reasoning-effort change ([#step-4]) — respawn-with-resume (no live control
  // verb in 2.1.158, [R07]). Fire-and-forget: awaiting would block the IPC loop
  // while killAndCleanup drains the old process.
  effort_change: (msg, { engine, writeLine }) =>
    reportAsync(
      engineMethod(engine, "effort_change", "handleEffortChange")?.(msg.effort),
      "Effort change failed",
      writeLine,
    ),

  // Grant a further folder live, through `apply_flag_settings` — no respawn.
  // Fire-and-forget like the others: the handler awaits claude's answer and
  // reports it, granted or refused, as a `directory_result` frame; only an
  // unexpected throw reaches `reportAsync`.
  add_directory: (msg, { engine, writeLine }) =>
    reportAsync(
      engineMethod(engine, "add_directory", "handleAddDirectory")?.(msg.directory),
      "Add directory failed",
      writeLine,
    ),

  // Take a granted folder back out, live or by a respawn in place; answered
  // the same way, on a `directory_result` with `op: "remove"`.
  remove_directory: (msg, { engine, writeLine }) =>
    reportAsync(
      engineMethod(engine, "remove_directory", "handleRemoveDirectory")?.(msg.directory),
      "Remove directory failed",
      writeLine,
    ),

  stop_task: (msg, { engine }) =>
    engineMethod(engine, "stop_task", "handleStopTask")?.(msg.task_id),

  // Withdraw a message sent mid-turn that claude has not taken in ([B06]).
  // claude's own `command_lifecycle` is the answer the deck reads.
  cancel_async_message: (msg, { engine }) =>
    engineMethod(engine, "cancel_async_message", "handleCancelAsyncMessage")?.(msg.submission_id),

  // End the session's every piece of work and respawn `--resume` ([P04]).
  // Fire-and-forget for the same reason the other respawns are: awaiting
  // would block the IPC loop behind the teardown's grace.
  stop_all_work: (msg, { engine, writeLine }) =>
    reportAsync(
      engineMethod(engine, "stop_all_work", "handleStopAllWork")?.(msg.task_ids ?? []),
      "Stop all work failed",
      writeLine,
    ),

  // Replay the session JSONL ([D12]). Fire-and-forget: runReplay's re-entrancy
  // guard drops a request that races an in-flight replay, and awaiting would
  // block the loop behind the replay tail.
  request_replay: (msg, { engine, sessionId }) => {
    if (!engine) {
      console.error("request_replay received before session initialized");
      return;
    }
    console.log(`[dev::replay::request] session_id=${sessionId}`);
    engine.runReplay(msg.window, msg.lineage, msg.relocation, msg.ask_id).catch((err) => {
      console.error("request_replay failed:", err);
    });
  },

  // Abort an in-flight replay (user cancelled a load-previous / load-all).
  // Synchronous + idempotent: `cancelReplay` is a no-op when nothing is
  // running, so a late cancel after the bracket already closed is harmless.
  cancel_replay: (_msg, { engine }) => {
    engine?.cancelReplay();
  },

  // Describe the turn as it now stands, and nothing older — a card whose
  // stores stood through a reconnect to the same tugcast ([B05]). Synchronous:
  // the snapshot is composed from turn state in one pass.
  request_inflight: (_msg, { engine }) => {
    engine?.requestInflight();
  },

  // `/rewind` diff-stat preview ([#step-7-1]). On throw, surface a failed
  // preview ack rather than an unhandled rejection.
  rewind_preview: (msg, { engine, writeLine }) => {
    engineMethod(engine, "rewind_preview", "handleRewindPreview")?.(msg).catch((err) => {
      console.error("Rewind preview failed:", err);
      writeLine({
        type: "rewind_preview_result",
        promptUuid: msg.promptUuid,
        canRewind: false,
        error: `Rewind preview failed: ${err}`,
        ipc_version: IPC_VERSION,
      });
    });
  },

  // `/rewind` apply ([#step-7-1]/[#step-7-2]). The handler emits its own
  // `rewind_result`; surface an unexpected throw as a failed ack.
  session_rewind: (msg, { engine, writeLine }) => {
    engineMethod(engine, "session_rewind", "handleSessionRewind")?.(msg).catch((err) => {
      console.error("Session rewind failed:", err);
      writeLine({
        type: "rewind_result",
        promptUuid: msg.promptUuid,
        scope: msg.scope,
        canRewind: false,
        error: `Session rewind failed: ${err}`,
        ipc_version: IPC_VERSION,
      });
    });
  },

  // `/skills` listing ([#step-12d]) — synchronous, idle-time, best-effort; the
  // response rides CODE_OUTPUT, relayed verbatim by tugcast.
  skills_inventory_query: (msg, { sessionId, projectDir, writeLine }) => {
    writeLine(
      buildSkillsInventory({
        sessionId,
        requestId: msg.request_id,
        claudeHome: claudeHomeFromEnv(),
        pluginDir: join(projectDir, "tugplug"),
      }),
    );
  },

  // `/hooks` listing ([#step-12c]) — same shape as skills.
  hooks_query: (msg, { sessionId, projectDir, writeLine }) => {
    writeLine(
      buildHooksInventory({
        sessionId,
        requestId: msg.request_id,
        claudeHome: claudeHomeFromEnv(),
        cwd: projectDir,
      }),
    );
  },

  session_command: (msg, { engine, writeLine }) => {
    reportAsync(
      engineMethod(engine, "session_command", "handleSessionCommand")?.(msg.command, msg.stage),
      "Session command failed",
      writeLine,
    );
  },

  // `/btw` side question — forward as a `side_question` control-request on
  // Claude's stdin; the correlated `control_response` becomes a
  // `side_question_answer` frame. Turn-state-independent (idle or mid-turn).
  side_question: (msg, { engine }) =>
    engineMethod(engine, "side_question", "handleSideQuestion")?.(msg),

  // After an engine switch, the turns of the line this engine has not seen:
  // tugcast sends them before the first `user_message` it forwards.
  engine_handover: (msg, { engine }) =>
    void engineMethod(engine, "engine_handover", "handleHandover")?.(msg),
};

/**
 * Route a registry verb to its handler. `msg` is any inbound message except the
 * two special-cased verbs (`main.ts` handles those before calling this). The
 * lookup narrows by `msg.type`; the `as` bridges TS's inability to correlate
 * the keyed handler with the narrowed payload (the map type guarantees it).
 */
export function dispatchInbound(
  msg: Extract<InboundMessage, { type: RegistryVerb }>,
  ctx: InboundDispatchCtx,
): void {
  const handler = INBOUND_HANDLERS[msg.type] as (
    m: typeof msg,
    c: InboundDispatchCtx,
  ) => void;
  handler(msg, ctx);
}
