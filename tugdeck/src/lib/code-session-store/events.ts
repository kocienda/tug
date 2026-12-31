/**
 * Decoded event union consumed by the `CodeSessionStore` reducer.
 *
 * Step 3 populates the core stream-json types driving the basic turn
 * round-trip plus the internal `send` action; later steps add
 * `thinking_text` (Step 4), tool events (Step 5),
 * `control_request_forward` / `cost_update` / respond actions (Step 6),
 * `interrupt` (Step 7), and `session_state_errored` / `transport_close`
 * (Step 8). The Step 1 `__noop__` placeholder is gone — every event now
 * carries a real type.
 */

import type { AtomSegment } from "../tug-atom-img";
import type { ContentBlock } from "../../protocol";
import type { PermissionMode, ReplayWindow } from "@tugproto/inbound";
import type { InterruptReason, TextRef } from "./types";
import type * as Wire from "@tugproto/outbound";
import type { BaseMotionNoticeFacts } from "@tugproto/outbound-decoders";
import type { WorkStretch } from "../transcript-rows/work-summary";

/**
 * A tugcode frame as the store hands it to the reducer, typed from its
 * one declaration in `@tugproto/outbound` rather than restated here. tugcast
 * stamps `tug_session_id` on the way through, the deck never reads
 * `ipc_version`, and the decoder admits `session_id` absent, as every
 * `@tugproto/outbound-decoders` decoder admits the envelope; the index
 * signature keeps a field a newer tugcode adds readable before the deck
 * names it. `Narrowed` lists fields the event
 * re-types (intersected back in by the caller). Distributes over a union
 * frame such as `content_block_start`.
 */
type WireEvent<T, Narrowed extends keyof T = never> = T extends unknown
  ? Omit<T, "ipc_version" | "session_id" | Narrowed> & {
      session_id?: string;
      tug_session_id?: string;
      [key: string]: unknown;
    }
  : never;

/** Internal `send` action injected by `CodeSessionStore.send`. */
/**
 * A `$`-route shell exchange entered the transcript ([P06]/[P12]). NOT a wire
 * event — `ShellSessionStore` folds `SHELL_OUTPUT` and calls
 * `codeSessionStore.ingestShellExchange`, which dispatches these. The exchange
 * becomes a committed `shell`-origin `TurnEntry` in `transcript` (never the
 * Claude `activeTurn` slot), correlated by `exchangeId`.
 */
export interface ShellExchangeStartedActionEvent {
  type: "shell_exchange_started";
  exchangeId: string;
  command: string;
  cwd: string;
  startedAtMs: number;
  /** True when the PATH classifier auto-routed this line to the shell ([P09]). */
  autoRouted?: boolean;
}

export interface ShellExchangeCompleteActionEvent {
  type: "shell_exchange_complete";
  exchangeId: string;
  /** Present when a matching `started` exists; carried for a bare complete
   *  (restore / no prior started) so the turn can be minted whole. */
  command: string;
  output: string;
  /** `null` = killed / timed-out / in-flight. */
  exitCode: number | null;
  cwd: string;
  cwdAfter: string | null;
  startedAtMs: number;
  settledAtMs: number;
  /** True when the PATH classifier auto-routed this line to the shell ([P09]). */
  autoRouted?: boolean;
  /**
   * Restore only: the ledger row's `anchor_msg_id` — the transcript turn this
   * exchange was written after. Absent on a live exchange, whose correct
   * position is the transcript's end at the moment it happens.
   * @see TurnEntry.anchorMsgId
   */
  anchorMsgId?: string;
}

/**
 * An arc gesture's quiet line ([P12]) entered the transcript. NOT a wire
 * event — `useLandingReceipts` watches the changeset verb store's arc notes
 * and calls `codeSessionStore.ingestArcNote`, which dispatches these. The
 * reducer decides the note's seat: inside the open turn's message stream when
 * one is streaming (the note narrates work THIS turn is doing), or as its own
 * quiet ink row when none is (a hand-run verb, a run-start line between
 * stages). `command`/`exchangeId`/`cwd` exist for that fallback row, which is
 * shaped exactly like the restore path's ledger replay so the two dedup by
 * turn key.
 */
export interface ArcNoteActionEvent {
  type: "arc_note";
  /** `landingExchangeId(receiptId)` — the fallback row's stable identity. */
  exchangeId: string;
  /** The synthetic record-rendered command (`arc step <name> done`). */
  command: string;
  /** The server-derived sentence — the note's entire visible content. */
  text: string;
  /** The bound project dir, for the fallback row's cwd. */
  cwd: string;
  timestamp: number;
}

/**
 * A `/match` or `/search` run's current state entered the transcript. NOT a
 * wire event — `RefsSessionStore` folds `REFS_OUTPUT` and calls
 * `codeSessionStore.ingestRefs`, which dispatches this.
 *
 * The event carries the run's WHOLE state, not a delta: the refs store owns
 * the accumulating row list (it answers `/ref N` from the same list), so the
 * transcript replaces its message rather than appending to it. One event
 * shape covers mint, every streaming update, and settle.
 */
export interface RefsResultActionEvent {
  type: "refs_result";
  runId: string;
  opKind: "match" | "search";
  command: string;
  root: string;
  refs: ReadonlyArray<TextRef>;
  inFlight: boolean;
  cancelled: boolean;
  notice: string | null;
  startedAtMs: number;
  settledAtMs: number | null;
  /**
   * Restore only: the ledger row's `anchor_msg_id` — the transcript turn this
   * run was written after. Absent on a live run.
   * @see TurnEntry.anchorMsgId
   */
  anchorMsgId?: string;
}

export interface SendActionEvent {
  type: "send";
  /**
   * Who is speaking in the turn this opens. Absent for a typed submission
   * (`user`); `wheel` for a stage prompt the arc seated on the user's
   * behalf ({@link SessionStageEvent.prompt}).
   */
  origin?: "user" | "wheel";
  /**
   * The id tugcast's turn latch names this turn by, when it is not the
   * `turnKey`: a wheel prompt or a rotation, which tugcast dispatched under
   * its own submission id. Absent for a typed send, whose `turnKey` is the
   * `submission_id` it goes out under.
   */
  turnId?: string;
  /**
   * Synthesized substrate text — contains `U+FFFC` (object
   * replacement) at every position where the wire's content blocks
   * carry an image. File-path atoms have already been substituted
   * into surrounding text by the synthesizer.
   *
   * Built by `synthesizeUserMessageFromBlocks` in the impure store
   * wrapper before dispatch (the reducer is pure and must not call
   * the synthesizer, which both reads and writes the per-card
   * bytes-store). Goes onto the `UserMessage` Message in the scratch
   * entry so the transcript chip renderer can walk `text` looking
   * for `U+FFFC` and read the corresponding atom for chip placement.
   *
   * Per [Step 5c](../../../arc/dev-atoms.md#step-5c).
   */
  text: string;
  /**
   * Parallel synthesized atom array — one entry per `U+FFFC` in
   * `text`. Image atoms carry `label: "image-N"` (1-based per message) —
   * the same unified name minted at attach time in the editor, rendered
   * verbatim on every surface. Goes onto `UserMessage.attachments` for
   * the substrate's atom lookup at render / replay time.
   */
  atoms: AtomSegment[];
  /**
   * Anthropic-API-shaped content blocks for the wire. Built by
   * `buildWirePayload` from the editor's `(text, atoms)` pair and
   * forwarded verbatim on the `user_message` IPC frame; the reducer
   * just hands it to the `send-frame` effect.
   *
   * Per [Step 5c](../../../arc/dev-atoms.md#step-5c) and
   * [Spec S03](../../../arc/dev-atoms.md#s03-build-wire-payload).
   */
  content: ContentBlock[];
  /**
   * Stable per-turn React-key seed, generated by the store wrapper
   * before dispatch (the reducer is pure and must not call
   * `crypto.randomUUID()` itself). Threaded onto `pendingUserMessage`
   * by `handleSend` and preserved through `handleTurnComplete` onto
   * the committed `TurnEntry`. See `TurnEntry.turnKey` for the
   * cell-stability invariant this drives.
   */
  turnKey: string;
  /**
   * When true, the turn is sent to claude (it runs a real turn and
   * answers in context) but is **never committed to the transcript** —
   * the in-flight rows are skipped and `turn_complete` drops the append.
   * Used for the `/compact` seed: the summary must enter claude's context
   * without showing as a turn (the compaction divider stands in its
   * place). A single-use, single-turn suppression.
   */
  suppress?: boolean;
  /**
   * The host's last network-path report was `unsatisfied` — read from
   * `networkPathStore` by the impure store wrapper at submit, because the
   * reducer is pure and the hint lives outside it.
   *
   * It is the **believed** half of the path hint ([P10]): a submission made
   * with no route at all is held rather than sent. Nothing anywhere gates a
   * send on the positive reading — `satisfied` is a captive portal's answer
   * too, so it proves nothing and licenses nothing.
   */
  pathUnsatisfied?: boolean;
  /**
   * Queue the submission rather than send it, whatever the phase. Set while
   * the card is handing this store over to the session a directory change
   * moved it to: the session behind this store is already closed, so the
   * words wait in the queue and ride the hand-over to the new store.
   */
  queueOnly?: boolean;
  /**
   * A state the session must be in when the send arrives, or the send is
   * dropped. The page reads a mirror one hop behind the engine, so a
   * programmatic send that is right only in a given state is decided here,
   * against the engine's own state, rather than on the page's reading.
   */
  onlyIf?: SendCondition;
}

/**
 * When a guarded send may go: `scheduled-job` while the session is idle and
 * the job is a scheduled one of that kind; `goal-clearable` while a goal is
 * active and the session is idle or errored.
 */
export type SendCondition =
  | { kind: "scheduled-job"; jobId: string; jobKind: "cron" | "wakeup" }
  | { kind: "goal-clearable" };

/** `session_init` frame — carries Claude's `session_id` (for `--resume`). */
export type SessionInitEvent = WireEvent<Wire.SessionInit>;

/** Decoded assistant_text partial or terminal frame. `block_index`
 *  correlates the delta with its opening `content_block_start` via
 *  the wire's `(msg_id, block_index)` coordinate ([D07]). Every text
 *  frame tugcode emits now carries it; a capture from before
 *  `content_block_start` existed does not, and the decoder admits it
 *  absent (`LegacyOptional` in `@tugproto/outbound-decoders`).
 */
export type AssistantTextEvent = WireEvent<Wire.AssistantText, "block_index"> & {
  block_index?: number;
};

/** Decoded thinking_text partial or terminal frame. See
 *  {@link AssistantTextEvent} for the `block_index` correlation
 *  contract. */
export type ThinkingTextEvent = WireEvent<Wire.ThinkingText, "block_index"> & {
  block_index?: number;
};

/**
 * `content_block_start` — wire-derived block-open marker emitted by
 * tugcode at every Claude `content_block_start` event ([D07]). Mints
 * a new `Message` of the given `kind` keyed by `(msg_id, block_index)`
 * in the reducer's `scratch[turnKey].blockIndex` map.
 *
 * Idempotent at the reducer: re-emitting the same `(msg_id, block_index)`
 * is a no-op. This is what makes the mid-turn replay snapshot pattern
 * (Option 4 in [D07]) safe — the snapshot replays the full event
 * stream including the `content_block_start` events the live path
 * already consumed; the reducer mints once and the snapshot's repeat
 * is inert.
 *
 * `tool_use_id` and `tool_name` are required on the `tool_use` kind
 * (the substrate needs them to construct the `ToolUseMessage`); the
 * other kinds omit them.
 */
export type ContentBlockStartEvent = WireEvent<Wire.ContentBlockStart>;

/**
 * `tool_input_progress` — how much of a call's input the model has written.
 * Display state alone: the input itself arrives on `tool_use`.
 */
export type ToolInputProgressEvent = WireEvent<Wire.ToolInputProgress>;

/**
 * `tool_use` — Claude opens or updates a tool call. The first event
 * for a logical call arrives with `input: {}`; a second `tool_use` with
 * the same `tool_use_id` carries the filled-in input.
 *
 * `parent_tool_use_id` is set when this call was made *by a subagent*
 * — it points at the spawning `Agent` tool call's `tool_use_id`. The
 * reducer records it on the `ToolCallState` so the rendering layer can
 * nest a subagent's intermediate tool calls under its
 * `AgentTranscriptBlock` instead of rendering them as flat siblings
 * ([#step-17-5]).
 */
export type ToolUseEvent = WireEvent<Wire.ToolUse>;

/**
 * `tool_result` — terminates a logical call. `is_error: true` routes
 * the entry to `status: "error"`; otherwise `status: "done"`. The
 * transition `tool_work → streaming` fires only when every entry in
 * `toolCallMap` is terminal.
 */
export type ToolResultEvent = WireEvent<Wire.ToolResult>;

/**
 * `tool_use_structured` — structured result for a prior `tool_result`.
 * Populates `structuredResult` on the matching map entry without
 * changing its terminal status.
 */
export type ToolUseStructuredEvent = WireEvent<Wire.ToolUseStructured>;

/**
 * `turn_complete` — closes the active turn.
 *
 * `result`:
 *  - `"success"` — the turn finished cleanly (`stop_reason: end_turn`).
 *  - `"error"` — the turn ended on a protocol error.
 *  - `"interrupted"` — an explicit cut-off terminal. tugcode's replay
 *    translator emits this for orphan-interrupted submissions and for
 *    a dangling cold-resume turn (a JSONL cycle with no `end_turn`);
 *    the reducer commits it with `turnEndReason: "interrupted"`.
 *
 * `telemetry` is populated on the replay path only: when the
 * supervisor reads a per-turn telemetry row from the SessionLedger
 * for the matching `msg_id`, it inlines that block onto the replayed
 * `turn_complete` event. Live `turn_complete` events from the wire
 * never carry telemetry — the reducer derives it from in-memory
 * clock anchors + cost snapshots. See `mergeTurnTelemetry` in
 * `telemetry.ts` and the design in plan `#step-20-3-3`.
 */
export type TurnCompleteEvent = WireEvent<Wire.TurnComplete, "result"> & {
  result: "success" | "error" | "interrupted";
};

/**
 * `turn_cancelled` — closes the active turn as cancelled. tugcode writes it
 * wherever a turn ends with `ActiveTurn.interrupted` set: the escalation
 * ladder that force-terminates a wedged claude, the drain's EOF path, and
 * `stop_all_work`. It is the clean cancel receipt, and it is a different
 * frame from the `turn_complete(result: "error")` a healthy claude sends
 * when it answers its own interrupt in time.
 *
 * `partial_result` is whatever assistant text the turn had streamed before
 * the cut, or the literal "User interrupted" when it had streamed none. The
 * live path has usually already folded that text into scratch off the
 * content frames, so the reducer appends it only when the turn would
 * otherwise commit empty.
 *
 * `is_recovery` says tugcode was recovering a wedged claude rather than the
 * user cancelling. Both reach tugcode's emit sites through one
 * `ActiveTurn.interrupted` flag, so without the field they are
 * indistinguishable — and a consumer that read every cancel as the user
 * taking their card back would act on a session that is still alive and
 * still working. An older frame carries no field and reads as a user cancel,
 * which is what every frame before this was.
 *
 * Field names mirror `TurnCancelled` in `@tugproto/outbound` rather than
 * being normalized to camelCase: the frame carries no value the wrapper has
 * to stamp or synthesize, so a normalization pass would have nothing to do.
 */
export type TurnCancelledEvent = Pick<
  Wire.TurnCancelled,
  "type" | "msg_id" | "seq" | "partial_result" | "is_recovery"
>;

/**
 * `interrupt_noop` — the receipt for an interrupt that found nothing to
 * interrupt. tugcode's `handleInterrupt` has two early returns, and both
 * write this rather than returning silently: `no_process` is a card whose
 * claude is not up, `no_turn` a live claude with no turn open.
 *
 * It ends the interrupt, and under `no_turn` it ends the deck's turn too:
 * a deck still holding one open missed the frames that closed it, and with
 * tugcode holding none, nothing else will ever end it. `no_process` with a
 * turn open offers Force Stop instead (`handleInterruptNoop`).
 */
export type InterruptNoopEvent = Pick<Wire.InterruptNoop, "type" | "reason">;

/**
 * `system_metadata` — per [D09], `SessionMetadataStore` owns this feed.
 * The reducer sees the event only to explicitly drop it (so its
 * presence on CODE_OUTPUT stays grep-friendly).
 */
export type SystemMetadataEvent = WireEvent<Wire.SystemMetadata>;

/**
 * `control_request_forward` — Claude forwards a permission prompt
 * (`is_question: false`) or an `AskUserQuestion` prompt (`is_question:
 * true`). The reducer stashes the previous phase and transitions to
 * `awaiting_approval`; `respondApproval` / `respondQuestion` restore it.
 * The extra fields beyond `type` are preserved on `pendingApproval` /
 * `pendingQuestion` so UI code can read `tool_name`, `options`, etc.
 */
export type ControlRequestForwardEvent = WireEvent<Wire.ControlRequestForward>;

/**
 * Internal action injected by `CodeSessionStore.respondApproval`. Not
 * a wire event — never decoded from a frame.
 */
export interface RespondApprovalActionEvent {
  type: "respond_approval";
  request_id: string;
  decision: "allow" | "deny";
  updatedInput?: Record<string, unknown>;
  message?: string;
  // On allow with a chosen scope: the SDK `PermissionUpdate[]` echoed
  // back so the CLI records a durable rule. Opaque at this layer.
  updatedPermissions?: unknown[];
}

/**
 * Internal action injected by `CodeSessionStore.respondQuestion`. Not
 * a wire event — never decoded from a frame. Two mutually-exclusive
 * outcomes: answer the questions (`answers`) or decline and reply in prose
 * (`response`, the `Chat about this` path). `dismissed` puts away a question
 * no turn waits on. Exactly one is set.
 */
export interface RespondQuestionActionEvent {
  type: "respond_question";
  request_id: string;
  answers?: Record<string, string>;
  response?: string;
  dismissed?: true;
}

/**
 * Internal action injected by `CodeSessionStore.interrupt`. Not a wire
 * event — never decoded from a frame. The reducer emits an `interrupt`
 * SendFrame effect and clears `queuedSends` per [D05].
 *
 * `reason` marks WHY the interrupt fired when it isn't a plain user Stop —
 * see {@link InterruptReason}. The reducer stashes it (CASE B) so the
 * committed turn's end-state can name the flow that stopped it rather than
 * reading a bare "Interrupted". Absent for an ordinary user-initiated stop.
 */
export interface InterruptActionEvent {
  type: "interrupt_action";
  reason?: InterruptReason;
}

/**
 * Internal action injected by `CodeSessionStore.setPermissionMode`. Not a
 * wire event — never decoded from a frame. The reducer emits a single
 * `permission_mode` SendFrame effect and changes NO transcript state: the
 * session-card's chip reflects the mode from the post-mutation `system_metadata`
 * round-trip (owned by `SessionMetadataStore`), not from this action, per
 * the session-card / Claude-Code-parity plan's round-trip mutation decision.
 */
export interface SetPermissionModeActionEvent {
  type: "set_permission_mode";
  mode: PermissionMode;
}

/**
 * Internal action injected by `CodeSessionStore.setModel`. Not a wire event —
 * never decoded from a frame. The reducer emits a single `model_change`
 * SendFrame effect and changes NO transcript state: the session-card's model chip
 * reflects the model from the post-mutation `system_metadata` round-trip
 * (owned by `SessionMetadataStore`), not from this action, per the session-card /
 * Claude-Code-parity plan's round-trip mutation decision.
 */
export interface SetModelActionEvent {
  type: "set_model";
  model: string;
}

/**
 * Internal action injected by `CodeSessionStore.setEffort`. Not a wire event —
 * never decoded from a frame. The reducer emits a single `effort_change`
 * SendFrame effect and changes NO transcript state: tugcode applies the new
 * reasoning-effort level by respawning claude with `--effort` + `--resume`
 * (no live `set_effort` control verb exists in 2.1.158 — [R07]), and the Z4B
 * effort chip reflects the level optimistically (`SessionMetadataStore`),
 * since the respawn emits no fresh metadata for a resumed session.
 */
export interface SetEffortActionEvent {
  type: "set_effort";
  effort: string;
}

/**
 * Internal action injected by
 * `CodeSessionStore.consumePendingDraftRestore`. Not a wire event. The
 * reducer clears `pendingDraftRestore` to `null` so the prompt-entry
 * editor's `useLayoutEffect` does not re-apply the restore on
 * subsequent snapshot rebuilds. The flow is: CASE A interrupt sets
 * `pendingDraftRestore` → prompt-entry observes the slot via
 * `useSyncExternalStore`, applies it to the editor inside a
 * `useLayoutEffect` keyed on the slot's identity, and dispatches this
 * action. Idempotent — a second consume while the slot is already
 * `null` is a state-ref-stable no-op.
 */
export interface ConsumeDraftRestoreActionEvent {
  type: "consume_draft_restore";
}

/**
 * Internal action injected by `CodeSessionStore.setHeldPrompt`. Not a wire
 * event. Sets or clears `heldPrompt`, the `/compact-then` prompt tugcast holds
 * while the compaction runs, which the transcript draws as a queued row. It
 * never touches `queuedSends`: a queued send would be dispatched by the
 * reducer at the compaction's end, a second send of a prompt tugcast sends.
 */
export interface HeldPromptChangedActionEvent {
  type: "held_prompt_changed";
  held: { text: string; atoms: ReadonlyArray<AtomSegment>; queuedAt: number } | null;
}

/**
 * Internal action injected by `CodeSessionStore.restoreHeldPrompt`. Not a
 * wire event. Offers a prompt back to the composer through
 * `pendingDraftRestore`, as an un-sent queued send is: the `/compact-then`
 * prompt tugcast returned unsent.
 */
export interface RestoreHeldPromptActionEvent {
  type: "restore_held_prompt";
  text: string;
  atoms: ReadonlyArray<AtomSegment>;
}

/**
 * Internal action injected by `CodeSessionStore.insertCommandDraft`. Not
 * a wire event. Parks a `{ name, args }` on `pendingCommandInsert` when a
 * known slash command is clicked in the transcript; the prompt entry
 * observes the slot via `useSyncExternalStore`, seeds the editor with the
 * atomized command inside a `useLayoutEffect`, and dispatches
 * `consume_command_insert`. `name` is the bare command name (no leading
 * slash), `args` the trailing argument text (`""` when none). An empty
 * `name` parks a plain prompt, a prompt offer's Open in New Session: `args` is then
 * the whole draft, seeded as written with no command atom.
 *
 * `submit` is the difference between seeding a draft and running one. A
 * click seeds and stops there, because the draft is the user's to finish;
 * the menu's Run in This Session sets it, and the entry sends the seeded draft as the
 * card's next turn in the same paint. It rides the same slot rather than a
 * second one so a seed and a run cannot be in flight at once — the later
 * one replaces the earlier, which is what a second click already did.
 */
export interface InsertCommandDraftActionEvent {
  type: "insert_command_draft";
  name: string;
  args: string;
  submit: boolean;
}

/**
 * Internal action injected by
 * `CodeSessionStore.consumePendingCommandInsert`. Clears
 * `pendingCommandInsert` to `null` once the prompt entry has seeded the
 * editor. Idempotent — a consume while the slot is already `null` is a
 * state-ref-stable no-op, so the seeding `useLayoutEffect` can fire it
 * without a notification storm.
 */
export interface ConsumeCommandInsertActionEvent {
  type: "consume_command_insert";
}

/**
 * Internal action injected by `CodeSessionStore.insertJot`. Not a wire
 * event. Parks a jot's `{ text, at }` on `pendingJotInsert` when a
 * Jots card jot is dragged onto (or double-clicked into) the prompt entry;
 * the entry observes the slot via `useSyncExternalStore`, inserts the text
 * inside a `useLayoutEffect`, and dispatches `consume_jot_insert`. `at`
 * is the drop point in client coordinates (resolved to a document offset) or
 * `null` for append semantics (click / no coordinates).
 */
export interface InsertJotActionEvent {
  type: "insert_jot";
  text: string;
  /** The atoms standing in `text`, in document order. */
  atoms: AtomSegment[];
  at: { x: number; y: number } | null;
}

/**
 * Internal action injected by `CodeSessionStore.consumePendingJotInsert`.
 * Clears `pendingJotInsert` to `null` once the prompt entry has inserted
 * the text. Idempotent — a consume while already `null` is a state-ref-stable
 * no-op, so the seeding `useLayoutEffect` can fire it without a storm.
 */
export interface ConsumeJotInsertActionEvent {
  type: "consume_jot_insert";
}

/**
 * Internal action injected by `CodeSessionStore.insertAtomDraft`. Not a
 * wire event. Parks one `AtomSegment` on `pendingAtomInsert` when a
 * transcript annotation is inserted as an atom rather than as text; the
 * prompt entry observes the slot via `useSyncExternalStore`, inserts the
 * atom at the caret inside a `useLayoutEffect`, and dispatches
 * `consume_atom_insert`.
 */
export interface InsertAtomDraftActionEvent {
  type: "insert_atom_draft";
  segment: AtomSegment;
}

/**
 * Internal action injected by `CodeSessionStore.consumePendingAtomInsert`.
 * Clears `pendingAtomInsert` to `null` once the prompt entry has inserted
 * the atom. Idempotent — a consume while already `null` is a
 * state-ref-stable no-op, so the seeding `useLayoutEffect` can fire it
 * without a notification storm.
 */
export interface ConsumeAtomInsertActionEvent {
  type: "consume_atom_insert";
}

/**
 * Internal action injected by `CodeSessionStore.insertFiles`. Not a wire
 * event. Parks the dropped `File` objects on `pendingFileInsert` when a
 * surface outside the prompt entry accepts a file drop — the Session card's
 * content area, which has no `EditorView` and no bytes store of its own. The
 * prompt entry observes the slot via `useSyncExternalStore`, runs the files
 * through its own `processAttachmentFiles` pipeline at the caret inside a
 * `useLayoutEffect`, and dispatches `consume_file_insert`.
 */
export interface InsertFilesActionEvent {
  type: "insert_files";
  files: File[];
}

/**
 * Internal action injected by `CodeSessionStore.consumePendingFileInsert`.
 * Clears `pendingFileInsert` to `null` once the prompt entry has taken the
 * files. Idempotent — a consume while already `null` is a state-ref-stable
 * no-op, so the consuming `useLayoutEffect` can fire it without a
 * notification storm.
 */
export interface ConsumeFileInsertActionEvent {
  type: "consume_file_insert";
}

/**
 * Internal action injected by `CodeSessionStore.cancelQueuedSend`. Not
 * a wire event. Removes one entry from `queuedSends` by `turnKey` — a
 * true un-send of a mid-turn submission that was queued but never
 * dispatched (no wire traffic, no server turn). The reducer routes the
 * removed entry's `text` + `atoms` through `pendingDraftRestore` so the
 * prompt-entry can offer the prompt back (seeded iff the editor is
 * empty — a cancel never clobbers in-progress content). A no-op if the
 * `turnKey` is no longer queued (it flushed first — a race).
 */
export interface CancelQueuedSendActionEvent {
  type: "cancel_queued_send";
  turnKey: string;
}

/**
 * `clear_jobs_action` — the Jobs popover's Clear button: drop the
 * jobs ledger's terminal rows (running rows always survive). A
 * deck-local action; no wire traffic. Dispatched by
 * `CodeSessionStore.clearJobs()`.
 */
export interface ClearJobsActionEvent {
  type: "clear_jobs_action";
}

/**
 * `context_breakdown` — `/context`-style per-category token breakdown
 * emitted by tugcode at session_init, after each `cost_update`, and
 * after `compact_boundary`. Also emitted by the tugcast supervisor
 * once at bind time from the persisted `context_breakdown_latest`
 * ledger row so the popover renders pre-populated on a fresh bind.
 *
 * The reducer captures the latest frame onto state and projects it
 * onto `CodeSessionSnapshot.lastContextBreakdown`. Each frame also
 * fires a `record-context-breakdown` effect that persists the
 * payload via the supervisor's `record_context_breakdown` CONTROL
 * handler — the round trip is reducer → CONTROL → supervisor →
 * ledger, mirroring the per-turn telemetry path.
 *
 * `categories[]` carries the per-category token counts in the order
 * the renderer paints them. `autocompact_buffer` is conditional;
 * `mcp_tools` is never present (out of scope).
 */
export type ContextBreakdownEvent = WireEvent<Wire.ContextBreakdown>;

/**
 * `directory_result` — tugcode's answer to an `/add-dir` grant or a folder
 * removal: done, or refused with the reason. Projected onto
 * `CodeSessionSnapshot.lastDirectoryResult`; no phase transition, since
 * either can be answered in any phase.
 */
export type DirectoryResultEvent = WireEvent<Wire.DirectoryResult>;

/**
 * `cost_update` — telemetry frame carrying cumulative dollar cost and
 * per-turn/session accounting. Surfaced through the snapshot's
 * `lastCost` field with no phase transition; `cost_update` can land in
 * any phase. Live fixtures also emit `usage` and `modelUsage` trees
 * with token breakdowns — the reducer passes those through as
 * `unknown` for renderers that want them.
 */
export type CostUpdateEvent = WireEvent<Wire.CostUpdate>;

/**
 * `streaming_usage` — live intra-turn token usage emitted by tugcode
 * from the streaming `message_start` / `message_delta` events of the
 * in-flight turn. `usage` is the same four-token shape `cost_update`
 * carries; `msg_id` is claude's `message.id` for the assistant
 * message the usage belongs to.
 *
 * The reducer publishes each frame via a `write-live-usage` effect
 * (the streaming document's fine-grained live-usage path — never the
 * snapshot) with no phase transition and no persistence — a
 * display-only telemetry frame, like `cost_update`. The terminal
 * `cost_update` is authoritative and supersedes the live frame at
 * turn-complete.
 */
export type StreamingUsageEvent = WireEvent<Wire.StreamingUsage>;

/**
 * `api_retry` — claude's SDK is backing off and retrying a retryable API
 * failure. Display-only telemetry, like `cost_update`: the reducer folds
 * it into `apiRetry` with no phase change, and clears it at the next turn
 * boundary. `deadline` (epoch ms) is stamped by the store wrapper
 * (`arrival + retry_delay_ms`) so the reducer stays time-free; the raw
 * wire fields are snake_case (`max_retries`, `retry_delay_ms`,
 * `error_status`), normalized to camelCase here.
 */
export interface ApiRetryEvent {
  type: "api_retry";
  attempt: number;
  maxRetries: number;
  deadline: number;
  error: string;
  errorStatus: number | null;
}

/**
 * `model_refusal_fallback` — a model declined and the SDK retried the turn on
 * a fallback model (non-fatal recovery). Display-only, like {@link
 * ApiRetryEvent}: the reducer folds it into `refusalFallback` (no phase
 * change), cleared at the next turn boundary. Wire fields are snake_case
 * (`original_model`, `fallback_model`), normalized to camelCase here.
 */
export interface ModelRefusalFallbackEvent {
  type: "model_refusal_fallback";
  originalModel: string;
  fallbackModel: string;
}

/**
 * `output_truncated` — an assistant message closed on `stop_reason:
 * "max_tokens"`, hitting the output ceiling. Display-only: the reducer flips
 * `outputTruncated` true (no phase change), cleared at the next turn boundary.
 * Payload-free.
 */
export type OutputTruncatedEvent = Pick<Wire.OutputTruncated, "type">;

/**
 * `goal_feedback` — the `/goal` Stop-hook evaluator judged the condition
 * unmet and injected guidance to keep the assistant working. A goal run is
 * ONE result cycle; these frames arrive mid-cycle (tugcode translates the
 * synthetic user events — see `tugcode/probes/goal-loop/FINDINGS.md`). The
 * reducer folds each into `CodeSessionState.goal` (round count + the
 * evaluator's latest reason); no phase change, no transcript ink.
 */
export type GoalFeedbackEvent = Pick<Wire.GoalFeedback, "type" | "condition" | "reason">;

/**
 * `compaction_status` — a compaction started (`active`) or ended. Folded into
 * `compacting`, with no phase change, so the card can say what a silent turn
 * is doing.
 */
export type CompactionStatusEvent = Pick<Wire.CompactionStatus, "type" | "active">;

/**
 * `compact_boundary` — claude compacted its context (auto-compaction at
 * capacity, or a native `/compact` dispatched as a stream-json user message).
 * Display-only for the divider: the reducer appends a `system_note`
 * (`source: "compact"`) to the active turn — or, on replay with no open turn,
 * to the last committed turn — rendered as a soft divider. `preTokens` /
 * `postTokens` are normalized from the wire's `pre_tokens` / `post_tokens`.
 * Both are WHOLE resident-window figures in the same measure the per-turn
 * usage walk produces — `pre_tokens` equals the pre-compaction turn's measured
 * window to the token — so `postTokens` IS the honest post-compaction window
 * ([P01], [P02]) and nothing is added to it.
 */
export interface CompactBoundaryEvent {
  type: "compact_boundary";
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
  /**
   * Original JSONL entry time (epoch ms) of the boundary record. Present only
   * on the resume/replay path (tugcode's translator stamps it); live frames
   * omit it, where the reducer's own clock is honest. The divider note this
   * event mints can open a turn's Message list, making its `createdAt` the
   * turn's sort key — so the mint must never fabricate it.
   */
  timestamp?: number;
}

/**
 * `session_stage` — the server rotated this card onto a fresh claude session
 * for the next stage of an arc, announced by tugcode just before the
 * stage's synthetic `session_init`. Display-only: the reducer appends a
 * `system_note` (`source: "stage"`) marking the boundary, exactly as
 * `compact_boundary` does for a compaction — to the active turn when one is
 * open, and otherwise to the last committed turn, which is the ordinary case
 * because the runner rotates a session only once it has gone idle.
 *
 * Nothing else moves. `handleSessionInit` does not clear the transcript, so
 * the arc's earlier stages stay on screen and the whole arc reads as one
 * scroll.
 */
export type SessionStageEvent = Omit<Wire.ReplayStage, "type" | "ipc_version"> &
  Pick<Wire.SessionSegment, "steps" | "prompt"> & {
    type: "session_stage";
    /** The turn key the wrapper minted for `prompt`; present iff `prompt` is. */
    turnKey?: string;
    /**
     * The submission id tugcast dispatched the rotation's prompt under, which
     * its turn latch names the turn by; echoed by tugcode on `session_segment`.
     */
    submissionId?: string;
  };

/**
 * `session_relocation` — the card changed its project directory here. A
 * directory change forks the conversation into a new session in the target
 * directory, and tugcode's replay marks where: after the history carried from
 * the old directory, before the first turn said in the new one. Display-only,
 * like a replayed stage: the reducer asks for one divider and nothing moves.
 */
export type SessionRelocationEvent = {
  type: "session_relocation";
  fromDir: Wire.ReplayRelocation["from_dir"];
  toDir: Wire.ReplayRelocation["to_dir"];
};

/**
 * `compact_summary` — the compaction summary text, emitted right after
 * `compact_boundary` on both paths (live capture and JSONL replay). The
 * reducer folds it into `compactionSeed` so the carry-forward block restores;
 * no phase change, no transcript ink. Latest-wins: a later compaction's
 * summary overwrites an earlier one.
 */
export type CompactSummaryEvent = Pick<Wire.CompactSummary, "type" | "summary">;

/**
 * `permission_mode_refused` — claude refused a `set_permission_mode`, and
 * tugcode put the session back. Display-only: the reducer records it on
 * `permissionModeRefused` (no phase change). Wire fields are snake_case
 * (`current_mode`), normalized to camelCase here.
 */
export interface PermissionModeRefusedEvent {
  type: "permission_mode_refused";
  mode: string;
  currentMode: string;
  error: string;
}

/**
 * `unknown_event` — tugcode's forward-compat catch-all: claude streamed a
 * top-level event type this build doesn't translate. Display-only, like
 * {@link ApiRetryEvent}: the reducer folds it into `unknownEvent` (no
 * phase change) so the card can surface a soft warn banner. The wire
 * fields are snake_case (`original_type`, `payload_hex_preview`),
 * normalized to camelCase here.
 */
export interface UnknownEventEvent {
  type: "unknown_event";
  originalType: string;
  payloadHexPreview: string;
}

/**
 * `error` — a wire-level error frame distinct from SESSION_STATE
 * errored and from transport close. Listed in the outbound event table
 * (design doc) but never captured in v2.1.105 fixtures, so tests
 * exercise it via synthetic dispatch. Routes to the `errored` phase
 * with cause `wire_error`. `site` and `recoverable` may be absent
 * (`LegacyOptional` in `@tugproto/outbound-decoders`).
 */
export type WireErrorEvent = WireEvent<Wire.ErrorEvent, "site" | "recoverable"> &
  Partial<Pick<Wire.ErrorEvent, "site" | "recoverable">>;

/**
 * Internal event mapped from a `SESSION_STATE { state: "errored" }`
 * frame. The store's `frameToEvent` extracts the `detail` field from
 * the wire payload; the reducer rolls it into `state.lastError.message`.
 * `"spawning"` and `"live"` map to {@link SessionSpawnStateEvent}; the
 * others (`pending`, `closed`, …) are dropped in `frameToEvent`.
 */
export interface SessionStateErroredEvent {
  type: "session_state_errored";
  detail?: string;
}

/**
 * Internal event mapped from a `SESSION_STATE { state: "spawning" | "live" }`
 * frame: the session's tugcode is being spawned, or the spawn is ready and
 * claude has said `session_init`. A catch-up asked of a spawning session is
 * answered only after its ready, so these move the catch-up's horizon.
 */
export interface SessionSpawnStateEvent {
  type: "session_spawn_state";
  state: "spawning" | "live";
}

/**
 * Internal event injected when `ConnectionLifecycle` fires
 * `connectionDidClose`. Not a wire event — the store subscribes to the
 * lifecycle at construction and dispatches this action per [D06].
 * The reducer always sets `transportState = "offline"`; non-idle
 * phases additionally flip to `errored` and stamp `lastError`.
 */
export interface TransportCloseEvent {
  type: "transport_close";
}

/**
 * Internal event injected when `ConnectionLifecycle` fires
 * `connectionDidReconnect` (or, defensively, an open from any state).
 * The reducer moves `transportState` from `offline` to `restoring`;
 * `transport_settled` is what eventually clears it back to `online`
 * once the per-card binding is re-acked. Per [D08], an open while
 * already `online` is a no-op (state ref unchanged) so duplicate
 * lifecycle dispatches don't churn subscribers.
 */
export interface TransportOpenEvent {
  type: "transport_open";
}

/**
 * Internal event injected by the `cardSessionBindingStore` subscription
 * once the per-card binding is (re-)established. Distinct from
 * `transport_open` because the wire being live does not by itself mean
 * the supervisor has re-acked this card's session — the card stays in
 * `restoring` until the binding lands, then this event flips
 * `transportState` to `online`. Per [D04].
 */
export interface TransportSettledEvent {
  type: "transport_settled";
}

/**
 * Internal event dispatched by `notifyColdRevealSettled` when the
 * transcript host's list raises its first settle after the initial resume
 * replay (or the host's settle bound runs out). Flips the monotonic
 * `coldRevealSettled`, which releases `RestoreGate`'s hold on the card.
 */
export interface ColdRevealSettledEvent {
  type: "cold_reveal_settled";
}

/**
 * Internal event that re-seeds a freshly constructed store's send queue
 * with messages stranded when the previous store for this card was
 * disposed.
 *
 * A reconnect disposes every card's services bag before any restore is
 * attempted, so a message the user queued during a turn would die with
 * the bag. The sends are captured before disposal and handed to the
 * replacement store here; they drain at the end of replay like any
 * other queued send.
 *
 * Ignored unless the store's queue is empty, so seeding can never
 * clobber a send the user made in the meantime.
 */
export interface SeedQueuedSendsEvent {
  type: "seed_queued_sends";
  sends: ReadonlyArray<{
    content: ContentBlock[];
    text: string;
    atoms: AtomSegment[];
    turnKey: string;
    origin: "user" | "wheel";
    queuedAt: number;
    /**
     * Carried across the store disposal like every other field: a prompt held
     * for the network on one store is still held on the store that inherits
     * it. Re-seeding it unheld would send it into the same dead path the hold
     * was raised for.
     */
    held: boolean;
    /**
     * Carried the same way: a message already on the wire, which claude
     * holds, re-seeded as unsent would be flushed to claude a second time.
     * See {@link QueuedSend.sent}.
     */
    sent?: true;
    /** Carried with `sent` — see {@link QueuedSend.withdrawing}. */
    withdrawing?: true;
  }>;
}

/**
 * The host's network path transitioned to `satisfied` — injected by
 * `CodeSessionStore`, which watches `networkPathStore` and dispatches only on
 * the transition, never on a repeat report.
 *
 * It is a **nudge to try**, and the only thing it does is release held sends
 * ([P10]). It is not an assurance: a captive portal reports a satisfied path
 * while answering every request with its login page, so the release is
 * optimistic by design — the send that follows finds out for itself, and the
 * turn's own retries report what happens.
 */
export interface NetworkPathSatisfiedEvent {
  type: "network_path_satisfied";
}

/**
 * Internal event mapped from a CONTROL frame of shape
 * `{ type: "error", detail: "session_unknown", tug_session_id }`.
 * Supervisor emits this when a CODE_INPUT arrives for a session it
 * doesn't know about (orphan dispatcher) — the classic "stale
 * session_id after server reconnect" failure mode. The frame carries
 * `tug_session_id`, so the per-card filter routes it cleanly via the
 * normal session-match path.
 */
export interface SessionUnknownEvent {
  type: "session_unknown";
  detail?: string;
}

/**
 * Internal event mapped from a CONTROL frame of shape
 * `{ type: "error", detail: "session_not_owned" }`. Router's P5 authz
 * check emits this when a client sends CODE_INPUT for a session that
 * another client owns — or, more commonly, a session this client
 * never registered via `spawn_session`. The frame carries the
 * `tug_session_id` the rejected write was for (`router.rs`'s
 * `InputDecision::NotOwned`), so it routes to exactly the card whose
 * write died and the reducer ends that card's turn from any live phase.
 *
 * It used to ship as a bare `{type, detail}`, which left every card
 * guessing from its own phase whether the rejection was its own. That
 * guess could only recognize a card still waiting on its first token —
 * so a rejected approval, interrupt, or mode write (all of which leave
 * the phase further along) was dropped by every card, and the turn it
 * killed stayed live forever.
 */
export interface SessionNotOwnedEvent {
  type: "session_not_owned";
  detail?: string;
}

/**
 * Internal event mapped from a CONTROL frame of shape
 * `{ type: "request_replay_dropped", ask_id, tug_session_id }`: tugcast
 * dropped, unanswered, a `request_replay` this card named `askId` from the
 * session's queue — a reset discarding the session, or a retry over a spawn
 * that died — and from tugcode's CODE_OUTPUT frame of the same `type`, for an
 * ask that reached it while a replay ran (`replay_in_flight`). The ask will
 * never be answered, so a catch-up waiting on it ends at once rather than at
 * its deadline.
 */
export interface RequestReplayDroppedEvent {
  type: "request_replay_dropped";
  askId: string;
}

/**
 * Internal event mapped from tugcast's `frame_refused` notice (see
 * `lib/frame-refused.ts`) when the refused frame was on CODE_OUTPUT: a piece
 * of this card's transcript was too large to send, and is not coming.
 */
export interface TranscriptFrameRefusedEvent {
  type: "transcript_frame_refused";
  /** The refused frame's own `type`, or null when tugcast could not read it. */
  frameType: string | null;
}

/**
 * Emitted by tugcode when a `--session-mode resume` spawn fails.
 * Forwarded by tugcast on the CODE_OUTPUT feed as a normal stream-json
 * message; `CodeSessionStore`'s `acceptFrame` maps it to this event
 * and the reducer rolls it into `lastError` with cause `"resume_failed"`.
 *
 * The store does not change phase on this event — the phase flip to
 * `errored` arrives via the subsequent `session_state_errored` event
 * that the bridge broadcasts after promoting the EOF to a terminal
 * `ResumeFailed` outcome. The card observer reads `lastError.cause`
 * and clears the binding so the picker re-presents with the reason.
 */
export type ResumeFailedEvent = WireEvent<Wire.ResumeFailed>;

/**
 * Replay user-message frame emitted by tugcode's JSONL replay
 * translator (cold-boot) and by tugcode's mid-turn snapshot path
 * (`emitInflightTurnFromActiveTurn`). The reducer's
 * `handleAddUserMessage` mints a `pendingTurn` whose
 * `initialMessages` is `[user_message]`; the subsequent
 * `assistant_text` / `turn_complete` events commit a `TurnEntry`
 * into `transcript`.
 *
 * Named after the substrate operation it performs — adds a
 * `user_message` Message to the substrate ([D15]). Symmetric with
 * `content_block_start { kind: "text" | "thinking" | "tool_use" }`'s
 * message-kind-keyed naming; sets the `add_<kind>` template for
 * Step 8's `add_system_note` and any future Message-creating IPC
 * event.
 *
 * No `msg_id` field. Under [D14], the reducer's `activeMsgId` is set
 * only by the first content event (`assistant_text` / `thinking_text`
 * / `tool_use` / `content_block_start`) — never pre-bound from a
 * user-side opener. The translator's `openTurnMsgId` tracker ([D13])
 * holds whatever synthesized id it minted; that id is
 * translator-internal and never reaches the wire on this frame.
 * `committedMsgIds` dedupe is therefore assistant-side-only.
 *
 * This event is only meaningful while `phase === "replaying"`; the
 * reducer drops it in any other phase so a stray frame on a live
 * session can't corrupt `pendingTurn`.
 *
 * See `arc/tugplan-session-wake.md` [D14] (activeMsgId
 * tracking), [D15] (add_<kind> naming), and `#spec-wire-frames` for
 * the canonical wire-shape definition.
 */
export interface AddUserMessageEvent {
  type: "add_user_message";
  /**
   * Synthesized substrate text — built by
   * `synthesizeUserMessageFromBlocks` in the store wrapper from the
   * inbound frame's `content` blocks before dispatch. Same shape as
   * {@link SendActionEvent.text}; the reducer builds a `UserMessage`
   * Message from it verbatim.
   */
  text: string;
  /**
   * Synthesized atom array — parallel to `text`. Same shape as
   * {@link SendActionEvent.atoms}; the reducer goes straight onto
   * `UserMessage.attachments`.
   */
  atoms: ReadonlyArray<AtomSegment>;
  tug_session_id?: string;
  /**
   * Stable per-turn React-key seed, generated by the store wrapper
   * before dispatch. Same contract as {@link SendActionEvent.turnKey}
   * — keeps the reducer pure.
   */
  turnKey: string;
  /**
   * Optional original wall-clock timestamp (epoch ms) of the user JSONL
   * entry that produced this opener. Set only on the replay path so the
   * reducer stamps the synthesized `UserMessage.submitAt` with the
   * original submission time. Live `add_user_message` frames omit it
   * and the reducer falls back to `Date.now()`.
   */
  timestamp?: number;
  /**
   * Claude's user-prompt-record `uuid` — the `/rewind` anchor ([#step-7-1]),
   * carried on the replay / mid-turn-snapshot path (the only paths that emit
   * `add_user_message`). The reducer stamps it onto the turn's
   * `pendingTurn.promptUuid` so it commits onto the `TurnEntry`. The
   * steady-state live path carries the anchor on a separate `prompt_anchor`
   * frame instead. Optional — older sessions / pre-[#step-7-1] frames omit it.
   */
  promptUuid?: string;
  /**
   * Legacy fake-compaction replay recognition ([P06]). Set only on the replay
   * path of an *old* JSONL whose first opener carried a `<!-- tug:compact-seed
   * -->` block from Tug's former summarize/respawn/seed flow (the store wrapper
   * split it off with `splitCompactionSeed`). The reducer re-marks
   * `compactionSeed` so those historical transcripts keep restoring their
   * carry-forward summary. Native `/compact` (this plan) carries the summary on
   * a dedicated `compact_summary` frame instead; absent for ordinary messages.
   */
  compactionSummary?: string;
  /**
   * Set on the replay path when this opener is a `/compact` *summarization*
   * prompt (a canceled compaction's throwaway turn that claude persisted to
   * the discarded session's JSONL). The reducer marks the turn suppressed so
   * its `turn_complete` drops the transcript append — the turn must never
   * commit, live or on reload.
   */
  suppressedTurn?: boolean;
  /**
   * Who authored this submission, as the **producer** states it — never as the
   * reader works it out. Set only on the replay path, and only on the one
   * frame tugcode's translator identified as an arc-arc stage session's
   * opening prompt: the Wheel's words rather than the user's. Absent
   * everywhere else, and the reducer defaults to `"user"`, which is the line
   * {@link SendActionEvent}'s live path has always taken.
   */
  origin?: "user" | "wheel";
  /**
   * Set when this opener begins tugcode's mid-turn snapshot (the wire
   * frame's `inflightSnapshot`). A shadowed bracket reads it as the point
   * where the JSONL history ends and the live turn's own record begins.
   */
  inflightSnapshot?: boolean;
  /**
   * The submission this frame renders (the wire frame's `submissionId`).
   * The reducer drops a second copy of an id the bracket already holds.
   */
  submissionId?: string;
  /**
   * When the user pressed send (the wire frame's `submittedAt`), where tugcast
   * recorded it. {@link timestamp} is when claude took the message in, which
   * for a queued one is later.
   */
  submittedAt?: number;
  [key: string]: unknown;
}

/**
 * Where claude has got to with a message (the wire's `command_lifecycle`),
 * keyed on the submission id the deck sent it under. The reducer reads
 * `started` — claude took the message in — to seat a waiting row in the
 * running turn ([B07]), and `cancelled` / `discarded` / `refused` to take one
 * out of the queue. `queued` and `completed` say nothing the card draws.
 */
export type CommandLifecycleEvent = WireEvent<Wire.CommandLifecycle>;

/**
 * A turn claude opened for a message it did not merge into the turn before
 * (the wire's `follow_on_started`). tugcode announces it once, right after
 * claude's `command_lifecycle started` for the message, and before any of the
 * turn's own frames — the deck did not open this turn, so without the
 * announcement every frame of it would arrive at an idle card.
 *
 * The reducer draws it as a continuation of the exchange it follows ([B03]):
 * the message seats at the point claude took it in, and the work it caused
 * continues under it, the same shape a merged message takes.
 *
 * `text` / `atoms` are the store wrapper's synthesis of the frame's
 * `content`, used only when the card holds no copy of the message already;
 * `turnKey` is a React-key seed minted the same way, for the turn the
 * reducer opens when there is nothing to continue.
 */
export interface FollowOnStartedEvent {
  type: "follow_on_started";
  /** The message's submission id, when tugcode received one. */
  submissionId?: string;
  text: string;
  atoms: ReadonlyArray<AtomSegment>;
  turnKey: string;
}

/**
 * Live-path `/rewind` anchor ([#step-7-1]). tugcode emits one `prompt_anchor`
 * per steady-state live turn once it captures the user-prompt `uuid` from
 * claude's echo. The reducer stamps it onto the active `pendingTurn` so it
 * commits onto the `TurnEntry`; a no-op when there's no pending turn or the
 * anchor is already set (first wins). Purely additive — never mints a turn.
 */
export type PromptAnchorEvent = WireEvent<Wire.PromptAnchor>;

/**
 * Relayed `rewind_preview_result` ([#step-7-1]) — the per-turn diff-stat for
 * the anchor the sheet requested via `rewind_preview`. The reducer folds it
 * into `rewindPreviews[promptUuid]` (clearing the `loading` flag).
 */
export type RewindPreviewResultEvent = WireEvent<Wire.RewindPreviewResult>;

/**
 * Relayed `rewind_result` ([#step-7-2]) — the applied-rewind ack. The reducer
 * records it as `lastRewindResult` AND, for a successful conversation/both
 * rewind, performs the LOCAL transcript truncation (drop the anchor turn and
 * everything after; survivors keep their `turnKey`/`msgId` byte-identical so
 * React preserves their mounts — [L26]). Coupling the truncation to the ack
 * (not an optimistic pre-send mutation) means a refused rewind never mangles
 * the transcript.
 */
export type RewindResultEvent = WireEvent<Wire.RewindResult>;

/**
 * Store-method action ([#step-7-3]): request a per-turn diff-stat preview.
 * Marks `rewindPreviews[promptUuid] = { loading: true }` and emits a
 * `rewind_preview` CODE_INPUT frame. No transcript change.
 */
export interface RequestRewindPreviewActionEvent {
  type: "request_rewind_preview";
  promptUuid: string;
}

/**
 * Store-method action ([#step-7-3]): apply a `/rewind`. Emits a
 * `session_rewind` CODE_INPUT frame ([#step-7-1]/[#step-7-2]); the transcript
 * truncation (for conversation/both) happens later, when the matching
 * `rewind_result` ack lands. No optimistic transcript mutation.
 *
 * `draft` is the rewound-to turn's command (text + attachments). The reducer
 * stashes it and, when the matching successful `rewind_result` ack lands,
 * routes it into `pendingDraftRestore` alongside the transcript truncation —
 * so rewinding places that command back into the composer for re-edit. The
 * seeding is coupled to the wire ack (not a React effect), matching the
 * truncation's discipline so a refused rewind never seeds the editor.
 */
export interface SessionRewindActionEvent {
  type: "session_rewind_request";
  promptUuid: string;
  scope: "conversation" | "code" | "both";
  fork?: boolean;
  draft?: {
    text: string;
    atoms: ReadonlyArray<AtomSegment>;
  };
}

/**
 * Bracket marker emitted by tugcode when claude resumes from idle in
 * response to an async deferred-completion event (Monitor timeout,
 * CronCreate firing, ScheduleWakeup arriving, etc.). The reducer
 * transitions `phase: idle → waking` and accepts the subsequent
 * assistant content that would otherwise be dropped by guards
 * expecting an active turn.
 *
 * The bracket closes implicitly on the next `turn_complete` (no
 * separate `wake_complete` event — the reducer's commit path extends
 * to map `waking → idle`).
 *
 * `wake_trigger` is a verbatim forward of the SDK's
 * `SDKTaskNotificationMessage` payload (`@anthropic-ai/claude-agent-sdk/
 * sdk.d.ts:1659-1668`). All five subfields are required — tugcode
 * forwards them as-is from the SDK event.
 *
 * Tools using active-polling (`Bash` / `Agent` with
 * `run_in_background: true`) do NOT trigger this event — they keep
 * claude actively polling rather than going idle, so there is no
 * wake to bracket.
 *
 * See `arc/tugplan-session-wake.md` [D01], [D02] for the
 * bracket pattern and detection rationale.
 */
export type WakeStartedEvent = WireEvent<Wire.WakeStarted> & {
  turnKey: string;
  /**
   * The id tugcast's turn latch opened this wake under. Stamped only on a
   * live wake; a replayed one carries none.
   */
  turnId?: string;
};

/**
 * Neutral assistant-originated turn opener — the reducer event the store
 * wrapper mints from tugcode's wire `assistant_opener` frame
 * (`tuglaws/turn-metric.md` S02). Opens an `origin: assistant` turn that
 * holds orphan assistant content (a `--continue` leading orphan, a
 * `/compact` continuation, or any assistant output with no open turn) with
 * **no user message** — the honest replacement for the deleted synthesized
 * empty `add_user_message`. The reducer seeds an empty message scratch, so
 * the turn renders assistant-only (`#a`), never as a phantom user row.
 *
 * Distinct from {@link WakeStartedEvent}: a wake is an assistant-originated
 * turn carrying wake annotations (trigger, jobs fold, `waking` phase); this
 * opener is the wake-baggage-free variant.
 */
/**
 * Server-originated turn opener — the reducer event the store wrapper mints
 * from tugcast's wire `tug_notice` frame.
 *
 * Tug can start a turn itself: the base-motion engine injects one when an arc's
 * base moves under it. Journaling that injection makes it real to the server and
 * to a later reload, but it puts no row on screen — the transcript's live user
 * row comes from the composer echoing its own submission, and an injection has
 * no composer. Without this frame the agent would begin working with no visible
 * cause. So: **no server-initiated turn is ever unannounced.**
 *
 * The turn it opens is `origin: assistant` and seeds a `system_note` head rather
 * than a `user_message` — the words are Tug's, and attributing them to the user
 * would put them in the user's mouth in their own transcript. `origin` names
 * which subsystem spoke and becomes the row's label.
 */
export interface TugNoticeEvent {
  type: "tug_notice";
  /** Which subsystem spoke (e.g. `"base-motion"`) — the row's attribution. */
  origin?: string;
  /** The notice body, the same text the injected submission carried. */
  text?: string;
  /**
   * Tug telling this session something, with **no turn behind it** (Spec S04).
   *
   * Absent or `false` is the original shape: the notice is an injected turn's
   * opener, so it opens one. `true` says nothing follows, and a turn opened
   * there would never end — the session would sit at `waking` over work
   * nobody is doing.
   */
  standalone?: boolean;
  timestamp?: number;
  tug_session_id?: string;
  /**
   * A base-motion notice's outcome as data (Spec S06) — what lets the
   * transcript draw the replay as a receipt instead of a paragraph.
   */
  facts?: BaseMotionNoticeFacts;
  /** Same mint contract as {@link AssistantOpenerEvent.turnKey}. */
  turnKey: string;
  /**
   * The submission id of the turn this notice opens, which tugcast's turn
   * latch names the turn by. Absent on a standalone notice.
   */
  submissionId?: string;
  /**
   * A user notice's synthesized atoms, one per `U+FFFC` in `text`, built
   * from its `content` in the engine. Absent on every other notice.
   */
  atoms?: AtomSegment[];
  /**
   * The content blocks a user notice's turn carried on the wire (tugcast's
   * `/compact-then` held prompt). Absent on every other notice.
   */
  content?: ContentBlock[];
  [key: string]: unknown;
}

export type AssistantOpenerEvent = WireEvent<Wire.AssistantOpener> & { turnKey: string };

/**
 * Background-job lifecycle opener — tugcode's forward of claude's
 * `system/task_started` event, snake_case wire fields narrowed to
 * camelCase by the store wrapper (`narrowTaskStartedFrame` in
 * `select-jobs.ts`).
 *
 * **Terminology guard:** despite the `task_` wire spelling, this is
 * the *background-jobs* vocabulary (the JOBS cell), unrelated to the
 * `TaskCreate` / `TaskUpdate` *tool calls* that drive the todo list
 * ([D100]).
 *
 * The frame fires for every task, foreground and background, and again
 * for each `SendMessage` restart of an agent (same `taskId`, new `runId`,
 * `toolUseId` naming the `SendMessage` call). `isBackgrounded` is claude's
 * own statement of whether the task is background work; `ownedBySubagent`
 * marks a task a subagent started inside its own run. `taskType`
 * distinguishes kind (`"local_bash"` / `"local_agent"`), not mode.
 * Empirical contract: `stream-json-catalog/`.
 */
export interface TaskStartedEvent {
  type: "task_started";
  taskId: string;
  toolUseId: string;
  description: string;
  taskType: string;
  subagentType?: string;
  isBackgrounded?: boolean;
  runId?: string;
  ownedBySubagent?: boolean;
  tug_session_id?: string;
  [key: string]: unknown;
}

/**
 * claude's whole background roster — `system/background_tasks_changed`,
 * every task it is running in the background, sent at each launch,
 * restart and finish, a beat ahead of the `task_started` it announces.
 * The reducer folds it open-only into the jobs ledger.
 */
export interface BackgroundTasksChangedEvent {
  type: "background_tasks_changed";
  tasks: readonly {
    taskId: string;
    taskType: string;
    description: string;
  }[];
  tug_session_id?: string;
  [key: string]: unknown;
}

/**
 * Background-job status flip — tugcode's forward of claude's
 * `system/task_updated` event with the `patch` object flattened
 * (`status` / `endTime`). Observed `status` vocabulary: `"completed"`
 * / `"failed"` / `"killed"` (a stop reads `"killed"` here). Same
 * terminology guard and empirical contract as
 * {@link TaskStartedEvent}.
 */
export interface TaskUpdatedEvent {
  type: "task_updated";
  taskId: string;
  status: string;
  endTime?: number;
  tug_session_id?: string;
  [key: string]: unknown;
}

/**
 * Background-job progress tick — tugcode's forward of claude's
 * `system/task_progress` event, fired while a backgrounded agent runs
 * (once per observable step, e.g. a tool call completing). Carries the
 * agent's most recent tool (`lastToolName`) and cumulative `usage`
 * (tokens / tool-use count / wall-clock) so the JOBS cell can show what
 * a running agent is doing instead of a bare running→done flip. Same
 * terminology guard and foreground-fires-too caveat as
 * {@link TaskStartedEvent}; the reducer folds it onto an existing job
 * row and never inserts one.
 */
export interface TaskProgressEvent {
  type: "task_progress";
  taskId: string;
  toolUseId: string;
  description: string;
  subagentType?: string;
  lastToolName?: string;
  usage?: {
    totalTokens?: number;
    toolUses?: number;
    durationMs?: number;
  };
  tug_session_id?: string;
  [key: string]: unknown;
}


/**
 * Bracket marker emitted by the replay translator at the start of a
 * JSONL replay window. The reducer transitions
 * `phase: {idle | errored} → replaying` and gates `canSubmit` /
 * `canInterrupt` to `false` for the duration.
 */
export type ReplayStartedEvent = WireEvent<Wire.ReplayStarted>;

/**
 * Bracket marker emitted by the replay translator at end-of-JSONL
 * (or on a hard-budget timeout). The reducer transitions
 * `phase: replaying → idle` and populates `lastReplayResult`.
 * `count` is the number of `turn_complete` events emitted during the
 * window; `error` is set for non-success terminations.
 */
export type ReplayCompleteEvent = WireEvent<Wire.ReplayComplete>;

/**
 * Internal action injected by `CodeSessionStore.notifyResumeBindingLanded()`.
 * Not a wire event. The reducer flips `replayPreflightActive` to `true`
 * (only from idle + not-already-active) and emits a `schedule_timer`
 * effect for `REPLAY_PREFLIGHT_TIMEOUT_MS`. Idempotent — a second
 * `bind_resume_acknowledged` while preflight is already active is a
 * reducer no-op (no second timer is scheduled).
 */
export interface BindResumeAcknowledgedEvent {
  type: "bind_resume_acknowledged";
}

/**
 * Internal action dispatched by the store immediately before it sends a
 * load-previous (older-range) replay request. Marks the next replay
 * bracket as a *prepend*: the reducer routes the bracket's committed
 * turns to the store's prepend-staging buffer (`append-transcript
 * { prepend: true }`) and flushes them ahead of the existing transcript
 * at `replay_complete`. The flag is set here (not derived from window
 * metadata) because turns commit during the bracket, before
 * `replay_complete`'s metadata lands. Cleared at `replay_complete`.
 */
export interface BeginLoadPreviousEvent {
  type: "begin_load_previous";
  /**
   * The turns the load asked for, for the sheet's determinate progress. The
   * session engine keeps it; the reducer has no use for it.
   */
  target?: number;
}

/**
 * Mark the next replay bracket as a catch-up: a body that went dormant
 * asking, on its reveal, for the turns it missed. The bracket's turns append
 * as a normal bracket's do: one the card holds is deduped away, save a tail a
 * deadline committed from the middle, which the bracket's whole copy replaces
 * where it stands. Its `replay_complete` keeps the loaded window's start, since the turns it
 * carries continue the transcript rather than replacing it. Ended when the
 * bracket closes or is abandoned, or when `CATCH_UP_DEADLINE_MS` passes with
 * no bracket at all.
 *
 * A card that went dormant with a bracket open re-asks that bracket instead:
 * when the reducer holds the window the open bracket was asked with, the store
 * re-sends it, and the new bracket closes as that one would have; without it
 * the store asks for what follows the turns it holds, and the window keeps its
 * start as any catch-up's does.
 */
export interface BeginCatchUpEvent {
  type: "begin_catch_up";
  /**
   * The id the store minted for the ask and sends as its `ask_id`. Minted
   * there, not here, because the store sends the ask, and its mirror of the
   * reducer's state can trail a dispatch — mid-stream, or inside a bracket's
   * fold — so an id read back from it after the dispatch would be stale.
   */
  askId: string;
  /**
   * The card whose reveal asked, when the caller knows it: carried only so
   * the catch-up's log line can name the card (`catch-up-log.ts`).
   */
  cardId?: string;
}

/**
 * Internal action: the store has asked for a replay with `window`. The
 * reducer holds the window for the bracket that answers, so a card that goes
 * dormant inside that bracket can ask for the same window again on its
 * reveal (see {@link BeginCatchUpEvent}).
 */
export interface ReplayAskedEvent {
  type: "replay_asked";
  window: ReplayWindow;
}

/** Internal action: `CATCH_UP_DEADLINE_MS` passed since `begin_catch_up`. */
export interface TickCatchUpEvent {
  type: "tick_catch_up";
}

/**
 * Internal action: the body went dormant, and its subscription is about to
 * empty. The page hears nothing of its session until its reveal's
 * `begin_catch_up`, so the deadlines that measure a bracket's silence and its
 * length stop here and start again from the reveal: a sleeping card never
 * wakes to a stall it could not have heard end.
 */
export interface WentDormantEvent {
  type: "went_dormant";
}

/**
 * Internal action: the dormant body is shown again with nothing to ask — its
 * session cannot answer a catch-up — so the deadlines `went_dormant` stopped
 * start again from now. `begin_catch_up` does the same as part of its ask.
 */
export interface WokeEvent {
  type: "woke";
}

/**
 * Internal action dispatched by the store after the transcript cap evicted
 * the oldest committed turns from the loaded window. The reducer advances
 * the recency window past them — `firstLoadedTurnIndex` by `evicted`,
 * `hasOlder` true — so the load-previous door pages them back in exactly as
 * it does for a partially restored session — and drops `evictedMsgIds` from
 * `committedMsgIds`, so the set stays the size of the window and a turn paged
 * back in is not deduped away as already committed. `windowTurns` is the
 * window's context-turn count before the eviction, which sizes `totalTurns`
 * when no replay ever reported one.
 */
export interface TranscriptEvictedEvent {
  type: "transcript_evicted";
  evicted: number;
  evictedMsgIds: string[];
  windowTurns: number;
}

/**
 * Internal action dispatched by the soft-budget timer
 * (`REPLAY_SOFT_BUDGET_MS` after `replay_started`). The reducer flips
 * `replaySoftBudgetElapsed` to `true`. Dropped if not currently in
 * the `replaying` phase (defensive — the timer is canceled on phase
 * exit, but a race in dispatch ordering could still deliver a stale
 * tick).
 */
export interface TickSoftBudgetEvent {
  type: "tick_soft_budget";
}

/**
 * Internal action dispatched by the timeout-dwell timer
 * (`REPLAY_TIMEOUT_DWELL_MS` after `replay_complete{replay_timeout}`).
 * The reducer flips `replayTimeoutDwellActive` back to `false`,
 * dismissing the timeout banner.
 */
export interface TickTimeoutDwellDoneEvent {
  type: "tick_timeout_dwell_done";
}

/**
 * Internal action dispatched by the preflight last-resort timer
 * (`REPLAY_PREFLIGHT_TIMEOUT_MS` after `bind_resume_acknowledged`).
 * The reducer flips `replayPreflightActive` to `false`. The 12s timer
 * is the escape hatch for the case where `replay_started` never
 * lands — the banner dismisses on its own rather than hanging
 * forever.
 */
export interface TickPreflightDoneEvent {
  type: "tick_preflight_done";
}

/**
 * Internal action dispatched by the replay silence timer
 * (`REPLAY_SILENCE_DEADLINE_MS` after the last wire frame inside a
 * replay bracket). The reducer abandons the bracket and raises a
 * `replay_stalled` `lastError`. Dropped outside the `replaying` phase.
 */
export interface TickReplaySilenceEvent {
  type: "tick_replay_silence";
}

/**
 * Internal action dispatched by the replay bracket cap
 * (`REPLAY_BRACKET_DEADLINE_MS` after the bracket opened, regardless of
 * what arrived inside it). The reducer abandons the bracket and raises a
 * `replay_bracket_timeout` `lastError` — a distinct cause from
 * `replay_stalled`, so a log or a bug report tells a bracket that went
 * quiet apart from one that never ended. Dropped outside `replaying`.
 */
export interface TickReplayBracketEvent {
  type: "tick_replay_bracket";
}

/**
 * Internal action dispatched by the replay shadow's deadline
 * (`REPLAY_SHADOW_DEADLINE_MS` after a `replay_started` landed on a live
 * turn and was shadowed rather than entered). The reducer lifts the
 * shadow so live frames flow again; nothing is abandoned, because nothing
 * was entered. Dropped when no shadow is active.
 */
export interface TickReplayShadowEvent {
  type: "tick_replay_shadow";
}

/**
 * Internal action dispatched by the interrupt deadline
 * (`INTERRUPT_SILENCE_DEADLINE_MS` after a CASE B stop went out with no
 * answer of any kind). The reducer raises `stopStalled` and stands the
 * interrupt down — but does **not** end the turn, which it has no
 * evidence about ([P01]). Dropped when `interruptInFlight` is already
 * false, which is the race where a receipt landed in the same tick.
 */
export interface TickInterruptSilenceEvent {
  type: "tick_interrupt_silence";
}

/**
 * Internal action dispatched by the stream-stall timer
 * (`STREAM_SILENCE_STALL_MS` after the last stream event of a live turn).
 * The reducer raises `streamStalled`, which is all it does: no turn ends, no
 * error is stamped, and Stop stays live. Dropped outside a live turn phase,
 * which is the race where a turn ended in the same tick the timer fired.
 */
export interface TickStreamStallEvent {
  type: "tick_stream_stall";
}

/**
 * Local action — the user pressed Force Stop, the control an unanswered
 * stop turns the submit button into. Emits `stop_all_work`, the verb
 * tugcode already implements and answers; a no-op from any state where
 * `stopStalled` is false, so there is no door to Force Stop that does
 * not run through a stop that went unanswered ([P02]).
 */
export interface ForceStopActionEvent {
  type: "force_stop";
}

/**
 * Local action — the unified Stop / Escape gesture. The engine pops the
 * newest pending interactive against its own state: the newest queued send
 * is cancelled; with none, a stop that already went unanswered escalates to
 * Force Stop; otherwise the turn is interrupted. Decided in the reducer, so
 * an Escape a frame after Enter cancels the send it queued rather than
 * interrupting a turn the page had not yet seen it join.
 */
export interface PopInteractiveActionEvent {
  type: "pop_interactive";
}

/**
 * tugcode's answer to `stop_all_work`: the group was swept and the
 * respawn's handshake acked. Sent on its failure paths too, which is why
 * the deck consumes it — `handleStopAllWork` also closes the turn with
 * `turn_cancelled{is_recovery:true}`, so this is the belt to that frame's
 * braces, and a teardown that half-worked still settles the card.
 */
export type StopAllWorkDoneEvent = WireEvent<Wire.StopAllWorkDone>;

/**
 * tugcast's turn latch for this card's session, as the session row reports
 * it: whether a turn is running, and which turn the latch last opened. The
 * body reads it from `deck.cards` and hands it to the store. `null` is a
 * reading nobody can give (no row, or a tugcast that does not report the
 * latch), and decides nothing.
 */
export interface ServerTurnLatch {
  active: boolean;
  turnId: string | null;
}

/**
 * `server_turn` — a new reading of tugcast's turn latch. The reducer keeps
 * it as `serverTurn`; an idle card also records the turn it names as one it
 * is past. `cardId` rides for the engine, which remembers it for the
 * catch-up a correction asks.
 */
export interface ServerTurnEvent {
  type: "server_turn";
  latch: ServerTurnLatch | null;
  cardId: string;
}

/**
 * The one line a side model wrote for each named Bash call that arrived with
 * no description of its own. Live it carries one call, when its answer comes
 * back; on replay it carries the calls a replayed line held, read back
 * from the session ledger. The reducer holds a line per call.
 */
export interface CommandDescriptionsEvent {
  type: "command_descriptions";
  calls: ReadonlyArray<{ toolUseId: string; text: string }>;
  tug_session_id?: string;
}

/**
 * The one line a side model wrote for each named stretch of finished work: the
 * answer to one this card asked for, or the lines a replayed line's calls end.
 * An empty text answers that no line could be written.
 */
export interface WorkSummariesEvent {
  type: "work_summaries";
  summaries: ReadonlyArray<WorkStretch & { text: string }>;
  tug_session_id?: string;
}

/** Discriminated union of events the reducer accepts. */
export type CodeSessionEvent =
  | SendActionEvent
  | SessionInitEvent
  | AssistantTextEvent
  | ThinkingTextEvent
  | ContentBlockStartEvent
  | ToolInputProgressEvent
  | ToolUseEvent
  | ToolResultEvent
  | ToolUseStructuredEvent
  | TurnCompleteEvent
  | TurnCancelledEvent
  | InterruptNoopEvent
  | SystemMetadataEvent
  | ControlRequestForwardEvent
  | RespondApprovalActionEvent
  | RespondQuestionActionEvent
  | TickStreamStallEvent
  | InterruptActionEvent
  | SetPermissionModeActionEvent
  | SetModelActionEvent
  | SetEffortActionEvent
  | ConsumeDraftRestoreActionEvent
  | HeldPromptChangedActionEvent
  | RestoreHeldPromptActionEvent
  | InsertCommandDraftActionEvent
  | ConsumeCommandInsertActionEvent
  | InsertJotActionEvent
  | ConsumeJotInsertActionEvent
  | InsertAtomDraftActionEvent
  | ConsumeAtomInsertActionEvent
  | InsertFilesActionEvent
  | ConsumeFileInsertActionEvent
  | CancelQueuedSendActionEvent
  | CostUpdateEvent
  | StreamingUsageEvent
  | ContextBreakdownEvent
  | DirectoryResultEvent
  | ApiRetryEvent
  | ModelRefusalFallbackEvent
  | OutputTruncatedEvent
  | GoalFeedbackEvent
  | CompactBoundaryEvent
  | CompactionStatusEvent
  | CompactSummaryEvent
  | SessionStageEvent
  | SessionRelocationEvent
  | UnknownEventEvent
  | PermissionModeRefusedEvent
  | WireErrorEvent
  | SessionStateErroredEvent
  | SessionSpawnStateEvent
  | SessionUnknownEvent
  | SessionNotOwnedEvent
  | RequestReplayDroppedEvent
  | TranscriptFrameRefusedEvent
  | TransportCloseEvent
  | TransportOpenEvent
  | TransportSettledEvent
  | ColdRevealSettledEvent
  | SeedQueuedSendsEvent
  | NetworkPathSatisfiedEvent
  | ResumeFailedEvent
  | AddUserMessageEvent
  | FollowOnStartedEvent
  | CommandLifecycleEvent
  | ReplayStartedEvent
  | ReplayCompleteEvent
  | WakeStartedEvent
  | AssistantOpenerEvent
  | TugNoticeEvent
  | TaskStartedEvent
  | TaskUpdatedEvent
  | TaskProgressEvent
  | BackgroundTasksChangedEvent
  | ClearJobsActionEvent
  | CommandDescriptionsEvent
  | WorkSummariesEvent
  | BindResumeAcknowledgedEvent
  | BeginLoadPreviousEvent
  | BeginCatchUpEvent
  | ReplayAskedEvent
  | TickCatchUpEvent
  | WentDormantEvent
  | WokeEvent
  | TranscriptEvictedEvent
  | TickSoftBudgetEvent
  | TickTimeoutDwellDoneEvent
  | TickPreflightDoneEvent
  | TickReplaySilenceEvent
  | TickReplayBracketEvent
  | TickReplayShadowEvent
  | TickInterruptSilenceEvent
  | ForceStopActionEvent
  | PopInteractiveActionEvent
  | StopAllWorkDoneEvent
  | PromptAnchorEvent
  | RewindPreviewResultEvent
  | RewindResultEvent
  | RequestRewindPreviewActionEvent
  | SessionRewindActionEvent
  | ShellExchangeStartedActionEvent
  | ShellExchangeCompleteActionEvent
  | ArcNoteActionEvent
  | RefsResultActionEvent
  | ServerTurnEvent;
