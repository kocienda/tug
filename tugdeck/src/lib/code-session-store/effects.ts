/**
 * Effect discriminated union per.
 *
 * The reducer in `reducer.ts` is a pure `(state, event) => { state, effects }`
 * function; the class wrapper in `code-session-store.ts` processes the
 * returned `effects[]` in order after each dispatch. Keeping effects
 * first-class makes every side effect grep-able and testable without a
 * live store.
 *
 * [D11] effect-list reducer
 */

import type { InboundMessage } from "@/protocol";
import type { ReplayWindow } from "@tugproto/inbound";
import type { CodeSessionEvent } from "./events";
import type { CodeSessionPhase, LiveMessageUsage, QuestionCallPatch, TurnEntry, TurnOrigin } from "./types";
import type { StageBoundaryFacts } from "./stages";

/** Logical channel a streaming write targets ([D07]). Combined with
 *  the turn's React-key seed (`turnKey`) and the Message's stable
 *  identity seed (`messageKey`) to form the final PropertyStore path:
 *  `turn.${turnKey}.message.${messageKey}.${channel}`.
 *
 *  Only one channel today: `"text"` — append-only text for
 *  `assistant_text` / `assistant_thinking` / `system_note` Messages.
 *  `TugMarkdownBlock` subscribes to the resulting path and writes the
 *  rendered DOM imperatively per delta (per [L22]) — bypassing React's
 *  render cycle, which is what makes per-token streaming smooth.
 *
 *  Tool-use state is NOT a streaming channel. `ToolUseMessage` mutates
 *  a small number of times per call (mint, input fill, result,
 *  structuredResult) and tool blocks are React components that
 *  re-render normally on snapshot updates; piping them through
 *  PropertyStore would duplicate the snapshot's authority without a
 *  perf win. The state channel from [D07]'s sketch was a placeholder
 *  for a perf concern the snapshot model already resolves.
 *
 *  Per-Message paths mean a committed cell can keep observing its own
 *  path forever without being polluted by other Messages' writes —
 *  the [L26] mount-identity foundation that lets each Message's
 *  streaming subscription survive the inflight → committed transition.
 */
export type StreamChannel = "text";

export interface WriteInflightEffect {
  kind: "write-inflight";
  /** Turn-stable React-key seed (shared by every Message of the turn). */
  turnKey: string;
  /** Message-stable identity seed (see {@link MessageBase.messageKey}). */
  messageKey: string;
  /** {@link StreamChannel} this write targets. */
  channel: StreamChannel;
  value: string;
}

export interface ClearInflightEffect {
  kind: "clear-inflight";
}

export interface SendFrameEffect {
  kind: "send-frame";
  msg: InboundMessage;
}

/**
 * Ask the session again for a catch-up's window: the bracket the catch-up was
 * asked behind has closed before any answer opened — inside the ask's
 * deadline or after it, since that bracket's frames went to its shadow — and
 * the ask may have reached tugcode while that bracket ran and been dropped
 * there (`replay_in_flight`), with the notice tugcode sends of the drop
 * (`request_replay_dropped`) lost or never heard. So the card asks once more,
 * under a fresh `askId`, so that an answer to the first, should it come after
 * all, is known for what it is.
 */
export interface RequestReplayEffect {
  kind: "request-replay";
  window: ReplayWindow;
  askId: string;
}

/**
 * Upsert a `shell`-origin turn into the committed transcript ([P06]/[P12]).
 * The store wrapper applies it with {@link upsertInkTurn}: replace a turn
 * with the same `turnKey` in place (settle), or insert at its timestamp
 * position (mint / restore interleave). Disjoint from the Claude turn
 * lifecycle — no phase change, no `activeTurn` touch.
 */
export interface IngestInkTurnEffect {
  kind: "ingest-ink-turn";
  entry: TurnEntry;
}

export interface AppendTranscriptEffect {
  kind: "append-transcript";
  entry: TurnEntry;
  /**
   * When true, this turn belongs to a load-previous (older) replay
   * bracket: the store stages it (in arrival order) rather than
   * appending, and `flush-prepend` commits the whole staged batch
   * ahead of the existing transcript at `replay_complete`. Absent /
   * false ⇒ the normal append (newest at the end).
   */
  prepend?: boolean;
  /**
   * When true, the transcript already holds a turn under this entry's msg-id
   * — the tail a catch-up's deadline committed from frames it set aside — and
   * this whole copy, from the late answer, replaces it where it stands rather
   * than being appended. With no such turn it is appended as usual.
   */
  replaces?: boolean;
  /**
   * The msg-id of a held tail this turn belongs ahead of: a late answer
   * carries the turns the card missed in order, the held tail's among them,
   * so one older than the tail goes in before it. With no such turn it is
   * appended as usual.
   */
  before?: string;
}

/**
 * Take a committed turn back out of the transcript so it continues in flight
 * ([B03]). Emitted when claude runs a message as a turn of its own right after
 * the turn the card just committed: the reducer reopens that turn, under its
 * own `turnKey`, with the message and its work appended, so the exchange is
 * drawn as one, the same shape a merged message takes. The in-flight rows key
 * identically to the committed ones they replace, so nothing remounts
 * ([L26]); the turn commits again, whole, at its `turn_complete`. A no-op when
 * the transcript holds no turn under the key.
 */
export interface ReopenTurnEffect {
  kind: "reopen-turn";
  turnKey: string;
}

/**
 * Commit a staged load-previous batch: move the turns staged by
 * `append-transcript { prepend: true }` to the FRONT of the transcript,
 * in arrival order, then clear the staging buffer. Emitted by
 * `replay_complete` when the bracket was a prepend. Idempotent — an
 * empty staging buffer is a no-op.
 */
export interface FlushPrependEffect {
  kind: "flush-prepend";
}

/**
 * Discard a staged load-previous batch without committing it: clear the
 * staging buffer the prepend bracket accumulated. Emitted by
 * `replay_complete{aborted}` — the user cancelled the load, so the
 * partial older turns are dropped and the prior loaded window stays
 * intact. Idempotent — an empty staging buffer is a no-op.
 */
export interface DiscardPrependEffect {
  kind: "discard-prepend";
}

/**
 * Schedule a named timer that dispatches `fire` on expiry. The store's
 * dispatch loop tracks pending timers in a `Map<string, TimerHandle>`;
 * a second `schedule_timer` with the same `name` cancels the prior
 * timer first so re-entry produces no leaks. On expiry the timer
 * removes itself from the map and dispatches `fire` back into the
 * reducer. The reducer is pure — only the store wrapper sees real
 * `setTimeout` calls.
 *
 * The five names used today are `"preflight"` (cleared by the first
 * of `replay_started` / `replay_complete` / `transport_close` /
 * 12s tick), `"soft_budget"` (cleared by `replay_started` /
 * `replay_complete`), `"timeout_dwell"` (cleared by the dwell
 * tick itself or by `replay_started` opening the next window), and
 * `"replay_silence"` (restarted by every *bracket-borne* wire frame
 * inside a replay bracket, cleared on leaving it — armed by the store
 * wrapper through `replaySilenceEffect`, since only the wrapper knows a
 * frame's origin), and `"replay_bracket"` (the absolute cap: armed once
 * on entering `replaying`, never re-armed, cleared on leaving — armed by
 * the same wrapper through `replayBracketEffect`).
 *
 * And `"interrupt_silence"` — the deck's own horizon behind the
 * interrupt protocol, armed when `interruptInFlight` rises and cancelled
 * when it falls, through `interruptSilenceEffect` in the same wrapper.
 *
 * And `"stream_stall"` — the one whose two halves live apart, for a reason
 * the others do not have. Its *arm* is emitted by the four reducer handlers
 * that fold a live stream event (`streamStallEffect`), because only a
 * handler knows an event arrived; its *cancel* is a phase transition in the
 * wrapper (`streamStallCancelEffect`), because the endings that matter are
 * the ones where no further stream event ever comes. Seven names, then;
 * four of them transition rules the wrapper owns because a schedule spread
 * across every handler that could end the thing being watched is the defect
 * this arc exists to close.
 *
 * And `"replay_shadow"` — the horizon of a bracket the store shadowed rather
 * than entered (`replayShadowActive`): armed by `handleReplayStarted` when a
 * `replay_started` lands on a live turn, cancelled by the `replay_complete`
 * that lifts the shadow or by transport loss, and lifting the shadow itself
 * when it fires.
 *
 * And `"catch_up"` — the horizon of a dormant body's catch-up
 * (`CodeSessionState.catchUp`): armed by `begin_catch_up` and by a re-ask,
 * cancelled when the bracket it asked for opens, and ending the catch-up when
 * it fires — for a session whose tugcode was not live to answer.
 */
export interface ScheduleTimerEffect {
  kind: "schedule_timer";
  name: string;
  ms: number;
  fire: CodeSessionEvent;
}

/**
 * Cancel a named timer scheduled via `schedule_timer`. Idempotent: a
 * `cancel_timer` for an unknown name is a no-op.
 */
export interface CancelTimerEffect {
  kind: "cancel_timer";
  name: string;
}

/**
 * Persist a per-turn telemetry block via the tugcast SessionLedger.
 * Emitted by `handleTurnComplete` on the LIVE path only — replayed
 * turns arrive with `event.telemetry` already inlined, and the
 * reducer doesn't re-persist them (the persisted row already exists,
 * which is how the inline made it onto the wire in the first place).
 *
 * The store wrapper looks up `tugSessionId` from its own state and
 * builds the `record_turn_telemetry` CONTROL frame via
 * `encodeRecordTurnTelemetry`. The effect carries the
 * tug_session_id-independent payload so the reducer stays pure.
 *
 * Fire-and-forget: no ack frame is awaited. The row's reason for
 * existing is to survive the next reload, not the next render — see
 * plan `#step-20-3-3` / `#step-20-3-4`.
 */
export interface RecordTelemetryEffect {
  kind: "record-telemetry";
  msgId: string;
  telemetry: import("./telemetry").TurnTelemetry;
  endedAt: number;
}

/**
 * Persist a `/context`-style breakdown frame via the tugcast
 * SessionLedger. Emitted by `handleContextBreakdown` on every frame
 * the reducer consumes — both live frames from tugcode and the
 * bind-time attach the supervisor re-emits from the persisted row
 * (the latter writes the same bytes back, which is idempotent).
 *
 * The store wrapper builds the `record_context_breakdown` CONTROL
 * frame via `encodeRecordContextBreakdown`, threading the store's
 * own `tugSessionId`. Fire-and-forget: no ack frame is awaited.
 *
 * `payload` carries the wire-frame shape the supervisor stores
 * verbatim. `capturedAt` is `Date.now()` at the moment the reducer
 * built the effect — used by the ledger row's `captured_at` column.
 */
export interface RecordContextBreakdownEffect {
  kind: "record-context-breakdown";
  payload: import("./types").ContextBreakdownSnapshot;
  capturedAt: number;
}

/**
 * Locally truncate the committed transcript to the `/rewind` anchor
 * ([#step-7-3]): drop the turn whose `promptUuid` matches AND every turn
 * after it; survivors keep their `TurnEntry` reference (and thus their
 * `turnKey`/`msgId`) byte-identical so React preserves their mounts ([L26]).
 * Emitted by the `rewind_result` handler for a successful conversation/both
 * rewind; the store wrapper applies it to its `_transcript` array (which does
 * not live in reducer state — [D04]) via `truncateTranscriptAtAnchor`. A no-op
 * when the anchor isn't in the transcript.
 */
export interface TruncateTranscriptEffect {
  kind: "truncate-transcript";
  promptUuid: string;
}

/**
 * Give a question's call in a committed turn what it was answered or closed
 * with. A question its turn did not wait on may be answered after that turn
 * was committed, and its block shows the answer where it was asked. Only a
 * question's call is ever amended; the store applies it to its `_transcript`
 * and to an older batch being staged, and it is a no-op when neither holds it.
 */
export interface AmendQuestionCallEffect {
  kind: "amend-question-call";
  toolUseId: string;
  patch: QuestionCallPatch;
}

/**
 * Append a compaction `system_note` divider to the LAST committed turn ([P04]).
 * Emitted by `handleCompactBoundary` on the replay path when the boundary
 * arrives with no open turn (the `/compact` scaffolding records are skipped, so
 * it lands right after the prior turn closed). Like {@link
 * TruncateTranscriptEffect}, the store wrapper applies it to its `_transcript`
 * array (which does not live in reducer state — [D04]): it mints the note's
 * `messageKey` from the last turn's `turnKey` + `messages.length` (a committed
 * turn carries no `systemNoteSeq`; `messages.length` is deterministic and
 * collision-safe) and appends copy-on-write. A no-op on an empty transcript.
 *
 * `compactionPostTotal` (H1) carries the honest post-compaction window
 * (`post_tokens`) on the replay path, where there is no scratch
 * entry to stamp: the wrapper writes it onto the same last committed `TurnEntry`
 * it seats the note on, so `deriveContextWindows` reads the honest window even
 * with no post-compaction turn. Absent when the boundary carried no finite,
 * positive `post_tokens`.
 */
export interface AppendCompactNoteEffect {
  kind: "append-compact-note";
  text: string;
  /**
   * The boundary record's own time (epoch ms), present on the replay path.
   * The wrapper mints the divider note's `createdAt` from it so a replayed
   * compaction never wears the relaunch clock; absent on the live path,
   * where `Date.now()` is honest.
   */
  timestamp?: number;
  compactionPostTotal?: number;
}

/**
 * Seat an arc stage divider on the LAST committed turn. The counterpart of
 * {@link AppendCompactNoteEffect} for a `session_stage`, and the ordinary
 * path rather than the fallback: the runner rotates a session only once it
 * has gone idle, so there is no open turn to attach to. The committed
 * transcript lives in the store wrapper, not reducer state ([D04]), so the
 * reducer asks for the append instead of performing it. An empty transcript
 * makes it a no-op.
 */
export interface AppendStageNoteEffect {
  kind: "append-stage-note";
  text: string;
  /** The rotation's facts, carried to the boundary beside the display text. */
  stageFacts: StageBoundaryFacts;
}

/**
 * Seat a directory-change divider on the LAST committed turn — the
 * counterpart of {@link AppendStageNoteEffect} for a `session_relocation`.
 * The committed transcript lives in the store wrapper, so the reducer asks
 * for the append. An empty transcript makes it a no-op.
 */
export interface AppendRelocationNoteEffect {
  kind: "append-relocation-note";
  fromDir: string;
  toDir: string;
}

/**
 * Publish the latest live intra-turn token usage to the store's streaming
 * document (`telemetry.liveTurnUsage`) instead of reducer state. Usage
 * frames are pure display telemetry at high frequency; keeping them out of
 * the snapshot means a `streaming_usage` frame re-renders ONLY the status
 * cells observing the path — never the transcript list. The store wrapper
 * clears the path at `activeTurn` boundaries, preserving the old
 * "reset at send / superseded at commit" lifecycle.
 */
export interface WriteLiveUsageEffect {
  kind: "write-live-usage";
  usage: LiveMessageUsage;
}

/**
 * Tell the path resolver that this turn's own tool call put these files on
 * disk.
 *
 * The resolver learns about the world from a probe it asked for and from the
 * filesystem feed, and both are reports about somebody else's write. This is
 * the one write the deck watched happen, and it matters because of the order:
 * a turn that writes a file names its path in the tool block before the file
 * exists, the annotator probes it then and records `missing`, and the hand-off
 * line printed at the end of the same turn reads as pointing at nothing until
 * the resolver's minute is up.
 *
 * **Emitted for every result that is not a replay.** A replayed `Write` is a
 * claim about a moment that has passed, and confirming a since-deleted path
 * from one would manufacture a link — which is the whole of the exclusion. A
 * wake turn's write is a present write and comes through. The reducer knows
 * which it is holding; the store does not, which is why the test lives at the
 * emission rather than in `confirmWritten`.
 */
export interface ConfirmWrittenPathsEffect {
  kind: "confirm-written-paths";
  /** Absolute paths the tool result said landed. Never empty. */
  paths: string[];
}

/**
 * The card's busy state yielded to tugcast's turn latch: a turn the card
 * believes is running is one tugcast says has ended. The reducer decides it
 * and the engine performs it, after the dispatch that emitted it: one
 * `turn reconciled` line in the log, then a catch-up for the turns after the
 * ones the card holds.
 *
 * `action` says what the reducer did. `asked` keeps the cycle, at an edge
 * outside a catch-up (a new latch reading, or the wire coming back): the
 * catch-up is a fence on the card's own feed, and a `turn_complete` already
 * on its way is held behind it. `ended` dropped the cycle, at the close of a
 * catch-up that left it standing, since only then is the turn one the card
 * truly lost.
 */
export interface TurnReconciledEffect {
  kind: "turn-reconciled";
  /** Which move fired the rule. */
  edge: "latch" | "catch-up" | "transport";
  /** The reading names the cycle's own turn, or a turn the card never heard of. */
  rule: "same-turn" | "later-turn";
  action: "asked" | "ended";
  /** The card as it stood when the rule fired. */
  before: {
    phase: CodeSessionPhase;
    canInterrupt: boolean;
    turnId: string | null;
    origin: TurnOrigin;
  };
  /** The reading the rule ruled on. */
  latch: { active: boolean; turnId: string | null };
}

export type Effect =
  | WriteLiveUsageEffect
  | WriteInflightEffect
  | ClearInflightEffect
  | SendFrameEffect
  | RequestReplayEffect
  | AppendTranscriptEffect
  | IngestInkTurnEffect
  | FlushPrependEffect
  | DiscardPrependEffect
  | ScheduleTimerEffect
  | CancelTimerEffect
  | RecordTelemetryEffect
  | RecordContextBreakdownEffect
  | TruncateTranscriptEffect
  | AmendQuestionCallEffect
  | ReopenTurnEffect
  | AppendCompactNoteEffect
  | AppendStageNoteEffect
  | AppendRelocationNoteEffect
  | ConfirmWrittenPathsEffect
  | TurnReconciledEffect;

export function isWriteInflight(e: Effect): e is WriteInflightEffect {
  return e.kind === "write-inflight";
}

export function isClearInflight(e: Effect): e is ClearInflightEffect {
  return e.kind === "clear-inflight";
}

export function isSendFrame(e: Effect): e is SendFrameEffect {
  return e.kind === "send-frame";
}

export function isAppendTranscript(e: Effect): e is AppendTranscriptEffect {
  return e.kind === "append-transcript";
}

export function isScheduleTimer(e: Effect): e is ScheduleTimerEffect {
  return e.kind === "schedule_timer";
}

export function isCancelTimer(e: Effect): e is CancelTimerEffect {
  return e.kind === "cancel_timer";
}

export function isRecordTelemetry(e: Effect): e is RecordTelemetryEffect {
  return e.kind === "record-telemetry";
}

export function isRecordContextBreakdown(
  e: Effect,
): e is RecordContextBreakdownEffect {
  return e.kind === "record-context-breakdown";
}
