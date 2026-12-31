/**
 * tugproto/outbound — the tugcode → client CODE_OUTPUT frame contract,
 * authored ONCE and imported by both tugcode (the emitter) and tugdeck (the
 * reducer). tugcode's `types.ts` re-exports everything here so its call sites
 * keep importing from `./types.ts`.
 *
 * The tag vocabulary is one list ({@link OUTBOUND_TAGS}); a compile-time check
 * below fails if it and the {@link OutboundMessage} union disagree. Every frame
 * carries `ipc_version`, stamped from {@link IPC_VERSION}.
 *
 * Pure types + pure constants — no React, no DOM, no Node/Bun API.
 *
 * @module tugproto/outbound
 */

import type { ContentBlock } from "./inbound";

/** IPC version stamped onto every emitted {@link OutboundMessage}. */
export const IPC_VERSION = 2;

/**
 * Legacy wire-shape attachment — used only on the journal-projection
 * path (`derive_legacy_journal_view` in tugcast and
 * `buildContentBlocksFromLegacyJournal` here). The live user_message
 * frame carries {@link ContentBlock}[] directly; this shape exists for
 * the never-drop synthetic emit path that bridges the gap between
 * submit and JSONL ack and reads from the tugcast journal's legacy
 * `text` + `attachments` columns.
 */
export interface Attachment {
  filename: string;
  content: string; // text or base64
  media_type: string; // MIME type
}

export interface QuestionDef {
  id: string;
  text: string;
  type: "single_choice" | "multi_choice" | "text";
  options?: Array<{ label: string; description?: string }>;
}

// Outbound message types (tugcode stdout → tugcast)
// ipc_version is required per D15 (#d15-ipc-version). Always set to 2.

export interface ProtocolAck {
  type: "protocol_ack";
  version: number;
  session_id: string;
  ipc_version: number;
}

export interface SessionInit {
  type: "session_init";
  session_id: string;
  ipc_version: number;
}

export interface AssistantText {
  type: "assistant_text";
  msg_id: string;
  /**
   * Position of this text block within its message (the `index` from
   * the wire's `content_block_start { index }` for the block this
   * delta belongs to). Within a single `message_start`, blocks are
   * numbered 0, 1, 2, ... in arrival order; index resets to 0 at the
   * next `message_start`. The reducer uses `(msg_id, block_index)` as
   * the mint key: a new `content_block_start` mints a Message,
   * subsequent deltas with the same pair append to it.
   *
   * Synthetic emissions (slash-command output, the consolidated
   * mid-turn snapshot, terminal emissions from top-level `assistant`
   * snapshots) carry `block_index: 0` paired with a preceding
   * synthetic `content_block_start { block_index: 0, kind: "text" }`
   * so the reducer's mint path is uniform across live, replay, and
   * synthetic.
   */
  block_index: number;
  seq: number;
  rev: number;
  text: string;
  is_partial: boolean;
  status: string;
  ipc_version: number;
}

export interface ToolUse {
  type: "tool_use";
  msg_id: string;
  seq: number;
  tool_name: string;
  tool_use_id: string;
  input: object;
  /**
   * Set when this call was made by a subagent — the parent `Agent`
   * `tool_use.id`. The live path stamps it onto the forwarded frame from
   * `parent_tool_use_id` on the stream event; the resume path stamps it on
   * children synthesized from a subagent transcript. The reducer links the
   * child under its parent Agent from this field.
   */
  parent_tool_use_id?: string;
  /**
   * Original JSONL entry time (epoch ms) of the call's `tool_use` block.
   * Set only on the resume/replay path so the reducer can reconstruct the
   * call's wall time (`tool_result.timestamp − tool_use.timestamp`) from
   * the persisted transcript. Live frames omit it — the reducer's own
   * clock anchors cover the live case.
   */
  timestamp?: number;
  ipc_version: number;
}

export interface ToolResult {
  type: "tool_result";
  tool_use_id: string;
  output: string;
  is_error: boolean;
  /**
   * The call never ran: Auto refused it, and `output` is why. Codex only. The
   * journal keeps it, so a resumed session's judge knows the call for blocked
   * and not for one that failed.
   */
  blocked?: true;
  /**
   * Original JSONL entry time (epoch ms) of the `tool_result` block.
   * Replay-only, paired with {@link ToolUse.timestamp} to recover the
   * call's wall time on resume; live frames omit it.
   */
  timestamp?: number;
  ipc_version: number;
}

/**
 * Live progress for an in-flight tool call, derived from the streaming
 * `input_json_delta` fragments claude emits while assembling a tool's
 * argument JSON. Emitted for every tool when the `file_path` arrives or the
 * `content` gains a line, and otherwise as the argument grows by a kilobyte
 * and a second, so a short call may arrive whole and send none.
 *
 * Display-only telemetry: the authoritative tool input still arrives on the
 * terminal `tool_use` frame. The deck keeps the latest frame of a call being
 * written, for the line that says what a turn is doing; tugcast's session
 * digester (`feeds/session_digest.rs`) narrates the ones that name a file or
 * count lines.
 */
export interface ToolInputProgress {
  type: "tool_input_progress";
  msg_id: string;
  seq: number;
  block_index: number;
  tool_use_id: string;
  tool_name: string;
  /** Cumulative bytes of partial argument JSON streamed so far. */
  bytes: number;
  /** Best-effort newlines seen inside the `content` field (0 if none yet). */
  content_lines: number;
  /** `file_path` argument once its value has finished streaming, else null. */
  file_path: string | null;
  /** The parent `Agent` call's id, on a subagent's call. */
  parent_tool_use_id?: string;
  ipc_version: number;
}

export interface ToolApprovalRequest {
  type: "tool_approval_request";
  request_id: string;
  tool_name: string;
  input: object;
  ipc_version: number;
}

export interface Question {
  type: "question";
  request_id: string;
  questions: QuestionDef[];
  ipc_version: number;
}

/**
 * Per-turn telemetry block — the persistable cost + multi-clock
 * timing snapshot the reducer commits onto `TurnEntry` at
 * `turn_complete`. Mirrors the tugdeck `TurnTelemetry` shape (see
 * `tugdeck/src/lib/code-session-store/telemetry.ts`). Used in two
 * places on the wire:
 *
 *  - inlined onto a replayed `TurnComplete` by the tugcast supervisor
 *    (the supervisor reads it from its sqlite SessionLedger and
 *    attaches it so the client reducer's merge function adopts the
 *    persisted values), and
 *  - carried on an inbound `RecordTurnTelemetry` from tugdeck so the
 *    supervisor can persist it for the next reload.
 *
 * Round-trip-stable: every field is a primitive scalar; nullable
 * fields are `number | null` per the data model.
 *
 * Field semantics live with the source of truth in tugdeck's
 * `TurnTelemetry` and `TurnEntry`. This type carries the wire shape
 * only; tugcode does not interpret any field.
 */
export interface TurnTelemetry {
  cost: TurnCost;
  wallClockMs: number;
  awaitingApprovalMs: number;
  transportDowntimeMs: number;
  activeMs: number;
  ttftMs: number | null;
  ttftcMs: number | null;
  reconnectCount: number;
  maxStreamGapMs: number;
  /**
   * `window(0)` — the session's resident context before any turn.
   * Session-level: every turn carries the same value (the reducer keeps
   * the first non-null). On the replay path tugcode derives it from the
   * first assistant entry's input-baseline usage; the reducer restores
   * `sessionInitTokens` from it (`event.telemetry?.sessionInitTokens`).
   * `null` when no usage anchors the session.
   */
  sessionInitTokens: number | null;
  /**
   * The turn's terminal classification. Carried on the persisted block
   * so a resumed turn recovers its original outcome; tugcode's replay
   * sets `"complete"` for a clean terminal `stop_reason` and
   * `"interrupted"` for an orphan/EOF synthesis. Optional — the reducer
   * falls back to its `event.result`-derived reason when absent.
   */
  turnEndReason?: TurnEndReason;
  /**
   * When the card saw the turn end, epoch milliseconds. tugcast puts it on a
   * replayed turn from the ledger, and it is what the reducer ends the turn
   * at in place of {@link TurnComplete.timestamp}: the time claude wrote its
   * last record is a little earlier, and a prompt pressed between the two was
   * pressed while the turn ran. Absent on a turn the ledger holds no row for.
   */
  endedAt?: number;
}

/**
 * Per-turn terminal classification — mirrors tugdeck's `TurnEndReason`.
 * tugcode's replay path only ever emits `"complete"` / `"interrupted"`;
 * `"error"` / `"transport_lost"` arise only on the live reducer path.
 */
export type TurnEndReason =
  | "complete"
  | "interrupted"
  | "error"
  | "transport_lost";

/**
 * Cost subfield of {@link TurnTelemetry}. Field names match
 * tugdeck's `TurnCost` interface (camelCase, not the snake_case
 * `cost_update.usage.*` wire shape — that conversion happens
 * client-side in `extractTurnCost`).
 */
export interface TurnCost {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  totalCostUsd: number;
}

export interface TurnComplete {
  type: "turn_complete";
  msg_id: string;
  seq: number;
  result: string;
  /** The turn's result was an API error rather than a response; absent otherwise. */
  is_api_error?: boolean;
  /**
   * The turn was refused at a usage limit: Claude Code answered it with a
   * synthetic `rate_limit` error message instead of a reply. Absent on every
   * other turn. tugcast reads it to stop an arc for the limit and to arm an
   * automatic resume at the reset.
   */
  usage_limit?: TurnUsageLimit;
  /**
   * Why an engine other than Claude Code failed the turn: the engine's own
   * error kind (Codex's `codexErrorInfo` variant, such as
   * `"httpConnectionFailed"`) and the upstream HTTP status when it reported
   * one. tugcast reads it to tell a refused sign-in from any other failure.
   * Claude never sets it.
   */
  engine_error?: { kind: string; http_status?: number };
  /**
   * Optional per-turn telemetry payload. Populated only on replay
   * (tugcast supervisor attaches it from the SessionLedger when
   * resuming a session). Live `turn_complete` frames from tugcode
   * never carry it — the client reducer derives telemetry from
   * in-memory clock anchors + cost snapshots on the live path. See
   * plan `#step-20-3-3` / `#step-20-3-4`.
   */
  telemetry?: TurnTelemetry;
  /**
   * Optional original wall-clock timestamp (epoch milliseconds) of
   * the turn's last JSONL entry. Set
   * only on the replay path so the reducer can stamp the committed
   * `TurnEntry.endedAt` with the original completion time instead of
   * `Date.now()` (the replay-emission time). Live `turn_complete`
   * frames omit it — the reducer falls back to `Date.now()` for live
   * turns.
   */
  timestamp?: number;
  ipc_version: number;
}

export interface TurnCancelled {
  type: "turn_cancelled";
  msg_id: string;
  seq: number;
  partial_result: string;
  /**
   * The cancel was tugcode recovering a wedged claude rather than the user
   * cancelling; absent otherwise. Both reach the same emit sites through one
   * `ActiveTurn.interrupted` flag, so without this the two are
   * indistinguishable on the wire — and a consumer that reads every cancel as
   * the user taking their card back would act on a session that is still
   * alive and still working. An older frame carries no field and reads as a
   * user cancel, which is what every frame before this was.
   */
  is_recovery?: boolean;
  ipc_version: number;
}

/**
 * The receipt for an interrupt that found nothing to interrupt.
 *
 * `handleInterrupt` has two early returns — no claude process, and no active
 * turn — and both used to end in a bare `console.log`. An inbound verb that
 * can return without emitting is a silent early return, and the deck cannot
 * answer one: it sets `interruptInFlight` the moment the user presses Stop,
 * and has no way to tell "the interrupt is working" from "the interrupt
 * reached a bridge with nothing to do". Putting a deadline on the deck side
 * of every such verb is the alternative, and it is worse — a deadline is a
 * guess about how long an answer takes, while a receipt is the answer.
 *
 * `reason` says which early return it was. `no_process` is a card whose
 * claude is not up (between spawns, after a terminal exit); `no_turn` is a
 * live claude with no turn open, where the interrupt is still written to
 * stdin — harmless, and claude may act on it — but nothing can end, because
 * nothing was running.
 */
export interface InterruptNoop {
  type: "interrupt_noop";
  tug_session_id: string;
  reason: "no_process" | "no_turn";
  ipc_version: number;
}

/**
 * The emit sites an `error` frame can come from — the one frame family
 * that locks a card body, so the set is enumerated rather than left to
 * free-form strings. A new site adds a slug here; `emitErrorFrame` is the
 * only way to write the frame, so a site cannot forget to name itself.
 */
export type ErrorFrameSite =
  /** A stub-replay transcript that would not load at startup. */
  | "stub_transcript_load"
  /** A `protocol_init` naming a version this bridge does not speak. */
  | "protocol_version_unsupported"
  /** `prepareSession` threw on the resume path. */
  | "session_prepare_failed"
  /** The background claude spawn threw synchronously. */
  | "background_spawn_failed"
  /** `initialize()` threw on the fresh-session path. */
  | "session_init_failed"
  /** `handleUserMessage` rejected. */
  | "user_message_failed"
  /** A fire-and-forget inbound verb handler rejected. */
  | "inbound_dispatch"
  /** A slash command's `<local-command-stderr>` echoed back during replay. */
  | "local_command_stderr"
  /** claude exited after the handshake — a runtime crash the budget retries. */
  | "post_handshake_exit"
  /** claude exited during a fresh init. */
  | "fresh_init_exit"
  /** claude's stdout closed over a turn nobody had interrupted. */
  | "drain_eof_open_turn"
  /** A submit arrived after the drain had already observed EOF. */
  | "send_after_eof"
  /** A submit waited out its horizon on the cold-boot readiness gate. */
  | "send_ready_timeout"
  /** A submit waited out its horizon behind a respawn that never cleared. */
  | "send_respawn_timeout"
  /** The stub replay engine ran past the end of its transcript. */
  | "stub_replay_exhausted"
  /** `--engine` named an engine this build does not know. */
  | "unknown_engine"
  /** `codex app-server` could not be started, or refused the handshake. */
  | "codex_spawn_failed"
  /** `codex app-server` exited, or refused a request, after the handshake. */
  | "codex_protocol_error";

export interface ErrorEvent {
  type: "error";
  message: string;
  recoverable: boolean;
  /**
   * Which emit site wrote this frame. The deck's banner reads
   * "Protocol error" off the frame family alone, which asks whoever
   * sees it to read tugcode's source to learn what broke; the slug
   * names the code path instead, and rides the same string the
   * `tugcode.error_frame` lifecycle line carries.
   */
  site: ErrorFrameSite;
  ipc_version: number;
}

// ---------------------------------------------------------------------------
// New outbound IPC types (Step 2.1)
// ---------------------------------------------------------------------------

/**
 * Extended thinking text stream per D12 (#d12-extended-thinking).
 */
export interface ThinkingText {
  type: "thinking_text";
  msg_id: string;
  /** See {@link AssistantText.block_index} — same semantics. */
  block_index: number;
  seq: number;
  text: string;
  is_partial: boolean;
  status: string;
  ipc_version: number;
}

/**
 * Opens a content block within an assistant message. Emitted by tugcode's
 * `mapStreamEvent` at every wire `content_block_start`, and by `replay.ts`
 * + `emitInflightTurnFromActiveTurn` at every reconstructed block.
 *
 * The reducer mints a `Message` of the corresponding kind on receipt
 * and indexes by `(msg_id, block_index)` for subsequent delta lookup.
 *
 * Discriminated by `kind`: `tool_use_id` and `tool_name` are required
 * when `kind === "tool_use"` and forbidden otherwise — the union below
 * encodes this in the type system so nonsensical constructions are
 * compile errors.
 *
 * Idempotent on the reducer side: a `content_block_start` for an
 * already-minted `(msg_id, block_index)` is a no-op. This is what
 * makes the mid-turn replay snapshot pattern ([D07] § Mid-turn replay)
 * safe: the live path may have already minted before the disconnect;
 * the snapshot's re-emission must not duplicate-mint.
 */
export type ContentBlockStart =
  | ContentBlockStartText
  | ContentBlockStartThinking
  | ContentBlockStartToolUse;

export interface ContentBlockStartText {
  type: "content_block_start";
  msg_id: string;
  block_index: number;
  kind: "text";
  /** @see {@link ContentBlockStartToolUse.timestamp} */
  timestamp?: number;
  /**
   * Set when this text is Claude Code's own error message standing in for a
   * reply (a `"<synthetic>"` assistant message carrying `error`) — e.g.
   * "You've hit your session limit · resets 9:10pm". The deck renders the
   * block as a notice instead of prose. Absent on every ordinary reply.
   */
  api_error?: AssistantApiError;
  ipc_version: number;
}

/**
 * The error a synthetic assistant message stands for. `error` is the SDK's
 * class (`"rate_limit"`, `"billing_error"`, `"server_error"`, …).
 * `rate_limit_info` is the quota the error was raised against, when the
 * source carried it — the resume path reads it from the JSONL entry's
 * `apiErrorParams`; the live wire does not carry it, and the deck reads the
 * latest `rate_limit_event` instead.
 */
export interface AssistantApiError {
  error: string;
  rate_limit_info?: RateLimitInfo;
}

/**
 * What a turn refused at a usage limit knows about the limit: when it resets
 * (Unix epoch seconds) and which window it was (`"five_hour"`, `"seven_day"`,
 * …), both from the turn's latest `rate_limit_event`. Either is absent when
 * the refusal arrived with no quota to read it from.
 */
export interface TurnUsageLimit {
  resets_at?: number;
  rate_limit_type?: string;
}

export interface ContentBlockStartThinking {
  type: "content_block_start";
  msg_id: string;
  block_index: number;
  kind: "thinking";
  /** @see {@link ContentBlockStartToolUse.timestamp} */
  timestamp?: number;
  ipc_version: number;
}

export interface ContentBlockStartToolUse {
  type: "content_block_start";
  msg_id: string;
  block_index: number;
  kind: "tool_use";
  tool_use_id: string;
  tool_name: string;
  /**
   * Original JSONL entry time (epoch ms) of the entry this block came from.
   * Set only on the resume/replay path; live frames omit it, where the
   * reducer's own clock is already the honest answer.
   *
   * This event is what mints the reducer's Message, and the Message's
   * `createdAt` is what the committed transcript sorts on. Without this
   * field a replayed turn wears the relaunch wall-clock, which sorts it
   * after durable ink that genuinely followed it.
   */
  timestamp?: number;
  ipc_version: number;
}

/**
 * Forwarded control_request from claude stdout to tugcast frontend.
 */
export interface ControlRequestForward {
  type: "control_request_forward";
  request_id: string;
  tool_name: string;
  input: Record<string, unknown>;
  decision_reason?: string;
  permission_suggestions?: unknown[];
  blocked_path?: string;
  tool_use_id?: string;
  /**
   * Every file a patch approval covers, in the patch's order. An engine that
   * asks about a whole patch at once sends it; `tool_name`, `input` and
   * `tool_use_id` then repeat the first file.
   */
  changes?: ApprovalChange[];
  is_question: boolean;
  /**
   * Whether the turn waits for the answer. Absent means it does. `false` is
   * said of a question the agent works on past: it holds nothing, and stays
   * open after its turn ends until it is answered or closed.
   */
  holds_turn?: boolean;
  ipc_version: number;
}

/**
 * One file of a patch an approval asks about, as the tool use the transcript
 * draws for it. An `Edit` carries the file's unified diff in `input.diff`; a
 * `Write` carries the new file's text in `input.content`.
 */
export interface ApprovalChange {
  tool_name: string;
  tool_use_id: string;
  input: Record<string, unknown>;
}

/**
 * Every change of the live claude session id, announced with this one
 * frame, immediately BEFORE the `session_init` that records the new id
 * ([P05], Spec S02). tugcode owns the live id and is the only thing that can
 * see it change; tugcast attaches the new segment to the card's line by
 * reference and never carries identity on this wire.
 *
 * One frame for every kind — a rotation, a rewind-fork, a `--continue`, a
 * `--continue --fork-session`, a crash respawn that re-ids, and a plain
 * `/new` — because a second frame for one fact is a second thing to keep in
 * step, and a bare `session_init` with no announcement is the case that used
 * to leave a segment orphaned from its line.
 */
export interface SessionSegment {
  type: "session_segment";
  /** The session being left — claude's own id for it. */
  parentSessionId: string;
  /** The new claude session id this frame precedes the `session_init` of. */
  newSessionId: string;
  /**
   * What made the id change. Only `new` births a line; every other kind
   * joins the card's existing one — including `relocate`, a directory
   * change's fork, which joins the line the deck provisioned for it.
   */
  kind: "rotation" | "rewind" | "fork" | "continue" | "respawn" | "new" | "relocate";
  /** The rewound-to prompt uuid — the branch point. `rewind` only. */
  forkPoint?: string;
  /**
   * The stage label. `devise` / `review` / `implement` are the arc's three;
   * any other word is a rotation no arc is driving. `rotation` only, and
   * present on every one of them.
   */
  stage?: string;
  /** The model selector the rotation set, or empty for the account default. */
  model?: string;
  /**
   * The document the arc opened on, repo-relative. Absent on a rotation with
   * no arc behind it. The bridge's parser requires only `parentSessionId`,
   * `newSessionId`, and `kind`; every other field is optional there.
   */
  document?: string;
  /** The arc this rotation belongs to. Absent on a rotation with no arc behind it. */
  arc?: string;
  /**
   * The stage's opening prompt, echoed from the command so the deck opens the
   * turn it is about to watch. Absent on a stage the runner sent no prompt for.
   */
  prompt?: string;
  /**
   * The opening prompt's submission id, echoed from the command — the id
   * tugcast's turn latch names the turn by, so the cycle the deck opens here
   * and the latch reading on the session row name one turn. Absent on a stage
   * the runner sent no prompt for, and from an older tugcast.
   */
  submission_id?: string;
  /**
   * The inclusive step range a *continued* implement stage walks, `N-M`.
   * Absent on every other stage, which is what tells the transcript's divider
   * a continued stage from a first one ([P07], [B13]).
   */
  steps?: string;
  ipc_version: number;
}

/**
 * An in-place rewind finished: the live session's own JSONL was truncated
 * and its respawn has loaded, under the same id.
 *
 * A forking rewind needs no frame of its own, because its new segment is
 * announced by {@link SessionSegment} and recorded at the `session_init`
 * after it. An in-place rewind changes no id, so without this nothing tells
 * tugcast that the segment's turn count and last prompt just dropped, and the
 * ledger row keeps the rewound-away values until the next turn ends. The deck
 * does not read it.
 */
export interface SessionRewound {
  type: "session_rewound";
  /** Claude's id for the session whose file was truncated. */
  sessionId: string;
  ipc_version: number;
}

/**
 * A stage boundary *replayed* — the divider half of a rotation
 * {@link SessionSegment}, with none of the identity half.
 *
 * A live rotation is two facts at once: a new segment joined the card's line
 * (which tugcast records, along with an `arc-stage` line), and a boundary
 * happened (which the transcript draws). On restore only the second is true —
 * the sessions started long ago and are already recorded — so replay emits its
 * own frame rather than re-emitting `session_segment`. Re-using that type
 * would make the relay re-record a segment and append a duplicate `arc-stage`
 * line for a rotation that already happened.
 *
 * The deck folds this into the same transcript divider a rotation
 * produces.
 */
export interface ReplayStage {
  type: "replay_stage";
  /** Which stage of the arc the following turns belong to. */
  stage: string;
  /** The model selector the rotation set, or empty for the account default. */
  model: string;
  /** The document the arc opened on, repo-relative. */
  document: string;
  /** The name the arc is keyed by. */
  arc: string;
  ipc_version: number;
}

/**
 * A directory change *replayed* — the `Directory changed` divider. One per
 * replay: after the parent's turns while the fork is unwritten, or before the
 * first prompt the parent does not hold once it is. Like {@link ReplayStage},
 * its own frame rather than a re-emitted `session_segment`, because the
 * segment was recorded when the move happened and must not be recorded again.
 */
export interface ReplayRelocation {
  type: "replay_relocation";
  /** The directory the conversation came from. */
  from_dir: string;
  /** The directory it moved to — this session's own. */
  to_dir: string;
  ipc_version: number;
}

/**
 * The auto-generated session title claude writes as an `ai-title` record.
 *
 * The record lands in the session JSONL, so the external scan has always been
 * able to read it — but only on the next scan, which meant a title could be
 * hours stale. This frame forwards it the moment it arrives. tugcast writes it
 * to `sessions.name` only when `name_user_set = 0`: a `/rename` is the user's
 * word and an auto title never overwrites it.
 */
export interface SessionTitle {
  type: "session_title";
  title: string;
}

/**
 * System init metadata forwarded to tugcast for UI population.
 *
 * `version` is optional and is included only when the source actually
 * knows the running Claude Code version. The live init path
 * (`session.ts` `case "system"` / `subtype === "init"`) reads
 * `event.claude_code_version` from claude's own init event and
 * includes it when present. The replay path
 * (`replay.ts` synthesized `system_metadata` from JSONL) NEVER
 * includes it — the JSONL doesn't carry the Claude Code version.
 * Treating absence as "no signal" (instead of `""` as "empty
 * signal") lets the downstream `session_metadata_merge` preserve
 * whatever real version the ledger already has, and lets the
 * frontend's `??` fallback chain fire correctly when the live init
 * hasn't landed yet.
 */
export interface SystemMetadata {
  type: "system_metadata";
  cwd: string;
  ipc_version: number;
  // Content fields are optional: a frame may carry only what its emitter
  // knows. The full frame (forwarded from claude's `system/init`) supplies
  // all of them; the spawn-time `cwd`-only frame ([#step-12a]) omits the
  // rest, and tugcast's field-aware merge (`session_metadata_merge.rs` —
  // non-empty incoming wins, else keep current) fills them from claude's
  // real frame once it lands. Emitting empty strings here instead would
  // clobber the model / permission-mode chips, so the fields are absent.
  session_id?: string;
  tools?: unknown[];
  model?: string;
  permissionMode?: string;
  slash_commands?: unknown[];
  plugins?: unknown[];
  agents?: unknown[];
  skills?: unknown[];
  mcp_servers?: unknown[];
  version?: string;
  output_style?: string;
  fast_mode_state?: string;
  apiKeySource?: string;
  /**
   * The folders the session may read and write beyond its project
   * directory, the Tug data root excluded (it is plumbing every spawn
   * grants). Claude's `system/init` reports them; tugcode also sends its
   * own list on the spawn-time frame and after every granted
   * `add_directory` or `remove_directory`, since Claude reports nothing
   * between turns. Present means the whole list, so an empty one is
   * "none"; absent says nothing and tugcast's merge keeps the list it holds.
   */
  additional_directories?: string[];
  /**
   * The engine the session runs on (`"claude"` today), from tugcode's
   * `--engine`. tugcode names it on the spawn-time frame, the first of every
   * spawn, and tugcast's merge keeps it while later frames omit it; a session
   * with none (one recorded before the field) reads as Claude.
   */
  engine?: string;
  /**
   * The OpenAI account this process was started on: the ChatGPT plan, or an
   * API key. Codex cannot say which, so tugcode does, on every frame of a
   * Codex session; tugcast's merge keeps it, so a session read back from the
   * ledger still names the account it last ran on. Absent on Claude, and on a
   * Codex session recorded before the field, which was on the plan.
   */
  account?: "plan" | "key";
}

/**
 * One model offered by the `initialize` control-response `models` list.
 * The picker ([#step-2b]) reads `value` (the `--model` selector) and
 * `displayName` (the user-facing label); `description` is the optional
 * subtitle. `models[0]` is the account default by convention
 * (`value: "default"`, `displayName: "Default (recommended)"`), so the
 * model chip falls back to its `displayName` for a new no-`--model`
 * session.
 *
 * `supportsEffort` + `supportedEffortLevels` are the reasoning-effort
 * capability for this model, surfaced for the Z4B effort chip ([#step-4]):
 * `supportsEffort` is absent on the wire when the model does not support
 * effort (e.g. haiku), and `supportedEffortLevels` VARIES by model (opus
 * supports `low|medium|high|xhigh|max`, sonnet drops `xhigh`). The remaining
 * wire fields (`supportsAdaptiveThinking`, … ) are still dropped per the
 * strict-shape policy; re-add when a consumer needs them.
 */
export interface CapabilityModel {
  value: string;
  displayName: string;
  description?: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: string[];
}

/**
 * One slash command from the `initialize` control-response `commands`
 * list — the turn-free catalog the slash popup + allowlist consume.
 */
export interface CapabilityCommand {
  name: string;
  description?: string;
  argumentHint?: string;
}

/**
 * What every one of Tug's own commands is named under, on every engine
 * (`tuglaws/slash-commands.md`).
 */
export const TUG_COMMAND_PREFIX = "tugplug:";

/**
 * A feature the Session card's chrome shows only on an engine that claims
 * it. Claude Code claims the seven in {@link CLAUDE_ENGINE_FEATURES}; Codex
 * claims the two in {@link CODEX_ENGINE_FEATURES}. The deck gates on the
 * claim, never on the engine's name, so a later port flips a claim and
 * nothing else. Every value has its row in `tuglaws/engine-divergences.md`.
 */
export type EngineFeature =
  | "rewind"
  | "side_question"
  | "claude_sheets"
  | "claude_slash_commands"
  | "plan_approval"
  | "plan_usage"
  | "auto_review"
  | "tool_output_stream";

/** Every {@link EngineFeature}, in a fixed order. */
export const ENGINE_FEATURES: readonly EngineFeature[] = [
  "rewind",
  "side_question",
  "claude_sheets",
  "claude_slash_commands",
  "plan_approval",
  "plan_usage",
  "auto_review",
  "tool_output_stream",
];

/**
 * What Claude Code claims: every feature but the output stream, which it
 * does not offer (a Bash call's output arrives whole, in its `tool_result`).
 */
export const CLAUDE_ENGINE_FEATURES: readonly EngineFeature[] = ENGINE_FEATURES.filter(
  (feature) => feature !== "tool_output_stream",
);

/** What Codex claims: Auto's judge, which Tug runs there, and the output stream. */
export const CODEX_ENGINE_FEATURES: readonly EngineFeature[] = ["auto_review", "tool_output_stream"];

/**
 * Turn-free session capabilities, parsed from claude's `initialize`
 * control-response and emitted once per spawn. Distinct from
 * `system_metadata` (which only lands after the first user turn and
 * carries the *live current* model / version / mode): `initialize`
 * answers immediately at spawn but carries only *capabilities* — the
 * available model list, the command catalog, agents, output styles, and
 * account info — NOT the exact current model id / version / mode. The
 * frontend uses `models` for the picker and the default-model label.
 */
export interface SessionCapabilities {
  type: "session_capabilities";
  models: CapabilityModel[];
  commands: CapabilityCommand[];
  agents: string[];
  available_output_styles: string[];
  output_style: string;
  account: Record<string, unknown> | null;
  /**
   * The session's current reasoning-effort level ([#step-4]), or `null` when
   * no `--effort` override is in force (the model runs at its built-in
   * default, which claude does NOT expose on the wire). tugcode owns the
   * `--effort` spawn flag, so it — not claude's `initialize` response, which
   * carries no current-effort field — is the authority for this value.
   */
  effort: string | null;
  /**
   * The Claude Code CLI version (e.g. `"2.1.195"`), or `null` when it could
   * not be resolved. claude's `initialize` response does NOT carry a version
   * (only the post-turn `system/init` does), so tugcode sources it locally by
   * running `claude --version` at spawn and folds it into the handshake — the
   * same locally-augmented-handshake pattern as the bundled plugin commands.
   * This makes the frontend's Claude Code badge correct from the drop instead
   * of showing "?" until the first turn.
   */
  version: string | null;
  /**
   * The features this engine claims ({@link EngineFeature}). The deck shows a
   * gated surface only when its feature is here.
   */
  features: EngineFeature[];
  ipc_version: number;
}

/**
 * Cost and usage summary emitted after each turn completes per PN-19.
 *
 * `usage` carries the turn's LAST tool-loop iteration's `usage` — the
 * most recent `message_delta` of the turn (or last `message_start`
 * when the turn produced no `message_delta`; `{}` for a fully
 * degenerate turn). It is NOT `result.usage`: `result.usage` is the
 * SUM of `usage` across every API call of the turn, so a turn making
 * K tool calls re-reads the (cached) context K times and over-counts
 * by ~K×. The last iteration's `input + cache_read + cache_creation +
 * output` IS the resident context window after the turn — the figure
 * the client's per-turn / context surfaces need.
 *
 * `total_cost_usd` and `num_turns` are unchanged — those genuinely
 * accumulate across the session and are read straight off the `result`
 * event. `total_cost_usd` is `null` when the turn is billed and nothing says
 * how much: a Codex session on an API key.
 */
export interface CostUpdate {
  type: "cost_update";
  total_cost_usd: number | null;
  num_turns: number;
  duration_ms: number;
  duration_api_ms: number;
  usage: Record<string, unknown>;
  modelUsage: Record<string, unknown>;
  /**
   * Tool calls the turn denied — by a permission rule OR the auto-mode
   * classifier — lifted verbatim from the `result` event's
   * `permission_denials` (`{ tool_name, tool_use_id, tool_input }` each).
   * Empty/omitted for a turn with no denials. The session card accumulates these
   * per session for its `/permissions` Recently-denied tab. Captured shape:
   * the transport-exploration record.
   */
  permission_denials?: unknown[];
  ipc_version: number;
}

/**
 * Live intra-turn token usage, emitted from the streaming
 * `message_start` / `message_delta` events of the in-flight turn —
 * one frame per event, so the client's `Tokens` / `Context` status
 * cells can climb mid-turn instead of sitting frozen until the
 * terminal `cost_update`.
 *
 * `usage` is the same four-token shape `cost_update` carries
 * (`input_tokens` / `output_tokens` / `cache_creation_input_tokens` /
 * `cache_read_input_tokens`); both `message_start` and `message_delta`
 * carry the complete four fields (verified against live wire data).
 * `msg_id` is claude's `message.id`.
 *
 * `observedInput` (`input + cache_read + cache_creation`) grows
 * monotonically across a turn's API calls — each call re-reads the
 * prior call's context plus its own output and tool result. So the
 * MOST RECENT frame is always the current window; the client keeps
 * the latest frame and does not accumulate across `msg_id`s. The
 * terminal `cost_update` carries this same last-iteration `usage` and
 * supersedes the live frame at turn-complete with no discontinuity.
 *
 * Display-only: drives no phase transition and is never persisted.
 */
export interface StreamingUsage {
  type: "streaming_usage";
  msg_id: string;
  usage: Record<string, unknown>;
  ipc_version: number;
}

/**
 * Stream-derived work sample for the ACTIVITY feed. tugcode is the single
 * authoritative interpreter of the claude stream (Q05); it accumulates
 * per-channel work in the live `ActiveTurn` and flushes one `activity_delta`
 * per 250 ms bin (Q06). tugcast's merger diverts these off CODE_OUTPUT onto
 * `FeedId::ACTIVITY`, splicing the `tug_session_id` (which tugcode does not
 * carry). No outbound allowlist gate applies.
 *
 * `channels` carries only the rate channels tugcode derives — `text`
 * (streamed prose + forming tool input), `tokens` (output-token velocity),
 * `tools` (foreground tool cadence), `subagents` (background agent cadence).
 * Only channels with a non-zero accumulation for the bin are present; a bin
 * with no activity is not emitted. The OS gauge channels (cpu/memory/disk)
 * ride the same feed but are produced cast-side, not here.
 */
export type ActivityChannel = "text" | "tokens" | "tools" | "subagents";

export interface ActivityDelta {
  type: "activity_delta";
  channels: Partial<Record<ActivityChannel, number>>;
  ipc_version: number;
}

/**
 * Compact context boundary marker. Emitted when claude's live stream
 * reports a `system`/`compact_boundary` — both auto-compaction at capacity
 * and a typed `/compact`, which dispatches over the stream-json bridge as a
 * plain user message and compacts in place under the same session id.
 * `trigger` / `pre_tokens` carry claude's `compactMetadata` when present so
 * the session-card divider can show the pre-compaction context size.
 */
export interface CompactBoundary {
  type: "compact_boundary";
  /** `"auto"` (capacity) | `"manual"` (/compact); absent if claude omits it. */
  trigger?: string;
  /**
   * Original JSONL entry time (epoch ms) of the boundary record. Set only on
   * the resume/replay path; live frames omit it, where the reducer's own
   * clock is honest. The divider note this event mints can open a turn's
   * Message list, making its `createdAt` the turn's sort key — a fabricated
   * value there walls every later replayed turn behind it (the incident-seven
   * shape).
   */
  timestamp?: number;
  /** Context token count just before compaction, when claude reports it. */
  pre_tokens?: number;
  /**
   * Claude's post-compaction CONVERSATION token count (summary + preserved
   * tail), when reported. This is BELOW the session base — not the resident
   * window — so tugdeck never renders it raw; it is an addend in the honest
   * total `sessionInitTokens + post_tokens` that drops the CONTEXT readout in
   * place without lagging until the next turn ([P01]).
   */
  post_tokens?: number;
  ipc_version: number;
}

/**
 * A compaction started or ended. Emitted live only, on each change: a
 * compaction streams nothing for as long as it runs, and `compact_boundary`
 * arrives only once it is over, so this is what lets a card say the session is
 * compacting while it is. `active: false` follows whether it succeeded or
 * failed. A turn's mid-turn snapshot carries `active: true` while one runs.
 */
export interface CompactionStatus {
  type: "compaction_status";
  active: boolean;
  ipc_version: number;
}

/**
 * The compaction summary text. Emitted right after `compact_boundary` on both
 * paths: live from the ordering-armed capture of the post-boundary synthetic
 * user event, and on replay from the JSONL's `isCompactSummary` user record.
 * The frontend feeds it into the carry-forward block. At most one per
 * compaction, always ordered after that compaction's boundary frame.
 */
export interface CompactSummary {
  type: "compact_summary";
  /** Verbatim summary string (claude's own framing text included; no Tug markers). */
  summary: string;
  ipc_version: number;
}

/**
 * Forward-compat catch-all. Emitted by `routeTopLevelEvent`'s default
 * branch when claude streams a top-level event type this tugcode build
 * doesn't translate, instead of silently dropping it. The frame carries
 * the raw `original_type` and a short hex preview of the payload so the
 * frontend can surface a soft warn banner without tugcode having to model
 * the unknown shape. The default-branch console log stays alongside for
 * operator visibility.
 */
export interface UnknownEvent {
  type: "unknown_event";
  /** The raw `type` claude sent that no case handled (`"unknown"` if absent). */
  original_type: string;
  /** First 64 bytes of the JSON-serialized payload, hex-encoded. */
  payload_hex_preview: string;
  ipc_version: number;
}

/**
 * Category identities the `context_breakdown` wire frame carries —
 * the *static* half of the `/context`-style breakdown.
 *
 * `messages` is intentionally absent: it is not a static, locally-
 * tokenizable category. tugdeck derives it feed-exact (`window -
 * sessionInit`) and appends it when assembling the popover breakdown.
 *
 * `autocompact_buffer` is conditional: present only when the user has
 * Claude Code's autocompact feature enabled.
 *
 * MCP is intentionally absent — Tug treats MCP as out of scope, so
 * no `mcp_tools` id ever appears.
 */
export type ContextBreakdownCategoryId =
  | "system_prompt"
  | "system_tools"
  | "custom_agents"
  | "memory_files"
  | "skills"
  | "autocompact_buffer";

/**
 * One category slice of the {@link ContextBreakdown} wire frame.
 */
export interface ContextBreakdownCategory {
  /** Identity for stable React keys + per-tone color mapping. */
  id: ContextBreakdownCategoryId;
  /** Display label (e.g. "System prompt"). */
  label: string;
  /** Per-category token count. Already calibrated when applicable. */
  tokens: number;
}

/**
 * The *static* half of a `/context`-style context breakdown — the
 * five session-stable categories (system prompt, tool schemas, custom
 * agents, memory files, skills) plus the conditional
 * `autocompact_buffer`. Emitted by tugcode at `session_init` (so the
 * Context surface populates the moment the session opens) and
 * re-emitted after every `cost_update` to refresh `context_max`;
 * consumed by tugdeck's reducer + popover. Persisted by the tugcast
 * supervisor to `context_breakdown_latest` (one row per session,
 * UPSERT) so the popover renders pre-populated on a fresh bind.
 *
 * This frame carries NO `messages` category and NO total — both are
 * feed-exact and assembled tugdeck-side: tugdeck scales these static
 * categories so they sum to the feed-exact `sessionInit`, then
 * appends `messages = window(latest) - sessionInit`.
 */
export interface ContextBreakdown {
  type: "context_breakdown";
  tug_session_id: string;
  /** Model's context-window cap (e.g. 200_000 for current sonnet/opus). */
  context_max: number;
  categories: ReadonlyArray<ContextBreakdownCategory>;
  /**
   * Set to `true` when the supervisor synthesizes this frame from the
   * persisted `context_breakdown_latest` row at bind time. The
   * tugdeck reducer uses the flag to suppress the redundant
   * `record_context_breakdown` round-trip — the row already exists,
   * re-persisting it would be a no-op write of the same bytes.
   *
   * Absent on live frames emitted by tugcode (the reducer dispatches
   * the persist effect for those as normal). The renderer ignores
   * the flag.
   */
  from_supervisor_attach?: boolean;
  ipc_version: number;
}

/**
 * One skill in the `/skills` inventory ([#step-12d]) — the read-only listing
 * of the **plugin + user** skills (the on-disk, user-manageable set, matching
 * Claude Code's own `/skills`; built-in skills live inside the claude package
 * and are intentionally excluded — they surface in `/context` instead).
 *
 * Every field is sourced by tugcode from the skill's `SKILL.md` (the same
 * files the context breakdown tokenizes): the display name, the frontmatter
 * description, the originating plugin (or user scope), the frontmatter token
 * estimate (what loads into the system prompt), and whether the skill is
 * plugin-managed (author-locked, edited via `/plugin`).
 */
export interface SkillInventoryEntry {
  /** Display name — `<plugin>:<name>` for plugin skills, bare for user skills. */
  name: string;
  /** One-line `description:` from the SKILL.md frontmatter; `""` when absent. */
  description: string;
  /** Originating plugin name, or `"user"` for `~/.claude/skills`. */
  source: string;
  /** Plugin skills are author-locked ("managed via /plugin"); user skills are not. */
  locked: boolean;
  /** Frontmatter token estimate — the per-skill cost loaded into the prompt. */
  tokens: number;
}

/**
 * tugcode → client answer to a {@link SkillsInventoryQuery} ([#step-12d]) —
 * the assembled plugin + user skill listing for the `/skills` sheet. Rides
 * tugcode's stdout, relayed verbatim by tugcast on `CODE_OUTPUT` (no Rust
 * routing, no ledger persistence). `request_id` correlates the answer to the
 * in-flight request so a stale reply is ignored.
 */
export interface SkillsInventory {
  type: "skills_inventory";
  tug_session_id: string;
  request_id: string;
  skills: ReadonlyArray<SkillInventoryEntry>;
  ipc_version: number;
}

/** One hook command under a matcher group — a `settings.json` `hooks` entry. */
export interface HookCommand {
  /** Hook kind, e.g. `"command"`. */
  type: string;
  /** The shell command to run (for `type: "command"`). */
  command?: string;
  /** Optional per-hook timeout in seconds. */
  timeout?: number;
}

/** A matcher group under a hook event — a tool-name matcher + its commands. */
export interface HookMatcherGroup {
  /** Tool-name matcher pattern (e.g. `"Bash"`, `"Edit|Write"`); absent = all. */
  matcher?: string;
  /** The hook commands that fire for this matcher. */
  hooks: HookCommand[];
}

/**
 * tugcode → client answer to a {@link HooksQuery} ([#step-12c]) — the hook
 * configuration merged across the user / project / local `settings.json`
 * files, keyed by event name (e.g. `"PreToolUse"`). Read-only: the `/hooks`
 * sheet displays it; edits happen in `settings.json`. Rides tugcode's stdout,
 * relayed verbatim by tugcast on `CODE_OUTPUT`.
 */
export interface HooksInventory {
  type: "hooks_inventory";
  tug_session_id: string;
  request_id: string;
  /** Event name → its matcher groups (concatenated across settings scopes). */
  events: Record<string, HookMatcherGroup[]>;
  ipc_version: number;
}

/**
 * tugcode → client answer to a {@link SideQuestion} `/btw` — the settled
 * one-shot reply Claude returned to a `side_question` control-request,
 * correlated back by `request_id`. Ephemeral and overlay-only: it is
 * deliberately **NOT** in `KNOWN_CODE_OUTPUT_TYPES`, so the code-session store
 * drops it and it never becomes a transcript row (upholds the side question's
 * "never enters history" contract and keeps replay/reload clean). Read instead
 * by tugdeck's dedicated per-session `SideQuestionStore` feed. `answer` is
 * `null` when Claude returned no response; `synthetic` flags a CLI-synthesized
 * answer (default `false`).
 */
export interface SideQuestionAnswer {
  type: "side_question_answer";
  tug_session_id: string;
  request_id: string;
  answer: string | null;
  synthetic: boolean;
  ipc_version: number;
}

/**
 * tugcode → client answer to an `add_directory` grant or a
 * `remove_directory` removal, told apart by `op`: whether it was done, and
 * the session's whole granted list afterwards.
 *
 * For an `add`, `ok` is `true` when claude accepted the
 * `apply_flag_settings` request that carried the folder, or the folder was
 * already granted, or claude was not yet up and the folder will ride the
 * first spawn's `--add-dir`. It is `false`, with `reason`, when the path is
 * not an absolute path to a directory or claude refused or did not answer
 * the request.
 *
 * For a `remove`, `ok` is `true` once claude no longer holds the folder:
 * claude accepted the request carrying the shorter list, or claude was
 * respawned in place without it, or claude was not up. It is `false`, with
 * `reason`, when the path is not absolute, the bridge never granted it, a
 * turn is running and the removal needs a respawn, or claude refused or did
 * not answer.
 *
 * `additional_directories` is tugcode's own list, the folders this session
 * was granted through the bridge in grant order, afterwards (unchanged by a
 * refusal). It is the confirmation between turns: claude emits no
 * `system:init` until the next turn, and that `init`'s
 * `additional_directories` is the authority that supersedes this one.
 *
 * Deliberately not an `error` frame, which puts the card in its errored
 * state: a refused folder is a caution, not a broken session.
 */
export interface DirectoryResult {
  type: "directory_result";
  /** Which request this answers: a grant or a removal. */
  op: "add" | "remove";
  tug_session_id: string;
  /** The folder the request named, as the client sent it. */
  directory: string;
  ok: boolean;
  /** Why the request was refused; present only when `ok` is false. */
  reason?: string;
  additional_directories: string[];
  ipc_version: number;
}

/**
 * The answer to a `stop_all_work` ([P12]): the session's claude was torn
 * down — tasks asked to stop, scheduled wakes cleared, its process group
 * swept — and respawned `--resume`. tugcast's supervisor clears the entry's
 * open jobs on this frame, because no closing edge for those jobs can ever
 * arrive from a claude that is gone and a respawn that never heard of them.
 *
 * Sent on the failure paths too: a teardown that half-worked still swept the
 * group, so the jobs are gone either way, and a wait that was never released
 * would only run to its ceiling and report a stop that did happen as one that
 * did not.
 */
export interface StopAllWorkDone {
  type: "stop_all_work_done";
  tug_session_id: string;
  ipc_version: number;
}

/**
 * API retry notification. Claude Code retries up to 10 times with exponential backoff.
 */
export interface ApiRetry {
  type: "api_retry";
  attempt: number;
  max_retries: number;
  retry_delay_ms: number;
  error_status: number | null;
  error: string;
  ipc_version: number;
}

/**
 * Model-refusal fallback. Claude Code's SDK retried a turn on a *different*
 * model after the originally-selected one declined (a non-fatal recovery —
 * `trigger: "refusal"`, `direction: "retry"`, e.g. `claude-fable-5` →
 * `claude-opus-4-8`). Display-only: the session card surfaces it as a one-shot
 * notice so the silent model swap is visible.
 */
export interface ModelRefusalFallback {
  type: "model_refusal_fallback";
  original_model: string;
  fallback_model: string;
  trigger: string;
  direction: string;
  ipc_version: number;
}

/**
 * A permission-mode change claude refused. tugcode sends a live
 * `set_permission_mode` for every `permission_mode` the deck asks for, and
 * claude can answer it with an error (bypass on a session not launched to
 * allow it, a mode it does not know). tugcode puts the session back in the
 * mode it was in and says so here, so the card can undo its optimistic chip
 * and tell the user the change they asked for did not happen.
 */
export interface PermissionModeRefused {
  type: "permission_mode_refused";
  /** The mode the deck asked for. */
  mode: string;
  /** The mode the session is in after the refusal. */
  current_mode: string;
  /** claude's own reason, verbatim. */
  error: string;
  /** claude's machine reason when it sent one (`bypass_not_launched`). */
  error_code?: string;
  ipc_version: number;
}

/**
 * Output truncation. An assistant message closed with `stop_reason:
 * "max_tokens"` — the response hit the output-token ceiling and was cut off,
 * not a clean `end_turn`. Display-only: the session card surfaces it as a one-shot
 * notice so a truncated turn doesn't read as a silent stop.
 */
export interface OutputTruncated {
  type: "output_truncated";
  ipc_version: number;
}

/**
 * `/goal` evaluator feedback. While a goal is active, claude's Stop-hook
 * evaluator injects a synthetic `user` event (`isSynthetic: true`, text
 * `Stop hook feedback:\n[<condition>]: <reason>`) into the SAME result
 * cycle to keep the assistant working — a goal run is one long turn, not
 * a wake bracket (probe: `tugcode/probes/goal-loop/FINDINGS.md#q01-goal`).
 * tugcode translates each such event into this frame so the deck can track
 * goal state (active, latest evaluator reason) without parsing prose. The
 * synthetic event itself emits no user-visible content and is excluded
 * from the rewind prompt-anchor latch.
 */
export interface GoalFeedback {
  type: "goal_feedback";
  /** The goal condition, verbatim from the bracketed feedback text. */
  condition: string;
  /** The evaluator's reason the condition is not yet met. */
  reason: string;
  ipc_version: number;
}

/**
 * Subscription-quota status broadcast emitted by Claude Code 2.1.x at the
 * start of every turn (post-`system/init`, pre-stream). Distinct from
 * {@link ApiRetry}, which fires on backoff-retryable HTTP failures.
 *
 * Mirrors the claude top-level event shape verbatim:
 * `{ type, rate_limit_info: { status, resetsAt, rateLimitType,
 *    overageStatus, overageDisabledReason, isUsingOverage }, uuid,
 *    session_id }`. The frontend reads this to surface "X hours until
 * quota reset" in the chrome and to flip into a "rate-limited" mode when
 * `status !== "allowed"`.
 */
export interface RateLimitInfo {
  /** `"allowed"`, `"warning"`, `"exceeded"`, etc. */
  status: string;
  /** Unix epoch seconds at which the current window resets. */
  resetsAt: number;
  /** `"five_hour"`, `"daily"`, etc. */
  rateLimitType: string;
  /** `"accepted"` or `"rejected"`. */
  overageStatus: string;
  /** Reason overage is disabled (`"org_level_disabled"`, etc.). May be absent. */
  overageDisabledReason?: string;
  /** Whether the current turn is consuming overage allotment. */
  isUsingOverage: boolean;
  /** Window utilization as a 0–1 fraction (CLI ≥ 2.1.17x; absent on
   *  older payloads). */
  utilization?: number;
}

export interface RateLimitEvent {
  type: "rate_limit_event";
  rate_limit_info: RateLimitInfo;
  ipc_version: number;
}

/**
 * The engine's heartbeat for a running tool call, forwarded from the
 * top-level `tool_progress` frame (`bash_progress` and its kin) — the one
 * signal that is true while a long command runs, since a Bash tool's output
 * arrives only in its `tool_result`. Carries no output; the deck ticks the
 * running block's clock from `elapsed_time_seconds` and marks it live.
 */
export interface ToolProgress {
  type: "tool_progress";
  tool_use_id: string;
  tool_name: string;
  elapsed_time_seconds: number;
  parent_tool_use_id: string | null;
  ipc_version: number;
}

/**
 * Output a running tool call has produced so far, sent as it arrives by an
 * engine that claims `tool_output_stream`. `delta` is the text since the
 * last frame for the call. It is a view of a call still running and no part
 * of the session's record: the call's `tool_result` carries the whole
 * output and replaces whatever these drew.
 */
export interface ToolOutputDelta {
  type: "tool_output_delta";
  tool_use_id: string;
  delta: string;
  ipc_version: number;
}

/**
 * How much of a running call's streamed output is held anywhere, in
 * characters: the newest. The engine's snapshot of a running turn and the
 * deck's store both keep this much, and the `tool_result` carries the whole.
 */
export const LIVE_OUTPUT_CAP = 256 * 1024;

/** `held` with `delta` after it, less the oldest text past {@link LIVE_OUTPUT_CAP}. */
export function appendLiveOutput(held: string, delta: string): string {
  const text = held + delta;
  return text.length > LIVE_OUTPUT_CAP ? text.slice(-LIVE_OUTPUT_CAP) : text;
}

/**
 * Structured tool result for rich UI display per D11/PN-4.
 */
export interface ToolUseStructured {
  type: "tool_use_structured";
  tool_use_id: string;
  tool_name: string;
  /**
   * claude's `tool_use_result`, forwarded verbatim. Usually an object, but
   * claude sends a bare string for some results (a tool error's message), and
   * the golden catalog has captured both.
   */
  structured_result: Record<string, unknown> | string;
  ipc_version: number;
}

/**
 * Cancellation notice for a pending permission or question dialog.
 */
export interface ControlRequestCancel {
  type: "control_request_cancel";
  request_id: string;
  ipc_version: number;
}

/**
 * Emitted by `SessionManager.initialize()` when a `--session-mode resume`
 * spawn attempt fails (claude exits before `system:init`, JSONL missing,
 * stale id, etc.). Tugcast forwards the frame to the card as a CODE_OUTPUT
 * event and tugdeck surfaces it through `CodeSessionStore.lastError`,
 * which the card observer reads to unbind and re-present the picker
 * with the reason. tugcode then exits cleanly — the silent fresh-spawn
 * fallback was removed because it caused the bound `claudeSessionId`
 * to drift away from the id the user picked.
 */
export interface ResumeFailed {
  type: "resume_failed";
  /** Machine-readable category describing why resume failed. */
  reason: string;
  /** The id tugcode attempted to resume. */
  stale_session_id: string;
  ipc_version: number;
}

// ---------------------------------------------------------------------------
// Replay event types — JSONL → CODE_OUTPUT translator output
// ---------------------------------------------------------------------------

/**
 * Replay user-message frame. Emitted by the JSONL replay translator
 * at the start of each replayed turn (and by tugcode's mid-turn
 * `emitInflightTurnFromActiveTurn` snapshot path), carrying the
 * original user submission text + attachments.
 *
 * Named after the substrate operation it performs — adds a
 * `user_message` Message to the substrate — symmetric with
 * `content_block_start { kind: "text" | "thinking" | "tool_use" }`'s
 * message-kind-keyed naming. The `add_<kind>` template established
 * here applies to all future Message-creating IPC frames (Step 8's
 * `add_system_note` for scheduled prompts, anything beyond).
 *
 * Distinct from the inbound `user_message` (`tugcast → tugcode`
 * submission shape) because:
 *   - It rides CODE_OUTPUT (`tugcode → tugcast`), not CODE_INPUT.
 *   - It is a *substrate add*, not a *submission*. The outbound
 *     submission keeps its operation-centric name (`UserMessage`)
 *     because it is heading to claude, semantically distinct from
 *     "add a Message to the substrate."
 *   - The reducer's `handleAddUserMessage` mints a `pendingTurn`
 *     whose `initialMessages` is `[user_message]`; the substrate's
 *     correlation key is `turnKey`, not `msg_id`.
 *
 * No `msg_id` field. Under [D14] the reducer's `activeMsgId` is set
 * only by the first content event (`assistant_text` / `thinking_text`
 * / `tool_use` / `content_block_start`) — it is never pre-bound from
 * a user-side opener. The replay translator's `openTurnMsgId` tracker
 * holds whatever synthesized opener id it minted ([D13]); that id is
 * translator-internal and never reaches the wire on this frame.
 *
 * See the session-wake design record [D14] (activeMsgId
 * tracking), [D15] (add_<kind> naming), and `#spec-wire-frames` for
 * the canonical wire-shape definition.
 */
export interface AddUserMessage {
  type: "add_user_message";
  /**
   * Anthropic-API content-block array.
   *
   * On the JSONL-replay path (`replay.ts`), this is the recorded
   * message's `content` array passed through verbatim — JSONL is
   * Anthropic's storage format, so the interleaving of text + image
   * blocks survives round-trip.
   *
   * On the never-drop synthetic path (`session.ts`'s
   * `injectPendingRowSynthetics`), this is built via
   * `buildContentBlocksFromLegacyJournal` from the tugcast journal's
   * legacy `text` + `attachments` columns — a flat all-images-first
   * shape. Interleaving is lost here; the never-drop path is the
   * gap-bridge, not the primary restore path.
   */
  content: ContentBlock[];
  /**
   * Optional original wall-clock timestamp (epoch milliseconds) of
   * the user JSONL entry that produced this opener. Set only on the
   * replay path so the reducer can stamp the synthesized `UserMessage`
   * with the original submission time instead of `Date.now()` (the
   * replay-emission time). Live `add_user_message` frames omit it —
   * the reducer falls back to `Date.now()` for live submissions.
   */
  timestamp?: number;
  /**
   * Optional claude user-prompt-record `uuid` — the `/rewind` anchor
   * ([#step-7]). Additive: this is the value `rewind_files.user_message_id`
   * takes and the JSONL truncation boundary, NOT the assistant `msg_id`.
   *
   * Set on the paths where the frame mints the turn from a record that
   * carries the uuid:
   *   - replay (`replay.ts`) — the JSONL `user` entry's `uuid`;
   *   - mid-turn snapshot (`emitInflightTurnFromActiveTurn`) — the
   *     `uuid` captured from the live user-echo onto `ActiveTurn`.
   * Absent on the never-drop synthetic path (the tugcast journal does
   * not store claude's prompt uuid) and on the steady-state LIVE path
   * (which emits no `add_user_message` — the live anchor rides
   * {@link PromptAnchor} instead). The session-card stores it on the
   * opening user `Message` and sends it back on a {@link RewindPreview}
   * / {@link SessionRewind}.
   */
  promptUuid?: string;
  /**
   * Who authored this submission. Present only on the replay path, and only
   * on a frame Tug's own record names as the wheel's words rather than the
   * user's. Absent everywhere else, and the reader defaults to `"user"`,
   * matching the live path.
   *
   * Stated, never inferred. Claude's JSONL records a prompt the wheel sent
   * exactly as it records one the user typed, so tugcast writes down what the
   * wheel puts on the wire and the translator reads that record back. Nothing
   * is deduced from a prompt's position in the file — which could only ever
   * recognize one prompt per session, and could hand the wheel's name to
   * somebody else's words when a window moved.
   */
  origin?: "user" | "wheel";
  /**
   * Set only on the opener of the mid-turn snapshot
   * (`emitInflightTurnFromActiveTurn`): the frames from here to the
   * bracket's `replay_complete` are the in-flight turn as tugcode holds it,
   * including whatever it kept off the wire while the bracket ran. A card
   * that entered the bracket rebuilds the turn from them as ever; a card
   * that was already showing the turn live and shadowed the bracket takes
   * from them only what its live cycle lacks. Absent everywhere else.
   */
  inflightSnapshot?: boolean;
  /**
   * The submission this frame renders — the deck-minted id the
   * `user_message` carried ({@link UserMessage.submission_id} in
   * `inbound.ts`). Set on the replay path from the JSONL user entry's
   * `uuid` or a `queued_command`'s `source_uuid`, and on the never-drop
   * synthetic from its journal row. A copy whose id the bracket already
   * holds is the same submission again, and the reducer keeps one.
   */
  submissionId?: string;
  /**
   * When the user pressed send, in epoch milliseconds
   * ({@link UserMessage.submitted_at}). Stamped by tugcast inside a replay
   * bracket from its own record; tugcode never sets it. Absent for a
   * submission with no recorded press, whose `timestamp` is the nearest
   * thing known.
   */
  submittedAt?: number;
  ipc_version: number;
}

/**
 * Bracket marker emitted by the replay translator at the start of a
 * JSONL replay window. The reducer transitions
 * `phase: idle → replaying` on this event and gates `canSubmit` /
 * `canInterrupt` to `false` for the duration.
 */
/**
 * Bracket marker emitted by tugcode when it observes a
 * `system/task_notification` event on the claude stream-json wire.
 * Signals that claude is about to resume from idle in response to a
 * deferred-completion tool's async event (Monitor timing out, a cron
 * job firing, a wakeup arriving, etc.) — without a preceding user
 * submission.
 *
 * The reducer transitions `phase: idle → waking` on this event and
 * accepts the subsequent assistant_text / thinking_text / tool_use
 * events that would otherwise be dropped by guards expecting an
 * active turn. The bracket closes implicitly on the next
 * `turn_complete` (no separate `wake_complete` frame on the wire —
 * the reducer's commit path extends to map `waking → idle`).
 *
 * `wake_trigger` is a verbatim forward of the SDK's
 * `SDKTaskNotificationMessage` payload (`sdk.d.ts:1659-1668`),
 * minus the `type:"system" / subtype:"task_notification"` envelope.
 * `turnKey` is intentionally absent here — tugdeck's store wrapper
 * (`frameToEvent`) mints it on frame receipt, mirroring the
 * `add_user_message` pattern.
 *
 * See the session-wake design record [D02] for the detector
 * rationale and [Q01] for the empirical capture this contract is
 * pinned against.
 */
export interface WakeStarted {
  type: "wake_started";
  session_id: string;
  wake_trigger: {
    task_id: string;
    tool_use_id: string;
    status: "completed" | "failed" | "stopped";
    summary: string;
    output_file: string;
  };
  /**
   * The id tugcast's turn latch opened this wake's turn under, stamped by
   * tugcast's merger on a live wake only — a replayed one carries none. The
   * deck takes it as the cycle's id, so a later latch reading on the session
   * row can be placed against the turn.
   */
  turn_id?: string;
  ipc_version: number;
}

/**
 * Neutral assistant-originated turn opener (`tuglaws/turn-metric.md` S02).
 * Opens an `origin: assistant` turn that holds orphan assistant content —
 * a `--continue` leading orphan, a `/compact` continuation, or any
 * assistant output that arrives with no open turn — with **no user
 * message**. It is the honest replacement for the deleted synthesized
 * empty `add_user_message{content:[]}`: there is no fabricated user slot,
 * so the turn renders assistant-only (`#a`) and never as a phantom user
 * row.
 *
 * A wake ({@link WakeStarted}) is the same assistant-originated turn
 * carrying an optional wake annotation; this opener is the wake-baggage-free
 * variant. Like the other openers it carries no `msg_id` on the wire — the
 * turn's correlation key is the store wrapper's minted `turnKey`.
 */
export interface AssistantOpener {
  type: "assistant_opener";
  /** Original JSONL entry time (replay), so the turn's timestamp is the
   * archived wall-clock rather than the replay-emission time. */
  timestamp?: number;
  ipc_version: number;
}

/**
 * Background-task lifecycle opener — a verbatim forward of claude's
 * `system/task_started` event minus the `type/subtype` envelope. Fired
 * for every task claude starts — background and foreground agents,
 * Bash calls, monitors, and the tasks a subagent starts itself — and
 * again when a finished agent is restarted by `SendMessage`, under the
 * same `task_id` with a new `run_id` and `tool_use_id` naming the
 * `SendMessage` call.
 *
 * `is_backgrounded` is the wire's statement of whether the task is
 * background work; consumers that want background jobs read it rather
 * than inferring it from the launching call. `owned_by_subagent` and
 * `parent_task_id` mark a task a subagent started inside its own run.
 * All four were added to the wire around `v2.1.285`, so each is optional.
 *
 * `task_type` distinguishes the task's kind (`"local_bash"` /
 * `"local_agent"` / `"monitor"` observed), not its foreground/background mode.
 * Empirical contract: `tugrust/crates/tugcast/tests/fixtures/`
 * `stream-json-catalog/`.
 */
export interface TaskStarted {
  type: "task_started";
  session_id: string;
  task_id: string;
  tool_use_id: string;
  description: string;
  task_type: string;
  subagent_type?: string;
  /** Whether claude runs this task in the background. */
  is_backgrounded?: boolean;
  /** This run of the task; a restart keeps `task_id` and gets a new `run_id`. */
  run_id?: string;
  /** True for a task a subagent started inside its own run. */
  owned_by_subagent?: boolean;
  /** The task of the subagent that started this one, when it is a subagent's own. */
  parent_task_id?: string;
  ipc_version: number;
}

/**
 * Background-task status flip — claude's `system/task_updated` with the
 * `patch` object flattened onto the frame. Observed `status` values:
 * `"completed"` / `"failed"` / `"killed"` (a stop — via the `TaskStop`
 * tool or a `stop_task` control request — reads `"killed"` here and
 * `"stopped"` on the corresponding `task_notification`). `end_time` is
 * epoch ms when claude supplies it. Same empirical contract as
 * {@link TaskStarted}.
 */
export interface TaskUpdated {
  type: "task_updated";
  session_id: string;
  task_id: string;
  status: string;
  end_time?: number;
  ipc_version: number;
}

/**
 * Background-task progress tick — claude's `system/task_progress`, fired
 * for an in-flight background agent each time it makes observable
 * progress (a tool call completing). NEW in the 2.1.197-era wire: the
 * v2.1.173-jobs-spike noted `task_progress` existed but tugcode dropped
 * it, so a background agent rendered start→terminal with no visibility
 * into its work. This frame carries that intermediate detail — the
 * agent's most recent tool (`last_tool_name`) and cumulative `usage`
 * (token count, tool-use count, wall-clock). Like {@link TaskStarted}
 * it fires for foreground subagents too; consumers gate on the
 * launching tool call's `input.run_in_background` via `tool_use_id`.
 *
 * Empirical contract: the background-Agent probe in the recurring
 * stream-json catalog (promoted from `v2.1.173-jobs-spike`).
 */
export interface TaskProgress {
  type: "task_progress";
  session_id: string;
  task_id: string;
  tool_use_id: string;
  description: string;
  subagent_type?: string;
  last_tool_name?: string;
  usage?: {
    total_tokens?: number;
    tool_uses?: number;
    duration_ms?: number;
  };
  ipc_version: number;
}


/**
 * The session's background-task roster, whole — claude's
 * `system/background_tasks_changed`, forwarded verbatim under `payload`.
 *
 * Fired twice around a backgrounded call: once at the launch, carrying the
 * new task, and once at the wake, carrying whatever is left (an empty array
 * when that was the only one). tugcode used to drop it as an unhandled
 * subtype, which cost tugcast the one frame that states the roster as a fact
 * rather than as the sum of edges it has managed to observe — see
 * `tugcode/probes/background-bash-wake/FINDINGS.md`.
 *
 * `payload` is the raw event minus its `type` / `subtype` envelope, so a
 * field claude adds arrives without a tugcode release. Both job ledgers —
 * tugcast's open-job set and the deck's JOBS rows — fold `payload.tasks`
 * open-only: a listed task no job holds is opened, and a job the list omits
 * is left to its own closing edge. The roster arrives a beat before the
 * `task_started` it announces.
 */
export interface BackgroundTasksChanged {
  type: "background_tasks_changed";
  session_id: string;
  payload: Record<string, unknown>;
  ipc_version: number;
}

export interface ReplayStarted {
  type: "replay_started";
  ipc_version: number;
  /**
   * Set on the bracket that answers `request_inflight`: it carries the
   * mid-turn snapshot alone, for a card that holds every committed turn
   * already. A card never enters it as a replay; a live card shadows it and
   * takes from the snapshot what it missed, and an idle card sets all of it
   * aside.
   */
  inflight_only?: true;
  /**
   * The `ask_id` of the `request_replay` this bracket answers, when that
   * request named one; absent on a bracket nobody asked for by name.
   */
  ask_id?: string;
}

/**
 * tugcode dropped a `request_replay` that named `ask_id`, unanswered, because
 * it reached tugcode while a replay was already running (`replay_in_flight`).
 * The card's catch-up waiting on that ask ends at once rather than at its
 * deadline. tugcast tells the same of an ask it drops from a session's queue,
 * on CONTROL, under the same `type`.
 */
export interface RequestReplayDropped {
  type: "request_replay_dropped";
  ask_id: string;
  ipc_version: number;
}

/**
 * Bracket marker emitted by the replay translator at end-of-JSONL
 * (or on a hard-budget timeout). The reducer transitions
 * `phase: replaying → idle` and populates `lastReplayResult`.
 *
 * `count` is the number of `turn_complete` events emitted during
 * this replay window. `error` is set when replay terminated
 * abnormally; `kind` matches tugdeck's `LastReplayResult.kind` enum
 * exactly so the reducer can pass it through without translation.
 */
export interface ReplayComplete {
  type: "replay_complete";
  count: number;
  error?: {
    kind:
      | "jsonl_missing"
      | "jsonl_unreadable"
      | "jsonl_malformed"
      | "replay_timeout"
      | "replay_exception";
    message: string;
  };
  /**
   * Recency-window metadata. Present only when the replay request
   * carried a window; absent on a full / legacy replay. Together they
   * tell the reducer which slice of the session loaded and whether
   * older turns remain to be paged in:
   *
   *   - `firstLoadedTurnIndex` — the absolute turn index (0-based,
   *     counting from the oldest committed turn) of the first turn in
   *     this window; the boundary for the next backward-paging request,
   *     and the base the transcript adds to a row's window-relative turn
   *     index to address it by its true session turn.
   *   - `totalTurns` — the whole session's committed turn count,
   *     independent of how many this window emitted.
   *   - `hasOlder` — whether any turns precede the window
   *     (`firstLoadedTurnIndex > 0`); drives the "load previous"
   *     affordance.
   */
  firstLoadedTurnIndex?: number;
  totalTurns?: number;
  hasOlder?: boolean;
  /**
   * Wall-clock (epoch ms) of the session's first real turn-bearing entry
   * — when the conversation began. Session-level, so it rides EVERY
   * success `replay_complete` (windowed or full), independent of the
   * window fields above; a backward-paging bracket reports the same value
   * as the initial restore. Absent only when no entry carried a parseable
   * timestamp. The dev transcript's permanent Z0 strip renders it as
   * "Session created".
   */
  sessionCreatedAtMs?: number;
  /**
   * Set when the replay was cancelled in flight (a `cancel_replay`
   * arrived before the bracket finished). The client discards the
   * partial older batch this bracket staged and leaves the prior loaded
   * window intact. Window metadata is omitted on an aborted bracket —
   * nothing new was committed.
   */
  aborted?: boolean;
  /** The `ask_id` its `replay_started` carried: every close of the bracket names it. */
  ask_id?: string;
  ipc_version: number;
}

/**
 * Outbound result of a {@link RewindPreview} ([#step-7-1]). Relays the
 * `rewind_files{dry_run:true}` control-response back to the session-card so
 * the `/rewind` picker can render the turn's code diff-stat badge.
 *
 * `canRewind:false` is the "how far back you can restore" limit — the
 * checkpoint aged out or file checkpointing is off. `error` carries
 * claude's reason in that case ("No file checkpoint found …",
 * "File rewinding is not enabled."). On `canRewind:true`,
 * `filesChanged`/`insertions`/`deletions` populate the badge
 * (`+N −M`, or "No code changes" when the arrays are empty).
 *
 * `promptUuid` echoes the request's anchor so the session-card can match
 * the result to the picker row that asked for it (the bridge supports
 * concurrent single-anchor lazy queries — [#step-7-3]'s N+1 discipline).
 */
export interface RewindPreviewResult {
  type: "rewind_preview_result";
  promptUuid: string;
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
  /**
   * Whether the CONVERSATION dimension can rewind to this anchor ([#step-7-3]):
   * `false` when the chop range crosses a `/compact` boundary (or the anchor
   * is unknown / would leave no retained turns) — i.e. the same condition
   * `computeConversationTruncation` refuses at apply time. Distinct from
   * `canRewind` (the CODE checkpoint state). The picker disables a row whose
   * conversation rewind would error, so it never offers a dead turn. Absent
   * means "not determined" (the picker treats it as rewindable).
   */
  conversationRewindable?: boolean;
  ipc_version: number;
}

/**
 * Outbound acknowledgement of a {@link SessionRewind} ([#step-7-1]).
 * The code-restore half (`scope:"code"` or the code leg of `"both"`)
 * relays the `rewind_files{dry_run:false}` outcome: `canRewind:true`
 * means the working tree was reverted; `canRewind:false` + `error`
 * means it could not be (aged-out checkpoint, checkpointing disabled).
 *
 * The conversation half (`scope:"conversation"|"both"`, [#step-7-2]) is a
 * JSONL truncate + silent `--resume` respawn (no `rewind_files` control
 * request). When `fork` was requested, the respawn loads a truncated COPY
 * under a freshly-minted claude session id; `newSessionId` carries that id
 * so the session-card can rebind the card→session binding (and persist it, so a
 * cold-boot resumes the fork rather than the original). Absent for the
 * destructive in-place variant (same id) and for the pure-code dimension.
 * `scope` echoes the request so the session-card knows which dimensions were
 * applied.
 */
export interface RewindResult {
  type: "rewind_result";
  promptUuid: string;
  scope: "conversation" | "code" | "both";
  canRewind: boolean;
  error?: string;
  newSessionId?: string;
  /**
   * When the conversation that was cut away began: the epoch-ms timestamp
   * of the first dropped record, the rewound-to prompt itself. Present on a
   * successful conversation rewind whose anchor carries a timestamp. The
   * Observer reads it to keep what it already knew about the dropped turns
   * out of the synopsis it rewrites.
   */
  cutAtMs?: number;
  ipc_version: number;
}

/**
 * Outbound `prompt_anchor` ([#step-7-1]) — the LIVE-path delivery of a
 * turn's `/rewind` anchor. Emitted once per live turn when tugcode
 * captures the user-prompt `uuid` from claude's user-echo event
 * (`--replay-user-messages`), during the active turn.
 *
 * Why a dedicated frame rather than {@link AddUserMessage.promptUuid}:
 * the steady-state live path emits NO `add_user_message` (the session-card
 * minted the turn locally at `handleSend`, keyed by `turnKey`). A live
 * `add_user_message` would duplicate-mint the turn. `prompt_anchor`
 * carries only the anchor; the reducer ([#step-7-3]) attaches it to the
 * in-flight turn (the unambiguous active pending turn) without minting.
 * Purely additive — existing consumers ignore it; `msgId`/`turnKey`/
 * reducer keying are untouched.
 *
 * Resume/cold-boot/reconnect recover the anchor from
 * {@link AddUserMessage.promptUuid} instead (those paths DO emit
 * `add_user_message`), so `prompt_anchor` is the live path's
 * counterpart, not a second copy of the same delivery.
 */
export interface PromptAnchor {
  type: "prompt_anchor";
  promptUuid: string;
  ipc_version: number;
}

/**
 * Where claude has got to with one message Tug wrote to it, as claude itself
 * reports it. tugcode forwards claude's `command_lifecycle` for every inbound
 * message, keyed on the submission id the message went out under (claude's
 * `command_uuid` is that id).
 *
 * - `queued` — claude holds the message and has not read it.
 * - `started` — claude has taken the message in. Arriving while the message's
 *   own turn is not yet open, it is the opener of a follow-on turn, which
 *   tugcode announces with a {@link FollowOnStarted}; arriving inside another
 *   turn, claude merged the message into that turn at its next step.
 * - `completed` — the turn that carried it has ended.
 * - `cancelled` — withdrawn by a `cancel_async_message` before claude read it;
 *   the model never sees it.
 * - `discarded` / `refused` — claude dropped it without running it.
 *
 * The one live statement of where a mid-turn message landed: a merge and a
 * follow-on look identical at submit time, and only this says which it was.
 */
export interface CommandLifecycle {
  type: "command_lifecycle";
  submissionId: string;
  state: "queued" | "started" | "completed" | "cancelled" | "discarded" | "refused";
  ipc_version: number;
}

/**
 * A turn claude opened for a message written to it while another turn ran:
 * the message reached claude after the running turn's last step, so claude
 * ran it as a turn of its own after that turn's `turn_complete`. Emitted by
 * tugcode when claude reports the message `started` with no turn open, ahead
 * of every frame of the turn it opens, so the deck learns of a turn it did
 * not open itself before that turn's work arrives.
 *
 * `submissionId` is the message's own submission id (absent for a message
 * that went out without one), and `content` its blocks, so a client that did
 * not send it can still draw its opener. The turn closes on its own
 * `turn_complete`.
 */
export interface FollowOnStarted {
  type: "follow_on_started";
  submissionId?: string;
  content: ContentBlock[];
  ipc_version: number;
}

/**
 * The engine has the turns an `engine_handover` carried: Codex took them into
 * its thread, or Claude Code was written the message they ride. tugcast holds
 * a switch's handover as owed until this arrives, and sends it again to a
 * child that replaces one that never said so.
 */
export interface HandoverTaken {
  type: "handover_taken";
  ipc_version: number;
}

/**
 * Transport-only envelope that carries a run of replay frames in a
 * single IPC line. The cold-replay consumer buffers committed-turn
 * frames and flushes them as one `replay_batch` instead of one wire
 * line per frame — collapsing the per-frame syscall / relay / WebSocket
 * cost that dominates load time. tugcast relays it unchanged (the
 * `tug_session_id` splice lands on this outer object); the browser
 * unwraps `frames` at the FeedStore ingest boundary and dispatches each
 * inner frame through the normal per-frame path. Brackets
 * (`replay_started` / `replay_complete`) are never batched — they stay
 * raw so the paint gate and fold flush keep their timing. So do
 * `system_metadata` and `session_capabilities`, which another feed
 * carries on.
 *
 * A batch holds at most 256 frames and at most 4 MB of encoded UTF-8,
 * whichever is met first, because a page discards any wire frame over
 * 16 MB. A frame that is over 4 MB by itself travels alone, outside any
 * batch. The grouping carries no meaning: order and content are the
 * same however the frames fall into batches.
 */
export interface ReplayBatch {
  type: "replay_batch";
  frames: OutboundMessage[];
  ipc_version: number;
}

export type OutboundMessage =
  | ProtocolAck
  | SessionInit
  | AssistantText
  | ToolUse
  | ToolResult
  | ToolInputProgress
  | ToolApprovalRequest
  | Question
  | TurnComplete
  | TurnCancelled
  | InterruptNoop
  | ErrorEvent
  | ThinkingText
  | ContentBlockStart
  | ControlRequestForward
  | SystemMetadata
  | SessionSegment
  | SessionRewound
  | ReplayStage
  | ReplayRelocation
  | SessionTitle
  | SessionCapabilities
  | CostUpdate
  | StreamingUsage
  | ActivityDelta
  | CompactBoundary
  | CompactionStatus
  | CompactSummary
  | ContextBreakdown
  | ApiRetry
  | ModelRefusalFallback
  | PermissionModeRefused
  | OutputTruncated
  | GoalFeedback
  | RateLimitEvent
  | ToolProgress
  | ToolOutputDelta
  | ToolUseStructured
  | ControlRequestCancel
  | ResumeFailed
  | AddUserMessage
  | ReplayStarted
  | ReplayComplete
  | RequestReplayDropped
  | ReplayBatch
  | WakeStarted
  | AssistantOpener
  | TaskStarted
  | TaskUpdated
  | TaskProgress
  | BackgroundTasksChanged
  | RewindPreviewResult
  | RewindResult
  | SkillsInventory
  | HooksInventory
  | SideQuestionAnswer
  | DirectoryResult
  | StopAllWorkDone
  | PromptAnchor
  | HandoverTaken
  | CommandLifecycle
  | FollowOnStarted
  | UnknownEvent;

/**
 * The canonical list of outbound frame tags — the `type` of every
 * {@link OutboundMessage} member. Keep in sync with the union (co-located,
 * one file); the check below fails the build if either names a tag the other
 * does not.
 */
export const OUTBOUND_TAGS = [
  "protocol_ack",
  "session_init",
  "assistant_text",
  "tool_use",
  "tool_result",
  "tool_input_progress",
  "tool_approval_request",
  "question",
  "turn_complete",
  "turn_cancelled",
  "interrupt_noop",
  "error",
  "thinking_text",
  "content_block_start",
  "control_request_forward",
  "system_metadata",
  "session_segment",
  "session_rewound",
  "replay_stage",
  "replay_relocation",
  "session_title",
  "session_capabilities",
  "cost_update",
  "streaming_usage",
  "activity_delta",
  "compact_boundary",
  "compaction_status",
  "compact_summary",
  "context_breakdown",
  "api_retry",
  "model_refusal_fallback",
  "permission_mode_refused",
  "output_truncated",
  "goal_feedback",
  "rate_limit_event",
  "tool_progress",
  "tool_output_delta",
  "tool_use_structured",
  "control_request_cancel",
  "resume_failed",
  "add_user_message",
  "replay_started",
  "replay_complete",
  "request_replay_dropped",
  "replay_batch",
  "wake_started",
  "assistant_opener",
  "task_started",
  "task_updated",
  "task_progress",
  "background_tasks_changed",
  "rewind_preview_result",
  "rewind_result",
  "skills_inventory",
  "hooks_inventory",
  "side_question_answer",
  "directory_result",
  "stop_all_work_done",
  "prompt_anchor",
  "handover_taken",
  "command_lifecycle",
  "follow_on_started",
  "unknown_event",
] as const satisfies ReadonlyArray<OutboundMessage["type"]>;

/** A recognized outbound frame tag. */
export type OutboundTag = (typeof OUTBOUND_TAGS)[number];

// The `satisfies` above rejects a listed tag the union lacks; this rejects a
// union tag the list lacks.
type MissingOutboundTag = Exclude<OutboundMessage["type"], OutboundTag>;
const _outboundTagsComplete: [MissingOutboundTag] extends [never] ? true : MissingOutboundTag = true;
void _outboundTagsComplete;
