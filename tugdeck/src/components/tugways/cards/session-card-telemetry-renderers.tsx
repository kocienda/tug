/**
 * session-card-telemetry-renderers.tsx — small, focused React components
 * that render one datum each from the session card's per-turn and
 * session-cumulative telemetry surface.
 *
 * Each renderer is **placement-agnostic**: it takes the data it needs
 * (a store, a `TurnEntry`, etc.) and renders a deterministic display
 * fragment. The same renderer is suitable for the status-bar /
 * prompt-entry-top / prompt-entry-footer (session-scoped renderers)
 * or the per-turn trailing slot (per-turn renderers); the experiment
 * harness decides which datum lands in which zone.
 *
 * Conformance:
 *  - [L02] Session-scoped renderers subscribe to `CodeSessionStore` via
 *    `useSyncExternalStore`. Live-clock-dependent renderers also
 *    subscribe to a shared per-second tick so the displayed clock
 *    moves between store updates (the tick is a tiny external store
 *    backed by `setInterval`; the renderer's `getSnapshot` reads
 *    `Date.now()` derivatively).
 *  - [L06] Renderers produce only text + primitives (TugLinearGauge for
 *    the window-utilization datum). No React state for visible-only
 *    appearance.
 *  - [L19] Each renderer is a self-contained React function component.
 *  - [L20] No new token slots authored — renderers consume the host's
 *    layout box plus existing component-tier primitives.
 *
 * @module components/tugways/cards/session-card-telemetry-renderers
 */

import "./session-card-telemetry-renderers.css";

import React, {
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { layoutRectOf, viewportPxOf } from "@/lib/page-zoom-store";
import { getSurfaceHost } from "@/lib/surface-mirror";

import { Archive, MessageCircleQuestion, ShieldAlert } from "lucide-react";

import { TugArcGauge } from "@/components/tugways/tug-arc-gauge";
import { createPortal } from "react-dom";
import { TugPaneFrameContext } from "@/components/chrome/tug-pane";
import { paneCanvasOf } from "@/components/chrome/space-layer";
import { raisePaneAbovePeers } from "@/components/tugways/pane-raise";
import { getCardDeck } from "@/lib/deck-store-registry";
import {
  compactionProgressStore,
  useIsCompactingCard,
} from "@/lib/compaction-progress-store";
import { unfoldCardForBiddenSurface } from "@/lib/card-fold";
import { bidShadeAndUnfold } from "@/lib/shade-reservation";
import { afterFoldCrossing } from "@/lib/fold-crossing";
import { isTugMotionEnabled } from "@/lib/scale-timing";
import { COMPACTION_REFUSAL_TEXT } from "@/components/tugways/cards/compaction-progress-sheet";
import { cardFoldedOf } from "@/deck-store-selectors";
import {
  FocusManagerContext,
  type FocusPolicy,
} from "@/components/tugways/focus-manager";
import { CardIdContext } from "@/lib/card-id-context";
import { SessionPlacard } from "./session-placard";
import { SessionReadingShade } from "./session-reading-shade";
import { SessionTelemetryCell } from "./session-telemetry-cell";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { SideQuestionBody } from "@/components/tugways/cards/side-question-overlay";
import { useAnnotationContext } from "@/components/tugways/cards/transcript-host-helpers";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
} from "@/components/tugways/tug-progress-indicator";
import {
  sessionSessionPhaseKey,
  sessionSessionPhaseVisual,
  SESSION_PHASE_LABELS,
  SESSION_PHASE_WIDEST_LABEL,
  type SessionPhaseInput,
} from "@/lib/code-session-store/session-phase-visual";
import {
  useSessionJoinReady,
  useSessionTurnEndUnseen,
  useSessionWheelDriving,
} from "@/lib/code-session-store/use-session-phase";
import { ARC_JOIN_READY_CELL_WORD } from "@/lib/arc-join-register";
import { ARC_ASK_STOP_WORD } from "@/lib/arc-ask-question";
import type { CodeSessionStore } from "@/lib/code-session-store";
import type { TurnEntry } from "@/lib/code-session-store/types";
import {
  computeRichContextBreakdown,
  deriveJobExtendedActiveMs,
  deriveSessionTotals,
  deriveTimeCellMs,
  INFLIGHT_CLOCK_FIELDS,
  turnHasTiming,
} from "@/lib/code-session-store/telemetry";
import { useSessionFields } from "@/lib/code-session-store/hooks/use-session-fields";
import {
  deriveContextWindows,
  turnWindowTokens,
} from "@/lib/code-session-store/end-state";
import { useLifecycleTick } from "@/lib/code-session-store/hooks/use-lifecycle-tick";
import { deriveColdRestoreActive } from "@/lib/session-card-restore-gate";
import { resolveModelContextMax } from "@/lib/model-context-max";
import { runningCall } from "@/lib/session-time";
import { useCallMedian } from "@/lib/call-median-store";
import { knownModelRows } from "@/lib/model-label";
import { readModelCatalog } from "@/lib/model-catalog";
import type { SessionMetadataStore } from "@/lib/session-metadata-store";
import type { SideQuestionStore } from "@/lib/side-question-store";
import type { PendingContextStore } from "@/lib/pending-context-store";
import type { ArcShadeController, RaisedShade, ReadingShadeKind } from "@/lib/arc-shade-controller";
import type { ElementSlot } from "@/lib/element-slot";
import { useSessionStateChanges } from "@/lib/session-state-changes-store";

import {
  ContextPopoverContent,
  CONTEXT_THRESHOLDS,
  JobsPopoverContent,
  StateChangeLogPopoverContent,
  TimePopoverContent,
  type ScrollToRowHandler,
} from "./session-card-telemetry-popovers";
import { arcGlanceFraction } from "@/lib/arc-meta-facts";
import { arcMarkFraction } from "@/components/arcs/arc-lifecycle-mark";
import {
  ARC_CELL_NONE_WORD,
  ARC_CELL_WIDEST_FRACTION,
  ARC_CELL_WIDEST_WORD,
  arcCellRestClause,
  arcCellWord,
} from "@/components/tugways/tug-arc-track";
import { useArcForSession } from "@/lib/arc-session-index";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { CYCLE_ARC_JOINER, CYCLE_CELL_WIDEST_FRACTION, cycleCellReading } from "./session-cycle-shade-model";
import { useSessionCycle } from "./use-session-cycle";
import { arcCellReadingWord, reauditCellReading } from "@/lib/reaudit-row";
import { ARC_STAGE_AUDIT_STALE } from "@/lib/changeset-types";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useResponderChain } from "@/components/tugways/responder-chain-provider";
import { useJobsState } from "@/lib/code-session-store/hooks/use-jobs-state";
import {
  countJobs,
  countRunningJobs,
  jobsOwnedByTurn,
} from "@/lib/code-session-store/select-jobs";
import { goalIsActive } from "@/lib/code-session-store/select-goal";
import {
  cellDisplayCount,
  composeJobsCellSummary,
  arcCellNumerals,
  arcCellPose,
  formatCellCount,
  WORK_CELL_WIDEST_WORD,
  jobsCellActiveCount,
  jobsCellDisplayPose,
  jobsRecentlyDone,
  nextLingerExpiryMs,
  WORK_LINGER_MS,
} from "@/lib/code-session-store/select-work";
import {
  COMPACTION_CANCEL_FOCUS_GROUP,
  COMPACTION_CANCEL_FOCUS_KEY,
  foldArrivalTitle,
  formatDurationMs,
  formatTimeAlwaysHours,
  formatTimeMinutesSeconds,
  formatTokenCap,
  formatTokens,
  formatTokensCaps,
  formatUsd,
  type FoldArrival,
} from "@/lib/session-telemetry-format";
import { useLiveTick } from "@/lib/live-tick";

// ---------------------------------------------------------------------------
// Pure-logic formatters and the live tick — they live in
// `lib/session-telemetry-format.ts` and `lib/live-tick.ts` so a module that
// wants only them need not import this file's chrome; re-exported here for
// every component caller.
// ---------------------------------------------------------------------------

export {
  COMPACTION_CANCEL_FOCUS_GROUP,
  COMPACTION_CANCEL_FOCUS_KEY,
  foldArrivalTitle,
  formatDurationMs,
  formatTimeAlwaysHours,
  formatTimeMinutesSeconds,
  formatTokenCap,
  formatTokens,
  formatTokensCaps,
  formatUsd,
  useLiveTick,
  type FoldArrival,
};

// ---------------------------------------------------------------------------
// Session-scoped renderers
// ---------------------------------------------------------------------------

export interface SessionTelemetryProps {
  codeSessionStore: CodeSessionStore;
  sessionMetadataStore?: SessionMetadataStore;
}

/**
 * Props for {@link SessionTelemetryStatusRow} — the session telemetry
 * props plus the optional transcript-scroll handler the Time / Tokens
 * popovers thread onto their per-turn `#u{turn}` / `#a{turn}` addresses.
 */
export interface SessionTelemetryStatusRowProps extends SessionTelemetryProps {
  /**
   * Scrolls the transcript to a transcript row when the user clicks
   * its `#u{turn}` / `#a{turn}` address in the Time / Tokens popover. The
   * session card supplies it (it owns the transcript's imperative handle);
   * omitted in the gallery / fixtures, where the addresses render as
   * inert text.
   */
  onScrollToRow?: ScrollToRowHandler;
  /**
   * Author the row's cells into a focus group ([P10] revised) — when set,
   * **each cell is its own leaf cycle stop** (Tab moves cell-to-cell,
   * no arrow-roving), like the Z4B chips. Supplied by the session card's
   * cycle scope; omitted in the gallery / fixtures, where the cells are
   * not Tab stops.
   */
  focusGroup?: string;
  /**
   * Order of the FIRST cell (STATE) within {@link focusGroup}; the cells
   * take consecutive orders left→right (STATE, TIME, CONTEXT, JOBS,
   * ARC = base + 0…4).
   */
  focusOrderBase?: number;
  /** Walk policy when registered (`accept` default; `skip` = a11y-only). */
  focusPolicy?: FocusPolicy;
  /**
   * Side-question store behind the `/btw` placard. There is no BTW cell — the
   * placard is reached by asking (`/btw`, via `openSideQuestions`), not by
   * clicking the strip — so this store feeds the placard body alone. Omitted in
   * the gallery / fixtures, where the placard has nothing to show.
   */
  sideQuestionStore?: SideQuestionStore;
  /**
   * Staged-context queue for the `/btw` overlay's Add-to-context action. When
   * set, each answered side question shows a toggle to stage it (or un-stage
   * it) for the next `❯` submission; omitted in the gallery / fixtures.
   */
  pendingContextStore?: PendingContextStore;
  /**
   * The card's pushup shade store, which says which shade is up. Each cell
   * toggles its own shade, and the ARC cell wears its pressed state while the
   * cycle shade is up; omitted in the gallery / fixtures, where a cell has no
   * shade to raise.
   */
  arcShadeController?: ArcShadeController;
  /**
   * Where the readings' shade stands: the card's pane for it in the
   * transcript slot, which the row portals the shade into. The four readings'
   * bodies are the row's, so the shade is too. Omitted with the store.
   */
  readingShadeHost?: ElementSlot;
  /** The transcript pane a raised reading pushes. */
  transcriptPaneRef?: React.RefObject<HTMLElement | null>;
  /** Whether a Changes or History shade stands over the pushup shades. */
  shadeCovered?: boolean;
  /** Take the keyboard back when a reading lowers with no key view to return to. */
  onReturnKeyboard?: () => void;
}

/** A subscription for a row with no shade store: nothing to hear, nothing to drop. */
function subscribeToNothing(): () => void {
  return () => {};
}

/** The raised shade for a row with no shade store: none. */
function readNoShade(): RaisedShade {
  return null;
}

/** The readings' shade host for a row with none. */
function readNoElement(): HTMLElement | null {
  return null;
}

/** The session fields the window-utilization strip draws. */
const WINDOW_UTILIZATION_FIELDS = ["transcript", "sessionInitTokens"] as const;

/** The session fields the cumulative renderers draw. */
const TRANSCRIPT_FIELD = ["transcript"] as const;

/**
 * The session fields the status row draws: its cells' own fields, the
 * restore gate's, and the in-flight clock's.
 */
const STATUS_ROW_FIELDS = [
  "tugSessionId",
  "transcript",
  "phase",
  "sessionMode",
  "sessionInitTokens",
  "lastContextBreakdown",
  "transportState",
  "interruptInFlight",
  "stopStalled",
  "compacting",
  "pendingAsk",
  "goal",
  "replayWindow",
  "replayPreflightActive",
  "replayEverCompleted",
  "lastError",
  ...INFLIGHT_CLOCK_FIELDS,
] as const;

/** The title each reading's shade wears in its header; the composed
 *  `TugPopupList` frames render headerless. */
const READING_TITLES: Record<ReadingShadeKind, string> = {
  state: "State",
  time: "Time",
  context: "Context",
  jobs: "Jobs",
};

/** The `/btw` placard's title. */
const SIDE_QUESTION_TITLE = "/btw";

/**
 * Imperative handle for {@link SessionTelemetryStatusRow}. Lets the session card
 * raise a reading's shade without a cell press — the surfaces the `/context`
 * and `/bashes` slash commands map to (they show the same reading a press on
 * the cell shows, no separate sheet) — and open the `/btw` placard, which has
 * no cell. The session card passes the ref straight to the row it renders
 * into Z2; a null ref (an owner supplying its own `statusBarContent` instead)
 * makes these no-ops.
 */
export interface SessionTelemetryStatusRowHandle {
  /** Raise the CONTEXT shade (the `/context`-style breakdown). */
  openContext(): void;
  /** Raise the JOBS shade (goal / running / scheduled / finished) —
   *  the `/bashes` surface. */
  openJobs(): void;
  /** Open the `/btw` placard (the side-question body). */
  openSideQuestions(): void;
  /** Close the `/btw` placard; a no-op when it is not open. */
  closePlacard(): void;
}

/**
 * The context-window denominator for the session's model: the session's
 * resolved `system_metadata.model` sized against claude's own capability rows
 * (the live `initialize` list when a session is up, else the persisted
 * catalog — [model-context-max.ts] reads the window out of the row's wording).
 *
 * Both gauges that divide by a window run this one hook, so the CONTEXT cell
 * and the utilization strip cannot disagree. Nothing known yet → the 200k
 * unknown default, same as any unrecognized model.
 *
 * Law [L02]: the metadata snapshot enters React through `useSyncExternalStore`.
 */
function useModelContextMax(store: SessionMetadataStore | undefined): number {
  const snapshot = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        if (store === undefined) return () => {};
        return store.subscribe(listener);
      },
      [store],
    ),
    useCallback(() => store?.getSnapshot() ?? null, [store]),
  );
  const model = snapshot?.model ?? null;
  const models = snapshot?.models;
  const engine = snapshot?.engine;
  return useMemo(
    () =>
      resolveModelContextMax(
        model,
        knownModelRows(models ?? [], readModelCatalog(engine)),
      ),
    [model, models, engine],
  );
}

/**
 * Window-utilization gauge — the context-window occupancy after the
 * most-recent committed turn (`window(latest)` from the transcript
 * window-walk: the last turn's last-iteration `input + output +
 * cache-read + cache-creation`) divided by the static context-window
 * max for the active model.
 *
 * Uses TugLinearGauge in `compact` density so the strip fits inside
 * a status-bar or prompt-entry footer without dominating layout.
 */
export const SessionTelemetryWindowUtilization: React.FC<SessionTelemetryProps> = ({
  codeSessionStore,
  sessionMetadataStore,
}) => {
  const snap = useSessionFields(codeSessionStore, WINDOW_UTILIZATION_FIELDS);
  const max = useModelContextMax(sessionMetadataStore);
  // Resident context after the latest committed turn — the transcript
  // window-walk (carry-forward over any zero-usage turn). `0` for a
  // fresh session before `sessionInitTokens` is captured.
  const windows = deriveContextWindows(
    snap.transcript.map((t) => t.cost),
    snap.sessionInitTokens ?? 0,
    snap.transcript.map((t) => t.compactionPostTotal ?? null),
  );
  const contextTokens =
    windows.length > 0
      ? windows[windows.length - 1].window
      : snap.sessionInitTokens ?? 0;
  const maxText = formatTokens(max);
  // Render value as `current / max` so the denominator is visible
  // beneath the arc's proportional sweep. The "tokens" label rides
  // the gauge's separate label slot (which TugArcGauge renders in a
  // flex column below the value at compact density). Cascade-scoped
  // CSS (see session-card.css under `.session-card-status-bar`) drops the
  // primitive's default ALL-CAPS / mono treatment for this surface.
  const formatRatio = useCallback(
    (v: number) => `${formatTokens(v)} / ${maxText}`,
    [maxText],
  );
  return (
    <TugArcGauge
      className="session-telemetry-window-utilization"
      data-slot="session-telemetry-window-utilization"
      value={contextTokens}
      min={0}
      max={max}
      density="compact"
      layout="inline"
      formatValue={formatRatio}
      thresholds={{ caution: 0.75, danger: 0.9 }}
    />
  );
};

/**
 * Cumulative session input + cache-read + cache-creation + output
 * tokens. Sum across every committed turn — the lifetime tokens cost
 * of the session so far.
 */
export const SessionTelemetryCumulativeTokens: React.FC<SessionTelemetryProps> = ({
  codeSessionStore,
}) => {
  const snap = useSessionFields(codeSessionStore, TRANSCRIPT_FIELD);
  const totals = deriveSessionTotals(snap.transcript);
  const total =
    totals.totalInputTokens +
    totals.totalCacheReadTokens +
    totals.totalCacheCreationTokens +
    totals.totalOutputTokens;
  return (
    <span
      className="session-telemetry-text"
      data-slot="session-telemetry-cumulative-tokens"
    >
      {formatTokens(total)} tokens
    </span>
  );
};

/**
 * Cumulative session Claude-active time across every committed turn.
 * In-flight turns are NOT added — the precise live-segment computation
 * (subtracting awaiting-approval + transport-downtime windows) requires
 * the internal reducer state and lives outside this placement-agnostic
 * renderer. Subscribes to a 1Hz tick so any side-channel that flips
 * the committed sum mid-second still surfaces promptly.
 */
export const SessionTelemetryCumulativeActiveMs: React.FC<SessionTelemetryProps> = ({
  codeSessionStore,
}) => {
  const snap = useSessionFields(codeSessionStore, TRANSCRIPT_FIELD);
  // Subscribe to the live tick so the display refreshes even when no
  // store dispatch has fired. The tick value itself is unused — the
  // store snapshot is the source of truth for the committed total.
  useLiveTick();
  const committed = deriveSessionTotals(snap.transcript).totalActiveMs;
  return (
    <span
      className="session-telemetry-text"
      data-slot="session-telemetry-cumulative-active-ms"
    >
      {formatDurationMs(committed)}
    </span>
  );
};

/**
 * Phase / "Claude is thinking" indicator — surfaces the session's
 * coarse-grained `phase` enum. Useful in Z4 (prompt-entry footer)
 * during the HMR study to compare against ambient-light placements.
 */
export const SessionTelemetryPhase: React.FC<SessionTelemetryProps> = ({
  codeSessionStore,
}) => {
  const phase = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(
      () => codeSessionStore.getSnapshot().phase,
      [codeSessionStore],
    ),
  );
  return (
    <span className="session-telemetry-text" data-slot="session-telemetry-phase">
      {phase}
    </span>
  );
};

/**
 * What stands in the Z2 row in place of the five telemetry cells on a folded
 * card. `"compaction"` is the [B04] `inhabit` tier — a surface that gave up its
 * sheet to live in the row — and the two arrivals are the `defer` tier's
 * notice, which offers **Unfold** rather than presenting anything itself.
 */
export type FoldOccupant = "compaction" | FoldArrival;

/**
 * Which face of the run the Z2 row is wearing, written on the row as
 * `data-face` ([B05]):
 *
 *   - `showing`  — the card is folded and the row IS the run's face.
 *   - `leaving`  — an unfold is in flight with motion on; the row fades over
 *                  the crossing. With motion off the row stays `showing`
 *                  until the cover has drawn, and then goes `behind`.
 *   - `behind`   — the card is open and the cover is the face; the occupant
 *                  stands in the tree, hidden, waiting for the next fold.
 *
 * The compaction occupant is mounted for the run's whole length whichever
 * face is up, and every transition between the three is an attribute change
 * on one live element rather than a mount or an unmount. That is the whole
 * point: the old shape derived the occupant from the fold flag and held a
 * `departing` flag in state set from an effect, so the unfold's first
 * committed render had NO occupant — the instruments painted for a frame, the
 * occupant unmounted, and a beat later it mounted again wearing the departure
 * with its arrival animation re-armed underneath ([F04]). An attribute
 * written in a layout effect lands before that first paint, on the element
 * that never left.
 *
 * Why the row travels: Z2 is `position: sticky; bottom: 0` for the crossing's
 * length, so the row the user is watching rides DOWN with the frame and is in
 * view the whole way, and the run's other face is not up yet either — the
 * cover waits for the same crossing to end. `leaving` is what keeps the run
 * on screen through that.
 *
 * Motion off and reduced motion never leave — there is no crossing to ride,
 * and the layout snap IS the settle — which is the predicate the card's own
 * fold effect and the cover's raise both use, for the reason all three must
 * agree about which folds are carried.
 *
 * Written on the ROW rather than the occupant because the row is what hides
 * the instruments, and the two have to move together: the cells stand down
 * while a folded face is showing or leaving and come back the moment the
 * face is `behind`, in the same attribute write. [L06]: appearance through the
 * DOM, never React state.
 */
export type CompactionFace = "showing" | "leaving" | "behind";

function useCompactionFace(
  rowRef: React.RefObject<HTMLDivElement | null>,
  compacting: boolean,
  foldedShowing: boolean,
  paneFrameEl: HTMLElement | null,
): void {
  // The fold read one run behind, so an unfold can be told from a card that
  // was open all along. Only the unfold has a crossing to ride.
  const wasFoldedRef = useRef(foldedShowing);
  useLayoutEffect(() => {
    const wasFolded = wasFoldedRef.current;
    wasFoldedRef.current = foldedShowing;
    const row = rowRef.current;
    if (row === null) return;
    if (!compacting) {
      row.removeAttribute("data-face");
      return;
    }
    if (foldedShowing) {
      row.setAttribute("data-face", "showing");
      return;
    }
    // Every path that is not "a compacting card just unfolded" goes straight
    // BEHIND rather than merely declining to leave. A `leaving` left standing
    // would keep the instruments hidden under a cover that is already up.
    if (!wasFolded || paneFrameEl === null) {
      row.setAttribute("data-face", "behind");
      return;
    }
    // An UNFOLD. With motion on the row `leaves`: it fades over the closing
    // portion of the crossing on a window that outlasts the end event by the
    // cover's rise. With motion off there is no crossing and nothing to fade
    // — the departure would be instant and the row invisible — so the face
    // stays `showing` instead: the row is simply the run's face until the
    // cover is.
    const motion = isTugMotionEnabled();
    const heldFace = motion ? "leaving" : "showing";
    if (motion) row.setAttribute("data-face", "leaving");
    // `behind` waits for the departure to FINISH and then one more frame, not
    // for the crossing to end: the row's fade is timed to run past the end
    // event by the cover's rise ([B06]), so the two faces overlap for a beat,
    // and a `behind` written at the end event would cut the row off the moment
    // the cover began. The extra frame is for the cover itself — it is raised
    // at the end event and mounts in a later commit, so a `behind` on the
    // event's own frame gave the instruments one frame under no cover, which
    // is [F04]'s flash on a different clock. The crossing's end is still the
    // gate (it is when the cover is raised; with no crossing — motion off, or a
    // fold the host's card plan solved — it answers at once), and the
    // animations are read off the live element then.
    let cancelled = false;
    let settleFrame: number | null = null;
    const stopWaiting = afterFoldCrossing(paneFrameEl, () => {
      const occupant = row.querySelector<HTMLElement>(
        '[data-slot="session-telemetry-status-occupant"]',
      );
      const running = occupant?.getAnimations() ?? [];
      void Promise.allSettled(running.map((a) => a.finished)).then(() => {
        if (cancelled) return;
        settleFrame = window.requestAnimationFrame(() => {
          settleFrame = null;
          if (cancelled) return;
          if (row.getAttribute("data-face") !== heldFace) return;
          row.setAttribute("data-face", "behind");
        });
      });
    });
    return () => {
      cancelled = true;
      stopWaiting();
      if (settleFrame !== null) window.cancelAnimationFrame(settleFrame);
    };
  }, [rowRef, foldedShowing, compacting, paneFrameEl]);
}

/**
 * The compaction occupant — a folded card's Z2 row while a `/compact` runs.
 *
 * **It is the cover sheet, on one line.** The same four things the
 * `CompactionProgressSheet` shows, in the same order the eye reads them there
 * and wearing the same clothes: the sheet header's `Archive` icon and
 * "Compacting" title at the header's own size and weight, the sheet's 8px
 * barber pole stretched across the middle, and the sheet's own filled primary
 * Cancel on the trailing edge. Nothing here is a smaller or different
 * rendering of any of them — a fold hands the run between its two faces
 * without changing what the user is looking at.
 *
 * Cancel is the run's own cancel, taken off the store rather than rebuilt here:
 * while the card is folded this row IS the run's surface, so without it the one
 * way to stop a compaction would be to unfold first.
 *
 * Its own component, rather than markup inline in the row, because it has a
 * lifetime: the REFUSAL flash is registered for exactly as long as this face is
 * mounted ([B08]). A compacting card refuses every door but the fold, and while
 * the card is folded there is no cover to flash the refusal on — so the row
 * takes the same voice, swapping its title to {@link COMPACTION_REFUSAL_TEXT}
 * for the flash's length. Same attribute, same forced-reflow restart, same CSS
 * shape as the cover's line ([L06]): removing `data-refused` and reading
 * `offsetWidth` before re-adding it is what restarts the animation on a SECOND
 * refused press, which without the reflow the browser coalesces away — and a
 * gesture that draws nothing reads as the app ignoring it, the exact failure
 * the flash exists to prevent.
 */
function CompactionOccupant({
  cardId,
  showing,
}: {
  cardId: string | null;
  /** Whether the row is the run's showing face — the card is folded. */
  showing: boolean;
}): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    // Only the SHOWING face files for the refusal flash: the occupant is
    // mounted behind the cover too ([B05]), and a face nobody can see must not
    // answer for the cover's refusal.
    if (cardId === null || !showing) return;
    return compactionProgressStore.registerRefusalNudge(cardId, () => {
      const el = rootRef.current;
      if (el === null) return;
      el.removeAttribute("data-refused");
      void el.offsetWidth;
      el.setAttribute("data-refused", "");
    });
  }, [cardId, showing]);
  // The row's Cancel is the run's live default while the row is the run's
  // showing face — seeded onto the key view exactly as the cover's Cancel is
  // ([B02]). The filled fill and the double ring both key on the focus
  // manager's projection, which stamps them only when the key view is not
  // some other button; a fold is performed by clicking a button, so without
  // this seed the fold control holds the key view when the row appears and
  // the row's Cancel is refused the ring ([F02]). Seeding makes the same
  // claim the sheet makes: Return on a compacting card means Cancel. Not
  // while the row is leaving — a face on its way out is nobody's default.
  //
  // The seed is one-shot and a child's, so on the fold that brings this row
  // up it runs BEFORE the card's own fold effect reclaims the keyboard. That
  // reclaim is why the key is a stable constant rather than a `useId`: the
  // card reads {@link COMPACTION_CANCEL_FOCUS_KEY} and lands Return here
  // rather than on the fold control while a run is in flight, so the two
  // agree about where a folded compacting card's Return lives.
  //
  // And the seed alone is a position, not a paint. The ring paints only while
  // keyboard-focus mode is engaged, and what engages it for the cover is that
  // the cover is a TRAPPED focus mode — a surface appearing, in the engine's
  // derivation. The row is the same surface on one line, so it pushes the
  // same trap for as long as it is the run's showing face: Tab is scoped to
  // Cancel as it is under the cover, the ring paints without the user
  // asking, and Escape flashes the run's refusal exactly as the cover's
  // Escape does — a compaction has no keyboard exit on either face. Neither
  // the trap nor the seed stands while the row is leaving or behind the
  // cover: a face on its way out is nobody's default, and behind the cover
  // the cover's own trap and seed are the ones in force.
  const { FocusModeScope } = useFocusTrap({
    active: showing,
    onEscapeDismiss: () => {
      if (cardId !== null) compactionProgressStore.refuse(cardId);
    },
  });
  // Seeded on every rising edge of `showing`, not once. `useSeedKeyView` is
  // one-shot per mount, which was the whole of it while the occupant mounted
  // per fold; now that it stands for the run's length ([B05]) a one-shot seed
  // would claim the key view on the FIRST fold of a run and on none of the
  // folds after it, and the cover — which does still mount per raise — would
  // go on re-seeding its own. The card's fold reclaim covers the same ground
  // for a first-responder card; this covers a card folding in the background,
  // whose reclaim stands down by design.
  const focusManager = useContext(FocusManagerContext);
  useLayoutEffect(() => {
    if (!showing || focusManager === null) return;
    focusManager.place(
      cardId,
      { kind: "focus-key", focusKey: COMPACTION_CANCEL_FOCUS_KEY },
      { modality: "keyboard" },
    );
  }, [showing, focusManager, cardId]);
  return (
    <div
      ref={rootRef}
      className="session-telemetry-status-occupant"
      data-slot="session-telemetry-status-occupant"
      data-occupant="compaction"
      role="status"
    >
      {/* The mark, the title and the bar as ONE group, centred in the row's
          full width by the CSS grid ([B03]); Cancel rides the trailing edge
          on its own. The wrapper is what gives the three a width to centre. */}
      <span
        className="session-telemetry-occupant-group"
        data-slot="session-telemetry-occupant-group"
      >
        {/* The sheet header's icon: the same `Archive` the cover is raised
            with, in a box the CSS sizes to the header's own icon column. */}
        <span className="session-telemetry-occupant-icon" aria-hidden>
          <Archive size="100%" />
        </span>
        {/* The running title: the sheet's own title, and the only reading
            this seat measures. Its refusal counterpart is a sibling of the
            GROUP rather than a child of this seat — see the sibling below. */}
        <span className="session-telemetry-occupant-title" data-title-swap>
          <span data-occupant-title="running">Compacting</span>
        </span>
        {/* The sheet's barber pole, at the sheet's 8px, in the sheet's own
            colour: no role, so `running` resolves to `action` — the theme's
            key blue — exactly as the sheet's does. An `inherit` here painted
            the bar in the row's prose colour, which nobody chose ([B01]). The
            CSS gives it a fixed width so the group has a width to centre
            ([B03], [B04]). */}
        <span className="session-telemetry-occupant-bar" aria-hidden>
          <TugProgressIndicator
            variant="bar"
            size={8}
            state="running"
            aria-hidden
          />
        </span>
      </span>
      {/* The refusal reading, laid across the row rather than seated beside
          the title. Both readings are mounted and CSS chooses between them off
          `data-refused` — a swap through React state would be an appearance
          change through the wrong channel ([L06]) and would make the flash a
          re-render rather than an animation.

          It sits OUTSIDE the group because it is half again as wide as the
          run's own reading, and a seat measuring both made the group the
          refusal's width at rest: the bar left the mark and the title it
          belongs with and came to rest against Cancel, which is the one
          reading of this row that is wrong ([B03]). Absolute, it measures
          nothing, so neither reading moves the other. */}
      <span
        className="session-telemetry-occupant-refusal"
        data-occupant-title="refused"
      >
        {COMPACTION_REFUSAL_TEXT}
      </span>
      {/* The sheet's Cancel, exactly: `sm`, filled primary, wearing the
          persistent default ring the sheet's does, inside the row's own
          trapped mode so it is the one stop the walk has while the run is
          folded. */}
      <FocusModeScope>
        <TugPushButton
          className="session-telemetry-occupant-action"
          emphasis="primary"
          role="action"
          size="sm"
          minWidth="action"
          focusGroup={COMPACTION_CANCEL_FOCUS_GROUP}
          focusOrder={0}
          persistentDefaultRing
          onClick={() => {
            if (cardId !== null) compactionProgressStore.requestCancel(cardId);
          }}
        >
          Cancel
        </TugPushButton>
      </FocusModeScope>
    </div>
  );
}

/**
 * Combined session status row — production Z2 surface promoted from
 * the workshop gallery. Layout:
 *
 *     STATE   TIME   CONTEXT   ARC   JOBS
 *
 * Measurements sit left, work sits right, and the two work cells are
 * neighbors so the split reads as one story. Five cells, each raising a
 * pushup shade over the transcript on a press, one shade at a time, and
 * wearing its pressed state while its own shade is up:
 *
 *   - **STATE** → `StateChangeLogPopoverContent` driven by
 *     `useSessionStateChanges(snap.tugSessionId)` against the
 *     persisted SQLite ledger.
 *   - **TIME** → `TimePopoverContent` — per-turn `activeMs` log +
 *     count/total/avg footer + live in-flight footer row when a
 *     turn is in flight.
 *   - **CONTEXT** → `ContextPopoverContent` — rich `/context`-style
 *     breakdown when a `lastContextBreakdown` frame is present, the
 *     5-segment `cost_update`-derived fallback otherwise. Its
 *     `messages` segment is where the session's conversation total
 *     reads.
 *   - **ARC** → the card's cycle shade (`session-arc-shade.tsx`), which the
 *     card renders; the other four readings stand in the one readings
 *     shade this row renders (`session-reading-shade.tsx`).
 *   - **JOBS** → `JobsPopoverContent` — goal, running, scheduled and
 *     finished rows with their management actions.
 *
 * TIME cell text is the live in-flight clock when a turn is in
 * flight (`isLivePhase(phase)` true) and the last committed turn's
 * `activeMs` after commit. `deriveTimeCellMs` pauses on yellow axes
 * (awaiting-approval / transport-downtime / interrupt-in-flight)
 * via the snapshot's union-pause bookkeeping, freezes at
 * `turn_complete`, and re-engages on the next submit.
 * `useLifecycleTick` provides the 1Hz heartbeat — it ticks only
 * while in flight and reports `0` otherwise (the helper's fallback
 * path uses the static value in that case).
 *
 * The STATE cell mirrors the other three: an endcap-rule legend
 * above a value. The value is the human-readable phase title from
 * `SESSION_PHASE_LABELS`: "Idle", "Running tools", "Awaiting first
 * response". Flanking the value, pinned to either end of the value
 * area, are two label-less `TugProgressIndicator` pulsing-dot glyphs
 * — their dot + pulsing ring read
 * `phase × transportState × interruptInFlight × running jobs`
 * (resolved via `sessionSessionPhaseKey` +
 * `sessionSessionPhaseVisual`) and give the cell the live motion a
 * static figure cannot. Running jobs are an input because a turn can
 * commit while the agents it launched keep working: that session reads
 * "Running", not "Idle". A standing join offer is an input for the
 * mirror-image reason: a session whose arc has finished reads "Ready",
 * green and pulsing, until the user lands or discards it.
 *
 * ARC reads the one arc this session drives — a step fraction while steps
 * are walked, the lifecycle's word otherwise, and a dimmed `None` when no
 * arc is running in the session. JOBS is the [D102]
 * background-jobs ledger (`useJobsState`) plus the `/goal`, counting
 * running rows, scheduled rows and one active goal; it never
 * idle-demotes, because a background job genuinely runs between turns.
 * Cumulative TOTAL TIME is not a separate cell; the sum surfaces in the
 * TIME reading's summary footer (one press reveals the per-turn rows +
 * the cumulative total).
 *
 * **Mount-identity ([L26]):** the five-cell flex row and every cell
 * are unconditionally mounted across phase / transport / interrupt
 * transitions. Only which shade is raised and the cell
 * values change; the STATE indicators reconcile tone in place.
 */
export const SessionTelemetryStatusRow = React.forwardRef<
  SessionTelemetryStatusRowHandle,
  SessionTelemetryStatusRowProps
>(function SessionTelemetryStatusRow(
  { codeSessionStore, sessionMetadataStore, onScrollToRow, focusGroup, focusOrderBase, focusPolicy, sideQuestionStore, pendingContextStore, arcShadeController, readingShadeHost, transcriptPaneRef, shadeCovered, onReturnKeyboard },
  ref,
) {
  // The `/btw` side questions stand in a card-scoped SessionPlacard. They
  // have no cell, so the placard is opened by asking and is not a reading's
  // shade. `placard` is where it stands while it is open; `rowRef` locates
  // the strip it hangs from.
  const rowRef = useRef<HTMLDivElement>(null);
  const [placard, setPlacard] = useState<{
    anchorCenter: number;
    /**
     * The line the placard stands on, in the pane frame's coordinates:
     * the distance from the frame's bottom edge up to the Z2 row's top, which
     * the panel's `bottom` takes. `null` when the placard is
     * not portaled to a frame, where the stylesheet's `100%` of the strip
     * places it.
     */
    line: number | null;
  } | null>(null);

  // Which form this card wears: `hidden` when it is a
  // background tab (or has no deck at all), `open` when it is the tab on show
  // in an open pane, `folded` when the pane is folded and it is the tab on
  // show ([B01]). Deck state, so it enters React through
  // `useSyncExternalStore` ([L02]), read off the process-wide registry rather
  // than `useCardDeck()` — a Session card renders in the gallery and in
  // tests that bootstrap no DeckManager, and the honest answer there is
  // hidden rather than a crash.
  //
  // The active-tab half is load-bearing rather than belt-and-braces. A showing
  // card's placard portals to the pane frame, which puts it OUTSIDE the
  // `display: none` a background card is hidden with — so a card that is not
  // on show keeps its placard in the chrome, where the hide reaches it.
  const cardId = useContext(CardIdContext);
  const paneFrameEl = useContext(TugPaneFrameContext);
  const subscribeToDeck = useCallback((onStoreChange: () => void) => {
    const store = getCardDeck();
    if (store === null) return () => {};
    return store.subscribe(onStoreChange);
  }, []);
  const cardForm = useSyncExternalStore(subscribeToDeck, (): "hidden" | "open" | "folded" => {
    const store = getCardDeck();
    // No card identity (the gallery, a fixture) is the same honest answer as
    // no deck: this card is not a pane's showing tab.
    if (store === null || cardId === null) return "hidden";
    const state = store.getSnapshot();
    if (!state.panes.some((pane) => pane.activeCardId === cardId)) return "hidden";
    return cardFoldedOf(state, cardId) ? "folded" : "open";
  });
  const foldedShowing = cardForm === "folded";
  // Portaled to the pane frame and lifted above the peers: a showing card's
  // placard. The chrome clips and the frame does not, and the placard has to
  // be seen whole, over the masthead and the wall above it. A folded card
  // opens none: `/btw` is asked from the composer, which is folded away.
  const overhangForm = cardForm !== "hidden" && paneFrameEl !== null;
  // In a body the pane frame is the card's content box, which is the whole
  // of the body's viewport, so an overhanging placard has nowhere to stand.
  // The overlay draws it instead (`lib/surface-mirror.ts`): it renders here,
  // hidden, and its content is what the overlay draws.
  const surfaceHost = getSurfaceHost();
  const drawnElsewhere = surfaceHost !== null && overhangForm;

  // What stands in the Z2 row INSTEAD of the five telemetry cells, on a folded
  // card ([B03]/[B04]). The folded frame's height is the wall tier's, so the
  // card cannot grow a row for this; a card with something to say has one thing
  // to say, and the cells come back the moment it clears.
  //
  // Today the one occupant is the compaction cover, which declares `inhabit`
  // on its `showSheet` and therefore raises no panel while folded — the row IS
  // the surface. It is derived from `compactionProgressStore`, which the run
  // already keeps, so nothing new holds this state.
  //
  // The other two are the unbidden ARRIVALS ([B03]): a question and a
  // permission request, both of which are inline dialogs the transcript
  // carries — and a folded card has no transcript on show, so an arrival that
  // said nothing here would be an arrival the user never learns about. Neither
  // is a sheet, so neither passes through `showSheet`'s `defer` tier; both are
  // read straight off the pending state `CodeSessionStore` already holds,
  // which is the same state the two dialogs render from. The notice therefore
  // stands for exactly as long as the dialog does and clears with it — there is
  // no dismissal of its own to get out of step with ([L02]).
  const compacting = useIsCompactingCard(cardId ?? undefined);
  const arrival = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback((): FoldArrival | null => {
      const snapshot = codeSessionStore.getSnapshot();
      if (snapshot.pendingQuestion !== null) return "question";
      if (snapshot.pendingApproval !== null) return "permission";
      return null;
    }, [codeSessionStore]),
  );
  // A compaction HOLDS the card — nothing else can arrive under it — so it
  // wins the row without the two having to be ordered against each other.
  //
  // And it holds the row for the run's whole length, folded or not ([B05]):
  // the occupant is in the tree from the run's first frame to its last, and
  // WHICH face is up — the row, or the cover it stands behind — is
  // `data-face` on the row, written by `useCompactionFace` below rather than
  // derived here. So an unfold changes an attribute on a live element; it
  // never unmounts the run's face and mounts it again ([F04]). An arrival is
  // different: a notice the card was already folded for, on nobody's clock,
  // so it is simply present while the card is folded.
  const occupant: FoldOccupant | null = compacting
    ? "compaction"
    : foldedShowing
      ? arrival
      : null;
  useCompactionFace(rowRef, compacting, foldedShowing, paneFrameEl);

  // Command-span enhancement for the `/btw` answer markdown — the same known-
  // command gate the main transcript passes to its `TugMarkdownBlock`.
  const annotation = useAnnotationContext(sessionMetadataStore);

  // Where the placard stands: the x it centers itself on, in the
  // coordinates of its positioned container — the `.session-card-status-bar`
  // padding box (the placard's offsetParent; the row itself is unpositioned,
  // [P06]). `clientLeft` is the container's left border width, so
  // `barRect.left + clientLeft` is the padding-box edge the placard's `left` is
  // measured from.
  //
  // `/btw` has no cell: it is a conversation the user had with
  // the session rather than a reading off the strip, so it opens from the
  // strip's own trailing edge, right-aligned to the card. `SessionPlacard` centers
  // on the x it is given and clamps in-card, so a right-edge anchor is stated
  // as the strip's own right edge; the clamp does the rest.
  //
  // Overhanging, the container is the PANE FRAME the placard portals into
  // rather than the strip ([B07]), so both numbers are measured in the
  // frame's padding box — and the second number exists at all: the line the
  // panel stands on is the Z2 row's top edge, which only the frame's
  // coordinates can state.
  const measurePlacement = useCallback(
    (): { anchorCenter: number; line: number | null } => {
      const nowhere = { anchorCenter: 0, line: null };
      const row = rowRef.current;
      if (row === null) return nowhere;
      const statusBar = row.closest<HTMLElement>(
        '[data-slot="session-card-status-bar"]',
      );
      if (statusBar === null) return nowhere;
      const container = overhangForm ? (paneFrameEl as HTMLElement) : statusBar;
      // Layout px: the placement lands in the placard's `left`/`top` and meets
      // `client*`, so every rect is divided by the zoom.
      const containerRect = layoutRectOf(container);
      const originX = containerRect.left + container.clientLeft;
      const barRect = layoutRectOf(statusBar);
      const anchorCenter =
        container === statusBar ? statusBar.clientWidth : barRect.right - originX;
      let line: number | null = null;
      if (overhangForm) {
        const paddingTop = containerRect.top + container.clientTop;
        line = paddingTop + container.clientHeight - barRect.top;
      }
      return { anchorCenter, line };
    },
    [overhangForm, paneFrameEl],
  );

  const showPlacard = useCallback(
    (): void => {
      // The placard and a pushup shade exclude each other: opening the
      // placard lowers whichever shade is up.
      arcShadeController?.lower();
      setPlacard(measurePlacement());
    },
    [measurePlacement, arcShadeController],
  );
  const closePlacard = useCallback(() => setPlacard(null), []);

  // Which of the card's pushup shades is up. A row with no shade store (the
  // gallery) reads none.
  const raisedShade = useSyncExternalStore(
    arcShadeController?.subscribe ?? subscribeToNothing,
    arcShadeController?.getSnapshot ?? readNoShade,
  );
  // A reading's cell raises its shade and lowers it again. A raise on a
  // folded card opens the fold first, as the cycle's does: folded, there is
  // no transcript for the shade to stand over.
  //
  // Every raise bids the room the shade needs in the card's slot before the
  // shade mounts, folded or open; on a folded card the bid rides the unfold,
  // so the slot settles once, straight to the division that holds it.
  const toggleReading = useCallback(
    (kind: ReadingShadeKind): void => {
      if (arcShadeController === undefined) return;
      if (!arcShadeController.isRaised(kind)) bidShadeAndUnfold(cardId, kind);
      arcShadeController.toggle(kind);
    },
    [arcShadeController, cardId],
  );
  // A door (`/context`, the jobs door) raises its reading and never lowers it.
  const raiseReading = useCallback(
    (kind: ReadingShadeKind): void => {
      if (arcShadeController === undefined) return;
      if (!arcShadeController.isRaised(kind)) bidShadeAndUnfold(cardId, kind);
      else unfoldCardForBiddenSurface(cardId);
      arcShadeController.raise(kind);
    },
    [arcShadeController, cardId],
  );
  const readingShadeHostEl = useSyncExternalStore(
    readingShadeHost?.subscribe ?? subscribeToNothing,
    readingShadeHost?.getSnapshot ?? readNoElement,
  );

  // A change of form closes the open placard rather than re-measuring under
  // it. The line it stands on and the container it lives in both change with
  // the form, and a folded card has no place for it. The tab going to the
  // background is a form change too: an overhanging placard stands outside
  // the `display: none` the card is hidden with, so it closes rather than
  // staying up over a card that is no longer showing.
  const form = `${overhangForm}/${foldedShowing}`;
  const lastFormRef = useRef(form);
  useEffect(() => {
    if (lastFormRef.current === form) return;
    lastFormRef.current = form;
    setPlacard(null);
  }, [form]);

  // And while an overhanging placard is up, its frame paints above every peer — the
  // same one attribute, rule and ref-count a sheet takes ([B07]), so a sheet
  // and a placard sharing a frame release it in either order. A layout effect
  // so the lift lands in the same frame the panel first paints in.
  useLayoutEffect(() => {
    if (placard === null || !overhangForm || paneFrameEl === null) return;
    return raisePaneAbovePeers(paneFrameEl);
  }, [placard, overhangForm, paneFrameEl]);

  // Drawn by the shell: the panel's content, the line it hangs from and the
  // x it centres on go to the shell in this viewport's points, measured at
  // each publish so a resized card moves the line, and the shell's dismissal
  // closes it here. A layout effect, so the shell hears of it in the commit
  // that opened it.
  useLayoutEffect(() => {
    if (placard === null || !drawnElsewhere || surfaceHost === null || paneFrameEl === null) return;
    const panel = paneFrameEl.querySelector<HTMLElement>(".session-placard.session-placard-drawn-elsewhere");
    const content = panel?.querySelector<HTMLElement>('[data-slot="session-placard-body"]') ?? null;
    const statusBar = rowRef.current?.closest<HTMLElement>('[data-slot="session-card-status-bar"]') ?? null;
    if (content === null || statusBar === null) return;
    return surfaceHost.show(
      content,
      () => {
        const frameRect = paneFrameEl.getBoundingClientRect();
        const barRect = statusBar.getBoundingClientRect();
        return {
          title: SIDE_QUESTION_TITLE,
          className: "session-telemetry-status-placard",
          growth: "up",
          anchorX: frameRect.left + viewportPxOf(paneFrameEl.clientLeft + placard.anchorCenter),
          lineY: barRect.top,
        };
      },
      closePlacard,
    );
  }, [placard, drawnElsewhere, surfaceHost, paneFrameEl, closePlacard]);

  // [P10] Escape ownership while the `/btw` placard is open. The placard is
  // non-modal, focus-refusing chrome (it never pushes a focus mode of its
  // own), so a placard opened WHILE THE CARD IS CYCLING would otherwise leave the
  // cycle mode on top — and the cycle's `escapeExits` would eat Escape,
  // exiting the whole cycle instead of just closing the placard. Pushing an
  // Escape-owning mode while the placard is open makes the placard the top
  // mode: Escape (and Space) run `onEscapeDismiss`/`spaceDismisses` → close
  // the placard, and popping restores the ring to where it was. The
  // cycle scope stays on the stack throughout, so the card reads as still
  // cycling ([P10]: the placard is not a cycle exit). No focus is moved on
  // push, matching the placard's chrome nature.
  const focusManager = useContext(FocusManagerContext);
  const focusCtx = useMemo(
    () => (focusManager === null ? null : focusManager.contextFor(cardId)),
    [focusManager, cardId],
  );
  const placardFocusScopeId = useId();
  useEffect(() => {
    if (focusCtx === null || placard === null) return;
    focusCtx.pushFocusMode(placardFocusScopeId, {
      trapped: true,
      onEscapeDismiss: closePlacard,
      spaceDismisses: true,
    });
    return () => focusCtx.popFocusMode(placardFocusScopeId);
  }, [focusCtx, placard, placardFocusScopeId, closePlacard]);

  useImperativeHandle(
    ref,
    () => ({
      openContext: () => raiseReading("context"),
      openJobs: () => raiseReading("jobs"),
      openSideQuestions: showPlacard,
      closePlacard,
    }),
    [showPlacard, closePlacard, raiseReading],
  );

  // Cycle stops ([P10] revised): each cell is its own leaf stop (Tab
  // cell-to-cell, no arrow-roving), like the Z4B chips. The cells take
  // consecutive orders left→right from `focusOrderBase`; passing an
  // undefined group leaves them off the walk entirely (`SessionTelemetryCell`
  // registers only when a `focusGroup` is supplied). `cellOrder` keeps
  // the per-cell order in one place so the DOM order and the walk order
  // can't drift.
  const cellOrder = (offset: number): number | undefined =>
    focusOrderBase === undefined ? undefined : focusOrderBase + offset;

  const snap = useSessionFields(codeSessionStore, STATUS_ROW_FIELDS);
  // Whether a join offer stands for the arc this card is mated to — read
  // through the one derivation `useSessionPhase` folds in, so the STATE cell
  // and the masthead dot cannot disagree about one arc.
  const joinReady = useSessionJoinReady(snap.tugSessionId);
  const turnEndUnseen = useSessionTurnEndUnseen(snap.tugSessionId);
  const wheelDriving = useSessionWheelDriving(snap.tugSessionId);
  // Live intra-turn usage rides the streaming document's per-path
  // observers ([L02]) — a `streaming_usage` frame ticks only this row,
  // never the whole-store snapshot (and so never the transcript list).
  const liveTurnUsage = useSyncExternalStore(
    codeSessionStore.observeLiveTurnUsage,
    codeSessionStore.getLiveTurnUsage,
  );
  const contextMax = useModelContextMax(sessionMetadataStore);
  // Jobs ledger — read early because the TIME cell folds background
  // work into its clock (a request whose agent still runs between
  // turns keeps counting) as well as feeding the JOBS cell below.
  const jobsLedger = useJobsState(codeSessionStore);

  const lastTurn =
    snap.transcript.length > 0
      ? snap.transcript[snap.transcript.length - 1]
      : null;
  // Background jobs launched by the last committed turn — the work
  // that keeps the request "in progress" after the turn commits.
  const lastTurnJobs =
    lastTurn !== null ? jobsOwnedByTurn(lastTurn.messages, jobsLedger) : [];
  const lastTurnJobsRunning = lastTurnJobs.some((j) => j.status === "running");
  // Live 1Hz heartbeat — ticks while phase is non-terminal, AND while
  // the last turn's background work is still running (the TIME cell
  // keeps counting between turns then). `tickAt` is the helper's
  // input, not a render-affecting value itself; `deriveTimeCellMs`
  // folds it into its union-pause math.
  const tickAt = useLifecycleTick(snap.phase, undefined, lastTurnJobsRunning);
  // Subscribe to the persisted state-change log so the indicator's
  // popover surfaces the live row stream. Returns the idle snapshot
  // when no card has bound to a session id, so the subscription is
  // cheap even before the popover opens.
  const stateChangeSnap = useSessionStateChanges(snap.tugSessionId);

  // ── The CYCLE:ARC reading ──────────────────────────────────────────
  // The fourth cell is labelled CYCLE:ARC, always, and its value is written
  // the way the label is: the cycle's entries landed over its entries, a
  // colon, and this session's arc's reading, its steps done over its steps or
  // its stage's word when it is not walking steps, as `0/3 : 2/5`. A cycle of
  // one reads 0/1 or 1/1 like any other. A session with a cycle and no arc
  // holds the arc's place with a dash, `1/1 : —`, so the colon always says
  // which half is which. One with an arc and no cycle shows the arc's reading
  // alone, and one with neither a dimmed `None`. The dots beside the readings
  // are always the state of this session's own arc.
  const arcFact = useArcForSession(snap.tugSessionId);
  const cycleReading = cycleCellReading(useSessionCycle(snap.tugSessionId, arcFact?.ownerId ?? null));
  // The same call, in the same argument order, the masthead's identity row
  // already makes — so Z1 and Z2 cannot disagree about the numerals. Null for
  // an arc that declared no counters, which reads as the stage glyph alone.
  const arcGlance =
    arcFact !== null
      ? arcGlanceFraction(
          arcFact.runPosition,
          arcFact.runLength,
          arcFact.stepCurrent,
          arcFact.stepTotal,
        )
      : null;
  // The pair this cell may actually show: the implement stage's reading and
  // no other stage's ([B03]) — the declared selection first, and the plan's
  // own pair when none was declared, both through `arcCellNumerals`' gate.
  // The label below and the value further down read this one pair rather
  // than each deriving its own, so the sentence a screen reader hears never
  // counts steps the cell is not showing, nor stays silent about ones it is.
  const arcModel = arcFact?.track ?? null;
  const arcFraction =
    arcModel === null
      ? null
      : arcCellNumerals(
          arcFact?.arc ?? null,
          arcGlance ?? arcMarkFraction(arcModel),
        );
  // The cell shows no name at all; the label carries the whole identity, so a
  // screen reader hears which arc the glyph and the fraction belong to.
  // The tint the cell paints for an arc is invisible to a screen reader, so
  // the arc is spelled out here in full — a stopped one first, because that is
  // the reading nobody should have to open the placard to discover.
  const arcRunLabel =
    arcFact?.arc == null
      ? ""
      : arcFact.arc.stopped === ARC_ASK_STOP_WORD && arcFact.arc.done !== true
        ? `, asked a question in ${arcFact.arc.stopped_stage ?? arcFact.arc.stage ?? "an unnamed stage"}`
      : arcFact.arc.stopped !== undefined
        ? `, stopped in ${arcFact.arc.stopped_stage ?? arcFact.arc.stage ?? "an unnamed stage"}: ${arcFact.arc.stopped}`
        : arcFact.arc.stage !== undefined && arcFact.arc.done !== true
          ? `, in ${arcFact.arc.stage}`
          : "";
  // A screen reader hears the cell's own reading, so a ready arc says so here
  // too — otherwise the one state that is asking for the user is the one state
  // the label does not name.
  const arcReadyLabel = joinReady ? ", ready to join" : "";
  // The engine's re-audit of a finished arc after its base moved. It runs no
  // turn, so nothing else on the row would say the arc is held; the cell reads
  // `Re-auditing` or `Waiting` over a running dot, and a stop or a standing
  // join offer keeps its own reading.
  const reaudit =
    arcFact === null
      ? null
      : reauditCellReading(
          arcFact.restamp,
          arcFact.stage === ARC_STAGE_AUDIT_STALE && arcFact.arc?.done === true,
        );
  const reauditHeld = reaudit !== null && arcModel?.stopped == null && !joinReady;
  const arcReauditLabel = !reauditHeld
    ? ""
    : reaudit.word === "Waiting"
      ? ", re-audit waiting"
      : ", re-auditing";
  // The two rest forms the cell shortens to fit — `Review`, `Audit` — say
  // their whole clause here ([B04]). The cut is a cut on the glyph alone: a
  // reader who HEARS the cell would otherwise be told the arc's name and
  // nothing about what it is waiting for, since the stage run above is empty
  // for exactly the arc that has no stage seated on it.
  const arcClauseLabel =
    arcModel === null ? null : arcCellRestClause(arcModel);
  const arcRestLabel =
    arcClauseLabel === null ? "" : `, ${arcClauseLabel.toLowerCase()}`;
  const ownArcLabel =
    arcFact === null
      ? "no arc"
      : arcFraction === null
        ? `arc ${arcFact.name}${arcRestLabel}${arcReadyLabel}${arcReauditLabel}${arcRunLabel}`
        : `arc ${arcFact.name}, step ${arcFraction.current} of ${arcFraction.total}${arcReadyLabel}${arcReauditLabel}${arcRunLabel}`;
  // A cycle's fraction names the cycle and how much of it has landed, then
  // the session's own arc, whose state the dots beside the fraction paint.
  const arcCellLabel =
    cycleReading === null
      ? ownArcLabel
      : arcFact === null
        ? cycleReading.label
        : `${cycleReading.label}; ${ownArcLabel}`;
  // The cell is empty, and reads the dimmed `None`, with no arc and no cycle.
  // A shelved cycle with no arc of this session's reads the word `Shelved`,
  // dimmed as `None` is: the cycle is out of view. Never its name, which can
  // be any length and would break the cell's box; the name is in the label.
  const cycleShelvedAlone = arcFact === null && cycleReading?.shelved === true;
  const arcCellEmpty = arcFact === null && (cycleReading === null || cycleShelvedAlone);
  // The placard's one exit: this card's own Changes shade, where every decision
  // about an arc already lives ([D152]). The content scope, not the bare card
  // id — `sendToTarget` walks upward from its target and the session card's
  // handlers live one scope beneath `card-host`.
  const chain = useResponderChain();
  const toggleArcShade = useCallback(() => {
    const target = `${cardId}-card-content`;
    if (chain === null || !chain.hasResponder(target)) return;
    chain.sendToTarget(target, {
      action: TUG_ACTIONS.TOGGLE_ARC_SHADE,
      phase: "discrete",
    });
  }, [chain, cardId]);
  // Each cell wears its own shade as its pressed state; `raisedShade` is one
  // value, so one cell is pressed at a time and the mark moves with it.
  // A shade rising takes the place of whatever placard was open: it stands
  // over the transcript the placard would hang across.
  useLayoutEffect(() => {
    if (raisedShade !== null) setPlacard(null);
  }, [raisedShade]);

  // TIME cell: live in-flight clock when a turn is in flight; after
  // commit, the last turn's activeMs extended across its background
  // work — climbing while a launched agent still runs, frozen at the
  // request's true total once it finishes.
  const lastCommittedActiveMs =
    lastTurn !== null
      ? deriveJobExtendedActiveMs({
          turnActiveMs: lastTurn.activeMs,
          turnEndedAt: lastTurn.endedAt,
          jobs: lastTurnJobs,
          nowMs: tickAt,
        })
      : 0;
  const perTurnActiveMs = deriveTimeCellMs(snap, tickAt, lastCommittedActiveMs);
  // Per-turn TIME is durable-only (overlaid from `turn_telemetry`, [P03]); a
  // turn restored without a row carries the zero-placeholder. Show the honest
  // `—` then, never a fabricated `0:00`. A live in-flight clock is always real.
  const lastTurnHasTiming = lastTurn !== null && turnHasTiming(lastTurn);
  // CONTEXT cell — feed-derived. While a turn is in flight the cell
  // reads the latest `streaming_usage` frame (the streaming document's
  // live-usage path) so it climbs mid-turn the way TIME does; once the
  // turn commits — and between turns — it reads the transcript
  // window-walk.
  //
  // The reading is the resident context total, unified with the popover
  // through `computeRichContextBreakdown`: `breakdown.totalUsed` is
  // `window` by construction. Before turn 1 (no `sessionInit`, no
  // window) the breakdown's bootstrap is tugcode's static estimate,
  // so the cell shows a session-init figure the moment the session
  // opens — never blank.
  const sessionInit = snap.sessionInitTokens;
  const windows = deriveContextWindows(
    snap.transcript.map((t) => t.cost),
    sessionInit ?? 0,
    snap.transcript.map((t) => t.compactionPostTotal ?? null),
  );
  const lastCommittedWindow =
    windows.length > 0 ? windows[windows.length - 1].window : null;
  const isInflight = snap.activeTurn !== null;
  const live = liveTurnUsage;
  // Resident window: the live in-flight frame, else the last committed
  // turn's window, else `null` (no turns yet — fresh session).
  //
  // A live frame reading 0 is not a reading at all — no `streaming_usage` has
  // landed for this turn yet, and a `/compact` turn streams nothing for
  // minutes — so the committed window stands until the live one says
  // something. Without this the cell blanked to a fresh-session figure (and,
  // with the breakdown's own latch fallback, to `0`) the moment a compaction
  // opened its turn.
  const liveWindow = live !== null ? turnWindowTokens(live) : 0;
  const windowTokens =
    isInflight && liveWindow > 0 ? liveWindow : lastCommittedWindow;
  // One breakdown computation feeds BOTH the CONTEXT cell (its
  // `totalUsed`) and the Context popover (its `segments`) — the two
  // surfaces cannot disagree.
  const contextBreakdown = computeRichContextBreakdown({
    staticBreakdown: snap.lastContextBreakdown,
    sessionInitTokens: sessionInit,
    windowTokens,
    contextMax,
  });
  const contextTotal = contextBreakdown?.totalUsed ?? windowTokens ?? 0;

  // Color-coded context numerator. The `/` and denominator stay
  // muted so the live numerator reads first. Threshold class is
  // applied to the wrapping span; the CSS rule paints the
  // numerator's color via descendant selector.
  const ratio = contextMax > 0 ? contextTotal / contextMax : 0;
  const contextThreshold: "normal" | "caution" | "danger" =
    ratio >= CONTEXT_THRESHOLDS.danger
      ? "danger"
      : ratio >= CONTEXT_THRESHOLDS.caution
        ? "caution"
        : "normal";

  // Replay-window inerting: while a resume replay is reconstructing
  // history, every value-oriented cell would otherwise flip wildly as
  // replayed turns fold through the telemetry derivations — readings
  // of HISTORY, not of anything happening now. The value cells render
  // an inert em-arc for the duration (and the row's
  // `data-replay-inert` attribute dims them + drops pointer events via
  // CSS, [L06]); only STATE stays live, reading "Restoring".
  const replayInert =
    snap.phase === "replaying" || deriveColdRestoreActive(snap);
  const inertValue = (text: string): string => (replayInert ? "—" : text);

  const indicatorState: SessionPhaseInput = {
    phase: snap.phase,
    transportState: snap.transportState,
    interruptInFlight: snap.interruptInFlight,
    // The stop went out and nothing answered it. The cell says so rather
    // than falling back to whatever the turn phase still claims.
    stopStalled: snap.stopStalled,
    // The turn is waiting on a compaction, which streams nothing.
    compacting: snap.compacting,
    // A committed turn can leave agents running behind it; without this
    // the cell would read "Idle" over live work.
    runningJobCount: countRunningJobs(jobsLedger),
    // Every dialog that holds the user's answer reads Awaiting. The
    // permission and question dialogs get there through `phase`, which
    // the reducer sets; an `/api/ask` dialog belongs to no turn, so it
    // reaches the cell on its own axis instead.
    pendingAsk: snap.pendingAsk !== null,
    // A finished arc with a standing join offer reads Ready — the cell's one
    // green, and the only word that says the work is done rather than that no
    // turn happens to be in flight.
    joinReady,
    // A turn that finished while the user looked elsewhere reads Done, the
    // same fact the dot reads, so the cell and the dot cannot disagree.
    turnEndUnseen,
    // An arc the Wheel is still walking reads Working between its steps, the
    // same fact the dot reads.
    wheelDriving,
  };
  const statePhaseKey = sessionSessionPhaseKey(indicatorState);
  // STATE cell value — the human-readable phase title. The two
  // flanking indicators take the same phase key and derive their
  // own role + state via sessionSessionPhaseVisual.
  // Every key reads as its bare label: the cell is one word wide and says
  // what state the session is in, not how it got there.
  const stateLabelText = SESSION_PHASE_LABELS[statePhaseKey];

  // JOBS cell — everything else the session has outstanding ([D102]'s
  // session-lifetime ledger plus the `/goal`): running jobs, scheduled
  // rows, and one active goal. Never idle-demoted — a job genuinely
  // runs between turns.
  //
  // It lingers its recently-finished work for WORK_LINGER_MS rather than
  // snapping to "None" the instant the last item finishes. `nowMs` is read
  // at render; while idle-and-lingering a single bounded timeout (below)
  // recomputes once at the earliest expiry — no ticker.
  const isIdle = snap.phase === "idle";
  const goal = snap.goal;
  const jobCounts = countJobs(jobsLedger);
  const nowMs = Date.now();

  // The ARC reading's flanking dots: a stopped arc paints danger, an asked
  // one holds still in the attention tone, a
  // wheel-driven one runs across turn ends, only a hand-run arc is demoted
  // to still dots while the session idles, and no arc at all is still dots.
  // The pose function owns all of them.
  // A re-audit the engine holds runs the dots whatever the session is doing.
  const arcIndicatorState: TugProgressIndicatorState = reauditHeld
    ? reaudit.pose
    : arcCellPose(
        { stage: arcFact?.stage ?? null, wheel: arcFact?.arc ?? null },
        isIdle,
      );
  // **Numbers only while steps are being walked.** The declared selection
  // first — the pair somebody asked for — and the plan's own pair when none
  // was declared, but only through `arcCellNumerals`' gate: the wheel's stage
  // is `implement` (or nothing drives the arc) and a step is in hand. A
  // reviewed-but-unstarted plan says `Review` or `Executing` rather than
  // `0/10`, and an arc under audit says `Audit` rather than `3/3` — a zero
  // numerator counts work that has not started, and a full one counts work
  // the seated stage is no longer doing ([B03]).
  //
  // The word is the lifecycle PHASE, the same vocabulary the track's cells
  // and the line use — one derivation, read here rather than re-spelled
  // ([B08]). Not the git stage: an arc devising or reviewing a plan has no
  // stage at all, which is how this cell came to show a fallback glyph for the
  // whole first half of an arc's life. A direct arc that wrote a task list has
  // a fraction while it walks it, and the phase word once it stops walking.
  const arcReading =
    arcFact === null
      ? // No arc running in the session: the one word, dimmed by the cell's
        // `valueEmpty`, in the same span the arc's reading takes.
        cycleReading === null
        ? ARC_CELL_NONE_WORD
        : ""
      : arcModel === null
        ? ""
      : // While a join offer stands the cell reads the REGISTER's word rather
        // than the lifecycle's ([B08]). `Finished` is true and useless here —
        // it is what the arc did, and what the reader needs is what the arc
        // wants, which is them. The condition is the one `joinReady` the dot
        // beside it reads, so the cell and the dot cannot disagree.
        // A re-audit the engine holds reads next, over the fraction: the
        // steps are finished and the arc is not idle.
        arcCellReadingWord({
          stopped: arcModel.stopped !== null,
          joinReady,
          joinWord: ARC_JOIN_READY_CELL_WORD,
          reaudit,
          fraction: arcFraction,
          word: arcCellWord(arcModel),
        });

  const jobsRecent = jobsRecentlyDone(jobsLedger, nowMs, WORK_LINGER_MS);
  const jobsActiveCount = jobsCellActiveCount(jobCounts, goal);
  const jobsDisplayCount = cellDisplayCount(jobsActiveCount, jobsRecent);
  const jobsLabelText = formatCellCount(jobsDisplayCount);
  const jobsIndicatorState: TugProgressIndicatorState = jobsCellDisplayPose(
    jobsLedger,
    jobsRecent > 0,
  );
  const jobsSummary = composeJobsCellSummary(jobCounts, goal);
  // A settled JOBS cell needs one nudge to leave its lingered reading and
  // fall back to "None". Active work needs none — the row already
  // re-renders on its own (the live TIME clock). One timeout, scheduled at
  // the earliest expiry; when it fires, a recompute drops that item and
  // reschedules for the next.
  const jobsLingering = jobsActiveCount === 0 && jobsRecent > 0;
  const [, setLingerTick] = useState(0);
  useEffect(() => {
    if (!jobsLingering) return;
    const expiry = nextLingerExpiryMs(jobsLedger, Date.now(), WORK_LINGER_MS);
    if (expiry === null) return;
    const id = setTimeout(
      () => setLingerTick((n) => n + 1),
      Math.max(0, expiry - Date.now()),
    );
    return () => clearTimeout(id);
  }, [jobsLingering, jobsLedger]);
  // Popover actions — fire-and-forget control-style callbacks onto the
  // store's named methods (stop/cancel/stop-loop/clear-goal ride the
  // wire; clear is deck-local).
  const stopJob = useCallback(
    (jobId: string) => codeSessionStore.stopJob(jobId),
    [codeSessionStore],
  );
  const clearJobs = useCallback(
    () => codeSessionStore.clearJobs(),
    [codeSessionStore],
  );
  const cancelScheduledWork = useCallback(
    (jobId: string) => codeSessionStore.cancelScheduledWork(jobId),
    [codeSessionStore],
  );
  const stopLoop = useCallback(
    (jobId: string) => codeSessionStore.stopLoop(jobId),
    [codeSessionStore],
  );
  const clearGoal = useCallback(
    () => codeSessionStore.clearGoal(),
    [codeSessionStore],
  );

  // Per-anchor popover content. Each popover receives only the
  // inputs it needs — no shared context object — so future popover
  // changes touch one factory call instead of a coupling layer.
  // `isInflight` (computed above with the cell values) gates both
  // per-area popovers' in-flight footer.
  // Canonical turn-number base: the loaded window's `firstLoadedTurnIndex`,
  // so the popovers' per-turn `#u{turn}` / `#a{turn}` addresses match the
  // transcript's paged numbering (0 for a full / non-windowed load).
  const turnNumberBase = snap.replayWindow?.firstLoadedTurnIndex ?? 0;
  // The running top-level call, set against its command's usual time.
  const liveCall = runningCall(snap.activeTurn?.messages ?? []);
  const liveCallMedian = useCallMedian(liveCall?.command ?? null);
  const timePopover = (
    <TimePopoverContent
      transcript={snap.transcript}
      turnNumberBase={turnNumberBase}
      runningCallMedianMs={liveCallMedian?.medianMs ?? null}
      inflight={
        snap.activeTurn !== null
          ? {
              currentTurnActiveMs: perTurnActiveMs,
              messages: snap.activeTurn.messages,
            }
          : null
      }
      onScrollToRow={onScrollToRow}
      // The card's arc, read off the same fact the ARC cell reads, so TIME
      // and ARC never disagree about which arc this card is walking.
      arc={
        arcFact?.timeline != null
          ? {
              timeline: arcFact.timeline,
              ledger: arcFact.steps,
              stopped: arcFact.arc?.stopped !== undefined,
              done: arcFact.arc?.done === true,
            }
          : null
      }
      nowMs={tickAt > 0 ? tickAt : undefined}
    />
  );
  const contextPopover = (
    <ContextPopoverContent
      breakdown={contextBreakdown}
      threshold={contextThreshold}
    />
  );
  const statePopover = (
    <StateChangeLogPopoverContent rows={stateChangeSnap.rows} />
  );
  const jobsPopover = (
    <JobsPopoverContent
      goal={goal}
      canClearGoal={isIdle && goalIsActive(goal)}
      onClearGoal={clearGoal}
      jobs={jobsLedger}
      transcript={snap.transcript}
      turnNumberBase={turnNumberBase}
      onScrollToRow={onScrollToRow}
      onStopJob={stopJob}
      onCancelScheduledWork={cancelScheduledWork}
      onStopLoop={stopLoop}
      onClearJobs={clearJobs}
      reports={codeSessionStore.reports}
    />
  );

  // The placard's body. The four readings stand in their shade, below, so
  // the placard shows the `/btw` side-question body alone (its own store,
  // unrelated to the code session), reachable only when a store is present.
  const placardBody =
    placard !== null && sideQuestionStore !== undefined
      ? <SideQuestionBody store={sideQuestionStore} annotation={annotation} pendingContextStore={pendingContextStore} />
      : null;

  // The readings' shade: the four bodies above, each under its title, in the
  // card's pane for it in the transcript slot. Portaled there because the
  // bodies are this row's; only the raised one is mounted.
  const readingShadeEl =
    arcShadeController !== undefined && transcriptPaneRef !== undefined && readingShadeHostEl !== null
      ? createPortal(
          <SessionReadingShade
            controller={arcShadeController}
            titles={READING_TITLES}
            bodies={{ state: statePopover, time: timePopover, context: contextPopover, jobs: jobsPopover }}
            transcriptPaneRef={transcriptPaneRef}
            covered={shadeCovered}
            onReturnKeyboard={onReturnKeyboard}
          />,
          readingShadeHostEl,
        )
      : null;

  // The placard element itself, before it is placed. On a showing card it is
  // portaled to the pane frame, where it stands up off the Z2 row's top, over
  // the transcript, the masthead and whatever is above the card. In the
  // chrome (a card nobody is looking at, the gallery) it renders in place
  // above the strip. One element either way.
  //
  // The anchor line is memoised because the placard's placement effect takes
  // this object as an input: a fresh one per render would tear down and
  // rebuild its `ResizeObserver` every time a telemetry value ticked.
  const placardLineStyle = useMemo(
    () =>
      placard?.line == null
        ? undefined
        : ({
            "--tugx-placard-line": `${placard.line}px`,
          } as React.CSSProperties),
    [placard?.line],
  );
  const placardEl =
    placard === null ? null : (
      <SessionPlacard
        open
        onClose={closePlacard}
        dismiss="auto"
        anchorCenter={placard.anchorCenter}
        // The visible canvas is what bounds an overhanging panel —
        // never the card, whose masthead the open form paints over ([B06]).
        boundEl={overhangForm && paneFrameEl !== null ? paneCanvasOf(paneFrameEl) : null}
        className={drawnElsewhere ? "session-telemetry-status-placard session-placard-drawn-elsewhere" : "session-telemetry-status-placard"}
        style={placardLineStyle}
        title={SIDE_QUESTION_TITLE}
        aria-label={SIDE_QUESTION_TITLE}
      >
        {placardBody}
      </SessionPlacard>
    );

  // Flat 5-cell flex row — STATE + TIME + CONTEXT + ARC + JOBS as
  // direct siblings. The row's `justify-content: center` (declared in
  // CSS) packs the cells as one group with a fixed inter-item `gap`;
  // the leftover width splits into equal flexing margins on the row's
  // far left and right. Every cell is a fixed-width box so the group's
  // width is constant and the cells never shift.
  return (
    <div
      ref={rowRef}
      className="session-telemetry-status-row"
      data-slot="session-telemetry-status-row"
      data-replay-inert={replayInert ? "true" : undefined}
      // The occupant hides the cells through CSS rather than unmounting them:
      // the five-cell row is unconditionally mounted ([L26]), and a fold is no
      // more a reason to break that than a phase transition is. [L06]. For the
      // compaction the hiding also reads `data-face` (written imperatively by
      // `useCompactionFace`): the cells stand while the run's face is
      // `behind` the cover, and stand down while it is showing or leaving.
      data-occupant={occupant ?? undefined}
    >
      {/* The one thing a folded card has to say, in place of its instruments
          ([B03]). The inline dialogs' own one-row vocabulary — a mark, a
          title at the dialog's own size and weight, an action on the trailing
          edge — so the row and the header-only dialog the transcript carries
          read as one family seen in two places.

          Cancel is the run's own cancel, taken off the store rather than
          rebuilt here: while the card is folded this row IS the run's surface
          (the cover declares `inhabit` and raises no panel), so without it the
          one way to stop a compaction would be to unfold first. */}
      {occupant === "compaction" ? (
        <CompactionOccupant cardId={cardId} showing={foldedShowing} />
      ) : null}
      {/* The deferred arrival's notice ([B03]/[B05]) — the inline-dialog
          vocabulary at row scale: the dialog's own mark, its own tone, a
          title, and **Unfold** on the trailing edge. The press opens the card
          and nothing else: the dialog is already mounted in the transcript,
          so unfolding IS presenting it, and the deck's pointerdown path
          already fronts the pane. The notice never dismisses itself — it
          stands until the dialog it speaks for is answered. */}
      {occupant === "question" || occupant === "permission" ? (
        <div
          className="session-telemetry-status-occupant"
          data-slot="session-telemetry-status-occupant"
          data-occupant={occupant}
          role="status"
        >
          <span
            className="session-telemetry-occupant-mark"
            data-icon-tone={occupant === "permission" ? "caution" : "info"}
            aria-hidden
          >
            {occupant === "permission" ? (
              <ShieldAlert size={16} />
            ) : (
              <MessageCircleQuestion size={16} />
            )}
          </span>
          <span className="session-telemetry-occupant-title">
            {foldArrivalTitle(occupant)}
          </span>
          <TugPushButton
            className="session-telemetry-occupant-action"
            emphasis="outlined"
            role="action"
            size="xs"
            onClick={() => {
              if (cardId !== null) unfoldCardForBiddenSurface(cardId);
            }}
          >
            Unfold
          </TugPushButton>
        </div>
      ) : null}
      {/* The card-scoped `/btw` placard — auto-dismiss, at the strip's
          trailing edge. On a showing card it goes to the pane frame — which
          clips nothing, where the chrome does — so it is seen whole, standing
          up off Z2 over the masthead and past the frame's top ([B07]). A card
          not on show keeps it in the chrome,
          whose offsetParent is the (position:relative)
          `.session-card-status-bar`, so the hide reaches it. */}
      {overhangForm && placardEl !== null
        ? createPortal(placardEl, paneFrameEl as HTMLElement)
        : placardEl}
      {readingShadeEl}
      <SessionTelemetryCell
        priority="state"
        label="STATE"
        onActivate={() => toggleReading("state")}
        pressed={raisedShade === "state"}
        focusGroup={focusGroup}
        focusOrder={cellOrder(0)}
        focusPolicy={focusPolicy}
      >
        <TugProgressIndicator
          variant="pulsing-dot"
          size={12}
          phase={statePhaseKey}
          phaseVisual={sessionSessionPhaseVisual}
          aria-hidden
        />
        <span className="session-telemetry-status-value" data-widest={SESSION_PHASE_WIDEST_LABEL}>
          {stateLabelText}
        </span>
        <TugProgressIndicator
          variant="pulsing-dot"
          size={12}
          phase={statePhaseKey}
          phaseVisual={sessionSessionPhaseVisual}
          aria-hidden
        />
      </SessionTelemetryCell>
      <SessionTelemetryCell
        priority="time"
        label="TIME"
        onActivate={() => toggleReading("time")}
        pressed={raisedShade === "time"}
        focusGroup={focusGroup}
        focusOrder={cellOrder(1)}
        focusPolicy={focusPolicy}
      >
        <span className="session-telemetry-status-value">
          {inertValue(
            isInflight || lastTurnHasTiming
              ? formatTimeMinutesSeconds(perTurnActiveMs)
              : "—",
          )}
        </span>
      </SessionTelemetryCell>
      <SessionTelemetryCell
        priority="context"
        label="CONTEXT"
        onActivate={() => toggleReading("context")}
        pressed={raisedShade === "context"}
        focusGroup={focusGroup}
        focusOrder={cellOrder(2)}
        focusPolicy={focusPolicy}
      >
        <span
          className="session-telemetry-status-value session-telemetry-status-value-context"
          data-context-threshold={contextThreshold}
        >
          <span className="session-telemetry-status-context-numerator">
            {inertValue(formatTokensCaps(contextTotal))}
          </span>
          <span className="session-telemetry-status-context-denominator">
            {`/ ${formatTokenCap(contextMax)}`}
          </span>
        </span>
      </SessionTelemetryCell>
      <SessionTelemetryCell
        priority="arc"
        label="CYCLE:ARC"
        onActivate={toggleArcShade}
        pressed={raisedShade === "cycle"}
        valueEmpty={arcCellEmpty}
        focusGroup={focusGroup}
        focusOrder={cellOrder(3)}
        focusPolicy={focusPolicy}
      >
        {replayInert ? (
          <span className="session-telemetry-status-value">—</span>
        ) : (
          // The arc's reading, or `None` with no arc: one construction and
          // one box for both, so nothing in the row moves when an arc is
          // bound or released.
          //
          // **No name.** The cell is ~110px, and a name is the one fact here
          // that can be arbitrarily long — so it ate the box and elided, which
          // spent every pixel on the thing the reader already knows (they
          // picked the arc) and pushed out the two that change while they
          // watch. Nothing in the cell can be truncated now, because nothing in
          // it would still be true truncated. The name is on the cell's own
          // `ARC` label as a reading, in the accessible label in full, and on
          // the shade one press away.
          //
          // **The fraction, or the phase's word.** The whole track lived here
          // for a while and it was the wrong box for it: a five-cell strip
          // squeezed under 78px draws ticks a pixel wide, which is a graphic
          // that cannot be read at the size it is drawn. So the cell says the
          // one thing that changes while somebody watches — the position in
          // the run — and before any step is declared it says where in the
          // lifecycle the arc is, in a word. The strip is on the surfaces
          // whose subject IS the arc: the Arcs card, the shade, and this cell's
          // own shade, one press away.
          //
          // **Authored exactly as STATE is.** Three siblings inside the value
          // wrap — a dot, the reading, a dot — not one indicator carrying a
          // `label`. That is the difference between the two shapes in this
          // row: JOBS puts its glyphs and its count inside one
          // indicator that stretches to the cell; STATE pins two glyphs to the
          // wrap's edges with `space-between` and centres a WORD between them.
          // The arc reading is a word, so it is STATE's shape, from STATE's
          // markup, under rules that say so.
          //
          // A stopped arc turns both dots danger and holds them still; an
          // asked one holds them in the attention tone, since it waits on an
          // answer rather than on a repair.
          //
          // **The two dots mount in one commit and stay mounted.** The loops
          // phase-lock by SHARING A START TIME
          // (`tug-progress-pulsing-dot.tsx`), and the pair gets one by
          // mounting together. This is the only value branch besides the
          // replay's dash, which has no dots, so no bind or release ever
          // carries one dot across from another reading and leaves its
          // partner to start a clock of its own.
          //
          // **The reading's slot names what it is.** An arc's reading is
          // `session-telemetry-arc-value`; the `None` of no arc is
          // `session-telemetry-arc-none`, on the same span, so a reader that
          // asks for the arc's value finds none where there is no arc.
          <>
            <TugProgressIndicator
              variant="pulsing-dot"
              size={12}
              state={arcIndicatorState}
              aria-hidden
            />
            <span
              className="session-telemetry-status-value"
              data-slot={
                arcCellEmpty
                  ? "session-telemetry-arc-none"
                  : "session-telemetry-arc-value"
              }
              aria-label={arcCellLabel}
              // With a cycle the box is sized for two readings, the cycle's
              // fraction beside the arc's widest word or fraction, so the
              // arc's reading changing never moves it.
              data-widest={
                cycleReading === null
                  ? ARC_CELL_WIDEST_WORD
                  : `${CYCLE_CELL_WIDEST_FRACTION}${CYCLE_ARC_JOINER}${ARC_CELL_WIDEST_WORD}`
              }
              data-widest-alt={
                cycleReading === null
                  ? ARC_CELL_WIDEST_FRACTION
                  : `${CYCLE_CELL_WIDEST_FRACTION}${CYCLE_ARC_JOINER}${ARC_CELL_WIDEST_FRACTION}`
              }
            >
              {cycleReading === null ? (
                arcReading
              ) : cycleShelvedAlone ? (
                <span className="session-telemetry-cycle-shelved" data-slot="session-telemetry-cycle-shelved">
                  {cycleReading.text}
                </span>
              ) : (
                // Two readings in one row, written as the label is: the
                // cycle's, a colon, the arc's. Each has its own slot, so a
                // reader can ask for either alone; with no arc its slot
                // holds a dash.
                <span className="session-telemetry-cycle-arc-pair">
                  <TugTooltip content={cycleReading.count ?? cycleReading.label}>
                    <span data-slot="session-telemetry-cycle-fraction">{cycleReading.text}</span>
                  </TugTooltip>
                  <span className="session-telemetry-cycle-arc-colon" aria-hidden>
                    {CYCLE_ARC_JOINER}
                  </span>
                  <span data-slot="session-telemetry-arc-reading">
                    {arcReading !== "" ? arcReading : "—"}
                  </span>
                </span>
              )}
            </span>
            <TugProgressIndicator
              variant="pulsing-dot"
              size={12}
              state={arcIndicatorState}
              aria-hidden
            />
          </>
        )}
      </SessionTelemetryCell>
      <SessionTelemetryCell
        priority="jobs"
        label="JOBS"
        onActivate={() => toggleReading("jobs")}
        pressed={raisedShade === "jobs"}
        valueEmpty={jobsDisplayCount === 0}
        focusGroup={focusGroup}
        focusOrder={cellOrder(4)}
        focusPolicy={focusPolicy}
      >
        {replayInert ? (
          <span className="session-telemetry-status-value">—</span>
        ) : (
          <TugProgressIndicator
            variant="pulsing-dot"
            glyphPosition="both"
            layout="spread"
            size={12}
            state={jobsIndicatorState}
            label={jobsLabelText}
            labelSize="xs"
            labelWeight="bold"
            labelAlign="center"
            phaseLabels={{
              none: WORK_CELL_WIDEST_WORD,
              max: "00",
            }}
            aria-label={jobsSummary}
          />
        )}
      </SessionTelemetryCell>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Per-turn renderers (Z1)
// ---------------------------------------------------------------------------

export interface SessionTurnTelemetryProps {
  turn: TurnEntry;
}

/** Per-turn Claude-active duration (committed turns only). */
export const SessionTelemetryPerTurnDuration: React.FC<SessionTurnTelemetryProps> = ({
  turn,
}) => (
  <span
    className="session-telemetry-text"
    data-slot="session-telemetry-per-turn-duration"
  >
    {turnHasTiming(turn) ? formatDurationMs(turn.activeMs) : "—"}
  </span>
);

/** Per-turn cost in USD (committed turns only). */
export const SessionTelemetryPerTurnCost: React.FC<SessionTurnTelemetryProps> = ({
  turn,
}) => (
  <span
    className="session-telemetry-text"
    data-slot="session-telemetry-per-turn-cost"
  >
    {formatUsd(turn.cost.totalCostUsd)}
  </span>
);

/** Per-turn time-to-first-token (committed turns only). */
export const SessionTelemetryPerTurnTtft: React.FC<SessionTurnTelemetryProps> = ({
  turn,
}) => (
  <span
    className="session-telemetry-text"
    data-slot="session-telemetry-per-turn-ttft"
  >
    {turn.ttftMs !== null ? formatDurationMs(turn.ttftMs) : "—"}
  </span>
);
