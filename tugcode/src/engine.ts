/**
 * engine — what tugcode asks of the thing that runs a session.
 *
 * `main.ts` holds one {@link SessionEngine} and routes every inbound verb to
 * it; it does not know which engine it holds. Two implement it today:
 * `SessionManager`, which runs a session on Claude Code, and
 * `StubReplayEngine`, which plays a recorded transcript for tests.
 *
 * The required part is what every engine must do for a card to work at all:
 * answer the handshake, take a user message, stop a turn, describe the turn in
 * flight, read the session back and stop reading it, and shut down. The rest
 * is optional, because it is what only some engines can do (rewind, a side
 * question, granting a folder, stopping a task). A verb whose method an
 * engine lacks is dropped, the same as a verb that arrives before any engine
 * exists.
 *
 * @module engine
 */

import type { InboundMessage } from "@tugproto/inbound";
import type {
  EngineHandover,
  PermissionModeMessage,
  QuestionAnswer,
  ReplayLineageEntry,
  ReplayRelocationOrigin,
  ReplayWindow,
  RewindPreview,
  SessionRewind,
  SessionStageSpec,
  SideQuestion,
  ToolApproval,
  UserMessage,
} from "./types.ts";

/**
 * What became of a user message. `"exhausted"` says the engine can take no
 * more and the session is over: tugcode shuts down with a failure code.
 */
export type UserMessageOutcome = "taken" | "exhausted";

export interface SessionEngine {
  // ---- Required --------------------------------------------------------

  /**
   * Answer `protocol_init` (already checked for its version): put the
   * `protocol_ack` and the session's opening frames on the wire and start
   * whatever the engine runs on.
   */
  handshake(version: number): Promise<void>;

  /**
   * Take one user message. The IPC loop awaits the result before it reads the
   * next line, so an engine whose turn takes time returns at once and reports
   * its own failure as an `error` frame.
   */
  submitUserMessage(msg: UserMessage): UserMessageOutcome | Promise<UserMessageOutcome>;

  /** Stop the turn in flight; `retract` takes back a message not yet taken in. */
  handleInterrupt(retract: boolean): void;

  /** Describe the turn as it now stands — the `request_inflight` verb. */
  requestInflight(): void;

  /** Read the session back onto the wire — the `request_replay` verb. */
  runReplay(
    window?: ReplayWindow,
    lineage?: ReplayLineageEntry[],
    relocation?: ReplayRelocationOrigin,
    askId?: string,
  ): Promise<void>;

  /** Stop a read in flight, if any — the `cancel_replay` verb. */
  cancelReplay(): void;

  /** End the session's work so tugcode can exit; `graceMs` bounds the wait. */
  shutdown(opts?: { graceMs?: number }): Promise<void>;

  // ---- Optional --------------------------------------------------------

  handleToolApproval?(msg: ToolApproval): void;
  handleQuestionAnswer?(msg: QuestionAnswer): void;
  handlePermissionMode?(msg: PermissionModeMessage): void;
  handleModelChange?(model: string): void;
  handleModelOverride?(model: string | null): void;
  handleEffortChange?(effort: string): Promise<void>;
  handleAddDirectory?(directory: string): Promise<void>;
  handleRemoveDirectory?(directory: string): Promise<void>;
  handleStopTask?(taskId: string): void;
  handleCancelAsyncMessage?(submissionId: string): void;
  handleStopAllWork?(taskIds: string[]): Promise<void>;
  handleRewindPreview?(msg: RewindPreview): Promise<void>;
  handleSessionRewind?(msg: SessionRewind): Promise<void>;
  handleSessionCommand?(command: "fork" | "continue" | "new", stage?: SessionStageSpec): Promise<void>;
  handleSideQuestion?(msg: SideQuestion): void;
  /** Take the turns of the line this engine has not seen, after a switch. */
  handleHandover?(msg: EngineHandover): Promise<void> | void;
}

/** The methods every engine has. */
export type RequiredEngineMethod =
  | "handshake"
  | "submitUserMessage"
  | "handleInterrupt"
  | "requestInflight"
  | "runReplay"
  | "cancelReplay"
  | "shutdown";

export const REQUIRED_ENGINE_METHODS: readonly RequiredEngineMethod[] = [
  "handshake",
  "submitUserMessage",
  "handleInterrupt",
  "requestInflight",
  "runReplay",
  "cancelReplay",
  "shutdown",
];

/**
 * Which engine method answers each inbound verb, or `null` for a verb tugcode
 * answers without an engine. Keyed by every verb of the shared contract, so a
 * verb added there without a home here fails `tsc`.
 */
export const VERB_ENGINE_METHODS: Record<InboundMessage["type"], keyof SessionEngine | null> = {
  protocol_init: "handshake",
  user_message: "submitUserMessage",
  tool_approval: "handleToolApproval",
  question_answer: "handleQuestionAnswer",
  interrupt: "handleInterrupt",
  permission_mode: "handlePermissionMode",
  model_change: "handleModelChange",
  model_override: "handleModelOverride",
  effort_change: "handleEffortChange",
  add_directory: "handleAddDirectory",
  remove_directory: "handleRemoveDirectory",
  stop_task: "handleStopTask",
  cancel_async_message: "handleCancelAsyncMessage",
  stop_all_work: "handleStopAllWork",
  request_replay: "runReplay",
  cancel_replay: "cancelReplay",
  request_inflight: "requestInflight",
  rewind_preview: "handleRewindPreview",
  session_rewind: "handleSessionRewind",
  skills_inventory_query: null,
  hooks_query: null,
  session_command: "handleSessionCommand",
  side_question: "handleSideQuestion",
  engine_handover: "handleHandover",
};
