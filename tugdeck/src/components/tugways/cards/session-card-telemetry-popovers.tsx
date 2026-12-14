/**
 * session-card-telemetry-popovers.tsx — popup content for the five Z2
 * status-row anchors (STATE, TIME, CONTEXT, ARC, JOBS).
 *
 * Every popup composes the shared `TugPopupList` vocabulary — frame,
 * log grid, item rows, footer — so the five surfaces read with one
 * rhythm. This module contributes only what is session-card-specific:
 * turn-address links into the transcript, per-turn previews and
 * end-state badges, task/job row assembly, and the copy-text
 * composers behind each footer's COPY affordance.
 *
 * **Every frame here is headerless.** These readings stand in a pushup
 * shade (`session-reading-shade.tsx`, and the cycle shade for ARC), whose
 * header already carries the cell's legend,
 * so a frame `title` would title the same surface twice. (The prop is
 * still right for a popup that opens on its own — the masthead's do.)
 *
 * **Footer affordances.** Log-shaped popups (all but CONTEXT) carry a
 * COPY action that writes the visible list as plain text; JOBS adds
 * CLEAR (a deck-local wipe of terminal rows). Every action is the
 * standard popup-list footer shape (2xs outlined push-button chrome).
 *
 * **Every popup opens on its newest reading.** A Z2 cell is a live
 * number, so the popup behind it is opened to see what that number is
 * saying *now* — and a scroller left at the top is the one place a
 * long list does not say it. The two chronological logs (STATE, TIME)
 * take the scroller's `stickToBottom`, whose newest row is always its
 * last; the item lists (JOBS, ARC) take {@link useRevealRow},
 * which brings the row under way into view and falls back to the last
 * row when nothing is under way. CONTEXT is exempt for the only reason
 * that exempts anything here: it is a gauge, not a list, and has no
 * newest row to find.
 *
 * **End-state badge consistency.** Per-turn rows display the badge
 * produced by `endStateBadgeFor(turn.turnEndReason)` — the same
 * dispatch the Z1B end-state display uses, so the two surfaces always
 * read the same text and tone for a given turn.
 *
 * **Turn-number affordance.** Each per-turn row's label is the PAIR of
 * speaker-prefixed addresses the turn spans (`#u{turn}` / `#a{turn}`),
 * matching the transcript's attribution rows. With an `onScrollToRow`
 * handler threaded down, each is an independently clickable button
 * that scrolls the transcript to that entry's row.
 *
 * Conformance:
 *  - [L02] popup content is a function of inputs only; the status row
 *    owns the `useSyncExternalStore` subscriptions.
 *  - [L06] visible state lives on CSS class / data-attribute selectors.
 *  - [L19] `.tsx` + `.css` pair; dev-specific primitives carry
 *    `data-slot` anchors for tests.
 *  - [L20] component-token sovereignty — the composed `TugPopupList` /
 *    `TugBadge` / `TugProgressIndicator` primitives keep their own
 *    tokens; this module introduces no new slot family.
 *
 * @module components/tugways/cards/session-card-telemetry-popovers
 */

import "./session-card-telemetry-popovers.css";
import { layoutRectOf } from "@/lib/page-zoom-store";

import React from "react";

import { TugArcGauge } from "@/components/tugways/tug-arc-gauge";
import type {
  TugArcGaugeSegment,
  TugArcGaugeThresholds,
} from "@/components/tugways/tug-arc-gauge";
import { TugBadge } from "@/components/tugways/tug-badge";
import {
  sessionSessionPhaseKey,
  sessionSessionPhaseVisual,
  type SessionPhaseInput,
} from "@/lib/code-session-store/session-phase-visual";
import {
  endStateBadgeFor,
  type EndStateBadge,
} from "@/lib/code-session-store/end-state";
import { formatStateChangeRow } from "@/lib/code-session-store/state-change-formatter";
import { type ContextBreakdown } from "@/lib/code-session-store/telemetry";
import { isInkOrigin, type Message, type TurnEntry } from "@/lib/code-session-store/types";
import {
  computeSessionTime,
  SHOWN_ROWS,
  type SessionStretch,
  type SessionTimeMark,
  type SessionTimeReading,
  type SessionTimeRow,
} from "@/lib/session-time";
import type { SessionStateChangeRow } from "@/lib/session-state-changes-reader";
import {
  assistantRowIndexForTurn,
  userRowIndexForTurn,
} from "@/lib/session-transcript-data-source";
import {
  formatTurnAddress,
  type TurnAddress,
} from "@/components/tugways/tug-transcript-entry";
import { TugLabel } from "@/components/tugways/tug-label";
import { ArcStepItems } from "@/components/arcs/arc-step-list";
import {
  ArcVerbRow,
  type ArcSurfaceVerbKind,
} from "@/components/arcs/arc-verb-row";
import { useTugConfirm } from "@/components/tugways/use-tug-confirm";
import { arcVerbs, discardConfirm, type ArcVerbSet } from "@/lib/arc-verbs";
import { pressArcJoin, sessionEntryKey } from "@/lib/arc-join-press";
import { useChangesetAll } from "@/lib/changeset-all-store";
import type { ArcStep, ArcTimeline } from "@/lib/changeset-types";
import {
  arcProjectionHint,
  compactNoteText,
  computeArcTime,
  type ArcTimeMark,
  type ArcTimeReading,
  type ArcTimeStep,
  type ArcTimeTurn,
} from "@/lib/arc-time";
import { getConnection } from "@/lib/connection-singleton";
import {
  useChangesetDeleteDocuments,
  useChangesetDiscard,
  useChangesetJoin,
  useChangesetReplay,
} from "@/lib/changeset-verb-store";
import {
  TugProgressIndicator,
} from "@/components/tugways/tug-progress-indicator";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { TugInlineMarkdown } from "@/components/tugways/tug-inline-markdown";
import { inlineMarkdownPlainText } from "@/lib/inline-markdown-runs";
import {
  goalRowState,
  jobRowState,
  taskRowState,
} from "@/lib/code-session-store/indicator-liveness";
import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances";
import type { TaskListState } from "@/lib/code-session-store/select-task-list";
import {
  STICK_THRESHOLD_PX,
  TugPopupListEmpty,
  TugPopupListFooter,
  TugPopupListFrame,
  TugPopupListGrid,
  TugPopupListGroup,
  TugPopupListItem,
  TugPopupListItemText,
  TugPopupListRow,
  TugPopupListScroller,
  TugPopupListToneDot,
  type TugPopupListTone,
} from "@/components/tugways/tug-popup-list";

import {
  formatDurationMs,
  formatTimeAlwaysHours,
  formatTimeMinutesSeconds,
  formatTokenCap,
  formatTokensCaps,
} from "@/lib/session-telemetry-format";
import { useLiveTick } from "@/lib/live-tick";
import { turnHasTiming } from "@/lib/code-session-store/telemetry";
import { Square, X } from "lucide-react";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import {
  countJobs,
  isTerminalJobStatus,
  type JobItem,
} from "@/lib/code-session-store/select-jobs";
import { isWakeLate } from "@/lib/code-session-store/select-scheduled-work";
import {
  goalIsActive,
  type GoalState,
} from "@/lib/code-session-store/select-goal";
import { composeJobsCellSummary } from "@/lib/code-session-store/select-work";
import { ArcLifecycleBlock } from "@/components/arcs/arc-lifecycle-block";
import type { ArcSessionFact } from "@/lib/arc-session-index";
import { reauditViewFromWire } from "@/lib/reaudit-row";
import { ReauditRows } from "@/components/arcs/reaudit-rows";
import {
  formatReportLine,
  type ReportStore,
} from "@/lib/report-store";
import { useReportFrom } from "@/components/tugways/blocks/report-context";
import type { SessionGap } from "@/lib/report-gaps-store";
import { useMotionHold, useOffscreenPause } from "@/lib/motion-guard";
import { TugKeyValueRow } from "@/components/tugways/tug-key-value-row";
import { TugLinearGauge } from "@/components/tugways/tug-linear-gauge";
import { TugMetaRun } from "@/components/tugways/tug-meta-run";
import { TugDisclosure } from "@/components/tugways/tug-disclosure";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPressable } from "@/components/tugways/tug-pressable";

// ---------------------------------------------------------------------------
// Cross-popover callback contract
// ---------------------------------------------------------------------------

/**
 * Invoked when the user clicks a `#u{turn}` / `#a{turn}` address in a
 * popup — scrolls the transcript so that entry's row is in view.
 * `rowIndex` is a transcript list-view row index: a turn shows BOTH of
 * its entries (user row + assistant row), each independently
 * clickable, so the handler is keyed by row rather than by turn. See
 * `userRowIndexForTurn` / `assistantRowIndexForTurn`. Supplied by the
 * session card, which owns the transcript's imperative handle; omitted in
 * the gallery / fixtures, where the numbers render as inert text.
 */
export type ScrollToRowHandler = (rowIndex: number) => void;

/**
 * Per-turn request-preview cap. The user-half prompt is collapsed to a
 * single line and end-truncated to this many characters. The VISIBLE
 * truncation is the preview column's CSS ellipsis, which cuts at
 * whatever width the popup actually has; this cap only bounds the
 * string handed to the row (and to COPY) so a pathological prompt
 * never carries a paragraph through the grid.
 */
const REQUEST_PREVIEW_MAX_CHARS = 96;

/**
 * One-line, end-truncated preview of a turn's user prompt. Collapses
 * internal whitespace so a multi-line prompt reads as one tidy line.
 * The text is otherwise verbatim — a leading `>` is the user's own
 * blockquote (Paste as Quote), not a route prefix, and the transcript's
 * user row no longer strips one either.
 */
function requestPreviewText(turn: { messages: ReadonlyArray<Message> }): string {
  // Pull the user submission's text from the `user_message` Message
  // at the head of `turn.messages` (the [D07] substrate replacement
  // for `turn.userMessage`). Wake turns have no `user_message` head;
  // they return an empty preview.
  const head = turn.messages[0];
  const raw = head !== undefined && head.kind === "user_message" ? head.text : "";
  const text = raw.trim().replace(/\s+/g, " ").trim();
  if (text.length <= REQUEST_PREVIEW_MAX_CHARS) return text;
  return `${text.slice(0, REQUEST_PREVIEW_MAX_CHARS - 1)}…`;
}

// ---------------------------------------------------------------------------
// Footer actions — the standardized COPY affordance
// ---------------------------------------------------------------------------

/**
 * The one COPY shape every popup-list footer uses — text-only,
 * outlined, 2xs — so COPY reads identically beside CLEAR and across
 * every popup. `getText` composes the popup's visible list as plain
 * text at click time.
 */
function PopupCopyButton({
  getText,
  "aria-label": ariaLabel,
}: {
  getText: () => string;
  "aria-label": string;
}): React.ReactElement {
  return (
    <BlockCopyButton
      subtype="text"
      emphasis="outlined"
      size="2xs"
      aria-label={ariaLabel}
      getText={getText}
    />
  );
}

/** Plain-text lines for the state-change log. */
function composeStateLogCopyText(
  rows: ReadonlyArray<SessionStateChangeRow>,
): string {
  return rows
    .map((row) => {
      const f = formatStateChangeRow(row);
      return `${f.atText}\t${f.phase}\t${f.transportState}\tinterrupt: ${f.interrupt}`;
    })
    .join("\n");
}

/** Plain-text lines for the jobs ledger. */
function composeJobsCopyText(jobs: readonly JobItem[]): string {
  return jobs
    .map((job) => {
      const elapsedMs =
        job.status === "running"
          ? Date.now() - job.startedAtMs
          : Math.max(0, (job.endedAtMs ?? job.startedAtMs) - job.startedAtMs);
      return `[${job.status}]\t${jobDescriptionText(job.description)}\t${job.kind} · ${formatDurationMs(elapsedMs)}`;
    })
    .join("\n");
}

// ---------------------------------------------------------------------------
// Turn-address links
// ---------------------------------------------------------------------------

/**
 * One transcript entry address — `#u{turn}` / `#a{turn}` in the same
 * speaker-prefixed format the transcript stamps on its attribution rows
 * (via {@link formatTurnAddress}). The `address` drives the visible label;
 * `rowIndex` is the list-view row the click scrolls to (the two are
 * distinct: the user and assistant halves of a turn share the turn number
 * but live at different rows).
 *
 * When `onScrollToRow` is supplied the address renders as a button that
 * scrolls the transcript to that entry's row; otherwise it is inert text
 * (gallery / fixtures, with no transcript to drive). The click is a
 * control-style action — fire-and-forget to the handler the session card
 * threaded down; no popup-local state.
 */
function TurnNumberButton({
  address,
  rowIndex,
  onScrollToRow,
}: {
  address: TurnAddress;
  rowIndex: number;
  onScrollToRow?: ScrollToRowHandler;
}): React.ReactElement {
  const addressText = formatTurnAddress(address);
  if (onScrollToRow === undefined) {
    return (
      <span className="session-popover-row-turn-static">{addressText}</span>
    );
  }
  return (
    <TugPressable
      variant="link"
      className="session-popover-row-turn"
      data-slot="session-popover-row-turn"
      aria-label={`Scroll the transcript to entry ${addressText}`}
      onClick={() => onScrollToRow(rowIndex)}
    >
      {addressText}
    </TugPressable>
  );
}

/**
 * Per-turn row label — the PAIR of transcript addresses a turn spans:
 * the user-half (`#u{turn}`) and the assistant-half (`#a{turn}`). Both
 * carry the SAME canonical turn number — the speaker prefix is what tells
 * the two halves apart, exactly as the transcript's own attribution rows
 * read. Each is independently clickable, so the reader can jump to either
 * side of the turn.
 *
 * The turn number is `turnNumberBase + turnIndex + 1` — the loaded
 * window's `firstLoadedTurnIndex` plus the row's window-relative turn,
 * matching the transcript's `#u{turn}` / `#a{turn}` stamps for a paged
 * window.
 *
 * Wake turns ([D06]) have NO user row — `userRowIndexForTurn` returns
 * `-1` for them, and we render only the assistant-half `#a{turn}` (no
 * separator). The single-address rendering is the popup's visual
 * cue that the turn doesn't have a user submission to scroll to.
 */
function TurnEntryPair({
  turnIndex,
  transcript,
  turnNumberBase,
  onScrollToRow,
}: {
  turnIndex: number;
  transcript: ReadonlyArray<TurnEntry>;
  turnNumberBase: number;
  onScrollToRow?: ScrollToRowHandler;
}): React.ReactElement {
  const turnNumber = turnNumberBase + turnIndex + 1;
  const assistantRow = assistantRowIndexForTurn(turnIndex, transcript);
  const userRow = userRowIndexForTurn(turnIndex, transcript);
  // Kind-open: a turn with no `user` row (a wake / continuation / orphan)
  // returns `-1`, and we render only the assistant-half address. No
  // `origin`/`messages[0]` boolean — the row walk is the authority ([P04]).
  if (userRow === -1) {
    return (
      <span className="session-popover-turn-pair" data-slot="session-popover-turn-pair">
        <TurnNumberButton
          address={{ speaker: "assistant", turn: turnNumber }}
          rowIndex={assistantRow}
          onScrollToRow={onScrollToRow}
        />
      </span>
    );
  }
  return (
    <span className="session-popover-turn-pair" data-slot="session-popover-turn-pair">
      <TurnNumberButton
        address={{ speaker: "user", turn: turnNumber }}
        rowIndex={userRow}
        onScrollToRow={onScrollToRow}
      />
      <span className="session-popover-turn-pair-sep" aria-hidden>
        /
      </span>
      <TurnNumberButton
        address={{ speaker: "assistant", turn: turnNumber }}
        rowIndex={assistantRow}
        onScrollToRow={onScrollToRow}
      />
    </span>
  );
}

/**
 * The turn's request-string preview cell — an end-truncated
 * `TugLabel` (see {@link requestPreviewText}). Muted + mono so it
 * sits quietly between the entry-number pair and the end-state badge.
 */
function RequestPreview({ turn }: { turn: { messages: ReadonlyArray<Message> } }): React.ReactElement {
  return (
    <TugLabel className="session-popover-row-request" mono volume="calm">
      {requestPreviewText(turn)}
    </TugLabel>
  );
}

/**
 * Per-turn end-state chip — driven by the same `endStateBadgeFor`
 * dispatch the Z1B end-state row uses, so the popup row and the
 * Z1B footer always read the same text + tone for a given turn.
 *
 * Renders as a `ghost`-emphasis TugBadge to keep the row chrome
 * quiet (the popup lists many rows; a `tinted` badge per row
 * would dominate).
 */
function TurnEndStateBadge({ turn }: { turn: TurnEntry }): React.ReactElement {
  const badge: EndStateBadge = endStateBadgeFor(
    turn.turnEndReason,
    turn.interruptReason,
  );
  return (
    <TugBadge emphasis="ghost" role={badge.role} size="sm">
      {badge.text}
    </TugBadge>
  );
}

/** Shared empty body for the per-turn log popups. */
function EmptyTranscriptBody(): React.ReactElement {
  return <TugPopupListEmpty>No committed turns yet.</TugPopupListEmpty>;
}

// ---------------------------------------------------------------------------
// Time popover
// ---------------------------------------------------------------------------

/**
 * `TIME` popup — where the card's time went, read by the session's own
 * structure (`lib/session-time.ts`). A strip says how the turns' wall clock
 * split between the model, its tools, waiting on you and being offline, with
 * the time away between turns on a line of its own. Below it, the session's
 * stretches (split at a compaction, a `/commit` or a long absence), each a
 * run of turn rows — a request and the wakes after it — barred against twice
 * the median row; a timed row opens to its model time, its longest calls,
 * its waiting and its wakes. The turn in flight is the last row, live.
 * Everything that can tick, ticks, and COPY writes the same reading.
 *
 * On a card bound to an arc whose log has rotated a stage, the popup reads
 * the arc instead: a stage strip with what is projected, then the stages,
 * implement's steps as rows barred against the arc's own median, and the
 * turns as each row's drill-down (`lib/arc-time.ts` places them).
 */
export function TimePopoverContent({
  transcript,
  turnNumberBase = 0,
  inflight,
  onScrollToRow,
  arc = null,
  nowMs,
  runningCallMedianMs = null,
}: {
  transcript: ReadonlyArray<TurnEntry>;
  /** `firstLoadedTurnIndex` of the loaded window, so the per-turn
   *  addresses match the transcript's paged numbering. Defaults to `0`
   *  (a full / non-windowed load, and the gallery / fixtures). */
  turnNumberBase?: number;
  /**
   * The turn in flight, or `null` when the session is idle. `messages`
   * is the active turn's message list, read for the row's prompt
   * preview the same way a committed turn's is.
   */
  inflight: {
    currentTurnActiveMs: number;
    messages?: ReadonlyArray<Message>;
  } | null;
  onScrollToRow?: ScrollToRowHandler;
  /** The card's arc, or null for a card no arc is bound to. */
  arc?: TimePopoverArc | null;
  /** The clock an open step's span is read to; defaults to now. */
  nowMs?: number;
  /** The running call's command's usual wall time, when the record knows it. */
  runningCallMedianMs?: number | null;
}): React.ReactElement {
  const inflightMs = inflight === null ? null : inflight.currentTurnActiveMs;
  if (arc !== null && (arc.timeline.stages ?? []).length > 0) {
    const reading = computeArcTime({
      timeline: arc.timeline,
      ledger: arc.ledger,
      stopped: arc.stopped,
      done: arc.done,
      transcript,
      inflightMs,
      nowMs: nowMs ?? Date.now(),
    });
    return (
      <ArcTimeBody
        reading={reading}
        stopped={arc.stopped}
        transcript={transcript}
        turnNumberBase={turnNumberBase}
        inflight={inflight}
        onScrollToRow={onScrollToRow}
      />
    );
  }
  return (
    <SessionTimeView
      transcript={transcript}
      turnNumberBase={turnNumberBase}
      inflight={inflight}
      onScrollToRow={onScrollToRow}
      runningCallMedianMs={runningCallMedianMs}
      nowMs={nowMs}
    />
  );
}

/** A row held in place in its list's scroller: where it sat, measured from
 *  the scroller's own top, so the scroller moving or resizing is not read as
 *  the row being pushed. */
interface RowAnchor {
  el: HTMLElement;
  scroller: HTMLElement;
  offset: number;
}

function rowOffset(el: HTMLElement, scroller: HTMLElement): number {
  return layoutRectOf(el).top - layoutRectOf(scroller).top;
}

/** Scroll the anchor's row back to where it sat. Idempotent: a second call
 *  over an unchanged layout scrolls nothing. */
function holdRow(a: RowAnchor): void {
  if (!a.el.isConnected || !a.scroller.isConnected) return;
  const pushed = rowOffset(a.el, a.scroller) - a.offset;
  if (pushed !== 0) a.scroller.scrollTop += pushed;
}

/**
 * A plain session's TIME reading, paged: the list opens on the newest
 * {@link SHOWN_ROWS} rows and the fold row's control reveals that many more
 * per press. How many are shown is content, so it is state here; the reading
 * is computed for it. The body unmounts when the popup closes, so a reopened
 * popup opens on five again.
 *
 * Revealed rows appear above the ones already shown, and those keep their
 * place on screen: the press notes where the first shown row sits in the
 * list's scroller, and once the new rows are laid out the scroller moves by
 * however far that row was pushed ([L06]: scroll position is the DOM's, set
 * in a layout effect before paint). The shade around the list may still
 * resize after that commit (it grows with its body, and the placard clamps
 * the frame from its own observer), so the hold is applied again on the
 * scroller's next resize, within the frame that follows the press.
 */
function SessionTimeView({
  transcript,
  turnNumberBase,
  inflight,
  onScrollToRow,
  runningCallMedianMs,
  nowMs,
}: {
  transcript: ReadonlyArray<TurnEntry>;
  turnNumberBase: number;
  inflight: { currentTurnActiveMs: number; messages?: ReadonlyArray<Message> } | null;
  onScrollToRow?: ScrollToRowHandler;
  runningCallMedianMs: number | null;
  nowMs?: number;
}): React.ReactElement {
  const [shownRows, setShownRows] = React.useState(SHOWN_ROWS);
  const anchor = React.useRef<RowAnchor | null>(null);
  const reading = computeSessionTime({
    transcript,
    inflight:
      inflight === null ? null : { activeMs: inflight.currentTurnActiveMs, messages: inflight.messages ?? [] },
    nowMs: nowMs ?? Date.now(),
    shownRows,
    turnNumberBase,
  });

  React.useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (a === null) return undefined;
    holdRow(a);
    if (typeof ResizeObserver === "undefined") return undefined;
    // The one wait is on the thing that moves: the scroller's box. Its first
    // report lands in the next frame's rendering steps, after any ancestor's
    // observer has re-clamped it; the hold is released a frame later.
    let frame = 0;
    const ro = new ResizeObserver(() => {
      holdRow(a);
      if (frame === 0) frame = requestAnimationFrame(() => ro.disconnect());
    });
    ro.observe(a.scroller);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [shownRows]);

  const showMore = (from: HTMLElement | null): void => {
    // The first turn row under the fold is the one that must not move. A
    // stretch heading above it is not: a stretch shown in part gains its
    // earlier rows between its heading and the rows already shown.
    let first = from?.closest<HTMLElement>('[data-slot="tug-popup-list-row"]')?.nextElementSibling ?? null;
    while (first instanceof HTMLElement && first.dataset.heading === "true") first = first.nextElementSibling;
    const scroller =
      first instanceof HTMLElement ? first.closest<HTMLElement>('[data-slot="tug-popup-list-scroller"]') : null;
    // A list following its newest row keeps following it, which keeps the
    // rows under the reader's eye where they were; only a list scrolled away
    // from its foot holds the row it was showing.
    const following =
      scroller !== null &&
      scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight) <= STICK_THRESHOLD_PX;
    anchor.current =
      first instanceof HTMLElement && scroller !== null && !following
        ? { el: first, scroller, offset: rowOffset(first, scroller) }
        : null;
    setShownRows((n) => n + SHOWN_ROWS);
  };

  return (
    <SessionTimeBody
      reading={reading}
      transcript={transcript}
      turnNumberBase={turnNumberBase}
      inflight={inflight}
      onScrollToRow={onScrollToRow}
      runningCallMedianMs={runningCallMedianMs}
      onShowMore={showMore}
    />
  );
}

/**
 * The in-flight row's annotation — a pulsing dot and "in flight" where a
 * committed row shows its end-state badge. The dot is the same liveness
 * mark the status row uses for a turn in progress; here it says the row's
 * value is still moving.
 */
function InflightHint(): React.ReactElement {
  // The pulse runs for as long as the row is mounted
  // (`session-card-telemetry-popovers.css`), so the hold spans the mount,
  // and a row scrolled out of the popup's list is stilled.
  useMotionHold(true);
  const dotRef = React.useRef<HTMLSpanElement | null>(null);
  useOffscreenPause(dotRef);
  return (
    <span className="session-time-popover-inflight" data-slot="session-time-popover-inflight">
      <span ref={dotRef} className="session-time-popover-inflight-dot" aria-hidden />
      in flight
    </span>
  );
}

function formatCompositionPercent(part: number, whole: number): string {
  if (whole <= 0) return "0.0%";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

// ---------------------------------------------------------------------------
// Time popover — a plain session, by stretches and turn rows
// ---------------------------------------------------------------------------

/** The session strip's parts, in strip order, with their legend copy. */
const SESSION_TIME_PARTS: ReadonlyArray<{
  id: "model" | "tools" | "awaiting" | "offline";
  label: string;
  pick: (c: SessionTimeReading["composition"]) => number;
}> = [
  { id: "model", label: "model", pick: (c) => c.modelMs },
  { id: "tools", label: "tools", pick: (c) => c.toolsMs },
  { id: "awaiting", label: "waiting on you", pick: (c) => c.awaitingMs },
  { id: "offline", label: "offline", pick: (c) => c.offlineMs },
];

const SESSION_WHOLE_LABEL = "live, in turns";
const SESSION_AWAY_LABEL = "away, between turns";

/**
 * Where the turns' wall clock went — model · tools · waiting on you ·
 * offline — as one stacked strip and a legend in the CONTEXT popup's
 * three-column rhythm, then the time away between turns on a line of its
 * own, outside the strip: it is not part of any turn. Segment widths are the
 * one inline style, data rather than appearance ([L06]); every color keys on
 * `data-part`.
 */
function SessionTimeStrip({
  reading,
  showAway,
}: {
  reading: SessionTimeReading;
  showAway: boolean;
}): React.ReactElement {
  const c = reading.composition;
  const whole = c.wholeMs;
  return (
    <div className="session-time-popover-composition" data-slot="session-time-popover-composition">
      <div
        className="session-time-popover-strip"
        role="img"
        aria-label={`Turns' wall clock ${formatTimeAlwaysHours(whole)}: ${SESSION_TIME_PARTS.map((p) => `${p.label} ${formatCompositionPercent(p.pick(c), whole)}`).join(", ")}`}
      >
        {SESSION_TIME_PARTS.map((p) => {
          const pct = whole > 0 ? (p.pick(c) / whole) * 100 : 0;
          return (
            <span
              key={p.id}
              className="session-time-popover-strip-seg"
              data-part={p.id}
              data-empty={pct === 0 ? "true" : undefined}
              style={{ flexBasis: `${pct}%` }}
            />
          );
        })}
      </div>
      <div className="session-time-popover-legend">
        {SESSION_TIME_PARTS.map((p) => (
          <TugKeyValueRow
            layout="grid"
            key={p.id}
            label={
              <>
                <span className="session-time-popover-swatch" data-part={p.id} />
                {p.label}
              </>
            }
            labelClassName="session-time-popover-legend-label"
            middle={formatCompositionPercent(p.pick(c), whole)}
            middleClassName="session-time-popover-legend-percent"
            valueClassName="session-time-popover-legend-value"
          >
            {formatTimeAlwaysHours(p.pick(c))}
          </TugKeyValueRow>
        ))}
        <div className="session-time-popover-legend-divider" />
        <TugKeyValueRow
          layout="grid"
          label={SESSION_WHOLE_LABEL}
          labelClassName="session-time-popover-legend-label"
          middle={null}
          valueClassName="session-time-popover-legend-value"
        >
          {formatTimeAlwaysHours(whole)}
        </TugKeyValueRow>
        {showAway ? (
          <TugKeyValueRow
            layout="grid"
            label={
              <>
                <span className="session-time-popover-swatch" data-part="away" />
                {SESSION_AWAY_LABEL}
              </>
            }
            labelClassName="session-time-popover-legend-label"
            // An empty middle cell holds the percent track, so the away
            // time ends on the value column's edge with every other time.
            middle={null}
            middleClassName="session-time-popover-legend-percent"
            valueClassName="session-time-popover-legend-value"
          >
            {formatTimeAlwaysHours(c.awayMs)}
          </TugKeyValueRow>
        ) : null}
      </div>
    </div>
  );
}

/** `Bash · cargo nextest`, or the tool's name alone. */
function sessionCallText(call: { name: string; head: string | null }): string {
  return call.head !== null && call.head !== "" ? `${call.name} · ${call.head}` : call.name;
}

function sessionMarkText(mark: SessionTimeMark): string {
  if (mark.kind === "compact") return "⟳ compacted";
  if (mark.kind === "commit") return mark.sha !== null ? `✓ committed ${mark.sha}` : "✓ committed";
  return `… away ${formatDurationMs(mark.gapMs ?? 0)}`;
}

/** A stretch's meta: its turns and how it ended. With `partial`, a stretch
 *  the list shows in part says how many of its turns are shown. */
function sessionStretchMeta(s: SessionStretch, partial = false): string {
  const all = `${s.rows.length} turn${s.rows.length === 1 ? "" : "s"}`;
  const turns = partial && s.shown < s.rows.length ? `${s.shown} of ${all}` : all;
  const mark = s.closedBy;
  const end =
    mark === null
      ? "open"
      : mark.kind === "compact"
        ? "ended by compaction"
        : mark.kind === "commit"
          ? "ended by a commit"
          : `${formatDurationMs(mark.gapMs ?? 0)} away`;
  return `${turns} · ${end}`;
}

/** The transcript address of a row: `#u3/#a3`, `#a3` for a wake-led row,
 *  `#u4` for the turn in flight. */
function sessionRowAddress(index: number, transcript: ReadonlyArray<TurnEntry>, turnNumberBase: number): string {
  if (index < 0) return `#u${turnNumberBase + transcript.length + 1}`;
  const n = turnNumberBase + index + 1;
  return transcript[index].origin === "assistant" ? `#a${n}` : `#u${n}/#a${n}`;
}

/** A row's meta line: wakes, tool time, and what the turn in flight is doing —
 *  a running call set against its command's usual time when that is known. */
function sessionRowMeta(r: SessionTimeRow, runningCallMedianMs: number | null): string[] {
  const parts: string[] = [];
  const wakes = r.wakes.filter((i) => i >= 0).length;
  if (wakes > 0) parts.push(`+${wakes} wake${wakes === 1 ? "" : "s"}`);
  if (r.toolsMs > 0) parts.push(`tools ${formatTimeMinutesSeconds(r.toolsMs)}`);
  if (r.live) {
    parts.push(
      r.running !== null
        ? `running ${sessionCallText(r.running)} · ${formatTimeMinutesSeconds(r.running.elapsedMs)}` +
            (runningCallMedianMs !== null ? ` of usually ${formatTimeMinutesSeconds(runningCallMedianMs)}` : "")
        : "model",
    );
  }
  return parts;
}

function SessionTimeBody({
  reading,
  transcript,
  turnNumberBase,
  inflight,
  onScrollToRow,
  runningCallMedianMs,
  onShowMore,
}: {
  reading: SessionTimeReading;
  transcript: ReadonlyArray<TurnEntry>;
  turnNumberBase: number;
  inflight: { currentTurnActiveMs: number; messages?: ReadonlyArray<Message> } | null;
  onScrollToRow?: ScrollToRowHandler;
  runningCallMedianMs: number | null;
  /** Reveal the next earlier rows; `from` is the pressed control, when known. */
  onShowMore?: (from: HTMLElement | null) => void;
}): React.ReactElement {
  // Which rows are opened to where their time went. Content, not
  // appearance: an open row renders more rows.
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const allRows = reading.stretches.flatMap((s) => s.rows);
  const scaleMs =
    reading.medianTurnMs !== null ? reading.medianTurnMs * 2 : Math.max(1, ...allRows.map((r) => r.activeMs));
  const nextTurn = turnNumberBase + transcript.length + 1;
  const showHeaders = reading.stretches.length > 1;
  const nonInk = transcript.filter((t) => !isInkOrigin(t.origin)).length + (inflight !== null ? 1 : 0);

  const pairFor = (index: number): React.ReactElement =>
    index < 0 ? (
      <span className="session-popover-turn-pair" data-slot="session-popover-turn-pair">
        <TurnNumberButton address={{ speaker: "user", turn: nextTurn }} rowIndex={-1} />
      </span>
    ) : (
      <TurnEntryPair turnIndex={index} transcript={transcript} turnNumberBase={turnNumberBase} onScrollToRow={onScrollToRow} />
    );

  const nested = (key: string, preview: string, value: string, label?: React.ReactElement) => (
    <TugPopupListRow
      key={key}
      label={<span className="session-time-arc-nested">{label}</span>}
      preview={<span className="session-time-arc-title">{preview}</span>}
      value={value}
    />
  );

  const drill = (key: string, r: SessionTimeRow): React.ReactElement[] => {
    const out: React.ReactElement[] = [nested(`${key}-model`, "model", formatTimeAlwaysHours(r.modelMs))];
    r.topCalls.forEach((call, i) => {
      out.push(nested(`${key}-call-${i}`, sessionCallText(call), formatTimeAlwaysHours(call.ms)));
    });
    if (r.awaitingMs > 0) out.push(nested(`${key}-awaiting`, "waiting on you", formatTimeAlwaysHours(r.awaitingMs)));
    for (const w of r.wakes) {
      if (w < 0) continue;
      const wake = transcript[w];
      out.push(
        <TugPopupListRow
          key={`${key}-wake-${wake.turnKey}`}
          label={<span className="session-time-arc-nested">{pairFor(w)}</span>}
          preview={<span className="session-time-arc-title">wake</span>}
          badge={<TurnEndStateBadge turn={wake} />}
          value={turnHasTiming(wake) ? formatTimeAlwaysHours(wake.activeMs) : "—"}
        />,
      );
    }
    return out;
  };

  const rows: React.ReactElement[] = [];
  // Earlier rows fold into one row above the shown ones, with a control
  // that reveals the next few.
  if (reading.folded.rows > 0) {
    const next = Math.min(SHOWN_ROWS, reading.folded.rows);
    rows.push(
      <TugPopupListRow
        key="folded"
        heading
        label={
          <span className="session-time-fold" data-slot="session-time-fold">
            {onShowMore !== undefined ? (
              <TugPushButton
                size="2xs"
                emphasis="ghost"
                className="session-time-fold-more"
                aria-label={`Show ${next} earlier turn${next === 1 ? "" : "s"}`}
                onClick={(e) => onShowMore(e?.currentTarget ?? null)}
              >
                {`Show ${next} more`}
              </TugPushButton>
            ) : null}
            <span className="session-time-arc-meta">
              {`${reading.folded.rows} earlier turn${reading.folded.rows === 1 ? "" : "s"}`}
            </span>
          </span>
        }
        value={formatTimeAlwaysHours(reading.folded.workingMs)}
      />,
    );
  }
  for (const st of reading.stretches) {
    // A stretch folded whole is in the fold row's count, not the list.
    if (st.shown === 0) continue;
    if (showHeaders) {
      rows.push(
        <TugPopupListRow
          key={`stretch-${st.n}`}
          heading
          label={
            <span className="session-time-stretch-heading">
              <ArcDisclose open={false} label="" onToggle={null} />
              <span className="session-time-arc-stage">{`STRETCH ${st.n}`}</span>
              <span className="session-time-arc-meta">{` · ${sessionStretchMeta(st, true)}`}</span>
            </span>
          }
          // A stretch shown in part keeps its whole subtotal.
          value={formatTimeAlwaysHours(st.workingMs)}
        />,
      );
    }
    for (const r of st.rows.slice(st.rows.length - st.shown)) {
      const key = r.index < 0 ? "row-inflight" : `row-${r.index}`;
      const canOpen = !r.live && r.timed;
      const isOpen = canOpen && open.has(key);
      const meta = sessionRowMeta(r, runningCallMedianMs);
      const last = [r.index, ...r.wakes].filter((i) => i >= 0).pop();
      const head = r.index >= 0 ? transcript[r.index] : { messages: inflight?.messages ?? [] };
      rows.push(
        <TugPopupListRow
          key={key}
          label={
            <span className="session-time-arc-label">
              <ArcDisclose
                open={isOpen}
                label={`${isOpen ? "Hide" : "Show"} where this turn's time went`}
                onToggle={canOpen ? () => toggle(key) : null}
              />
              {pairFor(r.index)}
            </span>
          }
          preview={
            <span className="session-time-arc-stack">
              <RequestPreview turn={head} />
              <ArcStepBar ms={r.activeMs} scaleMs={scaleMs} tone={r.live ? "live" : r.slow ? "slow" : "default"} />
              {meta.length > 0 ? (
                <TugMetaRun
                  className="session-time-arc-meta"
                  showRule={false}
                  fit="clip"
                  parts={meta.map((part, index) => (
                    <span key={index}>{part}</span>
                  ))}
                />
              ) : null}
            </span>
          }
          badge={r.live ? <InflightHint /> : last !== undefined ? <TurnEndStateBadge turn={transcript[last]} /> : undefined}
          value={r.timed ? formatTimeAlwaysHours(r.activeMs) : "—"}
        />,
      );
      if (isOpen) rows.push(...drill(key, r));
    }
    if (st.closedBy !== null) {
      rows.push(
        <TugPopupListRow
          key={`mark-${st.n}`}
          label={<span className="session-time-arc-label"><ArcDisclose open={false} label="" onToggle={null} /></span>}
          preview={<span className="session-time-arc-mark">{sessionMarkText(st.closedBy)}</span>}
          value=""
        />,
      );
    }
  }

  const live = inflight !== null;
  const summary: React.ReactElement[] = [
    <TugPopupListRow
      key="turns"
      label="turns"
      description={
        reading.medianTurnMs !== null
          ? `median ${formatTimeAlwaysHours(reading.medianTurnMs)}${reading.slowestRow !== null ? ` · slowest ${sessionRowAddress(reading.slowestRow, transcript, turnNumberBase).split("/")[0]}` : ""}`
          : undefined
      }
      value={String(reading.turns)}
    />,
    <TugPopupListRow
      key="session"
      label="session"
      description={[
        live ? "working so far, incl. current" : "working so far",
        // A partial load is labelled, not completed.
        ...(reading.sinceTurn !== null ? [`since turn ${reading.sinceTurn}`] : []),
      ].join(" · ")}
      value={formatTimeAlwaysHours(reading.workingMs)}
    />,
  ];
  if (reading.longestCall !== null) {
    const c = reading.longestCall;
    summary.push(
      <TugPopupListRow
        key="longest"
        label="longest call"
        description={
          // The command clips; the turn address after it stays whole.
          <span className="session-time-call-note">
            <span className="session-time-call-note-command">{sessionCallText(c)}</span>
            <span className="session-time-call-note-turn">{` · #a${c.turnIndex < 0 ? nextTurn : turnNumberBase + c.turnIndex + 1}`}</span>
          </span>
        }
        value={formatTimeAlwaysHours(c.ms)}
      />,
    );
  }

  const hasAnyRows = allRows.length > 0;
  const footer = hasAnyRows ? (
    <TugPopupListFooter>
      <PopupCopyButton
        aria-label="Copy the session's time by stretch and turn"
        getText={() => composeSessionTimeCopyText(reading, transcript, turnNumberBase)}
      />
    </TugPopupListFooter>
  ) : undefined;
  return (
    <TugPopupListFrame variant="log" layout="fill" footer={footer}>
      {hasAnyRows ? <SessionTimeStrip reading={reading} showAway={nonInk >= 2} /> : null}
      <TugPopupListGrid
        rows={rows}
        summary={summary}
        empty={<EmptyTranscriptBody />}
        // A turn log appends, so its newest row is its last one, and a
        // session of any length opens with that row below the fold.
        stickToBottom
      />
    </TugPopupListFrame>
  );
}

/** The session's time as tab-separated lines: the composition, then each
 *  stretch's rows and the mark that closed it, then the summary. */
export function composeSessionTimeCopyText(
  reading: SessionTimeReading,
  transcript: ReadonlyArray<TurnEntry>,
  turnNumberBase: number,
): string {
  const c = reading.composition;
  const lines: string[] = [
    ...SESSION_TIME_PARTS.map(
      (p) => `${p.label}\t${formatCompositionPercent(p.pick(c), c.wholeMs)}\t${formatTimeAlwaysHours(p.pick(c))}`,
    ),
    `${SESSION_WHOLE_LABEL}\t${formatTimeAlwaysHours(c.wholeMs)}`,
    `${SESSION_AWAY_LABEL}\t${formatTimeAlwaysHours(c.awayMs)}`,
  ];
  const headers = reading.stretches.length > 1;
  for (const st of reading.stretches) {
    if (headers) lines.push(`STRETCH ${st.n}\t${sessionStretchMeta(st)}\t${formatTimeAlwaysHours(st.workingMs)}`);
    for (const r of st.rows) {
      const preview = r.index >= 0 ? requestPreviewText(transcript[r.index]) : "in flight";
      lines.push(
        [sessionRowAddress(r.index, transcript, turnNumberBase), preview, r.timed ? formatTimeAlwaysHours(r.activeMs) : "—"]
          .filter((part) => part.length > 0)
          .join("\t"),
      );
    }
    if (st.closedBy !== null) lines.push(`\t${sessionMarkText(st.closedBy)}`);
  }
  lines.push(`turns\t${reading.turns}`);
  // A partial load is labelled in the copy as on screen.
  lines.push(
    reading.sinceTurn !== null
      ? `session\tsince turn ${reading.sinceTurn}\t${formatTimeAlwaysHours(reading.workingMs)}`
      : `session\t${formatTimeAlwaysHours(reading.workingMs)}`,
  );
  if (reading.longestCall !== null) {
    lines.push(`longest call\t${sessionCallText(reading.longestCall)}\t${formatTimeAlwaysHours(reading.longestCall.ms)}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Time popover — an arc card, by the arc's stages and steps
// ---------------------------------------------------------------------------

/**
 * What the TIME popup needs to read an arc card by its own structure: the
 * log's windows, the plan's rows, and whether the walk is paused or over.
 * The turns and the clock come in beside it, as they do for the turn log.
 */
export interface TimePopoverArc {
  timeline: ArcTimeline;
  ledger: readonly ArcStep[];
  stopped: boolean;
  done: boolean;
}

/** `~0h 7m 27s` — a projection says it is one. */
const approxTime = (ms: number) => `~${formatTimeAlwaysHours(ms)}`;

/** A step's cost as the row shows it: active time, else its wall span. */
const arcStepCostMs = (s: ArcTimeStep) => (s.activeMs > 0 ? s.activeMs : (s.wallMs ?? 0));

/** A wall span this far past the active time is worth saying. */
const ARC_WALL_GAP_MS = 30_000;

/** The strip's parts: each stage's time so far, then what is projected. */
function arcStripParts(reading: ArcTimeReading): { key: string; part: string; label: string; ms: number; projected: boolean }[] {
  const actual = new Map<string, number>();
  for (const st of reading.stages) {
    if (st.upcoming) continue;
    actual.set(st.stage, (actual.get(st.stage) ?? 0) + st.activeMs);
  }
  const parts = [...actual].map(([stage, ms]) => ({ key: stage, part: stage, label: stage, ms, projected: false }));
  if (reading.projectedTotalMs !== null) {
    const stepsLeft =
      reading.pending.reduce((s, p) => s + (p.projectedMs ?? 0), 0) +
      reading.stages.reduce(
        (s, st) =>
          s +
          st.items.reduce(
            (t, item) => t + (item.kind === "step" && item.step.state === "open" ? (item.step.projectedMs ?? 0) : 0),
            0,
          ),
        0,
      );
    if (stepsLeft > 0) parts.push({ key: "implement-left", part: "implement", label: "implement, to come", ms: stepsLeft, projected: true });
    for (const st of reading.stages) {
      if (st.upcoming && st.projectedMs !== null) {
        parts.push({ key: `${st.stage}-left`, part: st.stage, label: `${st.stage}, to come`, ms: st.projectedMs, projected: true });
      }
    }
  }
  return parts.filter((p) => p.ms > 0);
}

/**
 * Where the arc's time went, by stage — and, while it walks, where the rest
 * is projected to go. Solid is spent, faint is forecast; the legend says
 * which is which in words, so the faintness is never the only signal.
 */
function ArcTimeStrip({ reading }: { reading: ArcTimeReading }): React.ReactElement | null {
  const parts = arcStripParts(reading);
  const whole = parts.reduce((s, p) => s + p.ms, 0);
  if (whole <= 0) return null;
  const pct = (ms: number) => (ms / whole) * 100;
  const projected = reading.projectedTotalMs !== null;
  return (
    <div className="session-time-popover-composition" data-slot="session-time-popover-arc-strip">
      <div
        className="session-time-popover-strip"
        role="img"
        aria-label={`Arc time by stage: ${parts.map((p) => `${p.label} ${formatTimeAlwaysHours(p.ms)}`).join(", ")}`}
      >
        {parts.map((p) => (
          <span
            key={p.key}
            className="session-time-popover-strip-seg"
            data-part={p.part}
            data-projected={p.projected ? "true" : undefined}
            style={{ flexBasis: `${pct(p.ms)}%` }}
          />
        ))}
      </div>
      <div className="session-time-popover-legend">
        {parts.map((p) => (
          <TugKeyValueRow
            layout="grid"
            key={p.key}
            label={
              <>
                <span className="session-time-popover-swatch" data-part={p.part} data-projected={p.projected ? "true" : undefined} />
                {p.label}
              </>
            }
            labelClassName="session-time-popover-legend-label"
            middle={formatCompositionPercent(p.ms, whole)}
            middleClassName="session-time-popover-legend-percent"
            valueClassName="session-time-popover-legend-value"
          >
            {p.projected ? approxTime(p.ms) : formatTimeAlwaysHours(p.ms)}
          </TugKeyValueRow>
        ))}
        <div className="session-time-popover-legend-divider" />
        <span className="session-time-popover-legend-label">{projected ? "arc, projected" : "arc, so far"}</span>
        <span />
        <span className="session-time-popover-legend-value">
          {projected ? approxTime(whole) : formatTimeAlwaysHours(whole)}
        </span>
      </div>
    </div>
  );
}

/** A slow step's rail reads in the caution tone from its first millisecond. */
const SLOW_STEP_THRESHOLDS = { caution: 0 } as const;

/** A step's rail: against twice the median once there is one, else against
 *  the costliest step. A slow step reads caution, the step in flight the
 *  info tone, and a projected one is drawn faint. */
function ArcStepBar({
  ms,
  scaleMs,
  tone,
}: {
  ms: number;
  scaleMs: number;
  tone: "default" | "slow" | "live" | "projected";
}): React.ReactElement {
  return (
    <TugLinearGauge
      variant="rail"
      className="session-time-arc-bar"
      data-projected={tone === "projected" ? "true" : undefined}
      value={scaleMs > 0 ? ms : 0}
      min={0}
      max={scaleMs > 0 ? scaleMs : 1}
      fillTone={tone === "live" ? "info" : "default"}
      thresholds={tone === "slow" ? SLOW_STEP_THRESHOLDS : undefined}
      aria-hidden
    />
  );
}

/** The ▸/▾ in a row's label cell, or the same width of nothing. */
function ArcDisclose({
  open,
  label,
  onToggle,
}: {
  open: boolean;
  label: string;
  onToggle: (() => void) | null;
}): React.ReactElement {
  if (onToggle === null) return <span className="session-time-arc-disclose-gap" aria-hidden />;
  return (
    <TugIconButton
      className="session-time-arc-disclose"
      size="2xs"
      aria-expanded={open}
      aria-label={label}
      onClick={onToggle}
      icon={<TugDisclosure open={open} size="xs" />}
    />
  );
}

function arcMarkText(mark: ArcTimeMark): string {
  if (mark.kind === "compact") return `⟳ compacted at ${compactNoteText(mark.note)}`;
  if (mark.kind === "stop") {
    const reason = mark.note.split(/\s+/).slice(1).join(" ");
    return reason === "" ? "■ stopped" : `■ stopped: ${reason}`;
  }
  return "▶ resumed";
}

/** The step row's end-state cell. */
function ArcStepState({ step, stopped }: { step: ArcTimeStep; stopped: boolean }): React.ReactElement | undefined {
  if (step.live) return <InflightHint />;
  if (step.state === "open") {
    return (
      <TugBadge emphasis="ghost" role={stopped ? "caution" : undefined} size="sm">
        {stopped ? "stopped" : "open"}
      </TugBadge>
    );
  }
  if (step.state === "withdrawn") {
    return <TugBadge emphasis="ghost" size="sm">withdrawn</TugBadge>;
  }
  if (step.commit !== null) {
    return <span className="session-time-arc-commit">{step.commit.slice(0, 7)}</span>;
  }
  return undefined;
}

function ArcTimeBody({
  reading,
  stopped,
  transcript,
  turnNumberBase,
  inflight,
  onScrollToRow,
}: {
  reading: ArcTimeReading;
  stopped: boolean;
  transcript: ReadonlyArray<TurnEntry>;
  turnNumberBase: number;
  inflight: { currentTurnActiveMs: number; messages?: ReadonlyArray<Message> } | null;
  onScrollToRow?: ScrollToRowHandler;
}): React.ReactElement {
  // Which rows are opened to their turns. Content, not appearance: an open
  // row renders more rows.
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const allSteps = reading.stages.flatMap((st) =>
    st.items.flatMap((i) => (i.kind === "step" ? [i.step] : [])),
  );
  const scaleMs =
    reading.medianStepMs !== null
      ? reading.medianStepMs * 2
      : Math.max(1, ...allSteps.map(arcStepCostMs));

  const turnRows = (key: string, turns: readonly ArcTimeTurn[]): React.ReactElement[] =>
    turns.map((t) =>
      t.index < 0 ? (
        <TugPopupListRow
          key={`${key}-inflight`}
          label={
            <span className="session-time-arc-nested">
              <span className="session-popover-turn-pair" data-slot="session-popover-turn-pair">
                <TurnNumberButton
                  address={{ speaker: "user", turn: turnNumberBase + transcript.length + 1 }}
                  rowIndex={-1}
                />
              </span>
            </span>
          }
          preview={<RequestPreview turn={{ messages: inflight?.messages ?? [] }} />}
          badge={<InflightHint />}
          value={formatTimeAlwaysHours(t.activeMs)}
        />
      ) : (
        <TugPopupListRow
          key={`${key}-${transcript[t.index].turnKey}`}
          label={
            <span className="session-time-arc-nested">
              <TurnEntryPair turnIndex={t.index} transcript={transcript} turnNumberBase={turnNumberBase} onScrollToRow={onScrollToRow} />
            </span>
          }
          preview={<RequestPreview turn={transcript[t.index]} />}
          badge={<TurnEndStateBadge turn={transcript[t.index]} />}
          description={t.wholeMs !== null ? `of ${formatTimeAlwaysHours(t.wholeMs)}` : undefined}
          value={turnHasTiming(transcript[t.index]) ? formatTimeAlwaysHours(t.activeMs) : "—"}
        />
      ),
    );

  const rows: React.ReactElement[] = [];
  const stageHeader = (
    key: string,
    word: string,
    meta: string,
    turns: readonly ArcTimeTurn[],
    value: string,
    hint?: string,
  ) => {
    const canOpen = turns.length > 0;
    const isOpen = open.has(key);
    rows.push(
      <TugPopupListRow
        key={key}
        label={
          <span className="session-time-arc-label">
            <ArcDisclose
              open={isOpen}
              label={`${isOpen ? "Hide" : "Show"} ${word.toLowerCase()}'s turns`}
              onToggle={canOpen ? () => toggle(key) : null}
            />
            <span className="session-time-arc-stage">{word}</span>
          </span>
        }
        preview={<span className="session-time-arc-meta">{meta}</span>}
        description={hint}
        value={value}
      />,
    );
    if (canOpen && isOpen) rows.push(...turnRows(key, turns));
  };

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  if (reading.before !== null) {
    stageHeader("before", "BEFORE", plural(reading.before.turns.length, "turn"), reading.before.turns, formatTimeAlwaysHours(reading.before.activeMs), "not the arc's");
  }

  reading.stages.forEach((st, si) => {
    const key = `stage-${si}`;
    const hasSteps = st.items.some((i) => i.kind === "step");
    if (st.upcoming) {
      stageHeader(key, st.stage.toUpperCase(), "not started", [], st.projectedMs === null ? "—" : approxTime(st.projectedMs), "as audits here run");
      return;
    }
    const meta = [
      st.model ?? "default model",
      hasSteps && reading.stepsTotal !== null
        ? `${reading.stepsDone} of ${reading.stepsTotal} done`
        : plural(st.turns.length, "turn"),
    ].join(" · ");
    // A stage that walks steps opens step by step, so its header does not
    // open to every turn at once.
    stageHeader(key, st.stage.toUpperCase(), meta, hasSteps ? [] : st.turns, formatTimeAlwaysHours(st.activeMs), st.live ? "incl. current" : undefined);

    st.items.forEach((item, ii) => {
      const itemKey = `${key}-${ii}`;
      if (item.kind === "step") {
        const s = item.step;
        const many = s.turns.length > 1;
        const isOpen = open.has(itemKey);
        const cost = arcStepCostMs(s);
        const tone = s.live ? "live" : s.slow ? "slow" : "default";
        const wallGap = s.wallMs !== null && s.wallMs - s.activeMs > ARC_WALL_GAP_MS && s.activeMs > 0;
        const metaParts: string[] = [];
        if (many) metaParts.push(plural(s.turns.length, "turn"));
        if (wallGap && s.wallMs !== null) metaParts.push(`wall ${formatTimeAlwaysHours(s.wallMs)}`);
        if (s.projectedMs !== null && s.projectedMs > 0) metaParts.push(`${approxTime(s.projectedMs)} left at this arc's pace`);
        const single = !many && s.turns.length === 1 && s.turns[0].index >= 0 ? s.turns[0].index : null;
        rows.push(
          <TugPopupListRow
            key={itemKey}
            label={
              <span className="session-time-arc-label session-time-arc-step-n">
                <ArcDisclose
                  open={isOpen}
                  label={`${isOpen ? "Hide" : "Show"} step ${s.n}'s turns`}
                  onToggle={many ? () => toggle(itemKey) : null}
                />
                {s.n}
              </span>
            }
            preview={
              <span className="session-time-arc-stack">
                <span className="session-time-arc-title">{s.title ?? `Step ${s.n}`}</span>
                <ArcStepBar ms={cost} scaleMs={scaleMs} tone={tone} />
                {single !== null || metaParts.length > 0 ? (
                  <TugMetaRun
                    className="session-time-arc-meta"
                    showRule={false}
                    fit="clip"
                    parts={[
                      single !== null ? (
                        <TurnEntryPair key="turn" turnIndex={single} transcript={transcript} turnNumberBase={turnNumberBase} onScrollToRow={onScrollToRow} />
                      ) : null,
                      ...metaParts.map((part, index) => <span key={index}>{part}</span>),
                    ]}
                  />
                ) : null}
              </span>
            }
            badge={<ArcStepState step={s} stopped={stopped} />}
            value={cost > 0 ? formatTimeAlwaysHours(cost) : "—"}
          />,
        );
        if (many && isOpen) rows.push(...turnRows(itemKey, s.turns));
        return;
      }
      if (item.kind === "mark") {
        rows.push(
          <TugPopupListRow
            key={itemKey}
            label={<span className="session-time-arc-label"><ArcDisclose open={false} label="" onToggle={null} /></span>}
            preview={<span className="session-time-arc-mark">{arcMarkText(item.mark)}</span>}
            value={item.activeMs > 0 ? formatTimeAlwaysHours(item.activeMs) : ""}
          />,
        );
        return;
      }
      const isOpen = open.has(itemKey);
      rows.push(
        <TugPopupListRow
          key={itemKey}
          label={
            <span className="session-time-arc-label">
              <ArcDisclose
                open={isOpen}
                label={`${isOpen ? "Hide" : "Show"} the turns between steps`}
                onToggle={() => toggle(itemKey)}
              />
            </span>
          }
          preview={<span className="session-time-arc-mark">between steps</span>}
          description={plural(item.turns.length, "turn")}
          value={formatTimeAlwaysHours(item.activeMs)}
        />,
      );
      if (isOpen) rows.push(...turnRows(itemKey, item.turns));
    });

    // The run's steps still to walk, after the stage that walks them.
    if (hasSteps) {
      for (const p of reading.pending) {
        rows.push(
          <TugPopupListRow
            key={`pending-${p.n}`}
            label={
              <span className="session-time-arc-label session-time-arc-step-n" data-pending="true">
                <ArcDisclose open={false} label="" onToggle={null} />
                {p.n}
              </span>
            }
            preview={
              <span className="session-time-arc-stack" data-pending="true">
                <span className="session-time-arc-title">{p.title ?? `Step ${p.n}`}</span>
                {p.projectedMs !== null ? <ArcStepBar ms={p.projectedMs} scaleMs={scaleMs} tone="projected" /> : null}
              </span>
            }
            description={p.projectedMs !== null ? "projected" : undefined}
            value={p.projectedMs !== null ? approxTime(p.projectedMs) : "—"}
          />,
        );
      }
    }
  });

  const summary: React.ReactElement[] = [];
  if (reading.stepsTotal !== null && allSteps.length + reading.pending.length > 0) {
    summary.push(
      <TugPopupListRow
        key="steps"
        label="steps"
        description={
          reading.medianStepMs !== null
            ? `median ${formatTimeAlwaysHours(reading.medianStepMs)}${reading.slowestStep !== null ? ` · slowest #${reading.slowestStep}` : ""}`
            : undefined
        }
        value={`${reading.stepsDone}/${reading.stepsTotal}`}
      />,
    );
  }
  summary.push(
    <TugPopupListRow
      key="arc"
      label="arc"
      description={[
        inflight !== null ? "so far, incl. current" : "so far",
        ...(turnNumberBase > 0 ? ["loaded turns only"] : []),
      ].join(" · ")}
      value={formatTimeAlwaysHours(reading.soFarMs)}
    />,
    <TugPopupListRow
      key="projected"
      label="projected"
      description={arcProjectionHint(reading)}
      value={reading.projectedTotalMs !== null ? approxTime(reading.projectedTotalMs) : "—"}
    />,
  );

  const footer = (
    <TugPopupListFooter>
      <PopupCopyButton
        aria-label="Copy the arc's time by stage and step"
        getText={() => composeArcTimeCopyText(reading)}
      />
    </TugPopupListFooter>
  );
  return (
    <TugPopupListFrame variant="log" layout="fill" footer={footer}>
      <ArcTimeStrip reading={reading} />
      <TugPopupListGrid rows={rows} summary={summary} empty={<EmptyTranscriptBody />} />
    </TugPopupListFrame>
  );
}

/** The arc's time as tab-separated lines: stages, their steps indented. */
export function composeArcTimeCopyText(reading: ArcTimeReading): string {
  const lines: string[] = [];
  if (reading.before !== null) lines.push(`before\t${formatTimeAlwaysHours(reading.before.activeMs)}`);
  for (const st of reading.stages) {
    if (st.upcoming) {
      lines.push(`${st.stage}\tprojected\t${st.projectedMs === null ? "—" : approxTime(st.projectedMs)}`);
      continue;
    }
    lines.push(`${st.stage}\t${formatTimeAlwaysHours(st.activeMs)}`);
    for (const item of st.items) {
      if (item.kind === "step") {
        const s = item.step;
        lines.push(`  ${s.n}\t${s.title ?? ""}\t${s.commit?.slice(0, 7) ?? s.state}\t${formatTimeAlwaysHours(arcStepCostMs(s))}`);
      } else if (item.kind === "mark") {
        lines.push(`  \t${arcMarkText(item.mark)}\t\t${item.activeMs > 0 ? formatTimeAlwaysHours(item.activeMs) : ""}`);
      } else {
        lines.push(`  \tbetween steps\t\t${formatTimeAlwaysHours(item.activeMs)}`);
      }
    }
    if (st.items.some((i) => i.kind === "step")) {
      for (const p of reading.pending) {
        lines.push(`  ${p.n}\t${p.title ?? ""}\tpending\t${p.projectedMs === null ? "—" : approxTime(p.projectedMs)}`);
      }
    }
  }
  if (reading.medianStepMs !== null) lines.push(`median step\t${formatTimeAlwaysHours(reading.medianStepMs)}`);
  lines.push(`arc so far\t${formatTimeAlwaysHours(reading.soFarMs)}`);
  if (reading.projectedTotalMs !== null) lines.push(`projected\t${approxTime(reading.projectedTotalMs)}`);
  if (reading.projectedRangeMs !== null) {
    lines.push(`range\t${approxTime(reading.projectedRangeMs.loMs)}\t${approxTime(reading.projectedRangeMs.hiMs)}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Context popover
// ---------------------------------------------------------------------------

function formatContextPercent(used: number, max: number): string {
  if (max <= 0) return "0.0%";
  return `${((used / max) * 100).toFixed(1)}%`;
}

/**
 * The context window's warning bands, as fractions of its cap: the CONTEXT
 * status cell paints its numerator by them, and the popup's dial inks its
 * readout by them, so the two agree on the same total.
 */
export const CONTEXT_THRESHOLDS = { caution: 0.75, danger: 0.9 } as const satisfies TugArcGaugeThresholds;

/**
 * `CONTEXT` popup — the `/context`-style session breakdown.
 *
 * Renders the assembled {@link ContextBreakdown} the status row hands
 * down — the SAME object the `CONTEXT` cell reads its total from, so
 * the two surfaces cannot disagree. Its total and `messages` slice
 * are feed-exact (`window` / `sessionInit`); the five static
 * categories are tugcode's local estimate, scaled to the feed-exact
 * bootstrap. `mcp_tools` is intentionally absent — Tug treats MCP as
 * out of scope.
 *
 * `breakdown === null` means there is no usage yet AND no durable
 * `context_breakdown` frame — nothing to show, so the popup surfaces an
 * explicit empty state. Once usage exists the breakdown is always non-null:
 * with a durable frame it shows the fine category split, and on a fresh
 * target / offline replay it reconstructs a coarse baseline + messages +
 * remainder from the replayed cost (the reserved `autocompact_buffer` and the
 * per-category split need the durable frame and are simply omitted).
 */
export function ContextPopoverContent({
  breakdown,
  threshold = "normal",
}: {
  breakdown: ContextBreakdown | null;
  /**
   * Usage-ratio tone the CONTEXT status cell paints its numerator with
   * (`caution` ≥ 0.75, `danger` ≥ 0.9). Threaded through so the popup's
   * total — the same value the cell flags — carries the same signal on
   * the dial readout and the `used` row rather than reverting to white.
   */
  threshold?: "normal" | "caution" | "danger";
}): React.ReactElement {
  if (breakdown === null) {
    return (
      <TugPopupListFrame variant="wide" layout="fill">
        <TugPopupListEmpty>
          Session-init breakdown not yet recorded.
        </TugPopupListEmpty>
      </TugPopupListFrame>
    );
  }
  return (
    <TugPopupListFrame variant="wide" layout="fill">
      <ContextBreakdownBody
        segments={breakdown.segments}
        contextMax={breakdown.contextMax}
        totalUsed={breakdown.totalUsed}
        threshold={threshold}
      />
    </TugPopupListFrame>
  );
}

/**
 * Body for the Context popup — large segmented gauge on the left,
 * per-category legend + used/max summary in a single 3-column grid
 * on the right so column edges line up across the legend / summary
 * divider.
 */
function ContextBreakdownBody({
  segments,
  contextMax,
  totalUsed,
  threshold,
}: {
  segments: ReadonlyArray<TugArcGaugeSegment>;
  contextMax: number;
  totalUsed: number;
  threshold: "normal" | "caution" | "danger";
}): React.ReactElement {
  return (
    <div className="session-context-popover-body" data-context-threshold={threshold}>
      <div className="session-context-popover-gauge">
        <TugArcGauge
          min={0}
          max={contextMax}
          value={0}
          density="regular"
          formatValue={formatTokensCaps}
          segments={segments}
          thresholds={CONTEXT_THRESHOLDS}
        />
      </div>
      <div className="session-context-popover-grid">
        {segments.map((s) => (
          <TugKeyValueRow
            layout="grid"
            key={s.id}
            label={
              <>
                <span
                  className="session-context-popover-swatch"
                  data-arc-tone={s.tone}
                />
                {s.label}
              </>
            }
            labelClassName="session-context-popover-legend-label"
            middle={formatContextPercent(s.value, contextMax)}
            middleClassName="session-context-popover-legend-percent"
            valueClassName="session-context-popover-legend-value"
          >
            {formatTokensCaps(s.value)}
          </TugKeyValueRow>
        ))}
        <div className="session-context-popover-grid-divider" />
        <TugKeyValueRow
          layout="grid"
          label="used"
          labelClassName="session-context-popover-summary-label"
          middle={formatContextPercent(totalUsed, contextMax)}
          middleClassName="session-context-popover-summary-percent"
          valueClassName="session-context-popover-summary-value session-context-popover-summary-value-used"
        >
          {formatTokensCaps(totalUsed)}
        </TugKeyValueRow>
        <TugKeyValueRow
          layout="grid"
          label="max"
          labelClassName="session-context-popover-summary-label"
          middle={null}
          valueClassName="session-context-popover-summary-value"
        >
          {formatTokenCap(contextMax)}
        </TugKeyValueRow>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// State-change log popover
// ---------------------------------------------------------------------------

/**
 * Map a session-phase input onto a popup-list tone key. Resolves the
 * same (phase × transport × interrupt) → tone triple the inline
 * {@link TugProgressIndicator} uses, without instantiating an
 * indicator per row.
 */
function stateChangeToneFor(input: SessionPhaseInput): TugPopupListTone {
  const visual = sessionSessionPhaseVisual(sessionSessionPhaseKey(input));
  if (visual.tone === "danger") return "danger";
  if (visual.tone === "caution") return "caution";
  if (visual.tone === "success") return "success";
  return "default";
}

/**
 * `STATE` popup — scrolling log of every persisted state change for a
 * session. One shared 5-column grid (tone dot · timestamp · phase ·
 * transport · interrupt); all rows live in one grid so each column
 * sizes to the widest entry across the log. The shared scroller's
 * stick-to-bottom keeps the most recent row in view unless the user
 * scrolls away. Footer: COPY.
 *
 * `rows` is the snapshot returned by `useSessionStateChanges`.
 */
export function StateChangeLogPopoverContent({
  rows,
}: {
  rows: ReadonlyArray<SessionStateChangeRow>;
}): React.ReactElement {
  if (rows.length === 0) {
    return (
      <TugPopupListFrame variant="state" layout="fill">
        <TugPopupListEmpty data-slot="session-popover-empty-state-changes">
          No state changes recorded yet.
        </TugPopupListEmpty>
      </TugPopupListFrame>
    );
  }

  const formatted = rows.map((r) => formatStateChangeRow(r));

  return (
    <TugPopupListFrame
      variant="state"
      layout="fill"
      footer={
        <TugPopupListFooter>
          <PopupCopyButton
            aria-label="Copy the state-change log"
            getText={() => composeStateLogCopyText(rows)}
          />
        </TugPopupListFooter>
      }
    >
      <TugPopupListScroller stickToBottom data-slot="session-state-log-scroller">
        <div className="session-state-log-grid">
          {rows.map((row, i) => {
            const f = formatted[i]!;
            return (
              <React.Fragment key={`${f.atText}-${i}`}>
                <TugPopupListToneDot tone={stateChangeToneFor(row)} />
                <span className="session-state-log-time">{f.atText}</span>
                <span className="session-state-log-phase">{f.phase}</span>
                <span className="session-state-log-transport">
                  {f.transportState}
                </span>
                <span className="session-state-log-interrupt">
                  {`interrupt: ${f.interrupt}`}
                </span>
              </React.Fragment>
            );
          })}
        </div>
      </TugPopupListScroller>
    </TugPopupListFrame>
  );
}

// ---------------------------------------------------------------------------
// Revealing the row a reader opened the popup for
// ---------------------------------------------------------------------------

/**
 * The index of the row a reader opens a placard to find: the first one whose
 * status cell says it is under way, and — when nothing is — the last, which is
 * where an append-ordered list keeps whatever it learned most recently. `-1` on
 * an empty list.
 *
 * "First" rather than "only" because a ledger may legitimately carry two
 * `in progress` rows — a run that stopped mid-step leaves its cell written —
 * and the earliest is the one the fraction counts against. Both spellings are
 * matched because the ledger writes `in progress` and a task writes
 * `in_progress`, and a placard may show either list.
 */
function newestRowIndex(statuses: ReadonlyArray<string>): number {
  const active = statuses.findIndex(
    (s) => s === "in progress" || s === "in_progress",
  );
  return active >= 0 ? active : statuses.length - 1;
}

/**
 * The box a list's rows scroll in: the list's own scroller when it scrolls,
 * else the nearest ancestor that does, else the list's scroller still.
 */
function scrollRootOf(scroller: HTMLElement): HTMLElement {
  const scrolls = (el: HTMLElement): boolean => {
    const overflow = getComputedStyle(el).overflowY;
    return overflow === "auto" || overflow === "scroll";
  };
  for (let el: HTMLElement | null = scroller; el !== null; el = el.parentElement) {
    if (scrolls(el)) return el;
  }
  return scroller;
}

/**
 * Bring the named row into the scroller's view when the placard opens, and
 * again whenever a different row becomes the one to show while it is open.
 *
 * Every Z2 popup opens on its newest reading, and a scroller left at the top
 * is the one place that reading is not: by step 14 of 15 the row the reader
 * opened the placard for is below the fold, and every row that is visible is
 * struck through. The reveal is the scroller's own `scrollTop`, never
 * `scrollIntoView` — a placard sits inside the deck's scrollports and
 * `scrollIntoView` reasons about all of them, which is the argument
 * `focus-reveal.ts` already makes.
 *
 * A row already comfortably in view is left where it is, so a reader who has
 * scrolled the list themselves is not yanked back by an unrelated re-render.
 * The scroller changing size is not unrelated: a host that gives the list
 * more or less room can put the row out of view without a row changing, so
 * the reveal is made again whenever the scroller's box changes.
 * The item-row lists take this route; the two chronological logs (STATE, TIME)
 * take the scroller's own `stickToBottom`, which says the same thing about a
 * list whose newest row is always its last.
 *
 * A list set inline into a surface that scrolls, as the arc's reading is in
 * its entry in the cycle shade, does not scroll itself: the surface does. So
 * the reveal is made in the nearest box that scrolls, the list's own scroller
 * or the first ancestor that does, and it lands at once whatever that box's
 * `scroll-behavior`, since the list opens on the row rather than travelling
 * to it.
 */
function useRevealRow(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  revealIndex: number,
): void {
  React.useLayoutEffect(() => {
    if (revealIndex < 0) return;
    const root = scrollerRef.current;
    if (root === null) return;
    const scroller = scrollRootOf(root);
    const reveal = (): void => {
      const rows = root.querySelectorAll<HTMLElement>(".tug-popup-list-item");
      const row: HTMLElement | undefined = rows[revealIndex];
      if (row === undefined) return;

      // Layout px: the centring meets `clientHeight` and lands in `scrollTop`.
      const rootRect = layoutRectOf(scroller);
      const rowRect = layoutRectOf(row);
      const margin = rowRect.height;
      if (
        rowRect.top >= rootRect.top + margin &&
        rowRect.bottom <= rootRect.bottom - margin
      ) {
        return;
      }
      // Centred, so the rows on either side of the revealed one are readable;
      // the browser clamps the result at both ends, which is what puts a first
      // or last revealed row flush against its edge.
      scroller.scrollTo({
        top: scroller.scrollTop + rowRect.top - rootRect.top - (scroller.clientHeight - rowRect.height) / 2,
        behavior: "instant",
      });
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(root);
    return () => observer.disconnect();
  }, [scrollerRef, revealIndex]);
}

// ---------------------------------------------------------------------------
// Task list rows
// ---------------------------------------------------------------------------

/**
 * The [D100] task list as numbered popup-list items.
 *
 * Each row is numbered `1.`–`N.` in source order and led by a pulsing dot
 * whose pose {@link taskRowState} reads off the row's status; an `idle`
 * session demotes an `in_progress` row to still. A row with a description
 * surfaces it in a tooltip.
 *
 * One placard renders it: ARC, for an arc driving no plan, where the task
 * list is the only checklist there is.
 */
export function TaskListItems({
  tasks,
  idle,
}: {
  tasks: TaskListState["tasks"];
  idle: boolean;
}): React.ReactElement {
  return (
    <>
      {tasks.map((task, index) => {
        // Always the `subject` — it carries the task's stable identity.
        // The present-continuous `activeForm` reads nicely inline but
        // drops that identity, so the popup keeps every row reading
        // the same way regardless of status.
        //
        // The ordinal is the list's source position, which is the
        // order the assistant wrote it in and the order the rows
        // render in.
        const text = (
          <TugPopupListItemText
            primary={
              <>
                <span className="session-tasks-popover-ordinal">
                  {index + 1}.
                </span>
                <TugInlineMarkdown text={task.subject} />
              </>
            }
          />
        );
        return (
          <TugPopupListItem
            key={task.taskId}
            className="session-tasks-popover-item"
            data-status={task.status}
            state={task.status === "completed" ? "struck" : undefined}
            indicator={
              <TugProgressIndicator
                variant="pulsing-dot"
                size={14}
                state={taskRowState(task.status, idle)}
                aria-label={`task ${task.status}`}
              />
            }
          >
            {task.description === undefined ? (
              text
            ) : (
              <TugTooltip content={<TugInlineMarkdown text={task.description} />} side="top" align="start">
                {text}
              </TugTooltip>
            )}
          </TugPopupListItem>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Jobs popover
// ---------------------------------------------------------------------------

/**
 * One-line job description — whitespace-collapsed; the CSS clips with
 * an ellipsis at whatever width the popup affords (no character
 * cap), and the full text surfaces in a tooltip (the task-description
 * precedent).
 */
function jobDescriptionText(description: string): string {
  const text = description.replace(/\s+/g, " ").trim();
  return text.length === 0 ? "(unnamed job)" : text;
}

/**
 * The committed-turn index that launched `job` — found via the turn
 * carrying the job's launching `tool_use`. `-1` while the launch turn is
 * still in flight (the `#a{turn}` affordance appears once the turn commits,
 * matching the popups' committed-rows-only numbering). The caller derives
 * both the `#a{turn}` address and the assistant launch-row from it.
 */
function jobTurnIndex(
  job: JobItem,
  transcript: ReadonlyArray<TurnEntry>,
): number {
  return transcript.findIndex((t) =>
    t.messages.some(
      (m) => m.kind === "tool_use" && m.toolUseId === job.toolUseId,
    ),
  );
}

/**
 * Live elapsed readout for a running job. A leaf component so the
 * shared 1Hz tick subscription mounts only while the popup is open
 * — the cell itself shows `N/M` (no clock) and its pulse is CSS
 * animation, so a closed popup pays no tick. This is the popovers
 * module's one external-state read; the tick is presentation
 * clockwork, not session state, so the module stays a function of its
 * session inputs.
 */
function JobElapsedValue({ startedAtMs }: { startedAtMs: number }): React.ReactElement {
  const now = useLiveTick();
  return <>{formatDurationMs(Math.max(0, now - startedAtMs))}</>;
}

/**
 * Format a wakeup's *requested* delay as a coarse, approximate label —
 * `"fires in ~1m"`. Read from the row's own scheduled interval
 * (`firesAtMs − startedAtMs`), NOT a live clock: the harness fires on
 * its own jittered, minute-boundary schedule we don't observe (a "1
 * minute" wakeup empirically landed at 1m 41s), so a ticking
 * per-second countdown would be false precision. No tick, no drift —
 * just the scheduled interval, rounded to a minute (or hour) with a
 * `~`. Pure and unit-testable.
 */
export function formatWakeSchedule(delayMs: number): string {
  const minutes = Math.max(1, Math.round(delayMs / 60_000));
  if (minutes < 60) return `fires in ~${minutes}m`;
  const hours = Math.max(1, Math.round(minutes / 60));
  return `fires in ~${hours}h`;
}

/**
 * Staleness badge for a wakeup row — derived, never stored. A wakeup
 * that completed more than the threshold past its target reads "fired
 * late" (the exact staleness session 7772e2d5 hit); one stopped while
 * still pending (reaper or respawn) reads "never fired". Crons and rows
 * with no `firesAtMs` get no badge. Returns `null` when no badge
 * applies.
 */
export function wakeBadgeText(job: JobItem): string | null {
  if (job.kind !== "wakeup") return null;
  if (job.status === "completed" && isWakeLate(job.firesAtMs, job.endedAtMs)) {
    return "fired late";
  }
  if (job.status === "stopped" && typeof job.firesAtMs === "number") {
    return "never fired";
  }
  return null;
}

/**
 * Whether a scheduled row's Cancel button does anything. Only a cron is
 * genuinely cancellable — the assistant `CronDelete`s it. A one-shot
 * `ScheduleWakeup` is harness-owned and fire-once, so its fire is
 * unavoidable regardless of whether it is a lone wakeup or part of a
 * `/loop` (the two are indistinguishable at the row level); its Cancel
 * is disabled. Pure, so the rule is unit-testable.
 */
export function scheduledCancelEnabled(job: JobItem): boolean {
  return job.status === "scheduled" && job.kind === "cron";
}

/** Muted meta-line separator dot. */
function JobMetaSep(): React.ReactElement {
  return (
    <span className="session-jobs-popover-meta-sep" aria-hidden>
      ·
    </span>
  );
}

/**
 * A running job's latest progress report, appended to its row's meta line.
 * A component rather than a hook in the row, because only running rows
 * read it and a hook cannot be conditional.
 */
function JobReportLine({
  store,
  toolUseId,
}: {
  store: ReportStore | undefined;
  toolUseId: string;
}): React.ReactElement | null {
  const progress = useReportFrom(store, toolUseId);
  if (progress?.text === undefined) return null;
  return (
    <>
      <JobMetaSep />
      <span
        className="session-jobs-popover-report"
        data-slot="session-jobs-popover-report"
      >
        {formatReportLine(progress)}
      </span>
    </>
  );
}

/** How long a report no call claimed stays on the placard. */
const LIVE_RUN_FRESH_MS = 120_000;

/**
 * The card's latest report that no call claimed — a run tugcast could not
 * tie to one block — while it is fresh. Freshness is read at render, so a
 * stale line is simply not drawn the next time the placard renders.
 *
 * It wears a faint "unattached" tag, so a report that missed its block reads
 * as a mis-attached one rather than a missing one; on a debug or test build
 * the tag's title says which attachment rule left it here ([F15]).
 */
function LiveRunLine({
  store,
}: {
  store: ReportStore | undefined;
}): React.ReactElement | null {
  const progress = useReportFrom(store, null);
  if (
    progress?.text === undefined ||
    progress.reportAtMs === undefined ||
    Date.now() - progress.reportAtMs >= LIVE_RUN_FRESH_MS
  ) {
    return null;
  }
  return (
    <div
      className="session-jobs-popover-live-run"
      data-slot="session-jobs-popover-live-run"
    >
      <span
        className="session-jobs-popover-unattached"
        data-slot="session-jobs-popover-unattached"
        title={
          import.meta.env.DEV || window.__tugTestMode === true
            ? progress.unattached
            : undefined
        }
      >
        unattached
      </span>
      <span data-slot="session-jobs-popover-live-run-line">
        {formatReportLine(progress)}
      </span>
    </div>
  );
}

/**
 * The session's dark calls: the long Bash calls that ran with no report,
 * newest first, each its command's head and its wall time. They are where a
 * `tugtool report` loop or a declared runner is due, shown here so the
 * adoption loop is the user's to see as well as the model's.
 */
function DarkCallRows({
  gaps,
}: {
  gaps: readonly SessionGap[];
}): React.ReactElement {
  return (
    <>
      {gaps.map((gap) => (
        <TugPopupListItem
          key={`${gap.endedAtMs}:${gap.head}`}
          data-slot="session-jobs-popover-dark-call"
        >
          <TugPopupListItemText
            primary={gap.head}
            description={`${formatDurationMs(gap.wallMs)} · no report`}
          />
        </TugPopupListItem>
      ))}
    </>
  );
}

/**
 * One row of the Jobs popup — a status dot beside a two-line text
 * block (description above a muted meta line: the launching turn's
 * clickable `#a{turn}` address, the job kind, and the elapsed time),
 * with a stop button on running rows in the item row's structural
 * action column (top-aligned to the first line by the popup-list
 * grid). The stop button wears the Z5 submit/stop treatment — the
 * bold `Square` glyph on a filled danger button — and is a
 * fire-and-forget control-style action: no popup-local state, no
 * optimistic flip; the row flips when the wire confirms. Finished
 * rows simply omit the button (the dot already tells the status; no
 * reserved gap).
 */
function JobRow({
  job,
  transcript,
  turnNumberBase,
  onScrollToRow,
  onStopJob,
  onCancelScheduledWork,
  onStopLoop,
  reports,
}: {
  job: JobItem;
  transcript: ReadonlyArray<TurnEntry>;
  turnNumberBase: number;
  onScrollToRow?: ScrollToRowHandler;
  onStopJob?: (jobId: string) => void;
  onCancelScheduledWork?: (jobId: string) => void;
  /**
   * Stop a wakeup-paced `/loop` — the scheduled `wakeup` row's action
   * (a real user message asking the assistant to end the loop with
   * `ScheduleWakeup {stop:true}`; `CodeSessionStore.stopLoop`). When
   * omitted, wakeup rows render no action (the historical shape).
   */
  onStopLoop?: (jobId: string) => void;
  /** The session's live run progress, for a running row's report. */
  reports?: ReportStore;
}): React.ReactElement {
  const description = jobDescriptionText(job.description);
  // The row shows the description's inline marks rendered; a label reads the
  // words the reader sees, not the backticks around them.
  const descriptionLabel = inlineMarkdownPlainText(description);
  // The job launched from an assistant turn's `tool_use`; link its
  // `#a{turn}` address (the assistant launch-row is the scroll target).
  const turnIndex = jobTurnIndex(job, transcript);
  const rowIndex =
    turnIndex === -1 ? -1 : assistantRowIndexForTurn(turnIndex, transcript);
  // Meta-line trailing value: live elapsed for running rows, a
  // schedule / recurring label for scheduled rows, frozen elapsed for
  // terminal ones.
  const elapsed =
    job.status === "running" ? (
      <JobElapsedValue startedAtMs={job.startedAtMs} />
    ) : job.status === "scheduled" ? (
      typeof job.firesAtMs === "number" ? (
        formatWakeSchedule(job.firesAtMs - job.startedAtMs)
      ) : (
        `recurring (${job.scheduleLabel ?? "cron"})`
      )
    ) : (
      formatDurationMs(
        Math.max(0, (job.endedAtMs ?? job.startedAtMs) - job.startedAtMs),
      )
    );
  const wakeBadge = wakeBadgeText(job);
  const meta = (
    <>
      {turnIndex >= 0 ? (
        <>
          <TurnNumberButton
            address={{
              speaker: "assistant",
              turn: turnNumberBase + turnIndex + 1,
            }}
            rowIndex={rowIndex}
            onScrollToRow={onScrollToRow}
          />
          <JobMetaSep />
        </>
      ) : null}
      <span className="session-jobs-popover-kind">{job.kind}</span>
      <JobMetaSep />
      <span className="session-jobs-popover-elapsed">{elapsed}</span>
      {job.progress?.lastToolName !== undefined ? (
        // A backgrounded agent's most recent tool, from its latest
        // `task_progress` tick — the running row's window into what
        // the agent is doing, not just that it is alive.
        <>
          <JobMetaSep />
          <span className="session-jobs-popover-progress">
            {job.progress.lastToolName}
          </span>
        </>
      ) : null}
      {job.status === "running" ? (
        <JobReportLine store={reports} toolUseId={job.toolUseId} />
      ) : null}
      {wakeBadge !== null ? (
        <TugBadge emphasis="tinted" role="danger" size="2xs">
          {wakeBadge}
        </TugBadge>
      ) : null}
    </>
  );
  const textBlock = (
    <TugPopupListItemText primary={<TugInlineMarkdown text={description} />} description={meta} />
  );
  const action =
    job.status === "running" && onStopJob !== undefined ? (
      <TugPushButton
        subtype="icon"
        icon={<Square size={12} strokeWidth={3} />}
        aria-label={`Stop background job: ${descriptionLabel}`}
        title="Stop this job"
        emphasis="filled"
        role="danger"
        size="2xs"
        onClick={() => onStopJob(job.jobId)}
      />
    ) : scheduledCancelEnabled(job) && onCancelScheduledWork !== undefined ? (
      // Only a cron gets a Cancel button — the assistant `CronDelete`s
      // it. A one-shot wakeup is harness-owned and fire-once, so there
      // is nothing to cancel; we show no button rather than a dead one.
      <TugPushButton
        subtype="icon"
        icon={<X size={12} strokeWidth={3} />}
        aria-label={`Cancel scheduled cron: ${descriptionLabel}`}
        title="Ask the assistant to cancel this cron"
        emphasis="outlined"
        role="action"
        size="2xs"
        onClick={() => onCancelScheduledWork(job.jobId)}
      />
    ) : job.status === "scheduled" &&
        job.kind === "wakeup" &&
        onStopLoop !== undefined ? (
      // A pending wakeup can't be cancelled (harness-owned, fire-once),
      // but a wakeup-paced LOOP can be stopped: the assistant is asked
      // to end the protocol (`ScheduleWakeup {stop:true}`) so no
      // further wakeups are scheduled.
      <TugPushButton
        subtype="icon"
        icon={<Square size={12} strokeWidth={3} />}
        aria-label={`Stop loop: ${descriptionLabel}`}
        title="Ask the assistant to stop this loop"
        emphasis="outlined"
        role="danger"
        size="2xs"
        onClick={() => onStopLoop(job.jobId)}
      />
    ) : undefined;
  return (
    <TugPopupListItem
      data-status={job.status}
      data-slot="session-jobs-popover-row"
      indicator={
        <TugProgressIndicator
          variant="pulsing-dot"
          size={12}
          state={jobRowState(job.status)}
          aria-label={`${job.kind} job ${job.status}`}
        />
      }
      trailing={action}
    >
      {job.description.trim().length > 0 ? (
        <TugTooltip content={<TugInlineMarkdown text={job.description} />} side="top" align="start">
          {textBlock}
        </TugTooltip>
      ) : (
        textBlock
      )}
    </TugPopupListItem>
  );
}

/**
 * `JOBS` popup — opened from the `JOBS` cell in the status row. The
 * session's background work: the `/goal`, running jobs, scheduled
 * wakeups/crons/routines, and finished rows, in Goal / Running /
 * Scheduled / Finished groups that render only when non-empty. Every
 * management action lives here — stop job, cancel cron, stop a
 * wakeup-paced loop, clear the goal, clear finished rows.
 *
 * The checklist appears nowhere in this one: a checklist is turn-scoped
 * plan-following, while everything here is session-lifetime background
 * machinery.
 *
 * The footer's CLEAR wipes terminal rows only — running and scheduled
 * rows always survive — and is disabled while nothing is clearable.
 * Its name is bare because its scope is unambiguous: everything this
 * popup shows is a job.
 *
 * An empty surface renders the standard popup empty message.
 */
export function JobsPopoverContent({
  goal,
  canClearGoal,
  onClearGoal,
  jobs,
  transcript,
  turnNumberBase = 0,
  onScrollToRow,
  onStopJob,
  onCancelScheduledWork,
  onStopLoop,
  onClearJobs,
  onClearDarkCalls,
  reports,
  darkCalls,
}: {
  goal: GoalState | null;
  /** Clear is gated to idle (a live goal run is stopped via interrupt). */
  canClearGoal?: boolean;
  onClearGoal?: () => void;
  jobs: readonly JobItem[];
  /** Committed turns — resolves each job's `#a{turn}` launch-row link. */
  transcript: ReadonlyArray<TurnEntry>;
  /** `firstLoadedTurnIndex` of the loaded window, so each job's address
   *  matches the transcript's paged numbering. Defaults to `0`. */
  turnNumberBase?: number;
  onScrollToRow?: ScrollToRowHandler;
  onStopJob?: (jobId: string) => void;
  onCancelScheduledWork?: (jobId: string) => void;
  onStopLoop?: (jobId: string) => void;
  onClearJobs?: () => void;
  /** Hide the dark calls shown; Clear does this beside clearing finished jobs. */
  onClearDarkCalls?: () => void;
  /**
   * The session's live run progress: each running job's latest report, and
   * the card's report no call claimed. Optional — a surface without one
   * shows neither.
   */
  reports?: ReportStore;
  /** The session's dark calls from the gaps record, newest first. */
  darkCalls?: readonly SessionGap[];
}): React.ReactElement {
  const hasGoal = goal !== null;
  const hasJobs = jobs.length > 0;
  const hasDark = darkCalls !== undefined && darkCalls.length > 0;
  const liveRun = <LiveRunLine store={reports} />;
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  // Row order is goal, running, scheduled, finished, and jobs append within
  // each group. So a surface with anything live on it already opens on its
  // newest reading at row zero, and one that is nothing but finished rows
  // keeps that reading at the very bottom. Hooks run before the empty return.
  const liveCount =
    (hasGoal ? 1 : 0) +
    jobs.filter((j) => !isTerminalJobStatus(j.status)).length;
  useRevealRow(
    scrollerRef,
    liveCount > 0 ? 0 : (hasGoal ? 1 : 0) + jobs.length - 1,
  );
  if (!hasGoal && !hasJobs && !hasDark) {
    return (
      <TugPopupListFrame variant="item" layout="fill">
        {liveRun}
        <TugPopupListEmpty form="word">None</TugPopupListEmpty>
      </TugPopupListFrame>
    );
  }
  const counts = countJobs(jobs);
  const canClearJobs = counts.finished > 0 && onClearJobs !== undefined;
  const canClearDark = hasDark && onClearDarkCalls !== undefined;
  const clearAll = (): void => {
    if (canClearJobs) onClearJobs?.();
    if (canClearDark) onClearDarkCalls?.();
  };
  const renderRow = (job: JobItem): React.ReactElement => (
    <JobRow
      key={`${job.jobId}:${job.toolUseId}`}
      job={job}
      transcript={transcript}
      turnNumberBase={turnNumberBase}
      onScrollToRow={onScrollToRow}
      onStopJob={onStopJob}
      onCancelScheduledWork={onCancelScheduledWork}
      onStopLoop={onStopLoop}
      reports={reports}
    />
  );
  const group = (
    label: string,
    rows: React.ReactNode,
    empty: boolean,
  ): React.ReactElement | null =>
    empty ? null : <TugPopupListGroup label={label}>{rows}</TugPopupListGroup>;

  const goalRow =
    goal === null ? null : (
      <TugPopupListItem
        data-status={goal.status}
        data-slot="session-jobs-popover-goal-row"
        indicator={
          <TugProgressIndicator
            variant="pulsing-dot"
            size={12}
            state={goalRowState(goal)}
            aria-label={`goal ${goal.status}`}
          />
        }
        trailing={
          goalIsActive(goal) && onClearGoal !== undefined ? (
            <TugPushButton
              subtype="icon"
              icon={<X size={12} strokeWidth={3} />}
              aria-label="Clear the active goal"
              title={
                canClearGoal === false
                  ? "Stop the running turn first, then clear the goal"
                  : "Clear the goal (/goal clear)"
              }
              emphasis="outlined"
              role="danger"
              size="2xs"
              disabled={canClearGoal === false}
              onClick={onClearGoal}
            />
          ) : undefined
        }
      >
        <TugPopupListItemText
          primary={<TugInlineMarkdown text={goal.condition} />}
          description={
            goal.latestReason !== null ? (
              <span className="session-work-popover-goal-reason">
                {`${goal.turnsEvaluated} evaluated · ${goal.latestReason}`}
              </span>
            ) : (
              <span className="session-work-popover-goal-reason">{goal.status}</span>
            )
          }
        />
      </TugPopupListItem>
    );

  return (
    <TugPopupListFrame
      variant="item"
      layout="fill"
      footer={
        <TugPopupListFooter summary={composeJobsCellSummary(counts, goal)}>
          <PopupCopyButton
            aria-label="Copy the jobs list"
            getText={() => composeJobsCopyText(jobs)}
          />
          <TugPushButton
            emphasis="outlined"
            role="action"
            size="2xs"
            aria-label="Clear finished jobs and dark calls"
            title="Clear finished jobs and dark calls (running and scheduled rows are kept)"
            disabled={!canClearJobs && !canClearDark}
            onClick={clearAll}
          >
            Clear
          </TugPushButton>
        </TugPopupListFooter>
      }
    >
      <TugPopupListScroller
        ref={scrollerRef}
        data-slot="session-jobs-popover-body"
      >
        {liveRun}
        {group("Goal", goalRow, goalRow === null)}
        {group(
          "Running",
          jobs.filter((j) => j.status === "running").map(renderRow),
          counts.running === 0,
        )}
        {group(
          "Scheduled",
          jobs.filter((j) => j.status === "scheduled").map(renderRow),
          counts.scheduled === 0,
        )}
        {group(
          "Finished",
          jobs.filter((j) => isTerminalJobStatus(j.status)).map(renderRow),
          counts.finished === 0,
        )}
        {group(
          "Dark calls",
          <DarkCallRows gaps={darkCalls ?? []} />,
          !hasDark,
        )}
      </TugPopupListScroller>
    </TugPopupListFrame>
  );
}

// ---------------------------------------------------------------------------
// Arc popover
// ---------------------------------------------------------------------------

/**
 * The ARC placard's head: the Arcs card's row block, at the row's own sizes —
 * line one the arc atom, the hairline and the bound worker's atom, line two the
 * track, the phase glyph, the word and the fraction. The placard and the
 * sidebar row read one arc in one grammar. The masthead's title line stood
 * here for a while (dot, `session^arc`, compact mark) and read as a caption
 * rather than as the arc; the user put the block back.
 */
function ArcPopoverHead({ fact }: { fact: ArcSessionFact }): React.ReactElement {
  return (
    <div className="session-arc-popover-head" data-slot="session-arc-popover-head">
      <ArcLifecycleBlock
        name={fact.name}
        worker={fact.boundSession.length > 0 ? fact.boundSession : null}
        model={fact.track}
        stepTitle={fact.stepTitle}
      />
    </div>
  );
}

/**
 * `ARC` popup — opened from the status row's fourth cell while the session is
 * driving an arc.
 *
 * The cockpit detail for one arc, in the vocabulary the Arcs card and the Changes
 * shade already speak: a head that is the Arcs card's row block — the arc
 * atom, the hairline and the worker atom, over the track and its reading —
 * then **the plan's ledger**, the arc's own step list, which is where a reader
 * reads step titles. Composed, not restated: the head is the same component
 * the sidebar row renders, so the two readings of one arc cannot disagree.
 *
 * The list is the ledger and not the [D100] task list, which is what it used to
 * be. A run creates one task per step, so the two coincide when everything goes
 * right and diverge the moment anything does not: tasks are session-scoped and
 * append-only, so a second arc in one session inherits the first's checklist;
 * an arc resumed in a fresh session has no tasks at all while its ledger is
 * half walked; fix rounds make tasks that are not steps. The fraction above the
 * list is counted against the ledger, so the list has to be the ledger or the
 * two halves of one popup describe two different runs.
 *
 * An arc driving no plan has no ledger, and there the task list is the only
 * checklist there is — so that is exactly, and only, when it is shown.
 *
 * With neither, the placard stops at the head. It used to say `None`, the
 * word this file's other empty lists earn — but those are lists that could
 * only be empty, and this one sits under a track, a phase glyph and a word
 * that have just said what the arc is doing. `None` answered a question the
 * reader had not asked and denied the reading directly above it.
 *
 * The footer is the arc's verb row ([B01]) — the same set, order and form the
 * Arcs card and the Changes shade wear: the arc's next step, then Changes,
 * the exit to the room where every other decision about it lives, then
 * Unbind, Replay and Discard. This is the card holding the arc, so it is the
 * one surface from which stopping it is a local act rather than a search
 * ([D178]); Start never appears here, because the placard exists only for the
 * arc the card is already bound to. The verbs are derived by the host's
 * {@link useArcPopoverVerbs}, which also owns Discard's confirm.
 *
 * A host that already draws the arc's identity and its track, and places the
 * verb row itself, asks for `parts="ledger"`: the re-audit and the list
 * alone, laid flush, with no head and no footer. The cycle shade does, under
 * the arc line of the arc its session runs, with {@link ArcPopoverVerbs} in
 * the line's foot.
 */
export function ArcPopoverContent({
  fact,
  tasks,
  idle,
  verbs,
  onVerb,
  verbLabels = "shown",
  verbSize = "2xs",
  layout = "popup",
  parts = "whole",
}: {
  fact: ArcSessionFact;
  tasks: TaskListState["tasks"];
  idle: boolean;
  /** The arc's verbs, from {@link useArcPopoverVerbs}. */
  verbs: ArcVerbSet;
  /** Perform a verb, from {@link useArcPopoverVerbs}. */
  onVerb: (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null) => void;
  /** How the verb row words its verbs; the row's own `labels`. */
  verbLabels?: "shown" | "on-hover" | "lead-only";
  /** The verb row's size. The shade asks for more than the popup's dense default. */
  verbSize?: "2xs" | "xs" | "sm";
  /** The frame's layout: `inline` where it is set into a surface that scrolls, as the cycle shade's entry is. */
  layout?: "popup" | "inline";
  /** `ledger`: the re-audit and the list alone, flush, for a host that draws the head and places the verbs. */
  parts?: "whole" | "ledger";
}): React.ReactElement {
  // Everything this placard draws comes off the fact already derived, by the
  // builder the arc's own shape calls for. There is no wire entry to reach
  // through and no second derivation to disagree with the Arcs card's row.
  const steps = fact.steps;
  const model = fact.track;
  // The engine's re-audit, while it holds or waits on the arc: the same model
  // the transcript block draws from the wire, so the two faces say one thing.
  const reaudit = reauditViewFromWire(fact.restamp, fact.name, fact.branch?.base ?? "");
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  // The list below is the ledger when there is one and the task list when
  // there is not, so the row to reveal is read off whichever is rendered.
  useRevealRow(
    scrollerRef,
    newestRowIndex(
      steps.length > 0
        ? steps.map((s) => s.status)
        : tasks.map((t) => t.status),
    ),
  );
  const reauditBlock =
    reaudit !== null ? (
      <div
        className="session-arc-popover-reaudit"
        data-slot="session-arc-popover-reaudit"
        data-state={reaudit.state}
      >
        <p className="session-arc-popover-reaudit-headline">
          {reaudit.statusWord} · {reaudit.headline}
        </p>
        {reaudit.phaseLine !== null ? (
          <p className="session-arc-popover-reaudit-phase">{reaudit.phaseLine}</p>
        ) : null}
        <ReauditRows surfaces={reaudit.surfaces} />
      </div>
    ) : null;
  const list =
    steps.length > 0 ? (
      <ArcStepItems steps={steps} live={model.live} />
    ) : tasks.length > 0 ? (
      <TaskListItems tasks={tasks} idle={idle} />
    ) : null;
  if (parts === "ledger") {
    return (
      // No placard class: the list is set as any other arc's steps are on the
      // host that asked for it.
      <TugPopupListFrame variant="item" layout="flush">
        {/* The rows' own box: the step under way is revealed in the host's scroller from it. */}
        <div ref={scrollerRef} data-slot="session-arc-ledger">
          {reauditBlock}
          {list}
        </div>
      </TugPopupListFrame>
    );
  }
  return (
    <TugPopupListFrame
      variant="item"
      className="session-arc-popover"
      bodyFont="sans"
      layout={layout}
      footer={
        // No summary word: the lifecycle block at the top of this placard
        // already says the phase, and the git stage under it was the same
        // reading spelled as a gerund.
        <TugPopupListFooter>
          <span className="session-arc-popover-verbs">
            <ArcVerbRow
              arc={fact.name}
              verbs={verbs}
              // A refusal speaks on this card's own bulletin.
              voice={fact.boundSession}
              onVerb={onVerb}
              labels={verbLabels}
              size={verbSize}
            />
          </span>
        </TugPopupListFooter>
      }
    >
      <TugPopupListScroller
        ref={scrollerRef}
        data-slot="session-arc-popover-body"
      >
        {/* The placard's heading is the Arcs card's row block: arc, rule,
            worker over the track. The steps below are the plan's rows; this
            is the arc. */}
        <ArcPopoverHead fact={fact} />
        {reauditBlock}
        {list}
      </TugPopupListScroller>
    </TugPopupListFrame>
  );
}

/**
 * Whether an arc's live ledger has anything to draw: a re-audit in hand, its
 * plan's steps, or its session's tasks. A host that asks for the ledger alone
 * reads this first, so an arc with none of them says where it stands instead.
 */
export function arcPopoverHasLedger(fact: ArcSessionFact, tasks: TaskListState["tasks"]): boolean {
  return (
    fact.steps.length > 0 ||
    tasks.length > 0 ||
    reauditViewFromWire(fact.restamp, fact.name, fact.branch?.base ?? "") !== null
  );
}

/**
 * The arc's verb row as the `ARC` popup's footer draws it, for a host that
 * places it itself: the same set, order and voice.
 */
export function ArcPopoverVerbs({
  fact,
  verbs,
  onVerb,
  labels = "shown",
  size = "2xs",
  leadAt = "start",
}: {
  fact: ArcSessionFact;
  verbs: ArcVerbSet;
  onVerb: (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null) => void;
  labels?: "shown" | "on-hover" | "lead-only";
  size?: "2xs" | "xs" | "sm";
  /** Where the next step stands: first, as the popup's footer has it, or last, as the cycle shade's foot has it. */
  leadAt?: "start" | "end";
}): React.ReactElement {
  return (
    <span className="session-arc-popover-verbs" data-slot="session-arc-popover-verbs">
      {/* A refusal speaks on this card's own bulletin. */}
      <ArcVerbRow
        arc={fact.name}
        verbs={verbs}
        voice={fact.boundSession}
        onVerb={onVerb}
        labels={labels}
        size={size}
        leadAt={leadAt}
      />
    </span>
  );
}

/**
 * The `ARC` popup's verbs, derived for the card hosting it — and the confirm
 * its Discard arms.
 *
 * The confirm lives here, in the host, rather than in the content. A confirm
 * portals outside every panel, so one mounted inside a surface that a press
 * elsewhere closes would be torn down by the very press that answers it.
 * Hosted beside the content and anchored to an element the host names, which
 * has to outlive that press — the arc shade's Arc card, which stays mounted
 * while the shade is lowered — the confirm survives the surface closing
 * under it.
 *
 * The reach is this card's: it is the one holding the arc, so the binding
 * verb reads Unbind and Discard is this card's to perform ([B09]). Discard and
 * Replay fold the same gates the Changes shade's lane does — a round trip
 * already in flight, and for Discard a turn still running.
 */
export function useArcPopoverVerbs({
  fact,
  idle,
  cardKey,
  onShowInChanges,
  anchor,
}: {
  /** The arc this card holds, or null when it holds none. */
  fact: ArcSessionFact | null;
  /** Whether this card's session is between turns. */
  idle: boolean;
  /** A key unique to the hosting card — the verb stores' round-trip slot. */
  cardKey: string;
  /** Reveal this card's Changes shade. */
  onShowInChanges: () => void;
  /** The element Discard's confirm hangs off. */
  anchor: React.RefObject<HTMLElement | null>;
}): {
  verbs: ArcVerbSet | null;
  onVerb: (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null) => void;
  confirm: React.ReactNode;
} {
  const verbKey = `arc-popover:${cardKey}`;
  const discardVerb = useChangesetDiscard(verbKey);
  const deleteVerb = useChangesetDeleteDocuments(verbKey);
  const replayVerb = useChangesetReplay(verbKey);
  // The bound card's join round trip — this card's, since it holds the arc.
  const joinVerb = useChangesetJoin(sessionEntryKey(fact?.boundSession ?? ""));
  // The arc's own feed entry, for what the join gate reads that the fact does
  // not carry: the draft's words, the join state, and whether a holder works.
  const snapshot = useChangesetAll();
  const entry =
    fact === null
      ? undefined
      : snapshot.projects
          .flatMap((project) => project.changesets)
          .find(
            (candidate) =>
              candidate.kind === "arc" && candidate.owner_id === fact.ownerId,
          );
  const arcEntry = entry?.kind === "arc" ? entry : null;
  const draft = arcEntry?.draft?.message ?? null;
  const { ask, confirmPopover } = useTugConfirm({ side: "top" });

  if (fact === null) {
    return { verbs: null, onVerb: () => {}, confirm: null };
  }

  const discardRefusal =
    discardVerb.phase === "pending" || deleteVerb.phase === "pending"
      ? "A discard is in flight"
      : idle
        ? null
        : "Wait for the turn to finish";
  const verbs = arcVerbs({
    surface: "popover",
    arc: fact.name,
    projectDir: fact.projectDir,
    run: fact.arc,
    documents: fact.documents,
    boundSession: fact.boundSession,
    // This card is the bound card, and it is open: it is hosting the popup.
    boundCardOpen: true,
    stage: fact.stage ?? undefined,
    restamp: arcEntry?.restamp ?? null,
    draft,
    joinGate: {
      state: arcEntry?.join ?? null,
      holderBusy: arcEntry?.holders_busy === true,
      turnInProgress: !idle,
      pending: joinVerb.phase === "pending",
    },
    branch: fact.branch,
    followed: null,
    reach: {
      binding: { bound: true, refusal: null },
      replay: {
        refusal: replayVerb.phase === "pending" ? "A replay is in flight" : null,
      },
      discard: { refusal: discardRefusal },
    },
  });

  const onVerb = (kind: ArcSurfaceVerbKind): void => {
    switch (kind) {
      case "changes":
        onShowInChanges();
        return;
      case "unbind":
        // Unbinding names no arc: the frame carries the holding session.
        getConnection()?.sendControlFrame("unbind_arc", {
          tug_session_id: fact.boundSession,
        });
        return;
      case "replay":
        replayVerb.replay(fact.workspaceKey, fact.name, fact.boundSession);
        return;
      case "discard": {
        const discardAnchor = anchor.current;
        if (discardAnchor === null) return;
        const sentence = discardConfirm(fact.branch === null);
        void ask(
          {
            message: sentence.message,
            confirmLabel: sentence.confirmLabel,
            // Default focus on Cancel, so a reflexive Return destroys nothing.
            confirm: { role: "danger" },
          },
          { anchor: discardAnchor },
        ).then((ok) => {
          if (!ok) return;
          if (fact.branch === null) {
            deleteVerb.deleteDocuments(fact.workspaceKey, fact.name, fact.boundSession);
          } else {
            discardVerb.discard(fact.workspaceKey, fact.name, fact.boundSession);
          }
        });
        return;
      }
      case "join":
        // Offered unrefused only with a draft to land ([B05]); the guard
        // restates that for the type.
        if (draft === null) return;
        pressArcJoin({
          workspaceKey: fact.workspaceKey,
          arc: fact.name,
          boundSession: fact.boundSession,
          message: draft,
        });
        return;
      default:
        return;
    }
  };

  return { verbs, onVerb, confirm: confirmPopover };
}
