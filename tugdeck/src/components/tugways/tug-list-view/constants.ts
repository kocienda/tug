/**
 * The list view's tuning constants and the shapes its body's internal
 * bookkeeping records.
 */

import type { CapturedElementAnchor } from "@/lib/resize-episode";
import type { TugListRevealRequest, TugListViewCellRole } from "./types";

/**
 * The pane frame a held interior stands in: the shell's pane, or a body
 * page's own frame, which wears its pane's crossing as the shell relays it.
 */
export const HELD_FRAME_SELECTOR = ".tug-pane[data-pane-id], .body-pane-frame[data-pane-id]";

/**
 * Default per-kind estimated height used when the consumer's delegate
 * omits `listViewEstimatedHeightForKind`. Matches the JSDoc on
 * `TugListViewDelegate.listViewEstimatedHeightForKind`.
 */
export const DEFAULT_ESTIMATED_HEIGHT = 60;

/**
 * Number of cells rendered above and below the visible viewport.
 * Trades DOM weight for scroll smoothness — three cells of overscan
 * is enough to absorb a frame of fast scrolling at typical row
 * heights without keeping a giant subtree in memory.
 *
 * Step 4 may surface this as a delegate option; for v1 it's a
 * primitive-internal constant.
 */
export const OVERSCAN_COUNT = 3;

/** Top-edge tolerance (CSS px) for the `onAtTopChange` signal — a few
 *  pixels of slop so a sub-pixel resting `scrollTop` still reads "at top." */
export const AT_TOP_EPSILON = 4;

/**
 * `scrollToIndex` two-pass correction threshold (CSS pixels). If the
 * measured offset for the target row differs from the estimated
 * offset used in pass 1 by more than this amount, pass 2 issues a
 * corrective `scrollTo`. Below the threshold, sub-pixel rounding
 * noise shouldn't trigger a second scroll write that the user might
 * perceive as a small jump. Sourced from [D03].
 */
export const SCROLL_CORRECTION_THRESHOLD_PX = 4;

/**
 * Drift beyond which a pending two-pass correction concedes the
 * scroll position to whoever moved it. Pass 1 records the post-write
 * `scrollTop` read-back (browser clamping folded in); if the
 * correction effect later finds the scroller more than this far from
 * that baseline, some actor the list view cannot see moved it — a
 * user gesture, above all the event-silent native scrollbar — and
 * issuing the deferred correction would snap them to a stale target.
 * Matches SmartScroll's `RESTORE_SUPERSEDE_DRIFT_PX`.
 */
export const SCROLL_CORRECTION_SUPERSEDE_DRIFT_PX = 8;

/**
 * How long a `revealRange` may stay live before it gives up and settles
 * `failed("deadline")`. Generous: a far jump across evicted rows has to
 * wait for a windowing commit, a mount, and a measurement, and a fold
 * opening inside the target row adds more. Short enough that a reveal
 * that is never going to land says so while the user still remembers
 * asking.
 */
export const RANGE_REVEAL_DEADLINE_MS = 3000;

/**
 * How many corrective scroll writes one reveal may issue. Each write is
 * a measured placement against a live rect, so the second and third only
 * happen when the geometry moved under the first — a row that re-measured
 * taller, a fold that opened. Past three the page is moving for reasons
 * this reveal cannot chase, and chasing it is how a reveal becomes a
 * judder.
 */
export const RANGE_REVEAL_MAX_WRITES = 3;

/** Breathing room inside the band, top and bottom (CSS pixels). */
export const RANGE_REVEAL_BAND_PAD_PX = 8;

/**
 * The one live `revealRange`, or `null`.
 *
 * **Read `rangeReveal`, not `reveal`.** This file's bare `reveal*`
 * vocabulary — `revealSeam`, `revealObserver`, `noteRevealed` — belongs
 * to an unrelated machine: the list's own box becoming visible again
 * after a hidden-tab cycle. The prefix keeps the two apart.
 */
export interface RangeRevealState {
  /** Bumped per reveal, so a stale timer's callback can tell it is stale. */
  gen: number;
  index: number;
  request: TugListRevealRequest;
  startedAt: number;
  writes: number;
  /**
   * The post-write `scrollTop` read-back, with browser clamping folded
   * in. Anything else moving the scroller shows up as drift from this,
   * which is the only thing that catches the event-silent native
   * scrollbar — it never raises `isUserScrolling` at all.
   *
   * Re-based onto every DECLARED write since (`SmartScroll`'s
   * `programmaticWriteSeq` / `lastWriteTop`): an embedded editor placing
   * its own match, or the list's own compensation, moves the scroller
   * without being the user. See `list-view-reveal-drift.ts`.
   */
  armedTop: number | null;
  /** `SmartScroll.programmaticWriteSeq` as of `armedTop`. */
  armedWriteSeq: number;
  /**
   * Whether the target cell has delivered a `ResizeObserver` entry since
   * it mounted. A freshly-mounted row is placed against an ESTIMATED
   * height, so a rect that reads in-band before the first measurement
   * can be in-band about the wrong geometry.
   */
  measuredSinceMount: boolean;
  deadline: ReturnType<typeof setTimeout> | null;
}

/**
 * Trailing settle interval for width invalidation (ms). A live
 * splitter drag fires the width observer every frame; wiping the
 * measured-height ledger per fire forces a full remount + re-measure
 * cycle per tick. Instead each qualifying fire restarts this timer
 * and the invalidation body runs once, at rest. Long enough that a
 * continuous drag coalesces to one wipe; short enough that a discrete
 * resize (window snap, pane preset) re-measures promptly. A plain
 * `setTimeout` — never rAF, which background windows suspend.
 */
export const WIDTH_INVALIDATION_SETTLE_MS = 200;

/**
 * Role assigned to a cell when the data source omits `roleForIndex`
 * or returns `undefined` for an index. Single source of truth for the
 * "cell" default so the inline reads in render, click, and keydown
 * paths agree on the fallback identity.
 */
export const DEFAULT_CELL_ROLE: TugListViewCellRole = "cell";

/**
 * Movement below which a `scrollTop` difference across a commit is
 * noise rather than displacement. Sub-pixel layout rounding and the
 * fractional heights the ledger carries can shift the position by a
 * fraction; two pixels sits above that and far below any real clamp
 * (the field captures were thousands of pixels).
 */
export const DISPLACEMENT_EPSILON_PX = 2;

/**
 * Height the clamp simulation shortens the top spacer by. Large
 * enough to pull the scroll maximum below `scrollTop` from a position
 * near the bottom of an evicting transcript, small enough to stay
 * inside a realistic window's spacer.
 */
export const SIMULATED_CLAMP_SHRINK_PX = 2000;

/**
 * Where the reader was when a width burst began, as the last commit before it
 * sampled: the element under the scrollport top, and the row and offset into
 * it that stand in once that element has left the list.
 */
export interface ReflowAnchor {
  element: CapturedElementAnchor | null;
  index: number;
  rowOffset: number;
}

/**
 * What the displacement bracket remembers from one commit to the next.
 *
 * `scrollTop` is the position that commit observed, so the next
 * bracket's unchanged-position suppressor compares against it.
 * `following` is the follow-bottom state as of the commit, recorded in
 * any displacement record so the trace shows what the defect landed on.
 */
export interface CommitGeometry {
  userActivitySeq: number;
  programmaticWriteSeq: number;
  scrollTop: number;
  following: boolean;
}

/**
 * One departed row whose ledger charge disagreed with its last live
 * rendered extent — the per-row term of a conservation violation.
 */
export interface ConservationRowDiff {
  index: number;
  kind: string;
  /** What the spacer charges for the row (ledger outer extent). */
  ledger: number;
  /** What the row actually occupied while mounted (border-box + gap). */
  live: number;
}

/**
 * One eviction's height accounting. `delta = sumLedger - sumLive` is
 * the document height error the swap introduced: negative means the
 * document SHRANK by that many pixels — the quantity a browser clamp
 * then acts on.
 */
export interface ConservationEvent {
  departed: number;
  sumLedger: number;
  sumLive: number;
  delta: number;
  first: number;
  last: number;
  itemCount: number;
  scrollHeight: number;
  rows: ConservationRowDiff[];
}

/** Ledger-vs-live audit row for a currently mounted cell. */
export interface LedgerAuditRow {
  index: number;
  kind: string;
  ledger: number | null;
  live: number;
  delta: number;
}

export interface LedgerAudit {
  gap: number;
  mounted: number;
  /** Largest |ledger − live| across mounted cells. */
  worst: number;
  /** Mismatching cells only (|delta| ≥ 0.5px or no ledger entry). */
  rows: LedgerAuditRow[];
}

/**
 * One commit's post-layout geometry, as the commit bracket saw it.
 * A dip in `h` between consecutive entries is an inter-commit document
 * shrink; a displaced `top` with `h` steady on both sides means the
 * shrink-and-recover happened entirely inside one commit's layout
 * passes, where only the clamped position survives as evidence.
 */
export interface CommitGeometryRecord {
  top: number;
  h: number;
  ts: number;
  bs: number;
  first: number;
  last: number;
  n: number;
}

