/**
 * Pure reducer for `CodeSessionStore`.
 *
 * Step 3 implements the basic `idle → submitting → awaiting_first_token
 * → streaming → idle` round-trip. Later steps extend this with streaming
 * delta accumulation (4), tool lifecycle (5), control forwards (6),
 * interrupt + queue (7), errored triggers (8), JSONL replay bracketing,
 * and the cold-boot replay-clock derivations
 * (`replayPreflightActive` / `replaySoftBudgetElapsed` /
 * `replayTimeoutDwellActive`) that drive the resume placeholder /
 * banner UX.
 *
 * Step 5 ([D07]) lifts the substrate to a full Message-sequence
 * model. `state.scratch` re-keys from `Map<msgId, …>` to
 * `Map<turnKey, ScratchEntry>` (one scratch entry per turn, spanning
 * every msgId iteration of the turn's tool-use loop). The committed
 * `TurnEntry` exposes `messages: ReadonlyArray<Message>` instead of
 * the old paired `userMessage` / `thinking` / `assistant` /
 * `toolCalls` fields. `pendingUserMessage` → `pendingTurn`;
 * `toolCallMap` retires (folded into `ScratchEntry.toolCallIndex`).
 *
 * `transcript` intentionally does NOT live here — the class wrapper
 * owns it and appends via `AppendTranscript` effects ([D04] / [D11]).
 *
 * Timers are also outside the reducer: the `schedule_timer` /
 * `cancel_timer` effects are processed by the dispatch loop, which
 * keeps a `Map<string, TimerHandle>` and dispatches the named tick
 * event back into the reducer when a timer fires. The reducer stays
 * pure and time-independent.
 */

import type { AtomSegment } from "../tug-atom-img";
import type { ContentBlock } from "../../protocol";
import type { Effect } from "./effects";
import { isNetworkStalled, phaseCanInterrupt } from "./lifecycle-state";
import type { ReplayWindow } from "@tugproto/inbound";
import type {
  AddUserMessageEvent,
  FollowOnStartedEvent,
  CommandLifecycleEvent,
  ApiRetryEvent,
  TranscriptEvictedEvent,
  ModelRefusalFallbackEvent,
  OutputTruncatedEvent,
  CompactBoundaryEvent,
  CompactionStatusEvent,
  CompactSummaryEvent,
  SessionStageEvent,
  SessionRelocationEvent,
  UnknownEventEvent,
  PermissionModeRefusedEvent,
  AssistantTextEvent,
  CancelQueuedSendActionEvent,
  HeldPromptChangedActionEvent,
  RestoreHeldPromptActionEvent,
  InsertCommandDraftActionEvent,
  InsertJotActionEvent,
  InsertAtomDraftActionEvent,
  InsertFilesActionEvent,
  CodeSessionEvent,
  ContentBlockStartEvent,
  ToolInputProgressEvent,
  ContextBreakdownEvent,
  DirectoryResultEvent,
  ControlRequestForwardEvent,
  CostUpdateEvent,
  ReplayCompleteEvent,
  SeedQueuedSendsEvent,
  BeginCatchUpEvent,
  NetworkPathSatisfiedEvent,
  ReplayStartedEvent,
  RespondApprovalActionEvent,
  RespondQuestionActionEvent,
  SendActionEvent,
  ServerTurnEvent,
  ServerTurnLatch,
  SendCondition,
  SessionInitEvent,
  SetPermissionModeActionEvent,
  SessionNotOwnedEvent,
  RequestReplayDroppedEvent,
  TranscriptFrameRefusedEvent,
  SessionStateErroredEvent,
  SessionSpawnStateEvent,
  SessionUnknownEvent,
  StreamingUsageEvent,
  ThinkingTextEvent,
  ToolResultEvent,
  ToolUseEvent,
  ToolUseStructuredEvent,
  TaskStartedEvent,
  CommandDescriptionsEvent,
  WorkSummariesEvent,
  TaskUpdatedEvent,
  TaskProgressEvent,
  BackgroundTasksChangedEvent,
  TurnCompleteEvent,
  TurnCancelledEvent,
  InterruptNoopEvent,
  WakeStartedEvent,
  AssistantOpenerEvent,
  TugNoticeEvent,
  WireErrorEvent,
  PromptAnchorEvent,
  RewindPreviewResultEvent,
  RewindResultEvent,
  RequestRewindPreviewActionEvent,
  SessionRewindActionEvent,
  ShellExchangeStartedActionEvent,
  ShellExchangeCompleteActionEvent,
  ArcNoteActionEvent,
  RefsResultActionEvent,
} from "./events";
import type {
  ActiveTurnSnapshot,
  CallInputProgress,
  ApiRetryState,
  RefusalFallbackState,
  UnknownEventState,
  PermissionModeRefusedState,
  AssistantText,
  AssistantThinking,
  CardSessionMode,
  CodeSessionPhase,
  ContextBreakdownSnapshot,
  DirectoryResultSnapshot,
  ControlRequestForward,
  CostSnapshot,
  InterruptReason,
  LastReplayResult,
  ReplayWindowMeta,
  LiveMessageUsage,
  Message,
  PermissionDenial,
  RewindResultAck,
  RefsResultMessage,
  RewindTurnPreview,
  ShellExchangeMessage,
  SystemNote,
  ToolUseMessage,
  TransportState,
  TurnCost,
  TurnEndReason,
  TurnEntry,
  TurnOrigin,
  UserMessage,
  WakeTrigger,
} from "./types";
import { isInkOrigin, isQuestionCall, questionHoldsTurn, type QuestionCallPatch } from "./types";
import { arcNoteSentence, matchesArcNote } from "../arc-note-command";
import { compactionNoteText, isCompactionSubmission } from "./compaction";
import { stageNoteText, type StageBoundaryFacts } from "./stages";
import {
  applyJobAgentStructured,
  applyJobChildResult,
  applyJobChildToolUse,
  applyJobFlip,
  applyJobProgress,
  applyRoster,
  clearTerminalJobs,
  EMPTY_JOBS_LEDGER,
  insertJob,
  isJobLaunch,
  jobExistsForParent,
  jobIdForChild,
  jobKindForLaunch,
  jobKindFromTaskType,
  markRunningJobsStopped,
  opensOnClaudesWord,
  parseBackgroundLaunchResult,
  parseMovedCallResult,
  terminalJobStatusFromWire,
  type JobItem,
} from "./select-jobs";
import {
  flipEarliestElapsedScheduled,
  narrowCronCreateInput,
  narrowCronDeleteInput,
  narrowRemoteTriggerToolInput,
  narrowScheduleWakeupInput,
  parseRemoteTriggerCreateId,
  reapElapsedScheduled,
  relabelScheduledRow,
  remoteTriggerLabels,
  scheduledRowFromCron,
  scheduledRowFromRemoteTrigger,
  scheduledRowFromWakeup,
  stopScheduledRow,
} from "./select-scheduled-work";
import {
  commandLineFromSend,
  goalIsActive,
  reduceGoalOnFeedback,
  reduceGoalOnSend,
  settleGoalOnCycleCommit,
  type GoalState,
} from "./select-goal";
import { TUG_ATOM_CHAR } from "../tug-atom-char";
import { mintLeadingCommandAtom } from "../command-atom";
import { writtenPaths } from "../annotator/written-paths";
import { type WorkSummaries, workStretchKey } from "../transcript-rows/work-summary";
import { decodePermissionDenials, mergeDenials } from "./denials";
import { devLog } from "../dev-log-port";
import { turnWindowTokens } from "./end-state";
import { cycleTurnIds, reconcileTurn, rememberTurnIds, type ReconcileEdge } from "./turn-reconcile";
import {
  deriveTurnTelemetry,
  mergeTurnTelemetry,
  readUsage,
  type TurnTelemetry,
} from "./telemetry";

// ---------------------------------------------------------------------------
// Per-turn scratch ([D07])
// ---------------------------------------------------------------------------

/**
 * One scratch entry per turn — accumulates the wire's Message sequence
 * across every msgId iteration of the turn ([D07] § Multi-msgId-per-
 * turn handling). The `messages` array is the substrate's primary
 * payload; `blockIndex` and `toolCallIndex` are O(1) lookup tables
 * into it.
 *
 * `blockIndex` keys are `${msg_id}:${block_index}` — the wire's
 * coordinate for one content block. `handleContentBlockStart` mints a
 * Message and writes its array index here; `handleTextDelta` reads
 * this index to find the Message to mutate.
 *
 * `toolCallIndex` keys are `tool_use_id`. The mint at
 * `handleContentBlockStart` (for `kind: "tool_use"`) populates both
 * indices; subsequent `tool_use` (input fill), `tool_result`, and
 * `tool_use_structured` events look up via `toolCallIndex` and mutate
 * the indexed `ToolUseMessage`.
 *
 * `systemNoteSeq` is the monotonic per-turn counter for
 * `SystemNote.messageKey` derivation (`${turnKey}-sys${seq}`).
 */
export interface ScratchEntry {
  turnKey: string;
  messages: Message[];
  blockIndex: Map<string, number>;
  toolCallIndex: Map<string, number>;
  /** See {@link ActiveTurnSnapshot.inputProgress}. */
  inputProgress: ActiveTurnSnapshot["inputProgress"];
  /** See {@link ActiveTurnSnapshot.inputLandedAt}. */
  inputLandedAt: ActiveTurnSnapshot["inputLandedAt"];
  systemNoteSeq: number;
  /**
   * Honest post-compaction resident window for this turn ([P01], Spec S04),
   * when it compacted: `compact_boundary.post_tokens`, which is the whole
   * resident window and not a figure above the base (see
   * `honestCompactionTotal`), stamped in
   * `handleCompactBoundary` when it is finite and positive. `buildTurnEntry`
   * copies it onto the committed `TurnEntry.compactionPostTotal`, where
   * `deriveContextWindows` reads it as `window(N)` so the CONTEXT readout
   * drops in place immediately instead of carrying the pre-compaction peak
   * forward until the next turn. Never written into `cost`, so it cannot
   * masquerade as usage. Absent for ordinary turns. Per-turn scoped:
   * discarded with the scratch entry at commit.
   */
  compactionPostTotal?: number;
  /**
   * This turn compacted: a `compact_boundary` or `compact_summary` landed
   * while it was the open turn. `buildTurnEntry` copies it onto the committed
   * `TurnEntry.compacted`, which is what a `/compact` run's outcome is read
   * from — so the answer is on the transcript, live and replayed alike.
   */
  compacted?: true;
}

/**
 * The in-flight turn marker — replaces `pendingUserMessage` under
 * [D07]. `origin` is the turn's intrinsic, stated attribution (S01,
 * [P01]): `"user"` opens with a `user_message` at the head of
 * `scratch[turnKey].messages`; `"assistant"` (wake / continuation /
 * orphan) opens with an empty scratch and no user message. Handlers
 * branch on `origin`, never by inspecting `messages[0]`.
 */
export interface PendingTurn {
  turnKey: string;
  submitAt: number;
  origin: TurnOrigin;
  /**
   * When true, this turn is suppressed from the transcript: its in-flight
   * rows are skipped and `turn_complete` drops the transcript append (the
   * turn still runs on claude). The `/compact` seed sets this.
   */
  suppressed?: boolean;
  /**
   * Claude's user-prompt-record `uuid` — the `/rewind` anchor ([#step-7-1]).
   * Set from `add_user_message.promptUuid` (replay) at turn open, or from a
   * live `prompt_anchor` frame mid-turn ({@link handlePromptAnchor}), and
   * copied onto the committed `TurnEntry` by {@link buildTurnEntry}. Absent
   * until the anchor arrives.
   */
  promptUuid?: string;
  /**
   * The id tugcast's turn latch names this turn by: a typed send's
   * `turnKey`, which is the `submission_id` it goes out under; a wheel
   * prompt's, a rotation's or an injected notice's `submissionId`; a live
   * wake's `turnId`; a replayed prompt's `submissionId`. Absent when the
   * opener carried none (a replayed wake, an orphan assistant turn, an
   * older tugcast).
   */
  turnId?: string;
  /**
   * Every other server turn id this cycle absorbed while open: a live wake
   * whose `turn_id` arrived while the cycle was already running. A reading
   * naming one of these is a turn the card heard, not one it missed.
   */
  heardTurnIds?: string[];
  /**
   * The committed turn this one continues ([B03]): set when a follow-on
   * reopened it. The scratch was seeded with its messages, the commit folds
   * its telemetry into the follow-on's, and its `/rewind` anchor stays the
   * turn's — a follow-on's own anchor is the message's, never the exchange's.
   */
  continues?: TurnEntry;
}

/** Derive a Message's `messageKey` from the wire coordinate it owns. */
function wireMessageKey(msgId: string, blockIndex: number | undefined): string {
  return `${msgId}-b${blockIndex}`;
}

/** Derive a user_message's `messageKey` from its turn. */
function userMessageKey(turnKey: string): string {
  return `${turnKey}-user`;
}

/**
 * Derive a system_note's `messageKey` from its turn + monotonic seq. Exported
 * so the store wrapper mints an identical key when it applies the
 * `append-compact-note` effect to a committed turn ([P04]).
 */
export function systemNoteKey(turnKey: string, seq: number): string {
  return `${turnKey}-sys${seq}`;
}

/**
 * Composite key into `ScratchEntry.blockIndex`. A text frame captured before
 * `content_block_start` existed has no `block_index`, and keys on the string
 * `undefined`, as it always has.
 */
function blockKey(msgId: string, blockIndex: number | undefined): string {
  return `${msgId}:${blockIndex}`;
}

/**
 * Build a fresh `ScratchEntry`. The caller seeds `messages` with the
 * turn's opening Messages (e.g., the `user_message` for a normal
 * turn, `[]` for a wake) and the indices are initialized empty —
 * wire-derived Messages mint into `blockIndex` (and `toolCallIndex`
 * for tool_use) as `content_block_start` events arrive.
 */
function newScratchEntry(
  turnKey: string,
  initialMessages: Message[],
): ScratchEntry {
  return {
    turnKey,
    messages: initialMessages,
    blockIndex: new Map(),
    toolCallIndex: new Map(),
    inputProgress: {},
    inputLandedAt: {},
    systemNoteSeq: 0,
  };
}

/**
 * Replace `scratch[turnKey]` via copy-on-write at the smallest
 * container that changes ([D07] mutation discipline). Returns a fresh
 * `Map<turnKey, ScratchEntry>` for the next state slot; other turns'
 * entries stay reference-identical.
 */
function withScratchEntry(
  scratch: ReadonlyMap<string, ScratchEntry>,
  turnKey: string,
  entry: ScratchEntry,
): Map<string, ScratchEntry> {
  const next = new Map(scratch);
  next.set(turnKey, entry);
  return next;
}

/**
 * Iterate a turn's `tool_use` Messages — the substrate's replacement
 * for today's `toolCallMap.values()`. Pure over the entry's messages
 * array; preserves arrival order.
 */
function* toolUseMessages(
  entry: ScratchEntry | undefined,
): IterableIterator<ToolUseMessage> {
  if (entry === undefined) return;
  for (const m of entry.messages) {
    if (m.kind === "tool_use") yield m;
  }
}

/**
 * Predicate driving the `tool_work → streaming` transition: every
 * tool_use Message in the turn's scratch must be terminal
 * (`done` / `error`). An empty iteration counts as "all done" but
 * the reducer only calls this after a state-changing tool event, so
 * the empty case never triggers a spurious return.
 */
function allToolsTerminal(
  entry: ScratchEntry | undefined,
  workedPast: ReadonlySet<string | undefined> = new Set(),
): boolean {
  for (const m of toolUseMessages(entry)) {
    if (m.status !== "done" && m.status !== "error" && !workedPast.has(m.toolUseId)) return false;
  }
  return true;
}

/**
 * A dormant body's catch-up — its `stage` — and the asks and brackets it
 * reads, held as one sub-state so that every way into it and out of it is
 * named in one place.
 *
 * The stage moves only through {@link moveCatchUp}, which refuses any move
 * but these:
 *
 * - `none` → `asked`: the reveal asks for what the card missed.
 * - `none` → `asked`: the close of the bracket a lapsed ask stood behind, and
 *   the card asks again, letting the lapsed ask go ({@link CatchUpState.behind}).
 * - `asked` → `open`: the bracket that answers opens — the one carrying the
 *   ask's id ({@link CatchUpAsk}).
 * - `asked` → `asked`: the bracket the card was asked behind, named, closed
 *   before the answer opened, and the card asks again under a fresh name
 *   ({@link CatchUpState.behind}).
 * - `asked` → `none`: no bracket by `CATCH_UP_DEADLINE_MS` (the frames set
 *   aside meanwhile are re-applied), or the bracket a re-ask was completing
 *   was abandoned; or the ask will not be answered — the session respawned a
 *   second time before answering, the wire closed, tugcast dropped the ask
 *   (`request_replay_dropped`), or the session is gone — and the ask is let
 *   go. A wire `error` while the ask waits is none of these: the session is
 *   still there to answer, so the catch-up stands, and its deadline sends
 *   whatever waited on it.
 * - `open` → `none`: the bracket closed or was abandoned — any way the phase
 *   leaves `replaying` ({@link endCatchUpWithItsBracket}).
 * - `none` → `open`, for a bracket naming an ask still owed an answer: the one
 *   the deadline gave up on, arriving late, or the second answer to an ask the
 *   card re-sent. On a settled card it is entered as the catch-up's, so its
 *   close keeps the loaded window's start rather than re-basing it.
 *
 * A bracket naming an ask the card made and let go ({@link CatchUpState.letGo})
 * makes no move at all: it is shadowed, inert on a settled card, and its close
 * re-bases nothing.
 *
 * So no path leaves a card waiting on a bracket that will never come. And no
 * ask is owed for ever: {@link CatchUpState.asks} is left by an answer, by an
 * ask let go — a drop from tugcast or tugcode, a closed wire, a gone session,
 * a respawn flap, a re-ask over a lapsed one — and by the store's dispose,
 * so it carries no cap. What outlives the deadline is the ask itself and the
 * bracket it stood behind ({@link CatchUpState.behind}), whose close asks
 * again.
 */
export interface CatchUpState {
  readonly stage: "none" | "asked" | "open";
  /**
   * Asked inside a bracket the card slept in: the bracket lost its tail with
   * the subscription, so the store re-asked it, and the next `replay_started`
   * — inside `replaying`, where one is otherwise a supervisor fault — opens
   * the bracket that completes it.
   */
  readonly reask: boolean;
  /**
   * The bracket the ask stands behind — one already running when the card
   * asked (the one it slept inside, or a shadow standing at its sleep), or one
   * nobody here asked for that opened while it waited — named by its ask id,
   * or null for an unnamed one. tugcode drops, without a word, a
   * `request_replay` that reaches it while it runs a replay
   * (`replay_in_flight`), and says so for a named ask
   * (`request_replay_dropped`), which lets the ask go at once and this with
   * it. A notice can be lost with the wire, so the close of the bracket by
   * that name, before any answer has opened, is also an event the card asks
   * again on — once, under a fresh id and a fresh deadline — and since every
   * answer names its ask, an answer to the first ask arriving after all is
   * known for what it is rather than guessed at. It outlives the ask's
   * deadline, since a read can run longer than the deadline and its frames go
   * to its shadow: the close re-asks then too, and the lapsed ask is let go.
   * It goes when an answer opens, when the newest ask is let go, when the
   * bracket is abandoned, or, once the ask has lapsed, when no shadow stands
   * for its close to come from ({@link forgetBehindWithItsShadow}). Null when
   * nothing stands ahead of the ask. An
   * `inflight_only` bracket never stands ahead of one: tugcode answers
   * `request_inflight` at once, and drops nothing while it does.
   */
  readonly behind: { readonly askId: string | null } | null;
  /**
   * A `spawning` frame has been heard since the ask, and the ask's deadline
   * was armed afresh from it: tugcast front-queues an ask made of a spawning
   * session and answers it once the spawn is ready. One spawn earns one
   * re-arm; a second `spawning` with no answer between is a session
   * respawning faster than it can answer, and the ask is let go.
   */
  readonly spawned: boolean;
  /**
   * What the session said between the ask and the bracket's opener, in order
   * ({@link CATCH_UP_HELD_FRAME_TYPES}). The bracket carries all of it, so its
   * opener discards them; the deadline, passing with no bracket, re-applies
   * them. Never dropped silently.
   */
  readonly held: readonly CodeSessionEvent[];
  /**
   * The window the store last asked a replay for (`replay_asked`), until the
   * bracket that answers opens: what a re-ask re-sends.
   */
  readonly askedWindow: ReplayWindow | null;
  /**
   * The window the open bracket was asked with, from its `replay_started` to
   * the phase leaving `replaying`; null for a bracket nobody here asked for.
   * What a card that goes dormant inside the bracket re-asks on its reveal.
   */
  readonly openWindow: ReplayWindow | null;
  /**
   * The catch-up asks still owed an answer, in the order they were sent. A
   * bracket naming one is that ask's answer however late it comes: after the
   * deadline, or as the second answer to an ask the card re-sent. tugcode
   * reads its stdin in order and starts a replay as soon as it reads the
   * request, so a bracket naming an ask answers every ask sent before it too —
   * an earlier one either opened first or was dropped — and all of them leave
   * the list, the earlier ones let go ({@link letGo}). Outlives the catch-up,
   * since a late answer comes after it. Each ask carries the turns held for it
   * ({@link CatchUpAsk.heldTurns}).
   */
  readonly asks: readonly CatchUpAsk[];
  /**
   * The ask the open bracket answers, taken out of {@link asks} when it opened,
   * with the held turns its copies replace; null unless `stage` is `open`.
   */
  readonly answering: CatchUpAsk | null;
  /**
   * The ids of asks the card made and let go unanswered — passed over by the
   * answer to a later one, or given up with a session that is gone — so that a
   * bracket naming one, still on its way, is known for an answer nobody waits
   * on rather than taken for a read the card never asked. Each goes when its
   * bracket comes; an ask tugcode dropped has none, so only the newest
   * {@link LET_GO_ASKS_KEPT} are kept. An id evicted past that cap is
   * forgotten, and a bracket naming it arrives as an ordinary read, closing on
   * the window it reports. Sixteen is enough because the cap bounds the asks
   * one card leaves unanswered with a bracket still in flight, and every way an
   * ask is let go prunes it from {@link asks} as it lands here.
   */
  readonly letGo: readonly string[];
  /**
   * The last bracket to open on this card, entered or shadowed, as its ask id
   * names it and whether it answers `request_inflight`: what a card asking
   * while one runs stands behind. Read only while a bracket runs.
   */
  readonly lastBracket: { readonly askId: string | null; readonly inflight: boolean } | null;
  /**
   * The open bracket answering the catch-up carried a stage divider: the
   * card slept through a rotation, so the answer began in an ancestor and
   * ran into the tip. Its close takes the window the bracket reports, which
   * is the tip's, rather than keeping the start the card held, which was
   * counted in the session it slept in. Read only while `stage` is `open`.
   */
  readonly crossedStage: boolean;
  /**
   * The body sleeps (`went_dormant`): the bracket's silence and length
   * deadlines are stopped, and start again from the reveal.
   */
  readonly asleep: boolean;
}

/** No catch-up, and nothing asked. */
export const NO_CATCH_UP: CatchUpState = {
  stage: "none",
  reask: false,
  behind: null,
  spawned: false,
  held: [],
  askedWindow: null,
  openWindow: null,
  asks: [],
  answering: null,
  letGo: [],
  lastBracket: null,
  asleep: false,
  crossedStage: false,
};

/**
 * One catch-up ask, by the id the card minted for it ({@link mintAskId}) and
 * sent as `request_replay`'s `ask_id`, which tugcode echoes on the bracket that
 * answers; whether that bracket's close keeps the loaded window's start; and
 * the turns held for it.
 */
export interface CatchUpAsk {
  readonly id: string;
  readonly keepsWindow: boolean;
  /**
   * The msg-ids, in transcript order, of turns a deadline committed from
   * frames set aside while this ask was owed an answer: a running turn's tail,
   * heard from the middle, committed as that turn. A deadline records it on
   * every ask owed at that moment, not by window — harmless, since an older
   * ask asked for an older window, which holds the turn too — so the answer
   * carries it whole, and that copy replaces the tail where it stands rather
   * than deduping away against it; the turns the answer carries that the card
   * never saw go ahead of the earliest. An ask made after a tail stood asked
   * for what follows it, and does not hold it.
   */
  readonly heldTurns: readonly string[];
}

/** How many let-go asks a card remembers ({@link CatchUpState.letGo}). */
const LET_GO_ASKS_KEPT = 16;

/**
 * A fresh id for a catch-up ask: unique among the asks one card has made and
 * any other card's on the same session, which is all it is compared against.
 * The store mints the first ask's ({@link BeginCatchUpEvent.askId}), since it
 * sends that ask; the reducer mints a re-ask's, which its engine sends.
 */
export function mintAskId(): string {
  return `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The catch-up ask a bracket's `ask_id` names, if it is one still owed an
 * answer, with the asks that stay owed once it is answered — those sent after
 * it — and those it passes over: the ones sent before it, which either opened
 * first or were dropped ({@link CatchUpState.asks}).
 */
function askNamed(
  state: CodeSessionState,
  askId: string | undefined,
): { ask: CatchUpAsk; owed: readonly CatchUpAsk[]; passed: readonly CatchUpAsk[] } | null {
  const at = askId === undefined ? -1 : state.catchUp.asks.findIndex((a) => a.id === askId);
  return at < 0
    ? null
    : { ask: state.catchUp.asks[at], owed: state.catchUp.asks.slice(at + 1), passed: state.catchUp.asks.slice(0, at) };
}

/**
 * The catch-up's record as the bracket answering `named` opens: that ask is
 * the one answered, with the held turns its copies replace; the asks sent
 * after it stay owed, with theirs; and the asks it passes over are let go,
 * their held turns standing where they are, since no answer will carry them.
 */
function answerTo(
  state: CodeSessionState,
  named: NonNullable<ReturnType<typeof askNamed>>,
): Pick<CatchUpState, "answering" | "asks" | "letGo"> {
  return { answering: named.ask, asks: named.owed, letGo: withLetGo(state.catchUp.letGo, named.passed) };
}

/** `letGo` with `asks` added, keeping the newest {@link LET_GO_ASKS_KEPT}. */
function withLetGo(letGo: readonly string[], asks: readonly CatchUpAsk[]): readonly string[] {
  return asks.length === 0 ? letGo : [...letGo, ...asks.map((a) => a.id)].slice(-LET_GO_ASKS_KEPT);
}

/**
 * The catch-up once the answer's copy of held turn `msgId` has replaced the
 * tail: no ask holds it any more, since the card now has it whole.
 */
function withoutHeldTurn(catchUp: CatchUpState, msgId: string): CatchUpState {
  const without = (ask: CatchUpAsk): CatchUpAsk =>
    ask.heldTurns.includes(msgId) ? { ...ask, heldTurns: ask.heldTurns.filter((id) => id !== msgId) } : ask;
  return {
    ...catchUp,
    answering: catchUp.answering === null ? null : without(catchUp.answering),
    asks: catchUp.asks.map(without),
  };
}

/**
 * The ask the catch-up waits on: the newest one made. Older asks still owed an
 * answer lapsed before it was made.
 */
function askWaitedOn(state: CodeSessionState): CatchUpAsk | undefined {
  const { asks } = state.catchUp;
  return asks.length === 0 ? undefined : asks[asks.length - 1];
}

/**
 * `state` with the asks in `ended` let go: out of {@link CatchUpState.asks},
 * with their held turns, and into {@link CatchUpState.letGo}, so that an
 * answer to one arriving after all is shadowed rather than read. When the
 * newest ask is among them, the bracket it stood behind goes too: nothing
 * waits on that bracket's close any more ({@link CatchUpState.behind}).
 */
function letAsksGo(state: CodeSessionState, ended: readonly CatchUpAsk[]): CodeSessionState {
  if (ended.length === 0) return state;
  const gone = new Set(ended.map((a) => a.id));
  const waitedOn = askWaitedOn(state);
  return {
    ...state,
    catchUp: {
      ...state.catchUp,
      asks: state.catchUp.asks.filter((a) => !gone.has(a.id)),
      letGo: withLetGo(state.catchUp.letGo, ended),
      behind: waitedOn !== undefined && gone.has(waitedOn.id) ? null : state.catchUp.behind,
    },
  };
}

/**
 * The asks in `lost` will not be answered by a session still there: they are
 * let go, and the catch-up waiting on them ends as its deadline would end it
 * — what the session said meanwhile applied, and a send that waited on it
 * sent ({@link handleTickCatchUp}).
 */
function endCatchUpOverALostAsk(
  state: CodeSessionState,
  lost: readonly CatchUpAsk[],
): { state: CodeSessionState; effects: Effect[] } {
  const ended = sendWhatWaitedOnTheCatchUp(endCatchUpUnanswered(letAsksGo(state, lost)));
  return { state: ended.state, effects: [{ kind: "cancel_timer", name: "catch_up" }, ...ended.effects] };
}

/**
 * The close of the bracket a catch-up was asked behind, before its answer
 * opened: the ask may have reached tugcode while that bracket ran and been
 * dropped there unanswered ({@link CatchUpState.behind}), so the card asks
 * again, once, under a fresh id, with a fresh deadline. The catch-up may have
 * lapsed meanwhile — a read that outlives `CATCH_UP_DEADLINE_MS` — and the
 * close asks again all the same, since the read's frames went to its shadow
 * and nothing else will bring them. The lapsed ask is let go then, and the
 * re-ask, asking for the same window, holds the turns it held. Null for any
 * other frame, and for a close that is not that bracket's.
 */
function askAgainIfBehind(
  state: CodeSessionState,
  event: CodeSessionEvent,
  held: readonly CodeSessionEvent[],
): { state: CodeSessionState; effects: Effect[] } | null {
  const { stage, behind, askedWindow } = state.catchUp;
  const waitedOn = askWaitedOn(state);
  if (
    event.type !== "replay_complete" ||
    stage === "open" ||
    behind === null ||
    askedWindow === null ||
    waitedOn === undefined ||
    (event.ask_id ?? null) !== behind.askId
  ) {
    return null;
  }
  const lapsed = stage === "none";
  devLog.warn(
    "code-session-store",
    lapsed
      ? "the bracket ahead of a lapsed catch-up closed; asking again"
      : "the bracket ahead of the catch-up closed first; asking again",
  );
  const ask: CatchUpAsk = { id: mintAskId(), keepsWindow: waitedOn.keepsWindow, heldTurns: lapsed ? waitedOn.heldTurns : [] };
  const from = lapsed ? letAsksGo(state, [waitedOn]) : state;
  return {
    state: moveCatchUp(from, "asked", { behind: null, spawned: false, held, asks: [...from.catchUp.asks, ask] }),
    effects: [
      { kind: "request-replay", window: askedWindow, askId: ask.id },
      { kind: "schedule_timer", name: "catch_up", ms: CATCH_UP_DEADLINE_MS, fire: { type: "tick_catch_up" } },
    ],
  };
}

/** Reducer-internal state. Not exposed to consumers. */
export interface CodeSessionState {
  phase: CodeSessionPhase;
  transportState: TransportState;

  tugSessionId: string;
  displayLabel: string;
  /**
   * Captured at construction from the per-card `CardSessionBinding`'s
   * `sessionMode`. Mirrored onto `CodeSessionSnapshot.sessionMode` for
   * pure-derivation consumers. Reducer transitions never mutate this
   * field — a re-bind builds a fresh state via `createInitialState`,
   * and the in-flight reducer is mode-agnostic for everything except
   * derivations that read the snapshot.
   */
  sessionMode: CardSessionMode;

  activeMsgId: string | null;
  /**
   * `/rewind` per-turn diff-stat previews ([#step-7-3]), keyed by
   * `promptUuid`. Folded from `rewind_preview_result` frames; surfaced on the
   * snapshot for the sheet ([L02]). Session-cached — never reset at turn
   * boundaries. Reference-stable across dispatches that don't touch it.
   */
  rewindPreviews: ReadonlyMap<string, RewindTurnPreview>;
  /**
   * Most recent applied-rewind ack ([#step-7-3]); `null` until a
   * `session_rewind` completes. The sheet observes it to dismiss / rebind.
   */
  lastRewindResult: RewindResultAck | null;
  /**
   * The rewound-to turn's command, stashed from a `session_rewind_request`
   * until its matching successful `rewind_result` ack lands ([#step-7-3]).
   * On that ack the reducer routes it into `pendingDraftRestore` (so the
   * composer offers the command back for re-edit) and clears this. Cleared
   * without seeding on a refused / non-matching ack. Internal — not part of
   * the public snapshot. `null` when no rewind is in flight.
   */
  pendingRewindDraft: {
    promptUuid: string;
    text: string;
    atoms: ReadonlyArray<AtomSegment>;
  } | null;
  /**
   * Per-turn scratch ([D07]) — one entry per turn, keyed by `turnKey`,
   * spanning every msgId iteration of the turn's tool-use loop. The
   * shift from `Map<msgId, …>` was a correctness fix: today's
   * substrate dropped intermediate iterations' Messages at commit
   * because `buildTurnEntry` only read `scratch[activeMsgId]`.
   *
   * The entry's `toolCallIndex` field absorbs what `toolCallMap` used
   * to hold (toolUseId → array index instead of toolUseId → state),
   * so tool lookup stays O(1) and there's no parallel storage to
   * drift out of sync with the Message sequence.
   */
  scratch: Map<string, ScratchEntry>;
  pendingApproval: ControlRequestForward | null;
  /**
   * The question the card is showing: the first asked of those still open,
   * and of those the first the turn waits on.
   */
  pendingQuestion: ControlRequestForward | null;
  /**
   * The questions asked while that one is open, in the order they were asked.
   * Each is shown as the one before it is answered or closed. Empty whenever
   * `pendingQuestion` is null. One the turn does not wait on may belong to a
   * turn already committed.
   */
  waitingQuestions: ReadonlyArray<ControlRequestForward>;
  prevPhase: CodeSessionPhase | null;
  /**
   * The in-flight turn marker — replaces the [D07]-superseded
   * `pendingUserMessage`. Set the moment `send()` or
   * `handleWakeStarted` opens a turn; cleared at commit / interrupt /
   * transport_close. Carries the React-key seed (`turnKey`) that
   * `TurnEntry` adopts at commit (so the row's React identity is
   * stable across the inflight → committed transition) plus the turn's
   * `origin` (S01) — the attribution handlers branch on instead of the
   * retired [D06] empty-text sentinel.
   */
  pendingTurn: PendingTurn | null;
  /**
   * The newest reading of tugcast's turn latch for this card's session, as
   * the body last handed it over (`server_turn`). `null` until a reading
   * arrives, and whenever no reading can be given (no row, an older
   * tugcast); null decides nothing.
   */
  serverTurn: ServerTurnLatch | null;
  /**
   * The turn ids this card can place, oldest first, at most
   * `KNOWN_TURN_IDS_CAP`: every cycle it closed (with the ids it heard),
   * every replayed turn it committed, and each idle reading taken while
   * idle. A latch reading naming one of these is a turn the card is past.
   */
  knownTurnIds: readonly string[];
  /**
   * The turn a reconcile last ended a cycle for, or null. The rule refuses a
   * reading naming it, so a latch that stays idle while a catch-up keeps
   * rebuilding the same turn in flight ends that turn once, not in a loop.
   */
  lastReconciledTurnId: string | null;
  /**
   * One-shot draft restore for CASE A interrupt — `interrupt()` fired
   * while `phase === "submitting"`, before claude produced any content
   * keyed to a `msg_id`. The reducer captures the in-flight user
   * submission's text + atoms here so the prompt entry can seed the
   * editor with them for re-edit. Cleared by `consume_draft_restore`
   * (the prompt entry's signal that it has applied the restore) —
   * never overwritten elsewhere; a brand-new CASE A interrupt while
   * a previous restore still sits in this slot replaces the contents
   * (the editor effectively "missed" the prior restore, but losing
   * the older draft is preferable to stranding the most recent one).
   *
   * Mirrored onto the public snapshot as
   * `CodeSessionSnapshot.pendingDraftRestore`. The reference is shared
   * with the snapshot so identity is stable across snapshot rebuilds
   * (per the same [D10]-style stability contract previously honored
   * by `pendingUserMessage`).
   */
  pendingDraftRestore: {
    text: string;
    atoms: ReadonlyArray<AtomSegment>;
  } | null;

  /**
   * The `/compact-then` prompt tugcast holds while its compaction runs, set
   * and cleared by `held_prompt_changed` from the card's reading of
   * `compactThenStore`. Drawn after the active turn as a queued row; never a
   * `queuedSends` entry, which the reducer would dispatch itself. Mirrored
   * onto the snapshot by reference.
   */
  heldPrompt: {
    text: string;
    atoms: ReadonlyArray<AtomSegment>;
    queuedAt: number;
  } | null;

  /**
   * A clicked transcript slash command, parked by `insert_command_draft`
   * for the prompt entry to seed as a ready-to-run draft, cleared by
   * `consume_command_insert` once seeded. `name` is the bare command name
   * (no leading slash); `args` the trailing argument text (`""` when
   * none); `submit` asks the entry to send the seeded draft as this card's
   * next turn rather than leaving it for the user to press Return on.
   * Mirrored onto `CodeSessionSnapshot.pendingCommandInsert` with a
   * shared reference so the seeding `useLayoutEffect` fires once per
   * click, matching the `pendingDraftRestore` stability contract.
   */
  pendingCommandInsert: {
    name: string;
    args: string;
    submit: boolean;
  } | null;
  /**
   * A jot dragged/clicked into the prompt entry, parked by
   * `insert_jot` and cleared by `consume_jot_insert`. Mirrored onto
   * `CodeSessionSnapshot.pendingJotInsert` with a shared reference so the
   * seeding `useLayoutEffect` fires once per gesture.
   */
  pendingJotInsert: {
    text: string;
    atoms: AtomSegment[];
    at: { x: number; y: number } | null;
  } | null;
  /**
   * An atom the transcript asked the composer to carry, parked by
   * `insert_atom_draft` and cleared by `consume_atom_insert`. Mirrored onto
   * `CodeSessionSnapshot.pendingAtomInsert` with a shared reference so the
   * seeding `useLayoutEffect` fires once per gesture.
   */
  pendingAtomInsert: AtomSegment | null;
  /**
   * Files a surface outside the prompt entry accepted on the card's behalf,
   * parked by `insert_files` and cleared by `consume_file_insert`. Mirrored
   * onto `CodeSessionSnapshot.pendingFileInsert` with a shared reference so
   * the consuming `useLayoutEffect` fires once per drop.
   */
  pendingFileInsert: File[] | null;
  /**
   * Counter of outstanding CASE A wire echoes the reducer expects to
   * suppress. Incremented every time `handleInterrupt` fires from
   * `phase === "submitting"`; decremented when `handleTurnComplete`'s
   * suppression gate matches and drops the echo.
   *
   * Why a counter and not a boolean: a single bit can't represent
   * multiple in-flight aborted cycles, and the wire doesn't carry a
   * client-assigned correlation id. The user can rapid-fire
   * interrupts (CASE A → re-submit → CASE A → …) before any single
   * wire echo lands; each pending abort needs its own slot. The
   * counter rises with the user's actions and falls as wire echoes
   * arrive in FIFO order.
   *
   * Why this is correct under FIFO wire ordering: tugcode processes
   * inbound user_message frames sequentially via
   * `await turn.completion`, so the aborted cycle's eventual
   * `turn_complete(error)` (which the abort probe shows carries
   * `msg_id: ""` for a no-content abort) always lands before any
   * frame from the next cycle. At the moment the gate fires,
   * `state.activeMsgId === null` confirms no live turn has produced
   * content yet — the echo can only belong to an aborted cycle.
   *
   * Reset to 0 on `transport_close` (any stranded echoes are lost
   * with the dead wire — letting them carry across a reconnect would
   * falsely suppress the next live turn's pre-content error). Not
   * exposed on the snapshot.
   */
  pendingCaseAEchoes: number;
  /**
   * Send actions queued while the session is busy. Each entry carries
   * the `turnKey` that was minted at the queueing `send` event; when
   * the queue drains at `handleTurnComplete` the queued turnKey is
   * reused as the new in-flight turn's React-key seed. Carrying the
   * key with the queued send (rather than minting at drain time)
   * keeps the reducer pure.
   *
   * `content` is the Anthropic-API content-block array forwarded on
   * the `send-frame` effect at queue-flush time. `text` + `atoms`
   * are the already-synthesized substrate (produced by
   * `synthesizeUserMessageFromBlocks` at the queueing `send`) —
   * synthesis happens once per submission regardless of whether the
   * message goes active or queued. The bytes-store entries are also
   * minted at synthesis time and persist across the queue gap (the
   * bytes-store is per-card-mount).
   *
   * Same field names as {@link QueuedSend} (the public snapshot
   * projection) so the snapshot can pass the array reference
   * through without reshaping — preserves `Object.is` stability for
   * `useSyncExternalStore` consumers ([L02]).
   *
   * Per [Step 5c](../../../arc/dev-atoms.md#step-5c).
   */
  queuedSends: Array<{
    content: ContentBlock[];
    text: string;
    atoms: AtomSegment[];
    turnKey: string;
    origin: "user" | "wheel";
    queuedAt: number;
    /**
     * Waiting for the network rather than for the turn ahead of it — see
     * {@link QueuedSend.held}, whose doc is the contract. A held entry is
     * skipped by every flush until a proving event releases it.
     */
    held: boolean;
    /**
     * On the wire and waiting at claude — see {@link QueuedSend.sent}, whose
     * doc is the contract. No flush takes it; claude's `started` seats it.
     */
    sent?: true;
    /**
     * Asked of claude to be withdrawn — see {@link QueuedSend.withdrawing},
     * whose doc is the contract.
     */
    withdrawing?: true;
  }>;
  lastError: {
    cause:
      | "session_state_errored"
      | "transport_closed"
      | "wire_error"
      | "session_unknown"
      | "session_not_owned"
      | "resume_failed"
      | "replay_stalled"
      | "replay_bracket_timeout";
    message: string;
    at: number;
    /**
     * For `wire_error` only: the bridge's slug for the emit site that wrote
     * the frame. Absent on every other cause, and on a frame from a tugcode
     * older than the field.
     */
    site?: string;
    /**
     * For `wire_error` only: the bridge's own verdict on whether the session
     * can go on. The bridge marks a frame `recoverable` when tugcode is
     * still alive and holding the session — an EOF'd claude it can respawn
     * on the next submit, not a session that is gone. The card reads it to
     * decide whether Dismiss is allowed to give the entry back, rather than
     * treating every `lastError` as a death. Absent on every other cause,
     * and on a frame from a tugcode older than the field.
     */
    recoverable?: boolean;
  } | null;
  lastCost: CostSnapshot | null;
  /**
   * Live API-retry announcement, or `null` when none is in flight. Set by
   * `handleApiRetry`; cleared at the next turn boundary (`cost_update` and
   * `resetPerTurnTelemetry`, which every `turn_complete` path spreads).
   */
  apiRetry: ApiRetryState | null;
  /**
   * Most recent model-refusal fallback, or `null`. Set by
   * `handleModelRefusalFallback`; cleared at the next turn boundary
   * (`resetPerTurnTelemetry`), so each occurrence re-notifies.
   */
  refusalFallback: RefusalFallbackState | null;
  /**
   * True when the latest turn's output truncated at the token ceiling. Set by
   * `handleOutputTruncated`; cleared at the next turn boundary
   * (`resetPerTurnTelemetry`), so each truncated turn re-notifies.
   */
  outputTruncated: boolean;
  /**
   * True while a compaction runs. Set and cleared by
   * `handleCompactionStatus`; also cleared by the boundary it ends in, at the
   * turn's end, and when a replay opens, whose mid-turn snapshot says it again
   * if it still holds.
   */
  compacting: boolean;
  /** `Date.now()` when {@link compacting} was last set; read only while it is. */
  compactingSince: number | null;
  /**
   * The most recent forward-incompatible `unknown_event` tugcode
   * forwarded, or `null`. Set by `handleUnknownEvent`; not cleared at the
   * turn boundary (a forward-compat notice outlives a turn — the user
   * dismisses it, or a fresh unknown type with a new `at` overwrites it).
   */
  unknownEvent: UnknownEventState | null;
  /**
   * The latest permission-mode change claude refused, or `null`. Set by
   * `handlePermissionModeRefused`; cleared by `handleSetPermissionMode`, so
   * the notice stands until the user asks for a mode again.
   */
  permissionModeRefused: PermissionModeRefusedState | null;
  /**
   * The latest compaction's summary, set by a `compact_summary` frame (native
   * live / replay) or the legacy `add_user_message.compactionSummary` replay
   * path: the transcript renders a carry-forward summary block (the `summary`
   * body, labelled by `preTokens` when a boundary latched it). Latest-wins;
   * `null` for uncompacted sessions. Session-lived.
   */
  compactionSeed: {
    summary: string;
    preTokens: number | null;
  } | null;
  /**
   * Tool calls denied this session, accumulated from each `cost_update`'s
   * `permission_denials`, deduped by `toolUseId`, most-recent last. Surfaced on
   * the snapshot for the `/permissions` Recently-denied tab. See {@link
   * PermissionDenial}.
   */
  permissionDenials: readonly PermissionDenial[];
  /**
   * `window(0)` — the resident context before any turn. Captured once,
   * from the `observedInput` (`input + cache_read + cache_creation`)
   * of the session's first telemetry iteration: the first
   * `streaming_usage` frame, or the first `cost_update` as a fallback.
   * Never overwritten once set. `null` until the first frame lands.
   *
   * Session-level — NOT reset at turn boundaries. The transcript
   * window-walk uses it as the prior window for turn 1. Restored on
   * resume from the first replayed `turn_complete`'s inlined
   * `TurnTelemetry.sessionInitTokens`.
   */
  sessionInitTokens: number | null;
  /**
   * Most-recent `/context`-style breakdown captured from a
   * `context_breakdown` wire frame. Projected onto
   * `CodeSessionSnapshot.lastContextBreakdown` with reference
   * stability — the reducer assigns a fresh object only when a new
   * frame lands (handleContextBreakdown); quiescent reductions
   * preserve the reference so [L02] consumers see `Object.is`
   * stability.
   */
  lastContextBreakdown: ContextBreakdownSnapshot | null;
  /** The answer to the latest folder grant or removal; see `handleDirectoryResult`. */
  lastDirectoryResult: DirectoryResultSnapshot | null;
  /**
   * Set of msg_ids already committed to the transcript. Used to
   * dedupe `turn_complete` events whose msg_id has already produced a
   * TurnEntry — defense-in-depth against a supervisor that
   * accidentally re-emits a turn (a misordered replay-vs-live during
   * a fast reconnect, a manual dev-tool replay) so the worst case is
   * a silent no-op, not a duplicate transcript row.
   *
   * **Assistant-side-first dedupe** (per [D14]). In the steady-state
   * path the ids stored here are claude's *real* `msg_id` values, set
   * onto `activeMsgId` by the first content event of each turn
   * (`assistant_text` / `thinking_text` / `tool_use` /
   * `content_block_start`) and read back here at `handleTurnComplete`.
   *
   * The no-content interrupt fallback ([D13] / `#spec-reducer-state`
   * rule 2) also adds an entry: when the translator emits an
   * orphan-synthesis `turn_complete` carrying a synthesized opener
   * id (`u-<n>` for user-text openers, `w-<n>` for wake openers),
   * `handleTurnComplete` falls through to a `pendingTurn`-based
   * commit and adds the synthesized id to this set so a duplicate
   * orphan-synthesis frame (replay overlap, dev-tool re-emission)
   * is deduped on second arrival rather than committing a phantom
   * second TurnEntry. The synthesized ids are unique per
   * `orphanCounter`, so cross-orphan collisions don't happen in
   * normal operation. See `reducer.no-content-fallback.test.ts`.
   *
   * Maintained alongside the class wrapper's `_transcript` array. The
   * reducer adds entries on `turn_complete`; `dispose` and clear
   * paths are owned by the wrapper.
   */
  committedMsgIds: Set<string>;
  /**
   * The turn this card last committed live, while it is still the one a
   * follow-on would continue ([B03]): claude can run a message it did not
   * merge as a turn of its own right after this one's result, and
   * {@link handleFollowOnStarted} reopens this entry so the exchange is drawn
   * as one. Set at every live commit that enters the transcript; cleared by a
   * replay bracket and by a rewind, after which the entry may no longer be
   * the transcript's. `null` before the first live commit.
   */
  lastLiveCommit: TurnEntry | null;
  /**
   * Outcome of the most recent JSONL replay window. `null` between
   * windows; populated on every `replay_complete` (success and error
   * variants). The class wrapper mirrors this to
   * `CodeSessionSnapshot.lastReplayResult`.
   */
  lastReplayResult: LastReplayResult | null;
  /**
   * MONOTONIC: has any replay window ever closed on this store?
   * Unlike `lastReplayResult` (cleared when the next window opens),
   * this never resets — it distinguishes the INITIAL resume replay
   * (transcript not yet reconstructed; the deferred-content hold keeps
   * the list unmounted) from a later reconnect catch-up window (list
   * mounted with content the user is looking at — never unmount it).
   */
  replayEverCompleted: boolean;
  /**
   * MONOTONIC: the transcript list's first settle after the initial
   * resume replay has been raised (see `CodeSessionSnapshot`).
   */
  coldRevealSettled: boolean;
  /**
   * Recency-window metadata from the most recent `replay_complete`
   * (which slice is loaded; whether older turns remain). `null` until
   * a windowed replay completes. Mirrored to
   * `CodeSessionSnapshot.replayWindow`.
   */
  replayWindow: ReplayWindowMeta | null;
  /**
   * tugcast refused a frame of this card's transcript for its size, and
   * nothing since has brought it. Mirrored to
   * `CodeSessionSnapshot.transcriptIncomplete`.
   */
  transcriptIncomplete: boolean;
  /**
   * The open bracket is one the card builds its whole transcript from, and
   * nothing of it has been refused so far: its success clears
   * {@link transcriptIncomplete}. Set as a bracket is entered on a card
   * holding no committed turn ({@link bracketBuildsTranscript}). Internal-only
   * — not surfaced on the snapshot.
   */
  bracketMendsTranscript: boolean;
  /**
   * Wall-clock (epoch ms) of the session's first real turn — session-level
   * (unlike `replayWindow`, present on a full load too). Set from every
   * success `replay_complete`'s `sessionCreatedAtMs`, retained when a frame
   * omits it. Mirrored to `CodeSessionSnapshot.sessionCreatedAtMs`.
   */
  sessionCreatedAtMs: number | null;
  /**
   * True while a load-previous (older-range) replay bracket is in
   * flight: set by `begin_load_previous` (the store dispatches it just
   * before sending the older-range request), read by
   * `handleTurnComplete` to route the bracket's turns to prepend
   * staging, and cleared at `replay_complete` (which also flushes the
   * staged batch to the front of the transcript). Internal-only — not
   * surfaced on the snapshot.
   */
  replayPrependActive: boolean;
  /**
   * A dormant body's catch-up, and the asks and brackets it reads (see
   * {@link CatchUpState}). Its stage is surfaced as `catchingUp`.
   */
  catchUp: CatchUpState;
  /**
   * Arc notes heard while the card's stream was not current
   * ({@link arcNoteStreamIsStale}), in arrival order, each as the event that
   * delivered it. A note is held rather than seated while the card's turn
   * state lags the channel the notes arrive on — the body asleep, a catch-up
   * asked or open, a bracket replaying, or a held tail an answer will replace
   * — because the turn it would land in then is stale, and is about to be
   * superseded or replaced wholesale. They are seated when the stream is
   * current again ({@link seatHeldArcNotes}), by their own clocks.
   */
  heldArcNotes: readonly ArcNoteActionEvent[];
  /**
   * True only inside the reduction of a frame saying the session is gone,
   * while what it said before dying is reduced ({@link endCatchUpWithTheSession}):
   * every write to it is held back ({@link sessionIsGone}), since the session
   * that would receive it is the one that died.
   */
  sessionGoing: boolean;
  /**
   * True while a replay bracket is open over a live turn without the
   * store having entered it. A `replay_started` that lands mid-turn is
   * a rehydration of what this card already shows: the JSONL it reads
   * is the turn history the live frames already delivered, and the
   * bracket's in-flight snapshot is the very cycle in `pendingTurn`.
   * Entering it would mean wiping that cycle; refusing it (the old
   * rule) let the bracket's frames fall through the live handlers,
   * which is how a turn in `tool_work` ended in `waking` with no
   * active message on 2026-10-16. So the bracket is *shadowed*: the
   * live phase and cycle stay exactly as they are, every frame of the
   * replay translator's vocabulary is set aside, and `replay_complete`
   * lifts the shadow. Bounded by `REPLAY_SHADOW_DEADLINE_MS` so a
   * bracket that never closes cannot eat the live turn. Internal-only —
   * not surfaced on the snapshot.
   */
  replayShadowActive: boolean;
  /**
   * True once a shadowed bracket has reached tugcode's mid-turn snapshot
   * (the `add_user_message` marked `inflightSnapshot`). tugcode keeps the
   * in-flight turn's live frames off the wire while a bracket runs and
   * does not send them later: the snapshot, emitted just before
   * `replay_complete`, is the only record of whatever streamed, was
   * called or finished inside the window. So from the marker on, a
   * shadowed bracket takes from the snapshot what the live cycle lacks —
   * new blocks, the text as it now stands, a tool's input or result the
   * card never saw, the turn's end — and sets aside the rest
   * (`snapshotFrameIsNews`). Cleared with the shadow. Internal-only.
   */
  replayShadowSnapshot: boolean;
  /**
   * True for a shadow that takes nothing: an `inflight_only` bracket (the
   * answer to `request_inflight`, after a reconnect to the same tugcast)
   * that reached a card with no live turn. The card holds every committed
   * turn already and has no cycle the snapshot could complete, so the whole
   * bracket is set aside, its snapshot included. Cleared with the shadow.
   * Internal-only.
   */
  replayShadowInert: boolean;
  /**
   * True for a shadow raised by an `inflight_only` bracket over a live turn.
   * Its close settles the turn the card held through a reconnect: a
   * snapshot that reached it has continued or completed the turn, and a
   * bracket that closes with no snapshot is tugcode saying it has no turn,
   * so the held one is ended as `transport_lost`. Cleared with the shadow.
   * Internal-only.
   */
  replayShadowInflight: boolean;
  /**
   * Replay-clock derived flags. Exposed through the snapshot identically-
   * named (`replayPreflightActive`, `replaySoftBudgetElapsed`,
   * `replayTimeoutDwellActive`); see `types.ts` for semantics. Driven
   * by `bind_resume_acknowledged` / `replay_started` / `replay_complete` /
   * `transport_close` / `tick_*` events; the dispatch loop manages the
   * actual `setTimeout` handles via `schedule_timer` / `cancel_timer`
   * effects so the reducer stays pure.
   */
  replayPreflightActive: boolean;
  replaySoftBudgetElapsed: boolean;
  replayTimeoutDwellActive: boolean;

  // -------------------------------------------------------------------------
  // Per-turn telemetry — populated incrementally during a turn, frozen
  // onto the committed `TurnEntry` at `handleTurnComplete` and reset at
  // each turn boundary.
  // -------------------------------------------------------------------------

  /**
   * `Date.now()` when the in-flight turn entered `awaiting_approval`
   * (permission OR question dialog). `null` while no dialog is open.
   * Cleared on every dialog response, on interrupt, on transport-close,
   * and at turn boundaries — the awaiting-approval clock has at most
   * one in-progress interval at any moment.
   */
  awaitingApprovalSince: number | null;
  /**
   * Cumulative ms paused on `TugInlineDialog` so far in the in-flight
   * turn. Each closed dialog interval folds into this accumulator;
   * `liveTurnAwaitingApprovalMs` adds the live in-progress interval
   * (from `awaitingApprovalSince`) on top.
   */
  awaitingApprovalAccumulatedMs: number;
  /**
   * `Date.now()` when the transport first left `online` during the
   * in-flight turn (either to `offline` or `restoring`). `null` while
   * the transport is online. Set by `handleTransportClose`, cleared by
   * `handleTransportSettled` after accumulating the elapsed downtime.
   */
  transportNonOnlineSince: number | null;
  /**
   * Cumulative ms the transport was not `"online"` during the
   * in-flight turn. `liveTurnTransportDowntimeMs` folds in the live
   * in-progress interval (from `transportNonOnlineSince`) on top.
   */
  transportDowntimeAccumulatedMs: number;
  /**
   * Number of transport reconnects (`restoring → online` transitions)
   * observed during the in-flight turn. Used to populate
   * `TurnEntry.reconnectCount` at completion.
   */
  transportReconnectCount: number;
  /**
   * `Date.now()` of the most recent stream event observed during the
   * in-flight turn (assistant_delta / tool_use / tool_result /
   * tool_use_structured). `null` until the first stream event lands.
   * Used to compute the inter-event gap that feeds `maxStreamGapMs`.
   */
  lastStreamEventAt: number | null;
  /**
   * Longest single inter-event silence (ms) observed during the
   * in-flight turn. `0` until at least two stream events have landed.
   */
  maxStreamGapMs: number;
  /**
   * `Date.now()` of the first `assistant_delta` of the in-flight turn,
   * for the TTFT (time-to-first-token) latency. `null` if no assistant
   * output has landed yet.
   */
  firstAssistantDeltaAt: number | null;
  /**
   * `Date.now()` of the first `tool_use` of the in-flight turn, for the
   * TTFTC (time-to-first-tool-call) latency. `null` if no tool call has
   * landed yet.
   */
  firstToolUseAt: number | null;
  /**
   * Snapshot of `lastCost` taken at `handleSend` so the per-turn cost
   * delta can be computed at `handleTurnComplete` against the
   * `lastCost` snapshot current at completion. `null` for the first
   * turn of a session (the helper degenerates the delta to `after`).
   */
  costAtSubmit: CostSnapshot | null;
  /**
   * `true` from the moment `handleInterrupt` fires until the matching
   * `handleTurnComplete` (any reason) clears it. Drives the
   * INTERRUPTING lifecycle state in the per-turn coordinator matrix.
   */
  interruptInFlight: boolean;
  /**
   * A stop went unanswered past `INTERRUPT_SILENCE_DEADLINE_MS`, so the
   * deck stopped waiting on a receipt and said so. Set by
   * {@link handleTickInterruptSilence}; cleared at every turn end, in
   * `enterErrored`, and at the next `send`.
   *
   * **It is not a claim that the turn ended.** `pendingTurn` stays open
   * and only a real turn end — `turn_cancelled`, `turn_complete`, a
   * terminal — commits it ([P01]). What the flag changes is what the
   * stop control *means*: the card offers Force Stop rather than
   * repeating a stop nothing answered. Committing a turn the far end may
   * still be writing would be the same lie the app-wide restore modal
   * told, and this arc is removing that lie rather than adding one.
   */
  stopStalled: boolean;
  /**
   * A live turn has gone `STREAM_SILENCE_STALL_MS` without a single stream
   * event. Set by {@link handleTickStreamStall}; cleared by the next stream
   * event ({@link foldStreamEvent}), at every turn end, in `enterErrored`,
   * and at the next `send`.
   *
   * Like {@link stopStalled} it is a claim about the *wait*, not about the
   * turn: the turn stays open, `lastError` is not stamped, and Stop stays
   * deliverable. The card reads "Waiting" instead of
   * "Streaming", which is the difference between a screen that is lying and
   * one that is quiet about a real wait.
   */
  streamStalled: boolean;
  /**
   * Why the in-flight CASE B interrupt fired, when it wasn't a plain
   * user Stop. Stashed by `handleInterrupt` when an app-level flow stops
   * turns, and read by `buildTurnEntry` so the committed turn's end-state
   * names that flow (see {@link InterruptReason});
   * `handleTurnComplete` clears it alongside {@link interruptInFlight}.
   * `null` for an ordinary user-initiated stop. The interrupted
   * `TurnEntry` is committed at `turn_complete`, not at interrupt, so
   * the reason must bridge across the round-trip on state.
   */
  pendingInterruptReason: InterruptReason | null;
  /**
   * Wall-clock ms when `handleInterrupt` opened the current
   * CASE B interrupt round-trip; `null` while no interrupt is in
   * flight. Companion to {@link interruptInFlight} (which is the
   * latched bool) — this field is the entry-side timestamp the
   * live-clock helper folds in via the yellow-axis union.
   *
   * The two fields could be inferred from each other (bool ↔
   * timestamp), but keeping them parallel matches the
   * `awaitingApprovalSince` / `transportNonOnlineSince` pattern and
   * lets `closeInterruptInFlightInterval` push a closed `[start, end]`
   * pair into {@link interruptInFlightIntervals} without re-deriving
   * the start time.
   */
  interruptInFlightSegmentStartedAt: number | null;
  /**
   * Closed pause-axis intervals observed within the current in-flight
   * turn, as `[startMs, endMs]` pairs in chronological order. The
   * three arrays mirror the three scalar accumulators / segment-start
   * timestamps and are appended to whenever the matching segment
   * closes:
   *
   *   - awaiting-approval: closes when a dialog (permission OR
   *     question) is answered, or when an interrupt fires while a
   *     dialog is open
   *   - transport-downtime: closes when the wire returns to `online`
   *     via `transport_settled`
   *   - interrupt-in-flight: closes at the matching `turn_complete`
   *     (the only path that flips `interruptInFlight` back to false)
   *
   * Reset to `[]` at every new turn start (`handleSend`). They are
   * deliberately NOT reset at `handleTurnComplete` — the closed
   * intervals from the just-ended turn linger through the brief idle
   * gap so the reducer-state inspector can show the full pause
   * history of the most recent turn, and so the next `handleSend`
   * does the canonical reset in one place.
   *
   * The arrays sit alongside the existing scalar accumulators
   * (`awaitingApprovalAccumulatedMs` / `transportDowntimeAccumulatedMs`).
   * The scalars continue to drive the committed `TurnEntry` per-turn
   * telemetry; the arrays are an additional, parallel projection that
   * the pure live-derivation helper (`deriveInflightActiveMs`) unions
   * across axes so overlapping pauses contribute only once. See plan
   * `#step-20-4-5-a` for the overlap-correctness rationale — naive
   * scalar sums over-subtract under any pair-overlap, the union is
   * the smallest fix.
   */
  awaitingApprovalIntervals: ReadonlyArray<readonly [number, number]>;
  transportDowntimeIntervals: ReadonlyArray<readonly [number, number]>;
  interruptInFlightIntervals: ReadonlyArray<readonly [number, number]>;
  /**
   * Per-tool-call start timestamps captured at `handleContentBlockStart`
   * (`kind: "tool_use"`), used by `handleToolResult` to compute the
   * matching `ToolUseMessage.toolWallMs`. Reducer-internal — never
   * exposed on the snapshot. Cleared on turn boundaries with the
   * rest of the per-turn state.
   */
  toolUseStartedAt: Map<string, number>;
  /**
   * Trigger metadata for the in-flight wake turn (`phase === "waking"`),
   * `null` otherwise. Set by `handleWakeStarted` from the wire
   * `wake_started.wake_trigger` payload; cleared by `handleTurnComplete`'s
   * `waking → idle` commit branch. Mirrored unchanged onto
   * `CodeSessionSnapshot.wakeTrigger` for stable `Object.is` identity
   * across quiescent snapshot rebuilds ([L02]).
   */
  wakeTrigger: WakeTrigger | null;
  /**
   * Session-lifetime background-jobs ledger behind the Z2 JOBS cell —
   * unlike `wakeTrigger` it is durable: rows accumulate across turns
   * and survive turn commits, cleared only by session reset or the
   * user's explicit Clear (`clear_jobs_action`, terminal rows only).
   * Lives in reducer state rather than as a fold over `toolCalls`
   * because the lifecycle events are not all tool calls (terminal
   * status arrives as system frames) and Clear must *forget* rows.
   * Mirrored unchanged onto `CodeSessionSnapshot.jobs` for stable
   * `Object.is` identity across quiescent rebuilds ([L02]). Replay
   * never populates it — see `handleToolResult`'s launch-insert guard.
   */
  jobs: readonly JobItem[];
  /**
   * The session's one `/goal` (claude allows one per session), or null.
   * Reduced from the user's own `/goal …` submissions, `goal_feedback`
   * frames, and the goal cycle's `turn_complete` — see `select-goal.ts`.
   * Live-only: replay never populates it; a respawn keeps it in-memory as
   * possibly-active. Mirrored unchanged onto `CodeSessionSnapshot.goal`
   * for stable `Object.is` identity across quiescent rebuilds ([L02]).
   */
  goal: GoalState | null;
  /**
   * The one line a side model wrote for a Bash call that arrived with no
   * description of its own, by `toolUseId`. Filled live when an answer
   * comes back and on replay from the session ledger, so a line is the same
   * before and after a reload. The first line a call is given stays.
   * Mirrored unchanged onto `CodeSessionSnapshot.commandDescriptions`
   * ([L02]).
   */
  commandDescriptions: Readonly<Record<string, string>>;
  /**
   * The one line a side model wrote for each stretch of finished work, by the
   * stretch. Filled and kept as `commandDescriptions` is, and mirrored
   * unchanged onto `CodeSessionSnapshot.workSummaries` ([L02]).
   */
  workSummaries: WorkSummaries;
}

/**
 * Replay-clock millisecond constants. Re-exported from
 * `code-session-store.ts` as the public surface; the reducer uses
 * them inline where it emits `schedule_timer` effects.
 *
 * - `REPLAY_SOFT_BUDGET_MS` — once `phase === "replaying"` has been
 *   held for this long without leaving, `replaySoftBudgetElapsed`
 *   flips true. Drives the count-aware banner copy per [D10].
 * - `REPLAY_TIMEOUT_DWELL_MS` — after a `replay_complete` carrying a
 *   `replay_timeout` outcome, `replayTimeoutDwellActive` stays true
 *   for this long so the user has a chance to read the failure copy
 *   before the banner dismisses.
 * - `REPLAY_PREFLIGHT_TIMEOUT_MS` — last-resort escape hatch for the
 *   preflight window: if `replay_started` somehow never lands (e.g.
 *   a tugcode that didn't run replay at all), the preflight banner
 *   dismisses on its own at this mark instead of hanging forever.
 *   Sized large enough to easily cover a normal cold boot's 5–10s
 *   wait while still bounding the worst case.
 * - `REPLAY_SILENCE_DEADLINE_MS` — how long `phase === "replaying"` may
 *   go without a wire frame before the card gives up on the bracket and
 *   raises `lastError` on itself (see {@link replaySilenceEffect}). It
 *   measures silence, never duration: every frame restarts it, and it is
 *   re-armed *after* a frame's ingest, so the deck's own synchronous work
 *   on a large `replay_batch` is never counted against it. What it has to
 *   clear is therefore the longest wait for tugcode's *next* frame. Chosen
 *   from `elapsed_ms` on `[dev::replay::complete]` across 3,907 recorded
 *   replays — the whole bracket, so an upper bound on any gap inside one:
 *   p99 579 ms, max 1,451 ms. 15 s is ten times the worst bracket ever
 *   seen and still inside a user's patience for a modal that cannot be
 *   dismissed.
 * - `REPLAY_BRACKET_DEADLINE_MS` — the absolute cap on a bracket, armed
 *   once when `phase` becomes `replaying` and never re-armed, so no
 *   amount of wire traffic can buy a bracket more of it. tugcast already
 *   caps a bracket at 120 s and synthesizes
 *   `replay_complete{replay_timeout}`, an honest close carrying an
 *   outcome the card can explain; where that frame can arrive it should
 *   win, so this sits above it. What it exists for is the cases where it
 *   cannot: a CODE_OUTPUT replay-ring overflow, a `replay_complete`
 *   dropped by `handleReplayComplete`'s own phase guard, a
 *   `request_replay` dropped before session init. 150 s costs one card's
 *   patience rather than the whole deck's ([P04]) — affordable only
 *   because the app-wide restore modal goes away in the same arc.
 */
export const REPLAY_SOFT_BUDGET_MS = 2000;
export const REPLAY_TIMEOUT_DWELL_MS = 1500;
export const REPLAY_PREFLIGHT_TIMEOUT_MS = 12_000;
export const REPLAY_SILENCE_DEADLINE_MS = 15_000;
/**
 * The silence deadline in force: the decided one, unless the harness
 * shortened it so a test of the deadline ends inside its file budget. The
 * override is read from a realm global rather than a module variable, and
 * only under the test harness (`__tugTestMode`), because the reducer runs in
 * more than one realm — the page and the ingest worker — and more than one
 * bundle chunk, so a module `let` one chunk sets is not the one another
 * chunk's schedule reads. A positive number on `globalThis.__tugReplaySilenceDeadlineMs`
 * is honoured; anything else, and every production build, is the decided
 * deadline. The timer and what it fires are the production ones either way.
 */
function replaySilenceDeadlineMs(): number {
  const g = globalThis as { __tugTestMode?: boolean; __tugReplaySilenceDeadlineMs?: unknown };
  if (g.__tugTestMode !== true) return REPLAY_SILENCE_DEADLINE_MS;
  const o = g.__tugReplaySilenceDeadlineMs;
  return typeof o === "number" && Number.isFinite(o) && o > 0 ? o : REPLAY_SILENCE_DEADLINE_MS;
}
export const REPLAY_BRACKET_DEADLINE_MS = 150_000;
/**
 * How long a shadowed bracket (see `CodeSessionState.replayShadowActive`)
 * may stay open before the shadow lifts on its own. The same horizon as
 * the entered bracket's absolute cap: the shadow holds back nothing the
 * card needs, but a shadow that outlives its `replay_complete` would hold
 * back the live turn, so it ends where a bracket would.
 */
export const REPLAY_SHADOW_DEADLINE_MS = REPLAY_BRACKET_DEADLINE_MS;

/**
 * How long a catch-up waits for its bracket before it ends without one. A
 * session whose tugcode is not live answers neither `request_replay` nor
 * `request_inflight`, and then there was nothing to miss: the turns the
 * card holds are all there are. A bracket that does open is closed by its
 * own `replay_complete`, inside its own deadlines.
 */
export const CATCH_UP_DEADLINE_MS = 5_000;

/**
 * How long the deck waits for *any* answer to a stop before it stops
 * waiting. Sized just past tugcode's own escalation ladder:
 * `INTERRUPT_ACK_GRACE_MS` (2000) before it force-terminates, plus the
 * 1500 ms SIGINT grace before SIGKILL, plus headroom for the respawn —
 * so a ladder that runs to its end still beats this deadline and the
 * card settles on a real receipt rather than on a clock.
 *
 * Which is to say: with the `turn_cancelled` handler and tugcode's
 * `interrupt_noop` receipts both in place, this timer should never fire
 * ([B05]). It exists because the failure this arc came from *was* a
 * receipt that was supposed to be impossible to lose — the deck had no
 * horizon behind the protocol, so when the protocol went quiet the card
 * waited forever. A deadline that never fires is the cost of not needing
 * the protocol to be perfect.
 */
export const INTERRUPT_SILENCE_DEADLINE_MS = 6000;

/**
 * How long a live turn may go without a single stream event before the card
 * says so. Twenty seconds is chosen against the thing being measured rather
 * than against a feeling: `maxStreamGapMs` — the longest inter-event silence
 * inside a healthy turn — is the telemetry this deck already keeps, and a
 * long thinking block or a slow tool call sits well inside it. Twenty
 * seconds is past anything a working turn produces and well short of the
 * patience a user has for a screen that says nothing.
 *
 * **It is not an error and not a horizon.** Nothing is abandoned when it
 * fires: no `lastError` is stamped ([P05]), no turn is committed, Stop stays
 * live and deliverable. All that changes is that the card stops claiming to
 * be streaming and says it is waiting — which is the honest reading of a
 * turn whose far end has gone quiet, and the one the user on a plane needed
 * and did not get.
 */
export const STREAM_SILENCE_STALL_MS = 20_000;

/** Copy for the `replay_stalled` error the silence deadline raises. */
export const REPLAY_STALLED_MESSAGE =
  "The session stopped responding while it was being restored.";

/** Copy for the `replay_bracket_timeout` error the absolute cap raises. */
export const REPLAY_BRACKET_MESSAGE =
  "The session took too long to restore and was given up on.";

/** Copy for a stop that went unanswered past its deadline. */
export const INTERRUPT_STALLED_MESSAGE =
  "The session did not answer the stop request.";

/**
 * The frame types that belong to a replay bracket, and so are the only
 * ones that may restart the silence deadline ([P05]).
 *
 * The set is the replay translator's own output vocabulary
 * (`tugcode/src/replay.ts`) plus the two bracket markers the supervisor
 * adds and the live-tail turn frames a bracket can carry across its
 * close. Everything else on CODE_OUTPUT — `api_retry` above all, but also
 * `cost_update`, `streaming_usage`, `context_breakdown`, the task frames —
 * is chatter from a claude that is doing something other than replaying,
 * and a bracket that hears only chatter is a bracket that has stopped.
 *
 * `replay_batch` is here for completeness rather than for effect: it is a
 * transport envelope that `routeFrame` unwraps, so the reducer never sees
 * one, and each inner frame arms on its own account.
 *
 * A frame type added to the replay path and not added here silently loses
 * its right to buy time, so `code-session-store.replay-clock.test.ts`
 * asserts the partition against `KNOWN_CODE_OUTPUT_TYPES`.
 */
export const BRACKET_FRAME_TYPES: ReadonlySet<string> = new Set([
  // Bracket markers.
  "replay_started",
  "replay_batch",
  "replay_complete",
  "replay_stage",
  "replay_relocation",
  // Turn openers the replay translator emits.
  "add_user_message",
  "assistant_opener",
  "wake_started",
  // Turn content.
  "content_block_start",
  "assistant_text",
  "thinking_text",
  "tool_use",
  "tool_result",
  "tool_use_structured",
  "system_metadata",
  // Turn closers, including the live tail's cancel receipt.
  "turn_complete",
  "turn_cancelled",
  // Compaction dividers, emitted on the replay path as well as the live one.
  "compact_boundary",
  "compact_summary",
]);

/**
 * The frames a shadowed bracket sets aside: the translator's vocabulary
 * and the stage markers, which inside a bracket can only be replay — tugcode
 * keeps the in-flight turn's live frames off the wire while a replay runs,
 * and carries them in its mid-turn snapshot instead (see
 * `CodeSessionState.replayShadowSnapshot`). The close itself lifts the
 * shadow rather than being dropped, and `turn_cancelled` is the live tail's
 * receipt, which the translator never emits.
 */
const SHADOWED_FRAME_TYPES: ReadonlySet<string> = new Set(
  [...BRACKET_FRAME_TYPES].filter(
    (t) => t !== "replay_complete" && t !== "turn_cancelled",
  ),
);

/**
 * The frames a catch-up sets aside between its ask and its bracket's opener:
 * the turn frames, and the bracket markers but the opener. A dormant body
 * scoped to nothing hears no acknowledgement, so it re-scopes as it asks, and
 * tugcode may still emit the running turn's live frames before it reads the
 * ask. Heard first, a turn's tail would be committed as that turn, and the
 * bracket's whole copy of it then dedupes away by msg-id. Nothing set aside
 * is lost: the bracket carries every committed turn after the card's newest,
 * and the in-flight one in its snapshot.
 */
const CATCH_UP_HELD_FRAME_TYPES: ReadonlySet<string> = new Set([
  ...[...BRACKET_FRAME_TYPES].filter(
    (t) => t !== "replay_started" && t !== "replay_batch",
  ),
  // A frame refused here would have been set aside with the rest, and the
  // bracket brings what it held.
  "transcript_frame_refused",
]);

/**
 * Whether a catch-up has asked and its bracket has not yet opened: outside a
 * bracket, or inside the one a re-ask is completing, before the re-ask's own
 * opener. Frames under a shadow are the shadow's to set aside.
 */
function catchUpAwaitsBracket(state: CodeSessionState): boolean {
  return state.catchUp.stage === "asked" && !state.replayShadowActive;
}

/** The moves {@link CatchUpState}'s stage may make, from each stage. */
const CATCH_UP_MOVES: Readonly<Record<CatchUpState["stage"], readonly CatchUpState["stage"][]>> = {
  none: ["asked", "open"],
  asked: ["asked", "open", "none"],
  open: ["none"],
};

/**
 * Move the catch-up to `to`, with `fields` beside the stage: the one place its
 * stage changes. A move {@link CATCH_UP_MOVES} does not list is refused and
 * logged, and the state comes back as it was. Ending a catch-up keeps only
 * what outlives it — the asked window, the open window, the asks still owed
 * an answer and the turns held for them, the asks let go, the bracket in hand,
 * whether the body sleeps, and, ending one that asked, the bracket its ask
 * stood behind. A late open must name an ask still owed one (`answering`).
 */
function moveCatchUp(
  state: CodeSessionState,
  to: CatchUpState["stage"],
  fields: Partial<Omit<CatchUpState, "stage">> = {},
  answering: string | undefined = undefined,
): CodeSessionState {
  const from = state.catchUp.stage;
  const lateOpen = from === "none" && to === "open";
  if (!CATCH_UP_MOVES[from].includes(to) || (lateOpen && askNamed(state, answering) === null)) {
    devLog.warn("code-session-store", `catch-up ${from} → ${to} is not a move it makes; refusing`);
    return state;
  }
  const base: CatchUpState =
    to === "none"
      ? {
          ...NO_CATCH_UP,
          askedWindow: state.catchUp.askedWindow,
          openWindow: state.catchUp.openWindow,
          asks: state.catchUp.asks,
          letGo: state.catchUp.letGo,
          lastBracket: state.catchUp.lastBracket,
          asleep: state.catchUp.asleep,
          behind: from === "asked" ? state.catchUp.behind : null,
        }
      : state.catchUp;
  return {
    ...state,
    catchUp: { ...base, ...(to === "open" ? { crossedStage: false } : {}), ...fields, stage: to },
  };
}

/**
 * The catch-up ends with its bracket, whichever way the phase leaves
 * `replaying` — a close, either deadline, a transport or wire error — and the
 * open bracket's window goes with it. Run over every reduction, so an exit no
 * handler names still ends it. A send the user made while the catch-up stood
 * goes out once it has ended.
 */
function endCatchUpWithItsBracket(result: {
  state: CodeSessionState;
  effects: Effect[];
}): { state: CodeSessionState; effects: Effect[] } {
  const { state } = result;
  if (state.phase === "replaying") return result;
  if (state.catchUp.stage !== "open") {
    return state.catchUp.openWindow === null
      ? result
      : { state: { ...state, catchUp: { ...state.catchUp, openWindow: null } }, effects: result.effects };
  }
  // The answered ask goes with its bracket; a held turn it did not carry
  // stands as committed, and stays with any ask still owed that holds it.
  const ended = moveCatchUp(state, "none", { openWindow: null });
  return sendWhatWaitedOnTheCatchUp({
    state: ended,
    effects: [...result.effects, { kind: "cancel_timer", name: "catch_up" }],
  });
}

/**
 * A lapsed catch-up's {@link CatchUpState.behind} names the shadow its ask
 * stood behind, whose close asks again; that close is the only place it is
 * read once the stage is `none`. So when no shadow stands — the read the card
 * was inside closed as itself, the wire took the shadow with it — the bracket
 * it named is over, and it goes, rather than waiting to match the close of
 * some later read nobody asked for. Run over every reduction, beside
 * {@link endCatchUpWithItsBracket}.
 */
function forgetBehindWithItsShadow(result: {
  state: CodeSessionState;
  effects: Effect[];
}): { state: CodeSessionState; effects: Effect[] } {
  const { state } = result;
  if (state.catchUp.stage !== "none" || state.catchUp.behind === null || state.replayShadowActive) return result;
  return { state: { ...state, catchUp: { ...state.catchUp, behind: null } }, effects: result.effects };
}

/**
 * A send the user made while a catch-up stood was queued rather than sent
 * (`handleSend`): a turn begun before the bracket's snapshot would be
 * superseded by a bracket that never saw it. Once the catch-up has ended, a
 * settled card sends the head of the queue as any turn boundary does.
 *
 * Only onto a live wire. A catch-up ended by a transport loss leaves the queue
 * where it is — the queue belongs to the user, and a frame written to a socket
 * that is not open is dropped — and the reconnect's bracket sends it, at the
 * replay boundary every stranded send reaches the wire through.
 *
 * And only to a session still there. A catch-up ended because the session
 * failed to resume, errored, or is unknown to or not owned by this client
 * ({@link sessionIsGone}) leaves the queue where it is too: the send was made
 * before anybody saw the session die, it stands in the transcript as a queued
 * row the person can take back, and it travels with the card to whatever
 * session it is bound to next (`seed_queued_sends`).
 */
function sendWhatWaitedOnTheCatchUp(result: {
  state: CodeSessionState;
  effects: Effect[];
}): { state: CodeSessionState; effects: Effect[] } {
  const { state } = result;
  if (
    state.catchUp.stage !== "none" ||
    (state.phase !== "idle" && state.phase !== "errored") ||
    state.transportState !== "online" ||
    sessionIsGone(state) ||
    state.queuedSends.length === 0 ||
    headIsHeld(state)
  ) {
    return result;
  }
  return flushQueuedHeadResult(
    state,
    state.scratch,
    state.committedMsgIds,
    state.sessionInitTokens,
    result.effects,
    {},
  );
}

/**
 * A catch-up that waited and was not answered ends: what the session said
 * meanwhile is applied now, in order, as it would have been had nothing been
 * asked. A turn those frames commit is recorded on every ask still owed an
 * answer ({@link CatchUpAsk.heldTurns}), for whichever late answer comes to
 * replace it — every owed ask rather than those whose window holds it, which
 * is the same set, since each asked before the turn ended.
 */
function endCatchUpUnanswered(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  let result: { state: CodeSessionState; effects: Effect[] } = {
    state: moveCatchUp(state, "none"),
    effects: [],
  };
  for (const event of state.catchUp.held) {
    const next = reduceOnce(result.state, event);
    result = { state: next.state, effects: [...result.effects, ...next.effects] };
  }
  const committed = [...result.state.committedMsgIds].filter((id) => !state.committedMsgIds.has(id));
  if (committed.length > 0) {
    const owed = new Set(state.catchUp.asks.map((a) => a.id));
    result = {
      state: {
        ...result.state,
        catchUp: {
          ...result.state.catchUp,
          asks: result.state.catchUp.asks.map((a) =>
            owed.has(a.id) ? { ...a, heldTurns: [...a.heldTurns, ...committed] } : a,
          ),
        },
      },
      effects: result.effects,
    };
  }
  return result;
}

/**
 * Whether the card errored because its session is gone: it failed to resume,
 * died, is unknown to the supervisor, or is owned by another client — or is
 * reducing what that session said before the frame saying so
 * ({@link CodeSessionState.sessionGoing}). Every flush of the queue, and the
 * steering pickup, consults it, so nothing is written to such a session.
 */
function sessionIsGone(state: CodeSessionState): boolean {
  const cause = state.lastError?.cause;
  return (
    state.sessionGoing ||
    (state.phase === "errored" &&
      (cause === "resume_failed" ||
        cause === "session_state_errored" ||
        cause === "session_unknown" ||
        cause === "session_not_owned"))
  );
}

/**
 * The session is gone for good — tugcode failed to resume, the bridge gave
 * the session up, the supervisor has forgotten it, or another client owns it
 * — so no ask the card has made will be answered. Before the frame that says
 * so is reduced, a catch-up still waiting ends, what the session said
 * meanwhile is reduced, and every ask owed an answer is let go with the turns
 * held for it. The frames the wire delivered are the session's last word: a
 * turn they complete — the answer to the user's own send — is committed and
 * its cycle ends, as it would have had nothing been asked. They are reduced
 * with every write held back ({@link CodeSessionState.sessionGoing}), so a
 * turn boundary they reach sends no queued prompt to the session that died;
 * the queue stays for the card's next session. The handler then runs on a
 * catch-up already at `none`. A bracket that opens later on the same card is
 * a read of its own, closing on the window it reports — unless it names one
 * of those asks, which is shadowed ({@link CatchUpState.letGo}). An open
 * bracket is left to the handler, whose phase change ends it
 * ({@link endCatchUpWithItsBracket}).
 */
function endCatchUpWithTheSession(
  state: CodeSessionState,
  handle: (state: CodeSessionState) => { state: CodeSessionState; effects: Effect[] },
): { state: CodeSessionState; effects: Effect[] } {
  const waited = state.catchUp.stage === "asked";
  if (!waited && state.catchUp.asks.length === 0) return handle(state);
  const going: CodeSessionState = { ...state, sessionGoing: true };
  const reduced = waited ? endCatchUpUnanswered(going) : { state: going, effects: [] };
  const ended = reduced.state;
  const handled = handle({
    ...ended,
    catchUp: {
      ...ended.catchUp,
      asks: [],
      letGo: withLetGo(ended.catchUp.letGo, ended.catchUp.asks),
      behind: null,
    },
  });
  return {
    state: { ...handled.state, sessionGoing: false },
    effects: [
      ...(waited ? [{ kind: "cancel_timer" as const, name: "catch_up" as const }] : []),
      ...reduced.effects,
      ...handled.effects,
    ],
  };
}

/**
 * Set a frame aside for the catch-up's bracket. When it is the close of the
 * bracket the card was asked behind, the card asks once more
 * ({@link askAgainIfBehind}). What that bracket said is kept for a re-ask,
 * whose card is still inside it and closes it with these frames should the
 * deadline pass; a shadow's is let go, since the card never entered that
 * bracket and its frames are not live ones.
 */
function holdForCatchUp(
  state: CodeSessionState,
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const held = [...state.catchUp.held, event];
  return (
    askAgainIfBehind(state, event, state.catchUp.reask ? held : []) ?? {
      state: { ...state, catchUp: { ...state.catchUp, held } },
      effects: [],
    }
  );
}

/**
 * The bracket deadlines, armed afresh: a body revealed inside a bracket
 * starts its silence and length from the reveal, since it heard nothing
 * while it slept.
 */
function bracketDeadlinesFromNow(): Effect[] {
  return [
    { kind: "schedule_timer", name: "replay_silence", ms: replaySilenceDeadlineMs(), fire: { type: "tick_replay_silence" } },
    { kind: "schedule_timer", name: "replay_bracket", ms: REPLAY_BRACKET_DEADLINE_MS, fire: { type: "tick_replay_bracket" } },
  ];
}

/** `went_dormant`: the body sleeps, and the bracket deadlines stop with it. */
function handleWentDormant(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  if (state.catchUp.asleep) return { state, effects: [] };
  return {
    state: { ...state, catchUp: { ...state.catchUp, asleep: true } },
    effects:
      state.phase === "replaying"
        ? [
            { kind: "cancel_timer", name: "replay_silence" },
            { kind: "cancel_timer", name: "replay_bracket" },
          ]
        : [],
  };
}

/** `woke`, and the first half of `begin_catch_up`: the deadlines start again from the reveal. */
function handleWoke(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  if (!state.catchUp.asleep) return { state, effects: [] };
  return {
    state: { ...state, catchUp: { ...state.catchUp, asleep: false } },
    effects: state.phase === "replaying" ? bracketDeadlinesFromNow() : [],
  };
}

/**
 * The silence deadline's arming rule, as a pure function of one
 * dispatch: the phase before it, the phase after it, whether the event
 * came off the wire, and which frame type it was.
 *
 * - entering `replaying` arms the timer, from any origin and any event;
 * - a wire frame in {@link BRACKET_FRAME_TYPES} ingested while
 *   `replaying` restarts it;
 * - leaving `replaying` — `replay_complete`, an error, either tick —
 *   disarms it;
 * - anything else leaves it alone: a local action, a timer tick inside
 *   the window, any event outside it, and — the fourth value, new to
 *   this arc — a wire frame that does not belong to the bracket.
 *
 * That fourth value is what makes `REPLAY_SILENCE_DEADLINE_MS`'s own
 * sizing argument true. It justifies 15 s as ten times the longest wait
 * for tugcode's *next replay frame* ever recorded — an argument about
 * bracket-borne frames that the old rule did not hold to, because it
 * restarted on any frame at all. A claude retrying a dead API emits
 * `api_retry` more often than every 15 s, so the deadline never expired
 * and the restore hung behind a modal until the user quit. The deadline
 * was not too generous; it was measuring the wrong silence.
 *
 * An event-armed timer on the thing being watched, not a poll. It depends
 * on no frame arriving: the case it exists for is the one where tugcast
 * never says anything again.
 */
export function replaySilenceEffect(
  prevPhase: CodeSessionState["phase"],
  nextPhase: CodeSessionState["phase"],
  fromWire: boolean,
  eventType: string,
): Effect | null {
  if (nextPhase !== "replaying") {
    return prevPhase === "replaying"
      ? { kind: "cancel_timer", name: "replay_silence" }
      : null;
  }
  if (prevPhase !== "replaying" || (fromWire && BRACKET_FRAME_TYPES.has(eventType))) {
    return {
      kind: "schedule_timer",
      name: "replay_silence",
      ms: replaySilenceDeadlineMs(),
      fire: { type: "tick_replay_silence" },
    };
  }
  return null;
}

/**
 * The bracket cap's arming rule, and deliberately the simpler of the two:
 * schedule on the transition **into** `replaying`, cancel on the
 * transition out, `null` otherwise. It reads neither the origin nor the
 * event, because nothing that happens inside a bracket is allowed to
 * change when the bracket ends — that is the whole of what "absolute"
 * means here, and expressing it as one pure function of the two phases is
 * what keeps a later caller from re-arming it by accident.
 */
export function replayBracketEffect(
  prevPhase: CodeSessionState["phase"],
  nextPhase: CodeSessionState["phase"],
): Effect | null {
  if (nextPhase === "replaying") {
    return prevPhase === "replaying"
      ? null
      : {
          kind: "schedule_timer",
          name: "replay_bracket",
          ms: REPLAY_BRACKET_DEADLINE_MS,
          fire: { type: "tick_replay_bracket" },
        };
  }
  return prevPhase === "replaying"
    ? { kind: "cancel_timer", name: "replay_bracket" }
    : null;
}

/**
 * The interrupt deadline's arming rule, in the shape the two replay
 * rules establish: a pure function of the flag before a dispatch and
 * the flag after it. Arm when `interruptInFlight` rises — which is
 * exactly `handleInterrupt`'s CASE B, the one place it rises — and
 * cancel when it falls, which is exactly every way an interrupt can
 * end.
 *
 * Written this way rather than as a literal in each handler because
 * the flag falls at more than a dozen returns: three in
 * `handleTurnComplete`, the queue-flush path, `handleTurnCancelled`,
 * `handleInterruptNoop`, the wake and notice openers, and all six
 * terminals through `enterErrored`. That is the shape `enterErrored`
 * itself was written for in this arc — a clear whose sole performer
 * was one handler is what produced the defect the arc started from —
 * and a cancel that has to be remembered at fourteen returns is the
 * same bet, made again. Here it cannot be forgotten: the timer's life
 * is tied to the flag's, by construction.
 *
 * The tick itself clears the flag, so a fired timer earns a cancel for
 * a timer that has already gone. That is a no-op at the wrapper, and
 * cheaper than a special case.
 */
export function interruptSilenceEffect(
  prevInFlight: boolean,
  nextInFlight: boolean,
): Effect | null {
  if (prevInFlight === nextInFlight) return null;
  return nextInFlight
    ? {
        kind: "schedule_timer",
        name: "interrupt_silence",
        ms: INTERRUPT_SILENCE_DEADLINE_MS,
        fire: { type: "tick_interrupt_silence" },
      }
    : { kind: "cancel_timer", name: "interrupt_silence" };
}

/**
 * The phases in which a stream stall is a meaningful thing to watch for: a
 * turn is open and the far end owes content.
 *
 * Deliberately narrower than {@link isLiveTurnPhase}, which answers a
 * different question — "is there a turn a terminal would have to kill" —
 * and counts `awaiting_approval` for exactly the reason this one does not.
 *
 * `awaiting_approval` is deliberately out. A turn parked on a permission
 * dialog is silent *because the user has not answered*, and reporting that
 * as a network stall would blame the wire for the one wait the user is
 * themselves holding up. `replaying` is out too — a bracket has its own two
 * deadlines, and a second reading over the top of them would say the same
 * thing twice in a different register.
 */
function isStallWatchedPhase(phase: CodeSessionState["phase"]): boolean {
  return (
    phase === "submitting" ||
    phase === "awaiting_first_token" ||
    phase === "streaming" ||
    phase === "tool_work" ||
    phase === "waking"
  );
}

/**
 * The stall timer's arming rule, in `replaySilenceEffect`'s shape and for
 * the same reason: a pure function returning the one effect, so the schedule
 * is written once and read at each call site rather than inlined four times.
 *
 * Emitted by the four handlers that fold a live stream event, with the phase
 * the dispatch is landing in. Every stream event restarts it — a
 * `schedule_timer` with a live name cancels the prior one at the wrapper —
 * so the timer measures the gap since the last event, which is exactly what
 * it claims to measure. Event-armed on the thing being watched, never a poll
 * ([P11]).
 *
 * A fold that lands outside a live turn cancels instead of arming, so the
 * one rule covers both directions.
 */
export function streamStallEffect(phase: CodeSessionState["phase"]): Effect {
  return isStallWatchedPhase(phase)
    ? {
        kind: "schedule_timer",
        name: "stream_stall",
        ms: STREAM_SILENCE_STALL_MS,
        fire: { type: "tick_stream_stall" },
      }
    : { kind: "cancel_timer", name: "stream_stall" };
}

/**
 * The stall timer's *cancel* rule — a transition on the phase, armed in the
 * store wrapper beside the other three.
 *
 * The arming rule above cannot carry this half: it is only consulted when a
 * stream event lands, and the endings that matter are the ones where no
 * further stream event ever comes — a `turn_complete`, a terminal, a
 * transport loss, a dialog opening. Leaving those to be remembered at each
 * handler is the exact bet this arc exists to stop making, so the rule is
 * written once as a function of the phase before a dispatch and the phase
 * after it.
 *
 * `enterErrored` clears the *flag* on its own, because a card that has
 * errored must not still read "Waiting"; this cancels the timer
 * behind it.
 */
export function streamStallCancelEffect(
  prevPhase: CodeSessionState["phase"],
  nextPhase: CodeSessionState["phase"],
): Effect | null {
  if (!isStallWatchedPhase(prevPhase) || isStallWatchedPhase(nextPhase)) {
    return null;
  }
  return { kind: "cancel_timer", name: "stream_stall" };
}

/** The shared empty map, so a session with no written line keeps one identity. */
const EMPTY_COMMAND_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({});
const EMPTY_WORK_SUMMARIES: WorkSummaries = Object.freeze({});

/** Build the initial state for a freshly constructed store. */
export function createInitialState(
  tugSessionId: string,
  displayLabel: string,
  sessionMode: CardSessionMode,
): CodeSessionState {
  return {
    phase: "idle",
    transportState: "online",
    tugSessionId,
    displayLabel,
    sessionMode,
    activeMsgId: null,
    rewindPreviews: new Map(),
    lastRewindResult: null,
    pendingRewindDraft: null,
    scratch: new Map(),
    pendingApproval: null,
    pendingQuestion: null,
    waitingQuestions: [],
    prevPhase: null,
    pendingTurn: null,
    serverTurn: null,
    knownTurnIds: [],
    lastReconciledTurnId: null,
    pendingDraftRestore: null,
    heldPrompt: null,
    pendingCommandInsert: null,
    pendingJotInsert: null,
    pendingAtomInsert: null,
    pendingFileInsert: null,
    pendingCaseAEchoes: 0,
    queuedSends: [],
    lastError: null,
    lastCost: null,
    apiRetry: null,
    refusalFallback: null,
    outputTruncated: false,
    compacting: false,
    compactingSince: null,
    unknownEvent: null,
    permissionModeRefused: null,
    compactionSeed: null,
    permissionDenials: [],
    sessionInitTokens: null,
    lastContextBreakdown: null,
    lastDirectoryResult: null,
    committedMsgIds: new Set(),
    lastLiveCommit: null,
    lastReplayResult: null,
    replayEverCompleted: false,
    coldRevealSettled: false,
    replayWindow: null,
    transcriptIncomplete: false,
    bracketMendsTranscript: false,
    sessionCreatedAtMs: null,
    replayPrependActive: false,
    catchUp: NO_CATCH_UP,
    heldArcNotes: [],
    sessionGoing: false,
    replayShadowActive: false,
    replayShadowSnapshot: false,
    replayShadowInert: false,
    replayShadowInflight: false,
    replayPreflightActive: false,
    replaySoftBudgetElapsed: false,
    replayTimeoutDwellActive: false,
    awaitingApprovalSince: null,
    awaitingApprovalAccumulatedMs: 0,
    transportNonOnlineSince: null,
    transportDowntimeAccumulatedMs: 0,
    transportReconnectCount: 0,
    lastStreamEventAt: null,
    maxStreamGapMs: 0,
    firstAssistantDeltaAt: null,
    firstToolUseAt: null,
    costAtSubmit: null,
    interruptInFlight: false,
    pendingInterruptReason: null,
    interruptInFlightSegmentStartedAt: null,
    stopStalled: false,
    streamStalled: false,
    awaitingApprovalIntervals: [],
    transportDowntimeIntervals: [],
    interruptInFlightIntervals: [],
    toolUseStartedAt: new Map(),
    wakeTrigger: null,
    jobs: EMPTY_JOBS_LEDGER,
    goal: null,
    commandDescriptions: EMPTY_COMMAND_DESCRIPTIONS,
    workSummaries: EMPTY_WORK_SUMMARIES,
  };
}

// ---------------------------------------------------------------------------
// Transition handlers
// ---------------------------------------------------------------------------

/**
 * The notice origin that names the wheel — the one sender of an injected
 * submission that is a participant in the transcript rather than an anonymous
 * subsystem. Matches `WHEEL_NOTICE_ORIGIN` in tugcast's arc runner, which is
 * what puts it on the wire.
 */
const WHEEL_NOTICE_ORIGIN = "wheel";

/**
 * The notice origin of a turn tugcast sends as the user's own: the `/compact`
 * and the held prompt of `/compact-then`, whose sender is
 * `tugrust/crates/tugcast/src/feeds/agent_supervisor/compact_then.rs`. The
 * turn is the user's, so it opens as a typed send would, never as the
 * wheel's and never as an anonymous subsystem's note.
 */
const USER_NOTICE_ORIGIN = "user";

/**
 * Who wrote a submission: the sender the event names, else the user.
 *
 * One reading for every mint site, so a `UserMessage`'s attribution is a fact
 * about the submission rather than about the turn it comes to rest in.
 */
function senderOrigin(origin: "user" | "wheel" | undefined): "user" | "wheel" {
  return origin === "wheel" ? "wheel" : "user";
}

/**
 * Should this submission be **held** for the network rather than sent ([P10])?
 *
 * Two readings, and both of them are negatives — which is the whole design.
 * The card's `stalled` overlay means claude has already told us a connection
 * failure is in progress, or a live turn has gone silent past its deadline.
 * `pathUnsatisfied` means the host has no route at all. Neither is a guess:
 * each is something that has already failed.
 *
 * There is deliberately no positive test anywhere. A submission is sent unless
 * one of these two negatives is standing, because `satisfied` is what a
 * captive portal reports while answering everything with its login page — a
 * send gated on it would be gated on the one reading that lies.
 */
function shouldHoldSubmission(
  state: CodeSessionState,
  event: SendActionEvent,
): boolean {
  return isNetworkStalled(state) || event.pathUnsatisfied === true;
}

/**
 * Drop the hold from every entry, returning the same array reference when
 * nothing was held — so a proving event on an ordinary queue costs no
 * snapshot churn and no re-render ([L02]).
 *
 * Release is a state change and never a send: what puts the released head on
 * the wire is the flush path that was already going to run.
 */
function releaseHeldSends(
  sends: CodeSessionState["queuedSends"],
): CodeSessionState["queuedSends"] {
  if (!sends.some((s) => s.held)) return sends;
  return sends.map((s) => (s.held ? { ...s, held: false } : s));
}

/**
 * True when claude holds a message the card sent at Return and claude has not
 * taken in yet ([B07]). While one waits, no flush puts anything else on the
 * wire: claude runs the waiting message first, as the turn it opens for it.
 */
function waitsOnClaude(state: CodeSessionState): boolean {
  return state.queuedSends.some((s) => s.sent === true);
}

/** The words of the first message being withdrawn, to offer back. */
function withdrawnDraft(
  queued: CodeSessionState["queuedSends"],
): CodeSessionState["pendingDraftRestore"] {
  const first = queued.find((q) => q.withdrawing === true);
  return first === undefined ? null : { text: first.text, atoms: first.atoms };
}

/** The frame that asks claude to withdraw one waiting message ([B06]). */
function withdrawFrame(turnKey: string): Effect {
  return { kind: "send-frame", msg: { type: "cancel_async_message", submission_id: turnKey } };
}

/**
 * The queue with every message claude no longer holds made unsent again
 * ([B07]), for a moment that proves claude holds none: tugcode ended the
 * claude they were written to, or a bracket closed with nothing running and
 * did not show them taken in. Each goes back to waiting off the wire, for
 * the ordinary flush to give the claude that answers next. One the user had
 * already asked back leaves the queue instead, and its words are offered
 * back. The same state when nothing was waiting.
 */
function unsendWhatClaudeDoesNotHold(state: CodeSessionState): CodeSessionState {
  if (!waitsOnClaude(state)) return state;
  return {
    ...state,
    queuedSends: state.queuedSends
      .filter((s) => s.withdrawing !== true)
      .map(({ sent: _sent, ...rest }) => rest),
    pendingDraftRestore: state.pendingDraftRestore ?? withdrawnDraft(state.queuedSends),
  };
}

/**
 * The queue without the waiting message `submissionId` names, for a moment
 * that shows claude took it in without the card seating it: a bracket drew
 * it, or claude reported it while the card was not drawing live. The same
 * state when no waiting message has that id.
 */
function settleTakenIn(state: CodeSessionState, submissionId: string | undefined): CodeSessionState {
  if (submissionId === undefined) return state;
  if (!state.queuedSends.some((q) => q.turnKey === submissionId && q.sent === true)) return state;
  return { ...state, queuedSends: state.queuedSends.filter((q) => q.turnKey !== submissionId) };
}

/**
 * Take back every message in the queue, the way Stop does before it
 * interrupts the turn ([B06]). An entry never sent leaves the queue, as it
 * always did. A waiting one cannot simply be dropped, since claude holds it
 * and would run it: it stays, marked as withdrawing, and claude is asked to
 * withdraw it, once; its `command_lifecycle` then takes it out or seats it.
 */
function withdrawQueue(queued: CodeSessionState["queuedSends"]): {
  queuedSends: CodeSessionState["queuedSends"];
  effects: Effect[];
} {
  const effects: Effect[] = [];
  const kept: Array<CodeSessionState["queuedSends"][number]> = [];
  for (const q of queued) {
    if (q.sent !== true) continue;
    if (q.withdrawing === true) {
      kept.push(q);
    } else {
      kept.push({ ...q, withdrawing: true });
      effects.push(withdrawFrame(q.turnKey));
    }
  }
  return { queuedSends: kept, effects };
}

/**
 * True when no flush may take the queue's head: it is waiting on the network,
 * or a message ahead of it is waiting at claude.
 */
function headIsHeld(state: CodeSessionState): boolean {
  return state.queuedSends.length > 0 && (state.queuedSends[0].held || waitsOnClaude(state));
}

/**
 * The state with every hold released — handed to a flush at a proving
 * boundary so the released head is the one the flush picks up.
 */
function withHeldReleased(state: CodeSessionState): CodeSessionState {
  const sends = releaseHeldSends(state.queuedSends);
  return sends === state.queuedSends ? state : { ...state, queuedSends: sends };
}

function handleSend(
  state: CodeSessionState,
  event: SendActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (event.onlyIf !== undefined && !sendConditionHolds(state, event.onlyIf)) {
    return { state, effects: [] };
  }
  // Submit is gated to idle/errored. While replaying, submit is
  // refused at the snapshot level (`canSubmit: false`); the reducer
  // drops the action defensively in case a UI race fires `send`
  // anyway. The queue is also bypassed — a queued message that
  // commits after replay completes would surprise the user with a
  // dispatch they don't remember initiating.
  if (state.phase === "replaying") {
    return { state, effects: [] };
  }

  // A submission the network cannot carry is held rather than sent or
  // refused ([B14]): it enters the same FIFO a mid-turn submit enters, with
  // `held` set, and waits there for a proving event. The composer is never
  // blocked and the words are never lost — holding is the third answer
  // between sending into a dead path and telling the user no.
  const held = shouldHoldSubmission(state, event);

  // A store being handed over to a moved card's new session queues every
  // submission, whatever its phase: the session behind it is closed, and the
  // queue is what the hand-over carries.
  //
  // So does a card whose catch-up stands: a turn begun before the
  // bracket's snapshot is taken is one the bracket never saw, and entering
  // the bracket would supersede it. It goes out when the catch-up ends
  // ({@link sendWhatWaitedOnTheCatchUp}).
  if (
    !held &&
    event.queueOnly !== true &&
    state.catchUp.stage === "none" &&
    (state.phase === "idle" || state.phase === "errored") &&
    // claude still holds a message sent during the turn that just ended, and
    // runs it next: this one waits behind it, as tugcode holds it too.
    !waitsOnClaude(state)
  ) {
    const submitAt = Date.now();
    const userMessage: UserMessage = {
      kind: "user_message",
      messageKey: userMessageKey(event.turnKey),
      createdAt: submitAt,
      text: event.text,
      attachments: event.atoms,
      origin: senderOrigin(event.origin),
      submitAt,
      submissionId: event.turnKey,
    };
    const next: CodeSessionState = {
      ...state,
      phase: "submitting",
      pendingTurn: {
        turnKey: event.turnKey,
        submitAt,
        origin: event.origin ?? "user",
        suppressed: event.suppress === true,
        // A typed send goes out under its `turnKey` as `submission_id`, which
        // tugcast's latch names the turn by; a wheel prompt or a rotation was
        // dispatched by tugcast under an id of its own.
        turnId: event.turnId ?? event.turnKey,
      },
      // Seed the scratch with the opening user_message so the
      // substrate carries the user submission as its first Message
      // (no separate paired field). Wire-derived assistant content
      // mints into the same scratch entry as `content_block_start`
      // events arrive.
      scratch: withScratchEntry(
        state.scratch,
        event.turnKey,
        newScratchEntry(event.turnKey, [userMessage]),
      ),
      // The user is moving on to a new turn. The prompt-entry editor
      // consumes `pendingDraftRestore` synchronously via
      // `useLayoutEffect` before user input is possible, so by the
      // time `send` fires the restore slot is moot — clear it for
      // cleanliness.
      //
      // `pendingCaseAEchoes` is deliberately NOT cleared here:
      // outstanding aborted-cycle echoes are still in flight on the
      // wire and must be matched against their respective suppression
      // slots. Wire FIFO ordering guarantees those echoes arrive
      // before any frame from this new cycle, so the counter drains
      // naturally as `handleTurnComplete`'s gate fires.
      pendingDraftRestore: null,
      // Snapshot the cost cursor so the per-turn delta is computed
      // against this submit point at completion. `null` on the first
      // turn of a session is fine — `extractTurnCost` degenerates the
      // delta to `after`.
      costAtSubmit: state.lastCost,
      // A `/goal …` submission sets / clears the session goal; every
      // other send leaves it untouched (see select-goal.ts).
      goal: reduceGoalOnSend(
        state.goal,
        commandLineFromSend(event.text, event.atoms, TUG_ATOM_CHAR),
        submitAt,
        event.turnKey,
      ),
      // Reset per-turn accumulators. `transportNonOnlineSince` is
      // owned by the transport handlers — leave it alone so a
      // disconnect that started before this submit still folds into
      // the turn correctly. The new per-turn interval arrays + the
      // interrupt segment-start ARE reset here (canSubmit gating
      // ensures the wire is online at submit time, so no
      // transport-downtime segment can carry over the boundary in a
      // way the next turn cares about; the array projection is
      // strictly per-turn).
      awaitingApprovalSince: null,
      awaitingApprovalAccumulatedMs: 0,
      transportDowntimeAccumulatedMs: 0,
      transportReconnectCount: 0,
      lastStreamEventAt: null,
      maxStreamGapMs: 0,
      firstAssistantDeltaAt: null,
      firstToolUseAt: null,
      interruptInFlight: false,
      pendingInterruptReason: null,
      interruptInFlightSegmentStartedAt: null,
      // A new turn is not the turn whose stop went unanswered.
      stopStalled: false,
      // Nor the turn that went quiet. The submit is itself the stream event
      // the previous turn stopped producing.
      streamStalled: false,
      awaitingApprovalIntervals: [],
      transportDowntimeIntervals: [],
      interruptInFlightIntervals: [],
    };
    return {
      state: next,
      effects: [
        {
          kind: "send-frame",
          msg: {
            type: "user_message",
            // Anthropic-API content-block array built by
            // `buildWirePayload` in the store wrapper before
            // dispatch. The substrate's `UserMessage` retains the
            // synthesized `(text, atoms)` pair so the transcript chip
            // renderer can paint chips at the original positions.
            // Per [Step 5c].
            content: event.content,
            // The submission's identity, for every copy made of it after.
            submission_id: event.turnKey,
            submitted_at: submitAt,
          },
        },
      ],
    };
  }

  // Mid-turn send. During a live turn — a wake included ([B05]) — the
  // message goes on the wire now, at Return ([B07]): claude holds it and
  // takes it in at its next opportunity, merged into this turn or as a turn
  // of its own, and says which with `command_lifecycle`. Until then it waits
  // in the queue as `sent`, drawn as a `Waiting` row. Every other hold is
  // unchanged ([B08]): a submit the network cannot carry, one made during a
  // hand-over or a catch-up, one made while a stop is in flight, and one
  // behind an entry still waiting to be flushed all queue off the wire, and
  // the queue entry carries both the wire content blocks (for the send-frame
  // at flush time) and the already-synthesized substrate (so the flush mints
  // the new turn's `UserMessage` without re-running the synthesizer).
  const sendNow =
    !held &&
    event.queueOnly !== true &&
    state.catchUp.stage === "none" &&
    (phaseHoldsLiveTurn(state.phase) || waitsOnClaude(state)) &&
    !state.interruptInFlight &&
    !sessionIsGone(state) &&
    state.queuedSends.every((s) => s.sent === true);
  const queuedAt = Date.now();
  const queuedSends = [
    ...state.queuedSends,
    {
      content: event.content,
      text: event.text,
      atoms: [...event.atoms],
      turnKey: event.turnKey,
      // The sender, not the turn it lands in.
      origin: senderOrigin(event.origin),
      // Submission time, stamped here rather than at the flush: this is
      // the moment the user posted, which is what the row's timestamp
      // shows and what its position among shell rows sorts on.
      queuedAt,
      // Waiting for the network, or merely for the turn ahead of it. An
      // idle card only ever reaches this enqueue when `held` is true.
      held,
      ...(sendNow ? { sent: true as const } : {}),
    },
  ];
  return {
    state: { ...state, queuedSends },
    effects: sendNow
      ? [
          {
            kind: "send-frame",
            msg: {
              type: "user_message",
              content: event.content,
              submission_id: event.turnKey,
              submitted_at: queuedAt,
            },
          },
        ]
      : [],
  };
}

/**
 * The phases in which a turn is running on claude, so a message written now
 * reaches a claude that will take it in mid-turn or right after ([B05]).
 */
function phaseHoldsLiveTurn(phase: CodeSessionPhase): boolean {
  return (
    phase === "submitting" ||
    phase === "awaiting_first_token" ||
    phase === "streaming" ||
    phase === "tool_work" ||
    phase === "awaiting_approval" ||
    phase === "waking"
  );
}

/**
 * Read the in-flight turn's `user_message` text + attachments, if
 * present. Returns `null` for a wake turn (no user_message Message at
 * head) or when no turn is in flight. Used by `handleInterrupt`'s
 * CASE A capture and by anywhere that needs the in-flight user
 * submission's payload.
 */
function readInflightUserMessage(state: CodeSessionState): UserMessage | null {
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) return null;
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) return null;
  const head = entry.messages[0];
  if (head !== undefined && head.kind === "user_message") return head;
  return null;
}

/**
 * Drop the in-flight turn's scratch entry. Returns a fresh scratch
 * Map with the entry removed (other turns' entries reference-stable).
 */
function withoutPendingTurnScratch(
  state: CodeSessionState,
): Map<string, ScratchEntry> {
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) return new Map(state.scratch);
  const next = new Map(state.scratch);
  next.delete(turnKey);
  return next;
}

function handleInterrupt(
  state: CodeSessionState,
  reason?: InterruptReason,
): { state: CodeSessionState; effects: Effect[] } {
  // Idle / errored: no in-flight turn to interrupt. Drop silently so
  // accidental calls from stale UI state don't spam the server with
  // noop interrupt frames.
  if (state.phase === "idle" || state.phase === "errored") {
    return { state, effects: [] };
  }

  // Whichever case this is, the queue is taken back first, and the frames
  // asking claude to withdraw its waiting messages go out ahead of the
  // interrupt, so claude never runs one as the turn after the stopped one.
  const withdrawn = withdrawQueue(state.queuedSends);

  // CASE A — interrupt fired before claude produced any answer-channel
  // content: no `assistant_text` delta and no `tool_use` yet
  // (`firstAssistantDeltaAt === null && firstToolUseAt === null`). The
  // dividing line between A and B is the first *answer* — thinking
  // does NOT cross it: a turn that has emitted only `thinking_text` is
  // still a clean pull-down, because thinking is not an answer and
  // there is nothing committable as an interrupted `TurnEntry`. (Phase
  // cannot express this line — `submitting → awaiting_first_token →
  // streaming` is a text-event count ladder driven identically by
  // `assistant_text` and `thinking_text`, so `phase` advances on
  // thinking alone; `firstAssistantDeltaAt` / `firstToolUseAt` are the
  // real "answer has begun" signals.) The user's intent is "pull it
  // back and re-edit" — capture the user submission into a one-shot
  // restore slot, drop the in-flight scratch so the transcript stops
  // rendering it, and return the phase to `idle` so the user can
  // resubmit immediately without waiting for the wire's
  // `turn_complete(error)` round-trip.
  //
  // Wire echo handling: increment `pendingCaseAEchoes` so the matching
  // `turn_complete(error)` is suppressed by the gate at the top of
  // `handleTurnComplete`. That gate keys on `state.activeMsgId ===
  // null` — which the reset below establishes — NOT on the echo's
  // `msg_id`, so it suppresses correctly whether the aborted cycle
  // carried no `msg_id` (the not-yet-started case, `msg_id: ""` —
  // verified via `tugcode/probe-case-a.ts`) or a real one (the
  // thinking-only case, where a `thinking_text` partial had already
  // bound `activeMsgId`). The counter (rather than a boolean) makes
  // back-to-back CASE A cancels and re-submit-before-echo races
  // correct: each abort claims its own pending suppression slot,
  // decremented in FIFO order as wire echoes arrive. Late content
  // frames hit their own phase guards and drop with phase `idle` —
  // no scratch leakage.
  // CASE A's precondition is really "claude has not started, so the turn can
  // be pulled back whole." The content flags are a PROXY for that, and a
  // compaction turn is the one place the proxy inverts: `/compact` streams no
  // answer-channel content for its entire run by design — minutes, on a full
  // context — so it satisfies every CASE A test while being the least
  // retractable turn there is. Claude Code is rewriting the session's context
  // in place; it does not reliably abort mid-run (observed: a canceled
  // compaction ran on to completion and wrote its boundary 2m39s later); and
  // the `compact_boundary` + summary it writes land AFTER the prompt record
  // that CASE A's `retract: true` truncates the JSONL at. Taking CASE A there
  // erases a turn locally — scratch dropped, wire echo suppressed, draft
  // stranded back in the composer — while the far end works on, and the
  // compaction then exists on disk and nowhere in the card until a reload
  // replays it.
  //
  // So a compaction interrupt is CASE B whatever the content flags say. The
  // turn stays open, the interrupt goes out plain (no retract), and both
  // resolutions are honest: the boundary lands on the still-open turn and
  // commits with it, or `turn_complete(error)` commits an interrupted entry.
  // Nothing is discarded locally while the far end may still be running.
  const inflightUserMessage = readInflightUserMessage(state);
  const inflightIsCompaction =
    inflightUserMessage !== null &&
    isCompactionSubmission(
      inflightUserMessage.text,
      inflightUserMessage.attachments,
    );

  if (
    !inflightIsCompaction &&
    state.firstAssistantDeltaAt === null &&
    state.firstToolUseAt === null
  ) {
    // An assistant-originated in-flight turn (a wake, or an orphan
    // continuation) has no user submission (S01), so there is nothing to
    // route into the restore slot — and its wake bracket (if any) clears.
    // A user turn keeps its stranded draft. This rides the turn's `origin`,
    // not a wake-specific flag.
    const inflightIsAssistantOrigin =
      state.pendingTurn?.origin === "assistant";
    // A suppressed turn is an internal detail — never strand its text in
    // the composer on cancel.
    const inflightSuppressed = state.pendingTurn?.suppressed === true;
    const inflightUser =
      inflightIsAssistantOrigin || inflightSuppressed
        ? null
        : inflightUserMessage;
    const restore =
      inflightUser !== null
        ? { text: inflightUser.text, atoms: inflightUser.attachments }
        : state.pendingDraftRestore;
    return {
      state: {
        ...state,
        phase: "idle",
        activeMsgId: null,
        scratch: withoutPendingTurnScratch(state),
        toolUseStartedAt: new Map(),
        pendingTurn: null,
        pendingDraftRestore: restore,
        // An assistant-origin pull-down clears the wake bracket marker —
        // the wire echo (`turn_complete(error)`) will arrive later and is
        // suppressed by `pendingCaseAEchoes` below, same as a normal CASE A
        // user pull-down. (For a non-wake orphan, `wakeTrigger` is already
        // null, so this is a no-op there.)
        wakeTrigger: inflightIsAssistantOrigin ? null : state.wakeTrigger,
        pendingCaseAEchoes: state.pendingCaseAEchoes + 1,
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        queuedSends: withdrawn.queuedSends,
        // CASE A is locally terminal — phase goes straight to idle and
        // no TurnEntry will commit (the wire echo is suppressed).
        // Reset all per-turn accumulators here so a subsequent send
        // starts fresh; do NOT set interruptInFlight (the UI never
        // sees an INTERRUPTING state for CASE A — it's instant).
        awaitingApprovalSince: null,
        awaitingApprovalAccumulatedMs: 0,
        lastStreamEventAt: null,
        maxStreamGapMs: 0,
        streamStalled: false,
        firstAssistantDeltaAt: null,
        firstToolUseAt: null,
        // Transport-downtime accumulator is bounded to the active
        // turn boundary; reset on CASE A so a transport blip during
        // an aborted submit doesn't leak into the next turn.
        transportDowntimeAccumulatedMs: 0,
        transportReconnectCount: 0,
        // `transportNonOnlineSince` is owned by the transport
        // handlers; leave it as-is so an in-progress disconnect that
        // outlasts the abort still folds into the next turn correctly.
        // `costAtSubmit` is moot on CASE A (no commit); reset for
        // cleanliness.
        costAtSubmit: null,
        interruptInFlight: false,
        // CASE A commits no TurnEntry, so there is no row to carry a
        // logout marker — clear it for cleanliness.
        pendingInterruptReason: null,
        // Per-turn interval projections: clear alongside the scalar
        // accumulators so the next turn starts with empty pause
        // history. CASE A doesn't open an interrupt segment (the UI
        // never sees an INTERRUPTING state for a no-content abort),
        // so `interruptInFlightSegmentStartedAt` is already null
        // here — written explicitly for invariant clarity.
        interruptInFlightSegmentStartedAt: null,
        awaitingApprovalIntervals: [],
        transportDowntimeIntervals: [],
        interruptInFlightIntervals: [],
      },
      effects: [
        ...withdrawn.effects,
        // A user-origin pull-down is a retraction: the row already left
        // the local transcript and the draft is back in the composer, so
        // the prompt must also leave claude's history — `retract: true`
        // has tugcode truncate the session JSONL at the prompt record and
        // silently respawn once the interrupt's echo lands. Without it
        // the SDK keeps the prompt in context (with an
        // `"[Request interrupted by user]"` marker) and a reload replays
        // it as a phantom user row. Assistant-origin (wake) and suppressed
        // turns carry no user submission to retract — they interrupt plain.
        // A compaction never reaches here at all (it takes CASE B above),
        // which is what keeps a truncation off a JSONL claude may be
        // appending a `compact_boundary` to.
        {
          kind: "send-frame",
          msg:
            inflightUser !== null
              ? { type: "interrupt", retract: true }
              : { type: "interrupt" },
        },
        // `clear-inflight` is a no-op under the per-turn-paths
        // streaming architecture (each turn writes its own
        // `turn.${turnKey}.*` paths). The in-flight pair stops
        // rendering because `pendingTurn` is now `null`; a
        // thinking-only pull-down's per-turn streaming paths are simply
        // never read again — the next turn mints a fresh `turnKey`.
        // The effect is still emitted for turn-boundary symmetry with
        // `handleTurnComplete`.
        { kind: "clear-inflight" },
      ],
    };
  }

  // CASE B — interrupt fired after claude produced at least one
  // content frame (`activeMsgId` is set, scratch may hold partial
  // text/thinking/tool-use content). The wire's eventual
  // `turn_complete(result: "error")` commits a `TurnEntry` with
  // `result: "interrupted"` carrying whatever has accumulated.
  //
  // Interrupting from `awaiting_approval` must also abandon the
  // approval prompt: the `interrupt` frame dooms the turn, but the
  // following `turn_complete(error)` is a round-trip away. Between
  // those two moments the UI would otherwise see `pendingApproval`
  // still set and `phase === "awaiting_approval"`, which reads as a
  // live prompt on a dead turn. Clear pending + restore to the pre-
  // approval phase so subscribers observe a coherent
  // "interrupted-tool-work" state until `turn_complete(error)` lands.
  const restoredPhase =
    state.phase === "awaiting_approval"
      ? state.prevPhase ?? "streaming"
      : state.phase;

  // CASE B: the wire's eventual `turn_complete(error)` commits an
  // interrupted entry. Set `interruptInFlight` so the UI can show
  // an INTERRUPTING state during the round-trip; `handleTurnComplete`
  // clears it. Open the interrupt-in-flight segment at this same
  // instant so live-derivation can pause the in-flight active clock
  // for the round-trip's duration (the segment closes at
  // `handleTurnComplete` and the closed `[start, end]` pair lands on
  // `interruptInFlightIntervals`). If we were paused on a dialog,
  // fold the in-progress awaiting interval into the accumulator so
  // the committed entry reports the full time the user waited.
  const interruptOpenedAt = Date.now();
  return {
    state: {
      ...state,
      phase: restoredPhase,
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      queuedSends: withdrawn.queuedSends,
      interruptInFlight: true,
      // Bridge the interrupt reason across the round-trip: the interrupted
      // TurnEntry is committed later at `turn_complete`, so stash it here
      // for `buildTurnEntry` to read (cleared in `handleTurnComplete`).
      pendingInterruptReason: reason ?? null,
      interruptInFlightSegmentStartedAt: interruptOpenedAt,
      ...closeAwaitingApprovalInterval(state, interruptOpenedAt),
    },
    // The deadline is armed by the store wrapper off this state's rising
    // `interruptInFlight` — see `interruptSilenceEffect`.
    effects: [...withdrawn.effects, { kind: "send-frame", msg: { type: "interrupt" } }],
  };
}

function handleConsumeDraftRestore(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotent — return the same state ref when the slot is already
  // null so the dispatch loop sees no change and skips the listener
  // notification. Callers can safely fire `consume_draft_restore` from
  // a `useLayoutEffect` keyed on `pendingDraftRestore` identity
  // without worrying about a notification storm.
  if (state.pendingDraftRestore === null) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, pendingDraftRestore: null },
    effects: [],
  };
}

function handleInsertCommandDraft(
  state: CodeSessionState,
  event: InsertCommandDraftActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: {
      ...state,
      pendingCommandInsert: {
        name: event.name,
        args: event.args,
        submit: event.submit,
      },
    },
    effects: [],
  };
}

function handleConsumeCommandInsert(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotent — ref-stable no-op when the slot is already null, so the
  // prompt entry's seeding `useLayoutEffect` can fire this without a
  // notification storm (mirrors `handleConsumeDraftRestore`).
  if (state.pendingCommandInsert === null) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, pendingCommandInsert: null },
    effects: [],
  };
}

function handleInsertJot(
  state: CodeSessionState,
  event: InsertJotActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: {
      ...state,
      pendingJotInsert: {
        text: event.text,
        atoms: event.atoms,
        at: event.at,
      },
    },
    effects: [],
  };
}

function handleConsumeJotInsert(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotent — ref-stable no-op when the slot is already null.
  if (state.pendingJotInsert === null) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, pendingJotInsert: null },
    effects: [],
  };
}

function handleInsertAtomDraft(
  state: CodeSessionState,
  event: InsertAtomDraftActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: { ...state, pendingAtomInsert: event.segment },
    effects: [],
  };
}

function handleConsumeAtomInsert(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotent — ref-stable no-op when the slot is already null.
  if (state.pendingAtomInsert === null) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, pendingAtomInsert: null },
    effects: [],
  };
}

function handleInsertFiles(
  state: CodeSessionState,
  event: InsertFilesActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: { ...state, pendingFileInsert: event.files },
    effects: [],
  };
}

function handleConsumeFileInsert(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotent — ref-stable no-op when the slot is already null.
  if (state.pendingFileInsert === null) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, pendingFileInsert: null },
    effects: [],
  };
}

/** Whether a guarded send's condition holds in the engine's own state. */
function sendConditionHolds(state: CodeSessionState, condition: SendCondition): boolean {
  switch (condition.kind) {
    case "scheduled-job": {
      const job = state.jobs.find((j) => j.jobId === condition.jobId);
      return (
        job !== undefined &&
        job.status === "scheduled" &&
        job.kind === condition.jobKind &&
        state.phase === "idle"
      );
    }
    case "goal-clearable":
      return goalIsActive(state.goal) && (state.phase === "idle" || state.phase === "errored");
  }
}

/**
 * The unified Stop / Escape: cancel the newest queued send not already being
 * withdrawn; with none, a stop that already went unanswered escalates to
 * Force Stop rather than repeating ([F04]); otherwise interrupt the turn.
 */
function handlePopInteractive(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  const newest = [...state.queuedSends].reverse().find((q) => q.withdrawing !== true);
  if (newest !== undefined) {
    return handleCancelQueuedSend(state, {
      type: "cancel_queued_send",
      turnKey: newest.turnKey,
    });
  }
  if (state.stopStalled) return handleForceStop(state);
  return handleInterrupt(state);
}

/**
 * Cancel one queued send, identified by the `turnKey` its ghost row
 * carries. A send never put on the wire is removed locally, with no frame.
 * The un-sent prompt routes back through `pendingDraftRestore`; the
 * prompt-entry seeds the editor from it iff the editor is empty (a cancel
 * never clobbers in-progress content). A no-op when the `turnKey` is no
 * longer queued — it was taken in first, racing the cancel.
 *
 * A message waiting at claude is withdrawn through claude ([B06]): the row
 * stays, marked, and claude is asked for it back. Its `command_lifecycle`
 * decides — `cancelled` takes the row out and restores the words the same
 * way, `started` seats it where claude had already taken it in.
 */
function handleCancelQueuedSend(
  state: CodeSessionState,
  event: CancelQueuedSendActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const target = state.queuedSends.find((q) => q.turnKey === event.turnKey);
  if (target === undefined || target.withdrawing === true) {
    return { state, effects: [] };
  }
  if (target.sent === true) {
    return {
      state: {
        ...state,
        queuedSends: state.queuedSends.map((q) => (q === target ? { ...q, withdrawing: true as const } : q)),
      },
      effects: [withdrawFrame(target.turnKey)],
    };
  }
  return {
    state: {
      ...state,
      queuedSends: state.queuedSends.filter(
        (q) => q.turnKey !== event.turnKey,
      ),
      pendingDraftRestore: { text: target.text, atoms: target.atoms },
    },
    effects: [],
  };
}

/**
 * Set or clear the held `/compact-then` prompt. Clearing an already clear
 * slot returns the same state, so the card's effect can dispatch it freely.
 */
function handleHeldPromptChanged(
  state: CodeSessionState,
  event: HeldPromptChangedActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (event.held === null && state.heldPrompt === null) {
    return { state, effects: [] };
  }
  return { state: { ...state, heldPrompt: event.held }, effects: [] };
}

/**
 * Offer a returned `/compact-then` prompt back to the composer, through the
 * slot an un-sent queued send's words take ({@link handleCancelQueuedSend}).
 */
function handleRestoreHeldPrompt(
  state: CodeSessionState,
  event: RestoreHeldPromptActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: { ...state, pendingDraftRestore: { text: event.text, atoms: event.atoms } },
    effects: [],
  };
}

function handleSessionInit(
  state: CodeSessionState,
  _event: SessionInitEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Tugdeck uses a single session id (`tugSessionId`, chosen by the
  // picker and known from CodeSessionStore construction) for
  // everything user-facing — history keys, picker matching, the
  // sessions record. Claude's `session_init.session_id` is verified to
  // equal `tugSessionId` by the lifecycle log on the wire side; if they
  // ever diverge it's a tugcast/tugcode bug, not something React state
  // has to mirror.
  //
  // The one state mutation: stale-mark the jobs ledger. `session_init`
  // means a fresh claude subprocess (tugcode forwards only a
  // subprocess's FIRST init; re-inits route to the wake detector), and
  // a respawned claude cannot have carried background tasks across —
  // rows still `running` are dead, and a `scheduled` wakeup will not
  // re-fire after `--resume` (an upstream harness limitation), so both
  // flip to `stopped` rather than pulsing forever.
  const jobs = markRunningJobsStopped(state.jobs, Date.now());
  if (jobs === state.jobs) {
    return { state, effects: [] };
  }
  return { state: { ...state, jobs }, effects: [] };
}

/**
 * Update the stream-gap accumulator from a live stream event landing at
 * `now`. Replay events should NOT call this — replay does not
 * correspond to wall-clock event arrival. Returns the patch to fold
 * into the next state.
 *
 * A live stream event is also the signal that any retry the banner was
 * mirroring has *recovered*: claude's SDK only resumes streaming once a
 * retried request succeeds. The per-turn clear (`handleCostUpdate` /
 * `resetPerTurnTelemetry`) fires at turn end, which leaves the banner
 * stuck for the rest of a turn that retried and then picked back up
 * mid-stream. Clearing `apiRetry` here dismisses it the instant content
 * flows again. A subsequent failure re-announces a fresh `api_retry`,
 * so this never races a still-failing turn.
 *
 * That clear is also, for free, the recovery half of the `stalled` overlay's
 * connection arm: the overlay is raised by an `api_retry` whose category is
 * `connection`, and clearing `apiRetry` here drops it the instant content
 * flows again. So both arms of the overlay — the retry announcement and
 * `streamStalled` right below — fall through this one function, and neither
 * needs a clear of its own anywhere else. Do not add one.
 */
function foldStreamEvent(
  state: CodeSessionState,
  now: number,
): {
  lastStreamEventAt: number;
  maxStreamGapMs: number;
  apiRetry: ApiRetryState | null;
  streamStalled: false;
} {
  if (state.lastStreamEventAt === null) {
    return {
      lastStreamEventAt: now,
      maxStreamGapMs: state.maxStreamGapMs,
      apiRetry: null,
      streamStalled: false,
    };
  }
  const gap = Math.max(0, now - state.lastStreamEventAt);
  return {
    lastStreamEventAt: now,
    maxStreamGapMs: gap > state.maxStreamGapMs ? gap : state.maxStreamGapMs,
    apiRetry: null,
    streamStalled: false,
  };
}

// ---------------------------------------------------------------------------
// Message-sequence handlers ([D07])
// ---------------------------------------------------------------------------

/**
 * Phases in which wire events that mint or mutate Messages are
 * accepted. Matches the previous `handleTextDelta` / `handleToolUse`
 * guard surface. `submitting` / `awaiting_first_token` / `streaming`
 * are normal live progression; `tool_work` admits text and tool
 * follow-ups within an active tool-loop iteration; `replaying` /
 * `waking` are the two bracket phases ([D01]).
 */
function isContentBearingPhase(phase: CodeSessionPhase): boolean {
  return (
    phase === "submitting" ||
    phase === "awaiting_first_token" ||
    phase === "streaming" ||
    phase === "tool_work" ||
    phase === "replaying" ||
    phase === "waking"
  );
}

/**
 * Whether the card takes a frame of this tool's call now. A question may be
 * asked, answered or closed while another dialog holds the card, and its block
 * has to be there for the question to be drawn in.
 */
function takesCallOf(phase: CodeSessionPhase, toolName: string | undefined): boolean {
  return isContentBearingPhase(phase) || (phase === "awaiting_approval" && isQuestionCall(toolName));
}

/** The name of a call the turn in flight has made, or none. */
function calledTool(state: CodeSessionState, toolUseId: string): string | undefined {
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey === undefined ? undefined : state.scratch.get(turnKey);
  const at = entry?.toolCallIndex.get(toolUseId);
  const message = at === undefined ? undefined : entry?.messages[at];
  return message?.kind === "tool_use" ? message.toolName : undefined;
}

/**
 * `content_block_start` mint — idempotent per [D07]. The reducer
 * looks up `${msg_id}:${block_index}` in the active turn's
 * `blockIndex`; if already present, no-op (the live path minted, and
 * a snapshot replay is re-emitting the same envelope). Otherwise
 * mints a Message of the given `kind`, appends to the scratch
 * `messages` array, and indexes it. For `kind: "tool_use"` also
 * indexes by `tool_use_id` so subsequent tool events resolve in O(1).
 *
 * `handleContentBlockStart` does NOT advance the phase ladder —
 * `submitting → awaiting_first_token → streaming` advances on the
 * first text/tool delta, NOT on block-open ([D07] § Phase machine).
 * Block-open is metadata; the first delta is the first user-visible
 * event.
 */
function handleContentBlockStart(
  state: CodeSessionState,
  event: ContentBlockStartEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Background-agent child opening its block. The call's identity and
  // its input arrive as two separate events (`content_block_start`
  // opens, `tool_use` fills); the fill for a job-owned child routes to
  // the job ledger in `handleToolUse`, so the open must mint there too
  // — a scratch mint here would be a second record for the same call,
  // stuck at `input: {}` forever (the bare "Bash · 0m 03s" row).
  // Ordered before the content-bearing bail: a background agent's
  // children can stream inter-turn.
  if (event.kind === "tool_use") {
    const parentId =
      typeof event.parent_tool_use_id === "string"
        ? event.parent_tool_use_id
        : undefined;
    const id = typeof event.tool_use_id === "string" ? event.tool_use_id : "";
    const name = typeof event.tool_name === "string" ? event.tool_name : "";
    if (
      parentId !== undefined &&
      id !== "" &&
      name !== "" &&
      jobExistsForParent(state.jobs, parentId)
    ) {
      const child: ToolUseMessage = {
        kind: "tool_use",
        messageKey: `agent-child-${id}`,
        // Same value the start anchor below reads — one event, one clock.
        createdAt: typeof event.timestamp === "number" ? event.timestamp : Date.now(),
        toolUseId: id,
        toolName: name,
        input: {},
        status: "pending",
        result: null,
        structuredResult: null,
        parentToolUseId: parentId,
        toolWallMs: null,
      };
      const jobs = applyJobChildToolUse(state.jobs, parentId, child);
      let toolUseStartedAt = state.toolUseStartedAt;
      if (!toolUseStartedAt.has(id)) {
        toolUseStartedAt = new Map(toolUseStartedAt);
        toolUseStartedAt.set(
          id,
          typeof event.timestamp === "number" ? event.timestamp : Date.now(),
        );
      }
      if (
        jobs === state.jobs &&
        toolUseStartedAt === state.toolUseStartedAt
      ) {
        return { state, effects: [] };
      }
      return { state: { ...state, jobs, toolUseStartedAt }, effects: [] };
    }
  }

  if (!takesCallOf(state.phase, event.kind === "tool_use" ? event.tool_name : undefined)) {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    return { state, effects: [] };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    return { state, effects: [] };
  }

  const key = blockKey(event.msg_id, event.block_index);
  if (entry.blockIndex.has(key)) {
    // Idempotent: already minted (live path beat us, or a snapshot
    // replay is re-emitting). State stays reference-identical so
    // `useSyncExternalStore` subscribers see no spurious churn.
    return { state, effects: [] };
  }

  // The entry's own time on the replay path, our clock on the live one. This
  // value becomes the Message's `createdAt`, and `createdAt` on `messages[0]`
  // is what the committed transcript sorts on — so minting `Date.now()` for a
  // replayed block dates a historical turn to the relaunch, which sorts it
  // after durable ink that genuinely followed it.
  const now = typeof event.timestamp === "number" ? event.timestamp : Date.now();
  const messageKey = wireMessageKey(event.msg_id, event.block_index);
  let message: Message;
  let toolUseId: string | undefined;
  switch (event.kind) {
    case "text":
      message = {
        kind: "assistant_text",
        messageKey,
        createdAt: now,
        text: "",
        ...(event.api_error !== undefined ? { apiError: event.api_error } : {}),
      } satisfies AssistantText;
      break;
    case "thinking":
      message = {
        kind: "assistant_thinking",
        messageKey,
        createdAt: now,
        text: "",
      } satisfies AssistantThinking;
      break;
    case "tool_use": {
      const id = typeof event.tool_use_id === "string" ? event.tool_use_id : "";
      const name = typeof event.tool_name === "string" ? event.tool_name : "";
      if (id === "" || name === "") {
        // Wire-input boundary regression — `content_block_start` for
        // tool_use missing the required id/name. Log a dev warning
        // and drop; minting a Message with empty identity would
        // orphan downstream lookups by `tool_use_id`.
        devLog.warn(
          "code-session-store",
          "content_block_start tool_use missing id/name",
          { msgId: event.msg_id, blockIndex: event.block_index },
        );
        return { state, effects: [] };
      }
      toolUseId = id;
      // A foreground subagent child (no job for its parent) mints into
      // scratch like any call, but carries `parentToolUseId` from the
      // open so it nests under its Agent block immediately rather than
      // waiting for the input-fill `tool_use` to stamp it.
      const mintParentId =
        typeof event.parent_tool_use_id === "string"
          ? event.parent_tool_use_id
          : undefined;
      message = {
        kind: "tool_use",
        messageKey,
        createdAt: now,
        toolUseId: id,
        toolName: name,
        input: {},
        status: "pending",
        result: null,
        structuredResult: null,
        ...(mintParentId !== undefined
          ? { parentToolUseId: mintParentId }
          : {}),
        toolWallMs: null,
      } satisfies ToolUseMessage;
      break;
    }
    default: {
      const _exhaustive: never = event;
      void _exhaustive;
      return { state, effects: [] };
    }
  }

  const arrayIdx = entry.messages.length;
  const nextMessages: Message[] = [...entry.messages, message];
  const nextBlockIndex = new Map(entry.blockIndex);
  nextBlockIndex.set(key, arrayIdx);
  const nextToolCallIndex = new Map(entry.toolCallIndex);
  if (toolUseId !== undefined) {
    nextToolCallIndex.set(toolUseId, arrayIdx);
  }
  const nextEntry: ScratchEntry = {
    ...entry,
    messages: nextMessages,
    blockIndex: nextBlockIndex,
    toolCallIndex: nextToolCallIndex,
  };

  // Capture the tool wall-clock anchor on the mint (the wire's open
  // event), not the input-fill `tool_use` event — the open is the
  // moment the user-visible block appears.
  let toolUseStartedAt = state.toolUseStartedAt;
  if (toolUseId !== undefined && !state.toolUseStartedAt.has(toolUseId)) {
    // Capture the call's start anchor. Live turns have no `timestamp` on
    // the wire event, so the wall-clock `now` is the anchor. Replay frames
    // carry the original JSONL entry time (`event.timestamp`, epoch ms) —
    // use it so `handleToolResult` recovers the real recorded wall time
    // (`tool_result.timestamp − tool_use.timestamp`) rather than a
    // meaningless replay-instant delta.
    toolUseStartedAt = new Map(state.toolUseStartedAt);
    toolUseStartedAt.set(
      toolUseId,
      typeof event.timestamp === "number" ? event.timestamp : now,
    );
  }

  return {
    state: {
      ...state,
      scratch: withScratchEntry(state.scratch, turnKey, nextEntry),
      activeMsgId: event.msg_id,
      toolUseStartedAt,
    },
    effects: [],
  };
}

/**
 * `assistant_text` / `thinking_text` delta — mutate the Message minted
 * by the matching `content_block_start`. The `(msg_id, block_index)`
 * coordinate is the wire's correlation key and resolves to the
 * Message via `scratch[turnKey].blockIndex`. Each delta shallow-clones
 * the affected Message + the messages-array slot per [D07] mutation
 * discipline; other Messages stay reference-identical.
 *
 * Defensive: if no `content_block_start` ever opened this block (a
 * tugcode regression, or a wire-shape change), the delta defensively
 * mints the Message in place — losing the createdAt anchor but
 * preserving the text. A dev-log warning surfaces the irregularity
 * without breaking the user's session.
 */
function handleTextDelta(
  state: CodeSessionState,
  event: AssistantTextEvent | ThinkingTextEvent,
  kind: "assistant_text" | "assistant_thinking",
): { state: CodeSessionState; effects: Effect[] } {
  if (!isContentBearingPhase(state.phase)) {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    return { state, effects: [] };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    return { state, effects: [] };
  }

  const msgId = event.msg_id;
  const text = event.text ?? "";
  const key = blockKey(msgId, event.block_index);

  // Resolve the Message via blockIndex. If absent (no prior
  // `content_block_start` for this coordinate), defensively mint —
  // surfaces a wire-shape regression in dev-log but preserves the
  // text in the user-visible substrate.
  let arrayIdx = entry.blockIndex.get(key);
  let nextMessages: Message[];
  let nextBlockIndex = entry.blockIndex;
  let messageKey: string;
  if (arrayIdx === undefined) {
    devLog.warn(
      "code-session-store",
      `${kind} delta without matching content_block_start; defensive mint`,
      { msgId, blockIndex: event.block_index },
    );
    messageKey = wireMessageKey(msgId, event.block_index);
    const minted: Message =
      kind === "assistant_text"
        ? {
            kind: "assistant_text",
            messageKey,
            createdAt: Date.now(),
            text,
          }
        : {
            kind: "assistant_thinking",
            messageKey,
            createdAt: Date.now(),
            text,
          };
    arrayIdx = entry.messages.length;
    nextMessages = [...entry.messages, minted];
    nextBlockIndex = new Map(entry.blockIndex);
    nextBlockIndex.set(key, arrayIdx);
  } else {
    const existing = entry.messages[arrayIdx];
    if (existing.kind !== kind) {
      // The minted Message's kind disagrees with this delta — a
      // tugcode bug (the wire shouldn't emit text deltas under a
      // tool_use block, etc.). Drop with a dev-log warning rather
      // than mutating across kinds.
      devLog.warn(
        "code-session-store",
        `${kind} delta into Message of kind ${existing.kind}; dropping`,
        { msgId, blockIndex: event.block_index },
      );
      return { state, effects: [] };
    }
    messageKey = existing.messageKey;
    const buffer = event.is_partial ? existing.text + text : text;
    const mutated: Message =
      existing.kind === "assistant_text"
        ? { ...existing, text: buffer }
        : {
            kind: "assistant_thinking",
            messageKey: existing.messageKey,
            createdAt: existing.createdAt,
            text: buffer,
          };
    nextMessages = entry.messages.slice();
    nextMessages[arrayIdx] = mutated;
  }

  const nextEntry: ScratchEntry = {
    ...entry,
    messages: nextMessages,
    blockIndex: nextBlockIndex,
  };

  // Phase transitions only fire on live turns. While replaying, the
  // bracket pair owns phase entry/exit — text accumulates into the
  // Message but does not flip phase. (Replay always synthesizes
  // is_partial: false, so the live submitting → awaiting_first_token
  // → streaming sequence has no analogue.) Wake bracket-phase stays
  // `waking` for the same reason.
  let nextPhase: CodeSessionPhase;
  if (state.phase === "submitting") {
    nextPhase = "awaiting_first_token";
  } else if (state.phase === "awaiting_first_token") {
    nextPhase = "streaming";
  } else {
    nextPhase = state.phase;
  }

  // Telemetry: only fold for live turns. Replay events are
  // synthesized from JSONL and do not correspond to wall-clock
  // arrivals. The first `assistant_text` of a live turn captures
  // `firstAssistantDeltaAt` for the TTFT readout; thinking deltas do
  // NOT count for TTFT (TTFT is "time-to-first-assistant-output").
  const now = Date.now();
  const isReplay = state.phase === "replaying";
  const streamFold = isReplay ? {} : foldStreamEvent(state, now);
  // A live stream event is the path proving itself, which is the release a
  // held prompt gets without the monitor's help ([P10]). Replay proves
  // nothing about the network — it is JSONL off the local disk.
  const heldRelease = isReplay
    ? {}
    : { queuedSends: releaseHeldSends(state.queuedSends) };
  const firstAssistantDeltaAt =
    !isReplay && kind === "assistant_text" && state.firstAssistantDeltaAt === null
      ? now
      : state.firstAssistantDeltaAt;

  // Per-Message PropertyStore path ([D07] § Streaming substrate). The
  // `text` channel carries the rendered buffer for both text and
  // thinking Messages; `TugMarkdownBlock` subscribes to the resulting
  // `turn.${turnKey}.message.${messageKey}.text` path and writes the
  // DOM imperatively per delta ([L22]). Per-Message paths survive
  // the inflight → committed transition ([L26]) because `messageKey`
  // is stable from mint through commit.
  const mutatedText = (nextMessages[arrayIdx] as AssistantText | AssistantThinking).text;
  const effects: Effect[] = [
    {
      kind: "write-inflight",
      turnKey,
      messageKey,
      channel: "text",
      value: mutatedText,
    },
  ];
  // Content arrived, so the stall clock starts again from here. Emitted
  // beside the fold at all four of its call sites; the fold is what clears
  // the flag, this is what re-arms the timer behind it.
  if (!isReplay) effects.push(streamStallEffect(nextPhase));

  return {
    state: {
      ...state,
      phase: nextPhase,
      activeMsgId: msgId,
      scratch: withScratchEntry(state.scratch, turnKey, nextEntry),
      ...streamFold,
      ...heldRelease,
      firstAssistantDeltaAt,
    },
    effects,
  };
}

// ---------------------------------------------------------------------------
// Tool call lifecycle ([D07])
// ---------------------------------------------------------------------------

/**
 * `tool_use` input-fill / continuation. The minted `ToolUseMessage`
 * lives in scratch from the prior `content_block_start { kind:
 * "tool_use" }`; this event mutates `input` once the wire's
 * `input_json_delta` accumulator finalizes the payload.
 *
 * Two continuation paths are tolerated:
 *  - **Normal**: `content_block_start` (mint, `input: {}`) → `tool_use`
 *    (input fill, populates `input`).
 *  - **Re-emit**: a second `tool_use` for the same `tool_use_id` —
 *    same `tool_name`, possibly empty `input` continuation. The
 *    handler overwrites `input` only when the incoming payload is
 *    non-empty so an empty-object continuation doesn't clobber a
 *    previously-filled payload.
 *
 * Defensive: if the mint never landed (`toolCallIndex` miss), the
 * handler defensively mints a `ToolUseMessage` in place — losing
 * the createdAt anchor but preserving the call. A dev-log warning
 * surfaces the irregularity.
 */
function handleToolUse(
  state: CodeSessionState,
  event: ToolUseEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const incomingParentId =
    typeof event.parent_tool_use_id === "string"
      ? event.parent_tool_use_id
      : undefined;

  // Background-agent child. Its parent Agent's turn already committed
  // (a backgrounded agent runs *after* the launching turn ends), so the
  // child arrives inter-turn and can't attach to a turn. Route it onto the
  // job ledger — the inter-turn carrier the Agent block already reads via
  // `useJobForToolUse` — where it renders the same broken-out block a
  // resume reconstructs, live. Only a background agent has a job; a
  // foreground agent's streamed children have no job and fall through to
  // normal turn attachment below. Ordered before the content-bearing bail
  // precisely because inter-turn phase is not content-bearing.
  //
  // The live turn's scratch record wins over the job route: when a
  // `content_block_start` already minted this call into the turn (the
  // job landed between the open and this fill), the input must land on
  // that mint — a second record on the ledger would leave the rendered
  // one bare (`input: {}`) and forever pending.
  const scratchTurnKey = isContentBearingPhase(state.phase)
    ? state.pendingTurn?.turnKey
    : undefined;
  const scratchEntry =
    scratchTurnKey !== undefined
      ? state.scratch.get(scratchTurnKey)
      : undefined;
  const mintedInScratch =
    scratchEntry?.toolCallIndex.has(event.tool_use_id) === true;
  if (
    !mintedInScratch &&
    incomingParentId !== undefined &&
    jobExistsForParent(state.jobs, incomingParentId)
  ) {
    const child: ToolUseMessage = {
      kind: "tool_use",
      messageKey: `agent-child-${event.tool_use_id}`,
      // Same value the start anchor below reads — one event, one clock.
      createdAt: typeof event.timestamp === "number" ? event.timestamp : Date.now(),
      toolUseId: event.tool_use_id,
      toolName: event.tool_name,
      input: (event.input ?? {}) as Record<string, unknown>,
      status: "pending",
      result: null,
      structuredResult: null,
      parentToolUseId: incomingParentId,
      toolWallMs: null,
    };
    const jobs = applyJobChildToolUse(state.jobs, incomingParentId, child);
    // Start anchor for the child's wall time — the tail-fed path has no
    // `content_block_start`, so this fill is the open. Tail-synthesized
    // frames carry the original JSONL time; live frames anchor at now.
    let toolUseStartedAt = state.toolUseStartedAt;
    if (!toolUseStartedAt.has(event.tool_use_id)) {
      toolUseStartedAt = new Map(toolUseStartedAt);
      toolUseStartedAt.set(
        event.tool_use_id,
        typeof event.timestamp === "number" ? event.timestamp : Date.now(),
      );
    }
    if (jobs === state.jobs && toolUseStartedAt === state.toolUseStartedAt) {
      return { state, effects: [] };
    }
    return { state: { ...state, jobs, toolUseStartedAt }, effects: [] };
  }

  if (!takesCallOf(state.phase, event.tool_name)) {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    return { state, effects: [] };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    return { state, effects: [] };
  }

  const toolUseId = event.tool_use_id;
  const toolName = event.tool_name;
  const incomingInput = (event.input ?? {}) as Record<string, unknown>;

  let arrayIdx = entry.toolCallIndex.get(toolUseId);
  let nextMessages: Message[];
  let nextToolCallIndex = entry.toolCallIndex;
  let defensiveStartCapture: number | null = null;
  if (arrayIdx === undefined) {
    // Defensive mint — no prior `content_block_start`. Logged so a
    // tugcode wire-shape regression surfaces in the dev-log rather
    // than silently orphaning the call's lookup.
    devLog.warn(
      "code-session-store",
      "tool_use without matching content_block_start; defensive mint",
      { toolUseId, toolName },
    );
    const messageKey =
      typeof event.msg_id === "string"
        ? `${event.msg_id}-tu-${toolUseId}`
        : `defensive-${toolUseId}`;
    const now = Date.now();
    const minted: ToolUseMessage = {
      kind: "tool_use",
      messageKey,
      createdAt: now,
      toolUseId,
      toolName,
      input: incomingInput,
      status: "pending",
      result: null,
      structuredResult: null,
      parentToolUseId: incomingParentId,
      toolWallMs: null,
    };
    arrayIdx = entry.messages.length;
    nextMessages = [...entry.messages, minted];
    nextToolCallIndex = new Map(entry.toolCallIndex);
    nextToolCallIndex.set(toolUseId, arrayIdx);
    // The defensive mint must also capture the start anchor so
    // `handleToolResult` can compute `toolWallMs`. The normal mint
    // path in `handleContentBlockStart` does this; the defensive
    // path mirrors it. This is also the path replayed tool calls take
    // (tugcode emits `tool_use` directly, with no `content_block_start`),
    // so prefer the frame's original JSONL time when present.
    if (!state.toolUseStartedAt.has(toolUseId)) {
      defensiveStartCapture =
        typeof event.timestamp === "number" ? event.timestamp : now;
    }
  } else {
    const existing = entry.messages[arrayIdx];
    if (existing.kind !== "tool_use") {
      devLog.warn(
        "code-session-store",
        `tool_use into Message of kind ${existing.kind}; dropping`,
        { toolUseId },
      );
      return { state, effects: [] };
    }
    // Continuation — Claude streams `tool_use` twice for a logical
    // call (first with `input: {}`, then with the filled-in input).
    // Only `input` is gated so an empty-object continuation doesn't
    // clobber a previously-filled payload. `parentToolUseId` is
    // sticky once set; the mint's `toolName` is authoritative
    // (continuations may omit it).
    const nextInput =
      Object.keys(incomingInput).length > 0 ? incomingInput : existing.input;
    const mutated: ToolUseMessage = {
      ...existing,
      input: nextInput,
      parentToolUseId: existing.parentToolUseId ?? incomingParentId,
    };
    nextMessages = entry.messages.slice();
    nextMessages[arrayIdx] = mutated;
  }

  const now = Date.now();
  const nextEntry: ScratchEntry = {
    ...entry,
    messages: nextMessages,
    toolCallIndex: nextToolCallIndex,
    ...(state.phase === "replaying"
      ? {}
      : foldCallInput(entry, toolUseId, Object.keys(incomingInput).length > 0, now)),
  };

  // Phase transition is live-only: a `tool_use` flips `streaming` /
  // `submitting` / `awaiting_first_token` to `tool_work`; replay and
  // wake keep their bracket phase (the bracket pair owns phase
  // entry/exit), and an open dialog keeps its hold until it is answered.
  const isReplaying = state.phase === "replaying";
  const isWaking = state.phase === "waking";
  const keepsPhase = isReplaying || isWaking || state.phase === "awaiting_approval";

  // Telemetry: skip for replay (synthesized from JSONL, no wall-clock
  // arrival). Wake is live (real wall-clock event arrival from claude),
  // so fold and capture TTFTC just like a normal turn. Continuations
  // of the same tool_use_id still count for the stream-gap fold but
  // do NOT advance `firstToolUseAt` past the first call.
  const streamFold = isReplaying ? {} : foldStreamEvent(state, now);
  // The path proved itself — release any hold, as at the other stream sites.
  const heldRelease = isReplaying
    ? {}
    : { queuedSends: releaseHeldSends(state.queuedSends) };
  const firstToolUseAt =
    !isReplaying && state.firstToolUseAt === null
      ? now
      : state.firstToolUseAt;
  let toolUseStartedAt = state.toolUseStartedAt;
  if (defensiveStartCapture !== null) {
    toolUseStartedAt = new Map(toolUseStartedAt);
    toolUseStartedAt.set(toolUseId, defensiveStartCapture);
  }

  return {
    state: {
      ...state,
      phase: keepsPhase ? state.phase : "tool_work",
      activeMsgId: event.msg_id ?? state.activeMsgId,
      scratch: withScratchEntry(state.scratch, turnKey, nextEntry),
      toolUseStartedAt,
      ...streamFold,
      ...heldRelease,
      firstToolUseAt,
    },
    // Beside the fold, as at the other three call sites.
    effects: isReplaying
      ? []
      : [streamStallEffect(keepsPhase ? state.phase : "tool_work")],
  };
}

/**
 * What a live `tool_use` says of its call's input. A streamed call sends one
 * with an empty input as it opens, and another when the input is complete;
 * so an empty one completes only a call already opened, which is a call that
 * takes no input.
 */
function foldCallInput(
  entry: ScratchEntry,
  toolUseId: string,
  filled: boolean,
  now: number,
): Pick<ScratchEntry, "inputProgress" | "inputLandedAt"> {
  const { inputProgress, inputLandedAt } = entry;
  if (inputLandedAt[toolUseId] !== undefined) return { inputProgress, inputLandedAt };
  if (!filled && inputProgress[toolUseId] === undefined) {
    return { inputProgress: { ...inputProgress, [toolUseId]: {} }, inputLandedAt };
  }
  const { [toolUseId]: _written, ...writing } = inputProgress;
  return { inputProgress: writing, inputLandedAt: { ...inputLandedAt, [toolUseId]: now } };
}

/**
 * `tool_input_progress` — keep the file a call being written is about, for a
 * call this turn holds and whose input has not arrived. It touches no
 * Message. It is the model heard from, so it feeds the stall clock: a long
 * input is minutes with no other event.
 */
function handleToolInputProgress(
  state: CodeSessionState,
  event: ToolInputProgressEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined || state.phase === "replaying") return { state, effects: [] };
  const entry = state.scratch.get(turnKey);
  if (entry === undefined || !entry.toolCallIndex.has(event.tool_use_id)) return { state, effects: [] };
  if (entry.inputLandedAt[event.tool_use_id] !== undefined) return { state, effects: [] };
  const progress: CallInputProgress = event.file_path === null ? {} : { path: event.file_path };
  return {
    state: {
      ...state,
      scratch: withScratchEntry(state.scratch, turnKey, {
        ...entry,
        inputProgress: { ...entry.inputProgress, [event.tool_use_id]: progress },
      }),
      ...foldStreamEvent(state, Date.now()),
      queuedSends: releaseHeldSends(state.queuedSends),
    },
    effects: [streamStallEffect(state.phase)],
  };
}

function handleToolResult(
  state: CodeSessionState,
  event: ToolResultEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Background-agent child result. Routed to the job that owns the child
  // (its parent turn already committed; the child tool_use landed on the
  // job in `handleToolUse`). Ordered before the phase bail because these
  // arrive inter-turn. Wall time pairs the start anchor captured at the
  // child's open with this result, same as the scratch path below.
  if (jobIdForChild(state.jobs, event.tool_use_id) !== undefined) {
    const startedAt = state.toolUseStartedAt.get(event.tool_use_id);
    const resultAt =
      typeof event.timestamp === "number" ? event.timestamp : Date.now();
    const jobs = applyJobChildResult(state.jobs, event.tool_use_id, {
      result: event.output ?? null,
      status: event.is_error === true ? "error" : "done",
      ...(typeof startedAt === "number"
        ? { toolWallMs: Math.max(0, resultAt - startedAt) }
        : {}),
    });
    let toolUseStartedAt = state.toolUseStartedAt;
    if (toolUseStartedAt.has(event.tool_use_id)) {
      toolUseStartedAt = new Map(toolUseStartedAt);
      toolUseStartedAt.delete(event.tool_use_id);
    }
    if (jobs === state.jobs && toolUseStartedAt === state.toolUseStartedAt) {
      return { state, effects: [] };
    }
    return { state: { ...state, jobs, toolUseStartedAt }, effects: [] };
  }

  // A question whose call has its result is over, whether or not the user
  // answered it here, so its dialog comes down and the next one is shown.
  const settled = openQuestions(state).find((q) => q.tool_use_id === event.tool_use_id);
  if (settled !== undefined) state = withoutQuestion(state, settled.request_id);
  const called = calledTool(state, event.tool_use_id);
  if (called === undefined) {
    // A question may be answered after the turn that asked it was committed.
    const amended = amendQuestionCall(state, event.tool_use_id, {
      status: event.is_error === true ? "error" : "done",
      result: event.output ?? null,
    });
    if (amended !== null) return amended;
  }

  // tool_result is accepted in `tool_work`, `replaying`, and `waking` —
  // pairing with a prior `tool_use` that minted the Message during
  // this same bracketed turn. A question's is taken whatever the turn is
  // doing: under an open dialog, or in work that went on past it.
  if (
    state.phase !== "tool_work" &&
    state.phase !== "replaying" &&
    state.phase !== "waking" &&
    !isQuestionCall(called)
  ) {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    return { state, effects: [] };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    return { state, effects: [] };
  }

  const toolUseId = event.tool_use_id;
  const arrayIdx = entry.toolCallIndex.get(toolUseId);
  if (arrayIdx === undefined) {
    devLog.warn("code-session-store", `tool_result for unknown tool_use_id: ${toolUseId}`);
    return { state, effects: [] };
  }
  const existing = entry.messages[arrayIdx];
  if (existing.kind !== "tool_use") {
    devLog.warn("code-session-store", `tool_result indexed Message of kind ${existing.kind}; dropping`);
    return { state, effects: [] };
  }

  const isReplaying = state.phase === "replaying";
  const isWaking = state.phase === "waking";
  const now = Date.now();
  const startedAt = state.toolUseStartedAt.get(toolUseId);
  // Wall time = result anchor − start anchor. Live frames omit
  // `event.timestamp`, so the pair is (Date.now(), Date.now()-at-mint);
  // replay frames carry the original JSONL times, so the same subtraction
  // recovers the recorded duration. Either way the start anchor must be
  // known — a call whose `tool_use` we never saw keeps its prior value.
  const resultAt =
    typeof event.timestamp === "number" ? event.timestamp : now;
  const toolWallMs =
    typeof startedAt === "number"
      ? Math.max(0, resultAt - startedAt)
      : existing.toolWallMs;

  const mutated: ToolUseMessage = {
    ...existing,
    status: event.is_error === true ? "error" : "done",
    result: event.output ?? null,
    toolWallMs,
  };
  const nextMessages = entry.messages.slice();
  nextMessages[arrayIdx] = mutated;

  // A live tool_result is a stream event, so a hold on the network releases
  // here. Nothing is sent from here: a message posted during the turn went to
  // claude at Return, and claude's own `command_lifecycle started` seats it
  // where it was taken in ([B07]).
  const queuedSends = !isReplaying && !isWaking
    ? releaseHeldSends(state.queuedSends)
    : state.queuedSends;

  // The path resolver's third door ([B12]). A live `Write` / `Edit`, or a
  // shell result carrying a `TUG-FILE-RECEIPT`, is this session's own word
  // that a file is now on disk — and the annotator has very likely already
  // probed that path, earlier in this same turn, before the write, and is
  // holding a `missing` it will trust for a minute. Live only: a replayed
  // result is a claim about a moment that has passed, and confirming a
  // since-deleted path from one would manufacture a link.
  //
  // **Replay is the whole of the exclusion, so the test is `isReplaying`
  // rather than `isLive`.** A wake turn is a present turn — a backgrounded
  // command finished and the model is working again — so a `Write` inside one
  // is as live a write as any, and gating it out left the case this door was
  // built for uncovered wherever a turn began that way. Which is often: an
  // arc stage that backgrounds a build and writes a document when it returns
  // is exactly the shape.
  const confirmEffects: Effect[] = [];
  if (!isReplaying) {
    const written = writtenPaths(
      mutated.toolName,
      mutated.input,
      mutated.result,
      mutated.status === "error",
    );
    if (written.length > 0) {
      confirmEffects.push({ kind: "confirm-written-paths", paths: written });
    }
  }

  const nextEntry: ScratchEntry = { ...entry, messages: nextMessages };

  let toolUseStartedAt = state.toolUseStartedAt;
  if (toolUseStartedAt.has(toolUseId)) {
    toolUseStartedAt = new Map(toolUseStartedAt);
    toolUseStartedAt.delete(toolUseId);
  }

  const nextScratch = withScratchEntry(state.scratch, turnKey, nextEntry);
  // Phase transition: tool_result drives `tool_work → streaming` once
  // every tool_use Message in the turn is terminal. Replay and wake
  // keep their bracket phase, and an open dialog its hold.
  const nextPhase: CodeSessionPhase =
    state.phase === "tool_work" && allToolsTerminal(nextEntry, callsWorkedPast(state))
      ? "streaming"
      : state.phase;

  const streamFold = isReplaying ? {} : foldStreamEvent(state, now);

  // Jobs ledger — two folds, both suppressed during replay. Replay
  // re-delivers tool events but never the task lifecycle frames, so a
  // replayed launch insert would sit at `running` forever; after a
  // reload the ledger deliberately starts empty.
  let jobs = state.jobs;
  if (!isReplaying && mutated.status === "done") {
    const input =
      typeof mutated.input === "object" && mutated.input !== null
        ? (mutated.input as Record<string, unknown>)
        : null;
    // The tool_result ECHO is the authoritative background-launch
    // discriminant. At claude 2.1.197 an async Agent launch no longer
    // carries `input.run_in_background` (input is just
    // description/prompt/subagent_type) — the signal moved to the RESULT
    // (`isAsync` / "Async agent launched successfully" + an `agentId`
    // that equals the task frames' `task_id`, so progress/terminal
    // frames correctly update this row). A background Bash / Monitor
    // likewise announces itself in its result.
    // `parseBackgroundLaunchResult` matches exactly those three echoes
    // and nothing else, so a foreground tool never trips it — the result
    // is the reliable gate `input.run_in_background` no longer is. (The
    // `task_started` frame is the other insert path via
    // `handleTaskStarted`; `insertJob` composes the two idempotently.)
    const echo = parseBackgroundLaunchResult(mutated.result);
    if (echo !== undefined) {
      const launchDescription =
        typeof input?.description === "string" ? input.description : "";
      jobs = insertJob(jobs, {
        jobId: echo.jobId,
        source: "claude",
        kind: echo.kind,
        toolUseId: mutated.toolUseId,
        description: launchDescription,
        ...(echo.outputFile !== undefined
          ? { outputFile: echo.outputFile }
          : {}),
        status: "running",
        startedAtMs: now,
        endedAtMs: null,
      });
    } else if (mutated.toolName.toLowerCase() === "bash") {
      // The move: a foreground Bash call that outlived its `timeout`
      // was moved to the background rather than killed, and its result
      // says so (the second gate, beside `isJobLaunch` — a moved call
      // was never *launched* as a job, so the input cannot tell). The
      // row is keyed by the task id the sentence names, which is the id
      // its `task_updated` and wake carry, and it starts at the call's
      // own open, since the command has been running since then. This is
      // the move's only edge: the `task_started` that precedes it on the
      // wire is sent for every foreground call that runs a few seconds,
      // moved or not, so `handleTaskStarted` opens nothing for it.
      const moved = parseMovedCallResult(mutated.result);
      if (moved !== undefined) {
        jobs = insertJob(jobs, {
          jobId: moved.jobId,
          source: "claude",
          kind: "bash",
          toolUseId: mutated.toolUseId,
          description:
            typeof input?.description === "string" ? input.description : "",
          outputFile: moved.outputFile,
          status: "running",
          startedAtMs: typeof startedAt === "number" ? startedAt : now,
          endedAtMs: null,
        });
      }
    } else if (mutated.toolName.toLowerCase() === "taskstop") {
      // Defensive fold: the wire also confirms a stop via
      // `task_updated{killed}`, but folding the TaskStop call keeps
      // the row honest if that frame is ever missed. First terminal
      // flip wins, so the double-delivery is harmless.
      const stoppedId =
        typeof input?.task_id === "string"
          ? input.task_id
          : typeof input?.shell_id === "string"
            ? input.shell_id
            : undefined;
      if (stoppedId !== undefined) {
        jobs = applyJobFlip(jobs, stoppedId, "stopped", now);
      }
    } else {
      // Scheduled-work registration — the harness-owned timers
      // (`ScheduleWakeup` / `CronCreate`) emit no `task_started` frame,
      // so the scheduling tool call is the only insert path. The fired
      // wake carries no `task_id`, so a row is reconciled by time
      // (`flipEarliestElapsedScheduled` / `reapElapsedScheduled`), not
      // by id. `CronDelete` removes the matching cron row.
      const toolName = mutated.toolName.toLowerCase();
      if (toolName === "schedulewakeup") {
        const wakeInput = narrowScheduleWakeupInput(input);
        if (wakeInput !== undefined) {
          jobs = insertJob(
            jobs,
            scheduledRowFromWakeup(mutated.toolUseId, wakeInput, now),
          );
        }
      } else if (toolName === "croncreate") {
        const cronInput = narrowCronCreateInput(input);
        if (cronInput !== undefined) {
          jobs = insertJob(
            jobs,
            scheduledRowFromCron(
              mutated.toolUseId,
              cronInput,
              mutated.result,
              now,
            ),
          );
        }
      } else if (toolName === "crondelete") {
        const delInput = narrowCronDeleteInput(input);
        if (delInput !== undefined) {
          jobs = stopScheduledRow(jobs, delInput.cronId, now);
        }
      } else if (toolName === "remotetrigger") {
        // claude.ai routines: `create` registers a scheduled remote row;
        // `update` re-labels the matching row; `run` / `list` / `get`
        // track no local state (fire-and-forget or read-only).
        const rtInput = narrowRemoteTriggerToolInput(input);
        if (rtInput !== undefined) {
          if (rtInput.action === "create") {
            jobs = insertJob(
              jobs,
              scheduledRowFromRemoteTrigger(
                mutated.toolUseId,
                rtInput,
                mutated.result,
                now,
              ),
            );
          } else if (rtInput.action === "update") {
            const rowId =
              parseRemoteTriggerCreateId(mutated.result) ?? rtInput.triggerId;
            if (rowId !== undefined) {
              const labels = remoteTriggerLabels(rtInput);
              jobs = relabelScheduledRow(
                jobs,
                rowId,
                labels.description,
                labels.scheduleLabel,
              );
            }
          }
        }
      }
    }
    // Any landed tool result is a clock reading: reap scheduled rows
    // whose fire is long past with no wake, so a mis-targeted or
    // never-arriving timer cannot linger un-clearable.
    jobs = reapElapsedScheduled(jobs, now);
  }

  return {
    state: {
      ...state,
      phase: nextPhase,
      scratch: nextScratch,
      toolUseStartedAt,
      jobs,
      queuedSends,
      ...streamFold,
    },
    // Beside the fold, as at the other three call sites.
    effects: isReplaying
      ? confirmEffects
      : [...confirmEffects, streamStallEffect(nextPhase)],
  };
}

/**
 * Whether a `structured_result` is the async-launch echo of a
 * backgrounded `Agent` (`{ isAsync: true }` / `{ status: "async_launched" }`)
 * or the restart echo of a `SendMessage` that restarted one
 * (`{ resumedAgentId }` with no `content`), rather than a real composed
 * answer. Used so the echo can't stand in for the tailer's composed result
 * on the job: it stays on the call that carried it. A replayed run's
 * composed answer also names `resumedAgentId`, and carries `content`.
 */
function isAsyncLaunchEcho(structured: unknown): boolean {
  if (structured === null || typeof structured !== "object") return false;
  const s = structured as Record<string, unknown>;
  return (
    s.isAsync === true ||
    s.status === "async_launched" ||
    (typeof s.resumedAgentId === "string" && !Array.isArray(s.content))
  );
}

function handleToolUseStructured(
  state: CodeSessionState,
  event: ToolUseStructuredEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Background-agent structured result, routed to the job (inter-turn):
  //  - a child call's structured result (e.g. a nested Read's file body)
  //    folds onto that child in the job's `childCalls`;
  //  - the AGENT's own composed structured result (final answer + stats,
  //    keyed by the launching call's `tool_use_id`) folds onto the job.
  //    The async-launch echo also arrives as a `tool_use_structured` for
  //    the same id, but it carries no content — its `isAsync`/
  //    `async_launched` shape is ignored here so it can't overwrite the
  //    composed answer; the tailer's real result lands via the else-branch.
  if (jobIdForChild(state.jobs, event.tool_use_id) !== undefined) {
    const jobs = applyJobChildResult(state.jobs, event.tool_use_id, {
      structuredResult: event.structured_result ?? null,
    });
    return jobs === state.jobs
      ? { state, effects: [] }
      : { state: { ...state, jobs }, effects: [] };
  }
  if (
    jobExistsForParent(state.jobs, event.tool_use_id) &&
    !isAsyncLaunchEcho(event.structured_result)
  ) {
    const jobs = applyJobAgentStructured(
      state.jobs,
      event.tool_use_id,
      event.structured_result ?? null,
    );
    return jobs === state.jobs
      ? { state, effects: [] }
      : { state: { ...state, jobs }, effects: [] };
  }
  if (calledTool(state, event.tool_use_id) === undefined) {
    const amended = amendQuestionCall(state, event.tool_use_id, {
      structuredResult: event.structured_result ?? null,
    });
    if (amended !== null) return amended;
  }

  // Accept in the same phases that admit the paired `tool_use` and
  // `tool_result` events. `replaying` is critical: the JSONL replay
  // path emits `tool_use_structured` from the entry-level
  // `toolUseResult` (see `tugcode/src/replay.ts`); a guard that
  // excluded `replaying` would silently drop those events, leaving
  // resumed Read tool calls with `structuredResult: null` and the
  // wrapper rendering an empty body. `waking` is admitted for the
  // same reason — a wake's structured tool result must populate the
  // pending call's `structuredResult`.
  if (
    state.phase !== "tool_work" &&
    state.phase !== "streaming" &&
    state.phase !== "replaying" &&
    state.phase !== "waking" &&
    !(state.phase === "awaiting_approval" && takesCallOf(state.phase, calledTool(state, event.tool_use_id)))
  ) {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    return { state, effects: [] };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    return { state, effects: [] };
  }

  const toolUseId = event.tool_use_id;
  const arrayIdx = entry.toolCallIndex.get(toolUseId);
  if (arrayIdx === undefined) {
    devLog.warn("code-session-store", `tool_use_structured for unknown tool_use_id: ${toolUseId}`);
    return { state, effects: [] };
  }
  const existing = entry.messages[arrayIdx];
  if (existing.kind !== "tool_use") {
    devLog.warn("code-session-store", `tool_use_structured indexed Message of kind ${existing.kind}; dropping`);
    return { state, effects: [] };
  }

  const mutated: ToolUseMessage = {
    ...existing,
    structuredResult: event.structured_result ?? null,
  };
  const nextMessages = entry.messages.slice();
  nextMessages[arrayIdx] = mutated;
  const nextEntry: ScratchEntry = { ...entry, messages: nextMessages };

  const isReplaying = state.phase === "replaying";
  const streamFold = isReplaying ? {} : foldStreamEvent(state, Date.now());
  // The path proved itself — release any hold, as at the other stream sites.
  const heldRelease = isReplaying
    ? {}
    : { queuedSends: releaseHeldSends(state.queuedSends) };

  return {
    state: {
      ...state,
      scratch: withScratchEntry(state.scratch, turnKey, nextEntry),
      ...streamFold,
      ...heldRelease,
    },
    // Beside the fold, as at the other three call sites. The phase is
    // untouched here, so the re-arm reads the one the card is already in.
    effects: isReplaying ? [] : [streamStallEffect(state.phase)],
  };
}

/**
 * Close any open per-turn pause segments (awaiting-approval +
 * interrupt-in-flight) and produce the resulting interval-array
 * updates. Called by every turn-boundary callsite (`handleTurnComplete`,
 * transport-lost commit) so the just-ended turn's intervals projection
 * is complete before the post-state lands.
 *
 * Note the asymmetry with transport-downtime: a transport-downtime
 * segment that's still open at turn boundary (the transport-lost
 * commit case) is deliberately NOT closed here — the disconnect
 * outlives the turn and the segment continues into the next
 * idle/errored window. `handleTransportSettled` is the sole closer of
 * transport segments. (At the next `handleSend`, `transportDowntimeIntervals`
 * is reset to `[]` along with the rest of the per-turn array
 * projections; an open `transportNonOnlineSince` remains the
 * transport handler's concern.)
 */
function closeTurnPauseSegments(
  state: CodeSessionState,
  end: number,
): {
  awaitingApprovalIntervals: ReadonlyArray<readonly [number, number]>;
  interruptInFlightIntervals: ReadonlyArray<readonly [number, number]>;
  interruptInFlightSegmentStartedAt: null;
} {
  const awaitingApprovalIntervals =
    state.awaitingApprovalSince === null
      ? state.awaitingApprovalIntervals
      : [
          ...state.awaitingApprovalIntervals,
          [state.awaitingApprovalSince, end] as const,
        ];
  const interruptInFlightIntervals =
    state.interruptInFlightSegmentStartedAt === null
      ? state.interruptInFlightIntervals
      : [
          ...state.interruptInFlightIntervals,
          [state.interruptInFlightSegmentStartedAt, end] as const,
        ];
  return {
    awaitingApprovalIntervals,
    interruptInFlightIntervals,
    interruptInFlightSegmentStartedAt: null,
  };
}

/**
 * Per-turn reset slice — fields cleared at every turn boundary
 * (`turn_complete` success/error, `turn_complete` interrupted,
 * mid-turn transport-lost). The active-turn axis (phase, scratch,
 * pendingTurn, etc.) is reset separately at each call site because
 * the queue-flush path needs to populate the next turn's slots
 * synchronously.
 *
 * The per-turn interval arrays (`awaitingApprovalIntervals` /
 * `transportDowntimeIntervals` / `interruptInFlightIntervals`) are
 * deliberately NOT reset here — the closed-intervals projection
 * from the just-ended turn persists through the brief idle gap so
 * the dev-panel inspector and any debug-time consumer can see the
 * full pause history. The arrays reset at the next `handleSend`
 * (start of the next turn). Open segments are closed by
 * {@link closeTurnPauseSegments} at the same callsite that spreads
 * this reset.
 */
function resetPerTurnTelemetry(): Pick<
  CodeSessionState,
  | "awaitingApprovalSince"
  | "awaitingApprovalAccumulatedMs"
  | "transportDowntimeAccumulatedMs"
  | "transportReconnectCount"
  | "lastStreamEventAt"
  | "maxStreamGapMs"
  | "firstAssistantDeltaAt"
  | "firstToolUseAt"
  | "costAtSubmit"
  | "interruptInFlight"
  | "pendingInterruptReason"
  | "stopStalled"
  | "streamStalled"
  | "apiRetry"
  | "refusalFallback"
  | "outputTruncated"
  | "compacting"
> {
  return {
    awaitingApprovalSince: null,
    awaitingApprovalAccumulatedMs: 0,
    transportDowntimeAccumulatedMs: 0,
    transportReconnectCount: 0,
    lastStreamEventAt: null,
    maxStreamGapMs: 0,
    firstAssistantDeltaAt: null,
    firstToolUseAt: null,
    costAtSubmit: null,
    interruptInFlight: false,
    // Cleared with `interruptInFlight`: the interrupted turn has committed
    // (buildTurnEntry read the reason off the pre-reset state), so the
    // bridge closes for the next turn.
    pendingInterruptReason: null,
    // The turn ended, so whether its stop was ever answered is no longer
    // a live question. Force Stop has nothing left to offer.
    stopStalled: false,
    // Same reading, one axis over: a turn that has ended is not a turn
    // waiting on anything. The timer behind this is cancelled by
    // `streamStallCancelEffect` at the same transition.
    streamStalled: false,
    // A retry banner is per-turn-transient: the turn it was retrying has
    // ended, so the announcement is stale. Cleared on every turn_complete
    // path (each spreads this) and at wake start.
    apiRetry: null,
    // Per-turn one-shot: cleared at the boundary so the next turn's refusal
    // (even on the same models) re-notifies via a fresh null → set.
    refusalFallback: null,
    // Per-turn one-shot: cleared at the boundary so the next truncated turn
    // re-notifies via a fresh false → true.
    outputTruncated: false,
    compacting: false,
  };
}

/**
 * Build a `record-telemetry` effect for a freshly-committed live
 * `TurnEntry`. The effect carries the telemetry block in the wire
 * shape the supervisor's `record_turn_telemetry` CONTROL handler
 * expects; the store wrapper looks up `tug_session_id` and dispatches
 * the frame.
 *
 * Returns `undefined` when the persistence shouldn't run — the
 * caller's branch on `event.telemetry !== undefined` (replay path)
 * is the precondition; this helper just packages the payload.
 */
function buildRecordTelemetryEffect(
  entry: TurnEntry,
  sessionInitTokens: number | null,
): Effect {
  // `sessionInitTokens` is session-level — it is not on `TurnEntry`,
  // so the caller passes the reducer's captured value. Persisting it
  // on every turn's telemetry row lets a resumed session restore it
  // from the first replayed `turn_complete`.
  const telemetry: TurnTelemetry = {
    cost: entry.cost,
    wallClockMs: entry.wallClockMs,
    awaitingApprovalMs: entry.awaitingApprovalMs,
    transportDowntimeMs: entry.transportDowntimeMs,
    activeMs: entry.activeMs,
    ttftMs: entry.ttftMs,
    ttftcMs: entry.ttftcMs,
    reconnectCount: entry.reconnectCount,
    maxStreamGapMs: entry.maxStreamGapMs,
    sessionInitTokens,
    // Persist the terminal reason so a future resume recovers it
    // instead of re-deriving (the re-derivation can't tell an
    // interrupted turn from an errored one — [replay-2]).
    turnEndReason: entry.turnEndReason,
  };
  return {
    kind: "record-telemetry",
    msgId: entry.msgId,
    telemetry,
    endedAt: entry.endedAt,
  };
}

/**
 * Read `submitAt` from a turn's opening `user_message` Message (if
 * any). Wake turns carry no `user_message`, so the fallback path
 * uses the `pendingTurn.submitAt` recorded at `handleWakeStarted`.
 */
function submitAtFor(
  state: CodeSessionState,
  endedAt: number,
): number {
  const pending = state.pendingTurn;
  if (pending !== null) return pending.submitAt;
  return endedAt;
}

function buildTurnEntry(
  state: CodeSessionState,
  msgId: string,
  reason: TurnEndReason,
  endedAt: number,
  inlineTelemetry: TurnTelemetry | undefined,
): TurnEntry {
  const turnKey = state.pendingTurn?.turnKey ?? `msg-${msgId}`;
  const entry = state.scratch.get(turnKey);
  const messages: ReadonlyArray<Message> =
    entry !== undefined ? entry.messages.slice() : [];
  const submitAt = submitAtFor(state, endedAt);
  // Live path derives the telemetry block from reducer state at this
  // moment; replay path receives it inlined on the wire event. The
  // merge picks the authoritative source — see telemetry.ts /
  // `mergeTurnTelemetry` for the contract.
  const derivedTelemetry = deriveTurnTelemetry(state, submitAt, endedAt);
  const telemetry = mergeTurnTelemetry(inlineTelemetry, derivedTelemetry);
  // Compaction turn: the summarization turn's own `cost_update` reports the
  // pre-compaction context it read (or nothing), so the window-walk would carry
  // the stale peak forward until the next turn. The honest post-compaction
  // window rides `entry.compactionPostTotal` (`sessionInit + post_tokens`) and
  // is copied onto the committed entry below, where `deriveContextWindows`
  // reads it as `window(N)` — the cost stays the real, zero-usage `TurnCost` so
  // the value never masquerades as usage ([P01]).
  const cost: TurnCost = telemetry.cost;
  // The terminal reason is recovered from the persisted telemetry
  // block on the replay path — `mergeTurnTelemetry` adopted the inline
  // block wholesale, so `telemetry.turnEndReason` is the value the
  // live reducer classified during the original turn. The live path
  // carries no inline block, so the freshly-passed `reason` stands.
  // Without this, a replayed interrupted turn (wire `result: "error"`,
  // no live `interruptInFlight`) mis-commits as `error` ([replay-2]).
  const effectiveReason: TurnEndReason = telemetry.turnEndReason ?? reason;
  // Origin is the opener's stated attribution ([P01], S01) — never inferred
  // from `messages[0]`. `pendingTurn` is set on every real commit; the
  // `assistant` default covers only the degenerate no-pending fallback
  // (`msg-${msgId}` turnKey), where asserting no user row is the safe,
  // honest choice.
  const origin: TurnOrigin = state.pendingTurn?.origin ?? "assistant";
  return {
    msgId,
    turnKey,
    origin,
    // The `/rewind` anchor captured during the turn ([#step-7-1]); `undefined`
    // for turns whose anchor never arrived (older sessions, wake turns).
    ...(state.pendingTurn?.promptUuid !== undefined
      ? { promptUuid: state.pendingTurn.promptUuid }
      : {}),
    messages,
    result: effectiveReason === "complete" ? "success" : "interrupted",
    // App-flow sidecar: a turn stopped by logout or by the setup wizard
    // carries the flow's `interruptReason` so its end-state names it rather
    // than reading a bare "Interrupted". Only on a live interrupt (the replay
    // path leaves
    // `pendingInterruptReason` null, so JSONL never revives the marker).
    ...(effectiveReason === "interrupted" && state.pendingInterruptReason !== null
      ? { interruptReason: state.pendingInterruptReason }
      : {}),
    endedAt,
    wallClockMs: telemetry.wallClockMs,
    awaitingApprovalMs: telemetry.awaitingApprovalMs,
    transportDowntimeMs: telemetry.transportDowntimeMs,
    activeMs: telemetry.activeMs,
    ttftMs: telemetry.ttftMs,
    ttftcMs: telemetry.ttftcMs,
    reconnectCount: telemetry.reconnectCount,
    maxStreamGapMs: telemetry.maxStreamGapMs,
    turnEndReason: effectiveReason,
    cost,
    // Honest post-compaction window ([P01]) — copied from the scratch when
    // this turn compacted mid-turn; consumed by `deriveContextWindows` as
    // `window(N)`, never folded into `cost`.
    ...(typeof entry?.compactionPostTotal === "number"
      ? { compactionPostTotal: entry.compactionPostTotal }
      : {}),
    ...(entry?.compacted === true ? { compacted: true as const } : {}),
  };
}

/**
 * The entry a turn commits as, given the turn it continues ([B03]). A
 * follow-on reopened the turn the card had just committed, so its commit is
 * the whole exchange again: the reopened turn's key, attribution and
 * `/rewind` anchor, the messages the scratch already carries in full, and the
 * two segments' telemetry taken together — the span from the first submit to
 * this end, the active and paused time and the money summed, the first
 * segment's time to first token. The tokens are not summed: a `TurnCost`'s
 * are its last request's, which holds the whole context, so the exchange ends
 * on the follow-on's, or on the first segment's when the follow-on measured
 * none. `own` is returned as it is for any other
 * turn. The ledger's per-turn telemetry row is still written from `own`,
 * because a reload replays the two segments as the turns claude recorded.
 */
function foldContinuation(pending: PendingTurn | null, own: TurnEntry): TurnEntry {
  const prior = pending?.continues;
  if (prior === undefined) return own;
  const firstSubmitAt = prior.endedAt - prior.wallClockMs;
  const compactionPostTotal = own.compactionPostTotal ?? prior.compactionPostTotal;
  const measured = turnWindowTokens(own.cost) !== 0 ? own.cost : prior.cost;
  return {
    ...own,
    turnKey: prior.turnKey,
    origin: prior.origin,
    ...(prior.promptUuid !== undefined ? { promptUuid: prior.promptUuid } : {}),
    wallClockMs: Math.max(own.wallClockMs, own.endedAt - firstSubmitAt),
    awaitingApprovalMs: prior.awaitingApprovalMs + own.awaitingApprovalMs,
    transportDowntimeMs: prior.transportDowntimeMs + own.transportDowntimeMs,
    activeMs: prior.activeMs + own.activeMs,
    ttftMs: prior.ttftMs ?? own.ttftMs,
    ttftcMs: prior.ttftcMs ?? own.ttftcMs,
    reconnectCount: prior.reconnectCount + own.reconnectCount,
    maxStreamGapMs: Math.max(prior.maxStreamGapMs, own.maxStreamGapMs),
    cost: {
      ...measured,
      totalCostUsd: prior.cost.totalCostUsd + own.cost.totalCostUsd,
    },
    ...(compactionPostTotal !== undefined ? { compactionPostTotal } : {}),
    ...(own.compacted === true || prior.compacted === true ? { compacted: true as const } : {}),
  };
}

/**
 * Flush the head of `queuedSends` into a new `submitting` turn at a
 * turn-boundary commit. Shared by every terminal branch that settles a
 * turn while a queued send is waiting — the normal `turn_complete`
 * success collapse AND the `waking` branch (a wake settling with a
 * pending user message is a turn boundary too, so the queue drains here
 * rather than stranding at idle with no later trigger). Mirrors
 * `handleSend`'s per-turn telemetry reset so the flushed turn measures
 * its deltas from this point; the just-ended turn's closed pause
 * segments are discarded (the new turn's intervals start empty).
 * `priorEffects` are the just-ended turn's commit effects
 * (append-transcript / clear-inflight / telemetry); the flush's
 * `send-frame` is appended after them. `extraState` carries any
 * per-branch overrides (e.g. the wake branch clears `wakeTrigger`).
 */
function flushQueuedHeadResult(
  state: CodeSessionState,
  scratch: ReadonlyMap<string, ScratchEntry>,
  committedMsgIds: Set<string>,
  sessionInitTokens: number | null,
  priorEffects: Effect[],
  extraState: Partial<CodeSessionState>,
): { state: CodeSessionState; effects: Effect[] } {
  const [next, ...rest] = state.queuedSends;
  const flushedSubmitAt = Date.now();
  // Mint the flushed turn's `UserMessage` directly from the queued
  // entry's already-synthesized substrate — no re-synthesis at flush
  // time. Bytes-store entries minted at the original queueing `send`
  // stayed live across the queue gap (the bytes-store is per-card-mount).
  // The Message carries the QUEUE-time stamp — the moment the user hit
  // submit — while `pendingTurn.submitAt` below stays at dispatch time
  // (telemetry measures the turn, not the wait). Stamping the Message at
  // flush would re-date the row forward past any shell exchange run while
  // it sat queued, permanently seating that exchange above a message the
  // user submitted first ([D111]).
  const flushedUserMessage: UserMessage = {
    kind: "user_message",
    messageKey: userMessageKey(next.turnKey),
    createdAt: next.queuedAt,
    text: next.text,
    attachments: next.atoms,
    origin: next.origin,
    submitAt: next.queuedAt,
    submissionId: next.turnKey,
  };
  return {
    state: {
      ...state,
      phase: "submitting",
      activeMsgId: null,
      scratch: withScratchEntry(
        scratch,
        next.turnKey,
        newScratchEntry(next.turnKey, [flushedUserMessage]),
      ),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: {
        turnKey: next.turnKey,
        submitAt: flushedSubmitAt,
        origin: "user",
        // The flush sends it under its `turnKey` (below).
        turnId: next.turnKey,
      },
      queuedSends: rest,
      lastError: null,
      committedMsgIds,
      sessionInitTokens,
      // Queue-flush IS the next `handleSend` for telemetry purposes, so
      // apply the same per-turn reset. The closed-segment push from the
      // just-ended turn is discarded — the new turn's intervals start
      // empty.
      ...resetPerTurnTelemetry(),
      awaitingApprovalIntervals: [],
      transportDowntimeIntervals: [],
      interruptInFlightIntervals: [],
      interruptInFlightSegmentStartedAt: null,
      costAtSubmit: state.lastCost,
      ...extraState,
    },
    effects: [
      ...priorEffects,
      {
        kind: "send-frame",
        msg: {
          type: "user_message",
          // The queued entry carries the wire content blocks built at
          // queue time by `buildWirePayload`. We pass them through
          // verbatim — the reducer never re-reads the bytes-store.
          content: next.content,
          submission_id: next.turnKey,
          submitted_at: next.queuedAt,
        },
      },
    ],
  };
}

function handleTurnComplete(
  state: CodeSessionState,
  event: TurnCompleteEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // CASE A wire-echo suppression gate. When the user cancelled a
  // turn while `phase === "submitting"`, the wire eventually echoes
  // a `turn_complete(result: "error")` for the aborted cycle
  // (verified via `tugcode/probe-case-a.ts`; its msg_id is the turn's
  // synthesized `t-<seq>` opener id — claude never revealed a message
  // id before the abort). Suppress it so no phantom transcript entry
  // lands.
  //
  // The triple-clause gate is what makes this correct under all
  // observed user-action races:
  //
  //   - `pendingCaseAEchoes > 0` — at least one aborted cycle is
  //     awaiting its echo. The counter is incremented per CASE A
  //     interrupt (in `handleInterrupt`) and decremented here in
  //     FIFO order, so back-to-back cancels each consume their own
  //     suppression slot.
  //   - `state.activeMsgId === null` — no live turn has bound a
  //     `msg_id` yet. Wire FIFO ordering (verified via
  //     `tugcode/probe-case-a-race.ts`) means an aborted cycle's
  //     `turn_complete(error)` always arrives before any content
  //     frame of a subsequent cycle, so this clause distinguishes
  //     "aborted cycle echo" from "live turn errored mid-stream"
  //     (which would have set `activeMsgId` via a prior content
  //     delta) AND from "live turn errored without ever producing
  //     content" (which falls through this gate when the counter is
  //     zero).
  //   - `event.result === "error"` — defensive; the aborted cycle
  //     never completes successfully on the wire.
  //
  // Counter is reset to 0 on `transport_close` (any stranded echoes
  // are lost with the dead wire) so a stale aborted-cycle suppression
  // can't carry across a reconnect and falsely consume a future live
  // turn's pre-content error.
  if (
    state.pendingCaseAEchoes > 0 &&
    state.activeMsgId === null &&
    event.result === "error"
  ) {
    return {
      state: {
        ...state,
        pendingCaseAEchoes: state.pendingCaseAEchoes - 1,
      },
      effects: [],
    };
  }

  // Guard `activeMsgId === null`. Three sub-cases:
  //
  //   1. Phase is `idle` — stray live `turn_complete` arrived between
  //      turns. No turn to commit. Drop.
  //
  //   2. `pendingTurn === null` — no turn open. A `turn_complete`
  //      here is either a translator regression (orphan synthesis
  //      without an opener) or a wire-side stray. Drop with a warn so
  //      a real regression is visible without breaking the session.
  //
  //   3. `pendingTurn !== null` — the no-content interrupt fallback
  //      ([D13] / [D14] / `#spec-reducer-state` rule 2). The
  //      translator's orphan-synthesis `turn_complete` arrived with a
  //      synthesized opener id (today: `orphan-<n>` from
  //      `flushPendingOrphan`; under [D13] / Step 5.6: `u-<n>` /
  //      `w-<n>` from the `openTurnMsgId` tracker) because transport
  //      loss hit before any first-content event could set
  //      `activeMsgId` to claude's real `msg_id`. Commit `pendingTurn`
  //      as an interrupted-before-response turn. `pendingTurn.turnKey`
  //      drives the scratch lookup (see `buildTurnEntry`); the
  //      committed `messages` is `[user_message]` for user-side
  //      openers, `[]` for wake openers. The synthesized id enters
  //      `committedMsgIds` only here, not via `add_user_message`
  //      (which carries no `msg_id` per [D15]).
  //
  // The `replaying` phase is the common case for sub-case 3. The
  // `waking` phase could in principle reach sub-case 3 if a live wake
  // interrupted before any assistant content arrived; today's wire
  // does not exercise this path (live `turn_complete` on a wake
  // always follows at least a `message_start`), but the same commit
  // path serves it correctly if the wire shape ever changes.
  if (state.activeMsgId === null) {
    if (state.phase === "idle") {
      return { state, effects: [] };
    }
    if (state.pendingTurn === null) {
      devLog.warn(
        "code-session-store",
        "dropping turn_complete with no pendingTurn or activeMsgId",
        { eventMsgId: event.msg_id, phase: state.phase },
      );
      return { state, effects: [] };
    }
    // Sub-case 3 fall-through: pendingTurn-based commit via the
    // existing path below. `buildTurnEntry` uses
    // `state.pendingTurn.turnKey` to look up scratch — `msgId` is
    // recorded onto the TurnEntry for diagnostics but does not gate
    // the lookup.
  }

  const msgId = event.msg_id ?? state.activeMsgId ?? "";

  // Dedupe by msg_id. A `turn_complete` whose id is already in
  // `committedMsgIds` is a no-op — defense-in-depth against a
  // supervisor that re-emits a turn (e.g. replay overlapping live).
  // Logged at debug level so a real regression is observable without
  // spamming the console on every legitimate redundant event.
  //
  // Belt-and-suspenders: a duplicate `turn_complete` is also a signal
  // that an upstream emitter opened a phantom cycle for an already-
  // committed msg_id — the prior `add_user_message` (if any) wrote
  // junk to `pendingTurn` and any preceding content frames wrote to
  // scratch. If we early-return here without clearing that pending
  // state, `replay_complete`'s "in-flight cycle survived the bracket"
  // branch (chain-link 13) sees `pendingTurn !== null` and transitions
  // phase to `streaming` after replay closes — leaving the card stuck
  // with `canInterrupt=true` and a Stop button that can't reach the
  // wire. Clear the stale pending state so duplicate turn_complete
  // events are inert beyond the no-op transcript commit.
  // An empty msg_id is NOT an identity — it was the shared key every
  // no-content turn (`/compact`, `/model`, any local-echo command) used
  // to carry before tugcode stamped opener-id fallbacks, and deduping on
  // it swallowed the second such turn's commit: scratch dropped (the
  // `/compact` row vanished until a reload replayed it) and phase left
  // stranded in-flight ("Waiting" forever). Dedupe only real identities.
  //
  // One repeat is not a duplicate: a catch-up's late answer carrying whole a
  // turn the deadline committed from its held tail. The answer's copy is the
  // authority for the msg-id, and replaces the tail where it stands.
  const answering = state.catchUp.stage === "open" ? state.catchUp.answering : null;
  const replacesHeldTail =
    msgId !== "" && state.phase === "replaying" && answering !== null && answering.heldTurns.includes(msgId);
  if (msgId !== "" && state.committedMsgIds.has(msgId) && !replacesHeldTail) {
    devLog.warn(
      "code-session-store",
      "dropping duplicate turn_complete",
      { msgId },
    );
    return {
      state: {
        ...state,
        // A phantom cycle can have advanced the live phase ladder (e.g.
        // its stdout echo streamed a text delta) — dropping the commit
        // must not strand an in-flight phase with no turn behind it.
        // Replay/wake brackets own their own exits; leave them alone.
        phase:
          state.phase === "replaying" || state.phase === "waking"
            ? state.phase
            : "idle",
        pendingTurn: null,
        activeMsgId: state.activeMsgId === msgId ? null : state.activeMsgId,
        scratch: withoutPendingTurnScratch(state),
      },
      effects: [],
    };
  }

  const isSuccess = event.result === "success";
  // Choose the terminal reason for this completion:
  //  - `result: "interrupted"` is an explicit cut-off terminal —
  //    tugcode's replay translator emits it for orphan-interrupted
  //    submissions and for a dangling cold-resume turn ([replay-1]).
  //    Honored directly so a replayed interrupted turn is not
  //    mislabelled `error` (the replay path has no `interruptInFlight`).
  //  - a wire-side `turn_complete(error)` that landed because the user
  //    pressed Stop (CASE B) maps to `"interrupted"` via the live
  //    `interruptInFlight` signal set by `handleInterrupt`.
  //  - otherwise an error-result completion is a genuine `"error"`.
  const turnEndReason: TurnEndReason = isSuccess
    ? "complete"
    : event.result === "interrupted"
      ? "interrupted"
      : state.interruptInFlight
        ? "interrupted"
        : "error";
  // Pass `event.telemetry` straight through: when the supervisor
  // attached a persisted telemetry block (replay path), buildTurnEntry
  // adopts it via `mergeTurnTelemetry`; when it's undefined (live
  // path), buildTurnEntry derives the block from reducer state.
  // A replayed turn ends when the card saw it end, which the ledger holds, so
  // a prompt pressed right at the end falls on the same side of it as it did
  // live. A turn with no row there ends at its last JSONL entry's time;
  // without either, `endedAt` would re-stamp on every session restore.
  const endedAt = event.telemetry?.endedAt ?? event.timestamp ?? Date.now();
  const ownEntry: TurnEntry = buildTurnEntry(
    state,
    msgId,
    turnEndReason,
    endedAt,
    event.telemetry,
  );
  // A follow-on commits the whole exchange it continues ([B03]); the
  // ledger's telemetry row stays the follow-on's own, since a reload
  // replays the two as claude recorded them.
  const entry = foldContinuation(state.pendingTurn, ownEntry);
  // Restore `sessionInitTokens` on the resume path: the live capture
  // (`handleStreamingUsage` / `handleCostUpdate`) never ran for a
  // replayed session, so the value rides in on the first replayed
  // `turn_complete`'s inlined telemetry. Keep an already-captured
  // value; otherwise adopt the inlined one.
  const sessionInitTokens =
    state.sessionInitTokens ?? event.telemetry?.sessionInitTokens ?? null;
  // Close any open per-turn pause segments (awaiting-approval +
  // interrupt-in-flight) into their interval-array projections. The
  // committed `TurnEntry` above already folds the scalar
  // accumulators; this is the parallel projection for live-derivation
  // consumers (see `deriveInflightActiveMs` in telemetry.ts). The
  // transport-downtime segment is owned by the transport handlers
  // and deliberately not closed here.
  const closedPauseSegments = closeTurnPauseSegments(state, endedAt);

  const scratch = withoutPendingTurnScratch(state);
  const committedMsgIds = new Set(state.committedMsgIds);
  // Never record "" as a committed identity (see the dedupe gate above):
  // one legacy no-content commit would poison the set and swallow every
  // later no-content turn.
  if (msgId !== "") {
    committedMsgIds.add(msgId);
  }

  // While replaying, turn_complete commits a transcript entry but
  // stays in `replaying` — the bracket's terminal `replay_complete`
  // is what returns the phase to `idle`. Skip the queued-send flush
  // (replay produces no queued sends) and the `clear-inflight` effect
  // (replay never wrote to the in-flight streaming document).
  if (state.phase === "replaying") {
    return {
      state: {
        ...state,
        // phase stays `replaying`
        activeMsgId: null,
        scratch,
        toolUseStartedAt: new Map(),
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        pendingTurn: null,
        committedMsgIds,
        sessionInitTokens,
        ...resetPerTurnTelemetry(),
        ...closedPauseSegments,
        ...(replacesHeldTail ? { catchUp: withoutHeldTurn(state.catchUp, msgId) } : {}),
      },
      // A load-previous bracket stages its turns for a front-commit at
      // `replay_complete`; a normal bracket appends newest-at-the-end. A
      // suppressed turn (a canceled `/compact`'s throwaway summarization
      // turn, replayed from JSONL) is dropped — it must never commit.
      effects:
        state.pendingTurn?.suppressed === true
          ? []
          : [
              {
                kind: "append-transcript",
                entry,
                ...(state.replayPrependActive ? { prepend: true } : {}),
                ...(replacesHeldTail ? { replaces: true } : {}),
                // A turn the answer carries that the card never saw goes
                // ahead of the earliest tail held for the ask it answers; a
                // tail held for another ask keeps its place.
                ...(!replacesHeldTail && answering !== null && answering.heldTurns.length > 0
                  ? { before: answering.heldTurns[0] }
                  : {}),
              },
            ],
    };
  }

  // The wake bracket closes here — `turn_complete` is the implicit
  // close (no separate `wake_complete` frame, by design at [D01]).
  // Mirrors the normal `streaming → idle` commit path with two
  // additions: clears `wakeTrigger`, and the committed entry's
  // `messages` carries no `user_message` Message — that absence IS
  // the substrate's wake discriminator under [D07] (consumers that
  // need to gate on user-row presence inline-check
  // `turn.messages[0]?.kind === "user_message"`).
  if (state.phase === "waking") {
    // Wake-close commit effects — identical to the normal branch below.
    // Wakes are live turns, so per-turn telemetry is persisted the same
    // way.
    const wakeCommitEffects: Effect[] = [
      { kind: "append-transcript", entry },
      { kind: "clear-inflight" },
      ...(event.telemetry === undefined
        ? [buildRecordTelemetryEffect(ownEntry, sessionInitTokens)]
        : []),
    ];
    // A wake settling with a queued send is a turn boundary too: drain
    // the queue here (same single-tick collapse as the success branch),
    // otherwise the message strands at idle with no later trigger to
    // flush it — nothing drives the "gets its own turn" the old comment
    // assumed. `wakeTrigger` is cleared as the wake closes.
    if (state.queuedSends.length > 0 && !waitsOnClaude(state) && !sessionIsGone(state)) {
      // A turn that ended is a proving event for a held prompt ([P10]): the
      // wire carried a turn to completion, so whatever the hold was raised
      // for has passed. Release before the flush, so the head this drains is
      // the released one.
      return flushQueuedHeadResult(
        withHeldReleased(state),
        scratch,
        committedMsgIds,
        sessionInitTokens,
        wakeCommitEffects,
        { wakeTrigger: null, lastLiveCommit: entry },
      );
    }
    return {
      state: {
        ...state,
        phase: "idle",
        activeMsgId: null,
        scratch,
        toolUseStartedAt: new Map(),
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        pendingTurn: null,
        wakeTrigger: null,
        lastLiveCommit: entry,
        // A wake does not touch `lastError` — the user did not submit
        // anything, so a wake-success does not "clear" a prior error
        // cue that still applies to the user's most recent action. The
        // normal commit branch below clears on success because a
        // successful user turn is the recovery signal; a wake is not.
        committedMsgIds,
        sessionInitTokens,
        ...resetPerTurnTelemetry(),
        ...closedPauseSegments,
      },
      effects: wakeCommitEffects,
    };
  }

  // Single-tick collapse: a queued send on a successful turn flushes
  // in the same dispatch as the commit, so observers see the final
  // phase as `submitting`, not a transient `idle`. Persist the per-turn
  // telemetry block via the supervisor's SessionLedger so the next
  // resume can inline it onto the replayed `turn_complete`. Live path
  // only — the replaying branch above returns before reaching here, and
  // inlined event.telemetry on a non-replay event would be an upstream
  // bug (the wire shape's replay-only contract is enforced by tugcast's
  // supervisor; defensively, only persist when there was no inline
  // source).
  if (isSuccess && state.queuedSends.length > 0 && !waitsOnClaude(state) && !sessionIsGone(state)) {
    const successCommitEffects: Effect[] = [
      { kind: "append-transcript", entry },
      { kind: "clear-inflight" },
      ...(event.telemetry === undefined
        ? [buildRecordTelemetryEffect(ownEntry, sessionInitTokens)]
        : []),
    ];
    // Released for the same reason the wake branch releases: the turn
    // reached its end over the wire, which is the proof a hold was waiting
    // for.
    return flushQueuedHeadResult(
      withHeldReleased(state),
      scratch,
      committedMsgIds,
      sessionInitTokens,
      successCommitEffects,
      { lastLiveCommit: state.pendingTurn?.suppressed === true ? state.lastLiveCommit : entry },
    );
  }

  // [P07] — the exhausted-retries route. A turn that ends with claude's SDK
  // out of retries, having produced nothing but the user's own message, is a
  // submission that never reached the model. The words go back to the
  // composer through `pendingDraftRestore` — the same slot a CASE A cancel
  // uses — and emphatically NOT back onto the held queue.
  //
  // There is no re-send path here and there must not be one: the prompt is
  // already in claude's session JSONL, so a re-send writes a second user
  // record and the next `--resume` replays both, a duplicate turn visible
  // forever. The committed entry stands in the transcript as the interrupted
  // attempt it was, and the person who can see what happened is one keystroke
  // from sending it again.
  const exhaustedRestore =
    state.apiRetry !== null &&
    state.apiRetry.attempt >= state.apiRetry.maxRetries &&
    state.pendingTurn?.suppressed !== true &&
    entry.messages.length === 1 &&
    entry.messages[0].kind === "user_message"
      ? {
          text: entry.messages[0].text,
          atoms: entry.messages[0].attachments,
        }
      : null;

  return {
    state: {
      ...state,
      phase: "idle",
      activeMsgId: null,
      scratch,
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: null,
      pendingDraftRestore: exhaustedRestore ?? state.pendingDraftRestore,
      // Error-path queue clear: if a turn errored out without a
      // preceding `interrupt()`, any enqueued follow-ups are dropped.
      // Interrupt-driven paths already cleared the queue. A message already
      // at claude stays: claude still holds it, and runs it next.
      queuedSends: isSuccess ? state.queuedSends : state.queuedSends.filter((s) => s.sent === true),
      // A successful turn clears any lingering `lastError` from an
      // earlier errored-phase recovery.
      lastError: isSuccess ? null : state.lastError,
      committedMsgIds,
      lastLiveCommit: state.pendingTurn?.suppressed === true ? state.lastLiveCommit : entry,
      ...resetPerTurnTelemetry(),
      ...closedPauseSegments,
    },
    effects: [
      // A suppressed turn (the `/compact` seed) ran on claude but never
      // enters the transcript — drop the append and its telemetry. The
      // in-flight document is still cleared.
      ...(state.pendingTurn?.suppressed === true
        ? []
        : [{ kind: "append-transcript" as const, entry }]),
      { kind: "clear-inflight" },
      // Persist per-turn telemetry via the supervisor's SessionLedger
      // on the live path. See note above in the queue-flush branch.
      ...(state.pendingTurn?.suppressed !== true && event.telemetry === undefined
        ? [buildRecordTelemetryEffect(ownEntry, sessionInitTokens)]
        : []),
    ],
  };
}

/**
 * tugcode's sentinel for "the turn streamed nothing before it was cut". It is
 * not model output and must never enter the transcript as assistant text — a
 * cancelled turn that produced nothing commits empty, which is the honest
 * record of what happened. A real turn whose entire output was this exact
 * string loses one line, which is the cheaper of the two mistakes.
 */
const CANCEL_NO_PARTIAL_SENTINEL = "User interrupted";

/**
 * `turn_cancelled` — the clean cancel receipt. tugcode writes it wherever a
 * turn ends with `ActiveTurn.interrupted` set: the escalation ladder that
 * force-terminates a wedged claude after `INTERRUPT_ACK_GRACE_MS`, the drain's
 * EOF path, and `stop_all_work`. Until this handler existed the deck dropped
 * the frame at the `KNOWN_CODE_OUTPUT_TYPES` guard, and the only clearer of
 * `interruptInFlight` was `turn_complete` — so a stop that escalated left the
 * card reading "Interrupting" with no frame able to end it.
 *
 * The commit is `handleTurnComplete`'s interrupted commit, reached by a
 * different frame: same `buildTurnEntry`, same `closeTurnPauseSegments` so
 * `deriveInflightActiveMs` stays correct, same `resetPerTurnTelemetry` spread
 * that clears `interruptInFlight` / `pendingInterruptReason` / `apiRetry`.
 */
function handleTurnCancelled(
  state: CodeSessionState,
  event: TurnCancelledEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotence guard, in `handleReplayComplete`'s style: a cancel with no
  // turn behind it has nothing to commit. It reaches us when the ladder raced
  // a `turn_complete` that already settled the turn, or when the frame lands
  // after a transport-lost commit. tugcode's replay translator emits
  // `turn_complete(result: "interrupted")` rather than this frame, so a cancel
  // inside a replay bracket is a wire-shape regression, not a path to serve.
  // Every drop returns the same state reference, so no observer re-renders.
  if (
    state.pendingTurn === null ||
    state.phase === "idle" ||
    state.phase === "replaying"
  ) {
    devLog.warn(
      "code-session-store",
      "dropping turn_cancelled with no live turn to cancel",
      { msgId: event.msg_id, phase: state.phase },
    );
    return { state, effects: [] };
  }

  const msgId =
    event.msg_id !== "" ? event.msg_id : (state.activeMsgId ?? "");
  // Same dedupe contract as `handleTurnComplete`: an identity already
  // committed is a turn this frame cannot close twice. "" is never an
  // identity — it is the shared key every no-content turn carries.
  if (msgId !== "" && state.committedMsgIds.has(msgId)) {
    devLog.warn("code-session-store", "dropping duplicate turn_cancelled", {
      msgId,
    });
    return { state, effects: [] };
  }

  const turnKey = state.pendingTurn.turnKey;
  const endedAt = Date.now();

  // The partial fold. On the live path the content frames already wrote the
  // streamed text into scratch, so `partial_result` is a duplicate and folding
  // it would double the turn's last block. It is the only copy when no content
  // frame reached the deck — a turn cut while suppressed, or one cut before
  // its first delta — so fold it exactly then, and only when it is real text
  // rather than tugcode's nothing-streamed sentinel.
  const scratchEntry = state.scratch.get(turnKey);
  const hasAssistantContent =
    scratchEntry !== undefined &&
    scratchEntry.messages.some((m) => m.kind !== "user_message");
  const partial = event.partial_result;
  const foldPartial =
    !hasAssistantContent &&
    partial !== "" &&
    partial !== CANCEL_NO_PARTIAL_SENTINEL;
  const scratchForCommit =
    foldPartial && scratchEntry !== undefined
      ? withScratchEntry(state.scratch, turnKey, {
          ...scratchEntry,
          messages: [
            ...scratchEntry.messages,
            {
              kind: "assistant_text" as const,
              messageKey: wireMessageKey(msgId, 0),
              createdAt: endedAt,
              text: partial,
            },
          ],
        })
      : state.scratch;

  // The reason bridge. `buildTurnEntry` reads `pendingInterruptReason` off the
  // pre-reset state, so a recovery cancel is named by setting the field here
  // rather than by widening the builder's signature. A cancel landing on top
  // of an app-flow interrupt keeps the flow's own reason: logout and Configure
  // Tug are the truer cause, and they are what the user acted on.
  const pendingInterruptReason: InterruptReason | null =
    event.is_recovery === true && state.pendingInterruptReason === null
      ? "recovery"
      : state.pendingInterruptReason;

  const commitState: CodeSessionState = {
    // tugcode writes this frame when it ended claude — the escalation
    // ladder's kill, the drain's EOF, `stop_all_work` — so every message the
    // card sent at Return and claude had not taken in died with that claude.
    // They are unsent again, and the flush below gives the next claude the
    // first of them. One the user had already asked back is not: it leaves
    // the queue, and its words go back to the composer.
    ...unsendWhatClaudeDoesNotHold(state),
    scratch: scratchForCommit,
    pendingInterruptReason,
  };
  const ownEntry = buildTurnEntry(
    commitState,
    msgId,
    "interrupted",
    endedAt,
    undefined,
  );
  const entry = foldContinuation(state.pendingTurn, ownEntry);

  const closedPauseSegments = closeTurnPauseSegments(state, endedAt);
  const scratch = withoutPendingTurnScratch(commitState);
  const committedMsgIds = new Set(state.committedMsgIds);
  if (msgId !== "") {
    committedMsgIds.add(msgId);
  }

  const suppressed = state.pendingTurn.suppressed === true;
  const commitEffects: Effect[] = [
    ...(suppressed ? [] : [{ kind: "append-transcript" as const, entry }]),
    { kind: "clear-inflight" },
    // A cancel is always live — the replay path never reaches here — so the
    // per-turn telemetry block is always derived and always persisted.
    ...(suppressed
      ? []
      : [buildRecordTelemetryEffect(ownEntry, state.sessionInitTokens)]),
  ];

  // A queued send flushes here, on the same single-tick collapse the wake
  // branch uses. The user-cancel path never exercises it — `handleInterrupt`
  // cleared the queue before the stop went out — so what this serves is the
  // recovery cancel, where the user stopped nothing and the message they
  // posted mid-turn is waiting for exactly this boundary. Stranding it at idle
  // would leave nothing to flush it later.
  // A held head stays held here. A cancel is not a proving event — nothing
  // reached the far end — so flushing one would send the prompt into exactly
  // the dead path it was held for.
  if (commitState.queuedSends.length > 0 && !headIsHeld(commitState) && !sessionIsGone(state)) {
    return flushQueuedHeadResult(
      commitState,
      scratch,
      committedMsgIds,
      state.sessionInitTokens,
      commitEffects,
      { wakeTrigger: null, lastLiveCommit: suppressed ? state.lastLiveCommit : entry },
    );
  }

  return {
    state: {
      ...state,
      phase: "idle",
      activeMsgId: null,
      scratch,
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: null,
      // A cancel closes a wake bracket the same way `turn_complete` does:
      // there is no separate `wake_complete` frame ([D01]).
      wakeTrigger: null,
      queuedSends: commitState.queuedSends,
      pendingDraftRestore: commitState.pendingDraftRestore,
      committedMsgIds,
      lastLiveCommit: suppressed ? state.lastLiveCommit : entry,
      ...resetPerTurnTelemetry(),
      ...closedPauseSegments,
    },
    effects: commitEffects,
  };
}

/**
 * `interrupt_noop` — tugcode's receipt for an interrupt that found nothing to
 * interrupt: no claude process (`no_process`), or a live claude with no turn
 * open (`no_turn`).
 *
 * The per-interrupt flags come down and the open in-flight segment is closed
 * into its intervals projection, so `deriveInflightActiveMs` still accounts
 * for the time the user spent waiting.
 *
 * **The user's Stop always stops.** `no_turn` can arrive while the deck
 * believes a turn IS in flight: a card that missed the frames that ended its
 * turn still holds it open. tugcode is the only writer of that turn's end,
 * and it has just said it holds no turn, so no frame is ever coming to close
 * the deck's. The receipt is therefore that turn's end, and it commits the
 * turn as interrupted exactly as `turn_cancelled` does. (This reverses the
 * earlier reading, which cleared only the flag and left the card on "Stop"
 * over a turn nothing could end: the 2026-10-25 stuck `comely-peach` card.)
 * tugcode answers `no_turn` only when nothing is queued behind a finished
 * turn either, so a follow-on about to start is never cut here.
 *
 * `no_process` is not read as a turn's end: a claude being put back under
 * the card may yet run the turn. With a turn open it raises `stopStalled`
 * instead, so the stop control becomes Force Stop, whose answer settles the
 * card either way ({@link handleStopAllWorkDone}).
 */
function handleInterruptNoop(
  state: CodeSessionState,
  event: InterruptNoopEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const turnOpen = holdsLiveTurn(state);
  if (
    !state.interruptInFlight &&
    state.pendingInterruptReason === null &&
    state.interruptInFlightSegmentStartedAt === null &&
    !state.stopStalled &&
    !turnOpen
  ) {
    // Nothing to clear. Returning the same reference keeps `getSnapshot()`
    // stable for `useSyncExternalStore`, the same idempotence contract every
    // drop in this file keeps.
    return { state, effects: [] };
  }
  devLog.warn(
    "code-session-store",
    "interrupt reached the bridge with nothing to interrupt",
    { reason: event.reason },
  );
  const end = Date.now();
  const interruptInFlightIntervals =
    state.interruptInFlightSegmentStartedAt === null
      ? state.interruptInFlightIntervals
      : [
          ...state.interruptInFlightIntervals,
          [state.interruptInFlightSegmentStartedAt, end] as const,
        ];
  const answered: CodeSessionState = {
    ...state,
    interruptInFlight: false,
    interruptInFlightSegmentStartedAt: null,
    interruptInFlightIntervals,
    // A receipt, late or not, answers the stop. Force Stop is for a stop
    // nothing answered, and this is the thing answering it.
    stopStalled: false,
  };
  if (turnOpen && event.reason === "no_turn") {
    // The reason survives into the commit: `buildTurnEntry` reads it off the
    // pre-reset state, so a logout's stop is still named as one.
    return handleTurnCancelled(answered, endOfAnUnendableTurn());
  }
  if (turnOpen) {
    return {
      state: { ...answered, pendingInterruptReason: null, stopStalled: true },
      effects: [],
    };
  }
  return {
    state: { ...answered, pendingInterruptReason: null },
    effects: [],
  };
}

/**
 * Whether the deck holds a live turn: the same test `handleTurnCancelled`'s
 * idempotence guard drops on, so a commit routed through it from here is
 * never a drop.
 */
function holdsLiveTurn(state: CodeSessionState): boolean {
  return (
    state.pendingTurn !== null &&
    state.phase !== "idle" &&
    state.phase !== "replaying"
  );
}

/**
 * The cancel the deck commits for itself when tugcode has said no frame will
 * end its turn. No msg-id, so the commit takes the turn's own; no partial,
 * so it folds nothing the content frames did not already bring.
 */
function endOfAnUnendableTurn(): TurnCancelledEvent {
  return { type: "turn_cancelled", msg_id: "", seq: 0, partial_result: "" };
}

// ---------------------------------------------------------------------------
// Control request forward + respond actions
// ---------------------------------------------------------------------------

/**
 * Extract the `ControlRequestForward` fields from the event envelope.
 * Strips `type` so the stored record matches the public type. All other
 * fields (including unknown ones from forward-compat wire versions)
 * pass through so UI code can read `tool_name`, `input`, `options`,
 * `question`, etc.
 */
function extractForward(
  event: ControlRequestForwardEvent,
): ControlRequestForward {
  const { type: _type, ...rest } = event;
  return rest as ControlRequestForward;
}

/** The questions still open, in the order they were asked. */
function openQuestions(state: CodeSessionState): ReadonlyArray<ControlRequestForward> {
  return state.pendingQuestion === null ? [] : [state.pendingQuestion, ...state.waitingQuestions];
}

/** Those the turn waits on go first: the work stands still behind them. */
function showingFirst(
  open: ReadonlyArray<ControlRequestForward>,
): Pick<CodeSessionState, "pendingQuestion" | "waitingQuestions"> {
  const [first = null, ...rest] = [
    ...open.filter(questionHoldsTurn),
    ...open.filter((q) => !questionHoldsTurn(q)),
  ];
  return { pendingQuestion: first, waitingQuestions: rest };
}

/** The questions a turn's end leaves open: those it was not waiting on. */
function questionsPastTheTurn(
  state: CodeSessionState,
): Pick<CodeSessionState, "pendingQuestion" | "waitingQuestions"> {
  return showingFirst(openQuestions(state).filter((q) => !questionHoldsTurn(q)));
}

/** The calls of open questions the turn works on past, which no phase waits for. */
function callsWorkedPast(state: CodeSessionState): Set<string | undefined> {
  return new Set(openQuestions(state).filter((q) => !questionHoldsTurn(q)).map((q) => q.tool_use_id));
}

/**
 * Give a question's call in a committed turn its result, or `null` when no
 * call the card may have committed is meant. The transcript is the store's, so
 * an effect amends it; the copy a follow-on would reopen is amended here.
 */
function amendQuestionCall(
  state: CodeSessionState,
  toolUseId: string,
  patch: QuestionCallPatch,
): { state: CodeSessionState; effects: Effect[] } | null {
  if (state.phase === "errored") return null;
  const last = state.lastLiveCommit === null ? null : withQuestionCallAmended(state.lastLiveCommit, toolUseId, patch);
  return {
    state: last === state.lastLiveCommit ? state : { ...state, lastLiveCommit: last },
    effects: [{ kind: "amend-question-call", toolUseId, patch }],
  };
}

/** `turn` with the question it asked under `toolUseId` amended, or `turn` itself. */
export function withQuestionCallAmended(turn: TurnEntry, toolUseId: string, patch: QuestionCallPatch): TurnEntry {
  const at = turn.messages.findIndex(
    (m) => m.kind === "tool_use" && m.toolUseId === toolUseId && isQuestionCall(m.toolName),
  );
  if (at === -1) return turn;
  const messages = turn.messages.slice();
  messages[at] = { ...(messages[at] as ToolUseMessage), ...patch };
  return { ...turn, messages };
}

/** The open questions with one more asked. One told again keeps its place. */
function withQuestion(
  state: CodeSessionState,
  forward: ControlRequestForward,
): Pick<CodeSessionState, "pendingQuestion" | "waitingQuestions"> {
  const open = openQuestions(state);
  const told = open.some((q) => q.request_id === forward.request_id);
  return showingFirst(
    told ? open.map((q) => (q.request_id === forward.request_id ? forward : q)) : [...open, forward],
  );
}

/**
 * The state with one question over, showing the next. The hold on the card
 * ends with the last dialog the turn waits on: restoring the phase under one
 * would paint the session as working while it waits on the user.
 */
function withoutQuestion(state: CodeSessionState, requestId: string): CodeSessionState {
  const questions = showingFirst(openQuestions(state).filter((q) => q.request_id !== requestId));
  if (
    state.phase !== "awaiting_approval" ||
    state.pendingApproval !== null ||
    questionHoldsTurn(questions.pendingQuestion)
  ) {
    return { ...state, ...questions };
  }
  return {
    ...state,
    ...questions,
    phase: state.prevPhase ?? "streaming",
    prevPhase: null,
    ...closeAwaitingApprovalInterval(state),
  };
}

function handleControlRequestForward(
  state: CodeSessionState,
  event: ControlRequestForwardEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // A question the turn does not wait on holds nothing, so the card's phase is
  // its own: the work goes on, and one from a turn that is over is offered to
  // an idle card. Its call is not work in progress either.
  if (event.is_question && event.holds_turn === false) {
    if (state.phase === "errored") return { state, effects: [] };
    const asked = { ...state, ...withQuestion(state, extractForward(event)) };
    const turnKey = state.pendingTurn?.turnKey;
    const entry = turnKey === undefined ? undefined : state.scratch.get(turnKey);
    const idleTools = state.phase === "tool_work" && allToolsTerminal(entry, callsWorkedPast(asked));
    return { state: idleTools ? { ...asked, phase: "streaming" } : asked, effects: [] };
  }

  // Meaningful in two windows:
  //   1. **Live turn** — the normal path. claude has called a tool
  //      requiring permission, the SDK forwards `can_use_tool`, and
  //      the reducer flips the phase to `awaiting_approval`.
  //   2. **Replay bracket** — the in-flight snapshot path. tugcode's
  //      `emitInflightTurnFromActiveTurn` re-emits any pending
  //      `control_request_forward` from `pendingControlRequests` so a
  //      Maker > Reload mid-dialog can rehydrate the dialog
  //      against the same `request_id`. During replay we stash the
  //      forward into `pendingApproval` / `pendingQuestion` but do
  //      NOT transition the phase — `replay_complete` owns the post-
  //      bracket phase decision and reads these fields to land in
  //      `awaiting_approval` instead of the normal `streaming`
  //      tail-preservation branch.
  // Outside both windows, silently drop — the reducer stays total and
  // the mid-turn gate tolerates stray forwards from a stale feed
  // replay.
  const isReplay = state.phase === "replaying";
  const isWaking = state.phase === "waking";
  if (
    !isReplay &&
    !isWaking &&
    state.phase !== "streaming" &&
    state.phase !== "tool_work" &&
    state.phase !== "awaiting_first_token" &&
    state.phase !== "submitting" &&
    state.phase !== "awaiting_approval"
  ) {
    return { state, effects: [] };
  }

  const forward = extractForward(event);
  if (state.phase === "awaiting_approval") {
    // A second dialog while one is already up. Dropping it — the old
    // behavior — left the CLI blocked on a request no dialog would ever
    // answer and the session latched `awaiting_approval` forever. Stash it
    // into its own slot instead, so answering the first dialog reveals it;
    // the phase and `prevPhase` are already right, and the awaiting clock is
    // already running. An approval already up keeps its slot — swapping
    // mid-decision would orphan the caller the user is looking at. A question
    // takes its place behind the ones asked before it.
    return {
      state: {
        ...state,
        pendingApproval:
          event.is_question || state.pendingApproval !== null
            ? state.pendingApproval
            : forward,
        ...(event.is_question ? withQuestion(state, forward) : {}),
      },
      effects: [],
    };
  }
  if (isReplay) {
    // Stash only; do not move off `replaying`. `replay_complete`
    // checks for a populated pending dialog and lands in
    // `awaiting_approval` accordingly. The awaiting-approval clock
    // starts when the post-bracket phase resolves, not here — the
    // user wasn't actually awaiting during the replay window.
    return {
      state: {
        ...state,
        ...(event.is_question ? withQuestion(state, forward) : { pendingApproval: forward }),
      },
      effects: [],
    };
  }
  const next: CodeSessionState = {
    ...state,
    phase: "awaiting_approval",
    prevPhase: state.phase,
    ...(event.is_question ? withQuestion(state, forward) : { pendingApproval: forward }),
    // Stamp the entry-side timestamp for the awaiting-approval clock.
    // If a prior dialog's `awaitingApprovalSince` is still set (e.g.
    // back-to-back forwards without a respond in between — shouldn't
    // happen on a sane wire, but defensive), preserve it: the user
    // never left the dialog state, so the interval is still open.
    awaitingApprovalSince: state.awaitingApprovalSince ?? Date.now(),
  };
  return { state: next, effects: [] };
}

/**
 * Close the awaiting-approval interval and fold it into the
 * accumulator. Used by both `handleRespondApproval` and
 * `handleRespondQuestion` so the two dialog kinds count identically.
 *
 * Also appends the closed `[since, end]` pair onto
 * `awaitingApprovalIntervals` so live-derivation (which unions
 * per-axis intervals) sees the closed segment. The scalar accumulator
 * and the intervals array are populated in lockstep — the scalar
 * continues to drive the committed `TurnEntry`, the array drives the
 * live in-flight clock.
 */
function closeAwaitingApprovalInterval(
  state: CodeSessionState,
  end: number = Date.now(),
): {
  awaitingApprovalSince: null;
  awaitingApprovalAccumulatedMs: number;
  awaitingApprovalIntervals: ReadonlyArray<readonly [number, number]>;
} {
  if (state.awaitingApprovalSince === null) {
    return {
      awaitingApprovalSince: null,
      awaitingApprovalAccumulatedMs: state.awaitingApprovalAccumulatedMs,
      awaitingApprovalIntervals: state.awaitingApprovalIntervals,
    };
  }
  const start = state.awaitingApprovalSince;
  const elapsed = Math.max(0, end - start);
  return {
    awaitingApprovalSince: null,
    awaitingApprovalAccumulatedMs: state.awaitingApprovalAccumulatedMs + elapsed,
    awaitingApprovalIntervals: [
      ...state.awaitingApprovalIntervals,
      [start, end] as const,
    ],
  };
}

/**
 * Close the in-flight transport-downtime interval. Folds the elapsed
 * non-online time into the scalar accumulator AND appends the closed
 * `[since, end]` pair onto `transportDowntimeIntervals`. Used by
 * `handleTransportSettled` when the wire returns to `online`. No-op
 * (returns the existing references) when no segment is open.
 */
function closeTransportDowntimeInterval(
  state: CodeSessionState,
  end: number = Date.now(),
): {
  transportNonOnlineSince: null;
  transportDowntimeAccumulatedMs: number;
  transportDowntimeIntervals: ReadonlyArray<readonly [number, number]>;
} {
  if (state.transportNonOnlineSince === null) {
    return {
      transportNonOnlineSince: null,
      transportDowntimeAccumulatedMs: state.transportDowntimeAccumulatedMs,
      transportDowntimeIntervals: state.transportDowntimeIntervals,
    };
  }
  const start = state.transportNonOnlineSince;
  const elapsed = Math.max(0, end - start);
  return {
    transportNonOnlineSince: null,
    transportDowntimeAccumulatedMs:
      state.transportDowntimeAccumulatedMs + elapsed,
    transportDowntimeIntervals: [
      ...state.transportDowntimeIntervals,
      [start, end] as const,
    ],
  };
}

function handleRespondApproval(
  state: CodeSessionState,
  event: RespondApprovalActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // No pending approval — drop the action. Prevents accidental writes
  // if the UI double-clicks or replays an action after dispose.
  if (state.pendingApproval === null) {
    return { state, effects: [] };
  }

  // The decision is sent out on the wire below and the SDK's
  // tool_use/tool_result for the gated tool IS the durable transcript
  // artifact — there is no client-side record kept here. See
  // `#step-3-5` in `arc/archive/dev-interactive-dialogs.md` for why
  // JSONL cannot durably reconstruct a separate permission record.
  //
  // The phase restores only when this was the LAST dialog up. A question can
  // be pending beside the approval (a stacked forward, or a replay bracket
  // that stashed both), and restoring under it would paint the session as
  // working while a dialog still waits — the stuck state's own recipe. The
  // awaiting interval stays open for the same reason: the user is still
  // waiting, just on the other dialog.
  const stillAwaiting = questionHoldsTurn(state.pendingQuestion);
  const next: CodeSessionState = stillAwaiting
    ? { ...state, pendingApproval: null }
    : {
        ...state,
        phase: state.prevPhase ?? "streaming",
        prevPhase: null,
        pendingApproval: null,
        // Close and fold the awaiting-approval interval into the
        // accumulator. Same fold for permission and question dialogs;
        // see `closeAwaitingApprovalInterval`.
        ...closeAwaitingApprovalInterval(state),
      };
  return {
    state: next,
    effects: [
      {
        kind: "send-frame",
        msg: {
          type: "tool_approval",
          request_id: event.request_id,
          decision: event.decision,
          updatedInput: event.updatedInput,
          message: event.message,
          updatedPermissions: event.updatedPermissions,
        },
      },
    ],
  };
}

function handleRespondQuestion(
  state: CodeSessionState,
  event: RespondQuestionActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // An answer goes to the question it was given for. One that is over, as when
  // it was closed under the user's hand, takes none.
  if (!openQuestions(state).some((q) => q.request_id === event.request_id)) {
    return { state, effects: [] };
  }

  const next = withoutQuestion(state, event.request_id);
  // Mutually-exclusive outcomes share one frame: answer the questions
  // (`answers`), decline and reply in prose (`response`, the `Chat about
  // this` path), or put away a question no turn waits on (`dismissed`). A
  // decline supersedes — emit `response` when present.
  return {
    state: next,
    effects: [
      {
        kind: "send-frame",
        msg:
          event.dismissed === true
            ? { type: "question_answer", request_id: event.request_id, dismissed: true }
            : event.response !== undefined
            ? {
                type: "question_answer",
                request_id: event.request_id,
                response: event.response,
              }
            : {
                type: "question_answer",
                request_id: event.request_id,
                answers: event.answers ?? {},
              },
      },
    ],
  };
}

/**
 * Emit a `permission_mode` frame and change no transcript state. The mode
 * the chip displays comes back from the post-mutation `system_metadata`
 * round-trip (owned by `SessionMetadataStore`), not from this dispatch —
 * keeping the indicator truthful even if a mode change races a turn. A
 * standing refusal is cleared: this is a new ask, and its own answer decides.
 */
function handleSetPermissionMode(
  state: CodeSessionState,
  event: SetPermissionModeActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state:
      state.permissionModeRefused === null
        ? state
        : { ...state, permissionModeRefused: null },
    effects: [
      { kind: "send-frame", msg: { type: "permission_mode", mode: event.mode } },
    ],
  };
}

/**
 * Emit a `model_change` frame and change no transcript state. The model the
 * chip displays comes back from the post-mutation `system_metadata` round-trip
 * (owned by `SessionMetadataStore`), not from this dispatch — keeping the
 * indicator truthful even if a model change races a turn.
 */
function handleSetModel(
  state: CodeSessionState,
  event: { type: "set_model"; model: string },
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state,
    effects: [
      { kind: "send-frame", msg: { type: "model_change", model: event.model } },
    ],
  };
}

/**
 * Emit an `effort_change` frame and change no transcript state. tugcode
 * applies the level by respawning claude with `--effort` + `--resume` (no live
 * control verb — [R07]); the Z4B effort chip reflects it optimistically
 * (`SessionMetadataStore`), since a resumed respawn emits no fresh metadata.
 */
function handleSetEffort(
  state: CodeSessionState,
  event: { type: "set_effort"; effort: string },
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state,
    effects: [
      { kind: "send-frame", msg: { type: "effort_change", effort: event.effort } },
    ],
  };
}

// ---------------------------------------------------------------------------
// /rewind ([#step-7-3]) — anchor capture, diff-stat previews, applied ack +
// L26-safe local truncation. The transcript array lives in the store wrapper
// (NOT reducer state, [D04]), so truncation is an effect the wrapper applies
// via `truncateTranscriptAtAnchor`; everything else is pure reducer state.
// ---------------------------------------------------------------------------

/**
 * Stamp the live `/rewind` anchor ([#step-7-1]) onto the in-flight turn.
 * First wins; a no-op when there's no pending turn (between turns) or the
 * anchor is already set (replay opener carried it, or a duplicate frame).
 */
function handlePromptAnchor(
  state: CodeSessionState,
  event: PromptAnchorEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const pending = state.pendingTurn;
  if (
    pending === null ||
    pending.promptUuid !== undefined ||
    // A follow-on's anchor is its message's, not the exchange's: `/rewind`
    // stays on the opener of the turn it continues ([P05]).
    pending.continues !== undefined ||
    typeof event.promptUuid !== "string" ||
    event.promptUuid.length === 0
  ) {
    return { state, effects: [] };
  }
  return {
    state: {
      ...state,
      pendingTurn: { ...pending, promptUuid: event.promptUuid },
    },
    effects: [],
  };
}

/** Fold a `rewind_preview_result` diff-stat into the cache ([#step-7-3]). */
function handleRewindPreviewResult(
  state: CodeSessionState,
  event: RewindPreviewResultEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const next = new Map(state.rewindPreviews);
  next.set(event.promptUuid, {
    loading: false,
    canRewind: event.canRewind,
    ...(event.filesChanged !== undefined
      ? { filesChanged: event.filesChanged }
      : {}),
    ...(event.insertions !== undefined ? { insertions: event.insertions } : {}),
    ...(event.deletions !== undefined ? { deletions: event.deletions } : {}),
    ...(event.error !== undefined ? { error: event.error } : {}),
    ...(event.conversationRewindable !== undefined
      ? { conversationRewindable: event.conversationRewindable }
      : {}),
  });
  return { state: { ...state, rewindPreviews: next }, effects: [] };
}

/**
 * Record an applied-rewind ack ([#step-7-2]) and, for a successful
 * conversation/both rewind, emit the local transcript truncation. The
 * truncation is coupled to the ack (not optimistic) so a refused rewind never
 * mangles the transcript.
 *
 * The same successful ack also routes the stashed rewound-to command (from the
 * `session_rewind_request`) into `pendingDraftRestore`, so the composer offers
 * that command back for re-edit — the prompt-entry seeds it iff its editor is
 * empty, exactly as for a CASE A interrupt / queued-send cancel. Seeding the
 * slot from a wire-event reducer transition (never a React effect) keeps the
 * editor out of any store→React→store cycle ([L02]); the stash is cleared on
 * any ack so a refused / non-matching result never seeds.
 */
function handleRewindResult(
  state: CodeSessionState,
  event: RewindResultEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const ack: RewindResultAck = {
    promptUuid: event.promptUuid,
    scope: event.scope,
    canRewind: event.canRewind,
    ...(event.error !== undefined ? { error: event.error } : {}),
    ...(event.newSessionId !== undefined
      ? { newSessionId: event.newSessionId }
      : {}),
  };
  const effects: Effect[] = [];
  const conversationRewound =
    event.canRewind &&
    (event.scope === "conversation" || event.scope === "both");
  if (conversationRewound) {
    effects.push({ kind: "truncate-transcript", promptUuid: event.promptUuid });
  }
  // Route the stashed command back into the composer on a successful
  // conversation/both rewind whose anchor matches; clear the stash on any ack.
  const stash = state.pendingRewindDraft;
  const seedDraft =
    conversationRewound && stash !== null && stash.promptUuid === event.promptUuid;
  return {
    state: {
      ...state,
      lastRewindResult: ack,
      pendingRewindDraft: null,
      // A rewound transcript may no longer hold the turn last committed.
      ...(conversationRewound ? { lastLiveCommit: null } : {}),
      ...(seedDraft
        ? {
            pendingDraftRestore: { text: stash.text, atoms: stash.atoms },
          }
        : {}),
    },
    effects,
  };
}

/**
 * Store-method action: mark a turn's preview loading and emit the dry-run
 * `rewind_preview` frame ([#step-7-1]). The sheet owns the cache discipline
 * (request visible/uncached rows only); this just records the in-flight state.
 */
function handleRequestRewindPreview(
  state: CodeSessionState,
  event: RequestRewindPreviewActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const next = new Map(state.rewindPreviews);
  next.set(event.promptUuid, { loading: true, canRewind: false });
  return {
    state: { ...state, rewindPreviews: next },
    effects: [
      {
        kind: "send-frame",
        msg: { type: "rewind_preview", promptUuid: event.promptUuid },
      },
    ],
  };
}

/**
 * Store-method action: emit the `session_rewind` apply frame ([#step-7-2]) and
 * stash the rewound-to command so a successful ack can offer it back in the
 * composer ({@link handleRewindResult}). Stashing here (not seeding the editor
 * now) keeps the seeding coupled to the wire ack, like the truncation.
 */
function handleSessionRewindRequest(
  state: CodeSessionState,
  event: SessionRewindActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state: {
      ...state,
      pendingRewindDraft:
        event.draft !== undefined
          ? {
              promptUuid: event.promptUuid,
              text: event.draft.text,
              atoms: event.draft.atoms,
            }
          : null,
    },
    effects: [
      {
        kind: "send-frame",
        msg: {
          type: "session_rewind",
          promptUuid: event.promptUuid,
          scope: event.scope,
          ...(event.fork !== undefined ? { fork: event.fork } : {}),
        },
      },
    ],
  };
}

/**
 * L26-safe local transcript truncation ([#step-7-3]). Returns the prefix of
 * `transcript` strictly BEFORE the turn whose `promptUuid` matches `anchor` —
 * dropping that turn and every turn after it, matching tugcode's JSONL chop
 * ([#step-7-2]: rewinding to a turn returns to the state before it). Survivors
 * are the SAME `TurnEntry` references, so their `turnKey`/`msgId` (React's
 * reconciliation identity inputs) are byte-identical and no mount tears down.
 * Returns the array unchanged (same reference) when no turn carries the
 * anchor — a stale/absent anchor never destroys the transcript.
 */
export function truncateTranscriptAtAnchor(
  transcript: ReadonlyArray<TurnEntry>,
  anchor: string,
): ReadonlyArray<TurnEntry> {
  const idx = transcript.findIndex((t) => t.promptUuid === anchor);
  if (idx === -1) return transcript;
  return transcript.slice(0, idx);
}

/**
 * How many context turns the session store keeps loaded before an append
 * evicts the oldest. The longest session on the development machine held 251
 * typed turns (25 MB of JSONL) when this was set, so 500 leaves twice that
 * before a live session pages anything out. Ink rows (`shell`, `refs`) are not
 * counted and never evicted: their ledgers restore whole, outside the window.
 */
export const TRANSCRIPT_TURN_CAP = 500;

/** The context turns in `transcript` — every turn that is not an ink row. */
export function countContextTurns(transcript: ReadonlyArray<TurnEntry>): number {
  let n = 0;
  for (const turn of transcript) {
    if (!isInkOrigin(turn.origin)) n++;
  }
  return n;
}

/**
 * Drop the oldest context turns of `transcript` until at most `limit` remain.
 * Returns the SAME array reference and no evictions when it is already within
 * the limit. Survivors keep their `TurnEntry` references ([L26]); ink rows
 * keep their seats, because the window they live outside is not this one.
 * `windowTurns` is the context-turn count before the eviction.
 */
export function evictOldestTurns(
  transcript: ReadonlyArray<TurnEntry>,
  limit: number,
): {
  transcript: ReadonlyArray<TurnEntry>;
  evicted: TurnEntry[];
  windowTurns: number;
} {
  const windowTurns = countContextTurns(transcript);
  let excess = windowTurns - limit;
  if (excess <= 0) return { transcript, evicted: [], windowTurns };
  const evicted: TurnEntry[] = [];
  const kept: TurnEntry[] = [];
  for (const turn of transcript) {
    if (excess > 0 && !isInkOrigin(turn.origin)) {
      evicted.push(turn);
      excess--;
    } else {
      kept.push(turn);
    }
  }
  return { transcript: kept, evicted, windowTurns };
}

/**
 * Advance the recency window past turns the transcript cap evicted. The
 * window's start moves by the eviction and older turns now exist; the total
 * never shrinks, and on a session no replay windowed it is the context turns
 * the window held before the eviction. The evicted turns' ids leave
 * `committedMsgIds` at the same moment: the dedupe guards against a turn
 * committing twice into the window, and a turn outside it is not there to
 * duplicate — while one paged back in by load-previous must not be refused
 * as already seen.
 */
function handleTranscriptEvicted(
  state: CodeSessionState,
  event: TranscriptEvictedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (event.evicted <= 0) return { state, effects: [] };
  const first = state.replayWindow?.firstLoadedTurnIndex ?? 0;
  const committedMsgIds = new Set(state.committedMsgIds);
  for (const id of event.evictedMsgIds) committedMsgIds.delete(id);
  return {
    state: {
      ...state,
      committedMsgIds,
      replayWindow: {
        firstLoadedTurnIndex: first + event.evicted,
        totalTurns: Math.max(
          state.replayWindow?.totalTurns ?? 0,
          first + event.windowTurns,
        ),
        hasOlder: true,
      },
    },
    effects: [],
  };
}

// ---------------------------------------------------------------------------
// Cost update — telemetry surface, phase-tolerant
// ---------------------------------------------------------------------------

function numericOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function handleCostUpdate(
  state: CodeSessionState,
  event: CostUpdateEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Guard against non-numeric total_cost_usd. Live Claude sends a
  // number; the golden loader's `"{{f64}}"` → `0` preprocessing also
  // lands as a number. `null` is a cost nobody knows, and the frame's
  // tokens still count. A string or undefined would mean a wire contract
  // break and the frame is dropped.
  if (event.total_cost_usd !== null && typeof event.total_cost_usd !== "number") {
    return { state, effects: [] };
  }

  const lastCost: CostSnapshot = {
    totalCostUsd: event.total_cost_usd,
    numTurns: numericOrNull(event.num_turns),
    durationMs: numericOrNull(event.duration_ms),
    durationApiMs: numericOrNull(event.duration_api_ms),
    usage: event.usage ?? null,
    modelUsage: event.modelUsage ?? null,
  };

  // Accumulate any tool calls this turn denied (rule or auto-mode classifier)
  // for the Recently-denied tab. `mergeDenials` returns the same reference when
  // there's nothing new, so quiescent cost_updates don't churn the snapshot.
  const permissionDenials = mergeDenials(
    state.permissionDenials,
    decodePermissionDenials(event.permission_denials),
  );

  return {
    // `cost_update.usage` is the turn's last-iteration usage — the
    // `streaming_usage` path captures `sessionInitTokens` first in
    // practice; this is the fallback for a session whose first turn
    // produced a `cost_update` but no `streaming_usage` frame.
    state: {
      ...state,
      lastCost,
      // A `cost_update` lands at turn end (and only mid-turn after a
      // successful resolution). Either way the retry the banner mirrored
      // has resolved — clear the announcement.
      apiRetry: null,
      permissionDenials,
      sessionInitTokens: captureSessionInit(
        state.sessionInitTokens,
        readUsage(event.usage),
      ),
    },
    effects: [],
  };
}

/**
 * `api_retry` reducer handler — display-only, like {@link
 * handleCostUpdate}. Records the retry announcement on `apiRetry` with no
 * phase change; a subsequent attempt overwrites it. Cleared at the next
 * turn boundary (`handleCostUpdate` + `resetPerTurnTelemetry`).
 */
function handleApiRetry(
  state: CodeSessionState,
  event: ApiRetryEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const apiRetry: ApiRetryState = {
    attempt: event.attempt,
    maxRetries: event.maxRetries,
    deadline: event.deadline,
    error: event.error,
    errorStatus: event.errorStatus,
  };
  return { state: { ...state, apiRetry }, effects: [] };
}

/**
 * `model_refusal_fallback` reducer handler — display-only, like {@link
 * handleApiRetry}. Records the fallback on `refusalFallback` with no phase
 * change; cleared at the next turn boundary (`resetPerTurnTelemetry`) so each
 * occurrence re-notifies.
 */
function handleModelRefusalFallback(
  state: CodeSessionState,
  event: ModelRefusalFallbackEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const refusalFallback: RefusalFallbackState = {
    originalModel: event.originalModel,
    fallbackModel: event.fallbackModel,
  };
  return { state: { ...state, refusalFallback }, effects: [] };
}

/**
 * `output_truncated` reducer handler — display-only, like {@link
 * handleModelRefusalFallback}. Flips `outputTruncated` true; cleared at the
 * next turn boundary (`resetPerTurnTelemetry`) so each truncated turn
 * re-notifies.
 */
function handleOutputTruncated(
  state: CodeSessionState,
  _event: OutputTruncatedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return { state: { ...state, outputTruncated: true }, effects: [] };
}

/**
 * `permission_mode_refused` reducer handler — display-only. Records claude's
 * refusal on `permissionModeRefused`, stamping `at`, with no phase change.
 */
function handlePermissionModeRefused(
  state: CodeSessionState,
  event: PermissionModeRefusedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const permissionModeRefused: PermissionModeRefusedState = {
    mode: event.mode,
    currentMode: event.currentMode,
    error: event.error,
    at: Date.now(),
  };
  return { state: { ...state, permissionModeRefused }, effects: [] };
}

/**
 * `unknown_event` reducer handler — display-only, like {@link
 * handleApiRetry}. Records tugcode's forward-compat catch-all on
 * `unknownEvent` (stamping `at` for Dismiss keying) with no phase change;
 * a later unknown type overwrites it. Not cleared at the turn boundary —
 * the notice is a forward-compat signal the user acknowledges, not
 * per-turn telemetry.
 */
function handleUnknownEvent(
  state: CodeSessionState,
  event: UnknownEventEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const unknownEvent: UnknownEventState = {
    originalType: event.originalType,
    payloadHexPreview: event.payloadHexPreview,
    at: Date.now(),
  };
  return { state: { ...state, unknownEvent }, effects: [] };
}

/**
 * `compact_boundary` reducer handler — appends a compaction `system_note`
 * (`source: "compact"`) rendered as a soft divider. Live (mid-turn: a native
 * `/compact` send opens a turn, auto-compaction fires inside one) the note
 * attaches to the active turn's scratch. On replay the `/compact` scaffolding
 * records are skipped, so the boundary usually arrives with no open turn ([P04]):
 * fall back to an `append-compact-note` effect the store wrapper applies to the
 * LAST committed turn (the committed transcript lives in the wrapper, not
 * reducer state — [D04]), so the divider lands where compaction happened in
 * reading order; an empty transcript makes it a no-op. The mid-turn note keys
 * off the per-turn `systemNoteSeq`; the committed-turn fallback keys off the
 * last turn's `messages.length` (minted wrapper-side).
 */
/**
 * The honest post-compaction resident window ([P01], [Q02]): Claude's own
 * `post_tokens`, verbatim.
 *
 * It used to be `sessionInitTokens + post_tokens`, on the reading that
 * `post_tokens` was a sub-base conversation figure needing the base added
 * back. The feed says otherwise, and says it exactly: in
 * `1d8cb92b-…`, `compact_metadata.pre_tokens` was 468_833 and the
 * pre-compaction turn's measured window was 468_833 — the same number, not a
 * number above a base. `pre_tokens` IS the whole resident window, so its
 * partner `post_tokens` is the whole one too (the pair's own arithmetic
 * agrees: `pre − post === cumulative_dropped_tokens`). Adding the base to it
 * double-counted the base.
 *
 * That is what put 231.8K on the CONTEXT cell of a session that had just
 * compacted to 9_205: a resumed session's `sessionInitTokens` had latched at
 * 222_603 — the whole resident transcript, not a baseline — and 222_603 +
 * 9_205 is what the cell read (`d7bb9a1d-…`, 2026-09-15).
 *
 * `undefined` when `post_tokens` is absent or non-finite; the window then
 * carries forward as it does across any zero-usage turn. This is the single
 * derivation point for both the live scratch stamp and the replay-path
 * `append-compact-note` stamp (Spec S03, H1).
 */
function honestCompactionTotal(
  postTokens: number | undefined,
): number | undefined {
  if (typeof postTokens === "number" && Number.isFinite(postTokens) && postTokens > 0) {
    return postTokens;
  }
  return undefined;
}

/**
 * `compaction_status` reducer handler — display-only. A compaction is silent
 * for minutes by nature, so the stream-silence deadline stands down while one
 * runs and starts again when it ends.
 */
function handleCompactionStatus(
  state: CodeSessionState,
  event: CompactionStatusEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.compacting === event.active) return { state, effects: [] };
  return {
    state: {
      ...state,
      compacting: event.active,
      compactingSince: event.active ? Date.now() : null,
      streamStalled: false,
    },
    effects: event.active ? [] : [streamStallEffect(state.phase)],
  };
}

function handleCompactBoundary(
  state: CodeSessionState,
  event: CompactBoundaryEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // The honest post-compaction window (Claude's own `post_tokens`) — the same
  // derivation on both paths ([P01]). The transcript is left intact (the
  // Compaction Summary renders inline right above the compaction divider at the
  // compaction point); only the CONTEXT accounting drops in place.
  const honestTotal = honestCompactionTotal(event.postTokens);
  const turnKey = state.pendingTurn?.turnKey;
  if (turnKey === undefined) {
    // No open turn (replay path) — append the divider to the last committed
    // turn and stamp the honest total (H1) on it so CONTEXT is honest on reload.
    return {
      state,
      effects: [
        {
          kind: "append-compact-note",
          text: compactionNoteText(event.preTokens),
          ...(typeof event.timestamp === "number" ? { timestamp: event.timestamp } : {}),
          ...(honestTotal !== undefined ? { compactionPostTotal: honestTotal } : {}),
        },
      ],
    };
  }
  const entry = state.scratch.get(turnKey);
  if (entry === undefined) {
    // An open turn with no scratch (a suppressed `/compact` summarization turn,
    // whose commit is dropped) would swallow the boundary silently. Seat the
    // divider on the last committed turn instead — the same fallback the
    // no-open-turn path takes — so a compaction never goes unmarked.
    return {
      state,
      effects: [
        {
          kind: "append-compact-note",
          text: compactionNoteText(event.preTokens),
          ...(typeof event.timestamp === "number" ? { timestamp: event.timestamp } : {}),
          ...(honestTotal !== undefined ? { compactionPostTotal: honestTotal } : {}),
        },
      ],
    };
  }
  const note: SystemNote = {
    kind: "system_note",
    messageKey: systemNoteKey(turnKey, entry.systemNoteSeq),
    // The boundary can beat the turn's first content block, making this
    // note `messages[0]` — the turn's sort key. A replayed boundary carries
    // the entry's own time; fabricating one here dates a historical turn to
    // the relaunch and walls every later replayed turn behind it.
    createdAt: event.timestamp ?? Date.now(),
    text: compactionNoteText(event.preTokens),
    source: "compact",
  };
  // Live mid-turn boundary: stamp the HONEST post-compaction resident window on
  // the open turn's scratch (base + Claude's post-compaction conversation
  // figure) so it commits with the reduced context ([P01], [P02]).
  const nextEntry: ScratchEntry = {
    ...entry,
    messages: [...entry.messages, note],
    systemNoteSeq: entry.systemNoteSeq + 1,
    ...(honestTotal !== undefined ? { compactionPostTotal: honestTotal } : {}),
    compacted: true,
  };
  return {
    state: {
      ...state,
      scratch: withScratchEntry(state.scratch, turnKey, nextEntry),
    },
    effects: [],
  };
}

/**
 * `session_relocation` reducer handler — asks the wrapper for the
 * directory-change divider and touches nothing else. It arrives only in a
 * replay, between turns, so there is no open turn to seat it in: the note
 * goes on the last committed turn, and no phase moves.
 */
function handleSessionRelocation(
  state: CodeSessionState,
  event: SessionRelocationEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return {
    state,
    effects: [
      { kind: "append-relocation-note", fromDir: event.fromDir, toDir: event.toDir },
    ],
  };
}

/**
 * `session_stage` reducer handler — appends the arc's stage divider
 * (`source: "stage"`) and touches nothing else. The rotation replaces the
 * card's claude session; the transcript deliberately survives it, so the
 * whole arc is one scroll with named boundaries.
 *
 * The runner rotates a session only once it has gone idle, so the ordinary
 * path is the no-open-turn one: an `append-stage-note` effect the wrapper
 * seats on the last committed turn (the committed transcript lives there,
 * not in reducer state — [D04]). The mid-turn branch mirrors
 * `handleCompactBoundary`'s so a divider is never swallowed by a turn that
 * happens to be open.
 */
function handleSessionStage(
  state: CodeSessionState,
  event: SessionStageEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const text = stageNoteText(event.stage, event.model, event.document, event.steps);
  // The same facts the text was composed from, carried through unsplit: the
  // boundary fills its event / detail / badge from these.
  const stageFacts: StageBoundaryFacts = {
    stage: event.stage,
    model: event.model,
    document: event.document,
    ...(event.steps === undefined ? {} : { steps: event.steps }),
  };
  // A rotation announced a fresh claude, which disproves a wire error raised
  // on the one it superseded — the same rule `clearedTransportError` states
  // for a recovered transport. Nothing else moves: a `session_state_errored`
  // is about the card's process supervision, which a rotation does not
  // replace, and it survives here exactly as it survives a reconnect.
  const cleared = clearedWireError(state);
  // A divider inside the catch-up's answer: the answer crossed a rotation,
  // and its close re-bases the window on the tip's ({@link CatchUpState.crossedStage}).
  const base =
    cleared.phase === "replaying" && cleared.catchUp.stage === "open" && !cleared.catchUp.crossedStage
      ? { ...cleared, catchUp: { ...cleared.catchUp, crossedStage: true } }
      : cleared;
  const turnKey = base.pendingTurn?.turnKey;
  const entry = turnKey === undefined ? undefined : base.scratch.get(turnKey);
  if (turnKey === undefined || entry === undefined) {
    const divider: Effect = { kind: "append-stage-note", text, stageFacts };
    if (event.prompt === undefined || event.turnKey === undefined) {
      return { state: base, effects: [divider] };
    }
    // The runner's prompt opens the turn the deck will watch, on the path a
    // typed prompt takes — the same pending turn, the same scratch seed —
    // less the frame, which the runner already sent. The divider lands on
    // the committed transcript first, so the new turn reads below it.
    // The runner composed this prompt, so a leading `/command` in it was
    // *invoked*, not written about, and gets the command atom the composer
    // mints for a typed one — see `mintLeadingCommandAtom`. `content` keeps
    // the raw prompt: it records what the runner already sent.
    const minted = mintLeadingCommandAtom(event.prompt, [], TUG_ATOM_CHAR);
    const opened = handleSend(base, {
      type: "send",
      origin: "wheel",
      text: minted?.text ?? event.prompt,
      atoms: minted?.atoms ?? [],
      content: [{ type: "text", text: event.prompt }],
      turnKey: event.turnKey,
      ...(event.submissionId !== undefined ? { turnId: event.submissionId } : {}),
    } as SendActionEvent);
    return {
      state: opened.state,
      effects: [divider, ...opened.effects.filter((e) => e.kind !== "send-frame")],
    };
  }
  const note: SystemNote = {
    kind: "system_note",
    messageKey: systemNoteKey(turnKey, entry.systemNoteSeq),
    createdAt: Date.now(),
    text,
    source: "stage",
    stageFacts,
  };
  const nextEntry: ScratchEntry = {
    ...entry,
    messages: [...entry.messages, note],
    systemNoteSeq: entry.systemNoteSeq + 1,
  };
  return {
    state: {
      ...base,
      scratch: withScratchEntry(base.scratch, turnKey, nextEntry),
    },
    effects: [],
  };
}

/**
 * `compact_summary` reducer handler — folds the compaction summary into
 * `compactionSeed` so the carry-forward block renders (live and on reload),
 * latest-wins ([P05]). Preserves a `preTokens` a preceding `compact_boundary`
 * may have latched, else `null`. Phase-tolerant: live it arrives mid-turn, on
 * replay during `replaying`. No transcript ink, no phase change — but the open
 * turn, when it has a scratch, is marked `compacted`, so a summary-only
 * compaction commits as one too.
 */
function handleCompactSummary(
  state: CodeSessionState,
  event: CompactSummaryEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey === undefined ? undefined : state.scratch.get(turnKey);
  return {
    state: {
      ...state,
      compactionSeed: {
        summary: event.summary,
        preTokens: state.compactionSeed?.preTokens ?? null,
      },
      ...(turnKey !== undefined && entry !== undefined && entry.compacted !== true
        ? { scratch: withScratchEntry(state.scratch, turnKey, { ...entry, compacted: true }) }
        : {}),
    },
    effects: [],
  };
}

/**
 * `streaming_usage` reducer handler — live intra-turn token telemetry,
 * phase-tolerant like {@link handleCostUpdate}.
 *
 * `observedInput` (`input + cache_read + cache_creation`) grows
 * monotonically across a turn's API calls — each call re-reads the
 * prior context plus its own output and tool result — so the LATEST
 * frame is always the current context window. The handler publishes the
 * frame's `usage` via a `write-live-usage` effect (the streaming
 * document's `telemetry.liveTurnUsage` path), replacing the prior
 * frame; there is no accumulation and no per-message map. Usage lives
 * OFF the snapshot on purpose: these frames arrive at streaming
 * frequency, and a snapshot change would re-render the whole transcript
 * list for a value only the status cells read.
 *
 * Also captures `sessionInitTokens` once: the `observedInput` of the
 * session's first token-bearing telemetry iteration is `window(0)` —
 * the bootstrap the transcript walk measures turn 1 against. That
 * capture is the ONLY snapshot change this handler can make, and it
 * happens once per session; every later frame returns the state
 * reference untouched.
 *
 * Drops a frame with no `msg_id` — a malformed frame (tugcode gates
 * the wire emit on a non-empty id). No phase transition: a
 * display-only telemetry frame.
 */
function handleStreamingUsage(
  state: CodeSessionState,
  event: StreamingUsageEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const msgId = typeof event.msg_id === "string" ? event.msg_id : "";
  if (msgId === "") {
    return { state, effects: [] };
  }
  const usage = readUsage(event.usage);
  const effects: Effect[] = [{ kind: "write-live-usage", usage }];
  const sessionInitTokens = captureSessionInit(state.sessionInitTokens, usage);
  if (sessionInitTokens === state.sessionInitTokens) {
    return { state, effects };
  }
  return { state: { ...state, sessionInitTokens }, effects };
}

/**
 * `observedInput` of a `usage` — `input + cache_read + cache_creation`,
 * the model's resident context excluding its own output. `window(0)`
 * for the session's first iteration; the per-turn input term elsewhere.
 */
function observedInput(usage: LiveMessageUsage): number {
  return (
    usage.inputTokens +
    usage.cacheReadInputTokens +
    usage.cacheCreationInputTokens
  );
}

/**
 * Latch `sessionInitTokens` on the first token-bearing iteration:
 * keep an already-captured value, else adopt this iteration's
 * `observedInput` when it is positive, else stay `null`.
 */
function captureSessionInit(
  current: number | null,
  usage: LiveMessageUsage,
): number | null {
  if (current !== null) {
    return current;
  }
  const obs = observedInput(usage);
  return obs > 0 ? obs : null;
}

/**
 * `directory_result` reducer handler. Records the answer to a grant or a
 * removal on `state.lastDirectoryResult` and nothing else: the folder list
 * is the metadata store's, carried on `system_metadata`, which tugcode sends
 * ahead of a done answer. Fires no effect.
 */
function handleDirectoryResult(
  state: CodeSessionState,
  event: DirectoryResultEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const grant: DirectoryResultSnapshot = {
    op: event.op,
    directory: event.directory,
    ok: event.ok,
    reason: event.ok ? null : (event.reason ?? null),
  };
  return { state: { ...state, lastDirectoryResult: grant }, effects: [] };
}

/**
 * `context_breakdown` reducer handler. Projects the wire frame onto
 * `state.lastContextBreakdown` and fires a `record-context-breakdown`
 * effect so the supervisor persists the latest blob.
 *
 * Validation: drops malformed frames silently (non-numeric
 * `context_max`, non-array `categories`, individual category entries
 * missing the required `id`/`label`/`tokens` triple). A dropped
 * frame leaves state unchanged — the popover keeps showing whatever
 * the prior frame produced (or the 20.4.7.C fallback if none has
 * landed). The renderer is resilient; the reducer doesn't need to
 * surface a wire-contract error.
 */
function handleContextBreakdown(
  state: CodeSessionState,
  event: ContextBreakdownEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (typeof event.context_max !== "number" || !Array.isArray(event.categories)) {
    return { state, effects: [] };
  }
  const categories: Array<ContextBreakdownSnapshot["categories"][number]> = [];
  for (const c of event.categories) {
    if (typeof c !== "object" || c === null) continue;
    const id = (c as { id?: unknown }).id;
    const label = (c as { label?: unknown }).label;
    const tokens = (c as { tokens?: unknown }).tokens;
    if (typeof id !== "string" || typeof label !== "string" || typeof tokens !== "number") {
      continue;
    }
    categories.push({
      id: id as ContextBreakdownSnapshot["categories"][number]["id"],
      label,
      tokens,
    });
  }
  const projection: ContextBreakdownSnapshot = {
    contextMax: event.context_max,
    categories,
  };
  // Suppress the persist effect for bind-attach frames: the supervisor
  // synthesized this frame from the row it already holds, so writing
  // the same bytes back via record_context_breakdown would just be a
  // no-op UPSERT round-trip. Live frames from tugcode (no flag) get
  // persisted as normal.
  const effects: Effect[] =
    event.from_supervisor_attach === true
      ? []
      : [
          {
            kind: "record-context-breakdown",
            payload: projection,
            capturedAt: Date.now(),
          },
        ];
  return {
    state: { ...state, lastContextBreakdown: projection },
    effects,
  };
}

// ---------------------------------------------------------------------------
// Errored triggers —
// ---------------------------------------------------------------------------

/**
 * The `lastError` record a terminal handler stamps, with the `null` that
 * means "this card has no standing error" taken off — {@link enterErrored}
 * reads `null` as "do not stamp one", which is a different thing.
 */
type SessionLastError = NonNullable<CodeSessionState["lastError"]>;

/** What {@link enterErrored} contributes to a terminal handler's state. */
type ErroredSlice = Pick<
  CodeSessionState,
  | "phase"
  | "wakeTrigger"
  | "interruptInFlight"
  | "pendingInterruptReason"
  | "interruptInFlightSegmentStartedAt"
  | "stopStalled"
  | "streamStalled"
> &
  Partial<Pick<CodeSessionState, "lastError">>;

/**
 * The one sanctioned way to set `phase: "errored"`.
 *
 * Every terminal handler routes through here so the per-interrupt fields are
 * cleared at a single chokepoint. The reason is the defect this arc is named
 * after: `interruptInFlight` was set by `handleInterrupt` and cleared only by
 * `resetPerTurnTelemetry`, which in an interrupting state is reachable only
 * through `handleTurnComplete` — so the flag's sole clearer was one frame
 * type. When that frame did not come the flag outlived its turn, and
 * `session-phase-visual.ts` reads it *above* the phase, so a card that had
 * genuinely errored still painted "Interrupting". A flag whose clearer is a
 * single frame type is the pattern; a shared terminal slice is the answer.
 *
 * `session-phase-visual.ts` is deliberately left alone. Its precedence —
 * `interruptInFlight` over the phase — is correct once the flag is honest,
 * and re-ordering the projection would paper over a lying signal rather than
 * fix it.
 *
 * `lastError` is `null` for the one caller that enters errored without
 * stamping anything (`handleTransportClose`, whose comment gives the
 * argument: a wire blip heals itself, and a stamp here would be sticky). A
 * `null` therefore leaves whatever `lastError` already stood, rather than
 * clearing it — no terminal path clears one on the way in.
 *
 * The returned `effects` are still empty, and the interrupt-silence deadline
 * this comment once expected to put here went somewhere better. Its
 * `cancel_timer` is a transition rule on `interruptInFlight` in the store
 * wrapper ({@link interruptSilenceEffect}), so a terminal cancels it by
 * clearing the flag, which the slice above already does. The shape stays: a
 * chokepoint with an effects channel is the right place for the next such
 * thing, and one is cheaper to have than to add.
 *
 * It takes no `state`: every field in the slice is a constant, and a
 * parameter read by nothing is a worse signature than one argument fewer.
 */
function enterErrored(lastError: SessionLastError | null): {
  slice: ErroredSlice;
  effects: Effect[];
} {
  return {
    slice: {
      phase: "errored",
      // After a terminal, no bracket-close `turn_complete` is coming, so a
      // wake marker left standing would outlive the wake it named.
      wakeTrigger: null,
      interruptInFlight: false,
      pendingInterruptReason: null,
      interruptInFlightSegmentStartedAt: null,
      stopStalled: false,
      // A card that has errored is not a card waiting for the network. The
      // timer behind the flag is cancelled by `streamStallCancelEffect`,
      // which reads the same transition into `errored`.
      streamStalled: false,
      ...(lastError !== null ? { lastError } : {}),
    },
    effects: [],
  };
}

function handleSessionStateErrored(
  state: CodeSessionState,
  event: SessionStateErroredEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Distinct from `interrupted` per [D08]: an errored session is not
  // recoverable via a simple retry — the underlying session is dead.
  // The next `send()` from `errored` re-submits and clears `lastError`
  // on the following `turn_complete(success)`.
  const message = event.detail ?? "session errored";
  // The bridge's terminal `errored { detail: "resume_failed" }` follows the
  // `resume_failed` frame that already said why, and both commonly land in
  // one batch the store publishes once. Its error is that frame's, kept:
  // overwritten here, the card's observer would only ever see a generic
  // `session_state_errored` and never unbind the dead card to its picker.
  const prior = state.lastError;
  const { slice, effects } = enterErrored(
    event.detail === "resume_failed" && prior?.cause === "resume_failed"
      ? prior
      : {
          cause: "session_state_errored",
          message,
          at: Date.now(),
        },
  );
  return {
    state: {
      ...state,
      ...slice,
    },
    effects,
  };
}

function handleWireError(
  state: CodeSessionState,
  event: WireErrorEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Distinct from SESSION_STATE errored and transport close. The
  // renderer can dispatch on `lastError.cause === "wire_error"` to
  // surface a different affordance (e.g. a retry button for a
  // `recoverable: true` wire error).
  const message = event.message ?? "wire error";
  const { slice, effects } = enterErrored({
    cause: "wire_error",
    message,
    at: Date.now(),
    // The bridge names which of its emit sites wrote the frame; the
    // banner's detail panel shows it, so "Protocol error" stops being a
    // label with nothing behind it. Older bridges send none.
    ...(typeof event.site === "string" && event.site.length > 0
      ? { site: event.site }
      : {}),
    // Carried, not just received: the affordance this comment has always
    // promised needs the flag to survive into the snapshot the card reads.
    ...(typeof event.recoverable === "boolean"
      ? { recoverable: event.recoverable }
      : {}),
  });
  return {
    state: {
      ...state,
      ...slice,
    },
    effects,
  };
}

function handleResumeFailed(
  state: CodeSessionState,
  event: { reason?: string; stale_session_id?: string },
): { state: CodeSessionState; effects: Effect[] } {
  // tugcode emits `resume_failed` and exits; the bridge promotes
  // EOF to a terminal `ResumeFailed` outcome and broadcasts
  // `SESSION_STATE = errored { detail: "resume_failed" }`. Set
  // `lastError` here so the card-side observer (clear binding,
  // re-present picker with notice) can read both the cause and the
  // human-readable reason; the phase flip to `errored` arrives via
  // the subsequent `session_state_errored` event.
  const parts: string[] = [];
  if (event.reason) parts.push(event.reason);
  if (event.stale_session_id) parts.push(`stale id ${event.stale_session_id}`);
  const message = parts.length > 0 ? parts.join("; ") : "resume failed";
  return {
    state: {
      ...state,
      lastError: {
        cause: "resume_failed",
        message,
        at: Date.now(),
      },
    },
    effects: [],
  };
}

/**
 * Re-seed a fresh store's queue with sends stranded by the disposal of
 * the previous store for this card.
 *
 * Guarded on an empty queue: seeding must never displace something the
 * user submitted to the new store in the meantime. The entries keep
 * their original `queuedAt`, so the flushed turn's row is dated to the
 * moment the user actually hit submit rather than to the recovery.
 */
function handleSeedQueuedSends(
  state: CodeSessionState,
  event: SeedQueuedSendsEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (event.sends.length === 0 || state.queuedSends.length > 0) {
    return { state, effects: [] };
  }
  const seeded: CodeSessionState = {
    ...state,
    queuedSends: event.sends.map((s) => ({
      content: [...s.content],
      text: s.text,
      atoms: [...s.atoms],
      turnKey: s.turnKey,
      origin: s.origin,
      queuedAt: s.queuedAt,
      // The hold rides across the disposal with the words. A card that
      // lost its store while the network was down inherits a prompt that
      // is still waiting for the network, not one about to be sent into
      // it.
      held: s.held,
      // So does a message already on the wire. A reconnect disposes the card
      // and seeds its next store while claude still holds the message, and
      // an entry seeded as unsent would be flushed to claude a second time
      // at the replay's end. Waiting, it is settled the way it would have
      // been: by the bracket that shows claude took it in, by claude's own
      // report, or, when the bracket ends with nothing running, as unsent
      // again ({@link unsendWhatClaudeDoesNotHold}).
      ...(s.sent === true ? { sent: true as const } : {}),
      ...(s.withdrawing === true ? { withdrawing: true as const } : {}),
    })),
  };
  // A store seeded before its replay drains the queue at that replay's
  // end. One seeded after it — a directory change hands its queue over
  // once the new session's transcript is ready — has no later boundary
  // that would reach the queue, so an idle store flushes it now.
  if (
    state.replayEverCompleted &&
    (state.phase === "idle" || state.phase === "errored") &&
    !headIsHeld(seeded) &&
    !sessionIsGone(seeded)
  ) {
    return flushQueuedHeadResult(
      seeded,
      seeded.scratch,
      seeded.committedMsgIds,
      seeded.sessionInitTokens,
      [],
      {},
    );
  }
  return { state: seeded, effects: [] };
}

/**
 * The host's path went to `satisfied` — the one release a held prompt can get
 * while nothing else is happening ([P10]).
 *
 * With no turn in flight there are no `api_retry` frames and no stream
 * events, so this transition is the only event available. It is a nudge and
 * not an assurance — a captive portal reports the same thing — so the release
 * is optimistic: the send finds out for itself, and if it fails the turn's
 * own retries raise the overlay again and the next submission holds.
 *
 * Release is a state change. The send that follows is the ordinary flush,
 * reached here because an idle card has no later boundary that would reach
 * it: every other flush hangs off a turn ending, and there is no turn.
 */
function handleNetworkPathSatisfied(
  state: CodeSessionState,
  _event: NetworkPathSatisfiedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const released = releaseHeldSends(state.queuedSends);
  if (released === state.queuedSends) return { state, effects: [] };
  const next = { ...state, queuedSends: released };
  if ((state.phase !== "idle" && state.phase !== "errored") || waitsOnClaude(state) || sessionIsGone(state)) {
    // Mid-turn: the entries are unheld now and the turn's own end flushes
    // the head, exactly as it does for an ordinary queued send. A gone
    // session is written nothing; the card's next one inherits the queue.
    return { state: next, effects: [] };
  }
  return flushQueuedHeadResult(
    next,
    next.scratch,
    next.committedMsgIds,
    next.sessionInitTokens,
    [],
    {},
  );
}

function handleTransportClose(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotence: a duplicate close from the lifecycle (e.g., a stray
  // dispatch during teardown) on an already-offline state is a no-op.
  // Returning the same state reference keeps `getSnapshot()`
  // reference-stable for `useSyncExternalStore`.
  if (state.transportState === "offline") {
    return { state, effects: [] };
  }

  // Transport-state takes precedence over the cold-boot preflight
  // beat: if the wire goes down (or starts restoring) the preflight
  // banner has nothing left to bridge to, so cancel and clear. The
  // dwell and soft-budget timers are scoped to the active replay
  // window itself; they survive a transport blip and let the live
  // replay outcome (or a subsequent replay_started) clear them.
  const wasPreflightActive = state.replayPreflightActive;
  const cancelPreflightEffect: Effect[] = wasPreflightActive
    ? [{ kind: "cancel_timer", name: "preflight" }]
    : [];
  const preflightCleared = wasPreflightActive
    ? { replayPreflightActive: false }
    : {};

  // Any aborted CASE A cycles whose `turn_complete(error)` had not
  // yet arrived will never arrive — the wire is dead and the next
  // `transport_open` brings up a fresh connection with no memory of
  // the prior cycles. Letting `pendingCaseAEchoes` carry across the
  // close would falsely suppress the first live `turn_complete(error)`
  // after reconnect (e.g. a real claude error on a new turn).
  const caseAEchoesCleared = state.pendingCaseAEchoes !== 0
    ? { pendingCaseAEchoes: 0 }
    : {};

  // Transport-downtime timer: opening the non-online interval. The
  // entry-side timestamp is set when the transport first leaves
  // `online` (whether to `offline` or `restoring`). Idempotent — if
  // it's already set (e.g. `online → restoring → offline` skipping
  // settled), preserve it: the user never returned to online.
  const transportClock =
    state.transportNonOnlineSince === null
      ? { transportNonOnlineSince: Date.now() }
      : {};

  // A shadowed bracket dies with the wire: its `replay_complete` is never
  // coming, and the reconnect's own resume replays from a settled phase.
  const shadow = liftReplayShadow(state);
  const shadowCleared =
    shadow.state === state
      ? {}
      : {
          replayShadowActive: false,
          replayShadowSnapshot: false,
          replayShadowInert: false,
          replayShadowInflight: false,
        };
  const cancelShadowEffect = shadow.effects;

  // A close marks the wire offline and ends nothing. Per [D06] the offline
  // transportState gates submit for every card, and `lastError` is left
  // untouched: a wire blip is not breakage.
  //
  // A turn in flight is HELD, not ended — the reversal of [D06]'s rule that
  // a close killed the turn ([B05] of the reload-reasons brief). The rule
  // was right while every reconnect rebuilt the card, but a reconnect to the
  // same tugcast keeps the card's stores, and tugcode ran the turn on
  // through the drop. The reconnect decides the turn's fate: the same server
  // is asked for the turn as it now stands (`request_inflight`) and its
  // snapshot continues or completes it, or says there is no turn and the
  // card ends it as `transport_lost` (`endTurnAsTransportLost`); a restarted
  // server takes the card's stores with it.
  //
  // A replay window is not a turn, and is not held: its `replay_complete`
  // will never come on the dead wire, so the card leaves `replaying` for
  // `errored` as it always has, and the reconnect reads it again.
  const offline = {
    transportState: "offline" as const,
    ...preflightCleared,
    ...caseAEchoesCleared,
    ...transportClock,
    ...shadowCleared,
  };
  if (state.phase === "replaying") {
    const ended = endTurnAsTransportLost(state);
    return {
      state: { ...ended.state, ...offline },
      effects: [...ended.effects, ...cancelPreflightEffect, ...cancelShadowEffect],
    };
  }
  return {
    state: { ...state, ...offline },
    effects: [...cancelPreflightEffect, ...cancelShadowEffect],
  };
}

/**
 * Drop the cycle a reconcile ended: tugcast says the turn has ended, a
 * catch-up has closed with the cycle still standing, and the card does not
 * know what the turn did. So nothing is committed — a partial turn would hold
 * the turn's msg ids and the next catch-up's dedupe would then refuse the
 * whole turn when it comes back — and the card goes to `idle`, as a catch-up
 * answer that supersedes a cycle leaves it. The queue is kept: those are
 * messages the user asked to deliver, and the catch-up the reconcile asks
 * flushes its head when it ends.
 */
export function endTurnAsReconciled(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  const endedAt = Date.now();
  return {
    state: {
      ...state,
      phase: "idle",
      activeMsgId: null,
      scratch: withoutPendingTurnScratch(state),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: null,
      wakeTrigger: null,
      // The per-interrupt flags and both stall flags ride the reset.
      ...resetPerTurnTelemetry(),
      ...closeTurnPauseSegments(state, endedAt),
    },
    effects: [
      { kind: "clear-inflight" },
      { kind: "cancel_timer", name: "interrupt_silence" },
      { kind: "cancel_timer", name: "stream_stall" },
    ],
  };
}

/**
 * End a held turn as `transport_lost`: tugcode, asked after a reconnect to
 * the same tugcast for the turn as it now stands, answered that it has
 * none — the process the turn ran in is gone. Commits a TurnEntry with
 * `turnEndReason: "transport_lost"` so the transcript records what
 * happened (and the chrome can show the failure mode) instead of leaving
 * an orphaned in-flight cell behind, and moves the card to `errored`.
 */
function endTurnAsTransportLost(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  const endedAt = Date.now();
  const transportLostCommit: Effect[] = [];
  let perTurnReset: Partial<CodeSessionState> = {};
  if (state.pendingTurn !== null) {
    const msgId = state.activeMsgId ?? `transport-lost-${state.pendingTurn.turnKey}`;
    if (!state.committedMsgIds.has(msgId)) {
      // Transport-lost commits never come from replay (replay never
      // synthesizes a transport_lost reason); the live derivation is
      // always the source.
      const entry = foldContinuation(
        state.pendingTurn,
        buildTurnEntry(state, msgId, "transport_lost", endedAt, undefined),
      );
      transportLostCommit.push({ kind: "append-transcript", entry });
      transportLostCommit.push({ kind: "clear-inflight" });
      const committedMsgIds = new Set(state.committedMsgIds);
      committedMsgIds.add(msgId);
      perTurnReset = {
        committedMsgIds,
        lastLiveCommit: entry,
        activeMsgId: null,
        scratch: withoutPendingTurnScratch(state),
        toolUseStartedAt: new Map(),
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        pendingTurn: null,
        // `queuedSends` is deliberately absent from this reset. Every
        // other member of it belongs to the turn that just died and is
        // correctly discarded; the queue belongs to the *user* — those
        // are messages they typed and asked to deliver. Dropping them
        // on a wire blip is silent data loss with nothing to mark it.
        ...resetPerTurnTelemetry(),
        // Same per-turn-boundary close as `handleTurnComplete`:
        // close awaiting + interrupt segments into their arrays so
        // the just-lost turn's pause history is complete. The
        // transport segment is deliberately left open — the
        // disconnect that lost the turn is still live.
        ...closeTurnPauseSegments(state, endedAt),
      };
    }
  }

  // Non-idle: flip phase to errored and record `transportState =
  // "offline"`. The card observer reads phase to surface "errored";
  // submit gating reads the conjunction of phase ∈ {idle, errored} and
  // transportState. `wakeTrigger` is cleared unconditionally — after
  // transport-lost there is no active wake; the bracket-close
  // (`turn_complete`) will not arrive on the dead wire.
  //
  // No `lastError` is stamped. The banner is the one surface allowed
  // to lock the card body, and it is reserved for breakage that does
  // not heal itself — a wire blip does not qualify. The condition is
  // already fully represented without it: `transportState = "offline"`
  // raises the non-blocking "Reconnecting…" bulletin and gates
  // `canSubmit` on its own. A stamp here would also be *sticky*, since
  // nothing on the recovery path clears it — worst exactly in the case
  // where the wire never comes back.
  //
  // `enterErrored(null)` is that "no stamp": the shared terminal slice
  // carries the phase, the wake clear, and the per-interrupt clears, and
  // leaves `lastError` exactly as it stood. It is spread after
  // `perTurnReset` because the two agree on every field they share — the
  // reset's `closeTurnPauseSegments` already nulls the open interrupt
  // segment after folding it into `interruptInFlightIntervals`, which the
  // slice does not touch.
  const { slice: erroredSlice, effects: erroredEffects } = enterErrored(null);
  return {
    state: {
      ...state,
      ...perTurnReset,
      ...erroredSlice,
    },
    effects: [
      ...erroredEffects,
      ...transportLostCommit,
    ],
  };
}

function handleTransportOpen(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // [D08] no-op when already online. The lifecycle layer already
  // gates `connectionDidReconnect` on having seen a prior close, so a
  // `transport_open` against `online` would be a duplicate dispatch
  // (or a bootstrap-time event that arrived before any close). Return
  // the same state ref so subscribers don't observe a churn.
  if (state.transportState === "online") {
    return { state, effects: [] };
  }
  // `transportNonOnlineSince` is not closed here — we're still
  // non-online (just transitioning offline → restoring) and the
  // interval continues until `handleTransportSettled` returns to
  // `online`. Defensive: if the timer wasn't set (transport_open
  // observed without a prior close on this side), open it now so the
  // restoring window counts toward downtime correctly.
  const transportClock =
    state.transportNonOnlineSince === null
      ? { transportNonOnlineSince: Date.now() }
      : {};
  return {
    state: {
      ...state,
      transportState: "restoring",
      ...clearedTransportError(state),
      ...transportClock,
    },
    effects: [],
  };
}

/**
 * Drop a `transport_closed` error on the recovery edge, and only that
 * cause.
 *
 * States the invariant positively where a reader will look for it — a
 * recovered transport has no transport error — rather than leaving it
 * to rest on the absence of a stamp elsewhere. It also catches any
 * such error that predates this rule or arrives from a path the
 * transport-close handler does not cover: nothing that the recovery
 * disproves should outlive it.
 *
 * Every other cause is deliberately untouched. A `session_state_errored`
 * that merely happened to coincide with an outage is real breakage and
 * survives the reconnect.
 */
function clearedTransportError(
  state: CodeSessionState,
): Partial<CodeSessionState> {
  return state.lastError?.cause === "transport_closed"
    ? { lastError: null }
    : {};
}

/**
 * Drop a `wire_error` banner on the rotation edge, and only that cause.
 *
 * A rotation is the wheel's deliberate act: it retires one claude and
 * announces a fresh one, so a wire-level error frame raised on the retired
 * process describes a line the rotation has already closed. The banner is the
 * one surface that locks the card body, and it has no other path off a
 * superseded line — a `turn_complete(success)` for that line will never
 * arrive, and a rotation with no prompt opens no turn to clear it. Same rule
 * as {@link clearedTransportError}: nothing the fresh session disproves
 * should outlive it.
 *
 * Every other cause is untouched. A `session_state_errored` from the crash
 * budget is about the card's process supervision, which a rotation does not
 * replace, and the two ownership causes are about the binding.
 *
 * **Live rotations only.** A `replay_stage` divider reaches the same handler,
 * and it redraws a rotation that already happened rather than performing one —
 * so it supersedes nothing and disproves nothing. Without this gate a banner's
 * survival across a bridge respawn would turn on whether the replayed
 * transcript happened to contain a stage divider, which is no rule at all.
 *
 * Returns the state itself when there is nothing to clear, so a quiescent
 * rotation costs no snapshot identity ([L02]).
 */
function clearedWireError(state: CodeSessionState): CodeSessionState {
  return state.phase !== "replaying" && state.lastError?.cause === "wire_error"
    ? { ...state, lastError: null }
    : state;
}

/**
 * The transcript host's first settle after the initial resume replay.
 * Monotonic and idempotent: a second call (the host's settle bound firing
 * after a real settle, or a reconnect's settle) returns the same state ref
 * so no subscriber churns.
 */
function handleColdRevealSettled(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.coldRevealSettled) return { state, effects: [] };
  return { state: { ...state, coldRevealSettled: true }, effects: [] };
}

function handleTransportSettled(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Idempotence: settling while already online is a no-op. The
  // `cardSessionBindingStore` subscription path may dispatch this on
  // first bind even when `transportState` was already `online`
  // (initial mount, no transport_close had been observed); skipping
  // the churn keeps the snapshot ref stable.
  if (state.transportState === "online") {
    return { state, effects: [] };
  }
  // Close the transport-downtime interval and fold the elapsed time
  // into both the scalar accumulator and the per-turn intervals
  // array; increment the reconnect counter. If `transportNonOnlineSince`
  // was somehow null (defensive — both transport_close and
  // transport_open set it), the helper is a no-op and only the
  // reconnect count moves.
  return {
    state: {
      ...state,
      transportState: "online",
      ...clearedTransportError(state),
      ...closeTransportDowntimeInterval(state),
      transportReconnectCount: state.transportReconnectCount + 1,
    },
    effects: [],
  };
}

/**
 * Whether a turn is open on this store — the phases from which a
 * terminal event still has something to kill. `awaiting_approval` counts:
 * the turn is blocked on the user but very much alive, and a supervisor
 * that has forgotten the session will never deliver its `turn_complete`.
 */
function isLiveTurnPhase(state: CodeSessionState): boolean {
  switch (state.phase) {
    case "submitting":
    case "awaiting_first_token":
    case "streaming":
    case "tool_work":
    case "awaiting_approval":
    case "waking":
      return true;
    case "idle":
    case "errored":
    case "replaying":
      return false;
  }
}

function handleSessionUnknown(
  state: CodeSessionState,
  event: SessionUnknownEvent,
  catchUpStood: boolean,
): { state: CodeSessionState; effects: Effect[] } {
  // The wire frame carries `tug_session_id` (`build_session_unknown_frame`
  // in `agent_supervisor/mod.rs`), so `acceptFrame`'s tsid match already
  // routed it here: this notice is about THIS card, whatever phase it is
  // in. Accept it from any live turn rather than only the two
  // waiting-for-first-token phases — the supervisor has forgotten the
  // session, so no `turn_complete` is ever coming, and dropping the
  // notice strands a `streaming` / `tool_work` turn live forever with a
  // bowing in-flight indicator and no event left to stop it.
  //
  // A settled card errors too when a catch-up stood: its ask reached a
  // session the supervisor has forgotten, and a card left `idle` would flush
  // its queue to that session at the next boundary.
  if (!isLiveTurnPhase(state) && !catchUpStood) {
    return { state, effects: [] };
  }
  const message = event.detail ?? "session unknown to supervisor";
  const { slice, effects } = enterErrored({
    cause: "session_unknown",
    message,
    at: Date.now(),
  });
  return {
    state: {
      ...state,
      ...slice,
    },
    effects,
  };
}

function handleSessionNotOwned(
  state: CodeSessionState,
  event: SessionNotOwnedEvent,
  catchUpStood: boolean,
): { state: CodeSessionState; effects: Effect[] } {
  // The rejection names the session whose write it killed (`router.rs`'s
  // `InputDecision::NotOwned`), so `acceptFrame`'s tsid match already
  // routed it here. Accept it from any live turn: a rejected write is the
  // only notice that write is ever getting, and the approval / interrupt
  // / mode writes all leave the phase somewhere past the
  // waiting-for-first-token window the old self-routing gate could see.
  // A settled card errors too when a catch-up stood, as for
  // `session_unknown`: its ask was refused, and nothing may follow it.
  if (!isLiveTurnPhase(state) && !catchUpStood) {
    return { state, effects: [] };
  }
  const message = event.detail ?? "session not owned by this client";
  const { slice, effects } = enterErrored({
    cause: "session_not_owned",
    message,
    at: Date.now(),
  });
  return {
    state: {
      ...state,
      ...slice,
    },
    effects,
  };
}

// ---------------------------------------------------------------------------
// Replay bracket handlers (replay_started / replay_complete /
// add_user_message)
// ---------------------------------------------------------------------------

/**
 * Open a replay window. Entered only from `idle` or `errored`. The `errored` case is the
 * explicit invariant: a previously-errored card whose
 * `spawn_session_ok` cleared the error before replay began would
 * already be `idle` by the time `replay_started` lands; this branch
 * exists in case the supervisor sequences differently.
 *
 * Any other phase means a live turn is in flight, and the bracket is
 * **shadowed** rather than entered or refused: `replayShadowActive`
 * rises, the live phase and cycle are untouched, and the replay's frames
 * are set aside at `reduce` until `replay_complete` lifts the shadow. A
 * live card already holds everything the bracket would rehydrate, and the
 * bracket's in-flight snapshot is the cycle in hand, so nothing is lost by
 * not entering it — whereas refusing it let the replayed frames through
 * the live handlers, which wiped the cycle ([F02], 2026-10-16). A
 * `replay_started` inside an open bracket (`replaying`) is still a
 * supervisor fault and is dropped as before.
 *
 * A bracket marked `inflight_only` answers `request_inflight`: tugcode's
 * snapshot of the turn as it now stands, for a card that holds every
 * committed turn already ([B05] of the reload-reasons brief). It is never
 * entered — entering a replay window rebuilds the transcript from what the
 * bracket carries, and this one carries a single turn. A live card shadows
 * it as above; an idle or errored card, whose turn ended before the bracket
 * arrived, shadows it inert and keeps nothing from it.
 *
 * A bracket is a catch-up's answer only when it names an ask still owed one
 * (`ask_id`, {@link CatchUpState.asks}). Any other bracket arriving while a
 * catch-up waits — a cold-boot read, a read somebody else asked for — is
 * shadowed, inert on a settled card, so it neither stands in for the answer nor
 * re-bases the window, and the ask stands behind it ({@link CatchUpState.behind}).
 *
 * A bracket naming an ask the card let go ({@link CatchUpState.letGo}) is
 * shadowed too, whatever stands: its ask was passed over by a later one's
 * answer, or given up with its session, so nobody waits on it, and entered it
 * would re-base the window as a read the card never asked.
 */
function handleReplayStarted(
  state: CodeSessionState,
  event: ReplayStartedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const named = askNamed(state, event.ask_id);
  const wasLetGo = named === null && event.ask_id !== undefined && state.catchUp.letGo.includes(event.ask_id);
  const lastBracket = { askId: event.ask_id ?? null, inflight: event.inflight_only === true };
  if (state.phase === "replaying") {
    if (state.catchUp.stage === "asked" && state.catchUp.reask && named !== null) {
      // The re-ask of a bracket the card slept inside. Its committed turns
      // stand and the new bracket's repeats of them dedupe by msg-id; only the
      // turn it was part-way through is set down, for the bracket to bring
      // back whole. What the old bracket said since the reveal goes too: the
      // new one carries it.
      return {
        state: {
          ...moveCatchUp(state, "open", {
            held: [],
            openWindow: state.catchUp.askedWindow,
            askedWindow: null,
            ...answerTo(state, named),
            lastBracket,
          }),
          pendingTurn: null,
          activeMsgId: null,
          scratch: new Map(),
          toolUseStartedAt: new Map(),
          pendingApproval: null,
          pendingQuestion: null,
          waitingQuestions: [],
          prevPhase: null,
          bracketMendsTranscript: bracketBuildsTranscript(state),
        },
        effects: [{ kind: "cancel_timer", name: "catch_up" }],
      };
    }
    devLog.warn("code-session-store", `replay_started in unexpected phase ${state.phase}; dropping`);
    return { state, effects: [] };
  }
  const settled = state.phase === "idle" || state.phase === "errored";
  // The bracket a catch-up asked for, by name. It is entered whatever stands:
  // the frames set aside since the ask are in it, and a shadow that rose since
  // (an `inflight_only` bracket over the card's turn) gives way to it. Late —
  // after the deadline, or a second answer after the first — it is entered
  // only on a settled card: a live one has taken up its turn again from what
  // was set aside, and shadows it.
  const answersCatchUp =
    event.inflight_only !== true && named !== null && (state.catchUp.stage === "asked" || settled);
  // Another bracket while the catch-up waits is not its answer, and the ask
  // may be dropped while it runs.
  const aheadOfAsk = state.catchUp.stage === "asked" && !answersCatchUp;
  const catchUp: CatchUpState = {
    ...state.catchUp,
    lastBracket,
    behind: aheadOfAsk && !lastBracket.inflight ? { askId: lastBracket.askId } : state.catchUp.behind,
    letGo: wasLetGo ? state.catchUp.letGo.filter((id) => id !== event.ask_id) : state.catchUp.letGo,
  };
  // A catch-up over a cycle the card held through its sleep is entered, not
  // shadowed: a shadow sets the bracket's committed turns aside, and a turn
  // that ended while the card slept is one of them, with no snapshot to stand
  // in for it. Entering supersedes the cycle with the bracket's own account
  // of that turn, committed or in flight.
  const supersedesCycle = !settled && answersCatchUp;
  if ((!settled && !supersedesCycle) || event.inflight_only === true || aheadOfAsk || wasLetGo) {
    devLog.warn(
      "code-session-store",
      aheadOfAsk
        ? "a bracket not the catch-up's opened while it waits; setting it aside"
        : wasLetGo
          ? "a bracket naming an ask let go opened; setting it aside"
          : settled
            ? `inflight-only replay_started in settled phase ${state.phase}; setting it aside`
            : `replay_started in live phase ${state.phase}; shadowing the bracket`,
    );
    return {
      state: {
        ...state,
        catchUp,
        replayShadowActive: true,
        replayShadowInert: settled,
        replayShadowInflight: event.inflight_only === true && !settled,
      },
      effects: [
        {
          kind: "schedule_timer",
          name: "replay_shadow",
          ms: REPLAY_SHADOW_DEADLINE_MS,
          fire: { type: "tick_replay_shadow" },
        },
      ],
    };
  }
  const opened =
    answersCatchUp && named !== null
      ? moveCatchUp(
          state,
          "open",
          {
            held: [],
            openWindow: state.catchUp.askedWindow,
            askedWindow: null,
            ...answerTo(state, named),
            lastBracket,
          },
          event.ask_id,
        )
      : { ...state, catchUp: { ...catchUp, openWindow: state.catchUp.askedWindow, askedWindow: null } };
  const liftsShadow = supersedesCycle || (answersCatchUp && state.replayShadowActive);
  return {
    state: {
      ...opened,
      phase: "replaying",
      // A bracket rewrites the transcript under the card; the turn last
      // committed live may not survive it, so no follow-on reopens it.
      lastLiveCommit: null,
      // Clear pendingTurn defensively — replay should never observe
      // one (idle/errored have it null), but a future caller that
      // drives `send` then `replay_started` synchronously would
      // otherwise leak the pending turn into the first replayed
      // turn's commit.
      pendingTurn: null,
      // Same defensive clear for any in-flight scratch.
      activeMsgId: null,
      scratch: new Map(),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      // The engine offers a question still open again once the bracket closes.
      pendingQuestion: null,
      waitingQuestions: [],
      prevPhase: null,
      // Clear lastReplayResult — the new window is the new outcome.
      lastReplayResult: null,
      bracketMendsTranscript: bracketBuildsTranscript(state),
      // Replay-clock: opening a replay window clears preflight (its
      // job is done) and the prior window's timeout-dwell (the new
      // window supersedes the prior outcome). Soft-budget starts
      // false and the dispatch loop schedules the soft-budget timer
      // via the effect below.
      replayPreflightActive: false,
      replaySoftBudgetElapsed: false,
      replayTimeoutDwellActive: false,
      ...(supersedesCycle
        ? {
            interruptInFlight: false,
            stopStalled: false,
            streamStalled: false,
          }
        : {}),
      ...(liftsShadow
        ? {
            replayShadowActive: false,
            replayShadowSnapshot: false,
            replayShadowInert: false,
            replayShadowInflight: false,
          }
        : {}),
    },
    effects: [
      { kind: "cancel_timer", name: "preflight" },
      { kind: "cancel_timer", name: "timeout_dwell" },
      ...(supersedesCycle ? [{ kind: "clear-inflight" as const }] : []),
      ...(liftsShadow ? [{ kind: "cancel_timer" as const, name: "replay_shadow" as const }] : []),
      ...(answersCatchUp ? [{ kind: "cancel_timer" as const, name: "catch_up" as const }] : []),
      {
        kind: "schedule_timer",
        name: "soft_budget",
        ms: REPLAY_SOFT_BUDGET_MS,
        fire: { type: "tick_soft_budget" },
      },
    ],
  };
}

/**
 * Whether a bracket entered now is one the card builds its whole transcript
 * from. Only a card holding no committed turn does: a turn already held keeps
 * its first copy when a replay repeats it (`committedMsgIds`), so a bracket
 * read over held turns cannot mend a hole in one, and a load-previous or a
 * catch-up brings only the turns before or after them.
 */
function bracketBuildsTranscript(state: CodeSessionState): boolean {
  return state.committedMsgIds.size === 0 && !state.replayPrependActive;
}

/**
 * tugcast refused a frame of this card's transcript for its size. The card
 * stands as it is, known to be missing something, and the bracket it fell in
 * can no longer clear that.
 *
 * A batch refused under a shadow is no loss: the shadow was setting the batch
 * aside, since the card holds what it carries. The one shadowed bracket with
 * news in it answers `request_inflight`, so a batch of that one counts.
 */
function handleTranscriptFrameRefused(
  state: CodeSessionState,
  event: TranscriptFrameRefusedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.replayShadowActive && !state.replayShadowInflight && event.frameType === "replay_batch") {
    return { state, effects: [] };
  }
  return { state: { ...state, transcriptIncomplete: true, bracketMendsTranscript: false }, effects: [] };
}

/**
 * Close a replay window. Always returns to `idle` and populates
 * `lastReplayResult` with the success or error variant. Idempotent:
 * a stray `replay_complete` outside `replaying` is logged and
 * dropped so the normal idle / errored state isn't perturbed. A close
 * under a shadow lifts it and records nothing: the bracket was never
 * entered, so it has no outcome, no window and no banner.
 *
 * One close under a shadow does more: an `inflight_only` bracket over a
 * held turn that closes without a snapshot. tugcode, asked for the turn as
 * it now stands, had none — the process it ran in is gone — so the turn the
 * card held through the reconnect is ended as `transport_lost`.
 */
function handleReplayComplete(
  state: CodeSessionState,
  event: ReplayCompleteEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.replayShadowActive) {
    const ownerless =
      state.replayShadowInflight && !state.replayShadowSnapshot && state.pendingTurn !== null;
    const lifted = liftReplayShadow(state);
    // A bracket that opened ahead of a catch-up's ask has closed before the
    // answer: the ask may have been dropped while it ran.
    const again = askAgainIfBehind(lifted.state, event, []);
    if (again !== null) return { state: again.state, effects: [...lifted.effects, ...again.effects] };
    if (!ownerless) return lifted;
    const ended = endTurnAsTransportLost(lifted.state);
    return { state: ended.state, effects: [...lifted.effects, ...ended.effects] };
  }
  if (state.phase !== "replaying") {
    devLog.warn("code-session-store", `replay_complete in unexpected phase ${state.phase}; dropping`);
    return { state, effects: [] };
  }
  // Cancelled load-previous: the bracket was aborted in flight. Discard
  // the staged older batch and return to idle with the prior window and
  // last-result untouched — nothing was committed, so this is not a new
  // outcome (no banner, no window change). A load-previous always runs
  // from a fully-loaded idle card, so there is no in-flight cycle to
  // preserve.
  if (event.aborted === true) {
    return {
      state: {
        ...state,
        phase: "idle",
        activeMsgId: null,
        scratch: new Map(),
        toolUseStartedAt: new Map(),
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        pendingTurn: null,
        replayPrependActive: false,
        replayEverCompleted: true,
        replayPreflightActive: false,
        replaySoftBudgetElapsed: false,
        replayTimeoutDwellActive: false,
      },
      effects: [
        { kind: "cancel_timer", name: "preflight" },
        { kind: "cancel_timer", name: "soft_budget" },
        { kind: "discard-prepend" },
      ],
    };
  }
  const lastReplayResult: LastReplayResult = event.error
    ? {
        kind: event.error.kind,
        message: event.error.message,
        count: event.count,
        at: Date.now(),
      }
    : {
        kind: "success",
        message: "",
        count: event.count,
        at: Date.now(),
      };
  // Recency-window metadata: present only on a windowed replay. When
  // absent (a full / legacy / error replay) keep whatever the prior
  // window recorded rather than nulling it.
  const replayWindow: ReplayWindowMeta | null =
    // A catch-up's turns continue the transcript, so the window keeps its
    // start and what lies older; only the total moves. A re-asked read's
    // bracket closes as the read would have, and so does an answer that
    // crossed a rotation: the card's start was counted in the session it
    // slept in, and the bracket reports the tip's, which it sent whole.
    state.catchUp.stage === "open" &&
    state.catchUp.answering !== null &&
    state.catchUp.answering.keepsWindow &&
    !state.catchUp.crossedStage
      ? state.replayWindow === null
        ? null
        : {
            ...state.replayWindow,
            totalTurns: Math.max(state.replayWindow.totalTurns, event.totalTurns ?? 0),
          }
      : typeof event.firstLoadedTurnIndex === "number" &&
          typeof event.totalTurns === "number"
      ? {
          firstLoadedTurnIndex: event.firstLoadedTurnIndex,
          totalTurns: event.totalTurns,
          hasOlder: event.hasOlder === true,
        }
      : state.replayWindow;
  // Replay-clock: closing the window cancels preflight (defensive — it
  // would already be cleared by the preceding replay_started) and the
  // soft-budget timer. A timeout outcome opens the timeout-dwell timer
  // so the banner copy lingers briefly before dismissing.
  const isTimeout = lastReplayResult.kind === "replay_timeout";
  const effects: Effect[] = [
    { kind: "cancel_timer", name: "preflight" },
    { kind: "cancel_timer", name: "soft_budget" },
  ];
  // A load-previous bracket staged its older turns; commit them to the
  // front of the transcript now that the bracket has closed.
  if (state.replayPrependActive) {
    effects.push({ kind: "flush-prepend" });
  }
  if (isTimeout) {
    effects.push({
      kind: "schedule_timer",
      name: "timeout_dwell",
      ms: REPLAY_TIMEOUT_DWELL_MS,
      fire: { type: "tick_timeout_dwell_done" },
    });
  }

  // Never-drop chain link 13: if `pendingTurn` survived the bracket,
  // the in-flight snapshot's `add_user_message` landed without a
  // matching `turn_complete` (the live tail is still streaming).
  // Preserve `pendingTurn` + scratch, transition to `streaming` so
  // post-bracket live deltas continue to accumulate, and let the
  // eventual live `turn_complete` commit the TurnEntry naturally.
  // Without this preservation, replay_complete wipes the cycle and
  // post-bracket deltas land in `idle` (which `handleTextDelta`'s
  // phase guard rejects), the user sees no inflight indicator after
  // HMR-mid-stream, and the response never auto-syncs.
  //
  // Dialog-survival sibling: if the snapshot also re-emitted a
  // `control_request_forward` (tugcode replays any pending
  // `can_use_tool` from `pendingControlRequests` on resume), the
  // forward stashed `pendingApproval` / `pendingQuestion` while the
  // phase guard kept us in `replaying`. The right post-bracket
  // landing is `awaiting_approval` — not `streaming` — so the
  // permission / question dialog reappears and the awaiting-approval
  // clock starts now (the user wasn't actually waiting during the
  // replay window). Without this branch, the rehydrated dialog
  // fields would be wiped below and the user sees only the empty
  // streaming indicator.
  if (state.pendingTurn !== null) {
    const hasPendingDialog =
      state.pendingApproval !== null || questionHoldsTurn(state.pendingQuestion);
    if (hasPendingDialog) {
      // `prevPhase` is what `handleRespondApproval` / `handleRespondQuestion`
      // restore to once the user resolves the dialog. The live flow's
      // forward landed at `tool_work` (the `tool_use` for the gated
      // tool flipped phase there before the SDK control_request
      // arrived), so the post-resolve phase MUST be `tool_work` —
      // it is the only phase that accepts the subsequent `tool_result`
      // (`handleToolResult` drops the event outside `tool_work` /
      // `replaying`). The snapshot path synthesised a `tool_use` for
      // the same toolUseId during the bracket, so the scratch has
      // the pending entry waiting for the result. Restoring to
      // `streaming` here would drop the live `tool_result` and the
      // tool block would dangle in its pending state forever.
      return {
        state: {
          ...state,
          phase: "awaiting_approval",
          prevPhase: "tool_work",
          pendingApproval: state.pendingApproval,
          pendingQuestion: state.pendingQuestion,
          awaitingApprovalSince: state.awaitingApprovalSince ?? Date.now(),
          lastReplayResult,
          replayWindow,
          replayPrependActive: false,
          replayEverCompleted: true,
          replayPreflightActive: false,
          replaySoftBudgetElapsed: false,
          replayTimeoutDwellActive: isTimeout,
        },
        effects,
      };
    }
    return {
      state: {
        ...state,
        phase: "streaming",
        // activeMsgId stays as whatever the snapshot's
        // assistant_text set (claude's id for the in-flight
        // message). scratch preserved as-is. pendingTurn preserved
        // as-is.
        pendingApproval: null,
        ...questionsPastTheTurn(state),
        prevPhase: null,
        lastReplayResult,
        replayWindow,
        replayPrependActive: false,
        replayEverCompleted: true,
        replayPreflightActive: false,
        replaySoftBudgetElapsed: false,
        replayTimeoutDwellActive: isTimeout,
      },
      effects,
    };
  }

  // No surviving in-flight cycle: clean replay terminates to idle.
  const replayBookkeeping: Partial<CodeSessionState> = {
    lastReplayResult,
    replayWindow,
    replayPrependActive: false,
    replayEverCompleted: true,
    replayPreflightActive: false,
    replaySoftBudgetElapsed: false,
    replayTimeoutDwellActive: isTimeout,
  };

  // A queue waiting at the end of a replay is a turn boundary too, and
  // it is the ONLY trigger this path will ever get: the queue-flush
  // everywhere else hangs off a `turn_complete`, and on this path there
  // is no prior turn to complete. This is how a send that was stranded
  // by a transport close and carried across the rebind finally reaches
  // the wire — without the flush here the stash would refill the store
  // and then sit there forever, which is worse than no stash at all.
  // Held stays held across a replay, for the cancel branch's reason: a
  // bracket closing is JSONL off the local disk and proves nothing about the
  // network. The release comes from a stream event, a completed turn, or the
  // host's path transition, and until one of those lands the words wait.
  //
  // A message sent at Return that the bracket did not show taken in, with no
  // turn left running, is one claude does not hold: an idle claude runs what
  // it holds at once, and the bracket carries what it ran. That is the claude
  // of a reconnect that outlived the one the message was written to, so the
  // message is unsent again and this flush gives it to the claude that is
  // there. A load-previous page proves nothing about the live session, and
  // leaves the queue as it was.
  const settled = state.replayPrependActive ? state : unsendWhatClaudeDoesNotHold(state);
  if (settled.queuedSends.length > 0 && !headIsHeld(settled) && !sessionIsGone(settled)) {
    return flushQueuedHeadResult(
      settled,
      new Map(),
      settled.committedMsgIds,
      settled.sessionInitTokens,
      effects,
      replayBookkeeping,
    );
  }

  return {
    state: {
      ...settled,
      phase: "idle",
      activeMsgId: null,
      scratch: new Map(),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: null,
      ...replayBookkeeping,
    },
    effects,
  };
}

/**
 * Whether any in-flight turn already holds a message for `submissionId`.
 */
function scratchHoldsSubmission(scratch: ReadonlyMap<string, ScratchEntry>, submissionId: string): boolean {
  for (const entry of scratch.values()) {
    for (const message of entry.messages) {
      if (message.kind === "user_message" && message.submissionId === submissionId) return true;
    }
  }
  return false;
}

/**
 * Replay user-message echo: the synthetic open of each replayed turn.
 * Sets `pendingTurn` + seeds the scratch with the opening user_message
 * so the upcoming `turn_complete` commits a `TurnEntry` with this user
 * submission. No `send-frame` effect — the user already submitted this
 * message historically; replaying it must NOT round-trip back to the
 * wire.
 *
 * Does NOT pre-bind `activeMsgId` (per [D14]). The first content event
 * of the turn (`assistant_text` / `thinking_text` / `tool_use` /
 * `content_block_start`) sets `activeMsgId` to claude's real `msg_id`;
 * `handleTurnComplete` matches on that. For the no-content interrupt
 * case (translator emits orphan `turn_complete` with no content
 * arrived), `handleTurnComplete` falls back to committing `pendingTurn`
 * when `activeMsgId === null` (per `#spec-reducer-state` rule 2 and
 * [D13]'s orphan-synthesis path).
 *
 * `committedMsgIds` dedupe is therefore assistant-side-only — the
 * translator's synthesized `u-<n>` opener id ([D13]) never reaches
 * `committedMsgIds`. Documented on `committedMsgIds` itself.
 *
 * Drops in any phase other than `replaying`.
 */
function handleAddUserMessage(
  state: CodeSessionState,
  event: AddUserMessageEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase !== "replaying") {
    return { state, effects: [] };
  }
  // A message the card sent at Return and is still holding as waiting, which
  // the bracket now draws, is one claude took in while the card was not
  // drawing live — across a reconnect, say. The bracket's copy is the one
  // kept, and the waiting row goes, so the message is neither drawn twice
  // nor flushed to claude again at the bracket's end.
  return placeReplayedUserMessage(settleTakenIn(state, event.submissionId), event);
}

/** {@link handleAddUserMessage}'s placement of the message, in a bracket. */
function placeReplayedUserMessage(
  state: CodeSessionState,
  event: AddUserMessageEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // The store wrapper has already walked the inbound `content` blocks
  // through `synthesizeUserMessageFromBlocks` and dispatches the
  // substrate `(text, atoms)` pair on the event. The reducer trusts
  // the contract — no shape check, no fallback path. Per [Step 5c].
  // `event.timestamp` (replay path) carries the original JSONL entry's
  // wall-clock submission time; without it, `submitAt` would reset to
  // the replay-emission time and the Z1 transcript timestamp would
  // re-stamp on every session restore. Where tugcast recorded the press, the
  // Message carries that, as a live one does however long it waited; the
  // turn is still measured from when claude took the message in.
  const now = event.timestamp ?? Date.now();
  const pressedAt = event.submittedAt ?? now;
  const userMessage: UserMessage = {
    kind: "user_message",
    messageKey: userMessageKey(event.turnKey),
    createdAt: pressedAt,
    text: event.text,
    attachments: event.atoms,
    origin: senderOrigin(event.origin),
    submitAt: pressedAt,
    ...(event.submissionId !== undefined ? { submissionId: event.submissionId } : {}),
  };

  // One submission, one message. A bracket can carry the same submission
  // twice — the never-drop synthetic of a journal row beside the JSONL's own
  // record of it — and the copy already held is the one kept.
  if (event.submissionId !== undefined && scratchHoldsSubmission(state.scratch, event.submissionId)) {
    return { state, effects: [] };
  }

  // Legacy fake-compaction replay ([P06]): a `/compact` seed block split off
  // this opener re-marks the carry-forward summary so an OLD JSONL renders it
  // exactly as it did live. Applied before placement so both the
  // mid-bracket-append and new-turn branches carry it.
  const base: CodeSessionState =
    typeof event.compactionSummary === "string"
      ? {
          ...state,
          compactionSeed: {
            summary: event.compactionSummary,
            preTokens: null,
          },
        }
      : state;

  // Reload-authoritative placement of a merged/steered message ([P07]).
  // During replay, a turn already in flight (`pendingTurn !== null`)
  // means this `add_user_message` is threaded mid-bracket — a steered
  // message claude merged after a `tool_result`, not a new turn opener.
  // Append it to the in-flight turn's `messages` (keeping its own
  // `${turnKey}-user` key, [P04]) rather than opening a new turn — the
  // reload analogue of the live boundary append in `handleToolResult`.
  // This relocates the message to claude's EXACT merge point in the
  // JSONL, tightening the live optimistic placement; `/rewind` stays on
  // the host turn's opener `promptUuid` ([P05]), so the merged message's
  // own `promptUuid` is intentionally not latched here.
  if (state.pendingTurn !== null) {
    const hostKey = state.pendingTurn.turnKey;
    const entry = state.scratch.get(hostKey);
    if (entry !== undefined) {
      const nextEntry: ScratchEntry = {
        ...entry,
        messages: [...entry.messages, userMessage],
      };
      return {
        state: {
          ...base,
          scratch: withScratchEntry(state.scratch, hostKey, nextEntry),
        },
        effects: [],
      };
    }
  }

  return {
    state: {
      ...base,
      pendingTurn: {
        turnKey: event.turnKey,
        submitAt: now,
        // Stated by the producer, defaulted by the reader — the same line
        // `handleSend` takes on the live path, so the two agree by
        // construction rather than by two mechanisms kept in step.
        origin: event.origin ?? "user",
        // A canceled `/compact`'s throwaway summarization turn, replayed from
        // the discarded session's JSONL — mark it suppressed so its
        // `turn_complete` drops the transcript append (it must never commit).
        ...(event.suppressedTurn === true ? { suppressed: true } : {}),
        // Replay / mid-turn-snapshot path carries the `/rewind` anchor on the
        // opener; the live path delivers it later via `prompt_anchor`.
        ...(typeof event.promptUuid === "string" && event.promptUuid.length > 0
          ? { promptUuid: event.promptUuid }
          : {}),
        // The submission is the id tugcast's latch named the turn by.
        ...(event.submissionId !== undefined ? { turnId: event.submissionId } : {}),
      },
      scratch: withScratchEntry(
        state.scratch,
        event.turnKey,
        newScratchEntry(event.turnKey, [userMessage]),
      ),
      // No `activeMsgId` pre-bind per [D14]. The first content event
      // of the turn (assistant_text / thinking_text / tool_use /
      // content_block_start) sets it to claude's real `msg_id`. The
      // LIVE `handleSend` path also doesn't pre-bind; replay and live
      // converge on the same handler behavior.
    },
    effects: [],
  };
}

/**
 * `command_lifecycle` — claude's report on a message the card sent at Return
 * while a turn ran ([B07]). Only a waiting entry (`sent`) is read; an id the
 * queue does not hold as waiting is a message the card already drew, or one
 * it never sent, and changes nothing.
 *
 * - `started` with a turn open: claude merged the message into that turn.
 *   It leaves the queue and is appended to the turn's messages, which is
 *   where claude took it in, so the row loses `Waiting` and stays where it
 *   is; the work it causes streams in under it.
 * - `started` with no turn open: claude is running it as a turn of its own.
 *   The entry stays until tugcode's `follow_on_started`, the next frame,
 *   opens that turn from it ({@link handleFollowOnStarted}).
 * - `cancelled`, `discarded`, `refused`: claude will never act on it. It
 *   leaves the queue, and its words go back to the composer the way a
 *   removed queued message's do, unless something there is already waiting
 *   to be restored.
 * - `completed`: the turn that carried it has ended, so a `started` the card
 *   never read — lost across a reconnect — is read here instead, the same
 *   way. With no turn open there is nothing to seat it in, and it leaves the
 *   queue; a reload draws it where claude recorded it.
 *
 * While a bracket replays, the card draws nothing live, and the report still
 * settles the row rather than being lost: a message claude took in leaves
 * the queue for the bracket, or the live turn after it, to draw, and one it
 * will never act on leaves with its words offered back.
 */
function handleCommandLifecycle(
  state: CodeSessionState,
  event: CommandLifecycleEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const id = event.submissionId;
  const waiting = state.queuedSends.find((q) => q.turnKey === id && q.sent === true);
  if (waiting === undefined) {
    return { state, effects: [] };
  }
  const queuedSends = state.queuedSends.filter((q) => q !== waiting);
  const restored = state.pendingDraftRestore ?? { text: waiting.text, atoms: waiting.atoms };
  if (state.phase === "replaying") {
    if (event.state === "queued") return { state, effects: [] };
    const neverRun = event.state !== "started" && event.state !== "completed";
    return {
      state: { ...state, queuedSends, ...(neverRun ? { pendingDraftRestore: restored } : {}) },
      effects: [],
    };
  }
  switch (event.state) {
    case "started":
    case "completed": {
      if (state.pendingTurn === null) {
        return event.state === "started" ? { state, effects: [] } : { state: { ...state, queuedSends }, effects: [] };
      }
      const hostKey = state.pendingTurn.turnKey;
      const entry = state.scratch.get(hostKey);
      if (entry === undefined) {
        return event.state === "started" ? { state, effects: [] } : { state: { ...state, queuedSends }, effects: [] };
      }
      if (scratchHoldsSubmission(state.scratch, id)) {
        return { state: { ...state, queuedSends }, effects: [] };
      }
      // Queue-time stamp: the row's timestamp is when the user posted, not
      // when claude took the message in.
      const seated: UserMessage = {
        kind: "user_message",
        messageKey: userMessageKey(waiting.turnKey),
        createdAt: waiting.queuedAt,
        text: waiting.text,
        attachments: waiting.atoms,
        origin: waiting.origin,
        submitAt: waiting.queuedAt,
        submissionId: waiting.turnKey,
      };
      return {
        state: {
          ...state,
          queuedSends,
          scratch: withScratchEntry(state.scratch, hostKey, {
            ...entry,
            messages: [...entry.messages, seated],
          }),
        },
        effects: [],
      };
    }
    case "cancelled":
    case "discarded":
    case "refused":
      return {
        state: {
          ...state,
          queuedSends,
          pendingDraftRestore: restored,
        },
        effects: [],
      };
    case "queued":
      return { state, effects: [] };
  }
}

/**
 * `follow_on_started` — claude is running a message as a turn of its own,
 * one it did not merge into the turn before ([B04]). The deck did not open
 * this turn, and a card that drew nothing for it would let every command it
 * runs pass in silence ([F06]), so the turn is opened here, from whatever the
 * card holds:
 *
 * - **The card's own copy of the message wins.** A message still queued
 *   leaves the queue for its seat; one already drawn in the committed turn
 *   moves to where claude actually took it in, after that turn's reply. The frame's synthesized text is the copy of last resort.
 * - **With no turn open, the turn the card just committed is reopened**
 *   ([B03]): its messages seed the scratch under its own key, the message is
 *   appended after them, and a `reopen-turn` effect takes the committed copy
 *   out of the transcript so the two are one exchange — the same shape a
 *   merged message takes, with no new turn header and no second opener. The
 *   commit folds the two back together ({@link foldContinuation}). With
 *   nothing to continue (a fresh card, or one whose transcript a replay or a
 *   rewind rewrote) the message opens a turn of its own.
 * - **With a turn already open, the message joins it**, as a merged message
 *   would: tugcode routes the follow-on's frames into whatever turn the card
 *   has open, so that is where its work is drawn.
 *
 * A replay bracket never sees one (the frame is live-only); one arriving
 * there is dropped.
 */
function handleFollowOnStarted(
  state: CodeSessionState,
  event: FollowOnStartedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase === "replaying") {
    return { state, effects: [] };
  }
  const id = event.submissionId;
  const now = Date.now();

  const queuedIndex = id === undefined ? -1 : state.queuedSends.findIndex((q) => q.turnKey === id);
  const queued = queuedIndex >= 0 ? state.queuedSends[queuedIndex] : undefined;
  const queuedSends =
    queuedIndex >= 0 ? state.queuedSends.filter((_, i) => i !== queuedIndex) : state.queuedSends;
  const ownCopy = (turnKey: string): UserMessage =>
    queued !== undefined
      ? {
          kind: "user_message",
          messageKey: userMessageKey(queued.turnKey),
          createdAt: queued.queuedAt,
          text: queued.text,
          attachments: queued.atoms,
          origin: queued.origin,
          submitAt: queued.queuedAt,
          submissionId: queued.turnKey,
        }
      : {
          kind: "user_message",
          messageKey: userMessageKey(id ?? turnKey),
          createdAt: now,
          text: event.text,
          attachments: event.atoms,
          origin: "user",
          submitAt: now,
          ...(id !== undefined ? { submissionId: id } : {}),
        };

  // A turn is open: the message joins it, unless it is already there.
  if (state.pendingTurn !== null) {
    const hostKey = state.pendingTurn.turnKey;
    const entry = state.scratch.get(hostKey);
    if (entry === undefined || (id !== undefined && scratchHoldsSubmission(state.scratch, id))) {
      return { state: queuedSends === state.queuedSends ? state : { ...state, queuedSends }, effects: [] };
    }
    return {
      state: {
        ...state,
        queuedSends,
        scratch: withScratchEntry(state.scratch, hostKey, {
          ...entry,
          messages: [...entry.messages, ownCopy(hostKey)],
        }),
      },
      effects: [],
    };
  }

  const prior = state.lastLiveCommit;
  let turnKey: string;
  let messages: Message[];
  let origin: TurnOrigin;
  const effects: Effect[] = [];
  if (prior !== null) {
    // Continue the exchange the card just committed.
    turnKey = prior.turnKey;
    origin = prior.origin;
    const drawnAt =
      id === undefined
        ? -1
        : prior.messages.findIndex((m) => m.kind === "user_message" && m.submissionId === id);
    const message = drawnAt >= 0 ? prior.messages[drawnAt] : ownCopy(turnKey);
    messages = [...prior.messages.filter((_, i) => i !== drawnAt), message];
    effects.push({ kind: "reopen-turn", turnKey });
  } else {
    turnKey = queued?.turnKey ?? id ?? event.turnKey;
    const message = ownCopy(turnKey);
    origin = message.origin;
    messages = [message];
  }

  return {
    state: {
      ...state,
      phase: "submitting",
      queuedSends,
      lastLiveCommit: null,
      activeMsgId: null,
      scratch: withScratchEntry(state.scratch, turnKey, {
        ...newScratchEntry(turnKey, messages),
        // Past every note key the reopened turn already minted.
        systemNoteSeq: messages.length,
      }),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: {
        turnKey,
        submitAt: now,
        origin,
        ...(prior?.promptUuid !== undefined ? { promptUuid: prior.promptUuid } : {}),
        // tugcode opened the turn for this message, under its submission id.
        ...(id !== undefined ? { turnId: id } : {}),
        ...(prior !== null ? { continues: prior } : {}),
      },
      ...resetPerTurnTelemetry(),
      awaitingApprovalIntervals: [],
      transportDowntimeIntervals: [],
      interruptInFlightIntervals: [],
      interruptInFlightSegmentStartedAt: null,
      costAtSubmit: state.lastCost,
    },
    effects,
  };
}

/**
 * Honest assistant-originated opener (`tuglaws/turn-metric.md` S02) — the
 * reducer's response to a wire `assistant_opener`. Opens a turn that holds
 * orphan assistant content (a `--continue` leading orphan, a `/compact`
 * continuation, or any assistant output with no open turn) with **no user
 * message**: the scratch is seeded empty, exactly as for a wake, so the
 * turn renders assistant-only (`#a`) and never as a phantom user row. This
 * replaces the old synthesized empty `add_user_message`.
 *
 * Unlike {@link handleWakeStarted} this carries no wake annotations — no
 * `wakeTrigger`, no jobs fold, no `waking` phase. It is replay-only today
 * (orphan assistant content lives in the JSONL); the live wake path keeps
 * using `wake_started`. Like `handleAddUserMessage` it admits only the
 * `replaying` phase.
 */
/**
 * Server-originated turn opener — the reducer's response to a wire
 * `tug_notice`.
 *
 * Tug injected a submission into this session, and this is what makes that
 * turn visible. Who gets credit for the words depends on whether the sender
 * is somebody the transcript can name.
 *
 * The **wheel** is. It is a participant — the thing steering an arc, with its
 * own name and its own mark in the transcript — so a prompt it sends opens a
 * `wheel` turn holding a `user_message` the wheel wrote, exactly as a typed
 * prompt opens a `user` turn. This is the same path a stage's opening prompt
 * already takes through {@link handleStageNote}, and it is here so that the
 * arc's later prompts (a continued implement range, a `/compact`) read as the
 * same voice that opened it. Rendered as a quoted note instead, the wheel
 * stopped being the thing driving the session and became something the
 * session was quoting.
 *
 * Every other origin is not a participant, and its notice stays what it was:
 * an `origin: assistant` turn seeded with one `notice` system_note. Nameless
 * words must not be attributed to the user — that would put them in the
 * user's mouth in their own transcript.
 *
 * Admitted only from `idle`, which is the only state an injecting gate ever
 * injects into. On reload the JSONL records the injection as an ordinary user
 * entry, so the replay translator renders the same text as a user row; the two
 * are two renderings of one submission and never both appear.
 */
function handleTugNotice(
  state: CodeSessionState,
  event: TugNoticeEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // A bulletin, before anything else: it is Tug telling this session
  // something, and there is no turn behind it to open or to wait for. That
  // makes the idle check below wrong for it twice over — it would drop the
  // notice whenever the session happened to be working, and the seat it
  // guards would open a turn nothing ever finishes.
  if (event.standalone === true) {
    return handleStandaloneNotice(state, event);
  }
  if (state.phase !== "idle") {
    return { state, effects: [] };
  }
  return handleTurnOpeningNotice(state, event);
}

/**
 * A notice with nothing behind it — Tug speaking, seated wherever the session
 * happens to be ([P08]).
 *
 * Two seats, one row. Mid-turn it joins the open turn's scratch as a
 * `source: "notice"` system note, the seat {@link handleArcNote} already uses
 * for the same reason: a thing that happened *during* this turn belongs inside
 * it, and hoisting it out would put it after work it preceded. At idle there
 * is no turn to join, so it is ingested as an ink turn of its own — a
 * synthetic `tug notice <origin>` shell exchange the command-block registry
 * claims and renders quietly.
 *
 * **The phase is never touched.** That is the whole distinction from the
 * turn-opening notice above: this one is not the head of anything, so a
 * session that was idle stays idle and one that was working keeps working.
 *
 * `cwd` is `""` deliberately. `CodeSessionState` carries no project dir — the
 * arc-note path gets one from `useLandingReceipts`, which holds the binding,
 * while a `tug_notice` is a wire event and carries none — and the `quiet`
 * presentation renders no shell chrome, so the field has no reader on this row.
 */
function handleStandaloneNotice(
  state: CodeSessionState,
  event: TugNoticeEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const text = typeof event.text === "string" ? event.text : "";
  if (text.length === 0) {
    return { state, effects: [] };
  }
  const origin =
    typeof event.origin === "string" && event.origin.length > 0
      ? event.origin
      : "tug";
  const at = event.timestamp ?? Date.now();

  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey !== undefined ? state.scratch.get(turnKey) : undefined;
  if (turnKey !== undefined && entry !== undefined) {
    const note: SystemNote = {
      kind: "system_note",
      messageKey: systemNoteKey(turnKey, entry.systemNoteSeq),
      createdAt: at,
      text,
      source: "notice",
      noticeOrigin: origin,
    };
    return {
      state: {
        ...state,
        scratch: withScratchEntry(state.scratch, turnKey, {
          ...entry,
          messages: [...entry.messages, note],
          systemNoteSeq: entry.systemNoteSeq + 1,
        }),
      },
      effects: [],
    };
  }

  const row = buildShellTurnEntry(
    shellMessage({
      type: "shell_exchange_complete",
      exchangeId: `tug-notice-${event.turnKey}`,
      command: `tug notice ${origin}`,
      output: text,
      exitCode: 0,
      cwd: "",
      cwdAfter: null,
      startedAtMs: at,
      settledAtMs: at,
    }),
  );
  return { state, effects: [{ kind: "ingest-ink-turn", entry: row }] };
}

/**
 * The turn-opening half: a notice that heads an injected submission.
 *
 * Reached only from `idle`, and only when the notice is not a bulletin — the
 * two facts {@link handleTugNotice} checks before delegating here.
 */
function handleTurnOpeningNotice(
  state: CodeSessionState,
  event: TugNoticeEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const text = typeof event.text === "string" ? event.text : "";
  if (text.length === 0) {
    return { state, effects: [] };
  }
  if (event.origin === USER_NOTICE_ORIGIN) {
    // The user's own prompt, sent by tugcast on their behalf. The atoms the
    // engine synthesized from its content draw it as typed; a notice with
    // none (the bare `/compact`) earns the command atom a typed `/compact`
    // would, which is what the compaction run's watch reads. The
    // `send-frame` effect is dropped: tugcast already dispatched it.
    const atoms = event.atoms !== undefined && event.atoms.length > 0 ? event.atoms : null;
    const minted = atoms === null ? mintLeadingCommandAtom(text, [], TUG_ATOM_CHAR) : null;
    const opened = handleSend(state, {
      type: "send",
      origin: "user",
      text: atoms !== null ? text : (minted?.text ?? text),
      atoms: atoms ?? minted?.atoms ?? [],
      content: event.content ?? [{ type: "text", text }],
      turnKey: event.turnKey,
      ...(event.submissionId !== undefined ? { turnId: event.submissionId } : {}),
    } as SendActionEvent);
    return {
      state: opened.state,
      effects: opened.effects.filter((e) => e.kind !== "send-frame"),
    };
  }
  if (event.origin === WHEEL_NOTICE_ORIGIN) {
    // The wheel composed this prompt, so a leading `/command` in it was
    // *invoked*, not written about, and earns the command atom the composer
    // mints for a typed one. `content` keeps the raw prompt: it records what
    // the sender already put on the wire. The `send-frame` effect is dropped
    // for that same reason — tugcast dispatched the submission itself, and
    // this event is only its arrival.
    const minted = mintLeadingCommandAtom(text, [], TUG_ATOM_CHAR);
    const opened = handleSend(state, {
      type: "send",
      origin: "wheel",
      text: minted?.text ?? text,
      atoms: minted?.atoms ?? [],
      content: [{ type: "text", text }],
      turnKey: event.turnKey,
      ...(event.submissionId !== undefined ? { turnId: event.submissionId } : {}),
    } as SendActionEvent);
    return {
      state: opened.state,
      effects: opened.effects.filter((e) => e.kind !== "send-frame"),
    };
  }
  const submitAt = event.timestamp ?? Date.now();
  const note: SystemNote = {
    kind: "system_note",
    messageKey: systemNoteKey(event.turnKey, 0),
    createdAt: submitAt,
    text,
    source: "notice",
    ...(typeof event.origin === "string" && event.origin.length > 0
      ? { noticeOrigin: event.origin }
      : {}),
    // The wheel's prompts open above, never here, so a note that reaches
    // this point is not the wheel's; its facts, when it carries any, are the
    // outcome it reports.
    ...(event.facts !== undefined ? { noticeFacts: event.facts } : {}),
  };
  return {
    state: {
      ...state,
      // The injected submission is about to run a real turn, so the session
      // leaves idle the same way a wake does — assistant-originated work
      // starting with no composer behind it.
      phase: "waking",
      activeMsgId: null,
      scratch: withScratchEntry(state.scratch, event.turnKey, {
        ...newScratchEntry(event.turnKey, [note]),
        systemNoteSeq: 1,
      }),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: {
        turnKey: event.turnKey,
        submitAt,
        origin: "assistant",
        ...(event.submissionId !== undefined ? { turnId: event.submissionId } : {}),
      },
      ...resetPerTurnTelemetry(),
      awaitingApprovalIntervals: [],
    },
    effects: [],
  };
}

function handleAssistantOpener(
  state: CodeSessionState,
  event: AssistantOpenerEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase !== "replaying") {
    return { state, effects: [] };
  }
  const submitAt = event.timestamp ?? Date.now();
  return {
    state: {
      ...state,
      // No `activeMsgId` pre-bind per [D14]; the first assistant content
      // event of the turn sets it to claude's real `msg_id`.
      activeMsgId: null,
      pendingTurn: {
        turnKey: event.turnKey,
        submitAt,
        origin: "assistant",
      },
      // Empty scratch — an assistant-originated turn has no `user_message`.
      // The first wire content event (assistant_text / thinking_text /
      // tool_use) mints into this scratch via `handleContentBlockStart`.
      scratch: withScratchEntry(
        state.scratch,
        event.turnKey,
        newScratchEntry(event.turnKey, []),
      ),
    },
    effects: [],
  };
}

/**
 * `state` with `turnId` added to the open cycle's `heardTurnIds`, or
 * `state` itself when there is no id, no open cycle, or the cycle already
 * holds it.
 */
function withHeardTurnId(
  state: CodeSessionState,
  turnId: string | undefined,
): CodeSessionState {
  const turn = state.pendingTurn;
  if (turnId === undefined || turn === null) return state;
  if (turn.turnId === turnId || (turn.heardTurnIds ?? []).includes(turnId)) return state;
  return {
    ...state,
    pendingTurn: { ...turn, heardTurnIds: [...(turn.heardTurnIds ?? []), turnId] },
  };
}

/**
 * `server_turn` — a new reading of tugcast's turn latch. It is kept as
 * `serverTurn` whatever the card is doing, so an edge that fires later reads
 * the newest reading; the same reading again returns the same state. An
 * idle card that reads `{ active: false, turnId: X }` is past X, whatever X
 * was, and records it: that is how a card rebuilt from a replay, which holds
 * no id for a wake turn, learns the turn the row names.
 */
function handleServerTurn(
  state: CodeSessionState,
  event: ServerTurnEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const latch = event.latch;
  const held = state.serverTurn;
  const same =
    latch === null
      ? held === null
      : held !== null && held.active === latch.active && held.turnId === latch.turnId;
  const serverTurn = same
    ? held
    : latch === null
      ? null
      : { active: latch.active, turnId: latch.turnId };
  const knownTurnIds =
    latch !== null && !latch.active && latch.turnId !== null && !phaseCanInterrupt(state.phase)
      ? rememberTurnIds(state.knownTurnIds, [latch.turnId])
      : state.knownTurnIds;
  if (serverTurn === held && knownTurnIds === state.knownTurnIds) {
    return { state, effects: [] };
  }
  return { state: { ...state, serverTurn, knownTurnIds }, effects: [] };
}

/**
 * Wake-bracket opener for a spontaneous resume — fires when claude
 * resumes from idle in response to an async deferred-completion event
 * (Monitor timeout, CronCreate firing, ScheduleWakeup arriving, etc.).
 * Closes [PPF-01]: the wake's subsequent content events would
 * otherwise be dropped by guards expecting an active turn.
 *
 * Pattern mirrors `handleSend`'s state setup so the wake turn behaves
 * like any user-initiated turn for streaming + telemetry, with three
 * differences:
 *   - `phase: "waking"` rather than `"submitting"` so the bracket is
 *     visible to consumers and `handleTurnComplete` can branch on it.
 *   - `pendingTurn.origin === "assistant"` (S01) — a wake is an
 *     assistant-originated turn; its wake-ness rides `wakeTrigger` + the
 *     `waking` phase, not the attribution. The scratch opens with NO
 *     `user_message` Message — wake turns have no user submission to
 *     surface.
 *   - `pendingDraftRestore` is preserved — the user's in-progress
 *     draft must not be touched by a wake (a wake mid-compose should
 *     not clobber what the user was typing).
 *
 * Idempotent on nested wakes: a `wake_started` arriving while already
 * `phase === "waking"` is treated as a metadata refresh (updates
 * `wakeTrigger` only when the new payload is non-null and the prior
 * was null). Flattens nested wakes to a single outer bracket per the
 * design at [D01].
 *
 * Closed implicitly by `turn_complete`'s `waking → idle` commit
 * branch — no separate `wake_complete` frame.
 *
 * Phases other than `idle` and `waking` drop defensively. Live
 * tugcode only emits `wake_started` from idle (the detector flips
 * `isInWake` and gates re-emission until the next `result`); a stray
 * frame from a busy phase would be a tugcode bug.
 *
 * See `arc/tugplan-session-wake.md` [D01] [D02]
 * [#spec-wake-started-state-reset].
 */
function handleWakeStarted(
  state: CodeSessionState,
  event: WakeStartedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Wire payload is snake_case (verbatim SDK shape); reducer state
  // is camelCase per tugdeck convention. Translate once at the
  // reducer boundary so downstream consumers read camelCase.
  const trigger: WakeTrigger = {
    taskId: event.wake_trigger.task_id,
    toolUseId: event.wake_trigger.tool_use_id,
    status: event.wake_trigger.status,
    summary: event.wake_trigger.summary,
    outputFile: event.wake_trigger.output_file,
  };
  // Jobs-ledger fold: the wake trigger carries the job's terminal
  // status, so a matching `running` row flips here even if the
  // sibling `task_updated` frame was missed (first terminal flip
  // wins). Monitor rows are exempt: a watcher reaches terminal only
  // via `task_updated`. On the captured wire this is defense in
  // depth — mid-life monitor events wake via task-id-less re-inits
  // and a monitor's only notification is terminal with an agreeing
  // status (test-monitor-lifecycle-raw.jsonl) — but the exemption
  // pins the invariant structurally against future per-event
  // notifications. During replay the ledger is structurally empty
  // (launch inserts are suppressed), so a synthesized replay wake
  // cannot flip anything.
  const wakeNow = Date.now();
  const wireStatus = terminalJobStatusFromWire(trigger.status);
  const foldTarget =
    state.jobs.find((j) => j.jobId === trigger.taskId && j.status === "running") ??
    state.jobs.find((j) => j.jobId === trigger.taskId);
  const flipped =
    wireStatus !== undefined &&
    foldTarget !== undefined &&
    foldTarget.kind !== "monitor"
      ? applyJobFlip(state.jobs, trigger.taskId, wireStatus, wakeNow)
      : state.jobs;
  // Id-less cohort: a fired `ScheduleWakeup` / `CronCreate` re-init
  // carries an empty `task_id` (the background-job fold above no-ops on
  // it), so reconcile by time — flip the earliest elapsed scheduled
  // row. A wake with a real `task_id` never touches scheduled rows.
  const jobs =
    trigger.taskId === ""
      ? flipEarliestElapsedScheduled(flipped, wakeNow, wakeNow)
      : flipped;
  // A live wake's `turn_id` that reaches an open cycle is a turn the cycle
  // absorbed, so it is heard rather than missed.
  const heard =
    state.phase === "idle" || state.phase === "replaying"
      ? state
      : withHeardTurnId(state, event.turnId);
  if (heard.phase === "waking") {
    // Nested wake — idempotent refresh of trigger metadata only.
    if (heard.wakeTrigger === null) {
      return {
        state: { ...heard, wakeTrigger: trigger, jobs },
        effects: [],
      };
    }
    if (jobs !== heard.jobs) {
      return { state: { ...heard, jobs }, effects: [] };
    }
    return { state: heard, effects: [] };
  }
  // Accept wake_started from `replaying` too — the cold-boot replay
  // path emits a synthesized `wake_started` when it recognizes the
  // JSONL's `<task-notification>` envelope (see
  // `tugcode/src/replay.ts`'s `extractTaskNotificationWake`). During
  // replay, the bracket pair (replay_started / replay_complete) owns
  // phase entry/exit, so the wake opens its scratch + pendingTurn
  // here but the phase stays `replaying`. The wake's content frames
  // accumulate under the same handlers that admit `replaying`, and
  // the matching `turn_complete` commits the entry via the
  // replaying-stays-in-replaying branch.
  if (state.phase !== "idle" && state.phase !== "replaying") {
    // The wake bracket is refused mid-turn, but the trigger's job flip
    // still folds — the terminal status is real regardless of phase.
    if (jobs !== heard.jobs) {
      return { state: { ...heard, jobs }, effects: [] };
    }
    return { state: heard, effects: [] };
  }
  const submitAt = Date.now();
  const nextPhase: CodeSessionPhase = state.phase === "replaying" ? "replaying" : "waking";
  return {
    state: {
      ...state,
      phase: nextPhase,
      wakeTrigger: trigger,
      jobs,
      activeMsgId: null,
      scratch: withScratchEntry(
        state.scratch,
        event.turnKey,
        // No user_message — wake turns are assistant-originated. Seed the
        // trigger's summary as a `scheduled` system_note so the wake turn
        // opens with its label ("loop pacing" beats an unexplained
        // assistant row); wire content mints into the same scratch via
        // `handleContentBlockStart`. `systemNoteSeq` starts past the
        // seeded note so a later note in the same turn keys uniquely.
        trigger.summary.length > 0
          ? {
              ...newScratchEntry(event.turnKey, [
                {
                  kind: "system_note",
                  messageKey: systemNoteKey(event.turnKey, 0),
                  createdAt: submitAt,
                  text: trigger.summary,
                  source: "scheduled",
                } satisfies SystemNote,
              ]),
              systemNoteSeq: 1,
            }
          : newScratchEntry(event.turnKey, []),
      ),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      ...questionsPastTheTurn(state),
      prevPhase: null,
      pendingTurn: {
        turnKey: event.turnKey,
        submitAt,
        // A wake is an assistant-originated turn (S01); its wake-ness rides
        // `wakeTrigger` + the `waking` phase, not the attribution.
        origin: "assistant",
        // A live wake's latch id; a replayed wake carries none.
        ...(event.turnId !== undefined ? { turnId: event.turnId } : {}),
      },
      // Per-turn telemetry reset — same single-source-of-truth helper
      // `handleSend` uses on the queue-flush path. Future fields added
      // to the helper apply to wakes automatically.
      ...resetPerTurnTelemetry(),
      // The per-turn interval arrays + the interrupt segment-start
      // ARE reset here (mirrors handleSend). `transportNonOnlineSince`
      // is owned by the transport handlers and intentionally left
      // alone so an in-progress disconnect that pre-dates the wake
      // still folds into the wake's downtime correctly.
      awaitingApprovalIntervals: [],
      transportDowntimeIntervals: [],
      interruptInFlightIntervals: [],
      interruptInFlightSegmentStartedAt: null,
      // Snapshot the cost cursor so the per-turn delta is computed
      // against this wake-start point at completion. (resetPerTurnTelemetry
      // clears `costAtSubmit` to null; re-set it here after the spread.)
      costAtSubmit: state.lastCost,
    },
    effects: [],
  };
}

// ---------------------------------------------------------------------------
// Background-jobs ledger handlers
// ---------------------------------------------------------------------------

/**
 * `task_started` — primary ledger insert, one row per run. Two gates
 * admit a row:
 *
 *  - **claude's word.** The frame says `isBackgrounded` and the task is
 *    one {@link opensOnClaudesWord} admits — not Bash, not a subagent's
 *    own. That is how an agent launched without the flag, or restarted
 *    by `SendMessage`, becomes a row; a restart's row is keyed by the
 *    `SendMessage` call and sits beside the earlier run's finished row.
 *  - **the launching call.** Looked up by `toolUseId` in the in-flight
 *    turn's scratch and passed through `isJobLaunch`: explicitly
 *    backgrounded, or a `Monitor` watcher (its frame's `task_type` reads
 *    `local_bash` and cannot discriminate, so kind derives from the tool
 *    name). This is the gate Bash keeps.
 *
 * Anything else is ignored. Replay never reaches here — task frames
 * aren't part of the replay stream.
 */
function handleTaskStarted(
  state: CodeSessionState,
  event: TaskStartedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Replay never populates the ledger. Task frames aren't part of the
  // replay stream today, but a replayed turn's tool calls DO satisfy
  // the run_in_background gate below — this guard keeps the invariant
  // structural rather than incidental.
  if (state.phase === "replaying") {
    return { state, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey !== undefined ? state.scratch.get(turnKey) : undefined;
  const arrayIdx = entry?.toolCallIndex.get(event.toolUseId);
  const launching =
    entry !== undefined && arrayIdx !== undefined
      ? entry.messages[arrayIdx]
      : undefined;
  const launchingCall = launching?.kind === "tool_use" ? launching : undefined;
  if (
    event.isBackgrounded === true &&
    opensOnClaudesWord(event.taskType, event.ownedBySubagent)
  ) {
    const kind =
      launchingCall !== undefined
        ? jobKindForLaunch(launchingCall.toolName, event.taskType)
        : jobKindFromTaskType(event.taskType);
    const jobs = insertJob(state.jobs, {
      jobId: event.taskId,
      source: "claude",
      kind,
      toolUseId: event.toolUseId,
      description: event.description,
      status: "running",
      startedAtMs: Date.now(),
      endedAtMs: null,
    });
    return jobs === state.jobs
      ? { state, effects: [] }
      : { state: { ...state, jobs }, effects: [] };
  }
  if (launching === undefined || launching.kind !== "tool_use") {
    return { state, effects: [] };
  }
  const input =
    typeof launching.input === "object" && launching.input !== null
      ? (launching.input as Record<string, unknown>)
      : null;
  // Only a launch admits a row here. Claude Code also sends this frame for
  // every *foreground* Bash call that runs a few seconds, moved or not, and
  // a call that then finishes in the foreground gets no `task_updated` to
  // end it — so the frame alone is no evidence of a move, and reading it as
  // one left a running row behind every long command. A move is read only
  // off the sentence on the call's own `tool_result`
  // (`parseMovedCallResult` in the tool_result fold).
  if (!isJobLaunch(launching.toolName, input)) {
    return { state, effects: [] };
  }
  const kind = jobKindForLaunch(launching.toolName, event.taskType);
  const jobs = insertJob(state.jobs, {
    jobId: event.taskId,
    source: "claude",
    kind,
    toolUseId: event.toolUseId,
    description: event.description,
    status: "running",
    startedAtMs: Date.now(),
    endedAtMs: null,
  });
  if (jobs === state.jobs) {
    return { state, effects: [] };
  }
  return { state: { ...state, jobs }, effects: [] };
}

/**
 * `task_updated` — terminal status flip, keyed by job id. Unknown
 * wire vocabulary is dropped (a future non-terminal status must not
 * finish a running row); unknown ids and already-terminal rows are
 * no-ops. `endTime` is claude's epoch-ms stamp; absent, the receipt
 * clock stands in.
 */
function handleTaskUpdated(
  state: CodeSessionState,
  event: TaskUpdatedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const status = terminalJobStatusFromWire(event.status);
  if (status === undefined) {
    return { state, effects: [] };
  }
  const ending = state.jobs.find(
    (j) => j.jobId === event.taskId && j.status === "running",
  );
  if (ending?.fromRoster === true) {
    devLog.warn(
      "code-session-store",
      `job ${event.taskId} ended having been opened only from claude's roster — no task_started confirmed it`,
    );
  }
  const jobs = applyJobFlip(
    state.jobs,
    event.taskId,
    status,
    event.endTime ?? Date.now(),
  );
  if (jobs === state.jobs) {
    return { state, effects: [] };
  }
  return { state: { ...state, jobs }, effects: [] };
}

/**
 * `task_progress` — fold a running agent's latest tool + cumulative
 * usage onto its ledger row. {@link applyJobProgress} no-ops when the
 * row is terminal (a late tick must not disturb the final snapshot),
 * returning the same `jobs` reference so an ignored tick produces no
 * state change.
 *
 * An **orphan background** tick — one whose `taskId` matches no ledger
 * row and whose launching call is NOT in the live turn's scratch —
 * re-hydrates a `running` agent job first (when not replaying). Replay
 * deliberately never populates the jobs ledger, so after a reload a
 * still-running background agent has no row; its tailer's inter-turn
 * children would then find `jobExistsForParent === false` and be
 * dropped. Only agents emit `task_progress`, and the frame carries
 * both the `taskId` (= the job id) and the launching Agent call's
 * `toolUseId` — everything the insert needs. `insertJob` keeps this
 * idempotent with the launch-echo / `task_started` inserts. The
 * scratch guard keeps a *foreground* agent's mid-turn ticks (whose
 * launching call is still open in the live turn) from minting a
 * phantom job.
 */
function handleTaskProgress(
  state: CodeSessionState,
  event: TaskProgressEvent,
): { state: CodeSessionState; effects: Effect[] } {
  let jobs = state.jobs;
  // Known when the tick's own run has a row, or the task has a running one
  // (a roster row still learning its call). A finished earlier run of the
  // same task is not this tick's row.
  const known = jobs.some(
    (j) =>
      j.jobId === event.taskId &&
      (j.toolUseId === event.toolUseId || j.status === "running"),
  );
  if (!known && state.phase !== "replaying") {
    const turnKey = state.pendingTurn?.turnKey;
    const scratchEntry =
      turnKey !== undefined ? state.scratch.get(turnKey) : undefined;
    const launchingLive =
      scratchEntry?.toolCallIndex.has(event.toolUseId) === true;
    if (!launchingLive) {
      jobs = insertJob(jobs, {
        jobId: event.taskId,
        source: "claude",
        kind: "agent",
        toolUseId: event.toolUseId,
        description: event.description,
        status: "running",
        startedAtMs: Date.now(),
        endedAtMs: null,
      });
    }
  }
  jobs = applyJobProgress(jobs, event);
  if (jobs === state.jobs) {
    return { state, effects: [] };
  }
  return { state: { ...state, jobs }, effects: [] };
}

/**
 * `background_tasks_changed` — claude's whole roster, folded open-only
 * by {@link applyRoster}. It arrives a beat ahead of each launch's and
 * restart's `task_started`, which then confirms the row it opened.
 * Replay carries no roster, and the guard keeps that structural.
 */
function handleBackgroundTasksChanged(
  state: CodeSessionState,
  event: BackgroundTasksChangedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase === "replaying") {
    return { state, effects: [] };
  }
  const jobs = applyRoster(state.jobs, event, Date.now());
  return jobs === state.jobs
    ? { state, effects: [] }
    : { state: { ...state, jobs }, effects: [] };
}

/**
 * `clear_jobs_action` — the popover's Clear button: a deck-local wipe
 * of terminal rows. `running` rows always survive (clearing one would
 * orphan it from the UI with no way to stop it from Z2). No wire
 * traffic.
 */
function handleClearJobs(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  const jobs = clearTerminalJobs(state.jobs);
  if (jobs === state.jobs) {
    return { state, effects: [] };
  }
  return { state: { ...state, jobs }, effects: [] };
}

/**
 * Hold the line written for each named call. In every phase: a replayed
 * line is how a reloaded card gets back what it showed live. A call that
 * already has a line keeps it, and an empty line is no line.
 */
function handleCommandDescriptions(
  state: CodeSessionState,
  event: CommandDescriptionsEvent,
): { state: CodeSessionState; effects: Effect[] } {
  let next: Record<string, string> | undefined;
  for (const call of event.calls) {
    if (call.toolUseId === "" || call.text === "") continue;
    if (Object.prototype.hasOwnProperty.call(next ?? state.commandDescriptions, call.toolUseId)) continue;
    next ??= { ...state.commandDescriptions };
    next[call.toolUseId] = call.text;
  }
  if (next === undefined) {
    return { state, effects: [] };
  }
  return { state: { ...state, commandDescriptions: next }, effects: [] };
}

/**
 * Hold the answer for each named stretch of work, in every phase, as
 * {@link handleCommandDescriptions} does. The first line a stretch is given
 * stays, so a title never changes its words under a reader. An empty one says
 * that none could be written, and gives way to a line that comes after all.
 */
function handleWorkSummaries(
  state: CodeSessionState,
  event: WorkSummariesEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const next: Record<string, string> = { ...state.workSummaries };
  let gained = false;
  for (const summary of event.summaries) {
    const key = workStretchKey(summary);
    if (next[key] || next[key] === summary.text) continue;
    next[key] = summary.text;
    gained = true;
  }
  return { state: gained ? { ...state, workSummaries: next } : state, effects: [] };
}

// ---------------------------------------------------------------------------
// Replay-clock handlers (preflight + soft-budget + timeout-dwell)
// ---------------------------------------------------------------------------

/**
 * `bind_resume_acknowledged` — emitted once by `cardServicesStore`
 * after constructing services for a `sessionMode === "resume"`
 * binding. Opens the preflight window. Idempotent: a second call
 * while preflight is already active is a no-op (no second timer
 * scheduled). Also a no-op if not in `idle` (e.g. mid-replay) — the
 * downstream `replay_started` will populate the live replay copy
 * directly without a redundant preflight beat.
 */
function handleBindResumeAcknowledged(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.replayPreflightActive) {
    return { state, effects: [] };
  }
  if (state.phase !== "idle") {
    return { state, effects: [] };
  }
  if (state.transportState !== "online") {
    // Transport-state takes precedence: there's no point opening a
    // preflight banner over a transport restoring/offline backdrop.
    return { state, effects: [] };
  }
  return {
    state: { ...state, replayPreflightActive: true },
    effects: [
      {
        kind: "schedule_timer",
        name: "preflight",
        ms: REPLAY_PREFLIGHT_TIMEOUT_MS,
        fire: { type: "tick_preflight_done" },
      },
    ],
  };
}

/**
 * `tick_soft_budget` — scheduled by `replay_started`, fires
 * `REPLAY_SOFT_BUDGET_MS` later. Drops if not currently replaying
 * (the `replay_complete` cancel path should already have cleared
 * the timer; this is defense-in-depth against a stale tick racing
 * the cancel).
 */
function handleTickSoftBudget(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase !== "replaying") {
    return { state, effects: [] };
  }
  if (state.replaySoftBudgetElapsed) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, replaySoftBudgetElapsed: true },
    effects: [],
  };
}

/**
 * `tick_timeout_dwell_done` — scheduled by `replay_complete` when
 * the outcome is `replay_timeout`. Dismisses the timeout banner
 * after the dwell window.
 */
function handleTickTimeoutDwellDone(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.replayTimeoutDwellActive) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, replayTimeoutDwellActive: false },
    effects: [],
  };
}

/**
 * `tick_preflight_done` — last-resort 12s timer expiring. Clears the
 * preflight banner if it somehow survived `replay_started` /
 * `replay_complete` / `transport_close` (none of which lit up).
 */
function handleTickPreflightDone(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.replayPreflightActive) {
    return { state, effects: [] };
  }
  return {
    state: { ...state, replayPreflightActive: false },
    effects: [],
  };
}

/**
 * `tick_replay_silence` — `REPLAY_SILENCE_DEADLINE_MS` passed inside a
 * replay bracket with no wire frame. The bracket is abandoned: the card
 * errors on itself, which takes down its own `SessionRestoring` placeholder
 * (`deriveColdRestoreActive` is false under any `lastError`) and mounts
 * the body so the banner shows. Whatever the bracket had staged goes with
 * it — a half-built cycle in scratch, a load-previous batch that will
 * never be flushed. Turns the bracket already committed stay.
 *
 * Dropped outside `replaying`: the timer is cancelled on phase exit, and
 * this guards the stale tick that races the cancel.
 */
function handleTickReplaySilence(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  // Asleep, the card heard nothing to measure silence by: the deadline
  // starts again from the reveal.
  if (state.phase !== "replaying" || state.catchUp.asleep) {
    return { state, effects: [] };
  }
  return abandonBracket(state, "replay_stalled", REPLAY_STALLED_MESSAGE);
}

/**
 * `tick_replay_bracket` — `REPLAY_BRACKET_DEADLINE_MS` passed since the
 * bracket opened, whatever arrived inside it. Ends it the same way the
 * silence deadline does and differs only in the cause it stamps, which is
 * the point: `replay_stalled` says the relay stopped talking,
 * `replay_bracket_timeout` says it never stopped and never finished.
 *
 * Dropped outside `replaying`: the timer is cancelled on phase exit, and
 * this guards the stale tick that races the cancel.
 */
function handleTickReplayBracket(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (state.phase !== "replaying" || state.catchUp.asleep) {
    return { state, effects: [] };
  }
  return abandonBracket(
    state,
    "replay_bracket_timeout",
    REPLAY_BRACKET_MESSAGE,
  );
}

/**
 * Lift a shadowed bracket: the live cycle was never touched, so there is
 * nothing to restore — only the flag to drop and its deadline to cancel.
 * The same state reference comes back when no shadow is active, so the
 * callers that reach here on every close stay reference-stable.
 */
function liftReplayShadow(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.replayShadowActive) {
    return { state, effects: [] };
  }
  return {
    state: {
      ...state,
      replayShadowActive: false,
      replayShadowSnapshot: false,
      replayShadowInert: false,
      replayShadowInflight: false,
    },
    effects: [{ kind: "cancel_timer", name: "replay_shadow" }],
  };
}

/**
 * Whether a frame of tugcode's mid-turn snapshot, arriving under a shadowed
 * bracket, carries something the live cycle lacks. The snapshot re-emits
 * the whole turn so a freshly-bound card can rebuild it, and the live
 * handlers are not all idempotent over that: a re-applied `tool_result`
 * would run the steering pickup a second time and forward a queued prompt,
 * and a re-applied `tool_use` would flip a streaming turn back to
 * `tool_work`. So a tool frame passes only when the card never saw what it
 * carries. Block opens (idempotent by coordinate), text (which the snapshot
 * carries whole and the handler replaces), and the turn's end pass; the
 * snapshot's own opener and anything else is set aside.
 */
function snapshotFrameIsNews(state: CodeSessionState, event: CodeSessionEvent): boolean {
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey === undefined ? undefined : state.scratch.get(turnKey);
  const liveCall = (toolUseId: string): ToolUseMessage | null => {
    const index = entry?.toolCallIndex.get(toolUseId);
    const message = index === undefined ? undefined : entry?.messages[index];
    return message?.kind === "tool_use" ? message : null;
  };
  switch (event.type) {
    case "content_block_start":
    case "assistant_text":
    case "thinking_text":
    case "turn_complete":
      return true;
    case "tool_use": {
      const call = liveCall(event.tool_use_id);
      return call === null || isEmptyToolInput(call.input);
    }
    case "tool_result":
      return liveCall(event.tool_use_id)?.status === "pending";
    case "tool_use_structured": {
      const call = liveCall(event.tool_use_id);
      return call !== null && call.structuredResult === null;
    }
    default:
      return false;
  }
}

function isEmptyToolInput(input: unknown): boolean {
  return typeof input !== "object" || input === null || Object.keys(input).length === 0;
}

/**
 * `begin_catch_up` — a dormant body, shown again, is about to ask for what
 * it missed; the store wrapper sends the request. Marks the catch-up
 * outstanding until its bracket closes, or `CATCH_UP_DEADLINE_MS`.
 *
 * Nothing the card holds is reset here. A card that went dormant mid-turn
 * keeps its cycle standing: the turn streamed on, and may have ended, while
 * the page heard nothing, and it is the catch-up's bracket that supersedes the
 * cycle when it opens (`handleReplayStarted`), bringing the turn back whole —
 * committed from the JSONL if it ended, or as tugcode's snapshot of the turn
 * in flight if it has not. Until then the cycle stands, so a catch-up that
 * never answers leaves the card holding its turn rather than idle over a turn
 * still running.
 *
 * A card that went dormant inside a bracket keeps `replaying`: the bracket
 * lost its tail with the subscription, and the store re-asks it, so the next
 * `replay_started` is taken as the bracket that completes it
 * (`CatchUpState.reask`). Its close takes the window it reports when the
 * store re-sent the bracket's own window, as that read would have, and keeps
 * the loaded window's start when it could not and asked for what follows the
 * turns it holds. Asked while a bracket runs, the ask may be dropped
 * (`CatchUpState.behind`). The bracket's deadlines start again from here.
 *
 * A shadow standing at the sleep is dropped: its close was sent while the
 * card heard nothing, and the catch-up, asked after everything the shadow
 * stood for, is the authority now.
 *
 * A reveal inside the catch-up's own open bracket asks nothing: the move is
 * refused, and the state comes back with no ask added and no deadline armed.
 * So does a reveal on a wire that is not open: a frame written to it is
 * dropped, and the reconnect's own read brings the card what it missed. The
 * store, which mints the ask's id and sends it, sends nothing then.
 */
function handleBeginCatchUp(
  state: CodeSessionState,
  event: BeginCatchUpEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const woke = handleWoke(state);
  if (state.catchUp.stage === "open") {
    devLog.warn("code-session-store", "catch-up open → asked is not a move it makes; refusing");
    return woke;
  }
  if (state.transportState !== "online") {
    devLog.warn("code-session-store", `a reveal on a ${state.transportState} wire asks nothing`);
    return woke;
  }
  const lifted = liftReplayShadow(woke.state);
  const replaying = state.phase === "replaying";
  const running = replaying || state.replayShadowActive ? state.catchUp.lastBracket : null;
  const keepsWindow = !replaying || state.catchUp.openWindow === null;
  const ask: CatchUpAsk = { id: event.askId, keepsWindow, heldTurns: [] };
  const asked = moveCatchUp(lifted.state, "asked", {
    reask: replaying,
    behind:
      replaying || (running !== null && !running.inflight) ? { askId: running?.askId ?? null } : null,
    spawned: false,
    asks: [...state.catchUp.asks, ask],
    held: [],
  });
  return {
    state: asked,
    effects: [
      ...woke.effects,
      ...lifted.effects,
      { kind: "schedule_timer", name: "catch_up", ms: CATCH_UP_DEADLINE_MS, fire: { type: "tick_catch_up" } },
    ],
  };
}

/**
 * `tick_catch_up` — `CATCH_UP_DEADLINE_MS` passed since the ask, or since the
 * re-ask, and no bracket opened: the session did not answer. The catch-up
 * ends, and what the session said meanwhile is applied now, in order, as it
 * would have been had nothing been asked. The ask stays owed an answer
 * ({@link CatchUpState.asks}), so a bracket that names it late is still taken
 * as its answer. A stale tick — the bracket opened, or the catch-up already
 * ended — does nothing.
 */
function handleTickCatchUp(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  if (state.catchUp.stage !== "asked") return { state, effects: [] };
  return sendWhatWaitedOnTheCatchUp(endCatchUpUnanswered(state));
}

/**
 * `session_spawn_state` — tugcast says the session is spawning, or that the
 * spawn is ready (`live`). A catch-up asked of a session that is spawning is
 * front-queued by tugcast and answered once the spawn is ready, so the first
 * `spawning` heard while it waits arms its deadline afresh, once: a spawn's
 * horizon runs from its start, not from the ask. `live` arms nothing, so a
 * session flapping between the two cannot hold the catch-up — and the queue
 * behind it — open. A second `spawning` with no answer between is that flap:
 * the session respawns faster than it answers, the ask is let go, and the
 * catch-up ends as its deadline would ({@link endCatchUpOverALostAsk}).
 * Anything else is untouched.
 */
function handleSessionSpawnState(
  state: CodeSessionState,
  event: SessionSpawnStateEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const waitedOn = askWaitedOn(state);
  if (state.catchUp.stage !== "asked" || event.state !== "spawning" || waitedOn === undefined) {
    return { state, effects: [] };
  }
  if (state.catchUp.spawned) {
    devLog.warn("code-session-store", "the session respawned again before answering the catch-up; letting the ask go");
    return endCatchUpOverALostAsk(state, [waitedOn]);
  }
  return {
    state: { ...state, catchUp: { ...state.catchUp, spawned: true } },
    effects: [{ kind: "schedule_timer", name: "catch_up", ms: CATCH_UP_DEADLINE_MS, fire: { type: "tick_catch_up" } }],
  };
}

/**
 * `request_replay_dropped` — a `request_replay` this card named was dropped
 * unanswered: by tugcast from a session's queue (a reset, or a retry over a
 * spawn that died), or by tugcode because it arrived while a replay ran
 * (`replay_in_flight`). The ask is let go; when it is the one the catch-up
 * waits on, the catch-up ends now, as its deadline would, rather than five
 * seconds later, and the bracket it stood behind earns no second ask. An ask
 * the card no longer owes an answer is nothing to end.
 */
function handleRequestReplayDropped(
  state: CodeSessionState,
  event: RequestReplayDroppedEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const ask = state.catchUp.asks.find((a) => a.id === event.askId);
  if (ask === undefined) return { state, effects: [] };
  return state.catchUp.stage === "asked" && askWaitedOn(state) === ask
    ? endCatchUpOverALostAsk(state, [ask])
    : { state: letAsksGo(state, [ask]), effects: [] };
}

/**
 * A `transport_close` while the catch-up waits: the answer, sent on a wire
 * that has closed, will never be heard, so every ask owed one is let go and
 * the catch-up ends before the close is reduced. What the session said
 * meanwhile is let go with it, never applied: the reconnect's bracket reads
 * the session again, every turn of it, and a turn boundary claimed from a
 * held frame would write a queued send to a socket that is gone. An open
 * bracket is left to the close, whose phase change ends it.
 *
 * The same holds for an ask still owed after its catch-up lapsed: its late
 * answer was to come on this wire, so it is let go too, with the tails held
 * for it. Kept, it would wait for an answer that cannot come, and every arc
 * note heard meanwhile would be held for it ({@link arcNoteStreamIsStale}).
 */
function endCatchUpWithTheWire(state: CodeSessionState): { state: CodeSessionState; effects: Effect[] } {
  if (state.transportState === "offline") return handleTransportClose(state);
  if (state.catchUp.stage !== "asked") return handleTransportClose(letAsksGo(state, state.catchUp.asks));
  const closed = handleTransportClose(moveCatchUp(letAsksGo(state, state.catchUp.asks), "none"));
  return { state: closed.state, effects: [{ kind: "cancel_timer", name: "catch_up" }, ...closed.effects] };
}

/**
 * `tick_replay_shadow` — `REPLAY_SHADOW_DEADLINE_MS` passed since a
 * bracket was shadowed and no `replay_complete` lifted it. The shadow
 * lifts on its own so the live turn's frames flow again; no error is
 * raised, because no bracket was entered and the card lost nothing.
 */
function handleTickReplayShadow(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.replayShadowActive) {
    return { state, effects: [] };
  }
  devLog.warn(
    "code-session-store",
    "shadowed replay bracket never closed; lifting the shadow",
  );
  // Whatever bracket an ask stood behind is over, so its close is not coming.
  const lifted = liftReplayShadow(state);
  return { state: { ...lifted.state, catchUp: { ...lifted.state.catchUp, behind: null } }, effects: lifted.effects };
}

/**
 * `tick_interrupt_silence` — the stop went out and nothing came back:
 * no `turn_complete`, no `turn_cancelled`, no `interrupt_noop`, no
 * terminal. Every one of those cancels this timer by clearing
 * `interruptInFlight`, so reaching here means the protocol went quiet.
 *
 * What the deck knows is that its stop was not answered, and that is
 * all it says. `interruptInFlight` falls so the card stops claiming an
 * interrupt is in progress, the interrupt segment closes so the turn
 * clock does not count the unanswered window twice, and `stopStalled`
 * rises so the stop control can become Force Stop.
 *
 * **`pendingTurn` stays open** ([P01]). The far end may still be
 * writing, and committing a turn on a timer would be exactly the kind
 * of confident lie the app-wide restore modal told. The turn is
 * committed by a real turn end or not at all — and Force Stop's own
 * receipt produces one in about a second.
 *
 * Dropped when the flag is already false: the timer is cancelled on
 * every fall, and this guards the tick that races the cancel.
 */
function handleTickInterruptSilence(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.interruptInFlight) {
    return { state, effects: [] };
  }
  const end = Date.now();
  const interruptInFlightIntervals =
    state.interruptInFlightSegmentStartedAt === null
      ? state.interruptInFlightIntervals
      : [
          ...state.interruptInFlightIntervals,
          [state.interruptInFlightSegmentStartedAt, end] as const,
        ];
  return {
    state: {
      ...state,
      interruptInFlight: false,
      pendingInterruptReason: null,
      interruptInFlightSegmentStartedAt: null,
      interruptInFlightIntervals,
      stopStalled: true,
    },
    effects: [],
  };
}

/**
 * `tick_stream_stall` — a live turn has produced nothing for
 * `STREAM_SILENCE_STALL_MS`.
 *
 * It raises one flag and stops. No turn is committed ([P01]), no `lastError`
 * is stamped ([P05]), no frame is sent, and the submit button stays Stop —
 * a stalled stream leaves loopback healthy and the stop entirely
 * deliverable. What changes is only what the card *says*: it stops claiming
 * to be streaming and starts saying it is waiting, which is the difference
 * the report this arc came from was actually about.
 *
 * Dropped outside a live turn: the timer is cancelled by
 * `streamStallCancelEffect` on every exit, and this guards the tick that
 * races the cancel. Idempotent on an already-raised flag, so a re-arm that
 * fires twice costs nothing.
 */
function handleTickStreamStall(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!isStallWatchedPhase(state.phase) || state.streamStalled || state.compacting) {
    return { state, effects: [] };
  }
  return { state: { ...state, streamStalled: true }, effects: [] };
}

/**
 * `force_stop` — the user pressed the control an unanswered stop turned
 * the submit button into. One frame: `stop_all_work`, which tugcode has
 * implemented and answered since the arc machinery needed it, so Force
 * Stop needs no new protocol.
 *
 * `task_ids` is empty on purpose. tugcode keeps no open-job set of its
 * own — the ids ride the verb from tugcast's supervisor, which holds
 * them — so a deck-origin stop skips the per-task `stop_task` courtesy
 * and goes straight to the group sweep, which is the rung that actually
 * ends the work.
 *
 * `stopStalled` is deliberately left standing: the frame has gone out
 * and nothing has come back yet, which is the same state the card was
 * already in. What clears it is the answer — `turn_cancelled` from
 * `handleStopAllWork`'s own teardown, or `stop_all_work_done`.
 *
 * Guarded on `stopStalled` ([P02]): there is no route to this frame that
 * does not run through a stop the session failed to answer. A dispatch
 * from anywhere else returns the same state reference and sends nothing.
 */
function handleForceStop(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.stopStalled) {
    return { state, effects: [] };
  }
  return {
    state,
    effects: [
      { kind: "send-frame", msg: { type: "stop_all_work", task_ids: [] } },
    ],
  };
}

/**
 * `stop_all_work_done` — tugcode swept the group and its respawn acked.
 *
 * The belt to `turn_cancelled`'s braces. `handleStopAllWork` sets
 * `activeTurn.interrupted` before it tears down, so the drain's EOF
 * normally emits `turn_cancelled{is_recovery:true}` and that commits the
 * turn. But tugcode sends this frame on its *failure* paths too — a
 * teardown that half-worked still swept the group — and on those paths
 * the cancel may never come. Clearing `stopStalled` here means the card
 * settles either way.
 *
 * The cancel is written during the teardown, before this frame, so a turn
 * the deck still holds open here is one no frame will ever end — tugcode had
 * no turn of its own to cancel. Force Stop has to stop, so this commits it
 * as interrupted, as `turn_cancelled` would have.
 */
function handleStopAllWorkDone(
  state: CodeSessionState,
): { state: CodeSessionState; effects: Effect[] } {
  if (!state.stopStalled) {
    return { state, effects: [] };
  }
  const settled: CodeSessionState = { ...state, stopStalled: false };
  if (holdsLiveTurn(settled)) {
    return handleTurnCancelled(
      { ...settled, pendingInterruptReason: settled.pendingInterruptReason ?? "recovery" },
      endOfAnUnendableTurn(),
    );
  }
  return { state: settled, effects: [] };
}

/**
 * Abandon an open replay bracket: error the card on itself with the
 * caller's cause, and take the bracket's half-built state with it — a
 * cycle in scratch, a load-previous batch that will never be flushed.
 * Turns the bracket already committed stay.
 *
 * Shared by both replay deadlines so the two endings cannot drift; each
 * supplies only the cause and the copy.
 */
function abandonBracket(
  state: CodeSessionState,
  cause: SessionLastError["cause"],
  message: string,
): { state: CodeSessionState; effects: Effect[] } {
  const effects: Effect[] = [{ kind: "cancel_timer", name: "soft_budget" }];
  if (state.replayPrependActive) {
    effects.push({ kind: "discard-prepend" });
  }
  const { slice, effects: erroredEffects } = enterErrored({
    cause,
    message,
    at: Date.now(),
  });
  // A re-ask still waiting on the bracket it would complete waits no longer:
  // that bracket is over, and what it said since the reveal goes with it.
  // An open catch-up ends with the phase ({@link endCatchUpWithItsBracket}).
  const catchUpEnded = state.catchUp.stage === "asked";
  return {
    state: {
      ...(catchUpEnded ? moveCatchUp(state, "none", { behind: null }) : state),
      activeMsgId: null,
      scratch: new Map(),
      toolUseStartedAt: new Map(),
      pendingApproval: null,
      pendingQuestion: null,
      waitingQuestions: [],
      prevPhase: null,
      pendingTurn: null,
      replayPrependActive: false,
      replayPreflightActive: false,
      replaySoftBudgetElapsed: false,
      replayTimeoutDwellActive: false,
      ...slice,
    },
    effects: [
      ...effects,
      ...erroredEffects,
      ...(catchUpEnded ? [{ kind: "cancel_timer" as const, name: "catch_up" }] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Snapshot derivation helpers ([D07])
// ---------------------------------------------------------------------------

/**
 * State fields a streamed text or thinking delta may move without anything
 * the snapshot's readers draw having changed: the in-flight turn's scratch
 * (whose growing text the `PropertyStore` already carries, [L22]) and the
 * stream clock, whose one projection ({@link ActiveTurnSnapshot.lastHeardAt})
 * is read only once the stream has gone quiet, which publishes.
 */
const TEXT_ONLY_FIELDS: ReadonlySet<string> = new Set([
  "scratch",
  "lastStreamEventAt",
  "maxStreamGapMs",
  "firstAssistantDeltaAt",
]);

/**
 * True when `next` differs from `prev` only by text growing inside Messages
 * that already existed — the change a streamed delta usually makes, and the
 * one the snapshot does not publish.
 *
 * Read by what changed, not by the event's name. A delta that also cleared a
 * stall or a retry, released a held send, moved the active message, or
 * minted a Message changed something a reader draws, and is structural. Every
 * other state field is compared by identity, so a field a later delta handler
 * starts to move publishes rather than going quietly unseen.
 */
export function isTextOnlyChange(
  prev: CodeSessionState,
  next: CodeSessionState,
): boolean {
  if (prev === next) return true;
  for (const key of Object.keys(next) as (keyof CodeSessionState)[]) {
    if (TEXT_ONLY_FIELDS.has(key)) continue;
    if (prev[key] !== next[key]) return false;
  }
  if (Object.keys(prev).length !== Object.keys(next).length) return false;
  const pending = next.pendingTurn;
  if (pending === null) return prev.scratch === next.scratch;
  const before = prev.scratch.get(pending.turnKey);
  const after = next.scratch.get(pending.turnKey);
  if (before === undefined || after === undefined) return before === after;
  if (before.messages.length !== after.messages.length) return false;
  for (let i = 0; i < after.messages.length; i += 1) {
    const a = before.messages[i];
    const b = after.messages[i];
    if (a === b) continue;
    if (
      a.kind !== b.kind ||
      a.messageKey !== b.messageKey ||
      (b.kind !== "assistant_text" && b.kind !== "assistant_thinking")
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Derive the public {@link ActiveTurnSnapshot} from reducer state.
 * Returns `null` when no turn is in flight. Used by
 * `CodeSessionStore.getSnapshot` to project `state.pendingTurn` +
 * `state.scratch[turnKey]` onto the snapshot surface.
 *
 * Pure: returns a fresh object each call. The class wrapper memoizes
 * the full snapshot, so callers don't pay re-derivation costs across
 * quiescent reads.
 */
export function deriveActiveTurnSnapshot(
  state: CodeSessionState,
): ActiveTurnSnapshot | null {
  const pending = state.pendingTurn;
  if (pending === null) return null;
  const entry = state.scratch.get(pending.turnKey);
  const messages: ReadonlyArray<Message> =
    entry !== undefined ? entry.messages : [];
  return {
    turnKey: pending.turnKey,
    submitAt: pending.submitAt,
    origin: pending.origin,
    suppressed: pending.suppressed === true,
    messages,
    inputProgress: entry?.inputProgress ?? {},
    inputLandedAt: entry?.inputLandedAt ?? {},
    lastHeardAt: state.lastStreamEventAt,
  };
}

// ---------------------------------------------------------------------------
// Shell exchanges ([P06]/[P12])
// ---------------------------------------------------------------------------

/**
 * A turn's sort timestamp for interleaving shell exchanges among Claude turns
 * ([P07]). The opener message's `createdAt` is the turn's start: a
 * `user_message`'s `submitAt`, an assistant opener's mint time, a shell
 * exchange's `startedAtMs`. Falls back to `endedAt` for an empty turn.
 */
function turnSortTs(turn: TurnEntry): number {
  return turn.messages[0]?.createdAt ?? turn.endedAt;
}

/**
 * Build a committed `shell`-origin `TurnEntry` around one exchange message.
 * Shell turns bypass the Claude turn machinery (no scratch / activeTurn /
 * phase) — they append directly to `transcript`. Telemetry fields are zero /
 * null: a shell exchange has no tokens, no TTFT, no approvals.
 */
function buildShellTurnEntry(msg: ShellExchangeMessage, anchorMsgId?: string): TurnEntry {
  const end = msg.settledAtMs ?? msg.startedAtMs;
  const wall = Math.max(0, end - msg.startedAtMs);
  // Honest end-state so the Z1B badge reads the exchange's outcome: a
  // settled non-zero exit is an error, a kill (null exit) is interrupted,
  // and an in-flight or clean exit is complete. Drives `endStateBadgeFor`
  // in the shell Z1B exactly as `turn_complete` drives it for a Claude turn.
  const settled = msg.settledAtMs !== null;
  const turnEndReason: TurnEndReason = !settled
    ? "complete"
    : msg.exitCode === null
      ? "interrupted"
      : msg.exitCode === 0
        ? "complete"
        : "error";
  return {
    turnKey: `shell-${msg.exchangeId}`,
    msgId: msg.exchangeId,
    ...(anchorMsgId !== undefined ? { anchorMsgId } : {}),
    origin: "shell",
    messages: [msg],
    // `result` is coarse (`success | interrupted`): a non-zero exit still ran
    // to completion — its failure nuance rides `turnEndReason: "error"`. Only
    // a kill / timeout is `interrupted`.
    result: turnEndReason === "interrupted" ? "interrupted" : "success",
    endedAt: end,
    wallClockMs: wall,
    awaitingApprovalMs: 0,
    transportDowntimeMs: 0,
    activeMs: wall,
    ttftMs: null,
    ttftcMs: null,
    reconnectCount: 0,
    maxStreamGapMs: 0,
    turnEndReason,
    cost: {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      totalCostUsd: 0,
    },
  };
}

/**
 * Insert a turn into `transcript` at its timestamp position (stable: a tie
 * lands AFTER existing turns, so a live exchange whose timestamp equals the
 * newest turn still appends). For a live shell exchange the timestamp is the
 * newest, so this is an append; for a restored one ([P07]) it lands between
 * the Claude turns it happened among.
 */
function insertTurnByTimestamp(
  transcript: ReadonlyArray<TurnEntry>,
  entry: TurnEntry,
): TurnEntry[] {
  const ts = turnSortTs(entry);
  const next = transcript.slice();
  let i = next.length;
  while (i > 0 && turnSortTs(next[i - 1]) > ts) i--;
  next.splice(i, 0, entry);
  return next;
}

/**
 * Append a Claude turn, keeping it interleaved with any ink turns that were
 * restored *ahead* of it ([P07]). Claude turns replay (and stream) in
 * ascending-timestamp order, so relative to each other an append already is a
 * timestamp sort — this helper only slides the new turn left past a run of
 * trailing *ink* turns (shell, refs) whose timestamp is greater. That is
 * exactly the reload race: a ledger restore (`list_shell_exchanges`,
 * `list_refs`) can land before the JSONL replay, seating restored ink rows
 * ahead of the Claude turns they happened among; without this the replayed
 * Claude turn would append to the end instead of interleaving back to its own
 * timestamp. It never reorders two non-ink turns (the walk stops at the first
 * non-ink tail entry), so every existing Claude-path ordering is untouched.
 *
 * The store wrapper owns `_transcript`, so this pure helper runs there (via the
 * `append-transcript` effect), not inside the reducer's `CodeSessionState`.
 */
export function appendTurnInterleavingInk(
  transcript: ReadonlyArray<TurnEntry>,
  entry: TurnEntry,
): TurnEntry[] {
  const ts = turnSortTs(entry);
  const next = transcript.slice();
  let i = next.length;
  while (i > 0 && isInkOrigin(next[i - 1]!.origin) && turnSortTs(next[i - 1]!) > ts) {
    i--;
  }
  next.splice(i, 0, entry);
  return hoistInkAnchoredTo(next, entry);
}

/**
 * Does `turn` answer to `anchor`? True when the turn's wire `msgId` is the
 * anchor, or when it holds a Message minted under that `msg_id`.
 *
 * The second test is for compaction re-append, where one `message.id` can
 * appear at two file positions: `wireMessageKey` is `` `${msgId}-b${index}` ``,
 * so a turn carrying such a Message is a turn that anchor names even when the
 * turn's own `msgId` ended up being a later one.
 */
function turnAnswersToAnchor(turn: TurnEntry, anchor: string): boolean {
  if (turn.msgId === anchor) return true;
  const prefix = `${anchor}-b`;
  return turn.messages.some((m) => m.messageKey.startsWith(prefix));
}

/**
 * Order two ink turns that share one anchor ([P03], R04). Settle time first,
 * then ledger row id — the two ink ledgers assign ids independently, so an id
 * comparison across them means nothing, but a settle time always does.
 *
 * A refs run has no numeric row id (its table is keyed by session), so it
 * sorts after a shell row it settled with in the same millisecond. Arbitrary
 * but deterministic, which is the property that matters.
 */
function compareInkSiblings(a: TurnEntry, b: TurnEntry): number {
  if (a.endedAt !== b.endedAt) return a.endedAt - b.endedAt;
  return inkLedgerRowId(a) - inkLedgerRowId(b);
}

/** The `shell_exchanges` row id behind a restored shell turn, or `Infinity`. */
function inkLedgerRowId(entry: TurnEntry): number {
  const match = /^shell-restored-(\d+)$/.exec(entry.turnKey);
  return match === null ? Number.POSITIVE_INFINITY : Number(match[1]);
}

/**
 * Move every ink turn anchored to `turn` so it sits immediately after it
 * ([P05]).
 *
 * This is what makes the final transcript identical whichever way the boot
 * race falls: a ledger restore that lands before the JSONL replay seats its
 * rows by timestamp against turns that do not exist yet, and this re-seats
 * them the moment their anchor turn arrives. It is also what fixes the common
 * window case (R02) — an older row whose anchor was outside the loaded window
 * moves into place as `loadPrevious` brings that turn in.
 */
function hoistInkAnchoredTo(transcript: TurnEntry[], turn: TurnEntry): TurnEntry[] {
  if (isInkOrigin(turn.origin) || turn.msgId === "") return transcript;
  const claimed = transcript.filter(
    (t) => t.anchorMsgId !== undefined && t !== turn && turnAnswersToAnchor(turn, t.anchorMsgId),
  );
  if (claimed.length === 0) return transcript;
  const rest = transcript.filter((t) => !claimed.includes(t));
  claimed.sort(compareInkSiblings);
  rest.splice(rest.indexOf(turn) + 1, 0, ...claimed);
  return rest;
}

/**
 * Seat a restored ink turn at the position it was written at ([P03]).
 *
 * The anchor names the transcript turn this row followed when it was written.
 * The row goes immediately after the **last** entry answering to that anchor,
 * and after any ink already seated there that sorts before it.
 *
 * Every miss — no anchor at all (a live row, or one written before the column
 * existed), or an anchor naming a turn not in the loaded window — falls back
 * to {@link insertTurnByTimestamp}, which is what every ink row used to do.
 * That fallback is deliberate [L23] posture: a bad anchor costs a row its
 * position, never its existence. On a long session it is also the *common*
 * path at first paint, because Claude turns load windowed while ink restores
 * whole — {@link hoistInkAnchoredTo} re-seats those rows as their anchors
 * arrive.
 */
export function insertInkAnchored(
  transcript: ReadonlyArray<TurnEntry>,
  entry: TurnEntry,
): TurnEntry[] {
  const anchor = entry.anchorMsgId;
  if (anchor === undefined) return insertTurnByTimestamp(transcript, entry);

  let at = -1;
  for (let i = transcript.length - 1; i >= 0; i--) {
    if (turnAnswersToAnchor(transcript[i]!, anchor)) {
      at = i;
      break;
    }
  }
  if (at === -1) return insertTurnByTimestamp(transcript, entry);

  // Step past siblings already seated under this anchor that come before it.
  while (
    at + 1 < transcript.length &&
    transcript[at + 1]!.anchorMsgId === anchor &&
    compareInkSiblings(transcript[at + 1]!, entry) < 0
  ) {
    at++;
  }

  const next = transcript.slice();
  next.splice(at + 1, 0, entry);
  return next;
}

/**
 * Upsert an ink turn into the committed transcript ([P12]): replace the turn
 * with the same `turnKey` in place (settle preserving mount identity / row
 * position), or insert a new one at its anchored position (mint). This is
 * what makes a streaming run update the row it already owns instead of
 * growing a new one per batch. The store wrapper owns `_transcript`, so this
 * pure helper runs there (via the `ingest-ink-turn` effect), not inside the
 * reducer's `CodeSessionState`.
 *
 * A live row carries no anchor and mints at the transcript's end, which is
 * where it belongs at the moment of the act ([P06]); a restored row mints at
 * the position it recorded ([P03]).
 */
export function upsertInkTurn(
  transcript: ReadonlyArray<TurnEntry>,
  entry: TurnEntry,
): TurnEntry[] {
  const idx = transcript.findIndex((t) => t.turnKey === entry.turnKey);
  if (idx !== -1) {
    const next = transcript.slice();
    next[idx] = entry;
    return next;
  }
  return insertInkAnchored(transcript, entry);
}

/**
 * Insert an arc note among a turn's messages at its own clock position.
 *
 * The note goes after every message whose `createdAt` is not later than its
 * own, and before the first run of later ones — so a note carries the seat it
 * had when it happened, never the seat its arrival order would give it. Ties
 * keep arrival order: a note at the same instant as a message lands after it.
 *
 * This is the one placement rule for an arc note inside a turn, shared by the
 * restore pass ({@link absorbArcNotes}) and the live seat, so the two readings
 * cannot drift apart. Returns a new array; the input is not touched.
 */
export function insertNoteByClock(
  messages: ReadonlyArray<Message>,
  note: SystemNote,
): Message[] {
  const next = messages.slice();
  let at = next.length;
  while (at > 0 && next[at - 1]!.createdAt > note.createdAt) at--;
  next.splice(at, 0, note);
  return next;
}

/**
 * Absorb restored arc-note ink rows into the turns they narrated ([P12]).
 *
 * An arc note seated live lands INSIDE the streaming turn ({@link
 * handleArcNote}); after a relaunch the same note re-arrives as a shell
 * ledger row, which alone would seat it *between* turns — a transcript that
 * reads one way live and another way after every reopen. This pass closes
 * that gap deterministically from the clocks both sides already carry: the
 * ledger row's `startedAtMs` is the gesture's wall-clock, and replayed turns
 * carry their original submit/end times (the same clocks [P07]'s
 * between-turn interleave already trusts). An arc-note ink row whose
 * timestamp falls within a committed Claude turn's span is re-seated in that
 * turn as a `source: "arc"` system_note at its clock position among the
 * messages — the seat the note had when it happened.
 *
 * Runs wrapper-side on the committed transcript at every site that can
 * complete the pair — ink arriving (`ingest-ink-turn`), a turn arriving
 * (`append-transcript`), an older bracket committing (`flush-prepend`) — so
 * both orders of the reload race converge on the same reading. Idempotent
 * and dedup-safe: the re-seat keys on the ledger identity
 * (`arc-note-<exchangeId>`, the same key the live seat takes), and a turn
 * already carrying the note (by key, or an arc note with the identical
 * sentence) absorbs the row by dropping it. Returns the SAME array
 * reference when nothing moved, so a quiet pass costs no snapshot churn.
 *
 * A row no turn spans — a verb run by hand while the card sat idle, a
 * run-start line between stages — stays exactly where it is: between turns
 * is that note's true seat.
 */
export function absorbArcNotes(
  transcript: ReadonlyArray<TurnEntry>,
): ReadonlyArray<TurnEntry> {
  interface Seat {
    turnIndex: number;
    note: SystemNote;
    duplicate: boolean;
  }
  const seats = new Map<number, Seat>();
  for (let i = 0; i < transcript.length; i++) {
    const row = transcript[i]!;
    if (row.origin !== "shell") continue;
    const msg = row.messages[0];
    if (
      row.messages.length !== 1 ||
      msg === undefined ||
      msg.kind !== "shell_exchange" ||
      !matchesArcNote(msg.command)
    ) {
      continue;
    }
    const ts = msg.startedAtMs;
    for (let t = 0; t < transcript.length; t++) {
      const turn = transcript[t]!;
      if (isInkOrigin(turn.origin)) continue;
      if (ts < turnSortTs(turn) || ts > turn.endedAt) continue;
      const key = `arc-note-${msg.exchangeId}`;
      const text = arcNoteSentence(msg);
      const duplicate = turn.messages.some(
        (m) =>
          m.messageKey === key ||
          (m.kind === "system_note" && m.source === "arc" && m.text === text),
      );
      seats.set(i, {
        turnIndex: t,
        duplicate,
        note: {
          kind: "system_note",
          messageKey: key,
          createdAt: ts,
          text,
          command: msg.command,
          source: "arc",
        },
      });
      break;
    }
  }
  if (seats.size === 0) return transcript;
  const next: TurnEntry[] = [];
  const insertsByTurn = new Map<number, SystemNote[]>();
  for (const seat of seats.values()) {
    if (seat.duplicate) continue;
    const list = insertsByTurn.get(seat.turnIndex) ?? [];
    list.push(seat.note);
    insertsByTurn.set(seat.turnIndex, list);
  }
  for (let i = 0; i < transcript.length; i++) {
    if (seats.has(i)) continue; // the row's content moved (or already lives) inside its turn
    const turn = transcript[i]!;
    const inserts = insertsByTurn.get(i);
    if (inserts === undefined) {
      next.push(turn);
      continue;
    }
    let messages: ReadonlyArray<Message> = turn.messages;
    for (const note of inserts) messages = insertNoteByClock(messages, note);
    next.push({ ...turn, messages });
  }
  return next;
}

function shellMessage(
  event: ShellExchangeStartedActionEvent | ShellExchangeCompleteActionEvent,
): ShellExchangeMessage {
  const settled = event.type === "shell_exchange_complete";
  return {
    kind: "shell_exchange",
    messageKey: `shell-${event.exchangeId}`,
    createdAt: event.startedAtMs,
    exchangeId: event.exchangeId,
    command: event.command,
    output: settled ? event.output : "",
    exitCode: settled ? event.exitCode : null,
    cwd: event.cwd,
    cwdAfter: settled ? event.cwdAfter : null,
    startedAtMs: event.startedAtMs,
    settledAtMs: settled ? event.settledAtMs : null,
    autoRouted: event.autoRouted === true,
  };
}

/**
 * `exchange_started` → mint an in-flight shell turn; `exchange_complete` →
 * settle it in place (or mint-whole for a restore / bare complete). Both build
 * the committed `TurnEntry` (pure) and emit an `ingest-ink-turn` effect; the
 * store wrapper upserts it into `_transcript` (which it owns) via
 * {@link upsertInkTurn}. No `CodeSessionState` mutation — shell turns are
 * disjoint from the Claude phase / activeTurn / scratch machinery ([P12]).
 */
function handleShellExchange(
  state: CodeSessionState,
  event: ShellExchangeStartedActionEvent | ShellExchangeCompleteActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // Only a restore carries an anchor, and a restore always arrives whole as a
  // `complete` — an in-flight exchange is live, and live ink belongs at the end.
  const anchorMsgId =
    event.type === "shell_exchange_complete" ? event.anchorMsgId : undefined;
  const entry = buildShellTurnEntry(shellMessage(event), anchorMsgId);
  return { state, effects: [{ kind: "ingest-ink-turn", entry }] };
}

/**
 * Whether the card's turn state lags the channel arc notes arrive on, so a
 * note cannot be seated by "which turn is open now": the body sleeps and
 * hears nothing of its session; a catch-up is asked or its bracket open; a
 * bracket is replaying; or a turn the card holds is a held tail
 * ({@link CatchUpAsk.heldTurns}) a late answer will replace wholesale. Notes
 * travel on CONTROL, which a dormant body still hears, so every one of these
 * can see notes arrive for turns the card has not yet heard.
 */
export function arcNoteStreamIsStale(state: CodeSessionState): boolean {
  const { catchUp } = state;
  return (
    catchUp.asleep ||
    catchUp.stage !== "none" ||
    state.phase === "replaying" ||
    catchUp.asks.some((ask) => ask.heldTurns.length > 0)
  );
}

/** `held` with `event` added, or put in place of the same note heard before. */
function withHeldArcNote(
  held: readonly ArcNoteActionEvent[],
  event: ArcNoteActionEvent,
): readonly ArcNoteActionEvent[] {
  return [...held.filter((h) => h.exchangeId !== event.exchangeId), event];
}

const ARC_NOTE_KEY_PREFIX = "arc-note-";

/**
 * The stream has just stopped being current: the arc notes already seated in
 * the open turn are taken back out and held with the rest. That turn is the
 * one a catch-up's bracket supersedes, or a held tail its answer replaces, and
 * either would drop a note sitting in it; held, each keeps its ledger identity
 * and its clock, and is seated again by them. The note's cwd is not kept on a
 * seated note, so a held one carries none — it only shapes a fallback row,
 * which the ledger's own copy of the row replaces by key.
 */
function holdSeatedArcNotes(state: CodeSessionState): CodeSessionState {
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey !== undefined ? state.scratch.get(turnKey) : undefined;
  if (turnKey === undefined || entry === undefined) return state;
  const isArcNote = (m: Message): m is SystemNote =>
    m.kind === "system_note" && m.source === "arc" && m.messageKey.startsWith(ARC_NOTE_KEY_PREFIX);
  const seated = entry.messages.filter(isArcNote);
  if (seated.length === 0) return state;
  let heldArcNotes = state.heldArcNotes;
  for (const note of seated) {
    heldArcNotes = withHeldArcNote(heldArcNotes, {
      type: "arc_note",
      exchangeId: note.messageKey.slice(ARC_NOTE_KEY_PREFIX.length),
      command: note.command ?? "",
      text: note.text,
      cwd: "",
      timestamp: note.createdAt,
    });
  }
  return {
    ...state,
    heldArcNotes,
    scratch: withScratchEntry(state.scratch, turnKey, {
      ...entry,
      messages: entry.messages.filter((m) => !isArcNote(m)),
    }),
  };
}

/**
 * Hold and seat arc notes at the edges of a stale stream, read once per
 * event as a transition. Going stale, the notes already seated in the open
 * turn are held ({@link holdSeatedArcNotes}). Current with notes held, each is
 * seated in clock order through {@link handleArcNote}, exactly as if it had
 * arrived now: into the open turn at its clock position when it narrates
 * that turn, and otherwise as its own ink row, which `absorbArcNotes` moves
 * into whichever committed turn its clock falls in — the restore path's rule,
 * so a card that slept through a run reads as one that watched it.
 */
function seatHeldArcNotes(
  prev: CodeSessionState,
  result: { state: CodeSessionState; effects: Effect[] },
): { state: CodeSessionState; effects: Effect[] } {
  if (arcNoteStreamIsStale(result.state)) {
    return arcNoteStreamIsStale(prev) ? result : { ...result, state: holdSeatedArcNotes(result.state) };
  }
  if (result.state.heldArcNotes.length === 0) return result;
  const held = [...result.state.heldArcNotes].sort((a, b) => a.timestamp - b.timestamp);
  let state: CodeSessionState = { ...result.state, heldArcNotes: [] };
  const effects = [...result.effects];
  for (const event of held) {
    const seated = handleArcNote(state, event);
    state = seated.state;
    effects.push(...seated.effects);
  }
  return { state, effects };
}

/**
 * `arc_note` reducer handler — seat an arc gesture's quiet line ([P12])
 * where a reader would expect the sentence in a conversation.
 *
 * A note that arrives while a turn is open narrates work THAT turn is doing —
 * the seated session ran the verb between two of its own tool calls — so it
 * goes into the open turn's scratch as a `source: "arc"` system_note, the
 * mid-turn seat a live compaction boundary takes ({@link
 * handleCompactBoundary}). Its place among the turn's messages is its own
 * clock, through {@link insertNoteByClock} — the same rule the restore pass
 * ({@link absorbArcNotes}) applies — so a note that arrives a little late on
 * its own channel still renders between the tool calls it happened among,
 * and the live reading and every reopen agree. It commits with the turn.
 *
 * A note with no open turn (a verb run by hand from a bare terminal, a
 * run-start line landing between stages) falls back to its own quiet ink row
 * at the transcript's end — built with the exchangeId the restore path mints
 * for the same ledger row, so a later ledger replay upserts the same turn key
 * instead of drawing the gesture twice.
 *
 * The suppressed-`/compact`-turn edge (open turn, no scratch) takes the same
 * fallback: a note must land somewhere, and a turn whose commit is dropped is
 * nowhere.
 *
 * So does a note **written before the open turn was asked for**. The Wheel
 * says a pick-up before it sends the ask that resumes the stage, but the two
 * travel on different channels and the ask can open the turn first. Such a
 * note does not narrate the turn — it introduces it — so it takes the
 * between-turns seat, whose row sorts by its own clock and lands above the
 * pending submission rather than inside the turn, under its ask.
 *
 * And a note heard while the card's stream is not current is not seated at
 * all yet: it is held ({@link arcNoteStreamIsStale}), and seated by this same
 * handler once the stream is current again ({@link seatHeldArcNotes}).
 */
function handleArcNote(
  state: CodeSessionState,
  event: ArcNoteActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  if (arcNoteStreamIsStale(state)) {
    return { state: { ...state, heldArcNotes: withHeldArcNote(state.heldArcNotes, event) }, effects: [] };
  }
  const turnKey = state.pendingTurn?.turnKey;
  const entry = turnKey !== undefined ? state.scratch.get(turnKey) : undefined;
  const predatesTurn =
    state.pendingTurn !== null && event.timestamp < state.pendingTurn.submitAt;
  if (turnKey === undefined || entry === undefined || predatesTurn) {
    const row = buildShellTurnEntry(
      shellMessage({
        type: "shell_exchange_complete",
        exchangeId: event.exchangeId,
        command: event.command,
        output: event.text,
        exitCode: 0,
        cwd: event.cwd,
        cwdAfter: null,
        startedAtMs: event.timestamp,
        settledAtMs: event.timestamp,
      }),
    );
    return { state, effects: [{ kind: "ingest-ink-turn", entry: row }] };
  }
  // Keyed on the ledger identity, not the per-turn systemNoteSeq: the same
  // note restored after a relaunch re-arrives as the `restored-N` ledger row,
  // and {@link absorbArcNotes} dedups its re-seat against exactly this key —
  // one gesture, one line, on every path.
  const note: SystemNote = {
    kind: "system_note",
    messageKey: `arc-note-${event.exchangeId}`,
    createdAt: event.timestamp,
    text: event.text,
    command: event.command,
    source: "arc",
  };
  return {
    state: {
      ...state,
      scratch: withScratchEntry(state.scratch, turnKey, {
        ...entry,
        messages: insertNoteByClock(entry.messages, note),
      }),
    },
    effects: [],
  };
}

// ---------------------------------------------------------------------------
// Refs runs — the second ink origin
// ---------------------------------------------------------------------------

function refsMessage(event: RefsResultActionEvent): RefsResultMessage {
  return {
    kind: "refs_result",
    messageKey: `refs-${event.runId}`,
    createdAt: event.startedAtMs,
    runId: event.runId,
    opKind: event.opKind,
    command: event.command,
    root: event.root,
    refs: event.refs,
    inFlight: event.inFlight,
    cancelled: event.cancelled,
    notice: event.notice,
    startedAtMs: event.startedAtMs,
    settledAtMs: event.settledAtMs,
  };
}

/**
 * Build a committed `refs`-origin `TurnEntry` around one run's message.
 * Like a shell turn it bypasses the Claude turn machinery entirely — no
 * scratch, no activeTurn, no phase — and carries zero telemetry, because a
 * search costs no tokens.
 */
export function buildRefsTurnEntry(msg: RefsResultMessage, anchorMsgId?: string): TurnEntry {
  const end = msg.settledAtMs ?? msg.startedAtMs;
  const wall = Math.max(0, end - msg.startedAtMs);
  // A cancelled run really was interrupted; everything else — including a
  // run that found nothing — ran to completion.
  const turnEndReason: TurnEndReason = msg.cancelled ? "interrupted" : "complete";
  return {
    turnKey: `refs-${msg.runId}`,
    msgId: msg.runId,
    ...(anchorMsgId !== undefined ? { anchorMsgId } : {}),
    origin: "refs",
    messages: [msg],
    result: msg.cancelled ? "interrupted" : "success",
    endedAt: end,
    wallClockMs: wall,
    awaitingApprovalMs: 0,
    transportDowntimeMs: 0,
    activeMs: wall,
    ttftMs: null,
    ttftcMs: null,
    reconnectCount: 0,
    maxStreamGapMs: 0,
    turnEndReason,
    cost: {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      totalCostUsd: 0,
    },
  };
}

/**
 * A refs run's state changed: mint its turn, or replace the one it already
 * owns. The event carries the run's whole state, so mint, every streaming
 * batch, and settle are one path — the ink upsert keeps the row's mount
 * identity and position across all of them ([L26]).
 */
function handleRefsResult(
  state: CodeSessionState,
  event: RefsResultActionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const entry = buildRefsTurnEntry(refsMessage(event), event.anchorMsgId);
  return { state, effects: [{ kind: "ingest-ink-turn", entry }] };
}

/**
 * The goal settlement every cancel commit performs, against the PRE-commit
 * state: a cancelled cycle is never a success, so the goal is left
 * possibly-active rather than achieved. A result that committed nothing
 * settles nothing.
 */
function settleGoalOnCancel(
  state: CodeSessionState,
  res: { state: CodeSessionState; effects: Effect[] },
): { state: CodeSessionState; effects: Effect[] } {
  const committedKey =
    state.pendingTurn !== null && res.state.pendingTurn === null
      ? state.pendingTurn.turnKey
      : null;
  const settled = settleGoalOnCycleCommit(res.state.goal, committedKey, false);
  return settled === res.state.goal
    ? res
    : { ...res, state: { ...res.state, goal: settled } };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Pure reducer. Returns the next state and an ordered effect list; the
 * class wrapper in `code-session-store.ts` processes the effects.
 */
export function reduce(
  state: CodeSessionState,
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return seatHeldArcNotes(state, reduceOnce(state, event));
}

/**
 * One event's reduction, before arc notes held over a stale stream are
 * seated. A catch-up that lapses re-applies the frames it set aside through
 * this rather than {@link reduce}, so no note is seated in the middle of that
 * replay, before the turns it commits are recorded as held tails.
 */
function reduceOnce(
  state: CodeSessionState,
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  return rememberClosedCycle(
    state,
    reconcileTurnAtEdges(
      state,
      forgetBehindWithItsShadow(endCatchUpWithItsBracket(reduceEvent(state, event))),
      event,
    ),
  );
}

/**
 * Run the reconcile rule at the edge this event made, if it made one: a new
 * latch reading (`server_turn`), a catch-up that ended however it ended
 * (answered, lapsed, let go, or with the wire), or the wire back `online`.
 * Read as transitions here, after any bracket's own close, so every ending
 * of a catch-up — a future one included — is an edge without each handler
 * having to say so. None is a timer.
 */
function reconcileTurnAtEdges(
  prev: CodeSessionState,
  result: { state: CodeSessionState; effects: Effect[] },
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  const next = result.state;
  const edge: ReconcileEdge | null =
    prev.catchUp.stage !== "none" && next.catchUp.stage === "none"
      ? "catch-up"
      : event.type === "server_turn"
        ? "latch"
        : prev.transportState !== "online" && next.transportState === "online"
          ? "transport"
          : null;
  if (edge === null) return result;
  const fired = reconcileTurn(next, edge, endTurnAsReconciled);
  if (fired === null) return result;
  return { state: fired.state, effects: [...result.effects, ...fired.effects] };
}

/**
 * The ids of a cycle that closed in this event, remembered as turns the card
 * is past. A cycle closes wherever its `pendingTurn` leaves — a commit, an
 * interrupt, a lost transport, a replayed turn's commit, a catch-up's answer
 * superseding it — so the move is read here, once, rather than at each of
 * those handlers.
 */
function rememberClosedCycle(
  prev: CodeSessionState,
  result: { state: CodeSessionState; effects: Effect[] },
): { state: CodeSessionState; effects: Effect[] } {
  const closing = prev.pendingTurn;
  if (closing === null) return result;
  const open = result.state.pendingTurn;
  if (open !== null && open.turnKey === closing.turnKey) return result;
  const knownTurnIds = rememberTurnIds(result.state.knownTurnIds, cycleTurnIds(closing));
  if (knownTurnIds === result.state.knownTurnIds) return result;
  return { ...result, state: { ...result.state, knownTurnIds } };
}

function reduceEvent(
  state: CodeSessionState,
  event: CodeSessionEvent,
): { state: CodeSessionState; effects: Effect[] } {
  // A catch-up's ask is ahead of its bracket: what the session said before
  // reading it is set aside ({@link CATCH_UP_HELD_FRAME_TYPES}).
  if (CATCH_UP_HELD_FRAME_TYPES.has(event.type) && catchUpAwaitsBracket(state)) {
    return holdForCatchUp(state, event);
  }
  // A shadowed bracket (`replayShadowActive`): the replay's frames are set
  // aside before any handler sees them. Only the translator's vocabulary
  // is shadowed, so the user's own actions, timer ticks and transport
  // events reach their handlers as ever; `replay_complete` is not in the
  // set and lifts the shadow in `handleReplayComplete`. From the mid-turn
  // snapshot's opener on, what the live cycle lacks is let through. Once a
  // catch-up has asked, its bracket's opener — the one naming its ask — is
  // never shadowed: the bracket is the authority over whatever the shadow
  // stood for.
  if (
    state.replayShadowActive &&
    SHADOWED_FRAME_TYPES.has(event.type) &&
    !(event.type === "replay_started" && state.catchUp.stage === "asked" && askNamed(state, event.ask_id) !== null)
  ) {
    if (event.type === "add_user_message" && event.inflightSnapshot === true) {
      return { state: { ...state, replayShadowSnapshot: !state.replayShadowInert }, effects: [] };
    }
    if (!state.replayShadowSnapshot || !snapshotFrameIsNews(state, event)) {
      return { state, effects: [] };
    }
  }
  switch (event.type) {
    case "send":
      return handleSend(state, event);
    case "shell_exchange_started":
    case "shell_exchange_complete":
      return handleShellExchange(state, event);
    case "arc_note":
      return handleArcNote(state, event);
    case "refs_result":
      return handleRefsResult(state, event);
    case "session_init":
      return handleSessionInit(state, event);
    case "content_block_start":
      return handleContentBlockStart(state, event);
    case "tool_input_progress":
      return handleToolInputProgress(state, event);
    case "assistant_text":
      return handleTextDelta(state, event, "assistant_text");
    case "thinking_text":
      return handleTextDelta(state, event, "assistant_thinking");
    case "tool_use":
      return handleToolUse(state, event);
    case "tool_result":
      return handleToolResult(state, event);
    case "tool_use_structured":
      return handleToolUseStructured(state, event);
    case "turn_complete": {
      // Settle the goal against the PRE-commit state (the pendingTurn the
      // commit consumes is the goal's cycle), then apply it to the
      // handler's result. A successful commit of the goal's own cycle
      // means the evaluator passed — the goal is achieved. An errored /
      // interrupted / suppressed cycle leaves it possibly-active.
      const res = handleTurnComplete(state, event);
      const committedKey =
        state.pendingTurn !== null && res.state.pendingTurn === null
          ? state.pendingTurn.turnKey
          : null;
      const settled = settleGoalOnCycleCommit(
        res.state.goal,
        committedKey,
        event.result === "success",
      );
      return settled === res.state.goal
        ? res
        : { ...res, state: { ...res.state, goal: settled } };
    }
    case "turn_cancelled":
      // Same goal settlement the `turn_complete` case performs.
      return settleGoalOnCancel(state, handleTurnCancelled(state, event));
    case "interrupt_noop":
      // A `no_turn` receipt can commit the deck's turn, so it settles the
      // goal as a cancel does.
      return settleGoalOnCancel(state, handleInterruptNoop(state, event));
    case "goal_feedback":
      return {
        state: {
          ...state,
          goal: reduceGoalOnFeedback(
            state.goal,
            event.condition,
            event.reason,
            state.pendingTurn?.turnKey ?? null,
          ),
        },
        effects: [],
      };
    case "control_request_forward":
      return handleControlRequestForward(state, event);
    case "respond_approval":
      return handleRespondApproval(state, event);
    case "respond_question":
      return handleRespondQuestion(state, event);
    case "interrupt_action":
      return handleInterrupt(state, event.reason);
    case "set_permission_mode":
      return handleSetPermissionMode(state, event);
    case "set_model":
      return handleSetModel(state, event);
    case "set_effort":
      return handleSetEffort(state, event);
    case "consume_draft_restore":
      return handleConsumeDraftRestore(state);
    case "insert_command_draft":
      return handleInsertCommandDraft(state, event);
    case "consume_command_insert":
      return handleConsumeCommandInsert(state);
    case "insert_jot":
      return handleInsertJot(state, event);
    case "consume_jot_insert":
      return handleConsumeJotInsert(state);
    case "insert_atom_draft":
      return handleInsertAtomDraft(state, event);
    case "consume_atom_insert":
      return handleConsumeAtomInsert(state);
    case "insert_files":
      return handleInsertFiles(state, event);
    case "consume_file_insert":
      return handleConsumeFileInsert(state);
    case "cancel_queued_send":
      return handleCancelQueuedSend(state, event);
    case "held_prompt_changed":
      return handleHeldPromptChanged(state, event);
    case "restore_held_prompt":
      return handleRestoreHeldPrompt(state, event);
    case "cost_update":
      return handleCostUpdate(state, event);
    case "api_retry":
      return handleApiRetry(state, event);
    case "model_refusal_fallback":
      return handleModelRefusalFallback(state, event);
    case "output_truncated":
      return handleOutputTruncated(state, event);
    case "compact_boundary":
      // The compaction is over once its boundary is here, said or not.
      return handleCompactBoundary(
        state.compacting ? { ...state, compacting: false } : state,
        event,
      );
    case "compaction_status":
      return handleCompactionStatus(state, event);
    case "compact_summary":
      return handleCompactSummary(state, event);
    case "session_stage":
      return handleSessionStage(state, event);
    case "session_relocation":
      return handleSessionRelocation(state, event);
    case "unknown_event":
      return handleUnknownEvent(state, event);
    case "permission_mode_refused":
      return handlePermissionModeRefused(state, event);
    case "streaming_usage":
      return handleStreamingUsage(state, event);
    case "context_breakdown":
      return handleContextBreakdown(state, event);
    case "directory_result":
      return handleDirectoryResult(state, event);
    case "system_metadata":
      // [D09] SessionMetadataStore owns this feed — drop explicitly.
      return { state, effects: [] };
    case "session_state_errored":
      return endCatchUpWithTheSession(state, (s) => handleSessionStateErrored(s, event));
    case "session_unknown":
      return endCatchUpWithTheSession(state, (s) => handleSessionUnknown(s, event, state.catchUp.stage !== "none"));
    case "session_not_owned":
      return endCatchUpWithTheSession(state, (s) => handleSessionNotOwned(s, event, state.catchUp.stage !== "none"));
    case "transcript_frame_refused":
      return handleTranscriptFrameRefused(state, event);
    case "request_replay_dropped":
      return handleRequestReplayDropped(state, event);
    case "seed_queued_sends":
      return handleSeedQueuedSends(state, event);
    case "network_path_satisfied":
      return handleNetworkPathSatisfied(state, event);
    case "transport_close":
      return endCatchUpWithTheWire(state);
    case "transport_open":
      return handleTransportOpen(state);
    case "transport_settled":
      return handleTransportSettled(state);
    case "cold_reveal_settled":
      return handleColdRevealSettled(state);
    case "error":
      return handleWireError(state, event);
    case "resume_failed":
      return endCatchUpWithTheSession(state, (s) => handleResumeFailed(s, event));
    case "replay_started":
      // A catch-up's bracket opening cancels the catch-up's horizon: its own
      // deadlines govern from here, and the catch-up ends with it.
      return handleReplayStarted(
        state.compacting ? { ...state, compacting: false } : state,
        event,
      );
    case "replay_complete": {
      // A catch-up's bracket closing ends the catch-up, in
      // {@link endCatchUpWithItsBracket} with every other way out of a bracket.
      const result = handleReplayComplete(state, event);
      // The session-created anchor is invariant and rides every success
      // `replay_complete` (windowed or full). Thread it onto whatever
      // state the handler's many branches returned — retaining the prior
      // value when this frame omits it (error / legacy) — so the single
      // assignment lives here rather than in each handler branch.
      const sessionCreatedAtMs =
        typeof event.sessionCreatedAtMs === "number"
          ? event.sessionCreatedAtMs
          : result.state.sessionCreatedAtMs;
      // A bracket that built the whole transcript with nothing refused is the
      // one thing that says the card is no longer missing any of it. Under a
      // shadow no bracket was entered, so none can.
      const closed = !state.replayShadowActive && state.phase === "replaying";
      const mended = closed && state.bracketMendsTranscript && !event.error && event.aborted !== true;
      const transcriptIncomplete = mended ? false : result.state.transcriptIncomplete;
      const bracketMendsTranscript = closed ? false : result.state.bracketMendsTranscript;
      return sessionCreatedAtMs === result.state.sessionCreatedAtMs &&
        transcriptIncomplete === result.state.transcriptIncomplete &&
        bracketMendsTranscript === result.state.bracketMendsTranscript
        ? result
        : {
            ...result,
            state: { ...result.state, sessionCreatedAtMs, transcriptIncomplete, bracketMendsTranscript },
          };
    }
    case "add_user_message":
      return handleAddUserMessage(state, event);
    case "follow_on_started":
      return handleFollowOnStarted(state, event);
    case "command_lifecycle":
      return handleCommandLifecycle(state, event);
    case "wake_started":
      return handleWakeStarted(state, event);
    case "assistant_opener":
      return handleAssistantOpener(state, event);
    case "tug_notice":
      return handleTugNotice(state, event);
    case "task_started":
      return handleTaskStarted(state, event);
    case "task_updated":
      return handleTaskUpdated(state, event);
    case "task_progress":
      return handleTaskProgress(state, event);
    case "background_tasks_changed":
      return handleBackgroundTasksChanged(state, event);
    case "clear_jobs_action":
      return handleClearJobs(state);
    case "command_descriptions":
      return handleCommandDescriptions(state, event);
    case "work_summaries":
      return handleWorkSummaries(state, event);
    case "bind_resume_acknowledged":
      return handleBindResumeAcknowledged(state);
    case "begin_load_previous":
      // Mark the next replay bracket as a prepend (older range). Pure
      // flag flip; the request itself is sent by the store wrapper.
      return { state: { ...state, replayPrependActive: true }, effects: [] };
    case "begin_catch_up":
      return handleBeginCatchUp(state, event);
    case "replay_asked":
      return { state: { ...state, catchUp: { ...state.catchUp, askedWindow: event.window } }, effects: [] };
    case "tick_catch_up":
      return handleTickCatchUp(state);
    case "session_spawn_state":
      return handleSessionSpawnState(state, event);
    case "went_dormant":
      return handleWentDormant(state);
    case "woke":
      return handleWoke(state);
    case "transcript_evicted":
      return handleTranscriptEvicted(state, event);
    case "tick_soft_budget":
      return handleTickSoftBudget(state);
    case "tick_timeout_dwell_done":
      return handleTickTimeoutDwellDone(state);
    case "tick_preflight_done":
      return handleTickPreflightDone(state);
    case "tick_replay_silence":
      return handleTickReplaySilence(state);
    case "tick_replay_bracket":
      return handleTickReplayBracket(state);
    case "tick_replay_shadow":
      return handleTickReplayShadow(state);
    case "tick_interrupt_silence":
      return handleTickInterruptSilence(state);
    case "tick_stream_stall":
      return handleTickStreamStall(state);
    case "force_stop":
      return handleForceStop(state);
    case "pop_interactive":
      return handlePopInteractive(state);
    case "stop_all_work_done":
      return settleGoalOnCancel(state, handleStopAllWorkDone(state));
    case "prompt_anchor":
      return handlePromptAnchor(state, event);
    case "rewind_preview_result":
      return handleRewindPreviewResult(state, event);
    case "rewind_result":
      return handleRewindResult(state, event);
    case "request_rewind_preview":
      return handleRequestRewindPreview(state, event);
    case "session_rewind_request":
      return handleSessionRewindRequest(state, event);
    case "server_turn":
      return handleServerTurn(state, event);
    default:
      return { state, effects: [] };
  }
}
