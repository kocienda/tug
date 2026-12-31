/**
 * tugproto/inbound — the client → tugcode CODE_INPUT message contract,
 * authored ONCE and imported by both tugdeck (the sender) and tugcode (the
 * receiver) ([#step-13c1]).
 *
 * Before this module the contract was authored twice — `tugdeck/protocol.ts`
 * and `tugcode/types.ts` — and tugcode mirrored the verb set in three more
 * places (the `isInboundMessage` allowlist, a per-type guard, and a hand-
 * written branch in `main.ts`'s dispatch). A missed allowlist edit was a
 * *silent* failure ("Invalid message type", the sheet hangs). Here the verb
 * vocabulary is one list ({@link INBOUND_VERBS}); `isInboundMessage` and the
 * tugcode dispatch registry derive from it, so adding a verb can't drift.
 *
 * `tugproto` is a source-only shared dir at the repo root — no build, no
 * publish. Both bundlers resolve it via the `@tugproto/*` path alias (tsconfig
 * `paths` for both; an extra Vite `resolve.alias` for tugdeck). Pure types +
 * pure runtime helpers — no React, no DOM, no Node/Bun API.
 *
 * **Payload strictness.** Where the two sides historically diverged, this
 * module uses the SENDER-permissive type so neither side breaks: `mode` is a
 * bare `string`, `answers` is `Record<string, unknown>`, `updatedInput` is
 * `unknown`. The receiver (tugcode) narrows at its handler boundary — the
 * correct place to validate JSON off the wire.
 *
 * @module tugproto/inbound
 */

// ---------------------------------------------------------------------------
// Content blocks — the Anthropic content-block wire shape carried on
// `user_message`. tugcode forwards `content` verbatim to the Agent SDK.
// ---------------------------------------------------------------------------

export interface ContentBlockText {
  type: "text";
  text: string;
}

export interface ContentBlockImageSourceBase64 {
  type: "base64";
  media_type: string;
  data: string;
}

export interface ContentBlockImage {
  type: "image";
  source: ContentBlockImageSourceBase64;
}

export type ContentBlock = ContentBlockText | ContentBlockImage;

// ---------------------------------------------------------------------------
// Per-verb payload interfaces
// ---------------------------------------------------------------------------

/** Handshake: the client announces its protocol version on connect. */
export interface ProtocolInit {
  type: "protocol_init";
  version: number;
}

/** A user turn — an Anthropic content-block array forwarded to the SDK. */
export interface UserMessage {
  type: "user_message";
  content: ContentBlock[];
  /**
   * The submission's one identity, minted by the deck when the user posts
   * and carried by every copy of the submission after it: tugcast keys the
   * pending-turn journal row on it (and stamps one here when a sender left
   * it out), tugcode hands it to claude as the input message's `uuid` — so
   * the JSONL records it as the user entry's `uuid`, or as the
   * `queued_command` attachment's `source_uuid` when the message is absorbed
   * mid-turn — and every `add_user_message` rebuilt from any of those
   * carries it back as {@link AddUserMessage.submissionId}. A UUID.
   */
  submission_id?: string;
  /**
   * When the user pressed send, in epoch milliseconds. A message can wait in
   * the deck's queue, or at claude, long after the press, and claude's JSONL
   * records only when it was taken in. tugcast keeps the press by
   * `submission_id` and gives it back on replay as
   * {@link AddUserMessage.submittedAt}. Absent from a sender nobody pressed
   * anything for, the wheel's prompts among them.
   */
  submitted_at?: number;
}

/** Approve / deny a pending `can_use_tool` permission request. */
export interface ToolApproval {
  type: "tool_approval";
  request_id: string;
  decision: "allow" | "deny";
  /** On allow: optional override of the tool input. */
  updatedInput?: Record<string, unknown>;
  /** On deny: a human-readable reason. */
  message?: string;
  /** On allow: the SDK `PermissionUpdate[]` durable-scope suggestion, opaque. */
  updatedPermissions?: unknown[];
}

/**
 * Answer a pending `AskUserQuestion`. Two mutually-exclusive outcomes:
 *  - Answer the questions: `answers` maps question text → the chosen option
 *    label (free text rides here too, as a verbatim string).
 *  - Decline (`Chat about this`): `response` carries a freeform reply and
 *    `answers` is omitted. tugcode resolves the tool with the reply (distinct
 *    from an interrupt). See `tugcode/control.ts` `formatQuestionAnswer`.
 *
 * `dismissed` in place of either closes the question with no answer. It is
 * sent only for one that does not hold its turn; the way out of one that does
 * is an interrupt.
 */
export interface QuestionAnswer {
  type: "question_answer";
  request_id: string;
  answers?: Record<string, string>;
  /** Decline path: a freeform reply that resolves the tool instead of answering. */
  response?: string;
  /** The user put the question away: nothing is sent to the agent. */
  dismissed?: true;
}

/**
 * Interrupt the in-flight turn.
 *
 * `retract` marks a pull-back: the user cancelled their submission before
 * claude produced any answer content (the reducer's CASE A pull-down), so
 * the prompt must leave the conversation entirely — not just stop it.
 * Claude's SDK persists the prompt to the session JSONL on receipt and its
 * `interrupt` verb keeps it in history (appending an
 * `"[Request interrupted by user]"` marker), so tugcode honors `retract` by
 * truncating the session JSONL at the prompt's record and silently
 * respawning `--resume` once the interrupt's `result` echo lands — the same
 * in-place conversation-rewind path as `session_rewind`. Absent/false ⇒ a
 * plain stop (CASE B), which keeps the turn in history.
 */
export interface Interrupt {
  type: "interrupt";
  retract?: boolean;
}

/** The session permission modes claude accepts. */
export type PermissionMode =
  | "default"
  | "acceptEdits"
  | "bypassPermissions"
  | "plan"
  | "auto"
  | "dontAsk"
  | "delegate";

/** Set the session permission mode. */
export interface PermissionModeMessage {
  type: "permission_mode";
  mode: PermissionMode;
}

/** Switch the active model. */
export interface ModelChange {
  type: "model_change";
  model: string;
}

/**
 * Switch the live model for a while without making it the user's choice.
 *
 * A string sends `set_model <model>` to the running claude and records it as
 * an override; `null` clears the override and sends `set_model` naming the
 * model the user last chose. Unlike {@link ModelChange}, it never touches the
 * recorded choice, so a respawn mid-override starts claude on the user's model,
 * never on the override's: the override lives only in the process it was sent
 * to. tugcast uses it to compact on a cheaper model and switch back.
 */
export interface ModelOverride {
  type: "model_override";
  model: string | null;
}

/**
 * Set the reasoning-effort level ([#step-4]). claude has no live effort control
 * subtype, so tugcode applies it by respawning with `--effort` + `--resume`.
 */
export interface EffortChange {
  type: "effort_change";
  effort: string;
}

/**
 * Grant the session a further folder it may reach, beside its own working
 * directory — the bridge's form of Claude Code's `/add-dir`, which the bridge
 * itself refuses. tugcode checks the path is a directory, adds it to the
 * session's list, and applies the whole list live through an
 * `apply_flag_settings` control request; no respawn. The answer comes back
 * as a `directory_result` frame with `op: "add"`, granted or refused.
 */
export interface AddDirectory {
  type: "add_directory";
  /** An absolute path to the folder. */
  directory: string;
}

/**
 * Take a folder the bridge granted back out of the session — the inverse of
 * {@link AddDirectory}. tugcode drops it from the session's list and
 * withdraws it from claude: a folder only `apply_flag_settings` granted goes
 * with a request carrying the shorter list, and one the live claude was
 * spawned with by `--add-dir`, which that request cannot withdraw, goes with
 * a respawn in place whose `--add-dir` leaves it out. Refused while a turn
 * is running when it needs that respawn, and for a folder the bridge did not
 * grant. The answer comes back as a `directory_result` frame with
 * `op: "remove"`.
 */
export interface RemoveDirectory {
  type: "remove_directory";
  /** An absolute path to the folder. */
  directory: string;
}

/**
 * What a fresh session is *for*, when the server-driven arc starts it rather
 * than the user.
 *
 * Present only on a rotation tugcast originates: a plain `/new` from the deck
 * carries no stage, and must stay byte-identical on the wire.
 */
export interface SessionStageSpec {
  /**
   * The stage label. `devise` / `review` / `implement` are the arc's three;
   * any other word is a rotation no arc is driving, and the transcript's
   * divider renders whatever it is given.
   */
  name: string;
  /**
   * The document the arc opened on, repo-relative. Absent on a rotation with
   * no arc behind it, and the divider omits it rather than showing a blank.
   */
  document?: string;
  /** The plan the stage drives, once one exists. */
  plan?: string;
  /**
   * The arc this rotation belongs to — what the stage's claude reads as
   * `TUG_ARC`. **Absent is what clears it**: a rotation carrying no `arc`
   * spawns claude with no arc variable at all, which is how a rotation with
   * no arc behind it tells the stage skills that nothing is driving them.
   */
  arc?: string;
  /**
   * The reasoning effort the fresh session runs at. Applied before the spawn,
   * so the level rides that one spawn instead of costing a second respawn
   * through an effort change behind it. Absent leaves the level as it is.
   */
  effort?: string;
  /**
   * The inclusive step range a *continued* implement stage walks, spelled
   * `N-M` ([P07]). Present only on a rotation the runner composed from a
   * measured context reading at a step boundary; absent on every other stage,
   * which is what tells a continued stage from a first one.
   *
   * Echoed on the rotation's `session_segment` announcement so the transcript's divider can
   * read `implement, continued · steps N–M` ([B13]) without re-deriving a range
   * the runner already computed.
   */
  steps?: string;
  /**
   * The harness's own autocompact line, as a percent of the window, that the
   * stage's claude spawns under (`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`). Present
   * only on an implement stage, where it is the backstop behind the model's
   * yield; absent leaves the harness at its default, and like `arc` it is
   * cleared by a rotation that names none. Codex takes the line in tokens,
   * so its engine makes it one from the model's window.
   */
  autocompact_pct?: number;
  /**
   * The stage's opening prompt — the `user_message` the runner sends right
   * behind this command. Echoed on the rotation's `session_segment` announcement so the
   * deck can open the turn it is about to watch: a turn nobody in the deck
   * submitted has no pending turn there, and the reducer drops every frame
   * of a turn it did not open.
   */
  prompt?: string;
  /**
   * The opening prompt's submission id — the same id the `user_message` behind
   * this command carries, and the one tugcast's turn latch names the turn by.
   * Echoed on the rotation's `session_segment` so the deck opens its cycle
   * under the latch's own id, and can place a later latch reading against it.
   */
  submission_id?: string;
}

/** Fork / continue / new the conversation ([D10]). */
export interface SessionCommand {
  type: "session_command";
  command: "fork" | "continue" | "new";
  /**
   * Set by an arc rotation on `command: "new"`, announcing the fresh session
   * as a stage rather than a stranger. Absent on every deck-originated
   * command.
   */
  stage?: SessionStageSpec;
}

/** Stop a running subagent task. */
export interface StopTask {
  type: "stop_task";
  task_id: string;
}

/**
 * Withdraw a message the card sent mid-turn that claude has not taken in yet
 * ([B06]). tugcode writes claude's `cancel_async_message` control request for
 * the message's uuid, the one it went to claude under. claude answers in its
 * own `command_lifecycle`: `cancelled` when the message was still waiting,
 * which takes the row out, or `started` when it had already taken it in,
 * which seats the row where it is.
 */
export interface CancelAsyncMessage {
  type: "cancel_async_message";
  /** The message's submission id, as its `user_message` carried it. */
  submission_id: string;
}

/**
 * End every piece of work the session's claude is doing — its background
 * tasks, its scheduled wakes, and every process in its group — and respawn
 * it `--resume` so the card stays bound ([P04]).
 *
 * `task_ids` are the jobs tugcast's supervisor holds open for this session;
 * tugcode keeps no open-job set of its own, so the ids ride the verb and each
 * gets a best-effort `stop_task` before the group is reaped ([P12]). tugcode
 * answers with `stop_all_work_done { tug_session_id }` once the respawn's
 * handshake acks — the frame the supervisor's quiet wait turns on.
 */
export interface StopAllWork {
  type: "stop_all_work";
  task_ids: string[];
}

/**
 * A recency window for a replay request, expressed entirely in turns
 * (the canonical unit — see `tuglaws/turn-metric.md`). Bounds the replay
 * to a turn range so a long session loads only the most relevant tail
 * rather than the whole transcript:
 *
 *   - `{ lastTurns: N }` — the most recent N committed turns: the default
 *     cold-resume load. Bounds the load by intent, independent of turn
 *     density.
 *   - `{ turnRange: [start, end) }` — an explicit half-open turn-index
 *     range (the general form). Backward paging ("load previous") sends
 *     `[firstLoadedTurnIndex − N, firstLoadedTurnIndex]` — the N turns
 *     immediately older than the current oldest-loaded turn, which prepend
 *     above the view.
 *   - `{ afterTurn: { msgIds, heldTurns } }` — every committed turn after
 *     the newest one the card holds, to the end: a dormant body catching up
 *     on what it missed. The card names its turns by what it holds rather
 *     than by an index, because an index is in the tip's coordinates and a
 *     card's transcript also holds a lineage's ancestors. See
 *     {@link ReplayAfterTurn}.
 *
 * Absent ⇒ load the whole session (the legacy, unbounded behavior).
 */
export type ReplayWindow =
  | { lastTurns: number }
  | { turnRange: [number, number] }
  | { afterTurn: ReplayAfterTurn };

/**
 * The catch-up form of a replay window: the turns a card holds, named by
 * claude's msg-ids, newest first.
 *
 * tugcode answers with every turn of the tip after the newest named turn it
 * finds, in one bracket. Several ids ride, not one, so a turn whose id the
 * translator minted (a turn that committed with no content) cannot leave the
 * card unplaced. When none is found: with no ids the card holds nothing and
 * the whole session replays, lineage included; with a lineage the card's
 * turns are all its ancestors', and the tip replays from its start; with
 * neither, the card and the tip share coordinates, and `heldTurns` — the
 * count of turns the card holds — places it, one turn early, the overlap the
 * reducer's msg-id dedupe drops.
 */
export interface ReplayAfterTurn {
  /** The msg-ids of the newest committed turns the card holds, newest first; empty when it holds none. */
  msgIds: string[];
  /** How many committed turns the card holds, counting from the session's first. */
  heldTurns: number;
}

/**
 * One session in a replay's lineage — a stage of an arc, or the
 * conversation the arc was handed off from.
 *
 * `stage` and its companions are absent on an entry that ran no stage (the
 * chain's head, before the arc started), which is what tells the replay
 * whether to draw a divider above that session's turns.
 */
export interface ReplayLineageEntry {
  /** Claude's own id for the session — the JSONL to replay. */
  sessionId: string;
  /** Which stage of the arc this session ran, if any. */
  stage?: string;
  /** The model selector the rotation set, or empty for the account default. */
  model?: string;
  /** The document the arc opened on, repo-relative. */
  document?: string;
  /** The name the arc is keyed by. */
  arc?: string;
  /**
   * The engine that wrote this session's history, when it is not the
   * resumed session's own: a line that changed engines holds both.
   */
  engine?: string;
  /**
   * The stretch of time this session held its line, in epoch ms: only the
   * turns opened in `[since, until)` are replayed. `until` is absent on the
   * line's last stretch. Absent on an entry that is replayed whole.
   */
  since?: number;
  until?: number;
}

/**
 * Where a relocated session came from: the claude session it forked from and
 * the directory that session lives in (`fromDir`), and the directory it moved
 * to (`toDir`).
 */
export interface ReplayRelocationOrigin {
  /** Claude's own id for the parent — the JSONL the fork carried. */
  parentSessionId: string;
  fromDir: string;
  toDir: string;
}

/** Ask tugcode to replay the session JSONL ([D12]). */
export interface RequestReplay {
  type: "request_replay";
  /**
   * Optional recency window. When present, tugcode translates and
   * emits only the requested turn range and reports the window in
   * `replay_complete` (`firstLoadedTurnIndex` / `totalTurns` /
   * `hasOlder`). Absent ⇒ the full session (backward-compatible).
   */
  window?: ReplayWindow;
  /**
   * Optional ordered lineage — oldest ancestor first, the session being
   * resumed last. Present only for an arc, whose stages each own their
   * own JSONL: tugcode replays each in order, emitting a stage divider at
   * every boundary, so a relaunched card re-renders the whole arc rather
   * than only its last stage ([P10]).
   *
   * Absent ⇒ replay this session alone, which is byte-identical to the
   * behavior before lineage existed. The `window` applies to the session
   * being resumed; the ancestors replay whole. A `turnRange` window is a
   * backward page over a transcript the ancestors are already in, so tugcode
   * ignores the lineage there and emits the tip's older turns alone.
   */
  lineage?: ReplayLineageEntry[];
  /**
   * The directory change this session came from, if any — the parent it
   * forked from and the two directories. tugcast derives it from the ledger's
   * cross-directory fork edge, so tugcode can draw the `Directory changed`
   * divider on a replay after the fork has been written. Absent ⇒ no move to
   * mark, byte-identical to the behavior before directory changes existed.
   */
  relocation?: ReplayRelocationOrigin;
  /**
   * The id of the ask this request is, minted by the card that asked. tugcode
   * echoes it on the `replay_started` and `replay_complete` of the bracket it
   * runs for this request, so the card can tell its answer from any other
   * bracket — a cold-boot read, another ask's answer, or a second answer to
   * an ask it re-sent. Absent ⇒ nobody is waiting on this request by name,
   * and its bracket carries none.
   */
  ask_id?: string;
}

/**
 * Abort the in-flight replay (the user cancelled a load-previous / load-all
 * before it finished). tugcode stops pulling the translator at its next
 * time-slice yield and closes the bracket with `replay_complete{aborted:true}`,
 * so the client discards the partial older batch and leaves the prior
 * loaded window intact. A no-op when no replay is in flight.
 */
export interface CancelReplay {
  type: "cancel_replay";
}

/**
 * Ask tugcode for the present state of the session's turn, and nothing older
 * — the request a card sends after a reconnect to the same tugcast, whose
 * stores stood through the drop while the turn ran on ([B05] of the
 * reload-reasons brief). tugcode answers with a bracket marked
 * `inflight_only` that carries the snapshot `runReplay` would close with: the
 * in-flight turn if one is running, else the turn that finished last, whose
 * end the card may have missed. No JSONL is read.
 */
export interface RequestInflight {
  type: "request_inflight";
}

/**
 * `/rewind` diff-stat preview ([#step-7-1]). `promptUuid` is claude's
 * user-prompt-record uuid — the rewind anchor, not the session-card `msgId`.
 */
export interface RewindPreview {
  type: "rewind_preview";
  promptUuid: string;
}

/**
 * Apply a `/rewind` ([#step-7-1]/[#step-7-2]). `scope` selects the dimension(s);
 * `fork` (conversation/both only) selects a forked copy over destructive
 * in-place.
 */
export interface SessionRewind {
  type: "session_rewind";
  promptUuid: string;
  scope: "conversation" | "code" | "both";
  fork?: boolean;
}

/** Request the `/skills` inventory ([#step-12d]); answered by `request_id`. */
export interface SkillsInventoryQuery {
  type: "skills_inventory_query";
  request_id: string;
}

/** Request the `/hooks` inventory ([#step-12c]); answered by `request_id`. */
export interface HooksQuery {
  type: "hooks_query";
  request_id: string;
}

/**
 * Ask a `/btw` side question — a one-shot query answered from the live
 * conversation with no tools, never entering history. tugcode forwards it as
 * a `control_request { subtype: "side_question", question }` on Claude's
 * stdin; the reply comes back as a `side_question_answer` frame keyed by
 * `request_id`. Works idle or mid-turn (the control-request round-trip is
 * turn-state-independent).
 */
export interface SideQuestion {
  type: "side_question";
  request_id: string;
  question: string;
}

/** One turn of a conversation handed to another engine. */
export interface HandoverTurn {
  role: "user" | "assistant";
  text: string;
}

/**
 * The turns of a session's line its incoming engine has not seen, sent by
 * tugcast after a switch and before the first `user_message`. `summary`
 * stands in for the turns when they were too large to hand over whole.
 */
export interface EngineHandover {
  type: "engine_handover";
  turns: HandoverTurn[];
  summary?: string;
}

// ---------------------------------------------------------------------------
// The union + the verb vocabulary (single source of truth)
// ---------------------------------------------------------------------------

/** Every message the client can send to tugcode over CODE_INPUT. */
export type InboundMessage =
  | ProtocolInit
  | UserMessage
  | ToolApproval
  | QuestionAnswer
  | Interrupt
  | PermissionModeMessage
  | ModelChange
  | ModelOverride
  | EffortChange
  | AddDirectory
  | RemoveDirectory
  | SessionCommand
  | StopTask
  | CancelAsyncMessage
  | StopAllWork
  | RequestReplay
  | CancelReplay
  | RequestInflight
  | RewindPreview
  | SessionRewind
  | SkillsInventoryQuery
  | HooksQuery
  | SideQuestion
  | EngineHandover;

/**
 * The canonical list of inbound verb names — the ONE place the verb set is
 * declared. `isInboundMessage` and tugcode's dispatch registry derive from it,
 * so a new verb is admitted/dispatched by adding it here (+ its payload type +
 * the union member above), never by editing a separate allowlist. Keep in sync
 * with {@link InboundMessage} (co-located, one file).
 */
export const INBOUND_VERBS = [
  "protocol_init",
  "user_message",
  "tool_approval",
  "question_answer",
  "interrupt",
  "permission_mode",
  "model_change",
  "model_override",
  "effort_change",
  "add_directory",
  "remove_directory",
  "session_command",
  "stop_task",
  "cancel_async_message",
  "stop_all_work",
  "request_replay",
  "cancel_replay",
  "request_inflight",
  "rewind_preview",
  "session_rewind",
  "skills_inventory_query",
  "hooks_query",
  "side_question",
  "engine_handover",
] as const satisfies ReadonlyArray<InboundMessage["type"]>;

/** A recognized inbound verb name. */
export type InboundVerb = (typeof INBOUND_VERBS)[number];

const INBOUND_VERB_SET: ReadonlySet<string> = new Set(INBOUND_VERBS);

/** Whether `name` is a recognized inbound verb. */
export function isInboundVerb(name: string): name is InboundVerb {
  return INBOUND_VERB_SET.has(name);
}

/**
 * Whether `msg` is a recognized inbound message — an object whose `type` is a
 * known verb. Derived from {@link INBOUND_VERBS}, so the allowlist can't drift
 * from the verb set. Per-payload field validation is the receiver's job (it
 * narrows the discriminated union in the handler).
 */
export function isInboundMessage(msg: unknown): msg is InboundMessage {
  if (typeof msg !== "object" || msg === null) return false;
  const type = (msg as { type?: unknown }).type;
  return typeof type === "string" && isInboundVerb(type);
}
