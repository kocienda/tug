/**
 * session-card-transcript.tsx — multi-turn transcript host for the Dev
 * card top pane.
 *
 * Mounts a `TugListView` against a `SessionTranscriptDataSource` and
 * registers two cell renderers, one per row kind:
 *
 *   - `user` — `TugTranscriptEntry participant="user"` whose body is a
 *     `AtomMarkdownBody`. The submitted prompt renders as markdown
 *     (static `TugMarkdownBlock`), so the transcript shows bold / lists
 *     / code / headings exactly as the assistant body and the Claude
 *     Code TUI do, and the prompt's inline atom chips (`@`-mentions,
 *     file / command refs, pasted-image chips) are grafted back into
 *     that rendered markdown at their original `U+FFFC` positions via
 *     the same `TugAtomChip` every other surface uses. The prompt
 *     *editor* stays plain text — this is the display surface only.
 *   - `assistant` — `TugTranscriptEntry participant="assistant"` rendered by a
 *     single `AssistantTurnCell` component for the assistant row's entire
 *     life (both in-flight and committed). `TugMarkdownBlock` (and
 *     siblings `SessionThinkingBlock` / `TranscriptToolCalls`) stay in
 *     streaming mode forever, observing per-turn PropertyStore paths
 *     derived from `row.turnKey`: `turn.${turnKey}.assistant` /
 *     `.thinking` / `.tools`. After `turn_complete` those paths
 *     retain their final values (no other turn writes to them), so
 *     the same streaming subscription keeps surfacing the right
 *     content without any prop change or remount.
 *
 * **One kind per row identity, one renderer per kind** ([L26]).
 * Earlier revisions split the assistant row into `code-streaming` /
 * `code-committed` kinds with two separate `cellRenderers` entries.
 * At `turn_complete` React swapped component types — the cell
 * wrapper unmounted, `TugMarkdownBlock` died with it, the
 * scrollport's `scrollHeight` collapsed below `clientHeight` for a
 * frame, and the browser silently clamped `scrollTop` to 0. The
 * user saw this as the transcript jumping to the top right when the
 * assistant's reply was committed. The single-kind data source
 * (see {@link SessionTranscriptCellKind}) makes the `cellRenderers`
 * map structurally hold only one entry for the assistant row, so
 * the L26 violation that produced that bug cannot recur.
 *
 * Identifier resolution: the `assistant` row's identifier is the active
 * model name from `SessionMetadataStore` (e.g. `"claude-3.7-sonnet"`),
 * falling back to `"Code"` when the metadata store has no model field
 * set yet (cold-start, replay-only fixtures, etc.).
 *
 * Persistence axis: the inner `TugListView` mounts with
 * `componentStatePreservationKey="session-card-transcript"` so the [A9] state-preservation
 * protocol picks the right slot in `bag.regionScroll[]`. The key is
 * unique within the Session card's subtree per [L23] / [#public-api].
 * Its measured row heights persist beside it, under the derived key
 * `"session-card-transcript-heights"` in `bag.components`, so a reopened
 * or relaunched transcript windows against real heights.
 *
 * Token sovereignty: the list's knobs are set on the class the transcript
 * passes it, `.session-card-transcript-list`, in `session-card.css` per
 * [D12]; never on an ancestor, where every nested list would inherit them.
 * The primitive's token surface stays untouched.
 *
 * Tuglaws:
 *  - [L02] `AssistantTurnCell` reads `pendingApproval` / `pendingQuestion`
 *    via `useSyncExternalStore`; the host reads its lifecycle `state`
 *    via `useLifecycleState`.
 *  - [L06] the [DT10] transcript-replay paint gate suppresses the
 *    host's visible render across the JSONL replay window via the
 *    list's `concealed` prop (mirrored as `data-replaying` on the host
 *    root) — the subtree is never unmounted, only painted dark.
 *  - [L22] `TugMarkdownBlock` observes the `PropertyStore` directly
 *    and writes the DOM imperatively per delta.
 *  - [L23] preserves scroll position across what was previously a
 *    teardown event (the in-flight → committed transition).
 *  - [L26] stable React-reconciliation identity (key + component
 *    type + renderer reference) across that same transition is the
 *    upstream invariant L23 rides on here; the [DT10] gate likewise
 *    keeps the host's DOM container mounted across the replay window.
 */
 
import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { PendingArcQuestionContext } from "@/lib/arc-pending-question";
import { relayFiguresAtRest } from "@/lib/chart/chart-at-rest";
import { noteFigureWidth, watchFigureWidth } from "@/lib/figure-width";
import {
  AlarmClock,
  Milestone,
  Bell,
  CircleDashed,
  ClipboardCheck,
  ClipboardList,
  Cog,
  FolderInput,
  Search,
  X,
} from "lucide-react";
import {
  useSessionModelName,
  useAnnotationContext,
  useCardWorkspaceKey,
  formatTranscriptTimestamp,
  useTranscriptCellMenu,
  type CopyMarkdownResolver,
  type CopyPlainResolver,
} from "./transcript-host-helpers";
import {
  TugListView,
  type TugListViewCellProps,
  type TugListViewCellRenderer,
  type TugListViewDelegate,
  type TugListRenderedRange,
  type TugListRevealOutcome,
  type TugListViewHandle,
} from "@/components/tugways/tug-list-view";
import { useCardDeck } from "@/card-deck-context";
import {
  SessionThinkingBlock,
  thinkingCollapseKey,
} from "@/components/tugways/chrome/session-thinking-block";
import { SessionZ1B } from "@/components/tugways/cards/session-card-z1b";
import { copyAtomTextFrom, formatAtomTextForCopy } from "@/lib/atom-text";
import { AtomMarkdownBody } from "@/components/tugways/cards/atom-markdown-body";
import { SessionWheelTurn } from "@/components/tugways/cards/session-wheel-turn";
import { readWheelRow } from "@/lib/wheel-turn";
import { SessionContextAttachments } from "@/components/tugways/cards/session-context-attachments";
import { splitLeadingContext } from "@/lib/pending-context-store";
import { labFlags } from "@/lib/lab-flags";
import { AttachmentPreview } from "@/components/tugways/cards/attachment-preview";
import {
  TranscriptPreviewsContext,
  transcriptPreviewSource,
} from "@/components/tugways/cards/transcript-previews";
import { registerPreviewWalk } from "@/components/tugways/cards/open-app-preview";
import type { AtomSegment } from "@/lib/tug-atom-img";
import { formatModelLabel } from "@/lib/model-label";
import { SessionZ1C } from "@/components/tugways/cards/session-card-z1c";
import { dispatchToolCallState, isTugCorrectedCall, toolCallPhase } from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import { dispatch as dispatchRenderInput } from "@/components/tugways/cards/session-assistant-kind-dispatch";
// Side-effect import: runs the tool-block registration loop so every
// bespoke wrapper is in the registry before the first resolveToolBlock.
import "@/components/tugways/cards/session-assistant-renderer-registrations";
import {
  classifyRunBody,
  EMPTY_RUN_PLACEHOLDER,
} from "@/components/tugways/cards/session-transcript-run-body";
import { groupTaskMarkerRuns } from "@/components/tugways/cards/session-transcript-task-runs";
import { TaskInlineRunBlock } from "@/components/tugways/cards/blocks/task-inline-tool-block";
import {
  ToolBlockExpansionContext,
  ToolBlockHistoryCollapse,
  ToolUseIdContext,
  ToolCallMetaProvider,
} from "@/components/tugways/blocks/collapse-context";
import { revealInOutputBox } from "@/components/tugways/blocks/output-box";
import { ReportContext } from "@/components/tugways/blocks/report-context";
import { collapseDefaultForMessage } from "@/components/tugways/cards/blocks/tool-collapse-defaults";
import {
  ToolBlockExpansionState,
  type PersistedExpansionState,
} from "@/components/tugways/blocks/expansion-state";
import type { FindSession } from "@/lib/find-session";
import { TranscriptFindEngine } from "@/lib/transcript-find-engine";
import type { RowSegment, SegmentedFindMatch } from "@/lib/transcript-search";
import { buildTranscriptSearchSegments } from "./transcript-search-index";
import { describeCommandsStore } from "@/lib/describe-commands-store";
import { useShownSummaries } from "@/lib/summarize-work-store";
import { transcriptViewStore } from "@/lib/transcript-view-store";
import {
  TranscriptRowMember,
  useWorkedPartAttributes,
  WorkedPart,
} from "@/components/tugways/blocks/transcript-row-context";
import { turnChecks } from "@/lib/transcript-rows/checks";
import { MadeGoodContext } from "@/components/tugways/blocks/made-good-mark";
import { useRedsMadeGood } from "./reds-made-good";
import { TranscriptRecordsLine } from "./transcript-records-line";
import { TranscriptRowHead } from "./transcript-row-head";
import { groupsCalls, isCompactAcknowledgement, neverPaints, turnRows } from "./transcript-turn-rows";
import { TranscriptTurnStrip } from "./transcript-turn-strip";
import { workedRow } from "./transcript-worked";
import { SessionHeadFigure } from "./session-head-figure";
import { TranscriptTurnTime } from "./transcript-turn-time";
import { TranscriptWorkedHead } from "./transcript-worked-head";
import { TranscriptFindHighlighter } from "@/components/tugways/transcript-find-highlighter";
import {
  findTrace,
  inferFindGesture,
  type FindAddress,
  type FindGestureSnapshot,
} from "@/lib/find-trace";
import {
  FindTargetRegistry,
  FindTargetRegistryContext,
} from "@/components/tugways/find-target-registry";
import "@/components/tugways/transcript-find.css";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
import {
  toolCallToMarkdown,
  turnEntryToMarkdown,
} from "@/lib/turn-entry-markdown";
import { selectionToTranscriptPlainSubstrate, selectionToTranscriptSubstrate } from "@/lib/markdown/serialize-selection";
import type { AnnotationContext } from "@/lib/annotator/types";
import { AnnotationScope } from "@/components/tugways/annotation-scope";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { useSessionPromptInsertTarget } from "@/components/tugways/cards/use-prompt-insert-target";
import { attachSelectionExtension } from "@/components/tugways/selection-extension";
import { TugJumpToBottomButton } from "@/components/tugways/tug-jump-to-bottom-button";
import { ShareEdgeCounts } from "@/components/tugways/cards/share-edge-counts";
import {
  SessionTranscriptTopRow,
  SessionLoadOverlay,
} from "@/components/tugways/cards/session-load-control-bar";
import {
  COLD_REVEAL_SETTLE_BOUND_MS,
  deriveColdRestoreActive,
} from "@/lib/session-card-restore-gate";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { useAnnotationPortals } from "@/components/tugways/cards/annotation-portals";
import { RunOfferShellContext, useRunOffers } from "./use-run-offers";
import { useArcStatements } from "./use-arc-statements";
import { usePromptOffers } from "./use-prompt-offers";
import { TugQuietLine } from "@/components/tugways/tug-quiet-line";
import { SessionCompactionEntry } from "@/components/tugways/cards/session-compaction-entry";
import {
  SessionUsageLimitNotice,
  isUsageLimitError,
} from "@/components/tugways/cards/session-usage-limit-notice";
import { SessionBoundary } from "@/components/tugways/cards/session-boundary";
import {
  RELOCATION_BOUNDARY_EVENT,
  STAGE_BOUNDARY_EVENT,
  stageBoundaryParts,
  type StageBoundaryFacts,
} from "@/lib/code-session-store/stages";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import {
  SharePictureContext,
  ShareTurnsContext,
  shareEntryKeyForRow,
  useShareFromHereEntries,
  useShareTurnMark,
  type ShareTurnsContextValue,
} from "@/components/tugways/cards/share-turn-mark";
import type { ShareTurnsStore } from "@/lib/share-turns-store";
import {
  resolveCommandAttribution,
  resolveCommandBlock,
  resolveCommandPresentation,
} from "./session-command-block-registry";
// Side-effect imports: each bespoke receipt renderer joins the command-block
// registry before the first resolve ([P08], and [P06] for the arc lane's
// landings). Nothing is named here on purpose — a row's attribution comes from
// the same registration its renderer does, so the header and the block cannot
// disagree about what a command is.
import "./session-commit-receipt-block";
import "./session-push-receipt-block";
import "./session-join-receipt-block";
import "./session-arc-receipt-block";
import "./session-reaudit-block";
import { ArcNoteLine } from "./session-arc-note-block";
import "./session-notice-block";
import { SessionNoticeLine } from "./session-notice-line";
import { BaseMotionReceiptBlock } from "./base-motion-receipt-block";
import { composeShellShareText } from "./shell-exchange-view";
import { RefsResultBlock } from "./refs-result-block";
import { composeRefsShareText, refsShareLabel } from "./refs-result-view";
import type { ShellSessionStore } from "@/lib/shell-session-store";
import type { RefsSessionStore } from "@/lib/refs-session-store";
import { PendingContextStore } from "@/lib/pending-context-store";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPressable } from "@/components/tugways/tug-pressable";
import type { CodeSessionStore, Message } from "@/lib/code-session-store";
import { isQuestionCall } from "@/lib/code-session-store/types";
import { logSessionLifecycle } from "@/lib/session-lifecycle-log";
import { openPathInOS } from "@/lib/os-open";
import {
  snapshotRowParseCounters,
  type RowParseCountersSnapshot,
} from "@/lib/markdown/parse-counters";
import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";
import { useLifecycleState } from "@/lib/code-session-store/hooks/use-lifecycle-state";
import type { SessionMetadataStore } from "@/lib/session-metadata-store";
import type { TranscriptSettingsStore } from "@/lib/transcript-settings-store";
import {
  SessionTranscriptDataSource,
  transcriptCellPropsEqual,
  turnNumberAt,
  useSessionTranscriptDataSource,
  type SessionRowDescriptor,
  type SessionTranscriptCellKind,
} from "@/lib/session-transcript-data-source";
import { STILL_ANCHOR_ATTR } from "@/lib/fold-crossing";
import type { PropertyStore } from "@/lib/property-store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The true session turn number of the turn at window-relative index
 * `localTurnIndex` — {@link turnNumberAt} over the store's snapshot, so a
 * row is addressed by its session turn rather than its position within the
 * loaded slice. Enters React via `useSyncExternalStore` ([L02]); updates
 * (e.g. after a prepend shifts the window) re-number every visible row.
 *
 * Under a {@link ShareTurnNumberContext} the turn's number in the card it was
 * shared from wins: a share page holds only the picked turns, so counting its
 * own snapshot would renumber a pick of #3 and #9 as #1 and #2.
 */
function useTurnNumber(
  codeSessionStore: CodeSessionStore,
  localTurnIndex: number,
  turnKey: string | undefined,
): number {
  const shared = useContext(ShareTurnNumberContext);
  const counted = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () => turnNumberAt(codeSessionStore.getSnapshot(), localTurnIndex),
      [codeSessionStore, localTurnIndex],
    ),
  );
  return (turnKey !== undefined ? shared?.get(turnKey) : undefined) ?? counted;
}

/**
 * Each shared turn's number in the card it came from, by `turnKey`. Provided
 * once at the share page's root ([L02]: a constant for the page's life);
 * absent everywhere else, where a row counts its own place.
 */
export const ShareTurnNumberContext = createContext<ReadonlyMap<string, number> | null>(null);

/**
 * Each shared turn's footer token figures in the card it came from, by
 * `turnKey`. Provided once at the share page's root ([L02]: a constant for
 * the page's life); absent everywhere else. A share page holds only the
 * picked turns, so the per-turn delta its own snapshot walks would
 * difference against the previous picked turn, and the first against
 * nothing — the whole context window.
 */
export const ShareTurnTokensContext = createContext<ReadonlyMap<
  string,
  { tokens: number; agentTokens: number }
> | null>(null);

// A user-row body is rendered verbatim. There was once a `>` Code route
// prefix — the composer convention where `>` meant "route this line to the
// assistant", alongside `$` for shell and `:` for command — and this row
// stripped it for display. Nothing writes that prefix any more, and the
// strip's only surviving effect was to eat the `>` off a Markdown
// blockquote, which is the one construct that legitimately opens a
// submission with that glyph: Paste as Quote (`quoteMarkdown` in
// `paste-transforms.ts`) prefixes every line `> `, and the first of them
// came back as plain prose. A multi-line quote fared worse — `> a\n> b`
// stripped to `a\n> b`, which CommonMark splits into a paragraph followed
// by a blockquote. So: no strip. Anything the user quotes, the row quotes.

// ---------------------------------------------------------------------------
// Cell renderer components
// ---------------------------------------------------------------------------

/**
 * Default identifier shown for `code` rows when no model name is
 * available from `SessionMetadataStore`. Matches the placeholder the
 * picker shows before a session has reported metadata.
 */
const ASSISTANT_DEFAULT_IDENTIFIER = "Code";

/** Default identifier shown for `user` rows. */
const USER_IDENTIFIER = "You";
/** The `#u` row of a turn the wheel opened — a stage prompt, not the user's words. */
const WHEEL_IDENTIFIER = "Wheel";
const SHELL_IDENTIFIER = "Shell";
/** Identifier for a refs row — a `/match` or `/search` run ([P03]). Named for
 *  what the row holds (file references), not for the command that produced it;
 *  the command itself is right there in the block header. */
const REFS_IDENTIFIER = "Refs";
/** Identifier for a git-attributed row — a landing receipt, `/commit` on the
 *  main lane or `/arc-join` on the arc lane. Both ride the shell ledger, and
 *  neither ran a shell command the user typed, so the row is attributed to git
 *  rather than to the shell that carried it. Both spell the same word because
 *  both perform the same act: a join squashes its rounds and commits them onto
 *  the base. The operation is named here, in the attribution, which frees the
 *  block header's verb slot for the sha (the commit's real name). */
const GIT_IDENTIFIER = "Git Commit";
/** Identifier for a wheel-attributed row — an arc's terminal receipt or a
 *  run's quiet line. The wheel is the actor both record: no shell ran, and
 *  nothing landed on the base. Spelled as the actor's own name so the wheel
 *  speaks with one voice — its prompts, its receipts, and the run's gestures
 *  all carry the same identifier. */
const ARC_IDENTIFIER = "Wheel";

/** No acknowledgement anywhere: the answer for a turn with no compact note. */
const NO_ACKNOWLEDGEMENTS: ReadonlySet<string> = new Set();

/**
 * The `messageKey`s of a turn's assistant text that reads, live, as a canned
 * compaction acknowledgement.
 *
 * Read off each message's `PropertyStore` path, not off `message.text`:
 * streamed text never publishes the session snapshot ([L22]), so a Message's
 * `text` in an in-flight turn holds what it held at the last structural
 * publish, and the acknowledgement would stay on screen until the turn
 * committed. Subscribes only when `enabled` — a turn with no compact note,
 * which is every turn but one, observes nothing. The snapshot is the joined
 * keys, a primitive, so a delta that leaves the answer alone re-renders
 * nothing.
 */
function useCompactAcknowledgements(
  streamingStore: PropertyStore,
  turnKey: string,
  messages: ReadonlyArray<Message>,
  enabled: boolean,
): ReadonlySet<string> {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) return () => {};
      const unsubs = messages
        .filter((m) => m.kind === "assistant_text")
        .map((m) =>
          streamingStore.observe(`turn.${turnKey}.message.${m.messageKey}.text`, onStoreChange),
        );
      return () => {
        for (const unsub of unsubs) unsub();
      };
    },
    [streamingStore, turnKey, messages, enabled],
  );
  const getKeys = useCallback(() => {
    if (!enabled) return "";
    const keys: string[] = [];
    for (const m of messages) {
      if (m.kind !== "assistant_text") continue;
      const live = streamingStore.get(`turn.${turnKey}.message.${m.messageKey}.text`);
      if (isCompactAcknowledgement(typeof live === "string" ? live : m.text)) keys.push(m.messageKey);
    }
    return keys.join("\n");
  }, [streamingStore, turnKey, messages, enabled]);
  const joined = useSyncExternalStore(subscribe, getKeys, getKeys);
  return useMemo(
    () => (joined === "" ? NO_ACKNOWLEDGEMENTS : new Set(joined.split("\n"))),
    [joined],
  );
}

/**
 * Stable empty-atoms reference for the ghost-row defensive fallback —
 * a fresh `[]` would defeat the `useMemo` identity gate that derives
 * `imageAtoms`.
 */
const EMPTY_ATOMS: ReadonlyArray<AtomSegment> = [];
const NO_MESSAGES: ReadonlyArray<never> = [];

/** The find index's subscriptions while find is closed: nothing to follow. */
const NOOP_SUBSCRIBE = (): (() => void) => () => {};

/** The settings that make a row taller or shorter, as one string: the list's `rowLayoutKey`. */
function readRowLayoutKey(): string {
  const { answer_figures: _inThePrompt, session_head: _aboveTheRows, ...rows } = transcriptViewStore.getSnapshot();
  return JSON.stringify([describeCommandsStore.getSnapshot(), rows]);
}

function subscribeToRowLayout(changed: () => void): () => void {
  const leave = [describeCommandsStore.subscribe(changed), transcriptViewStore.subscribe(changed)];
  return () => leave.forEach((one) => one());
}

/**
 * An arc's stage boundary — the server rotated this card onto a fresh
 * claude session, and the row marks where one stage ended and the next began.
 * The transcript above it is the previous stage's and stays exactly where it
 * is, which is what makes an arc one scroll.
 *
 * It is a {@link SessionBoundary}, and one of three: a rotation swaps the
 * claude session (and usually the model) the same way a compaction swaps the
 * context and a join swaps the base. All three are the ground moving under the
 * transcript rather than a message anyone sent, and a card under an arc shows
 * two of them within a scroll of each other — so they wear one anatomy and
 * differ only in the glyph and the words. A stage has nothing folded away
 * behind it, so it passes no fold and gets no chevron: the header is the whole
 * of it.
 *
 * The words are `stageBoundaryParts`: the stage in the event, the document in
 * the detail, the model as the trailing badge. A note that arrived without the
 * rotation's facts falls back to the bare `Stage` event over its note text,
 * which is what every stage row read before the facts were carried.
 *
 * Rendered from two places for the note's two positions — inside a turn's body
 * when the rotation caught a turn open, and below the turn's own footer when
 * it closes one — so the two spellings cannot drift.
 */
function StageDivider({
  text,
  facts,
  inTurn,
}: {
  text: string;
  /** The rotation's facts, when the note carried them. */
  facts?: StageBoundaryFacts;
  /**
   * True for the in-turn seat, which renders inside the assistant's body
   * column and is pulled back to the transcript's edge by the boundary.
   */
  inTurn?: boolean;
}): React.ReactElement {
  const parts =
    facts === undefined
      ? { event: STAGE_BOUNDARY_EVENT, detail: text, badge: undefined }
      : stageBoundaryParts(facts);
  return (
    <SessionBoundary
      kind="stage"
      glyph={<Milestone size={16} aria-hidden="true" />}
      event={parts.event}
      detail={
        parts.detail === "" ? undefined : (
          <span className="session-boundary-detail">
            <code>{parts.detail}</code>
          </span>
        )
      }
      summary={
        parts.badge === undefined
          ? undefined
          : { kind: "text", text: parts.badge }
      }
      copyText={text}
      inTurn={inTurn}
    />
  );
}

/**
 * The directory-change boundary: the card moved into another project
 * directory here, carrying the conversation. Above it the session ran in
 * `fromDir`, below it in `toDir`. Seated like a stage divider — in a turn's
 * body when one was open, below the footer of the turn it closes otherwise.
 */
function RelocationDivider({
  relocation,
  inTurn,
}: {
  relocation?: { fromDir: string; toDir: string };
  inTurn?: boolean;
}): React.ReactElement {
  const detail =
    relocation === undefined ? "" : `${relocation.fromDir} → ${relocation.toDir}`;
  return (
    <SessionBoundary
      kind="relocation"
      glyph={<FolderInput size={16} aria-hidden="true" />}
      event={RELOCATION_BOUNDARY_EVENT}
      detail={
        detail === "" ? undefined : (
          <span className="session-boundary-detail">
            <code>{detail}</code>
          </span>
        )
      }
      copyText={
        detail === "" ? RELOCATION_BOUNDARY_EVENT : `${RELOCATION_BOUNDARY_EVENT} · ${detail}`
      }
      inTurn={inTurn}
    />
  );
}

interface UserMessageCellProps extends TugListViewCellProps<SessionTranscriptDataSource> {
  /**
   * Typed row descriptor, resolved by the host's renderer lambda
   * (`dataSource.rowAt(index)`) and passed as a prop so the memo gate
   * ({@link transcriptCellPropsEqual}) can compare the PREVIOUS
   * render's row data against the current row's — an imperative
   * `rowAt` read inside the comparator would see only live state on
   * both sides and could never detect a change.
   */
  row: SessionRowDescriptor;
  renderTurnTrailing?: TurnTrailingRenderer;
  codeSessionStore: CodeSessionStore;
  sessionMetadataStore: SessionMetadataStore;
}

const UserMessageCell = React.memo(function UserMessageCell({
  index,
  row,
  dataSource,
  renderTurnTrailing,
  codeSessionStore,
  sessionMetadataStore,
}: UserMessageCellProps) {
  // Known-command gate for a slash command the user wrote in backticks.
  // Subscribed HERE in the cell, like the assistant row does, so the host
  // renderer lambda stays identity-stable ([L02]/[L26]).
  const annotation = useAnnotationContext(sessionMetadataStore);
  // Address the row by its true session turn: the window's turn offset plus
  // the row's window-relative turn index ([L02]/[P04]). The user row carries
  // the `#u{turn}` address on its attribution row; image-atom captions carry
  // the same turn number so the inline chip and the attachment-strip tile
  // agree.
  const turnNumber = useTurnNumber(
    codeSessionStore,
    dataSource.localTurnIndexForRow(index),
    row.turnKey,
  );
  // Durable badge address ([P09]): session-true turn + within-turn ordinal.
  // A merged turn's steered user rows get `.2`, `.3`; the opener stays `#u{turn}`.
  const address = {
    speaker: "user" as const,
    turn: turnNumber,
    sub: dataSource.withinTurnOrdinalForRow(index),
  };
  // In share mode every entry row carries its turn's share mark ([L02]).
  const shareMark = useShareTurnMark(row);
  const shareFromHere = useShareFromHereEntries(row);
  // A shared page has no scroller, so its entries set the attribution in flow.
  const inSharePicture = React.useContext(SharePictureContext);
  // The data source resolves the specific `user_message` this row
  // renders (the turn opener, or a merged/steered mid-turn message —
  // never re-derived from `messages[0]`, Spec S01/[P04]). It is set on
  // every `user` row that paints; the defensive `?? ""` covers an
  // out-of-range read.
  const userMessage = row.userMessage;
  // Who spoke: the MESSAGE's own origin, never its turn's. A wheel turn lays
  // out as a user turn and its opener is labelled as the wheel's — but a
  // message the user typed while that turn was in flight is picked up
  // mid-bracket and lands in the same turn, and reading the turn here gave
  // the user's own words the wheel's name.
  const wheel = userMessage?.origin === "wheel";
  // A stage prompt that reads back whole, the Wheel's or the user's, is drawn
  // as its clauses — a headline and labelled facts — rather than as the
  // paragraphs it was sent as. The search index asks the same function, so
  // Find projects the row it paints.
  const wheelTurn = React.useMemo(
    () => (userMessage !== undefined ? readWheelRow(userMessage) : null),
    [userMessage],
  );
  const rawText = userMessage?.text ?? "";
  // Split any leading `<tug-context>` sentinel blocks (staged shell / `/btw`
  // context that rode this submission) off the prose. The blocks render as
  // attributed sub-rows above the body; the remaining prose keeps its
  // atom↔U+FFFC alignment because a context block carries no atom char, so the
  // N atoms still pair with the N object-replacement chars in `rest`. Runs on
  // the live echo and a JSONL restore alike — the sentinel is in both.
  const { blocks: contextBlocks, rest: strippedText } =
    splitLeadingContext(rawText);
  // Parallel atoms array — N atoms in `attachments` pair with the
  // N `U+FFFC` characters in `text`. `splitLeadingContext` only lifts
  // off sentinel blocks, which carry no atom char, so index alignment
  // between `strippedText` and `attachments` is preserved.
  const rawAtoms = userMessage?.attachments ?? [];

  // Atoms in the substrate render as chips verbatim — every U+FFFC
  // position pairs with its atom entry whether the assistant has
  // acted on it yet or not. Earlier drafts ran the (text, atoms)
  // pair through a `demoteUnverifiedMentions` gate that hid chips
  // until a tool call corroborated the mention; that hid the user's
  // own intentional chips for the entire in-flight window and added
  // a flicker when the model didn't tool-action the path. Removed
  // — the substrate is the authority.
  const text = strippedText;
  const atoms = rawAtoms;
  // Clipboard text — atoms become `[label](value)` markdown links so
  // the copied content carries an honest representation of each atom
  // (pasting into a markdown surface renders as a link; pasting into
  // plain text shows the link syntax, still legible). The body span
  // renders the SAME atoms as `<img>` chips via `AtomTextBody`;
  // the two surfaces walk the same substrate via the same helper, so
  // they can't disagree on what's there.
  const copyText = formatAtomTextForCopy(text, atoms);
  // Per-message thumbnail strip ([Step 6]). Image atoms only; the
  // strip itself filters to images-only by contract, but doing the
  // filter here keeps the prop shape tight and the reference stable
  // when the substrate has no image atoms (the strip then short-
  // circuits to null and consumes no row height).
  const imageAtoms = React.useMemo(
    () => atoms.filter((a) => a.type === "image"),
    [atoms],
  );
  const bytesStore = codeSessionStore.getAtomBytesStore();
  // The transcript's asset walk, when this row is in a live transcript: a
  // tile opens the lightbox on every asset in the conversation, not only
  // this message's own.
  const transcriptPreviews = React.useContext(TranscriptPreviewsContext);
  // User-row timestamp is the submit time, not the turn's end time —
  // the user's row "posts" the moment they hit submit, regardless of
  // whether the assistant has replied yet. `submitAt` rides the
  // `user_message` Message itself (committed or in-flight).
  const submitAt = userMessage?.submitAt;
  const timestamp = submitAt !== undefined
    ? formatTranscriptTimestamp(submitAt)
    : undefined;
  const hasBody = text.length > 0;
  // The user row's body is a markdown render with the prompt's chips grafted
  // back in, so its selection is a substrate like any other — the same
  // resolver the assistant row uses. Without it the fallback is
  // `Selection.toString()`, which reads a chip's drawn label as prose and
  // hands back a string no paste can turn into a chip again: the same
  // selection copying one way from the row's COPY and another from ⌘C.
  const resolveCopyMarkdown = React.useCallback<CopyMarkdownResolver>(
    (bodyEl, selection) => selectionToTranscriptSubstrate(selection, bodyEl),
    [],
  );
  // The plain reading of the same selection: what Copy and ⌘C write here,
  // with the markdown above one command away as Copy as Markdown.
  const resolveCopyPlain = React.useCallback<CopyPlainResolver>(
    (bodyEl, selection) => selectionToTranscriptPlainSubstrate(selection, bodyEl),
    [],
  );
  const insertTarget = useSessionPromptInsertTarget(codeSessionStore);
  const { ResponderScope, cellProps, bodyRef, menu } = useTranscriptCellMenu({
    resolveCopyMarkdown,
    resolveCopyPlain,
    insertTarget,
    turnEntries: shareFromHere,
  });
  // The COPY chip's write. `copyText` is what an external app gets; a paste
  // back into Tug gets the substrate itself — text with its U+FFFC positions
  // and the atoms that stand there, image bytes included — so the chips
  // re-materialize as chips rather than arriving as the words they were
  // flattened into.
  const copyBody = React.useCallback(
    () =>
      copyAtomTextFrom(
        bodyRef.current,
        text,
        atoms,
        copyText,
        (id) => bytesStore.get(id),
      ),
    [bodyRef, text, atoms, copyText, bytesStore],
  );
  // Z1 — invoke the per-turn trailing renderer for this row half.
  // `row.turnKey` is set by the data source on every row (committed
  // and in-flight); the user row carries no `turn` payload while
  // in-flight, so `turn` is undefined there.
  const trailing =
    renderTurnTrailing !== undefined && row.turnKey !== undefined
      ? renderTurnTrailing({
          turnKey: row.turnKey,
          half: "user",
          turn: row.turn,
        })
      : null;
  const hasTrailing = trailing !== null && trailing !== undefined;
  return (
    <ResponderScope>
      <AnnotationScope value={annotation}>
      <div {...cellProps}>
        <TugTranscriptEntry
          participant={wheel ? "wheel" : "user"}
          pinHeader={!inSharePicture}
          identifier={wheel ? WHEEL_IDENTIFIER : USER_IDENTIFIER}
          timestamp={timestamp === "" ? undefined : timestamp}
          address={address}
          mark={shareMark}
          body={
            <>
              {/* Staged shell / `/btw` context that rode this submission,
                  rendered as attributed sub-rows above the user's prose. */}
              <SessionContextAttachments blocks={contextBlocks} />
              {/* The submitted prompt renders as markdown (like the
                  assistant body and the Claude Code TUI), with the
                  prompt's inline atom chips grafted back into the rendered
                  markdown at their original positions — see
                  `AtomMarkdownBody`. The root div carries the
                  menu-anchor `bodyRef`. The prompt *editor* is unaffected;
                  this is the display surface only. */}
              {wheelTurn !== null ? (
                <SessionWheelTurn
                  ref={(el) => { bodyRef.current = el; }}
                  data-testid="session-card-transcript-user-body"
                  turn={wheelTurn}
                />
              ) : (
              <AtomMarkdownBody
                ref={(el) => { bodyRef.current = el; }}
                className="session-card-transcript-user-markdown"
                data-testid="session-card-transcript-user-body"
                text={text}
                atoms={atoms}
                address={address}
                annotation={annotation}
              />
              )}
              <AttachmentPreview
                address={address}
                atoms={imageAtoms}
                bytesStore={bytesStore}
                transcriptPreviews={transcriptPreviews}
                data-testid="session-card-transcript-attachment-strip"
              />
            </>
          }
          trailing={
            (() => {
              // Z1B — always-mounted status / end-state row. The
              // user half shows its end-state immediately: a static
              // "OK" badge plus COPY, in-flight and committed alike,
              // because the user's submission is complete the
              // instant it posts. The badge never reflects
              // `turn.turnEndReason` — an interrupt / error belongs
              // to the *response*, not the act of submitting.
              //
              // An optional `renderTurnTrailing` renderer trails Z1B
              // when the caller supplies one.
              return (
                <>
                  <SessionZ1B
                    participant="user"
                    turn={row.turn}
                    bodyText={hasBody ? copyText : undefined}
                    bodyCopy={copyBody}
                    shareEntryKey={shareEntryKeyForRow(row) ?? undefined}
                  />
                  {hasTrailing ? trailing : null}
                </>
              );
            })()
          }
        />
      </div>
      {menu}
      </AnnotationScope>
    </ResponderScope>
  );
}, transcriptCellPropsEqual);

// ---------------------------------------------------------------------------
// `GhostRowCell` — a queued send awaiting dispatch.
//
// One ghost row per `queuedSends` entry, painted de-emphasized at the
// transcript foot so a mid-turn submit reads as "queued, not yet
// sent." It carries a ✕ that un-sends that one queued message — a
// targeted cancel, distinct from the Stop / Esc pop-interactive gesture.
// When the queued send flushes, the reducer promotes it to the
// in-flight pair and this ghost row unmounts — see
// {@link SessionTranscriptCellKind} for the key/kind transition.
// ---------------------------------------------------------------------------

interface GhostRowCellProps
  extends TugListViewCellProps<SessionTranscriptDataSource> {
  /** Resolved row descriptor — see {@link UserMessageCellProps.row}. */
  row: SessionRowDescriptor;
  codeSessionStore: CodeSessionStore;
}

const GhostRowCell = React.memo(function GhostRowCell({
  row,
  codeSessionStore,
}: GhostRowCellProps) {
  const queued = row.queued;
  // A queued send carries the same synthesized `(text, atoms)` pair a
  // committed user message does (minted at `handleSend` enqueue time),
  // so the ghost row paints its prompt — inline atom chips AND the
  // image-thumbnail strip — exactly as `UserMessageCell` does. The
  // ghost omits the `#u{turn}` address badge (it has no committed turn
  // yet), so the atom captions likewise carry no `#u{turn}-` prefix:
  // `address` is left undefined and the chip/strip share the
  // atom's bare `image-N` label. Hooks run unconditionally above the
  // defensive `queued === undefined` guard so the hook order is stable.
  const rawText = queued?.text ?? "";
  const { blocks: contextBlocks, rest: text } = splitLeadingContext(rawText);
  const atoms = queued?.atoms ?? EMPTY_ATOMS;
  const turnKey = queued?.turnKey ?? "";
  const imageAtoms = React.useMemo(
    () => atoms.filter((a) => a.type === "image"),
    [atoms],
  );
  const bytesStore = codeSessionStore.getAtomBytesStore();
  // The adapter only emits a `ghost` kind alongside a `queued`
  // payload; this guard is defensive against an out-of-range read.
  if (queued === undefined) return null;
  // Two reasons a row sits here: waiting for the turn ahead of it, or waiting
  // for a network that is not carrying anything. The row marks which in its
  // DOM and says nothing about it in ink — the state strip is where a stall
  // is announced, once for the card, rather than under each queued prompt.
  const held = queued.held;
  // A message sent at Return while a turn ran is on the wire, and claude
  // holds it until it takes it in ([B07]). The row says so in one word, in
  // the attribution row's quiet slot, and predicts nothing about where it
  // will land; when claude takes it in the row leaves the foot for its seat.
  const waiting = queued.sent === true;
  // Taken back and asked of claude ([B06]): the row stays until claude
  // answers, and has nothing more to offer a press.
  const withdrawing = queued.withdrawing === true;
  return (
    <div
      className="session-card-transcript-ghost-row"
      data-slot="session-transcript-ghost-row"
      data-held={held ? "true" : undefined}
      data-waiting={waiting ? "true" : undefined}
      data-withdrawing={withdrawing ? "true" : undefined}
    >
      <TugTranscriptEntry
        state="queued"
        participant="user"
        identifier={USER_IDENTIFIER}
        timestamp={waiting ? "Waiting" : undefined}
        body={
          <>
            <SessionContextAttachments blocks={contextBlocks} />
            <AtomMarkdownBody
              className="session-card-transcript-user-markdown"
              data-testid="session-card-transcript-user-body"
              text={text}
              atoms={atoms}
            />
            <AttachmentPreview
              atoms={imageAtoms}
              bytesStore={bytesStore}
            />
          </>
        }
        trailing={
          // `TugIconButton` is focus-refusing — un-sending a queued
          // message must not steal focus from an editor the user may
          // be composing in. `cancelQueuedSend` removes this one entry
          // and routes its text back through `pendingDraftRestore`, or,
          // for a message waiting at claude, asks claude for it back.
          withdrawing ? undefined : <TugIconButton
            icon={<X size={11} strokeWidth={2.5} />}
            aria-label="Cancel queued message"
            role="danger"
            size="2xs"
            emphasis="filled"
            onClick={() => codeSessionStore.cancelQueuedSend(turnKey)}
          />
        }
      />
    </div>
  );
}, transcriptCellPropsEqual);

// ---------------------------------------------------------------------------
// `HeldPromptCell` — the `/compact-then` prompt tugcast holds while its
// compaction runs.
//
// Drawn like a ghost row — the same user entry, atoms and image strip, the
// same de-emphasis by selector in `session-card.css` ([L06]) — because it is
// the same thing to the user: a prompt they wrote that has not gone out yet.
// It has no ✕: the prompt is tugcast's to send, and the compaction cover's
// Cancel is the one way out, which hands it back to the composer. It never
// becomes the in-flight row in place: when tugcast sends the prompt the held
// row unmounts and the turn's own rows mount.
// ---------------------------------------------------------------------------

interface HeldPromptCellProps
  extends TugListViewCellProps<SessionTranscriptDataSource> {
  /** Resolved row descriptor — see {@link UserMessageCellProps.row}. */
  row: SessionRowDescriptor;
  codeSessionStore: CodeSessionStore;
}

const HeldPromptCell = React.memo(function HeldPromptCell({
  row,
  codeSessionStore,
}: HeldPromptCellProps) {
  const held = row.held;
  const rawText = held?.text ?? "";
  const { blocks: contextBlocks, rest: text } = splitLeadingContext(rawText);
  const atoms = held?.atoms ?? EMPTY_ATOMS;
  const imageAtoms = React.useMemo(
    () => atoms.filter((a) => a.type === "image"),
    [atoms],
  );
  const bytesStore = codeSessionStore.getAtomBytesStore();
  // The adapter only emits a `held` kind alongside its payload; this guard is
  // defensive against an out-of-range read.
  if (held === undefined) return null;
  return (
    <div
      className="session-card-transcript-held-row"
      data-slot="session-transcript-held-row"
    >
      <TugTranscriptEntry
        state="queued"
        participant="user"
        identifier={USER_IDENTIFIER}
        timestamp="After compaction"
        body={
          <>
            <SessionContextAttachments blocks={contextBlocks} />
            <AtomMarkdownBody
              className="session-card-transcript-user-markdown"
              data-testid="session-card-transcript-user-body"
              text={text}
              atoms={atoms}
            />
            <AttachmentPreview
              atoms={imageAtoms}
              bytesStore={bytesStore}
            />
          </>
        }
      />
    </div>
  );
}, transcriptCellPropsEqual);

// ---------------------------------------------------------------------------
// `ShellTurnCell` — the `$`-route exchange row ([P06]). One row per
// `shell`-origin turn, its sole `shell_exchange` Message rendered as
// non-context ink ([P11]) inside a `participant="shell"` transcript entry.
// ---------------------------------------------------------------------------
/**
 * The shell row's block frame: the whole-block history collapse for an ordinary
 * exchange, or nothing at all for a row that supplies its own collapse handle
 * (a git commit receipt). Rendering the children bare — rather than passing a
 * flag into the wrapper — is what leaves `ToolBlockCollapseContext` unset here,
 * so the receipt's own provider is the one `BlockChrome` reads ([P02]).
 */
function ShellBlockFrame({
  collapsible,
  toolUseId,
  children,
}: {
  collapsible: boolean;
  toolUseId: string;
  children: React.ReactNode;
}): React.ReactElement {
  if (!collapsible) return <>{children}</>;
  return (
    <ToolBlockHistoryCollapse toolUseId={toolUseId} defaultCollapsed={false}>
      {children}
    </ToolBlockHistoryCollapse>
  );
}

interface ShellTurnCellProps {
  index: number;
  row: SessionRowDescriptor;
  dataSource: SessionTranscriptDataSource;
  codeSessionStore: CodeSessionStore;
  /** Unread by the cell; the live host passes it. */
  shellSessionStore?: ShellSessionStore;
  pendingContextStore: PendingContextStore;
  sessionMetadataStore: SessionMetadataStore;
}
const ShellTurnCell = React.memo(function ShellTurnCell({
  index,
  row,
  dataSource,
  codeSessionStore,
  pendingContextStore,
  sessionMetadataStore,
}: ShellTurnCellProps) {
  // A shell row is transcript ink like any other — a `/commit` receipt's
  // message body names the files it landed, a command's output names the
  // paths it touched. The scope was mounted around the user and assistant
  // cells only, so nothing in a shell row could annotate no matter what
  // opted in ([L02] — the context reads its stores through
  // `useSyncExternalStore`).
  const annotation = useAnnotationContext(sessionMetadataStore);
  // Re-render on staged-queue changes so the Add-to-context toggle reflects
  // the live staged state ([L02]).
  const pendingSnapshot = useSyncExternalStore(
    pendingContextStore.subscribe,
    pendingContextStore.getSnapshot,
  );
  // The `#s{n}` badge is its own session-wide shell counter ([P09]) —
  // `#s1`, `#s2`, … independent of the Claude `#u`/`#a` turn numbers
  // interleaved among the shell rows. The data source assigns it in
  // flat-row order across the whole (always fully loaded) shell ledger.
  // On a share page the card's own number wins, as the turn rows' does.
  const sharedNumbers = useContext(ShareTurnNumberContext);
  const sharedNumber =
    row.turn !== undefined ? sharedNumbers?.get(row.turn.turnKey) : undefined;
  const shellNumber = sharedNumber ?? dataSource.shellOrdinalForRow(index);
  // In share mode the row carries its turn's share mark ([L02]).
  const shareMark = useShareTurnMark(row);
  const shareFromHere = useShareFromHereEntries(row);
  // A shared page has no scroller, so its entries set the attribution in flow.
  const inSharePicture = React.useContext(SharePictureContext);
  // ⌘C / ⌘A / the right-click text menu for this row — the same cell menu the
  // user and assistant cells mount. Without a COPY handler on the chain, Edit ▸
  // Copy validates dark (its enablement IS `validateAction(COPY)`) and ⌘C, its
  // key equivalent, dies in the menu bar before the web view ever sees it: a
  // selection in a shell row painted and never copied.
  //
  // No `resolveCopyMarkdown`: shell ink is literal text (like the user row), so
  // the copy is the selection verbatim, not markdown reconstructed from it.
  const insertTarget = useSessionPromptInsertTarget(codeSessionStore);
  const { ResponderScope, cellProps, bodyRef, menu } = useTranscriptCellMenu({
    insertTarget,
    turnEntries: shareFromHere,
  });
  // One stable callback ref for both the responder registration and the menu /
  // Select All body anchor. Inline would mint a new function each render, and
  // React detaches + reattaches a changed callback ref on every one.
  const responderRef = cellProps.ref;
  const cellRef = useCallback(
    (el: HTMLDivElement | null) => {
      responderRef(el);
      bodyRef.current = el;
    },
    [responderRef, bodyRef],
  );
  const turn = row.turn;
  const message = turn?.messages[0];
  if (message === undefined || message.kind !== "shell_exchange") return null;
  // The context dedup key is the stable `exchangeId` (not the display ordinal),
  // so the row badge and the store-layer auto-stage (VISIBILITY=Context) agree
  // on the same item.
  const shellRef = message.exchangeId;
  const staged = pendingSnapshot.items.some(
    (it) => it.source === "shell" && it.ref === shellRef,
  );
  // One row, no within-turn ordinal — `#s{n}` never grows a `.2` suffix.
  const address = { speaker: "shell" as const, turn: shellNumber };
  // Timestamp is the exec time (`startedAtMs`), the shell analog of the
  // user row's submit time — the command "posts" the moment it runs.
  const startedAt = message.startedAtMs;
  const timestamp =
    startedAt !== undefined ? formatTranscriptTimestamp(startedAt) : undefined;
  // Command-block registry ([P05]): a bespoke renderer claims the
  // command family it understands; everything else renders through
  // the generic exchange block. Resolution is total.
  const CommandBlock = resolveCommandBlock(message.command);
  // A landing — `/commit` on the main lane, `/arc-join` on the arc lane —
  // lands in the shell ledger like any other exchange, but the user typed no
  // shell command. So it reads as a git operation, not a shell one: the git
  // participant + icon, and no `exit N · duration` end-state (a landing's
  // outcome is the receipt itself). Which commands those are is the registry's
  // to say, declared by each receipt beside its renderer.
  const attribution = resolveCommandAttribution(message.command);
  const isGitRow = attribution === "git";
  const isArcRow = attribution === "wheel";
  // Tug's own voice — a notice about an act the app performed. Nothing ran on
  // this card, so it wants the shell chrome gone on the same terms.
  const isTugRow = attribution === "tug";
  // A row nobody typed: both receipts alike want the shell's chrome gone.
  const isReceiptRow = isGitRow || isArcRow || isTugRow;
  // A quiet row ([P12]) is one derived sentence, and it renders as one: the
  // claimed block owns the whole row — no participant header, no `#s{n}`
  // address, no cwd, no end-state, no collapse. The entry scaffolding all
  // describes an exchange somebody performed, and nobody performed this one;
  // the responder scope and cell menu stay so the line selects and copies
  // like any other ink.
  if (resolveCommandPresentation(message) === "quiet") {
    return (
      <ResponderScope>
      <AnnotationScope value={annotation}>
      <div
        {...cellProps}
        ref={cellRef}
        className="session-card-transcript-quiet-row"
        data-slot="session-transcript-quiet-row"
      >
        <CommandBlock message={message} superseded={row.arcStopSuperseded === true} />
      </div>
      {menu}
      </AnnotationScope>
      </ResponderScope>
    );
  }
  return (
    <ResponderScope>
    <AnnotationScope value={annotation}>
    <div
      {...cellProps}
      ref={cellRef}
      className="session-card-transcript-shell-row"
      data-slot="session-transcript-shell-row"
    >
      <TugTranscriptEntry
        participant={isArcRow ? "wheel" : isGitRow ? "git" : "shell"}
        pinHeader={!inSharePicture}
        identifier={isArcRow ? ARC_IDENTIFIER : isGitRow ? GIT_IDENTIFIER : SHELL_IDENTIFIER}
        // Time • cwd — the exec time paired with the directory the
        // command ran in (`message.cwd`, the per-exchange cwd, not the
        // live session cwd), bulleted like the shell Z1B end-state row.
        // The cwd is a clickable affordance: hover-underlined, it opens
        // that directory in Finder via the host bridge — the same
        // `openPathInOS(dir, "folder")` gesture the Project / Cwd chips use.
        //
        // A Wheel row keeps the time alone. A stop ran in no directory and
        // nobody typed it, so neither the cwd nor the `#s{n}` address — the
        // number a typed exchange is recalled by — says anything true of it.
        timestamp={
          isArcRow ? (
            timestamp !== undefined && timestamp !== "" ? timestamp : undefined
          ) : (
          <>
            {timestamp !== undefined && timestamp !== "" ? timestamp : null}
            {timestamp !== undefined && timestamp !== "" ? " • " : null}
            <TugPressable
              variant="link"
              className="session-card-transcript-shell-cwd"
              title={`Show in Finder: ${message.cwd}`}
              aria-label={`Open ${message.cwd} in Finder`}
              // Focus-refusing ([mousedown focus default]): a cwd click
              // opens Finder, it must never pull focus off an editor the
              // user is composing in. `tabIndex={-1}` keeps it out of the
              // transcript's tab order; the capture-phase `preventDefault`
              // suppresses WebKit's mousedown focus default so the click
              // fires without the button ever claiming focus.
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openPathInOS(message.cwd, "folder")}
            >
              {message.cwd}
            </TugPressable>
          </>
          )
        }
        address={isArcRow ? undefined : address}
        mark={shareMark}
        body={
          // The same whole-block collapse a Bash block wears ([P02]): the
          // chrome renders the header expand/collapse chevron, and fold-
          // suppression opens the embedded terminal fully (no double-dip),
          // so long output is collapsible from the header. Keyed on the
          // exchange id so the user's expand/collapse choice persists across
          // windowed remounts. Defaults expanded — the user just ran it.
          //
          // A git row is NOT wrapped here: the commit receipt provides its own
          // collapse handle (defaulting expanded) so the same fold rides along
          // wherever the receipt renders, transcript or gallery.
          <ShellBlockFrame collapsible={!isReceiptRow} toolUseId={message.exchangeId}>
            <CommandBlock
              message={message}
              // A stop receipt a later row has answered renders as history
              // rather than instruction. `row` is the descriptor the memo gate
              // compares, which is what makes the retroactive change appear
              // without a reload.
              superseded={row.arcStopSuperseded === true}
              // Add-to-context ([P08]): stage / un-stage the fenced text on
              // the pending-context queue so it rides the next `❯` submission
              // as attributed `#s{n}` context. The one path into Claude's
              // context from a shell row.
              staged={staged}
              onToggleContext={() => {
                if (staged) {
                  pendingContextStore.unstageRef("shell", shellRef);
                } else {
                  pendingContextStore.stage({
                    source: "shell",
                    ref: shellRef,
                    label: `shell #s${shellNumber}`,
                    body: composeShellShareText(message),
                  });
                }
              }}
              // Send as message ([P09]): undo a classifier auto-route by
              // dispatching the raw command as a Claude turn (queues mid-turn).
              // Only rendered for an auto-routed row.
              onSendAsMessage={() => codeSessionStore.send(message.command, [])}
            />
          </ShellBlockFrame>
        }
        // Z1B end-state row ([D111]) — the exchange's exit badge + duration,
        // beneath the block, exactly where a Claude turn shows its OK/Error
        // badge + timing. A git row shows none: `exit 0 · 0ms` says nothing
        // about a commit that the receipt above doesn't already say.
        trailing={isReceiptRow ? undefined : <SessionZ1B participant="shell" turn={turn} />}
      />
    </div>
    {menu}
    </AnnotationScope>
    </ResponderScope>
  );
}, transcriptCellPropsEqual);

// ---------------------------------------------------------------------------
// `RefsTurnCell` — the `/match` / `/search` run row ([P03]). One row per
// `refs`-origin turn, its sole `refs_result` Message rendered as non-context
// ink inside a `participant="refs"` transcript entry. The row is replaced in
// place as the run streams, so this cell renders in-flight and settled alike.
// ---------------------------------------------------------------------------
interface RefsTurnCellProps {
  index: number;
  row: SessionRowDescriptor;
  dataSource: SessionTranscriptDataSource;
  codeSessionStore: CodeSessionStore;
  /** The run in flight's Cancel; absent on a share page, whose runs are settled. */
  refsSessionStore?: RefsSessionStore;
  pendingContextStore: PendingContextStore;
  sessionMetadataStore: SessionMetadataStore;
}
const RefsTurnCell = React.memo(function RefsTurnCell({
  index,
  row,
  dataSource,
  codeSessionStore,
  refsSessionStore,
  pendingContextStore,
  sessionMetadataStore,
}: RefsTurnCellProps) {
  // A refs row's rows ARE file references, so the annotation scope has to
  // reach it — without one, a row carrying `data-tug-annotation="file-path"`
  // renders perfectly and no click ever resolves it ([L02] — the context
  // reads its stores through `useSyncExternalStore`).
  const annotation = useAnnotationContext(sessionMetadataStore);
  // Re-render on staged-queue changes so Share reflects the live staged
  // state ([L02]).
  const pendingSnapshot = useSyncExternalStore(
    pendingContextStore.subscribe,
    pendingContextStore.getSnapshot,
  );
  // The `#r{n}` badge is its own session-wide refs counter ([P12]) — `#r1`,
  // `#r2`, … independent of the Claude `#u`/`#a` turn numbers and of the
  // shell `#s` sequence it is interleaved with.
  const sharedNumbers = useContext(ShareTurnNumberContext);
  const sharedNumber =
    row.turn !== undefined ? sharedNumbers?.get(row.turn.turnKey) : undefined;
  const refsNumber = sharedNumber ?? dataSource.refsOrdinalForRow(index);
  // In share mode the row carries its turn's share mark ([L02]).
  const shareMark = useShareTurnMark(row);
  const shareFromHere = useShareFromHereEntries(row);
  // A shared page has no scroller, so its entries set the attribution in flow.
  const inSharePicture = React.useContext(SharePictureContext);
  // ⌘C / ⌘A / the right-click text menu for this row — the same cell menu
  // every other transcript cell mounts. Without a COPY handler on the chain,
  // Edit ▸ Copy validates dark and ⌘C dies in the menu bar before the web
  // view sees it. Refs ink is literal text, so the copy is the selection
  // verbatim — no `resolveCopyMarkdown`.
  const insertTarget = useSessionPromptInsertTarget(codeSessionStore);
  const { ResponderScope, cellProps, bodyRef, menu } = useTranscriptCellMenu({
    insertTarget,
    turnEntries: shareFromHere,
  });
  const responderRef = cellProps.ref;
  const cellRef = useCallback(
    (el: HTMLDivElement | null) => {
      responderRef(el);
      bodyRef.current = el;
    },
    [responderRef, bodyRef],
  );
  const turn = row.turn;
  const message = turn?.messages[0];
  if (message === undefined || message.kind !== "refs_result") return null;
  // The context dedup key is the stable `runId` (not the display ordinal), so
  // the row's Share badge and the staged item agree on the same run.
  const refsRef = message.runId;
  const staged = pendingSnapshot.items.some(
    (it) => it.source === "refs" && it.ref === refsRef,
  );
  // One row, no within-turn ordinal — `#r{n}` never grows a `.2` suffix.
  const address = { speaker: "refs" as const, turn: refsNumber };
  // Timestamp is the run's start — the moment the command posted, the same
  // reading as the shell row's exec time.
  const timestamp = formatTranscriptTimestamp(message.startedAtMs);
  return (
    <ResponderScope>
    <AnnotationScope value={annotation}>
    <div
      {...cellProps}
      ref={cellRef}
      className="session-card-transcript-refs-row"
      data-slot="session-transcript-refs-row"
    >
      <TugTranscriptEntry
        participant="refs"
        pinHeader={!inSharePicture}
        identifier={REFS_IDENTIFIER}
        timestamp={timestamp}
        address={address}
        mark={shareMark}
        body={
          // The same whole-block collapse every other block wears ([P02]),
          // keyed on the run id so the user's expand/collapse choice survives
          // a windowed remount. Defaults expanded — the user just ran it.
          <ToolBlockHistoryCollapse toolUseId={message.runId} defaultCollapsed={false}>
            <RefsResultBlock
              message={message}
              staged={staged}
              // Share ([P03]): stage the run's refs on the pending-context
              // queue so they ride the next `❯` submission as attributed
              // `#r{n}` context. The one path out of non-context ink.
              onToggleContext={() => {
                if (staged) {
                  pendingContextStore.unstageRef("refs", refsRef);
                } else {
                  pendingContextStore.stage({
                    source: "refs",
                    ref: refsRef,
                    label: refsShareLabel(refsNumber),
                    body: composeRefsShareText(message),
                  });
                }
              }}
              onCancel={() => refsSessionStore?.cancel()}
              componentStatePreservationKey={`refs-${message.runId}`}
            />
          </ToolBlockHistoryCollapse>
        }
        // Z1B end-state row ([D111]) — the run's badge + duration, beneath the
        // block, exactly where a shell exchange shows its exit badge.
        trailing={<SessionZ1B participant="refs" turn={turn} />}
      />
    </div>
    {menu}
    </AnnotationScope>
    </ResponderScope>
  );
}, transcriptCellPropsEqual);

// ---------------------------------------------------------------------------
// `AssistantTurnCell` — single renderer for the assistant row.
//
// Handles both the in-flight phase (data flowing from the live
// `streamingDocument` / `pendingApproval` / `pendingQuestion`) AND
// the committed phase (data on `row.turn`) inside one component
// instance. The cell wrapper React keys by `turnKey`, which is
// byte-identical inflight + committed, so the wrapper survives
// `turn_complete` without an unmount. Its in-place children stay
// subscribed to the SAME per-turn PropertyStore paths
// (`turn.${turnKey}.assistant` etc.), `scrollHeight` does not
// collapse, and the browser has nothing to clamp.
//
// All streaming children (`SessionThinkingBlock`,
// `TranscriptToolCalls`, `TugMarkdownBlock`) render in
// streaming-mode regardless of phase, pointed at the turn's
// per-turn paths. After commit, those paths retain their final
// values forever (no new writes from any source), so the same
// `TugMarkdownBlock` instance that streamed the response continues
// to display the final text — no prop change, no remount. The DOM
// diff React performs across the transition is therefore minimal:
// only the conditional chrome (timestamp, copy button, interrupted
// badge for committed; live-dialog vs resolved-record source for
// the permission slot) changes.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// `StreamedTextGate` — suppress the DOM of a closed-and-empty streamed
// block.
//
// A thinking / text Message mints on `content_block_start` with no text;
// its block self-hides (`data-empty` → `display: none`) until deltas
// arrive. But a block that CLOSES empty stays a real DOM sibling forever,
// and the transcript's follower-position spacing rules (`* + .tool-block-
// chrome` etc.) can't skip hidden siblings — the invisible node opens a
// phantom run gap above whatever follows it (visibly: extra air between
// an attribution header and a first tool block whenever the turn minted
// an empty thinking block). The gate removes the node instead: when the
// message is closed (a later Message exists — blocks stream strictly in
// order, so a non-last block receives no further deltas) and its streamed
// text is empty, it renders nothing at all.
//
// The turn's LAST message always mounts (`alwaysMount`): it may still be
// streaming, and the block's own subscription + `data-empty` chrome
// handle the pre-first-delta hidden state. Nothing follows it, so its
// hidden node affects no spacing.
//
// [L02]: the store enters React through `useSyncExternalStore`. [L26]:
// the message key rides the gate, so mount identity is preserved across
// re-renders for blocks the gate keeps.
// ---------------------------------------------------------------------------

interface StreamedTextGateProps {
  streamingStore: PropertyStore;
  streamingPath: string;
  /** Turn's last message — may still be streaming; always mount. */
  alwaysMount: boolean;
  children: React.ReactNode;
}

const StreamedTextGate: React.FC<StreamedTextGateProps> = ({
  streamingStore,
  streamingPath,
  alwaysMount,
  children,
}) => {
  const subscribe = React.useCallback(
    (onStoreChange: () => void) =>
      streamingStore.observe(streamingPath, onStoreChange),
    [streamingStore, streamingPath],
  );
  const hasText = useSyncExternalStore(subscribe, () => {
    const value = streamingStore.get(streamingPath);
    return typeof value === "string" && value.length > 0;
  });
  if (!alwaysMount && !hasText) return null;
  return <>{children}</>;
};

/**
 * The assistant's prose — the streaming markdown block, plus the live session
 * citations its annotation pass earns.
 *
 * A component rather than three lines in `CodeRowBody`'s builder because
 * `useAnnotationPortals` is a hook and the builder is a loop. The hook
 * drives off the block's own `onAnnotated`, which is what guarantees the
 * confirmed spans exist before anything goes looking for them.
 *
 * The same callback is what makes a runnable offer in the prose live: each
 * pass hands the block to {@link useRunOffers}, keyed under `runScope` (the
 * message), with `commandsFinal` saying whether the turn has finished.
 * A prompt offer is made live the same way, its controls waiting on the same
 * `commandsFinal`, and its Use here writing into `session`'s composer. A
 * statement of arcs in the prose is made live the
 * same way, its rows read
 * against the cycles of the project the annotation resolves against, and
 * `sessionId` is the card's session, whose own queued arcs a restated fence
 * releases when it is judged for a brief another arc already carries.
 */
const AssistantTextBody: React.FC<{
  streamingStore: PropertyStore;
  streamingPath: string;
  annotation: AnnotationContext | undefined;
  runScope: string;
  commandsFinal: boolean;
  sessionId: string;
  session: CodeSessionStore;
}> = ({ streamingStore, streamingPath, annotation, runScope, commandsFinal, sessionId, session }) => {
  // A path's chip is scoped to this message, as its item in the walk is.
  const { onAnnotated: portalsAnnotated, portals } = useAnnotationPortals(annotation, {
    previewScope: runScope,
  });
  const offersAnnotated = useRunOffers(runScope, commandsFinal);
  const promptsAnnotated = usePromptOffers(commandsFinal, session);
  const workedPart = useWorkedPartAttributes();
  const arcsAnnotated = useArcStatements(useCardWorkspaceKey(), sessionId);
  const onAnnotated = React.useCallback(
    (container: HTMLElement): void => {
      portalsAnnotated(container);
      offersAnnotated(container);
      promptsAnnotated(container);
      arcsAnnotated(container);
    },
    [portalsAnnotated, offersAnnotated, promptsAnnotated, arcsAnnotated],
  );
  return (
    <>
      <TugMarkdownBlock
        streamingStore={streamingStore}
        streamingPath={streamingPath}
        className="session-card-transcript-code-body"
        findable
        annotation={annotation}
        onAnnotated={onAnnotated}
        {...workedPart}
      />
      {portals}
    </>
  );
};

// ---------------------------------------------------------------------------
// `CodeRowBody` — iterate the turn's Message sequence ([D07]).
//
// Renders each Message kind to its inline surface in arrival order.
// Lives outside `AssistantTurnCell` so the component reference is stable
// across re-renders ([L26]) and the iteration logic stays close to
// the dispatch.
// ---------------------------------------------------------------------------

interface CodeRowBodyProps {
  messages: ReadonlyArray<import("@/lib/code-session-store").Message>;
  /** The whole turn's, of which `messages` may be a part: a check's history. */
  turnMessages: ReadonlyArray<import("@/lib/code-session-store").Message>;
  turnKey: string;
  streamingStore: PropertyStore;
  session: CodeSessionStore;
  /**
   * `tool_use_id` of the call a permission/question dialog is currently
   * blocked on, or `undefined` when nothing is awaiting. The matching
   * tool row paints its lifecycle dot `awaiting` ([Q01], #step-6).
   * Live only — a committed turn never has a pending dialog.
   */
  awaitingToolUseId?: string;
  /**
   * True when this turn committed with a non-`complete` end reason
   * (the user pressed Stop, or the turn errored / lost transport
   * mid-run). Any tool call still `pending` at that point never got a
   * result, so its lifecycle dot must read `interrupted` rather than
   * stay stuck `in_flight` ([D03]). Threaded into `dispatchToolCallState`.
   */
  turnInterrupted?: boolean;
  /**
   * True for a committed row (a `TurnEntry` exists). Gates the empty-run
   * fallback (`classifyRunBody`): a live/in-flight row is skipped so a
   * turn mid-stream — which may transiently hold only a tool call before
   * its text arrives — never flashes a plumbing marker or placeholder.
   */
  committed?: boolean;
  /** The turn is over and the user has moved on: its work may fold. */
  workFolded?: boolean;
  /** How long the turn took, when this row is all of it and that is known. */
  wallMs?: number;
  /**
   * Annotator inputs for this turn's `assistant_text` prose — forwarded
   * to `TugMarkdownBlock`. See `useAnnotationContext`.
   */
  annotation?: AnnotationContext;
}

/**
 * Per-run-marker glyph. The `plumbing` phrases are the fixed set from
 * `session-transcript-run-body.ts`; an unrecognised phrase ("Ran <tool>")
 * and the `empty` placeholder fall to a generic icon.
 */
const RUN_MARKER_ICON_SIZE = 16;
const RUN_MARKER_ICONS: Readonly<Record<string, React.ReactNode>> = {
  "Scheduled a wake-up": <AlarmClock size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />,
  "Searched for tools": <Search size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />,
  "Entered plan mode": <ClipboardList size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />,
  "Exited plan mode": <ClipboardCheck size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />,
  "Sent a notification": <Bell size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />,
};
function runMarkerIcon(variant: "plumbing" | "empty", label: string): React.ReactNode {
  if (variant === "empty")
    return <CircleDashed size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />;
  return (
    RUN_MARKER_ICONS[label] ?? <Cog size={RUN_MARKER_ICON_SIZE} aria-hidden="true" />
  );
}

/**
 * Subtle inline marker rendered in place of an assistant run's empty
 * body — either a `plumbing` trace for a hidden-tool-only run (e.g.
 * "Scheduled a wake-up") or the `empty` placeholder for a blank turn.
 * The Voice-3 quiet-line register: a leading glyph + the phrase. The
 * plumbing phrase is short (rides the nowrap `label` slot); the empty
 * placeholder is a full sentence (rides the wrapping `description` slot).
 */
const TranscriptRunMarker: React.FC<{
  variant: "plumbing" | "empty";
  label: string;
}> = ({ variant, label }) => (
  <div
    className="session-card-transcript-run-marker"
    data-variant={variant}
    data-slot={`run-marker-${variant}`}
    role="note"
  >
    <TugQuietLine
      icon={runMarkerIcon(variant, label)}
      label={variant === "empty" ? undefined : label}
      description={variant === "empty" ? label : undefined}
      tone="quiet"
    />
  </div>
);

const CodeRowBody: React.FC<CodeRowBodyProps> = ({
  messages,
  turnMessages,
  turnKey,
  streamingStore,
  session,
  awaitingToolUseId,
  turnInterrupted = false,
  committed = false,
  workFolded = false,
  wallMs,
  annotation,
}) => {
  // Partition tool_use Messages into top-level vs nested per
  // `parentToolUseId` ([#step-17-5]). Subagent children render
  // inside their parent's `AgentTranscriptBlock` and must NOT also
  // appear as transcript siblings. The map threads through every
  // top-level tool dispatch so the parent can resolve its own
  // children via the same dispatch.
  const childrenByParent = useMemo(() => {
    const map = new Map<string, import("@/lib/code-session-store").ToolUseMessage[]>();
    for (const m of messages) {
      if (m.kind !== "tool_use") continue;
      const parentId = m.parentToolUseId;
      if (parentId === undefined) continue;
      const siblings = map.get(parentId);
      if (siblings === undefined) map.set(parentId, [m]);
      else siblings.push(m);
    }
    return map;
  }, [messages]);

  // Fold each run of consecutive same-verb Task* markers into one row
  // ([D100]'s second surface, at the volume long sessions actually
  // produce). The task store is per-session while the checklist is
  // per-turn and the wire has no clear event, so a tidy-up is one
  // `TaskUpdate status:"deleted"` per task — a sweep of nineteen used
  // to paint nineteen identical rows. The lead of a run renders the
  // whole run; its members render nothing. Short runs are absent from
  // the map and take the per-event path unchanged.
  const taskRuns = useMemo(() => groupTaskMarkerRuns(messages), [messages]);

  // The rows the transcript switches gather calls into, or `null` while none
  // is on. A row's head goes in before its first call and every call stays
  // where it is, so a switch flipped mid-turn remounts nothing ([L26]).
  const view = useSyncExternalStore(transcriptViewStore.subscribe, transcriptViewStore.getSnapshot);
  const rows = useMemo(
    () => turnRows(messages, view, turnKey, streamingStore, committed),
    [messages, view, turnKey, streamingStore, committed],
  );
  const checks = useMemo(
    () => (view.group_checks ? turnChecks(turnMessages, isTugCorrectedCall) : null),
    [turnMessages, view.group_checks],
  );
  // The finished turn's work under one "Worked" row, or `null` while it stands
  // open. Its parts stay where they are, each told of the fold by a
  // `WorkedPart` that is always there, so folding remounts nothing ([L26]).
  const work = useMemo(
    () => (view.fold_finished && workFolded ? workedRow(messages, turnKey, streamingStore, rows) : null),
    [view.fold_finished, workFolded, messages, turnKey, streamingStore, rows],
  );
  const foldKeyOf = (messageKey: string): string | null =>
    work !== null && work.folds.has(messageKey) ? work.key : null;
  // Which of the turn's reds a later run made good. The provider below is
  // always there, so flipping the switch remounts no block ([L26]).
  const madeGoodMarks = useRedsMadeGood(
    view.reds_made_good,
    turnMessages,
    session,
    turnInterrupted,
  );

  const elements: React.ReactNode[] = [];
  if (work !== null) {
    elements.push(
      <TranscriptWorkedHead
        key={work.key}
        work={work}
        turnMessages={turnMessages}
        turnInterrupted={turnInterrupted}
        wallMs={wallMs}
        session={session}
      />,
    );
  }
  const lastMessage = messages[messages.length - 1];
  // A compaction turn's assistant reply is Claude Code's canned
  // acknowledgement — redundant beside the quiet "Session compacted" line and
  // the Compaction Summary block the compact note renders. Suppress it so the
  // compaction point reads once, not twice.
  const hasCompactNote = messages.some(
    (m) => m.kind === "system_note" && m.source === "compact",
  );
  const acknowledgements = useCompactAcknowledgements(
    streamingStore,
    turnKey,
    messages,
    hasCompactNote,
  );
  // Where the row's work ends so far: past its last drawn call, or `null`
  // before the first.
  let workFoot: number | null = null;
  for (const message of messages) {
    if (message.kind === "user_message") {
      // Rendered separately by the user row — skip in the assistant body.
      continue;
    }
    if (message.kind === "system_note") {
      if (message.source === "compact") {
        // The compaction point, in place: ONE collapsible session-meta bar
        // ([SessionCompactionEntry], a [SessionBoundary]) marking where the
        // session compacted, the recap one expand away. This inline path fires
        // only for the (rare) turn that carries compaction alongside other
        // assistant content — a compaction-only turn is hoisted out of the
        // assistant attribution entirely by `AssistantTurnCell`. In-turn, so
        // the boundary pulls itself back to the transcript's edge.
        elements.push(
          <SessionCompactionEntry
            key={message.messageKey}
            codeSessionStore={session}
            noteText={message.text}
            inTurn
          />,
        );
        continue;
      }
      if (message.source === "scheduled") {
        // Wake-trigger chip — a subdued marker above the wake turn's
        // assistant content naming what scheduled it, seeded by the
        // reducer from `wake_started.wake_trigger.summary`. A scheduled
        // wake ("loop pacing", a cron's prompt) carries a short label; a
        // background-agent completion carries the agent's full answer,
        // which is markdown. Route the text through `TugMarkdownBlock`
        // so that rich content renders formatted rather than as literal
        // `##`/backtick source — a short label renders identically as a
        // single paragraph. Appearance is CSS-only ([L06]).
        elements.push(
          <div
            key={message.messageKey}
            className="session-card-transcript-wake-trigger"
            data-slot="wake-trigger-chip"
          >
            <TugQuietLine
              icon={<AlarmClock size={16} aria-hidden="true" />}
              layout="block"
              description={
                <TugMarkdownBlock
                  key={`md-${message.text.length}`}
                  initialText={message.text}
                  className="session-card-transcript-wake-trigger-md"
                  findable
                />
              }
              tone="quiet"
            />
          </div>,
        );
        continue;
      }
      if (message.source === "arc") {
        // An arc gesture's quiet line ([P12]), seated inside the turn it
        // narrates — "step 1/3 started" above the work, "step 1/3 closed"
        // below it — so an arc reads as one conversation. The row itself is
        // `ArcNoteLine`, the same component the between-turns seat mounts
        // ([B06]): with a name, a verb, a subject, a glyph and a fallback in
        // play, a second spelling here would drift out of step unseen. The
        // hover title comes with it — this seat had none before.
        elements.push(
          <ArcNoteLine
            key={message.messageKey}
            command={message.command}
            sentence={message.text}
            atMs={message.createdAt}
            className="session-card-transcript-arc-note"
            slot="arc-note"
          />,
        );
        continue;
      }
      if (message.source === "notice") {
        // A turn Tug started itself. It renders as a subdued, visibly
        // non-user row labelled with the subsystem that spoke, so the work
        // that follows has a visible cause and the words are not read as
        // the user's. Same quiet-line substrate as the wake chip above;
        // appearance is CSS-only ([L06]).
        //
        // Only a nameless sender arrives here. The wheel is a participant
        // rather than a subsystem, so its prompts open a `wheel` turn and
        // speak in a `#u` row of their own — see `handleTugNotice`. A quiet
        // line would have made the thing steering the arc read as something
        // the session was quoting.
        //
        // A base-motion notice that carries its outcome as facts is drawn as
        // a receipt instead: the facts are what make it one — the replay or
        // where it stopped, counted and listed rather than told.
        if (message.noticeFacts !== undefined) {
          elements.push(
            <BaseMotionReceiptBlock key={message.messageKey} facts={message.noticeFacts} />,
          );
          continue;
        }
        elements.push(
          <SessionNoticeLine
            key={message.messageKey}
            origin={message.noticeOrigin ?? "tug"}
            text={message.text}
          />,
        );
        continue;
      }
      if (message.source === "stage") {
        // A rotation that caught this turn open: the boundary is genuinely
        // inside the turn's content, so it renders in place. A stage note that
        // CLOSES a turn is hoisted out by `AssistantTurnCell` and never
        // reaches here.
        elements.push(
          <StageDivider
            key={message.messageKey}
            text={message.text}
            facts={message.stageFacts}
            inTurn
          />,
        );
        continue;
      }
      if (message.source === "relocation") {
        // A directory change seated inside an open turn; one that closes a
        // turn is hoisted by `AssistantTurnCell`, like a stage note.
        elements.push(
          <RelocationDivider
            key={message.messageKey}
            relocation={message.relocation}
            inTurn
          />,
        );
        continue;
      }
      // Other system_note sources (`other`) have no renderer yet —
      // skip silently rather than crashing.
      continue;
    }
    if (message.kind === "assistant_thinking") {
      const path = `turn.${turnKey}.message.${message.messageKey}.text`;
      elements.push(
        <WorkedPart key={message.messageKey} foldKey={foldKeyOf(message.messageKey)}>
          <StreamedTextGate
            streamingStore={streamingStore}
            streamingPath={path}
            alwaysMount={message === lastMessage}
          >
            <SessionThinkingBlock
              streamingStore={streamingStore}
              streamingPath={path}
              // Route the fold through the card's expansion state so the
              // search index can resolve it for an unmounted row.
              collapseKey={thinkingCollapseKey(path)}
            />
          </StreamedTextGate>
        </WorkedPart>,
      );
      continue;
    }
    if (message.kind === "assistant_text") {
      if (acknowledgements.has(message.messageKey)) {
        continue;
      }
      const path = `turn.${turnKey}.message.${message.messageKey}.text`;
      // Claude Code's own "you've hit your limit" text, standing in for a
      // reply, draws as a notice rather than prose — and so does a Codex
      // turn refused at its ChatGPT plan's limit or an API key's.
      if (message.apiError !== undefined && isUsageLimitError(message.apiError.error)) {
        elements.push(
          <SessionUsageLimitNotice
            key={message.messageKey}
            apiError={message.apiError}
            streamingStore={streamingStore}
            streamingPath={path}
            messageKey={message.messageKey}
          />,
        );
        continue;
      }
      elements.push(
        <WorkedPart key={message.messageKey} foldKey={foldKeyOf(message.messageKey)}>
          <StreamedTextGate
            streamingStore={streamingStore}
            streamingPath={path}
            alwaysMount={message === lastMessage}
          >
            <AssistantTextBody
              streamingStore={streamingStore}
              streamingPath={path}
              annotation={annotation}
              runScope={message.messageKey}
              commandsFinal={committed}
              sessionId={session.tugSessionId}
              session={session}
            />
          </StreamedTextGate>
        </WorkedPart>,
      );
      continue;
    }
    // Ink messages never appear inside a Claude (user/assistant) turn — each
    // is the sole content of its own ink-origin turn, rendered by the data
    // source's `shell` / `refs` row kinds ([P06]). Skip defensively so this
    // Claude-turn loop's fall-through narrows cleanly to `tool_use`.
    if (message.kind === "shell_exchange" || message.kind === "refs_result") continue;
    // tool_use — render top-level calls only; subagent children are
    // resolved inside their parent's wrapper.
    if (message.parentToolUseId !== undefined) continue;
    // Its input is still to come, so what row it belongs to is not known yet.
    if (rows !== null && !rows.placed.has(message.toolUseId)) continue;
    const headed = rows?.headBefore.get(message.toolUseId);
    if (headed !== undefined) {
      const phases = headed.calls.map((call) =>
        toolCallPhase(call, call.toolUseId === awaitingToolUseId, turnInterrupted),
      );
      elements.push(
        <WorkedPart key={headed.key} foldKey={foldKeyOf(message.messageKey)}>
          {headed.kind === "records" ? (
            <TranscriptRecordsLine row={headed} phases={phases} session={session} />
          ) : (
            <TranscriptRowHead
              row={headed}
              phases={phases}
              checks={checks}
              turnInterrupted={turnInterrupted}
              session={session}
            />
          )}
        </WorkedPart>,
      );
    }
    const taskRun = taskRuns.get(message.messageKey);
    if (taskRun !== undefined) {
      // A folded run's row is the marker's own grammar, so it skips the
      // tool-block chrome the per-call path wraps (collapse handle,
      // meta provider) exactly as the single marker's chrome-less row
      // has no use for it — and a run has N tool_use ids, so there is
      // no one id for that chrome to key on anyway.
      if (taskRun.role === "lead") {
        elements.push(
          <WorkedPart key={message.messageKey} foldKey={foldKeyOf(message.messageKey)}>
            <TaskInlineRunBlock
              state={taskRun.state}
              verb={taskRun.verb}
              members={taskRun.members}
              session={session}
            />
          </WorkedPart>,
        );
        workFoot = elements.length;
      }
      continue;
    }
    const awaiting =
      awaitingToolUseId !== undefined &&
      message.toolUseId === awaitingToolUseId;
    const { Component, props } = dispatchToolCallState(
      message,
      0,
      childrenByParent,
      session,
      awaiting,
      // A question with no answer in a turn that is over was never answered,
      // however the turn ended. Its block knows when it is still open.
      turnInterrupted || (committed && isQuestionCall(message.toolName)),
    );
    // EVERY tool block is collapsible — the header's whole-block chevron
    // is the single fold and the header owns Copy in both states, so a
    // run of tool calls reads uniformly. The per-tool table ([P06]/[P07])
    // governs only the DEFAULT (noisy file/shell tools mount header-only;
    // content tools mount open); the collapse provider owns the boolean
    // (seeded from the card's expansion overrides), so the chrome withholds
    // the body subtree while collapsed and the header keeps tracking phase
    // via its lifecycle dot. The wrap policy is derived from the tool kind,
    // which never changes for a given call, so it is stable across the
    // live→committed transition and mount identity holds ([L26]).
    //
    // The `ToolUseIdContext` provider carries the stable React key
    // (preserving mount identity, [L26]) and a fallback id; the collapse
    // handle also carries `toolUseId`, which the chrome prefers.
    const collapseByDefault = collapseDefaultForMessage(message);
    const row = rows?.rowOf.get(message.toolUseId);
    elements.push(
      <ToolUseIdContext.Provider
        key={message.messageKey}
        value={message.toolUseId}
      >
        <ToolCallMetaProvider
          toolUseId={message.toolUseId}
          toolName={message.toolName}
          status={message.status}
          startedAtMs={message.createdAt}
          toolWallMs={message.toolWallMs}
        >
          <ToolBlockHistoryCollapse
            toolUseId={message.toolUseId}
            defaultCollapsed={collapseByDefault}
            copyText={() => toolCallToMarkdown(message, childrenByParent)}
          >
            <WorkedPart foldKey={foldKeyOf(message.messageKey)}>
              <TranscriptRowMember rowKey={row?.key ?? null} kind={row?.kind ?? null}>
                <Component {...props} />
              </TranscriptRowMember>
            </WorkedPart>
          </ToolBlockHistoryCollapse>
        </ToolCallMetaProvider>
      </ToolUseIdContext.Provider>,
    );
    if (!neverPaints(message)) workFoot = elements.length;
  }

  // The turn's pictures stand at the foot of its work, in no `WorkedPart`, so
  // folding the work leaves them. A row with no calls has no work to stand them
  // under, and a path in its prose opens its own preview.
  if (workFoot !== null) {
    elements.splice(
      workFoot,
      0,
      <TranscriptTurnStrip key="turn-strip" messages={messages} annotation={annotation} />,
    );
  }

  // Empty-run fallback ([D14] — thinking is supplementary, hidden tools
  // paint zero ink [D101]). A committed run that produced no user-facing
  // content would otherwise be attribution chrome over a blank body. A
  // `plumbing` run (only hidden-policy tools) gets a marker per tool so
  // the invisible work reads as a trace; a truly `empty` run gets the
  // canned placeholder. Live rows are skipped — a mid-stream turn may
  // hold only a tool call before its text arrives.
  if (committed) {
    const { fallback, markers } = classifyRunBody(messages);
    if (fallback === "plumbing") {
      for (const label of markers) {
        elements.push(
          <TranscriptRunMarker
            key={`run-marker-${label}`}
            variant="plumbing"
            label={label}
          />,
        );
      }
    } else if (fallback === "empty") {
      elements.push(
        <TranscriptRunMarker
          key="run-marker-empty"
          variant="empty"
          label={EMPTY_RUN_PLACEHOLDER}
        />,
      );
    }
  }

  return <MadeGoodContext.Provider value={madeGoodMarks}>{elements}</MadeGoodContext.Provider>;
};

interface AssistantTurnCellProps extends TugListViewCellProps<SessionTranscriptDataSource> {
  /** Resolved row descriptor — see {@link UserMessageCellProps.row}. */
  row: SessionRowDescriptor;
  /**
   * Per-card `SessionMetadataStore`. Each `AssistantTurnCell` subscribes
   * to it directly via `useSessionModelName` rather than receiving
   * `modelName` as a prop. The subscription is per-cell because
   * threading `modelName` through the renderer lambda would tie the
   * lambda's identity to the metadata snapshot — and a single
   * lambda-identity flip remounts every cell in the window (per
   * the [L26] note on this file's `cellRenderers` map), restarting
   * any in-flight `TugProgressIndicator` wave animation in the assistant
   * row's Z1B chrome. See [Step 20.4.16] Sub-step A for the full
   * diagnosis.
   */
  sessionMetadataStore: SessionMetadataStore;
  codeSessionStore: CodeSessionStore;
  streamingStore: PropertyStore;
  renderTurnTrailing?: TurnTrailingRenderer;
}

const AssistantTurnCell = React.memo(function AssistantTurnCell({
  index,
  row,
  dataSource,
  sessionMetadataStore,
  codeSessionStore,
  streamingStore,
  renderTurnTrailing,
}: AssistantTurnCellProps) {
  // Subscribe to the metadata store HERE in the cell — not at the
  // host — so the model-name read does not flow through the
  // `assistantRenderer` lambda's dependency array. The renderer stays
  // identity-stable across metadata updates, which keeps every
  // cell mounted across the (one-time at session-init, occasional
  // mid-session) `modelName` resolution. [L02] / [L26].
  const modelName = useSessionModelName(sessionMetadataStore);
  // Known-command gate for clickable slash commands in this turn's prose
  // ([L02] via the metadata store's catalog). Subscribed HERE in the cell,
  // like `modelName`, so the host renderer lambda stays identity-stable.
  const annotation = useAnnotationContext(sessionMetadataStore);
  // Address the row by its true session turn ([L02]/[P04]). The assistant
  // row carries one `#a{turn}` address on its attribution row (a wake/cron
  // turn is the assistant speaking, so it is `#a` too); the inline messages
  // of the turn carry none.
  const turnNumber = useTurnNumber(
    codeSessionStore,
    dataSource.localTurnIndexForRow(index),
    row.turnKey,
  );
  // Durable badge address ([P09]): session-true turn + within-turn run ordinal.
  // A merged turn's later assistant runs get `.2`, `.3`; the first stays `#a{turn}`.
  const address = {
    speaker: "assistant" as const,
    turn: turnNumber,
    sub: dataSource.withinTurnOrdinalForRow(index),
  };
  const shareMark = useShareTurnMark(row);
  const shareFromHere = useShareFromHereEntries(row);
  // A shared page has no scroller, so its entries set the attribution in flow.
  const inSharePicture = React.useContext(SharePictureContext);
  // On a share page the card's own figures win, as the turn number does.
  const sharedTokens = useContext(ShareTurnTokensContext)?.get(row.turnKey ?? "");
  // `turnKey` is set for every assistant row by `rowAt`. The fallback
  // throws in dev (data-source contract violation) and falls back to
  // an index-scoped string in prod so different rows can't
  // cross-pollinate per-turn paths if the contract is silently
  // violated downstream.
  if (row.turnKey === undefined && process.env.NODE_ENV !== "production") {
    throw new Error(
      `AssistantTurnCell: row.turnKey missing at index=${index}. ` +
        `SessionTranscriptDataSource.rowAt must set turnKey on every assistant row.`,
    );
  }
  const turnKey = row.turnKey ?? `missing-${index}`;
  // Committed-ness is "a TurnEntry exists for this row" — derived
  // from data, not from a separate kind enum. Using `row.turn` keeps
  // the branching tied to the actual payload the cell needs, so
  // there's no opportunity for kind and payload to disagree.
  const turn = row.turn;
  const isCommitted = turn !== undefined;
  // This assistant row renders one maximal non-user run of its turn
  // (Spec S01) — a single-assistant turn has one run spanning the whole
  // turn; a merged turn splits into a run per `user_message` boundary.
  // The data source hands us the stable full-array reference plus the
  // `[messageStart, messageEnd)` slice indices, so we slice here
  // (memoized on the array + bounds) rather than carry a fresh array on
  // the descriptor — keeping the memo gate reference-stable for
  // committed rows.
  const allMessages = turn?.messages ?? row.activeTurn?.messages ?? NO_MESSAGES;
  const messageStart = row.messageStart ?? 0;
  const messageEnd = row.messageEnd ?? allMessages.length;
  const messages = useMemo(
    () => allMessages.slice(messageStart, messageEnd),
    [allMessages, messageStart, messageEnd],
  );
  // A stage divider that CLOSES a turn is a boundary between turns, not a
  // thing the turn did: the runner rotates at idle, so the note is seated on
  // the last committed turn and lands as its final message. Rendered in the
  // body it read as the closing turn's own last act, above that turn's OK ·
  // duration · tokens footer — a turn that said "the review opens when this
  // turn ends" and then showed the review's milepost inside itself. So it is
  // hoisted out of the body and rendered below the footer, where the next
  // stage's first turn follows it.
  //
  // A note that is NOT last stays in the body: the rotation caught a turn
  // open, and the boundary really is inside that turn's content.
  // A directory-change note is the same kind of boundary and hoists the same
  // way.
  const closingBoundaryNote = useMemo(() => {
    const last = messages[messages.length - 1];
    return last !== undefined &&
      last.kind === "system_note" &&
      (last.source === "stage" || last.source === "relocation")
      ? last
      : null;
  }, [messages]);
  const bodyMessages = useMemo(
    () => (closingBoundaryNote === null ? messages : messages.slice(0, -1)),
    [messages, closingBoundaryNote],
  );
  // The bracket's last assistant run is the per-turn end-state / badge /
  // live-indicator anchor ([P02]): committed end-state chrome (Z1B), the
  // in-flight indicator (Z1C) and the pending-dialog slots all ride this one
  // row, so a merged turn shows them once (after the continuation), not per
  // run.
  const isLastAssistant = row.isLastAssistantOfTurn ?? false;
  const showsTurnTime = useSyncExternalStore(
    transcriptViewStore.subscribe,
    () => transcriptViewStore.getSnapshot().turn_time,
  );
  // Full-turn markdown for the Z1B COPY affordance — every tool
  // call's input/output followed by the assistant prose. Serialized
  // once per committed turn (the turn is frozen post-commit, so the
  // memo runs a single time). `undefined` for the in-flight row,
  // which keeps COPY suppressed until the turn commits.
  // Lazy: build the full-turn markdown only when Copy is pressed,
  // never eagerly at render. `undefined` keeps Copy suppressed for the
  // in-flight row.
  const copyMarkdown = useMemo(
    () => (turn !== undefined ? () => turnEntryToMarkdown(turn) : undefined),
    [turn],
  );
  const timestamp =
    turn !== undefined ? formatTranscriptTimestamp(turn.endedAt) : undefined;

  // Permission + question slots — both are *pending-only* live input
  // forms rendered at the body foot. Permissions leave no committed
  // record (Step 3.5 removed the recorded chrome — see
  // `#step-3-5` in `arc/archive/dev-interactive-dialogs.md` — because
  // JSONL has no durable artifact to reconstruct one from); questions
  // round-trip through tool_use/tool_result so their recorded state
  // lives in the `AskUserQuestionToolBlock` at the tool_use position,
  // not here. Both subscriptions GATE on `isCommitted`: a committed
  // cell never hosts a live dialog of either kind, so the closure
  // returns stable `null` and `useSyncExternalStore`'s Object.is
  // comparison skips the re-render entirely after commit.
  const pendingApproval = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () =>
        isCommitted ? null : codeSessionStore.getSnapshot().pendingApproval,
      [codeSessionStore, isCommitted],
    ),
  );
  const pendingQuestion = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () =>
        isCommitted ? null : codeSessionStore.getSnapshot().pendingQuestion,
      [codeSessionStore, isCommitted],
    ),
  );

  // Build the dialog elements *every render* (no `useMemo` over the
  // React element). Caching React elements inside `useMemo` freezes
  // the `Component` reference returned by `dispatchRenderInput` — so
  // when Vite's Fast Refresh swaps `PermissionDialog` /
  // `QuestionDialog` for a new function, the cached element's `type`
  // would still point at the *old* component and the chrome would
  // stop surviving HMR. The inline build pattern mirrors what
  // `TranscriptToolCalls` does for tool blocks.
  //
  // The SDK only opens one `control_request_forward` at a time, so at
  // most one of the two slots is ever non-null on the same render.
  let permissionSlot: React.ReactNode = null;
  if (
    !isCommitted &&
    isLastAssistant &&
    pendingApproval !== null &&
    !pendingApproval.is_question
  ) {
    const { Component, props } = dispatchRenderInput(
      { kind: "permission", request: pendingApproval },
      { store: streamingStore, session: codeSessionStore },
    );
    permissionSlot = (
      <Component
        key={pendingApproval.request_id || "permission"}
        {...props}
      />
    );
  }
  // A pending QUESTION no longer renders at the body foot — the
  // `AskUserQuestionToolBlock` owns its live surface in place at the
  // tool_use position (it morphs the same `BlockChrome` from the live
  // wizard to the durable Q&A artifact on answer). `pendingQuestion` is
  // still read above, but only to id-join the live row's `awaiting`
  // lifecycle dot (see `awaitingToolUseId` below). Only the permission
  // forward still mounts a foot-slot dialog.

  // Reconstruct any selection in this row ([P03]), in the two forms a
  // rendered row copies in: plain text for Copy and ⌘C, markdown for Copy
  // as Markdown. The hook live-refs both so a copy always runs the latest
  // one without destabilizing the handler identity.
  const resolveCopyMarkdown = useCallback<CopyMarkdownResolver>(
    (bodyEl, selection) => selectionToTranscriptSubstrate(selection, bodyEl),
    [],
  );
  const resolveCopyPlain = useCallback<CopyPlainResolver>(
    (bodyEl, selection) => selectionToTranscriptPlainSubstrate(selection, bodyEl),
    [],
  );
  const insertTarget = useSessionPromptInsertTarget(codeSessionStore);
  const { ResponderScope, cellProps, bodyRef, menu } = useTranscriptCellMenu({
    resolveCopyMarkdown,
    resolveCopyPlain,
    insertTarget,
    turnEntries: shareFromHere,
  });

  // A compaction-only turn (a `/compact`, or an auto-compact boundary) is not
  // the model speaking — it is a session-meta event. Render it as a standalone
  // marker bar OUTSIDE the assistant attribution (no `Opus 4.8 · 1M` / `#a`
  // header, no Z1B end-state), so the transcript reads it as a boundary rather
  // than a turn. The turn qualifies when its only content is the compact
  // `system_note`, ignoring the user's `/compact` command (rendered by the
  // separate user row) and Claude Code's canned acknowledgement of the
  // compaction ({@link COMPACT_ACKNOWLEDGEMENTS}).
  const compactNote = messages.find(
    (m) => m.kind === "system_note" && m.source === "compact",
  );
  const acknowledgements = useCompactAcknowledgements(
    streamingStore,
    turnKey,
    messages,
    compactNote !== undefined,
  );
  const isCompactionOnlyTurn =
    compactNote !== undefined &&
    messages.every(
      (m) =>
        m.kind === "user_message" ||
        (m.kind === "system_note" && m.source === "compact") ||
        (m.kind === "assistant_text" && acknowledgements.has(m.messageKey)),
    );
  if (
    isCompactionOnlyTurn &&
    compactNote !== undefined &&
    compactNote.kind === "system_note"
  ) {
    return (
      <ResponderScope>
        <div {...cellProps}>
          <div
            ref={(el) => {
              bodyRef.current = el;
            }}
          >
            <SessionCompactionEntry
              codeSessionStore={codeSessionStore}
              noteText={compactNote.text}
            />
          </div>
        </div>
        {menu}
      </ResponderScope>
    );
  }

  return (
    <ResponderScope>
      <AnnotationScope value={annotation}>
      <div {...cellProps} className="session-card-transcript-assistant-turn">
        <TugTranscriptEntry
          participant="assistant"
          pinHeader={!inSharePicture}
          identifier={
            modelName ? formatModelLabel(modelName) : ASSISTANT_DEFAULT_IDENTIFIER
          }
          timestamp={
            timestamp === "" || timestamp === undefined ? undefined : timestamp
          }
          address={address}
          mark={shareMark}
          body={
            // Body order — per [D07] sequence substrate, the wire's
            // arrival order drives the visual order. The renderer
            // iterates `messages` (committed or in-flight) and
            // dispatches each kind to its inline surface:
            //
            //   - `assistant_thinking` → `SessionThinkingBlock`,
            //     subscribed to the Message's per-Message streaming
            //     path (`turn.${turnKey}.message.${messageKey}.text`).
            //   - `tool_use` (top-level only — subagent children are
            //     resolved inside their parent's `AgentTranscriptBlock`
            //     via the `childToolCallsByParent` map) → tool block
            //     resolved via `dispatchToolCallState`.
            //   - `assistant_text` → `TugMarkdownBlock`, subscribed to
            //     the same per-Message path shape.
            //   - `user_message` is rendered by the separate user row;
            //     skipped here.
            //   - `system_note` lands in Step 8 (no instances yet).
            //
            // After the message list, the live-only permission slot
            // and question slot sit at the body foot — at most one is
            // ever non-null on the same render (the SDK only opens
            // one `control_request_forward` at a time). Slot keys
            // (`request.request_id`) are stable, so
            // React-reconciliation mount identity ([L26]) is
            // preserved across the dialog's pending → null
            // transition without remount.
            //
            // Subagent nesting ([#step-17-5]): the iteration skips
            // tool_use Messages whose `parentToolUseId` is set — they
            // render inside their parent's `AgentTranscriptBlock`.
            // `childToolCallsByParent` is the partition map threaded
            // into every top-level tool dispatch.
            <div ref={(el) => { bodyRef.current = el; }}>
              <CodeRowBody
                messages={bodyMessages}
                turnMessages={allMessages}
                turnKey={turnKey}
                streamingStore={streamingStore}
                session={codeSessionStore}
                annotation={annotation}
                awaitingToolUseId={
                  // Id-join the live pending dialog to its tool row so
                  // that row's lifecycle dot reads `awaiting` ([Q01]).
                  // Permission and question forwards both carry
                  // `tool_use_id`; whichever is live wins.
                  pendingApproval?.tool_use_id ??
                  pendingQuestion?.tool_use_id ??
                  undefined
                }
                turnInterrupted={
                  // A committed turn that didn't end `complete` (Stop,
                  // error, transport-lost) left any still-`pending` tool
                  // call without a result — its dot must read
                  // `interrupted`, not stay stuck `in_flight` ([D03]).
                  // The in-flight row (`turn === undefined`) is never
                  // interrupted: it's genuinely still running.
                  turn !== undefined && turn.turnEndReason !== "complete"
                }
                committed={isCommitted}
                workFolded={row.workFolded}
                wallMs={
                  // A turn the user spoke in has several of these rows, and
                  // its time is no one row's.
                  turn !== undefined && isLastAssistant && address.sub === 0 && turn.wallClockMs > 0
                    ? turn.wallClockMs
                    : undefined
                }
              />
              {permissionSlot}
              {showsTurnTime && turn !== undefined && isLastAssistant ? (
                <TranscriptTurnTime turn={turn} streamingStore={streamingStore} session={codeSessionStore} />
              ) : null}
            </div>
          }
          inflightFooter={
            // SessionZ1C — the now line ([D97]). Mounted only on the
            // in-flight assistant row (`!isCommitted`); every other row
            // passes `null` and the `inflightFooter` slot doesn't render,
            // so no other row wakes on each snapshot dispatch.
            !isCommitted && isLastAssistant ? (
              <SessionZ1C codeSessionStore={codeSessionStore} />
            ) : null
          }
          trailing={
            (() => {
              // Z1B — committed-end-state aggregate per [D19].
              // Rendered only when the turn has committed; the
              // in-flight indicator (SessionZ1C) lives in the
              // `inflightFooter` slot above this one and has its
              // own lifecycle. Trailing chrome (placement-
              // experiment renderer) still renders alongside Z1B
              // for both phases.
              const trailing =
                renderTurnTrailing !== undefined && row.turnKey !== undefined
                  ? renderTurnTrailing({
                      turnKey: row.turnKey,
                      half: "assistant",
                      turn: row.turn,
                    })
                  : null;
              const hasTrailing = trailing !== null && trailing !== undefined;
              // Z1B is the committed-turn end-state aggregate — it
              // rides only the bracket's last assistant row ([P02]), so
              // a merged turn shows it once (after the continuation).
              const showZ1B = isCommitted && isLastAssistant;
              if (!showZ1B && !hasTrailing) {
                // Nothing to render in the controls slot — return
                // `undefined` so the primitive doesn't even render
                // the wrapper (no margin-top consumed).
                return undefined;
              }
              return (
                <>
                  {showZ1B ? (
                    <SessionZ1B
                      participant="assistant"
                      turn={turn}
                      perTurnTokens={sharedTokens?.tokens ?? row.perTurnTokens}
                      agentTokens={sharedTokens?.agentTokens ?? row.agentTokens}
                      bodyText={copyMarkdown}
                      shareEntryKey={shareEntryKeyForRow(row) ?? undefined}
                    />
                  ) : null}
                  {hasTrailing ? trailing : null}
                </>
              );
            })()
          }
        />
        {/* Below the footer, so the boundary reads between the turns rather
            than inside the one it closes. */}
        {closingBoundaryNote === null ? null : closingBoundaryNote.source === "relocation" ? (
          <RelocationDivider relocation={closingBoundaryNote.relocation} />
        ) : (
          <StageDivider
            text={closingBoundaryNote.text}
            facts={closingBoundaryNote.stageFacts}
          />
        )}
      </div>
      {menu}
      </AnnotationScope>
    </ResponderScope>
  );
}, transcriptCellPropsEqual);


// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

export interface SessionTranscriptHostProps {
  /**
   * Owning card id — keys the replay progress strip's resume display
   * metadata read (`getResumeDisplayMetadata`).
   */
  cardId: string;
  codeSessionStore: CodeSessionStore;
  /** Per-card shell session — the shell rows' Share gesture parks its
   *  composed text here for the prompt entry to consume ([P08]). */
  shellSessionStore: ShellSessionStore;
  /** Per-card refs session — the refs rows' Cancel stops the run in flight
   *  ([P04]); the run's state itself arrives on the row's message. */
  refsSessionStore: RefsSessionStore;
  /** Staged-context queue — the shell rows' Add-to-context toggle stages an
   *  exchange to ride the next `❯` submission ([P08], staged variant). */
  pendingContextStore: PendingContextStore;
  sessionMetadataStore: SessionMetadataStore;
  /**
   * Per-card transcript-settings store. The host binds it to the
   * `.session-card-transcript` root via `useLayoutEffect` so the store's
   * CSS custom properties cascade onto the whole transcript subtree
   * without round-tripping through React state ([L06] / [L22]).
   */
  transcriptStore: TranscriptSettingsStore;
  /**
   * `⌕`-route Find session (shared with the prompt entry). The host owns the
   * whole-transcript index, runs the search over it, paints matches via the
   * Custom-Highlight painter, and scrolls + flashes the active match.
   */
  findSession: FindSession;
  /**
   * Whether the card's find bar is open. The whole-transcript find index is
   * built only while it is: a closed bar has no query to search, and the
   * index's rebuild walks every row on every store publish, which under
   * streaming is every frame.
   */
  findOpen: boolean;
  /**
   * Z1 — per-turn trailing slot renderer. Invoked once per row half:
   *   - on the user row at the trailing edge (next to the copy button)
   *   - on the assistant row at the trailing edge (next to the copy button)
   * The renderer is placement-agnostic; the host wires the same
   * callback twice per turn, keyed by `half`. Returning `null` from
   * either invocation leaves the corresponding row's trailing edge
   * unchanged.
   */
  renderTurnTrailing?: TurnTrailingRenderer;
  /**
   * The live-edge slot — an element rendered after the last row, inside the
   * scroller, so it scrolls with the conversation and sits directly above the
   * composer at rest. Un-indexed (it takes no row slot and perturbs no anchor
   * math), and deliberately generic: it holds whatever the card needs to put
   * at the live edge, which today is the landing arc's live narration — the
   * join register, pinned beneath every row while messages still stream in
   * above it.
   */
  liveEdgeContent?: React.ReactNode;
  /**
   * The card's share mode. While it is on, each selectable turn's first row
   * shows a check; absent, no row ever does.
   */
  shareTurnsStore?: ShareTurnsStore;
}

/**
 * Signature of the Z1 per-turn trailing slot renderer. The same
 * callback is invoked once per row half per turn; consumers branch
 * on `half` to vary content between user / assistant rows.
 */
export type TurnTrailingRenderer = (
  context: TurnTrailingContext,
) => React.ReactNode;

/**
 * Context handed to the Z1 per-turn trailing slot renderer. `turn` is
 * `undefined` for in-flight rows and for the live user row submitted
 * but not yet committed; consumers that need committed-only data
 * branch on `turn !== undefined`.
 */
export interface TurnTrailingContext {
  /** Stable per-turn key — matches `row.turnKey` in the data source. */
  turnKey: string;
  /** Which half of the turn is asking for trailing content. */
  half: "user" | "assistant";
  /** Committed turn entry, when present. */
  turn?: import("@/lib/code-session-store").TurnEntry;
}

/**
 * Imperative handle exposed via `forwardRef`. The session-card holds this
 * to drive a deliberate "jump to latest" on submit — the transcript is
 * a split-pane *sibling* of the prompt entry, so a bubbling DOM event
 * can't reach the inner list view; the parent threads the gesture
 * through this handle instead.
 */
export interface SessionTranscriptHandle {
  /**
   * Scroll the transcript to the bottom of content and re-engage
   * follow-bottom. Thin pass-through to the inner `TugListView`'s
   * `scrollToBottom`.
   */
  scrollToBottom(options?: { animated?: boolean }): void;

  /**
   * Scroll the transcript to the very top (Home). Thin pass-through to
   * the inner `TugListView`'s `scrollToTop`, which disengages
   * follow-bottom before landing at the top.
   */
  scrollToTop(): void;

  /**
   * Scroll the transcript so the row at `index` is in view. Thin
   * pass-through to the inner `TugListView`'s `scrollToIndex`. The
   * Z2 telemetry popovers drive this to jump to a turn the user
   * clicked by its `#NNNN` number; out-of-range indices clamp to
   * first / last (the list view's own tolerance).
   */
  scrollToIndex(
    index: number,
    options?: { block?: ScrollLogicalPosition; animated?: boolean },
  ): void;

  /**
   * Stop following the transcript's end, on behalf of a named `source`: for a
   * jump that must hold while the view is resized or a turn streams. Thin
   * pass-through to the inner `TugListView`'s `disengageFollowBottom`.
   */
  disengageFollowBottom(source: string): void;

  /**
   * Step the transcript one turn (one entry) up or down. Thin
   * pass-through to the inner `TugListView`'s `pageByEntry`. The dev
   * card binds Opt-Cmd-Up / Opt-Cmd-Down at the card root to this, so
   * turn navigation works from anywhere focus sits in the card — the
   * transcript region, the prompt editor, the status bar.
   */
  pageByEntry(direction: "up" | "down"): void;

  /**
   * Record where the reader is, so the next search lands there rather than
   * at match zero. Called by the card as find OPENS — before the bar mounts
   * and before any query exists — because the viewport the anchor describes
   * is the one the user is looking at now, not the one left after a landing
   * moved them.
   *
   * `"viewport"` takes the bottom-most visible row; `"selection"` takes the
   * row holding the document selection (⌘E), falling back to the viewport
   * rule when the selection is not inside a mounted row.
   */
  captureFindAnchor(source: "viewport" | "selection"): void;
}

/** The find index while find is closed: nothing to search, built once. */
const CLOSED_FIND_INDEX: RowSegment[][] = [];

export const SessionTranscriptHost = forwardRef<
  SessionTranscriptHandle,
  SessionTranscriptHostProps
>(function SessionTranscriptHost(
  {
    cardId,
    codeSessionStore,
    shellSessionStore,
    refsSessionStore,
    pendingContextStore,
    sessionMetadataStore,
    transcriptStore,
    findSession,
    findOpen,
    renderTurnTrailing,
    liveEdgeContent,
    shareTurnsStore,
  },
  ref,
) {
  const dataSource = useSessionTranscriptDataSource(codeSessionStore);
  // One value for the card's lifetime, so no cell re-renders on its account.
  const shareTurns = useMemo<ShareTurnsContextValue | null>(
    () =>
      shareTurnsStore === undefined ? null : { store: shareTurnsStore, codeSessionStore },
    [shareTurnsStore, codeSessionStore],
  );
  // Every asset the transcript can preview, in order — what a thumbnail's
  // lightbox walks. One source for the card's life ([L02]); the paths in the
  // text are read through the transcript's own resolver, which moves with
  // the cwd, so the source reads it through a ref.
  const walkAnnotation = useAnnotationContext(sessionMetadataStore);
  const walkAnnotationRef = useRef(walkAnnotation);
  walkAnnotationRef.current = walkAnnotation;
  const transcriptPreviews = useMemo(
    () => transcriptPreviewSource(codeSessionStore, () => walkAnnotationRef.current),
    [codeSessionStore],
  );
  const streamingStore = codeSessionStore.streamingDocument;

  // [DT10] transcript-replay paint gate. While the card's lifecycle
  // `state` is REPLAYING — the JSONL replay window bracketed by
  // `replay_started` / `replay_complete` — the reducer keeps
  // committing replayed turns to the data source one `turn_complete`
  // at a time, and the inner `TugListView` re-renders as usual. What
  // changes is purely visual: the list's `concealed` prop (and a
  // `data-replaying` attribute on the host root, which no stylesheet reads:
  // it is the mark the app-tests wait on for the replay's end) holds the
  // list's paint dark across the whole window, so the user never
  // watches the transcript accumulate turn-by-turn while the viewport
  // chases the live edge (the restore FOUC). At `replay_complete` the
  // state leaves `replaying`, the attribute drops, and the
  // fully-reconstructed transcript paints exactly once, at the
  // restored scroll anchor. The subtree is never unmounted — only
  // paint is gated ([L06]) — so the host keeps mount identity ([L26])
  // and the inner list view's height index stays measured (the gate
  // is `visibility`, not `display`, precisely so `ResizeObserver`
  // keeps sizing cells underneath). `state` is read from the
  // lifecycle hook, never `phase` directly ([L02]).
  const lifecycle = useLifecycleState(codeSessionStore);
  const isReplaying = lifecycle.state === "replaying";

  // The row holding the dialog the session waits on — a permission or
  // question in the live turn, or an arc's question on its stop receipt —
  // is the list's modal cell: every other row dims and goes inert, and the
  // jump-to-bottom affordance stands down. The arc's question is the card's
  // reading (`PendingArcQuestionContext`), the same one its composer stands
  // down on, so the two cannot disagree.
  const heldArcQuestion = useContext(PendingArcQuestionContext);
  const heldArcExchangeId = heldArcQuestion?.exchangeId ?? null;
  const modalCell = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () => dataSource.modalRowId(heldArcExchangeId),
      [dataSource, heldArcExchangeId],
    ),
  );

  // A load-previous bracket is also `replaying`, but the existing
  // content must stay visible (older turns prepend above it) — so the
  // [DT10] blank-and-reveal gate is suppressed for it. [L02]
  const loadingPrevious = useSyncExternalStore(
    codeSessionStore.subscribe,
    () => codeSessionStore.getSnapshot().loadingPrevious,
  );
  // So is a catch-up over a transcript already restored: the paint gate
  // hides a transcript while it is built, and blanking one the user is
  // reading makes the card wink out for the length of the bracket. [L02]
  const everReplayed = useSyncExternalStore(
    codeSessionStore.subscribe,
    () => codeSessionStore.getSnapshot().replayEverCompleted,
  );

  // Batch-load freeze for the inner list's per-commit scroll battery
  // ([L04] settle handshake). `loadActive` is true across every replay
  // window of a resumed card: the cold restore, a catch-up over a card
  // already restored, and every "load previous" bracket. It is wider than
  // the Z0 load-control bar's own flag, which a catch-up does not raise.
  // It drops at `replay_complete`, but the list
  // then mounts the whole batch and settles every cell's measured height
  // over the next few commits; running the pin / anchor-writer on each of
  // those forces a full-transcript layout repeatedly. `settlingAfterLoad`
  // bridges from `loadActive` falling until the list raises `listViewDidSettleBatch`
  // (its ResizeObserver has delivered the batch's heights), so the freeze
  // spans the load *and* its settle. The union is handed to the list as
  // `batchLoading`.
  const loadActive = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => {
      const s = codeSessionStore.getSnapshot();
      return (
        s.loadingPrevious ||
        deriveColdRestoreActive(s) ||
        (s.phase === "replaying" && s.sessionMode === "resume" && s.lastError === null)
      );
    }, [codeSessionStore]),
  );
  // The Z0 strip is a RESUME surface. Its whole content is the load window —
  // "Turns displayed X of Y" plus the "Load N more" action — and a session
  // opened `new` has no window to page: nothing was replayed, nothing is
  // older, so the strip can only ever render empty. An empty chrome strip
  // under the masthead reads as a broken control, so a new session gets no
  // strip at all. `sessionMode` is fixed for the store's lifetime (a re-bind
  // constructs a fresh store), so this never flips mid-card and the "the
  // strip never mounts/unmounts, so the transcript never hops" property
  // holds within a card. [L02]
  const showZ0Strip = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () => codeSessionStore.getSnapshot().sessionMode === "resume",
      [codeSessionStore],
    ),
  );
  const showsSessionHead = useSyncExternalStore(
    transcriptViewStore.subscribe,
    () => transcriptViewStore.getSnapshot().session_head,
  );
  const [settlingAfterLoad, setSettlingAfterLoad] = useState(false);
  const prevLoadActiveRef = useRef(loadActive);
  useLayoutEffect(() => {
    if (prevLoadActiveRef.current && !loadActive) setSettlingAfterLoad(true);
    prevLoadActiveRef.current = loadActive;
  }, [loadActive]);
  // Settle-phase timer ([L04] handshake). `replay_render` measures the
  // backend replay window (`replay_started` → `replay_complete`) and stops
  // BEFORE the list mounts and settles its heights — exactly the phase that
  // dominates the felt cost. `settleStartRef` is stamped at the reveal (the
  // commit where the list first mounts; see `listMounted` below) and read
  // when the list raises `listViewDidSettleBatch`, surfacing the reveal→settled
  // duration in the dev panel so the post-reveal settle is measurable.
  const settleStartRef = useRef<number | null>(null);
  const handleFirstSettle = useCallback(() => {
    // The reveal is over: the restore gate lets go of this card.
    codeSessionStore.notifyColdRevealSettled();
    setSettlingAfterLoad(false);
    const start = settleStartRef.current;
    if (start !== null) {
      settleStartRef.current = null;
      const ms = Date.now() - start;
      const tugSessionId = codeSessionStore.getSnapshot().tugSessionId;
      const summary = { tug_session_id: tugSessionId, ms };
      logSessionLifecycle("perf.transcript_settle", summary);
      tugDevLogStore.info("perf", "transcript_settle", summary);
    }
  }, [codeSessionStore]);
  // The list reports its batch settle through its delegate ([L04]).
  const listDelegate = useMemo<TugListViewDelegate>(
    () => ({ listViewDidSettleBatch: handleFirstSettle }),
    [handleFirstSettle],
  );
  const batchLoading = loadActive || settlingAfterLoad;

  // Lab-only A/B arm for the tile ledger (scrolling-memory-diet §G2): the
  // harness flips `transcriptEvictionDisabled` through `window.__tug`, and
  // the store notify re-renders this card with `evictOffscreen` withheld.
  const { transcriptEvictionDisabled } = useSyncExternalStore(
    labFlags.subscribe,
    labFlags.getSnapshot,
  );

  // Suspend per-card state persistence for the WHOLE load — the replay
  // window (`isReplaying`, before the list even mounts) through the
  // post-reveal settle (`batchLoading`). The card's debounced [A9] save
  // fires as scroll / region-scroll / content churn, and
  // `flushDirtyCardStates` would `fetch` per dirty card on the same thread
  // the load needs — pure waste, since the position is being restored, not
  // authored. Spanning from `isReplaying` matters: a save SCHEDULED during
  // the replay window would otherwise fire its flush ungated after the gate
  // (held only across the settle) released. The dirty state persists on the
  // next ungated `setCardState` or the will-phase sync flush.
  const deck = useCardDeck();
  const cardSaveGateActive = isReplaying || batchLoading;
  useLayoutEffect(() => {
    if (!cardSaveGateActive) return;
    const resume = deck.suspendCardStateSaves?.();
    return resume;
  }, [cardSaveGateActive, deck]);

  // Perf instrumentation — pure observability, no behavior. On the
  // commit where the [DT10] replay gate drops (`isReplaying` flips
  // false), this layout effect runs synchronously post-commit: the
  // wall-clock delta from the store's replay-window start IS the
  // "Open → transcript committed" number, and the parse-counter
  // delta across the window is the `perf.row_parse` replay leg. The
  // effect reads the store's dev accessor imperatively (effects may
  // read stores directly; [L02] governs render-path reads) and emits
  // to the session-lifecycle grep stream + the dev-panel log.
  const wasReplayingRef = useRef(false);
  const parseBaselineRef = useRef<RowParseCountersSnapshot | null>(null);
  useLayoutEffect(() => {
    const was = wasReplayingRef.current;
    wasReplayingRef.current = isReplaying;
    if (!was && isReplaying) {
      parseBaselineRef.current = snapshotRowParseCounters();
      return;
    }
    if (was && !isReplaying) {
      const lastReplay = codeSessionStore._getPerfForDevPanel().lastReplay;
      const tugSessionId = codeSessionStore.getSnapshot().tugSessionId;
      const renderSummary = {
        tug_session_id: tugSessionId,
        ms: lastReplay !== null ? Date.now() - lastReplay.startedAtMs : -1,
        rows: dataSource.numberOfItems(),
      };
      logSessionLifecycle("perf.replay_render", renderSummary);
      tugDevLogStore.info("perf", "replay_render", renderSummary);
      const base = parseBaselineRef.current;
      parseBaselineRef.current = null;
      const now = snapshotRowParseCounters();
      const parseSummary = {
        tug_session_id: tugSessionId,
        parses: now.parses - (base?.parses ?? 0),
        cacheHits: now.cacheHits - (base?.cacheHits ?? 0),
        memoHits: now.memoHits - (base?.memoHits ?? 0),
        maxParsesPerIdentity: now.maxParsesPerIdentity,
      };
      logSessionLifecycle("perf.row_parse", parseSummary);
      tugDevLogStore.info("perf", "row_parse", parseSummary);
    }
  }, [isReplaying, codeSessionStore, dataSource]);

  // One renderer per kind ([L26] — renderer reference is the third
  // identity input React reconciles against; distinct lambdas count
  // as distinct component types). With the data source unified to a
  // single `"assistant"` kind for assistant rows (no separate
  // `"code-streaming"` / `"code-committed"`), this map structurally
  // cannot hold two entries for the same row — eliminating the
  // lambda-identity trap that would otherwise re-mount the cell
  // wrapper at `turn_complete` and trigger a user-visible scroll
  // jump. The `useCallback` is what keeps the reference stable
  // across re-renders of this component; rebuilding it inline in the
  // `cellRenderers` literal would defeat L26 just as surely as a
  // second lambda for a second kind would. The `AssistantTurnCell`
  // component branches internally on `row.turn !== undefined` for
  // the chrome differences that genuinely vary by phase (timestamp,
  // copy button, interrupted badge, permission-record vs
  // live-dialog source).
  //
  // **Deps discipline ([Step 20.4.16] Sub-step A).** The four store
  // refs (`codeSessionStore`, `sessionMetadataStore`, `streamingStore`,
  // `renderTurnTrailing`) are all stable for the card's lifetime:
  //   - `codeSessionStore` / `sessionMetadataStore` come from
  //     `useSessionCardServices`, scoped to the card mount.
  //   - `streamingStore` is `codeSessionStore.streamingDocument`,
  //     `readonly` and assigned once in the store's constructor.
  //   - `renderTurnTrailing` is a prop the card owner supplies and
  //     holds stable; no caller churns it during streaming.
  // The renderer therefore never re-creates in steady state. Adding a
  // dep that DOES churn (the pre-20.4.16 `modelName` was exactly such
  // a dep — flipped from `null` to the resolved value on `system_init`)
  // would remount every cell in the window on each churn, restarting
  // any in-flight `TugProgressIndicator` wave animation. Per-cell metadata
  // reads happen INSIDE `AssistantTurnCell` via `useSessionModelName` so the
  // renderer lambda stays inert.
  // Each renderer resolves the typed row descriptor HERE (`rowAt` is
  // memoized per snapshot, so the per-render cost is a binary search)
  // and passes it as a prop. The prop is what makes the cells'
  // `React.memo` gate work: the comparator sees the PREVIOUS render's
  // row data against the new row's — an imperative `rowAt` read
  // inside the cell could never expose that delta to a comparator.
  const assistantRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <AssistantTurnCell
          {...p}
          row={row}
          sessionMetadataStore={sessionMetadataStore}
          codeSessionStore={codeSessionStore}
          streamingStore={streamingStore}
          renderTurnTrailing={renderTurnTrailing}
        />
      );
    },
    [sessionMetadataStore, codeSessionStore, streamingStore, renderTurnTrailing],
  );
  const userRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <UserMessageCell
          {...p}
          row={row}
          renderTurnTrailing={renderTurnTrailing}
          codeSessionStore={codeSessionStore}
          sessionMetadataStore={sessionMetadataStore}
        />
      );
    },
    [codeSessionStore, renderTurnTrailing, sessionMetadataStore],
  );
  // `codeSessionStore` is stable for the card's lifetime (same as the
  // `assistantRenderer` deps note above), so `ghostRenderer` stays a stable
  // reference — the [L26] discipline the `user` / `code` renderers
  // follow.
  const ghostRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <GhostRowCell
          {...p}
          row={row}
          codeSessionStore={codeSessionStore}
        />
      );
    },
    [codeSessionStore],
  );
  // Stable for the card's lifetime for the same reason as `ghostRenderer`.
  const heldRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <HeldPromptCell
          {...p}
          row={row}
          codeSessionStore={codeSessionStore}
        />
      );
    },
    [codeSessionStore],
  );
  const shellRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <ShellTurnCell
          {...p}
          row={row}
          codeSessionStore={codeSessionStore}
          shellSessionStore={shellSessionStore}
          pendingContextStore={pendingContextStore}
          sessionMetadataStore={sessionMetadataStore}
        />
      );
    },
    [codeSessionStore, shellSessionStore, pendingContextStore, sessionMetadataStore],
  );
  const refsRenderer = useCallback<
    TugListViewCellRenderer<SessionTranscriptDataSource>
  >(
    (p) => {
      const row = p.dataSource.rowAt(p.index);
      return (
        <RefsTurnCell
          {...p}
          row={row}
          codeSessionStore={codeSessionStore}
          refsSessionStore={refsSessionStore}
          pendingContextStore={pendingContextStore}
          sessionMetadataStore={sessionMetadataStore}
        />
      );
    },
    [codeSessionStore, refsSessionStore, pendingContextStore, sessionMetadataStore],
  );
  // Keyed by the data source's OWN kind union, not `string`: a kind added
  // there without a renderer here is a row that mounts nothing, and a
  // `Record<string, …>` would let that ship silently.
  const cellRenderers = useMemo<
    Record<SessionTranscriptCellKind, TugListViewCellRenderer<SessionTranscriptDataSource>>
  >(
    () => ({
      "user": userRenderer,
      "assistant": assistantRenderer,
      "ghost": ghostRenderer,
      "held": heldRenderer,
      "shell": shellRenderer,
      "refs": refsRenderer,
    }),
    [userRenderer, assistantRenderer, ghostRenderer, heldRenderer, shellRenderer, refsRenderer],
  );


  // Bind the transcript root for transcript-settings CSS variable
  // cascade. The store sets `--transcript-zoom` inline; the rule in
  // `session-card.css` consumes it as the subtree's `zoom`.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    transcriptStore.bind(el);
    return () => transcriptStore.unbind();
  }, [transcriptStore]);

  // Base/extent selection extension over transcript content. A shift-click
  // or shift-drag re-places the extent and leaves the base where the last
  // unshifted press put it, at that press's granularity (character / word /
  // paragraph). Unshifted gestures stay native; the controller records what
  // they establish. Delegated on the transcript root so it covers every
  // rendered row with one listener.
  // [L03] — the listener must be live before any press it services.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    return attachSelectionExtension(root);
  }, []);

  // Annotation gestures. One delegated listener on the transcript root
  // services every actionable entity the annotator marked, whatever
  // surface produced it: the registry decides what a click on a given kind
  // does, so a new entity kind costs nothing here. A kind with no
  // registered click behavior (URLs and email addresses — real anchors
  // whose native navigation the host already routes correctly) falls
  // through untouched.
  // The layer itself is `useAnnotationClicks`, which the Overview and the
  // masthead mount over their own roots.
  useAnnotationClicks(rootRef, {
    insertTarget: useSessionPromptInsertTarget(codeSessionStore),
  });
  // A click on an image path in the text opens the transcript's walk on it.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    return registerPreviewWalk(root, transcriptPreviews);
  }, [transcriptPreviews]);

  // Deferred-content hold ([P03] as amended: progressive AFFORDANCE,
  // deferred CONTENT). While the INITIAL resume replay window is open
  // — preflight through the first `replay_complete` — the
  // `TugListView` is not mounted at all: a live list subscriber would
  // force a full windowed-list commit at every fold flush, and that
  // render work runs on the same thread the ingest needs (measured:
  // 255ms → 7.5s ingest on the 12MB motivating session when the list
  // rode along). The `Z0` `SessionLoadOverlay` owns the surface during the
  // hold: it shows determinate restore progress and holds the card modal
  // (region inert + scrim) until the reconstructed content reveals once.
  // Once the initial window closes the list mounts ONCE against the
  // fully reconstructed transcript (a single bounded windowed commit)
  // and never unmounts again: `replayEverCompleted` is MONOTONIC in
  // the store, so a later reconnect catch-up window can never
  // re-engage the hold — that case keeps the mounted list and rides
  // the narrowed [DT10] visibility gate instead. The whole decision
  // is store-derived through `useSyncExternalStore` ([L02]); no
  // component state, no effect.
  const listMounted = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => {
      const s = codeSessionStore.getSnapshot();
      return s.replayEverCompleted || !deriveColdRestoreActive(s);
    }, [codeSessionStore]),
  );

  // Stamp the reveal moment for the settle timer the first time the list
  // mounts — the next paint shows the transcript, and the heights settle
  // from here until `listViewDidSettleBatch`. Ref-in-render lazy capture (idempotent).
  if (listMounted && settleStartRef.current === null) {
    settleStartRef.current = Date.now();
  }

  // The reveal's horizon ([L33]). `RestoreGate` holds this card from
  // the list's first mount until `listViewDidSettleBatch` reports the reveal over,
  // and a list that never measures must not hold an app-wide gate: past
  // the bound the host reports the reveal settled anyway. One-shot, armed
  // at the mount, cleared by unmount; the notify is idempotent so firing
  // after a real settle changes nothing.
  useEffect(() => {
    if (!listMounted) return;
    const id = setTimeout(
      () => codeSessionStore.notifyColdRevealSettled(),
      COLD_REVEAL_SETTLE_BOUND_MS,
    );
    return () => clearTimeout(id);
  }, [listMounted, codeSessionStore]);

  // Reveal edge: arm `settlingAfterLoad` so `batchLoading` (the scroll-battery
  // freeze AND the card-save gate) spans the post-reveal settle even when the
  // cold-restore `loadActive` signal never engaged (its falling edge is the
  // other arm, for load-previous). Cleared on `listViewDidSettleBatch`.
  const prevListMountedRef = useRef(listMounted);
  useLayoutEffect(() => {
    if (listMounted && !prevListMountedRef.current) setSettlingAfterLoad(true);
    prevListMountedRef.current = listMounted;
  }, [listMounted]);

  // Z0 gutter fill. The inner list permanently reserves a scrollbar gutter
  // (`overflow-y: scroll`, session-card.css), so the
  // Z0 strip's full-bleed background stops one gutter-width short of the card
  // edge — invisible while a scrollbar occupies that gutter, a visible gap when
  // the transcript fits and no scrollbar shows. The strip lives inside the
  // scroll container's clip (it's the list's leading content) and so cannot
  // paint into the gutter, which sits outside the padding box. Measure the
  // overflow + gutter width here and drive a CSS cap on the transcript root —
  // OUTSIDE that clip — that paints the Z0 surface into the empty gutter, but
  // only when there is no scrollbar (see `session-load-control-bar.css`). The
  // scroll element already rewrites `data-tug-scroll-state` on every
  // content/scroll commit (tug-list-view.tsx); observe that plus its own
  // resize and recompute. [L03] registration; [L06] appearance via a DOM
  // attribute + CSS var, never React state.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || !listMounted || !showZ0Strip) return;
    const scroll = root.querySelector<HTMLElement>(".tug-list-view");
    if (scroll === null) return;
    let frame: number | null = null;
    const recompute = (): void => {
      frame = null;
      const overflowing = scroll.scrollHeight - scroll.clientHeight > 1;
      const gutter = scroll.offsetWidth - scroll.clientWidth;
      if (overflowing || gutter <= 0) {
        delete root.dataset.z0Fill;
      } else {
        root.style.setProperty("--tugx-z0-gutter", `${gutter}px`);
        root.dataset.z0Fill = "";
      }
    };
    const schedule = (): void => {
      if (frame === null) frame = requestAnimationFrame(recompute);
    };
    recompute();
    const ro = new ResizeObserver(schedule);
    ro.observe(scroll);
    const mo = new MutationObserver(schedule);
    mo.observe(scroll, {
      attributes: true,
      attributeFilter: ["data-tug-scroll-state"],
    });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      delete root.dataset.z0Fill;
    };
  }, [listMounted, showZ0Strip]);

  // History-collapse expansion overrides ([P02], Spec S02). ONE
  // instance per card, owned HERE because the host never unmounts
  // under windowed mounting — per-block [A9] keys could not survive a
  // windowed unmount (capture harvests only mounted components), so
  // the host persists the whole sparse override map under a single
  // key and blocks read/write through it via context. Seeded once at
  // mount from the saved value; captured on every [A9] save.
  const savedExpansion = useSavedComponentState<PersistedExpansionState>(
    "tool-block-expansion",
  );
  const [toolBlockExpansion] = useState<ToolBlockExpansionState>(() => {
    const state = new ToolBlockExpansionState();
    state.seed(savedExpansion);
    return state;
  });
  useComponentStatePreservation<PersistedExpansionState | undefined>({
    componentStatePreservationKey: "tool-block-expansion",
    captureState: () => toolBlockExpansion.toPersisted(),
  });

  // Inner `TugListView` handle — the parent reaches `scrollToBottom`
  // through the `SessionTranscriptHandle` exposed below.
  const listViewRef = useRef<TugListViewHandle | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      scrollToBottom(options?: { animated?: boolean }): void {
        listViewRef.current?.scrollToBottom(options);
      },
      scrollToTop(): void {
        listViewRef.current?.scrollToTop();
      },
      scrollToIndex(
        index: number,
        options?: { block?: ScrollLogicalPosition; animated?: boolean },
      ): void {
        listViewRef.current?.scrollToIndex(index, options);
      },
      disengageFollowBottom(source: string): void {
        listViewRef.current?.disengageFollowBottom(source);
      },
      pageByEntry(direction: "up" | "down"): void {
        listViewRef.current?.pageByEntry(direction);
      },
      captureFindAnchor(source: "viewport" | "selection"): void {
        captureFindAnchorRef.current(source);
      },
    }),
    [],
  );

  // ── Find route: whole-transcript index → search → paint ([P02]/[P03]) ────
  // The row→text index is query-independent: while find is open it rebuilds
  // when the transcript changes (a new `codeSessionStore` snapshot), reading
  // through the shared parse cache. While find is closed it is not built at
  // all — the engine holds an empty index, and opening find builds the whole
  // loaded window in the render that opens it. The search runs
  // over that finished index on query/options change. Painting resolves DOM
  // Ranges for the mounted matches via the Custom-Highlight painter — all
  // imperative appearance ([L06]), never React state ([L02] only for the
  // session fields that drive it).
  const findSnap = useSyncExternalStore(
    findSession.subscribe,
    findSession.getSnapshot,
  );
  // The rows the index reads are the data source's, laid out from three
  // snapshot fields; each is a selector, subscribed only while find is open,
  // so with the bar closed a publish costs this host nothing.
  const findSubscribe = findOpen ? codeSessionStore.subscribe : NOOP_SUBSCRIBE;
  const transcriptKey = useSyncExternalStore(
    findSubscribe,
    () => codeSessionStore.getSnapshot().transcript,
  );
  const activeTurnKey = useSyncExternalStore(
    findSubscribe,
    () => codeSessionStore.getSnapshot().activeTurn,
  );
  const queuedSendsKey = useSyncExternalStore(
    findSubscribe,
    () => codeSessionStore.getSnapshot().queuedSends,
  );
  // Expansion changes re-project tool/shell content in and out of the index
  // ([L02]: the expansion state is a subscribable store; its `version` is the
  // snapshot the memo keys on).
  const expansionVersion = useSyncExternalStore(
    toolBlockExpansion.subscribe,
    () => toolBlockExpansion.version,
  );
  // Streamed text never publishes the snapshot ([L22]); with find open the
  // index follows it through the store's stream-text signal instead, one
  // rebuild per frame tick at most. With find closed the subscription is a
  // no-op and streaming costs this host nothing.
  const streamTextVersion = useSyncExternalStore(
    findOpen ? codeSessionStore.observeStreamText : NOOP_SUBSCRIBE,
    codeSessionStore.getStreamTextVersion,
  );
  // The invalidation keys, nulled while find is closed so a closed bar
  // rebuilds nothing.
  const findTranscriptKey = findOpen ? transcriptKey : null;
  const findActiveTurnKey = findOpen ? activeTurnKey : null;
  const findQueuedSendsKey = findOpen ? queuedSendsKey : null;
  const findStreamTextVersion = findOpen ? streamTextVersion : null;
  const findExpansionVersion = findOpen ? expansionVersion : null;
  // Which of a Bash header's two texts is on screen. Followed only while find
  // is open, so flipping the switch with the bar closed renders nothing here.
  const describeCommands = useSyncExternalStore(
    findOpen ? describeCommandsStore.subscribe : NOOP_SUBSCRIBE,
    describeCommandsStore.getSnapshot,
  );
  // What makes a row taller or shorter besides its data and the card's width.
  // The list measures every row again when it changes, those it has unmounted
  // among them, so scrolling back to one never moves what is on screen.
  const rowLayoutKey = useSyncExternalStore(subscribeToRowLayout, readRowLayoutKey);
  // Which calls stand under a row's head, followed on the same terms.
  const transcriptView = useSyncExternalStore(
    findOpen ? transcriptViewStore.subscribe : NOOP_SUBSCRIBE,
    transcriptViewStore.getSnapshot,
  );
  // The lines written for calls that had no description: one arriving swaps
  // a header's text under an open bar, so it re-projects the index too.
  const writtenDescriptions = useSyncExternalStore(
    findSubscribe,
    () => codeSessionStore.getSnapshot().commandDescriptions,
  );
  const findWrittenDescriptions = findOpen ? writtenDescriptions : null;
  // And the lines written for whole rows, which take the place of their titles.
  const workSummaries = useShownSummaries(codeSessionStore, findOpen);
  const findWorkSummaries = findOpen ? workSummaries : null;
  // A red made good later wears a mark, a folded turn says how it left its
  // checks, and a grouped row at rest what its calls came to; a call or a job
  // ending can change any of them.
  const findMarks =
    findOpen && (transcriptView.reds_made_good || transcriptView.fold_finished || groupsCalls(transcriptView));
  const findJobs = useSyncExternalStore(
    findMarks ? codeSessionStore.subscribe : NOOP_SUBSCRIBE,
    () => (findMarks ? codeSessionStore.getSnapshot().jobs : null),
  );
  const findSettledVersion = useSyncExternalStore(
    findMarks ? codeSessionStore.reports.subscribeSettled : NOOP_SUBSCRIBE,
    () => (findMarks ? codeSessionStore.reports.getSettledVersion() : null),
  );
  const searchIndex = useMemo(
    () =>
      findOpen
        ? buildTranscriptSearchSegments(
            dataSource,
            streamingStore,
            toolBlockExpansion,
            { on: describeCommands, written: writtenDescriptions, summaries: workSummaries },
            transcriptView,
            findJobs === null ? null : { reports: codeSessionStore.reports, jobs: findJobs },
          )
        : CLOSED_FIND_INDEX,
    // The three row keys change identity on every structural transcript
    // mutation; `streamTextVersion` moves as text streams; `expansionVersion`
    // bumps on every expand/collapse toggle. All of them key the memo only
    // while find is open, so a closed bar rebuilds nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the row keys, `streamTextVersion` and `expansionVersion` are the invalidation keys named above; the builder reads the live stores
    [dataSource, streamingStore, toolBlockExpansion, findOpen, findTranscriptKey, findActiveTurnKey, findQueuedSendsKey, findStreamTextVersion, findExpansionVersion, describeCommands, findWrittenDescriptions, findWorkSummaries, transcriptView, findJobs, findSettledVersion],
  );
  // The transcript's find ENGINE — the session's delegate: the session owns
  // query/options/wrap semantics; this engine owns the index search, the
  // match set, and the active index.
  // The host consumes the engine's own store ([L02]) to paint and reveal.
  const findEngineRef = useRef<TranscriptFindEngine | null>(null);
  if (findEngineRef.current === null) {
    findEngineRef.current = new TranscriptFindEngine();
  }
  const findEngine = findEngineRef.current;
  useLayoutEffect(() => {
    findSession.setDelegate(findEngine);
    return () => {
      findSession.setDelegate(null);
      findEngine.dispose();
    };
  }, [findSession, findEngine]);
  // Assistant text and thinking are searched by tugcast, through this
  // session's store; every other unit the engine searches itself.
  useLayoutEffect(() => {
    findEngine.setRemote({ request: (request) => codeSessionStore.requestFind(request) });
    return () => findEngine.setRemote(null);
  }, [findEngine, codeSessionStore]);
  // A layout effect, so the index the opening render built is the engine's
  // before the query the bar replays on mount can be searched: the search
  // runs on a timer, which a passive effect is not ordered ahead of.
  useLayoutEffect(() => {
    findEngine.setIndex(searchIndex, (row: number): string =>
      dataSource.idForIndex(row),
    );
  }, [findEngine, searchIndex, dataSource]);
  const engineSnap = useSyncExternalStore(
    findEngine.subscribe,
    findEngine.getSnapshot,
  );

  const findHighlighterRef = useRef<TranscriptFindHighlighter | null>(null);
  if (findHighlighterRef.current === null) {
    findHighlighterRef.current = new TranscriptFindHighlighter();
  }
  // Card-scoped find-target registry: body kinds with internal folds /
  // embedded editors register themselves so navigation can unfold a hidden
  // match and the painter can drive an embedded editor's search ([L07]
  // stable instance; registrations ride [L03] layout effects).
  const findTargetsRef = useRef<FindTargetRegistry | null>(null);
  if (findTargetsRef.current === null) {
    findTargetsRef.current = new FindTargetRegistry();
  }
  const findTargets = findTargetsRef.current;
  useEffect(() => {
    const highlighter = findHighlighterRef.current;
    return () => highlighter?.dispose();
  }, []);

  // The previously-revealed active match, by IDENTITY — `(row, segment,
  // start)` plus the session's monotonic `wrapSeq` — not by index. While a
  // narrowing query keeps the user's match alive, `setMatches` preserves it
  // and the key is unchanged (stay put); the moment the active match becomes
  // a *different* match — typically the refined query's first hit, whose
  // index is still 0 — the key changes and the transcript follows it
  // (scroll-as-you-type). `wrapSeq` in the key re-reveals on a wrap even when
  // the wrap lands back on the same match (a one-match set).
  const findPrevActiveRef = useRef<string | null>(null);
  // The gesture (`FindSessionState.navSeq`) the last reveal answered. Every
  // find gesture owes the user its match on screen, whether or not the match
  // itself changed: a query the user extends usually keeps the same match
  // alive, and revealing on identity alone leaves that match wherever the
  // transcript happens to be. Only gestures bump `navSeq`, so the background
  // re-searches a streaming transcript provokes still move nothing.
  const findRevealedNavRef = useRef<number>(-1);
  // The list's last reported mounted range — the rows the painter's
  // index/DOM comparison can actually see. `onRenderedRangeChange` hands it
  // over on every windowing commit; the two paint call sites read it here
  // rather than asking the list again, which would answer from a layout
  // nobody has committed yet.
  const findRenderedRangeRef = useRef<TugListRenderedRange | null>(null);
  // The same range, read live by the share mode's edge counts.
  const readRenderedRange = useCallback(() => findRenderedRangeRef.current, []);
  // What the last traced gesture knew, so the next one can say what moved.
  const findGestureSnapRef = useRef<FindGestureSnapshot | null>(null);
  // The `navSeq` the trace has already recorded a gesture for. Every
  // gesture bumps `navSeq` exactly once, so this is what keeps a re-render
  // from recording the same press twice.
  const findTracedNavRef = useRef<number>(-1);
  const findRevealCardId = cardId;
  /**
   * Where the reader is, for the engine's landing rule. The viewport answer
   * is the LAST rendered row whose top edge is still above the scroller's
   * bottom — the bottom-most row the reader can see any of. It is read off
   * the live rects rather than derived from `scrollTop`, because a
   * virtualized list's estimated heights are wrong by exactly the rows that
   * have not been measured yet.
   */
  const captureFindAnchor = useCallback(
    (source: "viewport" | "selection"): void => {
      const range = findRenderedRangeRef.current;
      if (range === null) {
        findEngine.setAnchorRow(null);
        return;
      }
      const rowElement = (index: number): HTMLElement | null =>
        listViewRef.current?.getElementForIndex(index) ?? null;
      if (source === "selection") {
        const sel = rootRef.current?.ownerDocument.getSelection() ?? null;
        const node =
          sel !== null && sel.rangeCount > 0
            ? sel.getRangeAt(0).startContainer
            : null;
        const el =
          node === null
            ? null
            : node.nodeType === Node.ELEMENT_NODE
              ? (node as HTMLElement)
              : node.parentElement;
        if (el !== null) {
          for (let row = range.firstIndex; row <= range.lastIndex; row++) {
            if (rowElement(row)?.contains(el) === true) {
              findEngine.setAnchorRow(row);
              return;
            }
          }
        }
        // A selection outside any mounted row — a chrome field, a shade —
        // says nothing about where the transcript is. Fall through.
      }
      const scroller =
        rootRef.current?.querySelector<HTMLElement>(
          '[data-tug-scroll-key="session-card-transcript"]',
        ) ?? null;
      if (scroller === null) {
        findEngine.setAnchorRow(null);
        return;
      }
      const bottom = scroller.getBoundingClientRect().bottom;
      let anchor: number | null = null;
      for (let row = range.firstIndex; row <= range.lastIndex; row++) {
        const rowEl = rowElement(row);
        if (rowEl === null) continue;
        if (rowEl.getBoundingClientRect().top < bottom) anchor = row;
      }
      findEngine.setAnchorRow(anchor);
    },
    [findEngine],
  );
  // The imperative handle is declared above this point and holds `[]` deps,
  // so it reaches the live callback through a ref rather than closing over
  // one identity ([L24] structure zone).
  const captureFindAnchorRef = useRef(captureFindAnchor);
  captureFindAnchorRef.current = captureFindAnchor;
  // A match in the coordinates the trace reads reveals and gestures in.
  const findAddressOf = useCallback(
    (m: SegmentedFindMatch | undefined): FindAddress | null =>
      m === undefined
        ? null
        : {
            row: m.row,
            segment: m.segment,
            start: m.start,
            end: m.end,
            kind: m.segmentKind,
          },
    [],
  );
  /**
   * The paint input, built fresh from the LIVE session and engine snapshots
   * every time it is asked for. A reveal outlives the render that started
   * it — the target row can mount several commits later, and the engine can
   * have re-projected in between — so a captured input would paint the
   * match set that existed when the gesture was made rather than the one
   * the transcript now holds.
   */
  const buildPaintInput = useCallback((): Parameters<
    TranscriptFindHighlighter["paint"]
  >[0] => {
    const { query, options } = findSession.getSnapshot();
    const { matches, activeIndex } = findEngine.getSnapshot();
    return {
      matches,
      activeIndex,
      query,
      options,
      getElementForIndex: (index: number): HTMLElement | null =>
        listViewRef.current?.getElementForIndex(index) ?? null,
      findTargets: findTargetsRef.current,
      scroller:
        rootRef.current?.querySelector<HTMLElement>(
          '[data-tug-scroll-key="session-card-transcript"]',
        ) ?? null,
      index: findEngine.getIndex(),
      renderedRange: findRenderedRangeRef.current,
      getRowId: (row: number): string => dataSource.idForIndex(row),
      cardId,
      // [P03]: the painter found rows whose live text the projection got
      // wrong. Heal the engine from the DOM's own text and hand back a
      // fresh input — `healRows` re-searches synchronously, so the
      // snapshot this reads is already the corrected one, and the paint
      // that follows addresses offsets the DOM agrees with.
      onDiverged: (entries) => {
        findEngine.healRows(entries);
        return buildPaintInputRef.current();
      },
    };
  }, [findSession, findEngine, dataSource, cardId]);
  // `onDiverged` rebuilds the input it is a member of, so the builder
  // reaches itself through a ref rather than through its own closure.
  const buildPaintInputRef = useRef(buildPaintInput);
  buildPaintInputRef.current = buildPaintInput;
  /**
   * Record a reveal's terminal outcome. `navSeq` is passed rather than read
   * from a ref because a supersede settles the OLD reveal from inside the
   * new one's `revealRange` call — a ref would already hold the new
   * gesture's number and the trace would blame the wrong press.
   */
  const recordReveal = useCallback(
    (
      navSeq: number,
      match: SegmentedFindMatch,
      outcome: TugListRevealOutcome,
      detail: { reason: string | null; ms: number; writes: number },
    ): void => {
      findTrace.record({
        kind: "reveal",
        cardId: findRevealCardId,
        navSeq,
        target: findAddressOf(match),
        outcome,
        reason: detail.reason,
        ms: detail.ms,
        writes: detail.writes,
      });
    },
    [findRevealCardId, findAddressOf],
  );
  /**
   * Hand the active match to the list view's one live reveal ([P07]). The
   * host's part is the geometry only it can answer — what to paint, where
   * the match's rect is, and how much pinned chrome sits over the top of
   * the band — while the list view owns every scroll write, the mount and
   * measurement events the answer changes on, and the outcome.
   */
  const startFindReveal = useCallback(
    (match: SegmentedFindMatch, navSeq: number): void => {
      // The editor poke is asked for once per reveal. Every advance runs
      // `onRowMounted`, and its repaint selects the editor's match — a CM6
      // transaction that schedules a measure; asking again from each one
      // poked the reveal into another advance forever.
      let editorPokeAsked = false;
      listViewRef.current?.revealRange(match.row, {
        source: "find-reveal",
        onRowMounted: () => {
          const highlighter = findHighlighterRef.current;
          if (highlighter === null) return;
          // The paint is what establishes the active Range — and, for an
          // `editor` segment, what tells the embedded editor to select and
          // reveal its own match. Without it `getRect` below would answer
          // from the PREVIOUS query's range.
          highlighter.paint(buildPaintInput());
          if (match.segmentKind === "editor" && !editorPokeAsked) {
            // CM6's inner scroll lands on its own measure pass, which the
            // list view cannot observe: poke the reveal when it does.
            editorPokeAsked = highlighter.afterActiveEditorMeasure(() => {
              listViewRef.current?.pokeReveal();
            });
          }
          // A match hidden by a body kind's INTERNAL fold (a terminal
          // preview's tail, a folded file body whose editor is unmounted)
          // has no rect until the fold opens; the unfold commits over the
          // following frames and arrives as a cell re-measurement.
          const key = match.segmentKey;
          // So has one an open block's output box has scrolled away.
          highlighter.withActiveRange(revealInOutputBox);
          if (highlighter.activeMatchRect() === null && key !== undefined) {
            findTargets.resolve(key)?.unfold();
          }
        },
        getRect: () => findHighlighterRef.current?.activeMatchRect() ?? null,
        getBandInsetTop: () => {
          // The pin stack is per-ENTRY — each entry root carries its live
          // header height as `--tugx-pin-stack-top` — so it is read from an
          // element inside the active match's entry, never from the host
          // root, which sits above every setter and computes 0.
          const el = findHighlighterRef.current?.activeMatchElement() ?? null;
          if (el === null) return 0;
          return (
            parseFloat(
              getComputedStyle(el).getPropertyValue("--tugx-pin-stack-top"),
            ) || 0
          );
        },
        onSettle: (outcome, detail) => {
          recordReveal(navSeq, match, outcome, detail);
          // The landing ring is a DOM-walk affordance: inside CM6 the match
          // already wears `.cm-searchMatch-selected`.
          if (outcome === "landed" && match.segmentKind !== "editor") {
            findHighlighterRef.current?.flashActive();
          }
          // Only a reveal that gave up is said on the chip ([P09]); a
          // supersede or a cancel is a newer gesture's story to tell.
          findSession.setRevealFailed(outcome === "failed");
        },
      });
    },
    [buildPaintInput, findTargets, recordReveal, findSession],
  );
  useEffect(() => {
    const highlighter = findHighlighterRef.current;
    if (highlighter === null) return;
    const { query, options } = findSnap;
    const { matches, activeIndex } = engineSnap;
    if (matches.length === 0 || query === "") {
      // The raw text can hold no match where the rendered row does: a commit
      // reads as its label, and nobody wrote the label. So the mounted rows
      // are compared before the answer is taken as none, and a heal that
      // finds one publishes it, which brings this effect back with the
      // gesture still unanswered.
      if (query !== "" && engineSnap.query === query) {
        highlighter.paint(buildPaintInput());
        if (findEngine.getSnapshot().matches.length > 0) return;
      }
      findPrevActiveRef.current = null;
      findRevealedNavRef.current = findSnap.navSeq;
      // The reveal was an answer to a question that no longer has one.
      listViewRef.current?.cancelReveal("find-cleared");
      highlighter.clear();
      return;
    }
    const activeMatch = activeIndex >= 0 ? matches[activeIndex] : undefined;
    const activeKey =
      activeMatch !== undefined
        ? `${activeMatch.row}:${activeMatch.segment}:${activeMatch.start}:${findSnap.wrapSeq}`
        : null;
    const activeChanged = activeKey !== findPrevActiveRef.current;
    findPrevActiveRef.current = activeKey;
    // A gesture is answerable only once the engine's matches ARE this
    // query's — mid-debounce the snapshot still holds the previous query's
    // set, and revealing from it would jump the transcript to a match the
    // user has already typed past.
    const settledForQuery =
      engineSnap.query === query &&
      engineSnap.options.caseSensitive === options.caseSensitive &&
      engineSnap.options.wholeWord === options.wholeWord &&
      engineSnap.options.grep === options.grep;
    const gestureUnanswered =
      settledForQuery && findSnap.navSeq !== findRevealedNavRef.current;
    // The gesture is recorded once per `navSeq`, and only once the engine's
    // matches ARE this query's — mid-debounce the count and the ordinal
    // still describe the previous query, and a record made then would say
    // the user asked one thing and got the answer to another.
    if (settledForQuery && findSnap.navSeq !== findTracedNavRef.current) {
      findTracedNavRef.current = findSnap.navSeq;
      const snap: FindGestureSnapshot = {
        query,
        caseSensitive: options.caseSensitive,
        wholeWord: options.wholeWord,
        grep: options.grep,
        activeOrdinal: activeIndex >= 0 ? activeIndex : null,
        count: matches.length,
      };
      findTrace.record({
        kind: "gesture",
        surface: "transcript",
        cardId,
        gesture: inferFindGesture(findGestureSnapRef.current, snap),
        navSeq: findSnap.navSeq,
        query,
        count: matches.length,
        activeOrdinal: snap.activeOrdinal,
        target: findAddressOf(activeMatch),
      });
      findGestureSnapRef.current = snap;
    }
    const activeRow = activeMatch?.row;
    if (
      (activeChanged || gestureUnanswered) &&
      activeRow !== undefined &&
      activeMatch !== undefined
    ) {
      // The list view owns the reveal from here ([P07]): it performs the
      // estimated jump for an unmounted row, waits for the mount and the
      // measurement rather than a frame budget, places the rect the host
      // measures, and stands down the moment the user takes the scroller.
      // A reveal still in flight is ended by this one — `revealRange`
      // settles it `superseded`, so the trace says so rather than leaving
      // an outcome that never arrives.
      //
      // Follow-bottom is broken by `revealRange` itself, under the same
      // `"find-reveal"` source: a reveal owns the scroll position, and a
      // streaming turn's next content-growth pin would otherwise slam the
      // view back to the live edge out from under the match.
      findRevealedNavRef.current = findSnap.navSeq;
      startFindReveal(activeMatch, findSnap.navSeq);
    } else {
      highlighter.paint(buildPaintInput());
    }
  }, [
    findSnap,
    engineSnap,
    findEngine,
    findTargets,
    startFindReveal,
    cardId,
    findAddressOf,
    buildPaintInput,
  ]);

  // Repaint when the list's mounted window turns over (hand-scroll, resize):
  // rows that mount as they enter the viewport get their matches painted, and
  // rows that leave drop cleanly. The count is authoritative from the index, and
  // moves here only when a row's rendered text corrects it.
  //
  // It is PAINT-ONLY, and that is the point: a live reveal is the list
  // view's, which fires `onRowMounted` on the same commit and asks the host
  // for a fresh rect. A second path starting or finishing a reveal from here
  // is how a windowing commit used to race the gesture that provoked it.
  const handleFindRenderedRangeChange = useCallback((
    range: TugListRenderedRange,
  ): void => {
    // Keep the range whether or not find is open: the painter's index/DOM
    // comparison sweeps exactly the mounted rows, and the effect above
    // paints from a range it never receives itself.
    findRenderedRangeRef.current = range;
    // A mounted unit tugcast answers for needs its text before the painter
    // can compare it; the engine asks for any it does not hold.
    findEngine.setMountedRange(range);
    const highlighter = findHighlighterRef.current;
    if (highlighter === null) return;
    const { query } = findSession.getSnapshot();
    if (query === "") {
      highlighter.clear();
      return;
    }
    // With no match yet this only compares the rows that just mounted, whose
    // rendered text may hold one the raw text does not.
    highlighter.paint(buildPaintInput());
  }, [findSession, findEngine, buildPaintInput]);

  // Floating "scroll to latest" button. It is always mounted ([L26]);
  // its visibility is appearance state ([L06]) — `handleFollowBottom
  // Change` writes a `data-visible` attribute straight onto the button
  // DOM node as the list view's SmartScroll engages / disengages
  // follow-bottom. The follow-bottom intent never enters React state.
  const jumpButtonRef = useRef<HTMLButtonElement | null>(null);
  // The permanent Z0 strip ([P09]). It derives its own mode + modality from
  // the store and is always present, so the host no longer feeds it scroll
  // edges to summon/dismiss it. `regionEl` (the transcript scroll region) is
  // the strip's inert + scrim target when modal — held as state so the strip
  // gets a stable element once it mounts.
  const [regionEl, setRegionEl] = useState<HTMLDivElement | null>(null);
  const followingBottomRef = useRef(false);
  const writeStillAnchor = useCallback((): void => {
    const card = rootRef.current?.closest<HTMLElement>(
      "[data-slot='session-card']",
    );
    if (card == null) return;
    if (followingBottomRef.current) {
      card.setAttribute(STILL_ANCHOR_ATTR, "bottom");
    } else {
      card.removeAttribute(STILL_ANCHOR_ATTR);
    }
  }, []);
  const handleFollowBottomChange = useCallback((following: boolean): void => {
    const btn = jumpButtonRef.current;
    if (btn !== null) btn.dataset.visible = String(!following);
    // Which edge the card's held picture hangs from while its frame's height
    // tweens. A following transcript is pinned to its bottom, so the composer,
    // Z2 and the pinned text ride the frame's edge together; a scrolled-up one
    // stays top-anchored, where its resize episode restores a top anchor at
    // landing. Written on the card root, which is what the pane's rule reads.
    followingBottomRef.current = following;
    writeStillAnchor();
  }, [writeStillAnchor]);
  // A chart the card's width cut short is laid out again once a bullseye rests.
  useLayoutEffect(() => {
    const root = rootRef.current;
    return root === null ? undefined : relayFiguresAtRest(root);
  }, []);
  // The card is as wide in bullseye as its widest figure needs, so the figures
  // are watched here and the shell is told. A transcript that got shorter, by
  // a clear or a rewind, may have lost the one that was widest.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const watch = watchFigureWidth(root, noteFigureWidth);
    let turns = codeSessionStore.getSnapshot().transcript.length;
    const unsubscribe = codeSessionStore.subscribe(() => {
      const now = codeSessionStore.getSnapshot().transcript.length;
      if (now < turns) watch.forget();
      turns = now;
    });
    return () => {
      unsubscribe();
      watch.release();
    };
  }, [codeSessionStore]);
  // The list view surfaces its initial intent from its own mount effect, which
  // runs before this component's root ref is attached — so the write above
  // finds no card then, and this one, after the refs, carries it.
  useLayoutEffect(() => {
    writeStillAnchor();
    // A card whose transcript is gone has nothing pinned to its bottom.
    const card = rootRef.current?.closest<HTMLElement>(
      "[data-slot='session-card']",
    );
    return () => card?.removeAttribute(STILL_ANCHOR_ATTR);
  }, [writeStillAnchor]);
  return (
    // [DT10] paint gate: every row renders inline at its real height,
    // so the single-reveal gate applies for the whole replay window
    // (avoiding accumulation FOUC), with the `Z0` `SessionLoadOverlay`
    // carrying restore progress (modal) over the region until reveal.
    <div
      ref={rootRef}
      className="session-card-transcript session-transcript-type"
      data-slot="session-card-transcript"
      data-testid="session-card-transcript"
      data-replaying={(isReplaying && !loadingPrevious) || undefined}
      // No Z0 strip on a `new` session: the list's zeroed top padding (which
      // exists so the strip sits flush at the scroll top) has to come back,
      // or the first entry would butt against the masthead. Mirrored onto
      // the root as an attribute so CSS can restore it ([L06]).
      data-no-z0={!showZ0Strip || undefined}
    >
      {listMounted ? (
        // The transcript region: the load overlay's inert + scrim target
        // when modal. The overlay is an absolute sibling layered *over* it.
        <div className="control-bar-region" ref={setRegionEl}>
          <ToolBlockExpansionContext.Provider value={toolBlockExpansion}>
            <ShareTurnsContext.Provider value={shareTurns}>
            <ReportContext.Provider value={codeSessionStore.reports}>
            <FindTargetRegistryContext.Provider value={findTargets}>
            <RunOfferShellContext.Provider value={shellSessionStore}>
            <TranscriptPreviewsContext.Provider value={transcriptPreviews}>
            <TugListView
              ref={listViewRef}
              className="session-card-transcript-list"
              dataSource={dataSource}
              cellRenderers={cellRenderers}
              componentStatePreservationKey="session-card-transcript"
              followBottom
              // The list draws its own bar: WebKit's thumb drag ignores View ›
              // Zoom's transform, and on a long transcript its thumb ran the
              // zoom factor × the pointer. The drawn bar's lane is always
              // reserved, so the column never reflows when it arrives.
              scrollbar="drawn"
              // [DT10] paint gate: the list keeps its layout and measures its
              // cells while a replay window is open, then reveals settled.
              concealed={isReplaying && !everReplayed && !loadingPrevious}
              modalCell={modalCell}
              onRenderedRangeChange={handleFindRenderedRangeChange}
              // Z0 ([D97]) is the list's permanent leading row — it scrolls
              // with the content (off-screen when scrolled down, first at the
              // top) and stays topmost as older turns prepend below it.
              leading={
                showZ0Strip || showsSessionHead ? (
                  <>
                    {showZ0Strip ? (
                      <SessionTranscriptTopRow
                        codeSessionStore={codeSessionStore}
                        shellSessionStore={shellSessionStore}
                      />
                    ) : null}
                    {showsSessionHead ? <SessionHeadFigure session={codeSessionStore} dataSource={dataSource} /> : null}
                  </>
                ) : undefined
              }
              // The live edge: an un-indexed element after the last row,
              // inside the scroller, so it rides the bottom of the
              // conversation rather than floating over it.
              trailing={
                liveEdgeContent == null ? undefined : (
                  <div className="session-card-transcript-live-edge">{liveEdgeContent}</div>
                )
              }
              // Freeze the per-commit scroll battery across the restore
              // replay, each load-previous bracket, and the post-reveal
              // height settle ([L04] via `listViewDidSettleBatch`) — the heavy
              // forced-layout reads stand down while loading, then place
              // the bottom + serialize the anchor once on the settled edge.
              batchLoading={batchLoading}
              delegate={listDelegate}
              onFollowBottomChange={handleFollowBottomChange}
              // Inline render: every row is mounted at its real,
              // measured height — no windowing, no spacers, no cheap
              // tier. The scroll height is the true sum of row heights,
              // so the scrollbar never shifts and a thumb-drag never
              // lands on an unmounted or unpainted row.
              inline
              // Rendering relief for long transcripts: far-offscreen
              // rows skip style/layout/paint (and WebKit's compositing-
              // overlap walk) via content-visibility, each at its EXACT
              // last-measured height — the no-estimates contract holds,
              // scroll geometry is unchanged, and find/reveal/selection
              // still see the full DOM. See TugListView.offscreenSkip.
              offscreenSkip
              // Footprint relief on top of that: once the restore has
              // mounted and measured every row, the rows more than a
              // viewport away from the scrollport are UNMOUNTED, their
              // exact measured heights standing in the spacers. Skipping
              // paint still costs an element, a render object, a computed
              // style, and a fiber per node; a long session holds tens of
              // thousands of them, and that resident weight is what drives
              // WebKit's periodic purge and the recalc stall behind it.
              // Nothing about the transcript's appearance changes: an
              // evicted row occupied no pixels of its own before, and the
              // spacer occupies exactly the pixels it did.
              evictOffscreen={!transcriptEvictionDisabled}
              rowLayoutKey={rowLayoutKey}
              // The transcript is a read-only stream surface: its rows are
              // prose and tool blocks, not pickable list items. Without this,
              // the un-authored default makes every row wrapper (and the
              // scroll container) a native focus target, so any click on
              // transcript content moves DOM focus onto the row and steals
              // the caret from the prompt entry — including the activation
              // click that brings a background session card forward.
              interactive={false}
            />
            </TranscriptPreviewsContext.Provider>
            </RunOfferShellContext.Provider>
            </FindTargetRegistryContext.Provider>
            </ReportContext.Provider>
            </ShareTurnsContext.Provider>
          </ToolBlockExpansionContext.Provider>
          {/* Its press dispatches `last-turn`, which the session card answers
              with this transcript's `scrollToBottom` — the same jump End makes. */}
          <TugJumpToBottomButton ref={jumpButtonRef} suppressed={modalCell !== null} />
          {/* In share mode, how many checked entries lie above and below the
              view, each a press that brings the nearest one into it. */}
          <ShareEdgeCounts
            store={shareTurns?.store ?? null}
            dataSource={dataSource}
            listViewRef={listViewRef}
            renderedRange={readRenderedRange}
          />
        </div>
      ) : null}
      {/* Z0 load overlay ([D97]/[P09]): the determinate restore /
          load-previous progress + modal scrim. An absolute overlay over the
          transcript area (last sibling, so it layers on top), shown only
          while loading — it never shifts the content and works during a cold
          restore, before the list above is mounted. */}
      <SessionLoadOverlay codeSessionStore={codeSessionStore} regionEl={regionEl} />
    </div>
  );
});

// ---------------------------------------------------------------------------
// `SessionShareTranscript` — the share page's transcript.
// ---------------------------------------------------------------------------

export interface SessionShareTranscriptProps {
  /** A connectionless store seeded with the shared turns. */
  codeSessionStore: CodeSessionStore;
  /** Carries the model name the turns were answered by. */
  sessionMetadataStore: SessionMetadataStore;
}

/**
 * Every row of a seeded store's transcript, in a plain column, through the
 * same `UserMessageCell` and `AssistantTurnCell` the live list mounts — not a
 * list view: there is no scrollport, nothing is windowed, and every row is
 * mounted at once, because the page exists to be photographed whole. The
 * rows are bounded by the selection a share makes, not by a session's length.
 *
 * The user, assistant, shell and refs rows render; a ghost row never reaches
 * a share slice. A shell or refs cell reads a pending-context queue for its
 * Add to Context toggle, so the page gives them an empty one of its own,
 * which nothing persists. The providers a cell reads beyond its props
 * (tool-block expansion, turn numbers, the theme, the responder chain) are
 * the share root's to supply.
 */
export function SessionShareTranscript({
  codeSessionStore,
  sessionMetadataStore,
}: SessionShareTranscriptProps): React.ReactElement {
  const dataSource = useSessionTranscriptDataSource(codeSessionStore);
  // [L02]: the row set enters React through the data source's own version.
  useSyncExternalStore(
    useCallback((onChange: () => void) => dataSource.subscribe(onChange), [dataSource]),
    useCallback(() => dataSource.getVersion(), [dataSource]),
  );
  const streamingStore = codeSessionStore.streamingDocument;
  const [pendingContextStore] = useState(() => new PendingContextStore());
  const rows: React.ReactNode[] = [];
  const count = dataSource.numberOfItems();
  for (let index = 0; index < count; index += 1) {
    const kind = dataSource.kindForIndex(index);
    const id = dataSource.idForIndex(index);
    const cell = { index, id, kind, dataSource, selected: false, row: dataSource.rowAt(index) };
    if (kind === "user") {
      rows.push(
        <div key={id} className="session-share-transcript__row" data-share-row="user">
          <UserMessageCell
            {...cell}
            codeSessionStore={codeSessionStore}
            sessionMetadataStore={sessionMetadataStore}
          />
        </div>,
      );
    } else if (kind === "assistant") {
      rows.push(
        <div key={id} className="session-share-transcript__row" data-share-row="assistant">
          <AssistantTurnCell
            {...cell}
            codeSessionStore={codeSessionStore}
            sessionMetadataStore={sessionMetadataStore}
            streamingStore={streamingStore}
          />
        </div>,
      );
    } else if (kind === "shell") {
      rows.push(
        <div key={id} className="session-share-transcript__row" data-share-row="shell">
          <ShellTurnCell
            {...cell}
            codeSessionStore={codeSessionStore}
            pendingContextStore={pendingContextStore}
            sessionMetadataStore={sessionMetadataStore}
          />
        </div>,
      );
    } else if (kind === "refs") {
      rows.push(
        <div key={id} className="session-share-transcript__row" data-share-row="refs">
          <RefsTurnCell
            {...cell}
            codeSessionStore={codeSessionStore}
            pendingContextStore={pendingContextStore}
            sessionMetadataStore={sessionMetadataStore}
          />
        </div>,
      );
    }
  }
  return (
    <ReportContext.Provider value={codeSessionStore.reports}>
      <div className="session-card-transcript session-transcript-type session-share-transcript" data-slot="session-share-transcript">
        {rows}
      </div>
    </ReportContext.Provider>
  );
}
