/**
 * test-surface.ts -- In-app test harness surface (`window.__tug`).
 *
 * Scope of this module
 * --------------------
 * Exports {@link TugTestSurface} — the TypeScript interface the Swift
 * bridge talks to via `evaluateJavaScript` — and
 * {@link createTugTestSurface}, which binds that interface to a live
 * {@link DeckManager} instance. Also contains the `__tugTestMode`
 * guarded attach that installs `window.__tug` from `main.tsx`.
 *
 * Authoritative references
 * ------------------------
 * - [D01]: per-test isolation via granular `reset`.
 * - [D03]: DEBUG-only / release-safe.
 * - [D11]: surface is versioned; harness handshakes.
 *
 * DEV/test-mode gating
 * --------------------
 * The `window.__tug` global is attached only when
 * `import.meta.env.DEV && window.__tugTestMode === true`. The
 * attach site lives in {@link attachTugTestSurface} so `main.tsx`'s
 * boot path stays readable. Release builds never reach the attach
 * path (Vite strips the `if (import.meta.env.DEV && ...)` branch) and
 * production dev builds never reach it either unless the Swift host
 * injects the `__tugTestMode` flag via a DEBUG-only `WKUserScript`
 * ([D03]/[D08]).
 *
 * Versioning
 * ----------
 * {@link SURFACE_VERSION} is a semver string literal baked into the
 * surface. The harness reads it during the handshake ([D11]) and
 * rejects connections whose major version doesn't match. Bump the
 * major on breaking changes, the minor on additive changes, and
 * coordinate with the in-app harness when the wire shape changes.
 */

import { DEFAULT_LAYOUT_ROLE, getAllRegistrations, type LayoutRole } from "./card-registry";
import type { DeckManager } from "./deck-manager";
import type { UsageStore } from "./lib/usage-store";
import { getLookoutStore } from "./lib/lookout-store";
import type { IDeckManagerStore } from "./deck-manager-store";
import type { DeckState, CardStateBag } from "./layout-tree";
import {
  defaultSidebarSide,
  slotOffsetProperty,
} from "./lib/layout-imposer";
import { deckTrace, type DeckTraceEvent } from "./deck-trace";
import { bulletin } from "./components/tugways/tug-bulletin";
import { labFlags } from "./lib/lab-flags";
import { listViewProbeForScroller } from "./components/tugways/tug-list-view";
import { smartScrollForElement } from "./lib/smart-scroll";
import { getShellDeck } from "./lib/deck-store-registry";
import { raiseCard } from "./focus-transfer";
import { BASE_FOCUS_MODE, getFocusManager } from "./components/tugways/focus-manager";
import { currentGesture } from "./gesture-interpreter";
import { gestureScope } from "./lib/gesture-scope";
import { tearDownSettleForTest } from "./components/chrome/settle-engine";
import { writeCanvasSlotProperty } from "./components/chrome/place-properties";
import {
  _ingestOverviewFrameForTest,
  _ingestOverviewPageForTest,
  getOverviewStore,
} from "./lib/overview-store";
import { _ingestDigestFrameForTest, getDigestStore } from "./lib/digest-store";
import { _ingestDraftFrameForTest } from "./lib/changeset-draft-store";
import {
  ACTIVITY_DESCRIPTORS,
  getSessionActivityStore,
  type ActivityChannel,
} from "./lib/session-activity-store";
import { peekSparklineHost } from "./components/tugways/tug-sparkline";
import {
  dictionaryLookupFor,
  type DictionaryLookupRequest,
} from "./lib/dictionary-lookup";
import { textMeasurer, whenFaceLoaded } from "./lib/font-metrics";
import type { SparklineInstrumentState } from "./lib/sparkline-instrument";
import { nodeToPath, selectionGuard } from "./components/tugways/selection-guard";
import {
  cardSessionBindingStore,
  cardLine,
  cardSeatedSegment,
  type CardSessionMode,
} from "./lib/card-session-binding-store";
import { publishListCardBindingsOk } from "./lib/session-ledger-events";
import { markHarnessSession } from "./lib/harness-sessions";
import type { CardBinding, SessionRow } from "./protocol";
import { FeedId } from "./protocol";
import type { IngestSpikeRequest, IngestSpikeResponse } from "./lib/workers/ingest-worker";
import { cardServicesStore } from "./lib/card-services-store";
import { readRestoreHold } from "./body/body-publisher";
import { compactionProgressStore } from "./lib/compaction-progress-store";
import { arcPressStore, type ArcTransportVerb } from "./lib/arc-press-store";
import { getConnection } from "./lib/connection-singleton";
import { sendCloseSessionKeepingBinding, sendSpawnSession } from "./lib/session-lifecycle";
import { fireNewSpawn, sessionRestoreRegistry } from "./lib/session-restore";
import { handOffToBody, isDeferredBody } from "./lib/body-handoff";
import { sessionLineStore } from "./lib/session-line-store";
import { applyRestoredShellExchanges } from "./lib/shell-session-store";
import type { AtomSegment } from "./lib/tug-atom-img";
import { dispatchAction, getResponderChainManager } from "./action-dispatch";
import { writeSessionAtomToClipboard } from "./lib/session-atom";
import {
  resolveSessionIdentity,
  sessionCitation,
  sessionDisplayTitle,
} from "./lib/session-identity";
import { sessionNameStore } from "./lib/session-name-store";
import { readClipboardViaNative } from "./lib/tug-native-clipboard";
import { getOnScreenTheme } from "./contexts/theme-provider";
import { captureChartShareState } from "./lib/chart/chart-share-capture";
import { sharePick, shareRender, type ShareDoneResult, type ShareRenderOutcome } from "./lib/os-share";
import type { ChartLayers } from "./lib/lazy/load-tuggraphics";
import {
  buildShareFigureDocument,
  buildShareRenderDocument,
  buildShareSlice,
  selectableEntryKeys,
  shareHeader,
  shareTurnNumbers,
  shareTurnTokens,
  shareOfferRuns,
  type ShareToolMode,
} from "./lib/share-turns";
import { parseClipboardSidecar } from "./components/tugways/editor-kit/clipboard-filters";
import type { ListOverviewPostsOk, RateLimitInfo } from "./protocol";
import { getTugbankClient } from "./lib/tugbank-singleton";
import { cutDetector } from "./lib/cut-detector";
import {
  settleFrameProbe,
  type SettleFrameReading,
} from "./lib/settle-frame-probe";
import { cardsSelectionStore, getLayoutCursorCard } from "./lib/cards-selection-store";
import type { TaggedValue } from "./lib/tugbank-client";
import type {
  LiveTurnPerf,
  ReplayIngestPerf,
} from "./lib/code-session-store";
import { clearMarks } from "./lib/perf-marks";
import {
  snapshotParsesByIdentity,
  snapshotRowParseCounters,
  type RowParseCountersSnapshot,
} from "./lib/markdown/parse-counters";
import { renderIncremental } from "./lib/markdown/render-incremental";
import { isRenderedPending, isRenderedRecord } from "./lib/ingest/rendered-merge";
import { bodyCardsStore } from "./lib/body-cards-store";
import { bodyVisibilityStore } from "./lib/body-visibility-store";
import { harnessBodyDelays } from "./bus/declarations/deck";
import { postToHost } from "./host/channel";
import { bodyDelaysToHost, type BodyDelays } from "./host/declarations/lifecycle";
import { holdMakeAhead } from "./lib/body-make-ahead";
import { holdSpaceFollow } from "./lib/space-follow-hold";
import { cardPhaseNow } from "./lib/card-phase-watch";
import { setKeptOverride, setUnkeptOverride } from "./lib/body-kept";
import { getCardCloseGuard } from "./lib/card-close-guard";
import { autoResumeStore } from "./lib/auto-resume-store";
import { cycleCitationStore } from "./lib/cycle-citation-store";
import { requestPreview, type PreviewItem, type PreviewOutcome } from "./lib/preview-request";
import { getSessionLedgerStore } from "./lib/session-ledger-store";
import {
  annotateCounters,
  type AnnotateCountersSnapshot,
} from "./lib/annotator/annotate-counters";

// ---------------------------------------------------------------------------
// Public types (`TugTestSurface`)
// ---------------------------------------------------------------------------

/**
 * The `window.__tug` surface version. Bumped on breaking changes; the
 * Phase 2 harness handshake (see [D11]) asserts compatibility before
 * issuing any other RPC.
 *
 * Matched on major. Minor bumps denote additive fields only.
 *
 * `1.1.0` (harness extensions, 2026-04-24): adds the introspection
 * family — {@link TugTestSurface.getElementText},
 * {@link TugTestSurface.getElementValue},
 * {@link TugTestSurface.getElementAttribute},
 * {@link TugTestSurface.getElementBounds},
 * {@link TugTestSurface.getElementState},
 * {@link TugTestSurface.getActiveElement},
 * {@link TugTestSurface.getSelection},
 * {@link TugTestSurface.getComputedStyleValue}. The native-gesture
 * and keyboard-control families live out-of-band on the RPC bridge
 * (see `tugapp/Sources/TestHarness/NativeEventHandlers.swift`) — JS
 * cannot post `CGEvent`s, so there is nothing for `__tug` to expose
 * for those verbs. Major stays `1`; additive.
 *
 * `1.2.0`: adds EM-card
 * observation surface — {@link TugTestSurface.getEmCardState} and
 * {@link TugTestSurface.awaitEngineReady}. `getEngineSelection` and
 * `drainTugcodeTurn` are not separate surface entry points: the former is
 * subsumed by `getEmCardState().engineSelection`, the latter
 * requires tugcast-bypass plumbing not yet in place. Tugcode
 * lifecycle delegates (`startTugcode` / `stopTugcode` / etc.)
 * live as RPC verbs on the App handle in `_harness/index.ts`,
 * not on `__tug.*` — page-side delegates would be a layering
 * violation (only Swift can spawn subprocesses). Major stays `1`;
 * additive.
 *
 * `1.3.0`: adds
 * {@link TugTestSurface.getCardStateBag} (full bag introspection
 * for [AT0017] saveState-RPC-parity) and {@link TugTestSurface.closePane}
 * (whole-pane teardown for [AT0019] flush coverage). Markdown content
 * fixtures for [AT0014] / [AT0023] ride through a separate
 * `fixture-markdown-50kb` card registration that bakes 50KB of
 * static content on mount — no test-specific surface needed.
 * Additive; major stays `1`.
 *
 * `1.4.0`: adds
 * {@link TugTestSurface.appReload} and
 * {@link TugTestSurface.getReadyGen}. `appReload` invokes the
 * same `dispatchAction({ action: "reload" })` path the
 * `Maker > Reload` menu fires — `prepareForReload` →
 * synchronous flush → `location.reload()`. `getReadyGen` returns
 * a generation counter that {@link attachTugTestSurface}
 * increments at every page boot, persisted across reloads via
 * `sessionStorage`. The bun-side `app.appReload()` records the
 * pre-reload value, fires `appReload`, and polls `getReadyGen`
 * until it advances — that's the "the new page is up" signal,
 * tolerant of mid-navigation `evaluateJavaScript` errors.
 * Additive; major stays `1`.
 *
 * `1.7.0`: adds {@link TugTestSurface.ingestRateLimit} — drives the
 * app-level, account-global rate-limit store so the banner app-test
 * ([#step-3.5]) can mount / clear the deck-wide banner without a live
 * claude limit. Additive; major stays `1`.
 *
 * `1.8.0`: adds {@link TugTestSurface.ingestSessionMetadata} — drives a dev
 * card's `SessionMetadataStore` with a decoded `session_capabilities` /
 * `system_metadata` payload, so the Z4B effort-chip app-test ([#step-4]) can
 * mount the chip and exercise its model gate without a live claude handshake.
 * The chip reads its own `SESSION_SIDEBAND` FeedStore, which the
 * `driveSession`/`ingestFrame` (CodeSessionStore) path does not reach.
 * Additive; major stays `1`.
 *
 * `1.10.0`: adds `ingestGitDiff` — drives a session card's `GitDiffStore` with
 * a decoded `git_diff_response` payload, so the `/diff` sheet app-test
 * ([#step-10b]) can render the per-file accordion without a live tugcast git
 * round-trip (which [#step-10a]'s subprocess test proves). Additive; major
 * stays `1`. **Removed in `2.0.0`.**
 *
 * `1.12.0`: adds {@link TugTestSurface.getSessionPerf} — reads a bound dev
 * card's perf instrumentation (replay-ingest / live-turn commit counters +
 * row-parse counters) so the resume-performance baseline and budget
 * app-tests assert internal splits without scraping the log stream.
 * Additive; major stays `1`.
 *
 * `1.14.0`: adds `ingestSideQuestionAnswer` — settles a
 * session card's `SideQuestionStore` with a decoded `side_question_answer`
 * payload, so the `/btw` overlay app-test can render an answer (and assert the
 * transcript stays clean) without a live claude round-trip. Additive; major
 * stays `1`. **Removed in `2.25.0`.**
 *
 * `1.15.0`: adds {@link TugTestSurface.reprojectFocus} — asks the focus engine
 * to reproject its DOM marks from current state, so a test can prove the marks
 * are a convergent image of that state (reproject, diff, expect no change)
 * rather than a residue of the transitions that wrote them. Additive; major
 * stays `1`.
 *
 * `1.17.0`: adds `publishPulseFrame` — delivers a PULSE frame body as if it
 * arrived over the wire, so a test can put a beat on screen without a live
 * commentator behind it. Renamed in `2.18.0`.
 *
 * `1.16.0`: adds {@link TugTestSurface.currentGesture} — the live pointer
 * gesture's classification record, so a test can assert what the interpreter
 * decided (activation, promotion, placement, the named reasons) rather than
 * only the downstream effects. Additive; major stays `1`.
 *
 * `1.18.0`: adds {@link TugTestSurface.setTranscriptEvictionDisabled} — the
 * tile-ledger cell's A/B arm (scrolling-memory-diet §G2): renders session
 * transcripts with `evictOffscreen` withheld so the lab can compare graphics
 * backing store between the evicted and full-inline DOM at identical layer
 * height. Additive; major stays `1`.
 *
 * `1.19.0`: adds {@link TugTestSurface.activateCard} — the raise gesture as
 * a surface verb (mirrors `closePane`), for the buried-pane cell
 * ([AT0332]): a fully-buried pane cannot be reached by a click, so the test
 * raises it the way a Cards card row does, through
 * `DeckManager.activateCard`. Additive; major stays `1`.
 *
 * `1.20.0`: adds {@link TugTestSurface.getScrollDisplacementCount} and
 * {@link TugTestSurface.forceCommitClamp} — the displacement bracket's two
 * seams. The reader returns the count as a number rather than by scraping
 * `data-scroll-displacements`; the clamp simulator reproduces a real
 * commit-scoped browser clamp from *inside* a React commit, which `evalJS`
 * cannot reach from outside. Both resolve the scroller by its
 * `data-tug-scroll-key` selector. Additive; major stays `1`.
 *
 * `1.21.0`: adds {@link TugTestSurface.setTranscriptFollowBottom} — forces a
 * scroller's follow-bottom flag through the scroller registry. The
 * disengaged-at-the-bottom state cannot be reached by `scrollTop` assignment
 * (a downward assignment into the band re-engages before the test can assert),
 * and that state is precisely the one the field reports describe. Additive;
 * major stays `1`.
 *
 * `1.22.0`: adds {@link TugTestSurface.getListConservation} — the eviction
 * height-accounting probe. Returns the per-eviction ledger-vs-live records
 * accumulated since mount plus a same-moment audit of every mounted cell, so
 * a test can measure the document height error a window swap introduced
 * rather than inferring it from `scrollTop` symptoms. Additive; major
 * stays `1`.
 *
 * `1.23.0`: {@link TugTestSurface.getListConservation} additionally returns
 * `floor` — the extent floor's current height and calibrated bottom inset,
 * so a test can assert the floor is standing (height tracks the settled
 * extent) rather than inferring its presence from the absence of
 * displacements. Additive; major stays `1`.
 *
 * `1.24.0`: the displacement bracket is an assertion layer. A clamp armed
 * through {@link TugTestSurface.forceCommitClamp} is witnessed — counted,
 * traced, attributed via `noteExternalWrite` — and the position is left
 * where the browser put it; nothing counter-writes it back. The
 * `scroll-displacement` trace event loses its `repaired` and
 * `priorRepairHeld` fields with the machinery. Behavioral; major stays `1`
 * because every surface method keeps its signature.
 *
 * `1.25.0`: {@link TugTestSurface.deleteTugbankValue} — the deletion half of
 * `setTugbankValue`, for the domains where a key's absence is the meaningful
 * state (a keymap override reset is a `DELETE`). Additive; major stays `1`.
 *
 * `2.0.0`: REMOVES `ingestGitDiff` and the per-card `GitDiffStore` behind it.
 * The `/diff` sheet it was built for is gone (`/diff` opens the Project Diff
 * card), and every remaining diff surface sources its own store off the shared
 * unfiltered feed in `changeset-diff-store` — so the card-scoped store had no
 * reader left and its GIT_DIFF feed subscription was waking per card for
 * nothing. A removal is breaking by the rule above, hence the major; no
 * consumer gates on this constant, and the harness's own surface version
 * (`_harness/index.ts`) is a separate number that does not move.
 *
 * `2.1.0`: adds {@link TugTestSurface.publishOverviewPost} — delivers a OVERVIEW
 * frame body as if it arrived over the wire, so a test can put a Observer post
 * with its refs on the card without a live Observer behind it. Additive; major
 * stays `2`.
 *
 * `2.2.0`: adds {@link TugTestSurface.recordActivity} — records units on a
 * session's activity channel through the real `SessionActivityStore`, so a test
 * can drive a live sparkline tape deterministically instead of waiting on a
 * real stream. Additive; major stays `2`.
 *
 * `2.3.0`: adds {@link TugTestSurface.getPaneRecord} — a pane's STORED
 * position, size, slot, and width stamp, so a test can assert what a derived
 * presentation did NOT write. Additive; major stays `2`.
 *
 * `2.4.0`: adds {@link TugTestSurface.publishSessionUpdated} — delivers a
 * `session_updated` ledger row through the real action dispatch, so a test can
 * rename a session the way the wire does and watch every identity surface
 * repaint. Additive; major stays `2`.
 *
 * `2.5.0`: adds {@link TugTestSurface.copySessionAtom} — writes a session atom
 * to the real pasteboard through the production writer, so a test can assert
 * the flavors and the paste round-trip without driving a context menu.
 * Additive; major stays `2`.
 *
 * `2.6.0`: adds {@link TugTestSurface.measureFaceAdvance} — the advance of a
 * string in the face an element actually renders in, through the production
 * `font-metrics` pair, so a width constant derived from a type size can be
 * pinned against the real render instead of against a fallback. Additive;
 * major stays `2`.
 *
 * `2.7.0`: adds {@link TugTestSurface.publishOverviewPostsPage} — hands a
 * `list_overview_posts_ok` body to the production CONTROL-response bus, the
 * page sibling of `publishOverviewPost`'s feed frame. It exists because
 * `publishOverviewPost` cannot reach paging at all: it routes to the client
 * store's fold and never touches the wire, so nothing it publishes is ever
 * persisted and no amount of it seeds a ledger to page through. This enters
 * the production chain one function later than a wire response does, and
 * drives the real correlation, dedupe, prepend, and scroll compensation.
 * Additive; major stays `2`.
 *
 * `2.8.0`: adds {@link TugTestSurface.getTugbankValue} — the read counterpart
 * to `setTugbankValue`. A card's per-card view settings resolve from the deck
 * defaults until the first change and are card-local afterwards, and the two
 * states look identical on screen; only the store says which one is in force.
 * Additive; major stays `2`.
 *
 * `2.9.0`: adds the cut-detector trio — {@link TugTestSurface.armCutDetector},
 * {@link TugTestSurface.disarmCutDetector}, and
 * {@link TugTestSurface.takeCutRecords}. The deck promises every layout change
 * travels rather than jumps; armed, the detector samples each imposed frame per
 * animation frame and records any that changed geometry with nothing animating
 * it, which is the only way a test can hold the deck to that promise across a
 * whole gesture rather than at two sampled instants. Additive; major stays `2`.
 *
 * `2.10.0`: adds {@link TugTestSurface.setLayoutSelection} and
 * {@link TugTestSurface.getLayoutSelection}. The layout selection is what the
 * deck's slot and width verbs act on, and it is built by pointer gestures with
 * modifiers held in a rail's list — reproducible, but a long way from the
 * behavior under test when what is under test is the VERB. These two write and
 * read the set directly so a chord can be driven against a known selection.
 * Additive; major stays `2`.
 *
 * `2.11.0`: adds {@link TugTestSurface.probeBatchGesture}. The gesture
 * transaction is a store-layer contract — nested batches join the outer one,
 * a throw still fires the pending notify, a batch that mutates nothing
 * notifies nobody — and `DeckManager` is browser-coupled (window timers,
 * tugbank, lifecycle), so no unit test constructs one to check that. The probe
 * drives the live store and hands back the subscriber-call count, which is the
 * only place those semantics can be asserted against the real object.
 * Additive; major stays `2`.
 *
 * `2.13.0`: adds {@link TugTestSurface.dictionaryLookupProbe}. What the
 * definition panel anchors to is a text baseline derived from the metrics of
 * the face actually rasterized, so it means nothing outside a real window with
 * the real fonts loaded. The only other way to see the number is to activate
 * the menu row, which puts a system panel on the user's screen; the probe reads
 * the payload without asking AppKit for anything. Additive; major stays `2`.
 *
 * `2.14.0`: adds {@link TugTestSurface.publishDraftFrame} — delivers a
 * `changeset_draft_state` / `changeset_draft_delta` CONTROL body as if it had
 * arrived over the wire, so a test can watch the landing composer take a
 * streamed commit message without a live scribe behind it. The store, the
 * composer, the editor and the scroll are all the production ones; only the
 * transport is stood in for. Additive; major stays `2`.
 *
 * `2.16.0`: adds {@link TugTestSurface.probeStripCommit}. A commit now declares
 * how it lands, and the settle declines a `"cut"` — but the gestures that pass
 * one are pointer drags whose release also commits an arrangement change, so
 * the batch resolves to `"cross"` and the lone-cut path never runs under them.
 * The probe drives the two halves a scroll gesture is made of, a per-frame
 * property write and one store commit, with the landing named, which is the
 * only way to assert that a cut arms nothing. Additive; major stays `2`.
 *
 * `2.17.0`: {@link TugTestSurface.getPaneRecord} gains `folded` — the pane
 * flag the folded Session form is written from ([P01]). Read here rather
 * than off the frame's `data-folded` because a step that lands the flag
 * before the form has anything to say still needs to assert the commit.
 * Additive; major stays `2`.
 *
 * `2.18.0`: renames the beat trio for the vocabulary the whole subsystem now
 * carries — `publishPulseFrame` → {@link TugTestSurface.publishDigestFrame},
 * `_ingestPulseFrameForTest` → `_ingestDigestFrameForTest`, `getPulseStore` →
 * `getDigestStore`. The frame body's `"type"` is `"digest"` too, so a test
 * carrying the old spelling is dropped by the parser rather than misread.
 * Renaming, not adding; major stays `2` because the surface is the app's own
 * test seam and its only clients are in this repository.
 *
 * `2.20.0`: drops the roster-frame publisher with the feature it was the only
 * door onto. Nothing else delivered that frame body, so no caller survives
 * the removal. Major stays `2` because the surface is the app's own
 * test seam and its only clients are in this repository.
 *
 * `2.21.0`: adds `publishCardBindings`, which puts a synthetic
 * `list_card_bindings_ok` frame on the real ledger bus so a test can fill the
 * bindings-ledger cache ([P08]) for cards in a workspace nobody has opened.
 * Additive; minor bump.
 *
 * `2.22.0`: adds `startListReveal` / `takeListRevealOutcome`, the door onto
 * `TugListViewHandle.revealRange` before any product code drives it.
 * Additive; minor bump.
 *
 * `2.24.0`: adds the settle-frame-probe quartet — {@link
 * TugTestSurface.armSettleFrameProbe}, {@link
 * TugTestSurface.disarmSettleFrameProbe}, {@link
 * TugTestSurface.takeSettleFrameReading} and {@link
 * TugTestSurface.forceSettleStall}. The cut detector answers "did a card move
 * without moving?"; this answers "did the card's motion arrive on time?" — a
 * settle whose first painted frame lands three display frames late has not
 * travelled to the eye even though every rect was on a tween. The fourth
 * method is the forcing probe ([D5]): it plants a deliberate long task inside
 * the settle window so a reading that notices nothing can be told from a
 * sampler that stopped observing. Additive; major stays `2`.
 *
 * `2.25.0`: drops `ingestSideQuestionAnswer`. It settled a `/btw` answer
 * without a claude round-trip, so the one test that used it proved nothing
 * about the path a real ask takes; the test went with it. Major stays `2` for
 * the reason `2.20.0` gives.
 *
 * `2.26.0`: adds {@link TugTestSurface.isGestureScopePending}. A pointer
 * gesture opens a scope that holds every store-driven React update until
 * after the next painted frame, so a click's store-driven DOM is not there
 * when the click returns; the harness's `click` waits this out instead of
 * each test learning about the hold. Additive; major stays `2`.
 *
 * `2.27.0`: adds {@link TugTestSurface.tearDownSettle}, the door onto the
 * settle's `"unmount"` exit with the frames still mounted. Additive; major
 * stays `2`.
 *
 * `2.28.0`: adds {@link TugTestSurface.spawnSessionNew}, the real
 * `spawn_session(mode=new)` frame — how a card binds to a session whose
 * tugcode the test has stubbed. Additive; major stays `2`.
 *
 * `2.29.0`: adds {@link TugTestSurface.ingestSpike}, the proof that a module
 * Worker can hold tugcast's socket on this WebKit. Additive; major stays `2`.
 *
 * `2.30.0`: adds {@link TugTestSurface.sessionSettled}. A session's engine
 * reduces in the ingest Worker, so what `driveSession` posts reaches the
 * card's store one message hop later; the harness's `driveSession` waits on
 * this after every drive, so no test sees the hop. Additive; major stays `2`.
 *
 * `2.32.0`: adds {@link TugTestSurface.rowParsesByIdentity}, the per-row
 * parse counts beside every bound session's in-flight `turnKey`, so a reading
 * can split the parses a window paid into live-turn rows and the rest.
 * Additive; major stays `2`.
 *
 * `2.31.0`: adds {@link TugTestSurface.overviewPosts}. The Overview column is
 * windowed, so the posts in its DOM are the ones near the scrollport, not the
 * ones it holds; a test that means "the slot holds N posts" or "the slot
 * leads with this post" reads the store through this. Additive; major stays
 * `2`.
 *
 * `2.33.0`: adds {@link TugTestSurface.renderedRows}: each committed
 * assistant-text Message of a card, with its source text, the state its
 * `.rendered` path holds, and what the page's own parse makes of that text
 * (block hashes and text). A test compares a row drawn from tugcast's render
 * with the page's parse of the same text through this. Additive; major stays
 * `2`.
 *
 * `2.34.0`: adds {@link TugTestSurface.ingestHostFail}, which makes the
 * ingest Worker's host throw on a control, so a test watches the page fall
 * back to a host of its own and recover. Additive; major stays `2`.
 *
 * `2.35.0`: adds {@link TugTestSurface.renderedBarrier}, the counters of the
 * page's sanitize pass over tugcast's renders, so a streaming reading can say
 * what the second barrier cost per delta. Additive; major stays `2`.
 *
 * `2.36.0`: adds `recordHtml` to {@link RenderedRowFacts}: the HTML of each
 * block a record holds, in order, as the row writes it — so a test can hold
 * WebKit's own parse of what tugcast sent to the sanitizer's invariant.
 * Additive; major stays `2`.
 *
 * `2.37.0`: drops `renderedBarrier`. The page no longer sanitizes tugcast's
 * renders a second time, so there is no pass left to count. Major stays `2`
 * for the reason `2.20.0` gives.
 *
 * `2.38.0`: adds {@link TugTestSurface.holdMotion},
 * {@link TugTestSurface.releaseMotion} and
 * {@link TugTestSurface.deliverHeldUnderGate}: a test closes a settle's motion
 * gate itself, hands the surfaces a commit mid-hold, and opens it again, so
 * "nothing mounts under the beats" is an assertion that can fail. Additive;
 * major stays `2`.
 *
 * `2.39.0`: a card's body page carries a `window.__tug` of its own
 * ({@link BodyTestSurface}): the gesture drivers, the introspection reads,
 * engine and EM-card observation and the session driver, the same methods
 * the shell's surface carries, over the body's one card. Additive; major
 * stays `2`.
 *
 * `2.40.0`: `getFirstResponderId` moves to the methods every view carries, so
 * a body answers it for its own chain, and `getKeyCardId` joins it — the card
 * the page's chain routes a key-card command to. Additive; major stays `2`.
 *
 * `2.41.0`: `sessionSettled` moves to the methods every view carries, so the
 * harness's session driver, which waits on it after every drive, works in a
 * body. Additive; major stays `2`.
 *
 * `2.42.0`: `ringFollowsPointer`, on every view, reads the focus-ring
 * modality the page's engine follows, so a body's can be read against the
 * shell's. Additive; major stays `2`.
 *
 * `2.43.0`: the per-card reads move to the methods every view carries, so a
 * body answers them for its own card: `getCaretState`, `getFormControlValue`,
 * `assertHostRootRegistered`, the session reads and drives (`inkRestoreFacts`,
 * `refreshInkRestore`, `lastSentUserMessage`, `ingestSessionMetadata`,
 * `getSessionPerf`, `rowParsesByIdentity`), `getCardStateBag`, the deck trace,
 * the list-view probes, the page's own wire (`connectionClose`,
 * `ingestHostFail`), `getFocusInvariantReport`, `isGestureScopePending` and
 * `dispatchControlAction`. The shell's `assertHostRootRegistered` answers a
 * body card from its body's state. A body's surface adds `ingestUsage`.
 * Additive; major stays `2`.
 *
 * `2.44.0`: the tugbank test verbs (`setTugbankValue`, `deleteTugbankValue`,
 * `getTugbankValue`) move to the methods every view carries. Each page holds
 * its own tugbank cache, and the verbs are local to the page they run in — a
 * value set in the shell never reaches a card's body — so a test that drives
 * a card's settings sets and reads them in the card's page. Additive; major
 * stays `2`.
 *
 * `2.45.0`: `publishDraftFrame`, `publishSessionUpdated` and `renderedRows`
 * are on a body's surface too, over the body's own copies of the stores they
 * reach. Additive; major stays `2`.
 *
 * `2.46.0`: adds {@link TugTestSurface.getLayoutCursor}, on the shell's and a
 * body's surface alike: the card the Cards list's cursor stands on, as this
 * page holds it. The list moves it in the Cards card's page and the deck's
 * verbs read it in the shell, so a test can say which page has heard it.
 * Additive; major stays `2`.
 *
 * `2.47.0`: `publishDigestFrame`, `recordActivity` and
 * `sparklineInstrumentState` are on a body's surface too, over the body's own
 * digest and activity stores and its own DOM: a Session card draws its
 * masthead in its own page, and the masthead reads them there. Additive;
 * major stays `2`.
 *
 * `2.48.0`: `kbfManual` and `kbfEngaged` are on a body's surface too, and so
 * on the overlay page's, over that page's own focus engine: a modal standing
 * in the overlay has its own keyboard focus mode, and a test of it reads the
 * mode where the modal is. Additive; major stays `2`.
 *
 * `2.49.0`: adds {@link TugTestSurface.setReplaySilenceDeadlineMs}, on the
 * page whose session store arms the replay silence timer (a card's body):
 * the decided deadline is 15 s, longer than an app-test file's budget, so a
 * test of what the deadline does shortens it and waits the production path
 * out. Additive; major stays `2`.
 *
 * `2.50.0`: adds {@link TugTestSurface.bodyDormancy}, on every page: what the
 * host last told the page of its visibility and whether it is dormant, from
 * the page's own visibility store. The shell is never told and reads as
 * shown. Additive; major stays `2`.
 *
 * `2.51.0`: adds {@link TugTestSurface.focusModeIsBase}, on every page: whether
 * the page's focus engine is at its base mode — no surface, scope or trap
 * descended — read where the keyboard is before a test posts an Escape, since
 * at the base mode nothing on the page claims Escape and the key falls
 * through to AppKit's no-responder beep. Additive; major stays `2`.
 *
 * `2.52.0`: adds {@link TugTestSurface.closeSession}, on the shell: the real
 * `close_session` CONTROL frame for a card's session, keeping the card's
 * binding, so a test can end a session out from under a card whose page is
 * not listening and read what the shell says of it. Additive; major stays
 * `2`.
 *
 * `2.53.0`: adds {@link TugTestSurface.bodyDelays}, on the shell: the one
 * seam on the body clocks — dormancy, eviction and the ready deadline — which
 * are constants in the product. Additive; major stays `2`.
 *
 * `2.54.0`: adds {@link TugTestSurface.closeAsks}, on the shell: whether a
 * card's close guard, as the shell holds it, would ask — read where a page's
 * word and the word an evicted page left meet. Additive; major stays `2`.
 *
 * `2.55.0`: adds {@link TugTestSurface.seedSessionRow}, on every page: fields
 * laid over a session's ledger row in this page's store, now and on every
 * later push, so a stub-bound card's masthead reads a turn count its session
 * has no engine transcript to count. Additive; major stays `2`.
 *
 * `2.56.0`: adds {@link TugTestSurface.sessionRowFacts}, on every page: the
 * turn latch, stamp and state of a session's row as this page's ledger store
 * holds it, so a test can say what the shell has heard of a turn no body is
 * listening to; and {@link TugTestSurface.userMessageTexts}, the text of
 * every user message a card's store holds, committed and in flight, read
 * from the store rather than the windowed transcript. Additive; major stays
 * `2`.
 *
 * `2.57.0`: adds `pageDormantAfterMs` to {@link TugTestSurface.bodyDelays}:
 * the pages' dormant clock alone, laid over `dormantAfterMs`, so a test can
 * shorten the host's clock and leave the page's long, and see the host's
 * declaration arrive by itself. Additive; major stays `2`.
 *
 * `2.58.0`: adds {@link TugTestSurface.raiseBulletin}: a deck bulletin
 * raised from this page as any caller raises one, so a test can see where
 * it is drawn — in the overlay page wherever the host keeps one — and that
 * it stands clear of the rails. Additive; major stays `2`.
 *
 * `2.59.0`: adds `contentPaintDelayMs` to {@link TugTestSurface.bodyDelays}:
 * named cards' pages wait that long, content quiet and lid down, before they
 * say they are ready, so a test can make a switch's page slow. Additive;
 * major stays `2`.
 *
 * `2.60.0`: adds {@link TugTestSurface.arcPressPending}, on every page:
 * whether this page reads an arc transport press as still held — its own
 * store in the shell, the shell's replica in a body — so a test can say a
 * press was heard where it was made after the control that made it has
 * gone. Additive; major stays `2`.
 *
 * `2.61.0`: adds {@link TugTestSurface.restoreSettled}, on every page:
 * whether a card's cold restore — its replay and the reveal behind it — is
 * over, by the hold its page publishes to the restore gate, so a test can
 * make its first gesture after the gate has risen and come down rather than
 * under it. Additive; major stays `2`.
 *
 * `2.62.0`: adds {@link TugTestSurface.switchFrameDelay}, on the shell: a
 * workspace switch busy-waits that long inside the batch that swaps the
 * deck, so the shell's switched frame and its placement are late; and
 * `shownPaintDelayMs` and `catchUpDelayMs` to
 * {@link TugTestSurface.bodyDelays}: named cards' pages, shown again, wait
 * that long before they say `painted`, and hold their catch-up open that
 * long. Additive; major stays `2`.
 *
 * `2.63.0`: adds {@link TugTestSurface.chooseSpaceTheme}, on the shell: a
 * workspace's theme chosen as its row's swatch chooses it, so a test can
 * move a parked workspace's theme without opening the Workspaces card.
 * Additive; major stays `2`.
 *
 * `2.64.0`: adds {@link TugTestSurface.holdMakeAhead}, on the shell: holds
 * the make-ahead pass, so a workspace nobody has shown keeps its cards
 * unmade until its switch asks for them. Additive; major stays `2`.
 *
 * `2.65.0`: removes `switchFrameDelay`: a switch is the host's stage cut,
 * which no shell frame holds back, and the tests that made the shell's
 * frame late judged the hold the cut replaced. Major stays `2`: no harness
 * reader of it remains.
 *
 * `2.66.0`: adds {@link TugTestSurface.shareRender}, on a body's surface: the
 * card's every selectable turn rendered through the host's share page, as a
 * share's Preview… would render them (without the scrub, which is the
 * Preview's), answered with the host's outcome. Additive; major stays `2`.
 *
 * `2.67.0`: {@link TugTestSurface.shareRender} takes an optional `title` that
 * replaces the header's, so a test can render a document of a known height.
 * Additive; major stays `2`.
 *
 * `2.68.0`: adds {@link TugTestSurface.shareState}, a card's share mode as
 * its store holds it — the format, whether a preview is being prepared, the
 * gate, and the artifact last previewed — and {@link TugTestSurface.shareMark},
 * which marks selectable turns by index, so a test can mark a turn the
 * windowed list has not mounted. Additive; major stays `2`.
 *
 * `2.69.0`: adds {@link TugTestSurface.readClipboardFacts}, the pasteboard's
 * plain-text and HTML flavours read through the native bridge and reported
 * as lengths and needle hits, so a rich copy is asserted without carrying
 * the whole document back, and {@link TugTestSurface.sharePick}, which asks
 * the host's share picker for a card's previewed artifact as the bar's Share…
 * does and answers the host's reply. Additive; major stays `2`.
 *
 * `2.70.0`: adds {@link TugTestSurface.shareRenderFigure}, one figure's spec
 * rendered through the host's share page as a picture — the document a
 * figure's Copy and Share buttons send — answering the host's outcome, so a
 * test reads the artifact the buttons make without a sheet in the way.
 * Additive; major stays `2`.
 *
 * `2.71.0`: adds {@link TugTestSurface.turnFacts}, on a body's surface: the
 * card's belief about its turn as its session store holds it — the phase,
 * `canInterrupt` (what the join offer's `turn-in-flight` hold reads), whether
 * a catch-up stands, and the open turn's key — so a test can say a card
 * yielded to tugcast's turn latch. Additive; major stays `2`.
 *
 * `2.72.0`: adds `queuedTurnKeys` to {@link TugTestSurface.turnFacts}, the
 * submission id of each message the card holds queued, oldest first, so a
 * test with no claude behind it can answer a waiting message's withdrawal as
 * claude would. Additive; major stays `2`.
 *
 * `2.73.0`: adds {@link TugTestSurface.cardPhase}, on the shell: the phase key
 * the shell reads for a card — its session store's where the shell holds one,
 * else the shell's own following of the session — exactly what the dock
 * bounce reads, so a test can say what the shell hears of a session whose
 * body sleeps. Read-only. Additive; major stays `2`.
 *
 * `2.74.0`: adds {@link TugTestSurface.keptCards}, on the shell: unions cards
 * into the set the shell posts to the host as kept awake (`bodyKept`), or with
 * `null` stops, so a test can keep a card with no real turn behind it.
 * Additive; major stays `2`.
 *
 * `2.75.0`: removes the eviction delay from {@link TugTestSurface.bodyDelays}:
 * the host evicts only under memory pressure, which a test drives with
 * `memoryPressure`, so there is no eviction clock to shorten; and adds
 * {@link TugTestSurface.unkeptCards}, on the shell: holds cards out of the
 * kept set, so a test can read a body that sleeps through a turn. Major
 * stays `2`: no harness reader of the removed key remains.
 *
 * `2.76.0`: adds {@link TugTestSurface.holdSpaceFollow}, on the shell: holds
 * the shell's follow of a host cut, so a test can act while the shell still
 * counts the shown workspace as parked. Additive; major stays `2`.
 *
 * `2.77.0`: adds `sendChainProbe`, on every page: sends an action no
 * responder handles to the page's first responder, so a test can show which
 * transient surfaces close on an unrelated chain dispatch. Additive; major
 * stays `2`.
 *
 * `2.78.0`: adds `requestPreview` and `previewOutcomes`, on every page: asks
 * the app-wide preview of an image or a PDF as a card's thumbnail does, and
 * reads what the asking card heard back. Additive; major stays `2`.
 *
 * `2.79.0`: adds `parkPaintAfterMs` to {@link TugTestSurface.bodyDelays}:
 * the host's clock for how long a parked page keeps painting, so a test can
 * see a parked page stop painting without waiting out the product's horizon.
 * Additive; major stays `2`.
 *
 * `2.80.0`: adds {@link TugTestSurface.getCardTypes}, on the shell: every
 * registered card type with the facts a test picks types by, so a test about
 * all of them reads the registry and not a list of its own. Additive; major
 * stays `2`.
 */
export const SURFACE_VERSION = "2.80.0" as const;

/** What this page's preview asks heard back, for `previewOutcomes`. */
const previewOutcomesHeard: PreviewOutcome[] = [];

/** What {@link TugTestSurface.readClipboardFacts} reports of the pasteboard. */
export interface ClipboardFacts {
  textLength: number;
  htmlLength: number;
  /** Whether the HTML flavour carries inline styles (`style="`). */
  htmlStyled: boolean;
  /** For each needle, whether the plain-text flavour contains it. */
  textHas: boolean[];
  /** For each needle, whether the HTML flavour contains it. */
  htmlHas: boolean[];
}

/** A card's share mode as {@link TugTestSurface.shareState} reports it. */
export interface ShareStateFacts {
  active: boolean;
  /** How many entries are selected. */
  selected: number;
  format: "markdown" | "rtf" | "pdf" | "png";
  rendering: boolean;
  /** Whether the held artifact is of exactly the current selection, tool mode and format. */
  held: boolean;
  /** The artifact last made, or `null`; the HTML and Markdown by length. */
  lastArtifact: { format: "markdown" | "rtf" | "pdf" | "png"; path: string; htmlLength: number; markdownLength: number } | null;
}

/** Motion gates a test closed, by the handle `holdMotion` returned. */
const testMotionHolds = new Map<number, () => void>();
let nextTestMotionHold = 1;

/** The host's body clocks as the harness last set them (`bodyDelays`); null is the host's constant. */
const hostBodyDelays: { -readonly [K in keyof BodyDelays]: BodyDelays[K] } = {
  dormantAfterMs: null,
  parkPaintAfterMs: null,
  readyDeadlineMs: null,
  contentPaintDelayMs: null,
};

/** The auto-resume presses held by `captureAutoResumePresses`, oldest first. */
const autoResumePressLog: string[] = [];

/**
 * Reveal outcomes in settle order, oldest first — see
 * {@link TugTestSurface.takeListRevealOutcome}.
 */
const listRevealOutcomes: string[] = [];

/** One committed assistant-text Message, as {@link TugTestSurface.renderedRows} reports it. */
export interface RenderedRowFacts {
  turnKey: string;
  messageKey: string;
  /** The Message's source text. */
  text: string;
  /** The state its `.rendered` path holds. */
  rendered: "absent" | "pending" | "null" | "record";
  /** A record's facts; `null` for any other state. */
  streaming: boolean | null;
  current: boolean | null;
  /** A record's blocks' HTML, in order, as tugcast sent it; `null` for any other state. */
  recordHtml: string[] | null;
  /** The page's own parse of `text`: each block's `data-content-hash`. */
  pageHashes: string[];
  /** The page's own parse of `text`: its rendered text. */
  pageText: string;
}

/**
 * A {@link TugTestSurface.dictionaryLookupProbe} reading: the payload Look Up
 * in Dictionary would send, and the glyph box it was measured from.
 *
 * The two together are the assertion. A baseline is only correct RELATIVE to
 * the box the text is drawn in — an absolute viewport y says nothing — so the
 * probe hands back both rather than making the test reconstruct the rect from
 * a selector and hope it picked the same one.
 */
export interface DictionaryLookupProbe {
  /** The payload the menu item carries and the bridge posts. */
  request: DictionaryLookupRequest;
  /** The first line's client rect: the box the baseline was derived from. */
  rect: { top: number; left: number; width: number; height: number };
}

/**
 * `sessionStorage` key for the cross-reload generation counter.
 * `attachTugTestSurface` increments it on every page boot. The bun
 * harness's `app.appReload()` records the pre-reload value and
 * polls until it advances; that's the deterministic "the new page
 * has booted and `__tug` is ready again" signal. Survives
 * `location.reload()` because `sessionStorage` is per-tab/origin
 * and not cleared by reload (only by tab close), so the new page
 * sees the previous value and increments past it.
 */
const READY_GEN_STORAGE_KEY = "__tugReadyGen";

/**
 * `sessionStorage` key for the cross-reload deck-trace enable flag.
 * `enableDeckTrace` writes it; `attachTugTestSurface` reads it on
 * every page boot and re-applies `deckTrace.enable(true)` so a
 * harness `app.appReload()` resumes recording without the test
 * having to re-enable the trace on the reloaded page. Same
 * per-tab/origin survival semantics as {@link READY_GEN_STORAGE_KEY}.
 */
const DECK_TRACE_ENABLED_STORAGE_KEY = "__tugDeckTraceEnabled";

/**
 * Snapshot of the caret / selection for a single card, as returned by
 * {@link TugTestSurface.getCaretState}. Two variants cover the axes we
 * care about:
 *
 *   - `input` — the active element is a `<input>` / `<textarea>` with
 *     `data-tug-state-key`, and the snapshot carries the control's
 *     own `selectionStart` / `selectionEnd` / `selectionDirection` plus
 *     `value`.
 *   - `range` — the live DOM Range for the card, as published by the
 *     card's component to `selectionGuard`, serialized as
 *     `anchorPath`/`focusPath` rooted at the registered card-host
 *     element (same path shape as
 *     {@link import("./layout-tree").DomSelectionSnapshot}) and the
 *     Range's plain-text content.
 *
 * `null` means we could not classify the current focus/selection
 * inside the card.
 */
export type CaretState =
  | {
      kind: "input";
      selectionStart: number;
      selectionEnd: number;
      selectionDirection: "forward" | "backward" | "none";
      value: string;
    }
  | {
      kind: "range";
      anchorPath: readonly number[];
      anchorOffset: number;
      focusPath: readonly number[];
      focusOffset: number;
      text: string;
    };

/**
 * Options for {@link TugTestSurface.click}. Coordinates are optional
 * (defaults to the target element's bounding-rect center). Modifiers
 * are threaded through to every synthesized pointer/mouse event so
 * handlers that condition on Meta/Shift see a consistent bit.
 */
export interface ClickOptions {
  clientX?: number;
  clientY?: number;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Per-axis reset options. Every axis defaults to false — callers opt in
 * exactly the axes a test case needs ([D01]).
 */
export interface ResetOptions {
  /** Clear DeckState back to empty (one empty pane, no cards). */
  deck?: boolean;
  /** Clear registered selection boundaries + pinned card Ranges. */
  selectionGuard?: boolean;
  /** Drop per-card Component State Preservation Protocol registries. */
  orchestrator?: boolean;
  /** `deckTrace.clear()` — preserves the enable flag. */
  trace?: boolean;
  /** Wipe `localStorage` (and any scoped IndexedDB stores the deck owns). */
  storage?: boolean;
}

/**
 * Arguments for {@link TugTestSurface.seedDeckState}. Mirrors the
 * `DeckManager.seedDeckState` contract: atomic state replace, optional
 * card-state-bag merge, optional cold-boot focus restore.
 */
export interface SeedDeckStateArgs {
  state: DeckState;
  cardStates?: Record<string, CardStateBag>;
  focusCardId?: string;
}

/**
 * One step in driving a bound session card's `CodeSessionStore` through
 * the lifecycle matrix — consumed by {@link TugTestSurface.driveSession}.
 *
 *  - `send` — submit a user message (`store.send`); a mid-turn `send`
 *    queues, exactly as the prompt-entry does.
 *  - `ingestFrame` — feed a decoded wire frame into the store as if it
 *    arrived off the connection (`feedId` is a `FeedId` value;
 *    `decoded` carries a matching `tug_session_id`). Drives
 *    STREAMING / TOOL_WORK / AWAITING_USER / COMPLETE / ERRORED /
 *    REPLAYING.
 *  - `interrupt` — `store.interrupt()`.
 *  - `promptElsewhere` — put a `user_message` on the wire without the
 *    card's reducer hearing of it, as a prompt from outside the card (the
 *    arc wheel's) does; a mid-turn `send` would queue in the card instead.
 *  - `transportClose` / `transportReconnect` — drive the transport
 *    overlay without touching the real shared connection.
 *  - `transportSettled` — `store.notifyTransportSettled()`, the binding
 *    re-ack that lifts `restoring` back to `online`. A harness bind never
 *    enters the restore registry, so nothing else delivers it.
 *  - `loadPrevious` — `store.loadPrevious(amount)`; pages older turns above
 *    the loaded window (the response replay bracket is then injected via
 *    `ingestFrame`). Exercises backward paging and the prepend path.
 *  - `shellExchange` — settle a completed `$`-route exchange row
 *    (`store.ingestShellExchange` with `phase: "complete"`). The shell feed
 *    is a different store from the one `ingestFrame` reaches, so a shell row
 *    — and the command blocks that claim one, like the `/commit` receipt —
 *    is otherwise only reachable by executing a real command.
 *  - `arcNote` — deliver a live arc gesture's quiet line
 *    (`store.ingestArcNote`, [P12]). Live notes arrive off the changeset
 *    verb store, which a harness test has no server to feed, so this is the
 *    one way to observe the reducer's seating: inside the open turn when one
 *    is streaming, its own quiet ink row otherwise.
 *  - `restoreShellExchanges` — apply a `list_shell_exchanges_ok` answer
 *    (`applyRestoredShellExchanges`, [P07]). `rows` are the ledger rows
 *    verbatim, `anchor_msg_id` and `started_at_ms` included, so a test can
 *    seat restored ink at the position it was written at rather than at the
 *    fallback clock seat a live row takes.
 */
export type SessionDriveAction =
  | { op: "send"; text: string; atoms?: AtomSegment[]; suppress?: boolean }
  | { op: "ingestFrame"; feedId: number; decoded: unknown }
  | { op: "interrupt" }
  | { op: "promptElsewhere"; text: string }
  | { op: "transportClose" }
  | { op: "transportReconnect" }
  | { op: "transportSettled" }
  | { op: "loadPrevious"; amount: number | "all" }
  | {
      op: "shellExchange";
      exchangeId: string;
      command: string;
      output: string;
      cwd: string;
      exitCode?: number;
      startedAtMs?: number;
    }
  | {
      op: "arcNote";
      exchangeId: string;
      command: string;
      text: string;
      cwd: string;
      timestamp?: number;
    }
  | { op: "restoreShellExchanges"; rows: ReadonlyArray<Record<string, unknown>> };

/**
 * Viewport-relative DOMRect shape returned by
 * {@link TugTestSurface.getElementBounds}. Flat POD so it survives
 * JSON transport over the `evalJS` bridge. `{x, y}` is the top-left
 * corner in CSS viewport coords (Y-down). Callers that need SCREEN
 * coords (for naming a pixel to pass to `nativeClick`) read
 * `app.getElementScreenBounds(selector)` on the harness side — that
 * hop goes through Swift's `CoordMapping` and is not derivable from
 * these viewport values alone.
 */
export interface ElementBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Compact bundle of per-element state flags returned by
 * {@link TugTestSurface.getElementState}. The field set covers the
 * state surfaces tests actually branch on: enabled/disabled,
 * read-only, checked, visible (layout-bounds + `offsetParent`), plus
 * the tag name and focus bit.
 *
 * `visible` is a layout-probed boolean — an element with zero width or
 * height, or a detached `offsetParent`, is considered not visible. It
 * does NOT check `visibility: hidden` / `opacity: 0` / CSS-clipped
 * ancestors; callers that need finer-grained paint assertions use
 * {@link TugTestSurface.getComputedStyleValue}.
 */
export interface ElementStateSnapshot {
  tagName: string;
  disabled: boolean;
  readOnly: boolean;
  checked: boolean;
  visible: boolean;
  isFocused: boolean;
}

/**
 * Description of `document.activeElement` returned by
 * {@link TugTestSurface.getActiveElement}. `null` when the body is the
 * active element (no explicit focus).
 *
 * `cardId` is the nearest ancestor's `data-card-id`; `componentStatePreservationKey` is
 * the element's own `data-tug-state-key`. Both default to `null`
 * when absent. `selector` is a best-effort locator ("#id" if the
 * element has an id, else "tag[data-card-id=...]" when inside a card)
 * — useful for logging but NOT intended as a round-trip selector that
 * the harness re-uses.
 */
export interface ActiveElementInfo {
  tagName: string;
  id: string | null;
  cardId: string | null;
  componentStatePreservationKey: string | null;
  selector: string;
}

/**
 * Snapshot of an engine-managed (EM) card's state, as returned by
 * {@link TugTestSurface.getEmCardState}. EM cards are factories
 * whose `useCardStatePreservation`'s `onSave` returns a structured
 * engine state object (text, selection, atoms — see
 * `lib/tug-text-engine.ts::TugTextEditingState`). The framework
 * stashes that object as `bag.content`; this surface method
 * reads it back and tags it with the card's `componentId` so
 * tests can branch on engine flavor.
 *
 * `streamState` and `lastTurnSeq` are stub fields while the
 * harness's tugcode is not wired into tugdeck's production AI session
 * path, so no streaming activity is observable from this surface
 * today. The fields are present so test code can pin against them
 * now without rewriting when a later integration adds the real
 * values.
 */
export interface EmCardState {
  kind: "em";
  /**
   * The card's `componentId` — e.g. `"gallery-prompt-input"`,
   * `"gallery-prompt-entry"`, `"session-card"`. Tagged so tests can
   * branch on engine flavor without consulting deck state
   * separately.
   */
  engine: string;
  /**
   * Plain-text content of the engine's current document. Read
   * from `bag.content.text` (the engine's `captureState()` shape
   * for TugTextEngine). Empty string when the engine has no
   * `text` field captured.
   */
  text: string;
  /**
   * Engine-specific selection snapshot, as captured by
   * `engine.captureState().selection`. Shape varies by engine —
   * the surface does not normalize. `null` when no selection.
   */
  engineSelection: unknown;
  /**
   * Streaming status. Stub (always `"idle"`) until real tugcode
   * integration is wired.
   */
  streamState: "idle" | "streaming" | "error";
  /**
   * Last completed turn sequence number. Stub (always `0`) until
   * wired to the session pipeline.
   */
  lastTurnSeq: number;
}

/**
 * Selection snapshot returned by {@link TugTestSurface.getSelection}.
 * Superset of {@link CaretState} — covers the page-wide `Selection`
 * object (contentEditable, arbitrary spans) in addition to form
 * controls. `null` when no selection is active.
 *
 * `kind` discriminates:
 *   - `"input"` — the focused element is a form control and the
 *     selection is its `selectionStart`/`End` range.
 *   - `"range"` — there is a live `Selection` with at least one
 *     range; we serialize the first range's text + collapsed flag.
 *     `cardId` is populated if the range's start node sits inside a
 *     `[data-card-id]` subtree.
 */
export type SelectionSnapshot =
  | {
      kind: "input";
      selectionStart: number;
      selectionEnd: number;
      selectionDirection: "forward" | "backward" | "none";
      value: string;
      cardId: string | null;
    }
  | {
      kind: "range";
      text: string;
      isCollapsed: boolean;
      cardId: string | null;
    };

/** What {@link TugTestSurface.ingestSpike} saw, as plain JSON. */
export type IngestSpikeReport =
  | {
      readonly ok: true;
      readonly handshake: { protocol?: unknown; version?: unknown };
      /** The transferred frame's byte length. */
      readonly firstFrameBytes: number;
      /** The frame header's feed id byte. */
      readonly firstFeedId: number | null;
      readonly hasRaf: boolean;
    }
  | {
      readonly ok: false;
      readonly stage: "load" | "open" | "handshake" | "frame";
      readonly error: string;
      readonly hasRaf: boolean | null;
    };

/**
 * `window.__tug` — the in-app test harness surface. Every method is
 * synchronous or returns a JSON-serializable value so the Swift-side
 * `evalJS` round-trip never has to marshal custom types.
 *
 * Additive changes bump {@link SURFACE_VERSION}'s minor; breaking
 * changes bump the major and need coordinated app + harness updates.
 */
export interface TugTestSurface {
  readonly version: typeof SURFACE_VERSION;

  // ---- State seeding ----
  seedDeckState(args: SeedDeckStateArgs): void;

  /**
   * Set a tugbank value locally and notify subscribers (SURFACE_VERSION
   * 1.11.0). Drives `useTugbankValue` consumers in-process — no tugcast / disk
   * round-trip — so a test can populate state the picker reads, e.g. the
   * `dev.tugapp.dev / recent-projects` list to exercise the session picker's
   * Recents list as a keyboard cycle stop. No-op (dev-warn) if the tugbank
   * client singleton is not yet installed.
   */
  setTugbankValue(domain: string, key: string, value: TaggedValue): void;

  /**
   * Delete a tugbank key locally and notify subscribers — the counterpart to
   * {@link setTugbankValue}, for the domains where a key's *absence* carries
   * meaning. `dev.tugapp.keymap` is the case: an override reset is a
   * deletion, so a test that could only write values could never drive one.
   */
  deleteTugbankValue(domain: string, key: string): void;

  /**
   * Read a tugbank value out of the client cache (SURFACE_VERSION 2.8.0), or
   * `null` when the key is unset. The read counterpart to
   * {@link setTugbankValue}: a test that drives a card's own settings needs to
   * assert what the card PERSISTED, and reading the store is the only way to
   * tell "the card owns these now" from "the card is still following the deck
   * defaults" — the two look identical on screen.
   */
  getTugbankValue(domain: string, key: string): TaggedValue | null;

  // ---- Granular reset ([D01]) ----
  reset(opts: ResetOptions): void;

  // ---- Gesture drivers (synthetic DOM event sequences) ----
  click(selector: string, opts?: ClickOptions): void;
  type(selector: string, text: string): void;
  focusElement(selector: string): void;

  /**
   * Whether a gesture scope is holding React (SURFACE_VERSION 2.26.0).
   *
   * A pointer gesture — the five events {@link TugTestSurface.click}
   * dispatches among them — opens a scope in `lib/gesture-scope.ts`, and
   * every store-driven React update is held until it releases after the next
   * painted frame, or at its deadline in an occluded window. So the click's
   * store-driven DOM lands after `click` returns. `false` means it has landed.
   */
  isGestureScopePending(): boolean;

  /**
   * Close a settle's motion gate, as the settle engine does when its beats
   * launch, until {@link TugTestSurface.releaseMotion} or `capMs` passes
   * (SURFACE_VERSION 2.38.0). Returns a non-zero handle, or `0` when the
   * gate did not close — motion is off, where no hold is taken — so a test
   * can refuse to pass vacuously.
   */
  holdMotion(capMs: number): number;

  /**
   * Open a gate {@link TugTestSurface.holdMotion} closed (SURFACE_VERSION
   * 2.38.0); `false` for an unknown or already-released handle.
   */
  releaseMotion(handle: number): boolean;

  /**
   * Hand over what the closed gate holds, with the gate still closed and its
   * queued `afterGesture` work still queued (SURFACE_VERSION 2.38.0): first
   * the wire — the host posts what it holds, and the session batches the
   * page parked are applied, so the data reaches the stores — then the held
   * store notifications. Returns how many of the two it delivered. The host's
   * post lands on a later task, so a caller polls this until its data is in.
   * The commit it produces stands for any commit that reaches a
   * surface mid-motion — a parent re-render, an unheld update — over data
   * that changed mid-motion, which a surface's own held subscription and the
   * connection's parking never let happen together.
   */
  deliverHeldUnderGate(): number;

  // ---- State reads ----
  /**
   * The STORED geometry record of a pane (SURFACE_VERSION 2.3.0), or `null`
   * when no pane holds that id.
   *
   * Deliberately the store's values rather than the painted frame's: a
   * derived pane — imposed, pinned, or standing in bullseye — is painted
   * somewhere the store never said, and the whole point of reading here is to
   * assert what the store was NOT asked to change. A test that wants the
   * frame measures `getBoundingClientRect()` instead.
   */
  getPaneRecord(paneId: string): {
    position: { x: number; y: number };
    size: { width: number; height: number };
    slot: number | null;
    widthPreset: string | null;
    /** The pane wears the folded form ([P01]). */
    folded: boolean;
  } | null;
  /**
   * Every registered card type, in registration order (SURFACE_VERSION
   * 2.80.0).
   */
  getCardTypes(): {
    componentId: string;
    family: string;
    layoutRole: LayoutRole;
    ownsFoldedForm: boolean;
  }[];
  getActiveCardId(): string | null;
  getFocusedCardId(): string | null;
  /**
   * Force the responder chain's first responder to `responderId`
   * (SURFACE_VERSION 1.9.0). The sanctioned `makeFirstResponder`
   * primitive, exposed for tests that must construct the documented
   * divergence between DOM focus and chain first responder — a state
   * pointerdown/focusin promotion cannot reach because both axes are
   * driven off the same DOM walk. The canonical case: a pane-modal
   * sheet holds chain first responder in one pane while the keyboard
   * caret sits in another pane's editor. No-op (and dev-warn) if
   * `responderId` is not a registered node. See `responder-chain.md`
   * §"Bringing DOM focus in sync with chain state".
   */
  setFirstResponder(responderId: string): void;

  /** The chain's current first responder id, or `null`. */
  getFirstResponderId(): string | null;
  getCaretState(cardId: string): CaretState | null;
  getFormControlValue(cardId: string, componentStatePreservationKey: string): string | null;
  assertHostRootRegistered(cardId: string): boolean;

  // ---- Trace access ----
  getDeckTrace(opts?: { since?: number }): readonly DeckTraceEvent[];
  markDeckTrace(): number;
  clearDeckTrace(): void;
  enableDeckTrace(flag: boolean): void;

  /**
   * Raise a deck bulletin as any caller does (`bulletin()` in
   * `tug-bulletin.tsx`), in `tone`, sticky so it stands until read
   * (SURFACE_VERSION 2.58.0).
   */
  raiseBulletin(message: string, tone?: "default" | "success" | "danger" | "caution"): void;

  /**
   * Lab flag (SURFACE_VERSION 1.18.0): render session transcripts with
   * `evictOffscreen` withheld — the full inline DOM at full layer height.
   * The tile-ledger cell's A/B arm (scrolling-memory-diet §G2).
   */
  setTranscriptEvictionDisabled(disabled: boolean): void;

  /**
   * Displacements a list-view scroller has recorded since mount
   * (SURFACE_VERSION 1.20.0) — `scrollTop` changes across a commit
   * that the machine could not account for. `selector` names the
   * scroll container, e.g.
   * `[data-tug-scroll-key="session-card-transcript"]`.
   *
   * Same number the `data-scroll-displacements` attribute carries;
   * this reads it as a number rather than by DOM scraping. Throws
   * when the selector does not resolve to a list-view scroller.
   */
  getScrollDisplacementCount(selector: string): number;

  /**
   * Arm a one-shot commit-scoped browser clamp on a list-view
   * scroller (SURFACE_VERSION 1.20.0).
   *
   * The extent floor makes a real commit-scoped clamp impossible by
   * construction, which leaves the assertion layer with no natural
   * trigger to test against — and `evalJS` runs outside any React
   * commit, so a test cannot reproduce one from outside. On the next
   * commit the list view takes the floor down, briefly shortens its
   * top spacer, and forces layout, so the browser clamps `scrollTop`
   * exactly as the original defect did, then restores both in the
   * same synchronous block. The witness faces the genuine article: a
   * real clamp, commit-scoped, machine-caused — and it records it
   * without counter-writing the position.
   *
   * Drive it from a position where a clamp is geometrically possible
   * — near the bottom of an evicting transcript with a large top
   * spacer, so the shrink actually lowers the scroll maximum below
   * `scrollTop`.
   */
  forceCommitClamp(selector: string): void;

  /**
   * Shorten the replay silence deadline on this page (SURFACE_VERSION
   * 2.49.0): the next bracket's silence timer is armed with `ms` instead of
   * `REPLAY_SILENCE_DEADLINE_MS`. A value that is not a positive number
   * restores the decided deadline.
   */
  setReplaySilenceDeadlineMs(ms: number): void;

  /**
   * Force a scroller's follow-bottom flag (SURFACE_VERSION 1.21.0).
   *
   * Required, not a convenience. The established way to reach a
   * scroll state in these tests is direct `scrollTop` assignment,
   * which is attribution-identical to the native scrollbar's pointer
   * silence. But the disengaged-at-the-bottom state cannot be built
   * that way: a *downward* assignment into the at-bottom band emits a
   * scroll event that satisfies `idle-reengage`, so follow-bottom
   * comes back on before the test can assert anything. The state
   * heals itself out from under any attempt to construct it.
   *
   * That state is exactly what the field reports describe — a user
   * parked at the live edge with follow-bottom off, for whom every
   * append silently fails to arrive — so it has to be reachable.
   */
  setTranscriptFollowBottom(selector: string, engaged: boolean): void;

  /**
   * The eviction height-accounting probe (SURFACE_VERSION 1.22.0).
   *
   * `events` is the per-eviction record list accumulated since mount:
   * for every commit where rows departed the rendered window into a
   * spacer, the sum the spacer charged for them (`sumLedger`) against
   * the extent they actually occupied while mounted (`sumLive`), with
   * `delta = sumLedger - sumLive` — negative means the document SHRANK
   * by that much at that swap. `audit` is a same-moment ledger-vs-live
   * comparison of every currently mounted cell.
   */
  getListConservation(selector: string): {
    events: unknown[];
    audit: unknown;
    ring: unknown[];
    floor: { height: number; inset: number };
  };

  /**
   * Drive `TugListViewHandle.revealRange` against a row's own rect and
   * resolve with the outcome it settled (SURFACE_VERSION 2.22.0).
   *
   * This drives the reveal machine on its own, without find in front of
   * it: a machine with a deadline, a write budget and a cancellation rule
   * is worth pinning apart from its one product caller. Nothing here is a
   * convenience: the outcome is the only observable the machine has,
   * and `evalJS` cannot await a promise in the page, so a test reads it
   * back through {@link takeListRevealOutcome}.
   */
  startListReveal(selector: string, index: number): void;

  /**
   * The oldest un-read reveal outcome, or `null` when none has settled
   * since the last read (SURFACE_VERSION 2.22.0).
   *
   * A QUEUE rather than a latch, because the interesting case produces
   * two outcomes in quick succession: starting a second reveal settles
   * the first `superseded`, and a latch would lose whichever arrived
   * first. Read it until it returns `null`.
   */
  takeListRevealOutcome(): string | null;

  // ---- Introspection (SURFACE_VERSION 1.1.0, harness Phase A) ----
  getElementText(selector: string): string;
  getElementValue(selector: string): string;
  getElementAttribute(selector: string, name: string): string | null;
  getElementBounds(selector: string): ElementBounds;
  getElementState(selector: string): ElementStateSnapshot;
  getActiveElement(): ActiveElementInfo | null;
  getSelection(cardId?: string): SelectionSnapshot | null;
  getComputedStyleValue(selector: string, property: string): string;

  /**
   * The focus engine's watchdog report: `violations` counts genuine
   * incoherence (a granted surface gone — the engine lied), `reasserted`
   * counts route corrections, and `steals` is the attributed per-offender
   * ledger of raw focus writes the watchdog corrected. `null` when no
   * `FocusManager` is mounted. Tests assert `violations === 0` and steal
   * BUDGETS (the ledger stays flat across interactions where no raw focus
   * write should occur).
   */
  getFocusInvariantReport(): {
    violations: number;
    reasserted: number;
    steals: Record<string, number>;
    last: {
      ringed: string;
      active: string;
      keyCard: string | null;
      reason: string;
    } | null;
  } | null;

  /**
   * Ask the focus engine to reproject its DOM marks from current state.
   *
   * The projection is a pure derivation applied by a convergence pass, so
   * running it again from unchanged state must change nothing. That is the
   * property this exposes: a test can reproject and diff the marks, which is
   * how "the DOM is an image of engine state" is falsifiable rather than
   * merely asserted. No-op when no `FocusManager` is mounted.
   */
  reprojectFocus(): void;

  /**
   * The KBF **manual bit** — the one derivation input that is stored rather
   * than derived, and so the only one whose exits have to be written.
   *
   * The projected `data-kbf` attribute answers *is the mode painting* —
   * engagement with no caret granted — which is the user-visible fact and
   * what most assertions want. It cannot answer *why the mode is on*: inside
   * a trapped surface the mode is on from the trap whatever the bit says, so
   * a test that means to pin the bit's own lifecycle — set by ⌥⇥ inside a
   * sheet, cleared when the sheet is left — has to read it directly. `null`
   * when no `FocusManager` is mounted.
   */
  kbfManual(): boolean | null;

  /**
   * The KBF **engagement truth** ({@link FocusManager.kbfEngaged}) — is the
   * mode on, whether or not it is painting. Diverges from the `data-kbf`
   * attribute exactly while a caret is granted inside an engaged mode (a
   * seeded sheet on open, a ⌘F grant, `Enter` at a parked stop): the mode
   * stays on, the paint stands down. An assertion about the mode's *state*
   * reads this; an assertion about what the user *sees* reads the attribute.
   * `null` when no `FocusManager` is mounted.
   */
  kbfEngaged(): boolean | null;

  /**
   * Whether this page's focus engine is at its **base mode** — no dismissable
   * surface, descended scope, or trapped cycle on its stack. At the base mode
   * with the manual bit off, the Escape ladder claims nothing: the key is
   * left to the browser, and a WKWebView hands an unhandled key back up the
   * responder chain, where AppKit beeps at it. A test that means to dismiss
   * "whatever an action raised" reads this first and posts no Escape at a
   * page that has nothing to dismiss. `null` when no `FocusManager` is mounted.
   */
  focusModeIsBase(): boolean | null;

  /**
   * The live pointer gesture's classification, or `null` between gestures.
   *
   * One record per gesture, computed once at capture-phase pointerdown and read
   * by every consumer. Exposing it lets a test assert the decision itself —
   * that a click on bare canvas classified `deselect` while a click that merely
   * missed every pane classified `chrome` — instead of inferring it from what
   * happened afterward.
   */
  currentGesture(): {
    gestureId: number;
    button: number;
    site: string;
    paneId: string | null;
    cardId: string | null;
    activation: string;
    promotion: string;
    placement: string;
    preventMousedownDefault: boolean;
    reasons: string[];
  } | null;

  /**
   * Deliver a DIGEST frame body as if it had arrived over the wire
   * (SURFACE_VERSION 1.17.0, renamed 2.18.0).
   *
   * `payloadJson` is the emitter's own shape —
   * `{"type":"digest","text":…,"scopes":[…],"beat":N,"at":ms}`. The bytes go
   * through the production parser and fold, so this puts a real beat on the
   * masthead without a live commentator.
   *
   * Returns `false` when no store is attached. A `true` return only means the
   * bytes were handed over: the parser drops a malformed body silently, so
   * assert on what rendered, never on this alone.
   */
  publishDigestFrame(payloadJson: string): boolean;

  /**
   * Deliver a changeset-draft CONTROL body as if it had arrived over the wire
   * (SURFACE_VERSION 2.14.0).
   *
   * `payloadJson` is the frame the draft engine broadcasts — a
   * `changeset_draft_state` carrying `state`, or a `changeset_draft_delta`
   * carrying the message SO FAR (the stream is cumulative, not incremental).
   * The bytes go through the production control handler, so what the composer
   * does with them is what it would do behind a live scribe.
   *
   * Returns `false` when the JSON does not parse. The handler drops a
   * malformed body silently, so assert on what rendered.
   */
  publishDraftFrame(payloadJson: string): boolean;

  /**
   * Deliver a OVERVIEW frame body as if it had arrived over the wire
   * (SURFACE_VERSION 2.1.0).
   *
   * `payloadJson` is the post the Observer or the Operator writes —
   * `{"id":…,"at_ms":…,"author":"observer"|"operator"|"user","body":…,"refs":[…]}`.
   * The bytes go through the production parser and the production fold, so what
   * the card renders is what a live author would have produced.
   *
   * Returns `false` when no store is attached or the JSON does not parse. A
   * `true` return only means the bytes were handed over: the frame parser drops
   * a malformed post silently, so assert on what rendered, never on this alone.
   */
  publishOverviewPost(payloadJson: string): boolean;

  /**
   * Deliver a `list_overview_posts_ok` response as if tugcast had broadcast it
   * (SURFACE_VERSION 2.7.0).
   *
   * `payloadJson` is the response body —
   * `{"posts":[…],"has_more":true,"before_id":123}`. A body with a
   * `before_id` is a PAGE and prepends; one without is a tail and replaces.
   * The bytes go through `publishListOverviewPostsOk`, the same bus
   * `action-dispatch` publishes a wire response on, so the store's branch,
   * its dedupe, and the card's prepend compensation are all the production
   * ones. A page body additionally arms the store's page correlation, the way
   * `loadOlder` does — without that a page is correctly dropped as nobody's,
   * and calling the real `loadOlder` instead would put a request on the wire
   * and race tugcast's own answer for it.
   *
   * The sibling of {@link TugTestSurface.publishOverviewPost}, and necessary
   * for the same reason it is insufficient: that verb routes to the client
   * store's fold and never reaches tugcast, so nothing it publishes is
   * persisted and no amount of it builds a ledger to page through.
   *
   * Returns `false` when the JSON does not parse or carries no `posts` array.
   */
  publishOverviewPostsPage(payloadJson: string): boolean;

  /**
   * The posts the Overview column holds, oldest first: each post's key and
   * body (SURFACE_VERSION 2.31.0). The slot mounts only the posts near its
   * scrollport, so this — not a count of `.overview-cell` — is what says how
   * many posts it holds and which one leads it. `null` when no Overview store
   * is active.
   */
  overviewPosts(): Array<{ key: string; body: string }> | null;

  /**
   * The app-global row-parse count per identity since the last reset, and
   * the `turnKey` of every bound session's in-flight turn (SURFACE_VERSION
   * 2.32.0). An identity is a live-turn row when it starts with
   * `turn.${turnKey}.` for one of those keys; a reading takes this at both
   * ends of a window and diffs the counts.
   */
  rowParsesByIdentity(): { byIdentity: Record<string, number>; liveTurnKeys: string[] };

  /**
   * Each committed assistant-text Message of `cardId`'s session, in
   * transcript order (SURFACE_VERSION 2.33.0): its keys, its source text,
   * the state of its `.rendered` path (`absent`, `pending`, `null` or
   * `record`, with the record's `streaming` and `current`), and the page's
   * own parse of the same text rendered into a detached element — its
   * blocks' `data-content-hash` values and its text, read after the async
   * enhancers (math) have had a moment to run. `null` for a card with no
   * bound session. The parse is not counted as a row parse.
   */
  renderedRows(cardId: string): Promise<RenderedRowFacts[] | null>;

  /**
   * Render every selectable turn of `cardId`'s session through the host's
   * share page (SURFACE_VERSION 2.66.0): the slice under `toolMode`, the
   * header and turn numbers the card shows, this page's theme and the
   * session's model, sent as `shareRender` in `format`. Resolves the host's
   * `onShareRendered` outcome, or `null` for a card with no bound session.
   * `title`, when given, replaces the header's title (SURFACE_VERSION
   * 2.65.0): a test's way to make a document of a known, large height.
   */
  shareRender(
    cardId: string,
    format: "pdf" | "png",
    toolMode: ShareToolMode,
    title?: string,
  ): Promise<ShareRenderOutcome | null>;

  /**
   * `cardId`'s share mode as its store holds it (SURFACE_VERSION 2.68.0), or
   * `null` for a card with no services.
   */
  shareState(cardId: string): ShareStateFacts | null;

  /**
   * Render the figure `source` draws — a `tugchart` or `tugdiagram` spec —
   * through the host's share page as a picture, in `format`, under this
   * page's theme (SURFACE_VERSION 2.70.0): the document a figure's Copy and
   * Share buttons send. Resolves the host's `onShareRendered` outcome.
   */
  shareRenderFigure(format: "pdf" | "png", source: string, layers?: ChartLayers): Promise<ShareRenderOutcome>;
  /**
   * Select `cardId`'s entries at `indexes` (0-based, in transcript
   * order) in its share mode, as a click on each mark would (SURFACE_VERSION
   * 2.66.0). Returns how many turns are marked, or `null` for a card with no
   * services or not in share mode.
   */
  shareMark(cardId: string, indexes: number[]): number | null;

  /**
   * Post `cardId`'s previewed artifact to the host's share picker, anchored
   * at the bar's Share… button, exactly as the button does, and resolve with
   * the host's reply (SURFACE_VERSION 2.69.0); `null` for a card with no
   * services, no open gate, or no button.
   */
  sharePick(cardId: string): Promise<ShareDoneResult | null>;

  /**
   * Deliver a `session_updated` ledger row as if it had arrived over the wire
   * (SURFACE_VERSION 2.4.0).
   *
   * `payloadJson` is the frame body the supervisor pushes after any ledger
   * write — `{"session_id":…,"fields":{"name":…,"name_user_set":true,"tag":…}}`.
   * The bytes go through `dispatchAction`, which is the production entry point:
   * the real decoder, the real name / tag store writes, and the real
   * session-ledger bus. There is no fixture and no mock — a `/rename` reaches
   * the client on exactly this frame, so a test that publishes one is renaming
   * the session the way the user does.
   *
   * Returns `false` only when the JSON does not parse. A `true` return means
   * the bytes were handed over; the decoder drops a malformed row with a
   * console warning, so assert on what rendered, never on this alone.
   */
  publishSessionUpdated(payloadJson: string): boolean;

  /**
   * Lay the fields in `fieldsJson` (a partial `SessionRow`) over
   * `sessionId`'s row in THIS page's ledger store, now and on every later
   * push for the session, so the supervisor's own turn-end push cannot knock
   * them back. A stub-bound card's masthead reads its turn count and stamp
   * this way: the stub writes no engine transcript, and the ledger's count
   * is `engine(file)`. Returns `false` when the JSON does not parse or no
   * ledger store is attached; `true` means the seed stands, whether or not
   * a row was there yet to patch (SURFACE_VERSION 2.55.0).
   */
  seedSessionRow(sessionId: string, fieldsJson: string): boolean;

  /**
   * `sessionId`'s row as THIS page's ledger store holds it — its turn latch
   * (`turn_active`, null when the row does not say), its `last_used_at` and
   * its state — or null when the store holds no such row (SURFACE_VERSION
   * 2.56.0).
   */
  sessionRowFacts(sessionId: string): { turnActive: boolean | null; lastUsedAt: number; state: string } | null;

  /**
   * The text of every user message `cardId`'s session store holds, in order:
   * each committed turn's, then the turn in flight's. Read from the store,
   * since the transcript is windowed. Null when the card has no store in this
   * page (SURFACE_VERSION 2.56.0).
   */
  userMessageTexts(cardId: string): string[] | null;

  /**
   * Write the session atom for `sessionId` to the system pasteboard
   * (SURFACE_VERSION 2.5.0).
   *
   * Drives `writeSessionAtomToClipboard` — the exact function the chip's
   * right-click Copy handler calls — so both flavors go out through the
   * production path: the citation as `text/plain` and the atom sidecar on the
   * private `dev.tugapp.prompt-atoms` type. Identity resolves through the bare
   * resolver, which is a snapshot, which is correct here: a clipboard write is
   * a one-shot non-React caller.
   *
   * This exists because the menu GESTURE is not reachable from the harness,
   * not because the write is hard to reach. Returns `false` when the native
   * pasteboard bridge is unavailable.
   */
  copySessionAtom(sessionId: string): boolean;

  /**
   * Read the atom sidecar back off the system pasteboard and parse it with the
   * production parser (SURFACE_VERSION 2.5.0), returning
   * `{text, atoms: [{type, label, value}]}` — or `null` when the pasteboard
   * carries no sidecar or it fails validation.
   *
   * This closes the copy round trip through the REAL pasteboard: the native
   * write put the sidecar on the private `dev.tugapp.prompt-atoms` type, and this
   * reads it back through `readClipboardViaNative` + `parseClipboardSidecar`,
   * the same two functions the editor's paste handler calls. It exists because
   * `pbpaste` cannot see a private pasteboard type, so a test otherwise has no
   * way to assert the flavor was written at all.
   */
  readClipboardAtoms(): Promise<{
    text: string;
    atoms: Array<{ type: string; label: string; value: string }>;
  } | null>;

  /**
   * Read the pasteboard's plain-text and HTML flavours through
   * `readClipboardViaNative` and report their lengths, whether the HTML is
   * inline-styled, and which of `needles` each contains (SURFACE_VERSION
   * 2.67.0).
   */
  readClipboardFacts(needles: string[]): Promise<ClipboardFacts>;

  /**
   * Build the ingest Worker and have it open this page's own `ws://<host>/ws`,
   * complete tugcast's handshake, subscribe to snapshot feeds and transfer
   * back the first binary frame it receives (SURFACE_VERSION 2.29.0).
   *
   * It exists because everything the ingest Worker carries rests on this
   * WebKit letting a dedicated module Worker hold the page's socket with the
   * page's origin. The result is plain JSON: the handshake reply, the
   * transferred frame's size and feed id, and whether the Worker's global
   * scope has `requestAnimationFrame`. The page's own connection is not
   * touched. `evalJS` cannot return a promise's result, so a test parks the
   * resolved value on `window` and waits for it.
   */
  ingestSpike(): Promise<IngestSpikeReport>;

  /**
   * Record activity units on a session's channel, exactly as a live `ACTIVITY`
   * frame would (SURFACE_VERSION 2.2.0).
   *
   * This drives the REAL `SessionActivityStore.record` — the same entry point
   * the wire uses — so everything downstream is production: the meters, their
   * binning, the dominant-channel hysteresis, and every sparkline tape bound to
   * that session. There is no fixture and no mock; what a test sees is what a
   * stream would have produced.
   *
   * Returns `false` when no store is attached or the channel name is not one
   * the store knows.
   */
  recordActivity(session: string, channel: string, units: number): boolean;

  /**
   * The live state of the sparkline instrument drawing under the first element
   * matching `selector` (SURFACE_VERSION 2.23.0), or `null` when nothing is
   * mounted there.
   *
   * The instrument's one fact is deliberately outside React and outside the
   * DOM — that is what makes an idle tape free — so it is otherwise
   * unreachable from a real-app test. `ticking` says whether the picture can
   * still change, and `newest` is the plotted value at the right edge, which
   * is how a test sees a stalled stream drain to baseline through the real
   * store. Reported by whichever thread is drawing, so it is the instrument's
   * own answer rather than a second opinion formed on this side.
   */
  sparklineInstrumentState(selector: string): SparklineInstrumentState | null;

  /**
   * What Look Up in Dictionary would hand the host for the LIVE selection
   * (SURFACE_VERSION 2.13.0), beside the glyph box it was measured from, or
   * `null` when nothing is selected.
   *
   * The real sampler over the real selection, in a real window with the real
   * fonts loaded — which is the only place its answer means anything, since
   * the whole quantity is a baseline derived from a face's metrics. The
   * alternative way to see it is to activate the menu row, and that summons a
   * system panel onto the user's screen; this reads the payload without
   * asking AppKit for anything.
   */
  dictionaryLookupProbe(): DictionaryLookupProbe | null;

  /**
   * The advance of `text` in the face `selector`'s element ACTUALLY renders in
   * (SURFACE_VERSION 2.6.0), or `null` when nothing matches.
   *
   * Goes through the production `whenFaceLoaded` + `textMeasurer` pair, so it
   * asks for the element's own face and waits for that face before measuring —
   * a test that measured on its own would be reporting the fallback's metrics
   * whenever it ran early, which is the trap `lib/font-metrics.ts` exists to
   * close. This is how a width constant derived from a type size (the
   * Overview's `ch`-derived rail widths) is pinned against the real render.
   */
  measureFaceAdvance(selector: string, text: string): Promise<number | null>;

  /**
   * Register an element as a selection boundary on behalf of a test
   * harness. Mirrors `useSelectionBoundary`'s call into
   * `selectionGuard.registerBoundary(cardId, element)` — the same
   * mechanism a real card uses on mount so WebKit's drag-selection
   * isn't blocked by `selectionGuard.handleSelectStart`.
   *
   * Needed because in-app smoke tests inject ad-hoc fixture
   * overlays outside of any real card; without registering the
   * overlay as a boundary, `selectstart` is preventDefault'd and
   * drag selection never begins. The companion
   * {@link TugTestSurface.unregisterSelectionBoundary} cleans up.
   */
  registerSelectionBoundary(cardId: string, selector: string): void;
  unregisterSelectionBoundary(cardId: string): void;

  // ---- Reload primitives (SURFACE_VERSION 1.4.0) ----

  /**
   * Trigger a soft reload via the same code path as the
   * `Maker > Reload` menu: `dispatchAction({action:"reload"})`,
   * which routes through the registered handler in
   * `action-dispatch.ts` —
   * `prepareForReload().then(() => location.reload())`. The
   * `prepareForReload` chain saves layout, drains every card's
   * save callback, and synchronously flushes dirty state through
   * tugcast to tugbank disk before the page navigates ([L23]).
   *
   * The action handler dedupes via a module-scoped `reloadPending`
   * flag, so a second `appReload()` in the same JS context is a
   * silent no-op. The flag resets on the new page (fresh module
   * instance), so subsequent reloads after a successful round-trip
   * work.
   *
   * Returns synchronously after kicking off the
   * `prepareForReload` Promise — `location.reload()` fires from
   * the `.then()` once the flush completes. Callers that need to
   * wait for the new page must poll {@link getReadyGen} for an
   * advancing value (the bun-side `app.appReload()` wrapper does
   * this).
   */
  appReload(): void;

  /**
   * Drop the real WebSocket, so the whole recovery path runs.
   *
   * This is the only op that exercises what a transport close
   * actually does to the deck. `driveSession`'s `transportClose`
   * dispatches into one card's reducer and never reaches
   * `ConnectionLifecycle`, `cardSessionBindingStore.clearAll()`, or
   * `restoreSessions` — it pins the reducer contract and nothing
   * else. This one closes the socket without the `intentionalClose`
   * latch, so the close, the backoff, the reconnect, the disposal of
   * every services bag, and the restore all happen for real.
   *
   * Returns `false` when there is no connection to close.
   */
  connectionClose(): boolean;

  /**
   * Make the ingest host throw on a control (SURFACE_VERSION 2.34.0) — the
   * uncaught-throw path a defect in the Worker takes, end to end: the Worker
   * reports it, the page falls back to a host of its own for the rest of the
   * page's life, and the wire reconnects. Returns `false` when there is no
   * connection.
   */
  ingestHostFail(): boolean;

  // ---- Generic control-action dispatch (SURFACE_VERSION 1.5.0) ----

  /**
   * Fire a control-action dispatch through the same path the native
   * Swift host uses for menu items and keyboard shortcuts:
   * `action-dispatch.ts`'s `dispatchAction({ action })`. Routes
   * through any registered handler (e.g. `show-component-gallery`,
   * `add-card-to-active-pane`, `close`, `reload`). Extra payload
   * fields (e.g. `show-card`'s `component`) ride along via the
   * optional second argument, exactly as they would on the wire.
   *
   * Returns `true` if a handler ran (registered + chain reached a
   * matching responder), `false` otherwise. Most actions delegate to
   * `responderChainManagerRef.sendToFirstResponder(...)` internally —
   * so a `false` return commonly means "no first responder is set
   * AND no responder up the chain handles this action," which is the
   * useful signal for tests that need to verify an action stays
   * reachable across deck mutations.
   */
  dispatchControlAction(
    actionName: string,
    payload?: Record<string, unknown>,
  ): void;

  /**
   * Return the current "ready generation" — a counter
   * {@link attachTugTestSurface} increments on every page boot,
   * persisted across `location.reload()` via `sessionStorage`.
   *
   * The bun harness reads this BEFORE calling {@link appReload},
   * fires the reload, and then polls until `getReadyGen()`
   * returns a strictly greater value. That's the deterministic
   * "the new page has booted and `__tug` is online again"
   * signal — robust against the mid-navigation
   * `evaluateJavaScript` errors WKWebView can produce while the
   * page transitions.
   *
   * Returns `0` when no value is stored yet (first attach in a
   * fresh tab); `attachTugTestSurface` writes a `1` immediately,
   * so a caller observing `0` at any point after the surface is
   * attached has hit a page-storage misconfiguration.
   */
  getReadyGen(): number;

  // ---- EM-card observation (SURFACE_VERSION 1.2.0) ----

  /**
   * Read an EM card's engine state. Returns `null` when the card
   * is unknown OR is not an EM card (no `bag.content` written by
   * an `onSave`-returning-engine-state factory). The returned
   * shape's `engine` field tags the factory by `componentId`.
   *
   * Fires {@link DeckManager.invokeSaveCallback} synchronously
   * before reading so the bag reflects the engine's current
   * state, not the last debounced save (which may be hundreds of
   * ms stale). The cost is one engine `captureState()` call —
   * negligible — and the alternative would force tests to
   * manually drive a save before every read.
   */
  getEmCardState(cardId: string): EmCardState | null;

  /**
   * Synchronous "has the engine for `cardId` already emitted its
   * `engine-ready` event?" probe. Returns `true` when the deck-
   * trace ring contains an `engine-ready` event for the card,
   * `false` otherwise. The matching emit site lives at each EM-
   * engine factory's mount-time engine init (wired first in
   * `tug-prompt-input.tsx`; session-card / gallery-prompt-entry
   * follow as they pick up their own sites).
   *
   * The harness's `awaitEngineReady` wraps this in
   * `waitForCondition` for the blocking variant — the JS surface
   * itself stays synchronous because evalJS-side busy-waits
   * can't observe trace ring writes from the same thread. The
   * trace ring is bounded but generous (512); the event survives
   * for any realistic test setup window.
   */
  isEngineReady(cardId: string): boolean;

  /**
   * Bind a fake session for a session card so it skips past the
   * project-picker UI and renders SessionCardBody directly. Without a
   * binding, `useSessionCardServices` returns `null` and session-card
   * shows the picker; production sets the binding from a
   * `spawn_session_ok` CONTROL ack that requires a live tugcast +
   * tugcode + Claude pipeline. Tests that exercise dev-specific
   * behavior — focus, selection, persistence, app-lifecycle
   * round-trips — don't need real session frames; they need the
   * editor to mount. This helper writes synthetic values directly
   * into `cardSessionBindingStore` so the existing services
   * reconciler constructs the real-shape services bag against the
   * harness's WebSocket connection. The stores stay empty (no
   * frames flow), but the editor renders and accepts focus.
   *
   * `tugSessionId` and `workspaceKey` default to deterministic
   * test-only sentinels so the same call shape works across every
   * dev test. Pass overrides only when a test specifically needs
   * a non-default value (e.g. testing workspace-key isolation
   * across sibling cards).
   *
   * Test-mode-only. Available when `window.__tugTestMode === true`.
   */
  bindSession(
    cardId: string,
    options?: {
      tugSessionId?: string;
      workspaceKey?: string;
      projectDir?: string;
      /**
       * `"new" | "resume"` — the user's session-mode intent at
       * card-open time. Threaded onto `CodeSessionSnapshot.sessionMode`
       * by `cardServicesStore` so pure derivations (e.g.
       * `deriveSessionCardBannerSpec`) can branch on it. Defaults to
       * `"new"` so existing tests, which model the fresh-bind path,
       * keep their current semantics; tests that exercise resume
       * behavior (cold-boot preflight, replay-loading banner, etc.)
       * pass `"resume"` explicitly.
       */
      sessionMode?: CardSessionMode;
    },
  ): void;

  /**
   * Put a synthetic `list_card_bindings_ok` frame on the ledger bus — the
   * same publish `action-dispatch` performs when the server answers
   * `list_card_bindings` — so `spaceBindingsLedgerStore` fills with the rows
   * given ([P08], Spec S03).
   *
   * The seam exists because the cache is the ONLY thing that can answer for a
   * workspace nobody has activated: its cards hold no bindings by [B04]'s own
   * design, and the ledger this harness runs against carries no card-binding
   * rows of its own. A test that needs to prove what happens to such a
   * workspace has to state the ledger's answer, and this is where it states
   * it. The frame replaces the whole map, exactly as the server's does.
   *
   * Test-mode-only. Available when `window.__tugTestMode === true`.
   */
  publishCardBindings(bindings: CardBinding[]): void;

  // ---- Real cold-replay spawn (SURFACE_VERSION 1.13.0) ----

  /**
   * Fire a REAL `spawn_session(mode=resume)` CONTROL frame over the live
   * shared connection — the production `sendSpawnSession` path — so tugcast
   * spawns a genuine tugcode `--resume` subprocess that replays the on-disk
   * JSONL through `translateJsonlSession` → tugcast `CODE_OUTPUT →
   * SESSION_SIDEBAND` fan-out → `SessionMetadataStore`.
   *
   * This is the ONLY surface verb that drives the genuine cold-replay
   * delivery chain end-to-end. Unlike `bindSession` (which writes a
   * synthetic binding and never spawns tugcode) and
   * `driveSession`/`ingestSessionMetadata` (which inject frames straight
   * into the client store, bypassing tugcast's fan-out), this exercises the
   * real model-delivery ordering/no-clobber path — the one a pre-cooked
   * `SESSION_SIDEBAND` frame would fake-pass.
   *
   * The caller must place the fixture JSONL on disk first, at
   * `~/.claude/projects/<encode(projectDir)>/<tugSessionId>.jsonl` (the
   * legacy un-forked resume resolves the claude id to `tugSessionId`). The
   * spawn is asymmetric: the binding lands on the server's `spawn_session_ok`
   * ack, and the replayed `SESSION_SIDEBAND` arrives shortly after. The
   * caller waits on the rendered Z2 readouts, not on this call.
   *
   * Throws if the shared connection is unavailable.
   */
  spawnSessionResume(
    cardId: string,
    opts: { tugSessionId: string; projectDir: string },
  ): void;

  /**
   * Fire a REAL `spawn_session(mode=new)` CONTROL frame — the production
   * `sendSpawnSession` path a picker's New takes — so tugcast spawns a
   * genuine tugcode for a fresh session in `projectDir`. The binding lands
   * on the server's `spawn_session_ok` ack.
   *
   * What it is for: a test that has written a stub transcript for
   * `tugSessionId` under the app's `TUGCODE_STUB_TRANSCRIPT_DIR`
   * (`tugcode/src/stub-replay.ts`) binds the card to a session whose turns
   * replay that transcript through tugcast's real `CODE_OUTPUT` feed —
   * streaming into a card without a `claude` turn (SURFACE_VERSION 2.28.0).
   *
   * Throws if the shared connection is unavailable.
   */
  spawnSessionNew(
    cardId: string,
    opts: { tugSessionId: string; projectDir: string },
  ): void;

  /**
   * Close `tugSessionId`, `cardId`'s session, on tugcast with the genuine
   * `close_session` CONTROL frame, leaving the card's binding in place:
   * tugcast tears the subprocess down and marks the ledger's row closed, as
   * a session ending under a card does (SURFACE_VERSION 2.52.0).
   *
   * Throws if the shared connection is unavailable.
   */
  closeSession(cardId: string, tugSessionId: string): void;

  /**
   * Shorten, or put back, the body clocks, which are constants in the
   * product: how long a hidden body's page waits before it goes dormant
   * (every body, a page made later included, through `harnessBodyDelays`),
   * and how long a new page has to say it is ready (the host, through
   * `bodyDelays`). A key left out keeps its
   * last value; `null` puts the constant back (SURFACE_VERSION 2.53.0).
   *
   * `pageDormantAfterMs` sets the pages' clock alone, after `dormantAfterMs`
   * has set both, so `{ dormantAfterMs: 400, pageDormantAfterMs: null }`
   * shortens the host's clock and leaves every page on its constant
   * (SURFACE_VERSION 2.57.0).
   *
   * `contentPaintDelayMs` makes the named cards' pages slow: each waits
   * that long, its content quiet and its lid down, before it says it is
   * ready and paints its content — told to the host, which tells each page
   * bound from then on in its bind (SURFACE_VERSION 2.59.0).
   *
   * `shownPaintDelayMs` and `catchUpDelayMs` are per card too, and reach
   * every page live through `harnessBodyDelays`, a page made ahead
   * included: a page shown again waits `shownPaintDelayMs` before it says
   * `painted`, and its catch-up ends `catchUpDelayMs` late
   * (SURFACE_VERSION 2.62.0).
   *
   * `parkPaintAfterMs` is the host's alone: how long a page parked by a
   * workspace cut keeps painting before its last frame is taken and it is
   * hidden (SURFACE_VERSION 2.79.0).
   */
  bodyDelays(delays: {
    dormantAfterMs?: number | null;
    pageDormantAfterMs?: number | null;
    parkPaintAfterMs?: number | null;
    readyDeadlineMs?: number | null;
    contentPaintDelayMs?: Record<string, number> | null;
    shownPaintDelayMs?: Record<string, number> | null;
    catchUpDelayMs?: Record<string, number> | null;
  }): void;

  /**
   * Hold the make-ahead pass, or let it go again: while held it hands no
   * parked card off and asks for no page, so a workspace nobody has shown
   * keeps its cards unmade until its switch asks for them. Shell only
   * (SURFACE_VERSION 2.64.0).
   */
  holdMakeAhead(on: boolean): void;

  /**
   * Hold the shell's follow of a host cut, or let it go: while held, the
   * `activate-space` a host cut sends waits, so the shell counts the
   * workspace the host shows as parked ([D230]'s lag, held open), and on
   * release it follows. Shell only (SURFACE_VERSION 2.76.0).
   */
  holdSpaceFollow(on: boolean): void;

  /**
   * The phase key the shell reads for `cardId`: the card's session store's
   * phase where the shell holds one, else the shell's own following of the
   * session (the ledger's turn latch and the ACTIVITY samples), with the
   * Wheel's quiet between steps reading `wheel`. Exactly what the dock bounce
   * reads. Read-only. Shell only (SURFACE_VERSION 2.73.0).
   */
  cardPhase(cardId: string): string;

  /**
   * Union `cardIds` into the set the shell posts to the host as kept awake
   * (`bodyKept`), or with `null` stop; the shell posts the new set at once.
   * Never set by the product. Shell only (SURFACE_VERSION 2.74.0).
   */
  keptCards(cardIds: string[] | null): void;

  /**
   * Hold `cardIds` out of the set the shell posts to the host as kept awake,
   * every card with `"all"`, or with `null` stop, so a test can read a body
   * that sleeps through a turn as one the shell does not keep would. Never
   * set by the product. Shell only (SURFACE_VERSION 2.75.0).
   */
  unkeptCards(cardIds: string[] | "all" | null): void;

  /**
   * Choose `spaceId`'s theme as its row's swatch in the Workspaces card does
   * (`DeckManager.chooseSpaceTheme`): a parked workspace's record moves and
   * nothing repaints until it is shown. Shell only (SURFACE_VERSION 2.63.0).
   */
  chooseSpaceTheme(spaceId: string, theme: string): void;

  /**
   * Whether `cardId`'s close guard, as this page holds it, would ask: null
   * when it holds none. On the shell, a body card's guard answers from its
   * page's word or the word its evicted page left (SURFACE_VERSION 2.54.0).
   */
  closeAsks(cardId: string): boolean | null;

  // ---- Dev lifecycle-matrix driving (SURFACE_VERSION 1.6.0) ----

  /**
   * The card's belief about its turn, read from its session store: the phase,
   * whether it would offer Stop (`canInterrupt`, which the join offer's
   * `turn-in-flight` hold reads), whether a catch-up stands, and the open
   * turn's key (SURFACE_VERSION 2.71.0); and the submission id of each
   * queued message, oldest first (SURFACE_VERSION 2.72.0).
   */
  turnFacts(cardId: string): {
    phase: string;
    canInterrupt: boolean;
    catchingUp: boolean;
    activeTurnKey: string | null;
    queuedTurnKeys: string[];
  };
  /**
   * A `/compact` run's truth for one card, read from the stores: the run (its
   * turn, its outcome), the session's catch-up and phase, the open turn's
   * opener, and each committed turn's opener and compaction mark — what a
   * run's settle is derived from.
   */
  compactionRunFacts(cardId: string): {
    run: { turnKey: string; afterMsgId: string | null; outcome: string | null } | null;
    phase: string;
    catchingUp: boolean;
    active: { turnKey: string; opener: string | null } | null;
    turns: Array<{ msgId: string; opener: string | null; compacted: boolean; end: string }>;
  };
  /**
   * Ink-restore truth for one card, read from the stores rather than the DOM
   * ([P07]) — see the implementation for why the DOM cannot answer this.
   */
  inkRestoreFacts(cardId: string): {
    shellTurns: number;
    commands: string[];
    restore: {
      ledgerTotal: number;
      applied: number;
      complete: boolean;
      answered: boolean;
    };
    /**
     * The committed transcript as an ordered sequence — one entry per turn,
     * carrying its origin, an ink row's command, its written anchor, and the
     * clock facts a placement question is answered with.
     *
     * Read from the store rather than the DOM, for the at0461 reason: the
     * transcript is windowed and virtualized, so a row's absence from the
     * painted rows says nothing about the transcript, and the misplacement
     * this exists to catch paints a perfectly clean shorter view.
     */
    order: Array<{
      origin: string;
      command: string | null;
      anchorMsgId: string | null;
      msgId: string;
      createdAt: number;
      endedAt: number;
    }>;
  };

  /**
   * What a card's binding says about its **line of work** ([P01]), read from
   * the stores rather than the DOM — see the implementation for the invariant
   * this answers.
   */
  cardLineFacts(cardId: string): {
    tugSessionId: string;
    lineId: string;
    tag: string | null;
    name: string | null;
    title: string;
    citation: string;
  };

  /**
   * Re-ask the shell ledger for one card's ink rows — the refresh a
   * "load previous" page performs, and the only way a restored copy of a
   * landing reaches a transcript that already holds the live one.
   */
  refreshInkRestore(cardId: string): void;
  /**
   * Drive a bound session card's `CodeSessionStore` one step through the
   * lifecycle matrix. Resolves the card's services via
   * `cardServicesStore`; throws if the card is not bound (call
   * `bindSession` first). See {@link SessionDriveAction} for
   * the step vocabulary.
   *
   * The app-test matrix-coordination test drives a session card through
   * every distinct matrix row with this and asserts the rendered
   * Z1 / Z2 / Z5 zones. Test-mode-only.
   */
  driveSession(cardId: string, action: SessionDriveAction): void;

  /**
   * Whether one card's session store has heard back from its engine about
   * everything it posted — `CodeSessionStore.isSettled()`. True for a card
   * with no bound session, which has nothing outstanding.
   */
  sessionSettled(cardId: string): boolean;

  /**
   * Whether one card's cold restore is over: its session store stands, and
   * the restore hold its page publishes (`readRestoreHold`, the reading the
   * restore gate folds) is neither `"waiting"` nor `"holding"` — the replay
   * has ended and its reveal has settled, or the card has errored. False
   * before the card's session store exists, so a wait on it cannot pass
   * ahead of a restore that has not begun. Read it in the page that holds
   * the card. A gesture made before this is true can land under the restore
   * gate, which rises in the overlay for the reveal and takes the keyboard.
   */
  restoreSettled(cardId: string): boolean;

  /**
   * The last `user_message` one card's session store put on the wire, as its
   * JSON string, or `null` when it has sent none.
   *
   * The wire payload is the one artifact of a submission that nothing else
   * keeps: the transcript row is rebuilt from the synthesized substrate, not
   * from the frame, which is what lets the trailing session-reference block
   * ride out to the model without ever appearing in the transcript. Both
   * halves of that claim need looking at, and the DOM can only show one.
   *
   * A string rather than the object, because this crosses the `evalJS`
   * bridge and a `JSON.stringify` on the test side would be a second
   * serialization of the same thing.
   */
  lastSentUserMessage(cardId: string): string | null;

  /**
   * What this page's cycle citation store knows of `id`: `pending`, `found`
   * or `missing`. A chip's verdict is settled by the server's `resolve_cycles`
   * answer, and the reference block a send writes reads it; a test waits on
   * this to send after the real answer rather than after a guessed delay.
   */
  cycleCitationStatus(id: string): string;

  /**
   * Drive the app-level, account-global rate-limit store with a quota as if a
   * live `rate_limit_event` had landed ([#step-3.5]). Account-global, so it is
   * NOT card-scoped — one call drives the single deck-wide banner. Used by the
   * banner app-test to mount / clear the banner without a live claude limit.
   */
  ingestRateLimit(info: RateLimitInfo): void;

  /**
   * Apply an `auto_resume` sideband payload to this page's auto-resume store,
   * as if tugcast's scheduler had published it — the offer's four states
   * without a live usage limit or a reset to wait for.
   */
  ingestAutoResume(payload: Record<string, unknown>): void;

  /**
   * Hold this page's auto-resume presses instead of sending them, so a test
   * reads what a press would have asked of the scheduler.
   */
  captureAutoResumePresses(): void;

  /** The presses held since {@link captureAutoResumePresses}, oldest first. */
  autoResumePresses(): string[];

  /**
   * Drive the app-level, account-global usage store with a `UsageSnapshot` as
   * if a `claude -p "/usage"` response had landed on the USAGE feed — so the
   * `/usage` sheet renders its gauges + contribution tables without a live
   * `claude` invocation.
   */
  ingestUsage(payload: unknown): void;

  /**
   * Drive a session card's `SessionMetadataStore` with a decoded SESSION_SIDEBAND
   * payload (`session_capabilities` or `system_metadata`) as if it had landed
   * on the feed ([#step-4]). Resolves the card's services via
   * `cardServicesStore`; throws if the card is not bound (call `bindSession`
   * first). Used by the effort-chip app-test to mount the chip and flip its
   * model gate without a live claude handshake — the chip reads its own
   * SESSION_SIDEBAND FeedStore, unreachable by `driveSession`.
   */
  ingestSessionMetadata(cardId: string, payload: unknown): void;

  /**
   * Read a bound session card's perf instrumentation: the
   * `CodeSessionStore` replay-ingest / live-turn commit counters plus
   * the (app-global) row-parse counters. Pure read — the
   * resume-performance baseline and budget app-tests assert internal
   * splits (commit counts, parse-once) through this instead of
   * scraping the log stream. Requires a prior bound session.
   */
  getSessionPerf(cardId: string): {
    replay: ReplayIngestPerf | null;
    lastReplay: ReplayIngestPerf | null;
    liveTurn: LiveTurnPerf | null;
    lastLiveTurn: LiveTurnPerf | null;
    rowParse: RowParseCountersSnapshot;
    annotate: AnnotateCountersSnapshot;
  };

  /**
   * Read the deck's current `hasFocus` state: whether the app is
   * active. The deck flips it on the host's `app-lifecycle` frames
   * (`willResignActive` / `willHide` → false, `didBecomeActive` /
   * `didUnhide` → true), never on this page's own focus — this page
   * blurs whenever a card's body takes the keyboard. Reading it from
   * the harness after `simulateAppResign` / `simulateAppBecomeActive`
   * confirms the frame has reached the deck, which can lag AppKit's
   * notification that the Swift primitive waits for.
   */
  getHasFocus(): boolean;

  /**
   * Read a card's full {@link CardStateBag} from the deck's in-
   * memory cache. Returns `null` when no bag exists. Does NOT
   * force a save first — callers wanting fresh state should call
   * `window.tugdeck.saveState()` (or trigger a will-phase save)
   * first. Used by [AT0017] saveState-RPC-parity
   * audit for structural diffs of the bag across save paths.
   */
  getCardStateBag(cardId: string): CardStateBag | null;

  /**
   * Close an entire pane by id. Mirrors `deckManager.handlePaneClosed`,
   * the entry point a "close every card in this pane" UI affordance
   * would call. Used by [AT0019] pane-teardown-flush
   * audit so a multi-card pane's `_closePane` flush loop can be
   * exercised directly rather than driven through the per-tab close
   * button (which routes through `_removeCard` and only delegates to
   * `_closePane` for the last surviving card in a single-card pane).
   */
  closePane(paneId: string): void;

  /**
   * Raise/activate a card by id — the same `DeckManager.activateCard`
   * mutation a Cards card row click commits. SURFACE_VERSION 1.19.0, for
   * the buried-pane cell ([AT0332]): a fully-buried pane presents no
   * clickable pixels, so raise-from-buried is driven here.
   */
  activateCard(cardId: string): void;

  /**
   * Arm the cut detector (SURFACE_VERSION 2.9.0) — start sampling every
   * imposed frame's rect once per animation frame, recording any pane that
   * changes geometry while nothing is animating it.
   *
   * The deck's promise is that a layout change travels rather than jumps, and
   * this is how a test holds it to that. Armed only between this call and
   * {@link TugTestSurface.disarmCutDetector}; nothing samples at rest.
   */
  armCutDetector(): void;

  /** Stop the cut detector and drop its sampling state. */
  disarmCutDetector(): void;

  /**
   * Arm the settle frame probe (SURFACE_VERSION 2.24.0) — start recording, once
   * per animation frame, every shown frame's rect, opacity, animation count and
   * offending paint properties, beside the move animation's own `currentTime`.
   *
   * The cut detector's question is whether a card moved without moving. This
   * one's is whether the move arrived on time: a settle whose first painted
   * frame lands three display frames after the animation started reads as a cut
   * to the eye even though every rect was on a tween. Armed only between this
   * call and {@link TugTestSurface.disarmSettleFrameProbe}; nothing samples at
   * rest.
   *
   * Arming also drops every standing performance mark ([B07]). The probe is
   * armed before the gesture and the marks are read after it, so this is the
   * one place that can say "the timeline from here belongs to this leg"
   * without destroying a mark the gesture itself writes — the settle's own
   * `arm` runs in the same task as the gesture's preamble, where a clear
   * would take `tug:set-pane-folded` with it.
   */
  armSettleFrameProbe(): void;

  /** Stop the settle frame probe and drop its sampling state. */
  disarmSettleFrameProbe(): void;

  /**
   * Classify everything the probe has recorded so far — Spec S01's reading.
   *
   * `suspended` is the receipt that the window was actually being served: an
   * occluded harness window suspends `requestAnimationFrame`, and a suspended
   * run's zeros are indistinguishable from a deck that stopped dropping frames.
   */
  takeSettleFrameReading(): SettleFrameReading;

  /**
   * Plant a deliberate long task of `ms` on the probe's next sampled tick —
   * [D5]'s forcing probe.
   *
   * A driver that silently does nothing and a change that genuinely costs
   * nothing produce the same reading, so the instrument has to be shown
   * noticing a defect that was put there on purpose before any green reading it
   * takes means anything. Requires the probe to be armed; a disarmed probe has
   * no tick to plant it on.
   */
  forceSettleStall(ms: number): void;

  /**
   * Run the settle engine's teardown — the body the canvas's unmount runs —
   * with the frames still mounted, then re-arm it (SURFACE_VERSION 2.27.0).
   * The one way a test reaches the `"unmount"` exit mid-settle and can still
   * read what it left on the frames.
   */
  tearDownSettle(): void;

  /**
   * Exercise the store's gesture transaction (SURFACE_VERSION 2.11.0) and
   * report how many times subscribers were told.
   *
   * `shape` picks the case: `"single"` batches one mutation, `"nested"`
   * batches two mutations with an inner batch around the second,
   * `"throws"` batches a mutation and then throws, and `"empty"` batches
   * nothing at all. The mutation used is a bullseye toggle — it notifies,
   * persists nothing, and is undone by the probe before it returns, so the
   * deck is left exactly as it was found.
   *
   * Returns the number of subscriber notifications the probe observed,
   * and — for `"throws"` — whether the exception escaped as it should.
   */
  probeBatchGesture(shape: "single" | "nested" | "throws" | "empty"): {
    notifies: number;
    threw: boolean;
  };

  /**
   * Drive a slot strip's scroll gesture in miniature (SURFACE_VERSION
   * 2.16.0), so a caller can census what the store told the deck.
   *
   * `landing` picks which of the two gestures this is, and the probe drives
   * the whole of that gesture rather than only the flag. A `"cut"` first
   * writes the offset onto the slot's own custom property the way
   * `applyScroll` writes it every frame of a drag, so the deck really is
   * already drawn there when the commit lands. A `"cross"` writes no property:
   * the store hands over a number CSS was not showing, which is the strip
   * segment click's shape.
   *
   * Either way it is one `setSlotOffset` and nothing is batched around it,
   * which is what no real gesture offers: a drag's release commits an
   * arrangement change alongside the offset, so the batch resolves to
   * `"cross"` ([B02]) and the lone-cut path never runs under it.
   */
  probeStripCommit(
    slot: number,
    offset: number,
    landing: "cross" | "cut",
  ): void;

  /**
   * Hand back every cut recorded since the last take and clear the buffer.
   * Each record names the pane and the per-axis delta it jumped by.
   */
  takeCutRecords(): unknown[];

  /**
   * Put the layout selection on exactly these cards (SURFACE_VERSION 2.10.0),
   * anchored on the last of them — the state a run of ⌘/⇧ clicks in the Cards card's
   * Cards list would leave behind.
   *
   * An empty array clears it, which is how a test drives the resolver's
   * first-responder fallback rather than its selection rung.
   */
  setLayoutSelection(cardIds: readonly string[]): void;

  /** The layout selection's card ids, in selection order. */
  getLayoutSelection(): readonly string[];

  /** The card the Cards list's cursor stands on, as this page holds it (SURFACE_VERSION 2.46.0). */
  getLayoutCursor(): string | null;

  /**
   * This page's visibility as the host last told it, and whether the page is
   * dormant — hidden past its delay and not yet caught up (SURFACE_VERSION
   * 2.50.0).
   */
  bodyDormancy(): { shown: boolean; since: number; dormant: boolean };

  /**
   * Whether this page reads `arc`'s `verb` press as still held, from its arc
   * press store — the shell's own, or a body's replica of it (SURFACE_VERSION
   * 2.60.0).
   */
  arcPressPending(arc: string, verb: ArcTransportVerb): boolean;
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/**
 * Resolve a CSS selector against `document`. Throws a descriptive
 * error (rather than silently swallowing) so harness-side tests fail
 * loudly on a stale selector. Keeping the throw centralized also
 * means the Swift bridge sees a consistent error shape surfaced by
 * `evalJS` when a selector goes stale.
 */
function queryRequired(selector: string): HTMLElement {
  const el = document.querySelector(selector);
  if (el === null) {
    throw new Error(`[tug] selector matched no element: ${selector}`);
  }
  if (!(el instanceof HTMLElement)) {
    throw new Error(`[tug] selector matched a non-HTMLElement: ${selector}`);
  }
  return el;
}

/**
 * Compute a click's default `clientX` / `clientY` from the target's
 * bounding-rect center. Matches what a user-space click on the
 * element's visual center would produce, and keeps our synthetic
 * clicks deterministic against any element's current layout.
 */
function defaultClickPoint(el: HTMLElement): { clientX: number; clientY: number } {
  const rect = el.getBoundingClientRect();
  return {
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
}

/**
 * Re-hydrate the `Map<string, CardStateBag>` shape that
 * `DeckManager.seedDeckState` consumes from the plain-object
 * `Record<string, CardStateBag>` that survives JSON transport over
 * the Swift `evalJS` bridge. Absent / empty input produces
 * `undefined` so `seedDeckState` treats it as a no-op pass.
 */
function cardStatesRecordToMap(
  rec: Record<string, CardStateBag> | undefined,
): Map<string, CardStateBag> | undefined {
  if (rec === undefined) return undefined;
  const keys = Object.keys(rec);
  if (keys.length === 0) return undefined;
  const map = new Map<string, CardStateBag>();
  for (const key of keys) {
    map.set(key, rec[key]);
  }
  return map;
}

/**
 * Build an empty-but-valid {@link DeckState}: one pane with no cards is
 * NOT valid (invariant 3 forbids empty panes), so the safe empty deck
 * is literally zero panes, zero cards, no `activePaneId`.
 */
function makeEmptyDeckState(): DeckState {
  return {
    cards: [],
    panes: [],
    imposition: { sidebars: { dashes: { side: defaultSidebarSide("dashes") } } },
    hasFocus: typeof document !== "undefined" ? document.hasFocus() : false,
  };
}

/**
 * Narrow `document.activeElement` to a form-control that sits inside
 * `cardRoot` and carries a `data-tug-state-key` key. Returns
 * `null` when the active element is outside the card subtree or is
 * not a recognized form control.
 *
 * Mirrors the "form-control focus" classification that `CardHost`'s
 * {@link import("./components/chrome/card-host").captureFocus} uses
 * when building `bag.focus`. Keeping the two in sync is important
 * because a `kind: "input"` caret-state read is what a test uses to
 * assert "this form-control has focus and its caret is here".
 */
function activeFormControlIn(
  cardRoot: HTMLElement,
): HTMLInputElement | HTMLTextAreaElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (!cardRoot.contains(active)) return null;
  if (active.getAttribute("data-tug-state-key") === null) return null;
  if (active instanceof HTMLInputElement) return active;
  if (active instanceof HTMLTextAreaElement) return active;
  return null;
}

/**
 * Read the selection direction off an `HTMLInputElement` /
 * `HTMLTextAreaElement`, normalizing the nullable browser field to
 * the surface's {@link CaretState} `"forward" | "backward" | "none"`
 * union. Browsers that return `null` (rare — WebKit returns
 * `"none"`) get normalized to `"none"`.
 */
function readSelectionDirection(
  el: HTMLInputElement | HTMLTextAreaElement,
): "forward" | "backward" | "none" {
  const dir = el.selectionDirection;
  if (dir === "forward" || dir === "backward") return dir;
  return "none";
}

// ---------------------------------------------------------------------------
// createTugTestSurface
// ---------------------------------------------------------------------------

/**
 * Build a {@link TugTestSurface} bound to the supplied {@link DeckManager}.
 *
 * The returned object is a closure-over-`deck`; callers hand it out as
 * `window.__tug` via {@link attachTugTestSurface}. No module-level state
 * lives here — every surface method reaches into `deck` or the relevant
 * singleton (`selectionGuard`, `deckTrace`) on each call so rebuilding
 * the surface per test is just `createTugTestSurface(newDeck)`.
 */
/**
 * The store the view methods read — a card's bag and the cards a view holds,
 * and nothing of the deck's arrangement. The shell's `DeckManager` and a
 * body's card deck both answer it.
 */
type ViewSurfaceStore = Pick<
  IDeckManagerStore,
  "invokeSaveCallback" | "getCardState" | "getSnapshot" | "peekCardHostRoot"
>;

/**
 * The surface methods that read one view's own document and the services of
 * the cards it holds: the gesture drivers, the introspection reads, the
 * engine and EM-card observation, and the session driver. The shell's surface
 * and a body's both carry them, so a test asks a body exactly what it asks
 * the shell.
 */
function createViewSurfaceMethods(deck: ViewSurfaceStore) {
  // --- event synthesis ---
  const synthesizeClick = (el: HTMLElement, opts?: ClickOptions): void => {
    const { clientX, clientY } = opts?.clientX !== undefined && opts?.clientY !== undefined
      ? { clientX: opts.clientX, clientY: opts.clientY }
      : defaultClickPoint(el);
    const metaKey = opts?.metaKey === true;
    const shiftKey = opts?.shiftKey === true;

    // Common init for the "pressed" phase (pointerdown + mousedown).
    const pressedInit: PointerEventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX,
      clientY,
      button: 0,
      buttons: 1,
      pointerType: "mouse",
      pointerId: 1,
      isPrimary: true,
      metaKey,
      shiftKey,
    };
    // Common init for the "released" phase. `buttons: 0` reflects
    // the post-release state where no mouse button is depressed.
    const releasedInit: PointerEventInit = {
      ...pressedInit,
      buttons: 0,
    };

    // 1. pointerdown  2. mousedown  3. pointerup  4. mouseup  5. click.
    //    Natural DOM ordering for a full click.
    el.dispatchEvent(new PointerEvent("pointerdown", pressedInit));
    el.dispatchEvent(new MouseEvent("mousedown", pressedInit));
    el.dispatchEvent(new PointerEvent("pointerup", releasedInit));
    el.dispatchEvent(new MouseEvent("mouseup", releasedInit));
    el.dispatchEvent(new MouseEvent("click", releasedInit));
  };

  const synthesizeType = (
    el: HTMLInputElement | HTMLTextAreaElement,
    text: string,
  ): void => {
    // React's synthetic-event system only sees a value change when
    // the underlying native setter is what wrote the property —
    // assigning `el.value = "..."` directly bypasses the prototype
    // descriptor React installed and the onChange handler never
    // fires. The native-setter pattern is the canonical workaround.
    const proto =
      el instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    const nativeSetter = descriptor?.set;
    if (!nativeSetter) {
      throw new Error(
        "[tug] native `value` setter is missing on prototype; cannot synthesize typing",
      );
    }
    for (const ch of text) {
      nativeSetter.call(el, el.value + ch);
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: false,
          composed: true,
          inputType: "insertText",
          data: ch,
        }),
      );
    }
  };

  return {
    // Each method reads this view's document or its cards' services.
    // ---- the responder chain ----
    /** The chain's current first responder id, or `null`. */
    getFirstResponderId(): string | null {
      return getResponderChainManager()?.getFirstResponder() ?? null;
    },

    /**
     * Fire a control action through this page's own `dispatchAction` — the
     * path the host's menu items and the wire's control frames take. On a
     * body it reaches the handlers the body registered (its store tails,
     * the ledger's answers); see {@link TugTestSurface.dispatchControlAction}.
     */
    dispatchControlAction(
      actionName: string,
      payload?: Record<string, unknown>,
    ): void {
      dispatchAction({ ...payload, action: actionName });
    },

    /**
     * Send `app-test-chain-probe` — an action no responder handles — to this
     * page's first responder. The chain tells every dispatch observer of it,
     * handled or not, so it is the purest "unrelated dispatch" a transient
     * surface can hear. Returns `false` when the page has no chain.
     */
    sendChainProbe(): boolean {
      const manager = getResponderChainManager();
      if (manager === null) return false;
      manager.sendToFirstResponder<"app-test-chain-probe">({
        action: "app-test-chain-probe",
        phase: "discrete",
      });
      return true;
    },

    /**
     * Ask the app-wide preview from this page, as a card's thumbnail does
     * (`lib/preview-request.ts`): `items` is the JSON of the items, `from`
     * the selector of the thumbnail it zooms out of, and `locate` the JSON of
     * one selector per item, the thumbnail each close zooms back to (`""` for
     * none on screen). Each outcome the card hears is kept for
     * {@link previewOutcomes}. Returns the ask's token.
     */
    requestPreview(cardId: string, items: string, startIndex: number, from: string, locate: string): string {
      const selectors = JSON.parse(locate) as string[];
      return requestPreview({
        cardId,
        items: JSON.parse(items) as PreviewItem[],
        startIndex,
        from: from === "" ? null : document.querySelector(from),
        locate: (index) => {
          const selector = selectors[index] ?? "";
          return selector === "" ? null : document.querySelector(selector);
        },
        onOutcome: (outcome) => previewOutcomesHeard.push(outcome),
      });
    },

    /** The outcomes this page's preview asks have heard, oldest first. */
    previewOutcomes(): PreviewOutcome[] {
      return [...previewOutcomesHeard];
    },

    /** The card this page's chain routes key-card commands to, or `null`. */
    getKeyCardId(): string | null {
      return getResponderChainManager()?.getKeyCard() ?? null;
    },

    /**
     * Whether this page's focus engine paints the ring on pointer-driven
     * key-view changes too — the focus-ring modality as this page follows
     * it. `null` when no `FocusManager` is mounted.
     */
    ringFollowsPointer(): boolean | null {
      return getFocusManager()?.ringFollowsPointerMode() ?? null;
    },

    /**
     * This page's focus engine's invariant report — the same shape the
     * shell's surface answers, read of the engine that owns this page's
     * card. `null` when no `FocusManager` is mounted.
     */
    getFocusInvariantReport() {
      return getFocusManager()?.focusInvariantReport() ?? null;
    },

    /**
     * Whether a pointer gesture's scope is still open in this page — the
     * same read the shell's surface answers, of the gesture scope the body
     * installs for its card. `click` settles on it.
     */
    isGestureScopePending(): boolean {
      return gestureScope.isPending();
    },

    // ---- gesture drivers ----
    click(selector: string, opts?: ClickOptions): void {
      const el = queryRequired(selector);
      synthesizeClick(el, opts);
    },

    type(selector: string, text: string): void {
      const el = queryRequired(selector);
      if (
        !(el instanceof HTMLInputElement) &&
        !(el instanceof HTMLTextAreaElement)
      ) {
        throw new Error(
          `[tug] type: selector must match <input> or <textarea>: ${selector}`,
        );
      }
      synthesizeType(el, text);
    },

    focusElement(selector: string): void {
      const el = queryRequired(selector);
      // Direct `.focus()` — fallback
      // for paths where synthesized pointerdown cannot drive
      // browser-default focus. Matches [D09] fidelity limits.
      el.focus();
    },

    enableDeckTrace(flag: boolean): void {
      deckTrace.enable(flag);
      // Persist so the flag survives an in-process `appReload()`:
      // `attachTugTestSurface` re-applies it on the reloaded page's
      // boot. Without this, recording silently stops after a reload
      // and trace-gated assertions (e.g. `awaitEngineReady`) time out.
      writeDeckTraceEnabled(flag);
    },

    // ---- introspection (SURFACE_VERSION 1.1.0) ----

    getElementText(selector: string): string {
      const el = queryRequired(selector);
      // Form controls don't meaningfully have `.textContent` — return
      // their `.value` so tests can write a uniform assertion against
      // whatever kind of element a selector happens to resolve to.
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement
      ) {
        return el.value;
      }
      return el.textContent ?? "";
    },

    getElementValue(selector: string): string {
      const el = queryRequired(selector);
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      ) {
        return el.value;
      }
      throw new Error(
        `[tug] getElementValue: selector must match <input>/<textarea>/<select>: ${selector}`,
      );
    },

    getElementAttribute(selector: string, name: string): string | null {
      const el = queryRequired(selector);
      return el.getAttribute(name);
    },

    getElementBounds(selector: string): ElementBounds {
      const el = queryRequired(selector);
      const r = el.getBoundingClientRect();
      // Flatten the live DOMRect (whose `toJSON` is non-standard
      // across browsers) into a plain POD for stable JSON transport.
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    },

    getElementState(selector: string): ElementStateSnapshot {
      const el = queryRequired(selector);
      const rect = el.getBoundingClientRect();
      // Layout-visibility probe: non-zero layout box AND attached to
      // the render tree (`offsetParent` is null for `display:none`
      // descendants; `<body>` is a special case that has no
      // offsetParent yet is still visible).
      const hasSize = rect.width > 0 && rect.height > 0;
      const attached = el.offsetParent !== null || el === document.body;
      const visible = hasSize && attached;
      // `disabled` / `readOnly` / `checked` exist on
      // HTMLInputElement/Textarea/Select/Button — branch via
      // instanceof so we return stable false rather than reading
      // undefined on non-form elements.
      const disabled =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLButtonElement ||
        el instanceof HTMLSelectElement
          ? el.disabled
          : false;
      const readOnly =
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.readOnly
          : false;
      const checked =
        el instanceof HTMLInputElement &&
        (el.type === "checkbox" || el.type === "radio")
          ? el.checked
          : false;
      return {
        tagName: el.tagName,
        disabled,
        readOnly,
        checked,
        visible,
        isFocused: document.activeElement === el,
      };
    },

    getActiveElement(): ActiveElementInfo | null {
      const active = document.activeElement;
      if (
        active === null ||
        active === document.body ||
        !(active instanceof HTMLElement)
      ) {
        return null;
      }
      const cardEl = active.closest("[data-card-id]");
      const cardId =
        cardEl instanceof HTMLElement
          ? cardEl.getAttribute("data-card-id")
          : null;
      const componentStatePreservationKey = active.getAttribute("data-tug-state-key");
      const id = active.id !== "" ? active.id : null;
      // Best-effort selector: id is stable when present; otherwise
      // scope by cardId and tag. We don't promise it re-resolves.
      const selector =
        id !== null
          ? `#${CSS.escape(id)}`
          : cardId !== null
          ? `[data-card-id="${CSS.escape(cardId)}"] ${active.tagName.toLowerCase()}`
          : active.tagName.toLowerCase();
      return {
        tagName: active.tagName,
        id,
        cardId,
        componentStatePreservationKey,
        selector,
      };
    },

    // ---- EM-card observation (SURFACE_VERSION 1.2.0) ----

    getEmCardState(cardId: string): EmCardState | null {
      // Force a save so the bag reflects current engine state
      // rather than a stale snapshot from the last debounced /
      // visibilitychange flush. `invokeSaveCallback` no-ops if no
      // save callback is registered for the cardId, so this is
      // safe even when the card has no engine.
      deck.invokeSaveCallback(cardId, "manual");
      const bag = deck.getCardState(cardId);
      if (bag === undefined || bag.content === undefined) return null;

      // Look up the card's componentId for the `engine` tag.
      // `getSnapshot()` reads the same `cards[]` array reactive
      // consumers see, so a card that was just removed is a
      // miss — return null in that race rather than synthesizing
      // a partial state.
      const snapshot = deck.getSnapshot();
      const card = snapshot.cards.find((c) => c.id === cardId);
      if (card === undefined) return null;

      // EM persistence comes in two production shapes plus a
      // historical migration target:
      //
      //   - Raw `TugTextEditingState`: `{ text, atoms, selection }`.
      //     A standalone editor with its own
      //     `useCardStatePreservation` returns this directly.
      //
      //   - PromptEntry wrapper (current):
      //     `{ route, draft: TugTextEditingState | null }`.
      //     This is what `PromptEntry` (and every card hosting it
      //     — `gallery-prompt-entry`, session-card) returns. Reach into
      //     `draft` to get the engine state.
      //
      //   - PromptEntry legacy wrapper:
      //     `{ currentRoute, perRoute: { [route]: TugTextEditingState } }`.
      //     The pre-Step-15 shape, still readable for back-compat so
      //     a snapshot saved on an older build round-trips through a
      //     newer test-surface read. The production path migrates
      //     these forward via `coerceRestorePayload`.
      //
      // Detection is shape-based rather than componentId-based so a
      // future EM factory that adopts any shape works automatically.
      const content = bag.content as Record<string, unknown>;
      let engineState: Record<string, unknown> = content;
      if (
        typeof content.route === "string" &&
        "draft" in content
      ) {
        // New simplified wrapper — `{ route, draft }`.
        if (typeof content.draft === "object" && content.draft !== null) {
          engineState = content.draft as Record<string, unknown>;
        } else {
          engineState = {};
        }
      } else if (
        typeof content.currentRoute === "string" &&
        typeof content.perRoute === "object" &&
        content.perRoute !== null
      ) {
        // Legacy wrapper — `{ currentRoute, perRoute }`.
        const perRoute = content.perRoute as Record<string, unknown>;
        const route = content.currentRoute as string;
        const inner = perRoute[route];
        if (typeof inner === "object" && inner !== null) {
          engineState = inner as Record<string, unknown>;
        }
      }
      const text = typeof engineState.text === "string" ? engineState.text : "";
      const selection =
        "selection" in engineState ? engineState.selection : null;

      return {
        kind: "em",
        engine: card.componentId,
        text,
        engineSelection: selection,
        streamState: "idle",
        lastTurnSeq: 0,
      };
    },

    isEngineReady(cardId: string): boolean {
      // Walk the trace ring in reverse — the most-recent
      // `engine-ready` for `cardId` is what the test cares about
      // (older entries from a different mount cycle are
      // irrelevant once a new engine for the same id has reported
      // ready).
      const events = deckTrace.dump();
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i];
        if (e.kind === "engine-ready" && e.cardId === cardId) return true;
      }
      return false;
    },

    getCaretState(cardId: string): CaretState | null {
      const cardRoot = deck.peekCardHostRoot(cardId);
      if (cardRoot === null) return null;

      // Variant 1: active element is a keyed form-control inside
      // the card. Return its selection shape directly.
      const input = activeFormControlIn(cardRoot);
      if (input !== null) {
        return {
          kind: "input",
          selectionStart: input.selectionStart ?? 0,
          selectionEnd: input.selectionEnd ?? 0,
          selectionDirection: readSelectionDirection(input),
          value: input.value,
        };
      }

      // Variant 2: the card has a published DOM Range in
      // `selectionGuard`. Serialize it with paths rooted at the
      // card's registered host element. `nodeToPath` returns
      // `null` if the range's nodes are no longer inside the host
      // subtree — treat that as "no caret state available" rather
      // than synthesizing a bogus snapshot.
      const range = selectionGuard.getCardRange(cardId);
      if (range === undefined) return null;
      const anchorPath = nodeToPath(cardRoot, range.startContainer);
      const focusPath = nodeToPath(cardRoot, range.endContainer);
      if (anchorPath === null || focusPath === null) return null;
      return {
        kind: "range",
        anchorPath,
        anchorOffset: range.startOffset,
        focusPath,
        focusOffset: range.endOffset,
        text: range.toString(),
      };
    },

    getFormControlValue(cardId: string, componentStatePreservationKey: string): string | null {
      const cardRoot = deck.peekCardHostRoot(cardId);
      if (cardRoot === null) return null;
      // `CSS.escape` is important: componentStatePreservationKeys are authored
      // strings and can technically contain characters that would
      // otherwise be interpreted as selector syntax.
      const selector = `[data-tug-state-key="${CSS.escape(componentStatePreservationKey)}"]`;
      const el = cardRoot.querySelector(selector);
      if (el === null) return null;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement
      ) {
        return el.value;
      }
      return null;
    },

    getSelection(cardId?: string): SelectionSnapshot | null {
      if (cardId !== undefined) {
        // Card-scoped: mirrors getCaretState(cardId)'s form-control
        // variant and augments with a contentEditable fallback.
        const cardRoot = deck.peekCardHostRoot(cardId);
        if (cardRoot === null) return null;
        const input = activeFormControlIn(cardRoot);
        if (input !== null) {
          return {
            kind: "input",
            selectionStart: input.selectionStart ?? 0,
            selectionEnd: input.selectionEnd ?? 0,
            selectionDirection: readSelectionDirection(input),
            value: input.value,
            cardId,
          };
        }
        const sel = window.getSelection();
        if (sel === null || sel.rangeCount === 0) return null;
        const range = sel.getRangeAt(0);
        if (!cardRoot.contains(range.startContainer)) return null;
        return {
          kind: "range",
          text: range.toString(),
          isCollapsed: range.collapsed,
          cardId,
        };
      }

      // Page-wide: prefer the focused form control when possible.
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement
      ) {
        const cardEl = active.closest("[data-card-id]");
        const containingCardId =
          cardEl instanceof HTMLElement
            ? cardEl.getAttribute("data-card-id")
            : null;
        return {
          kind: "input",
          selectionStart: active.selectionStart ?? 0,
          selectionEnd: active.selectionEnd ?? 0,
          selectionDirection: readSelectionDirection(active),
          value: active.value,
          cardId: containingCardId,
        };
      }
      const sel = window.getSelection();
      if (sel === null || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      let containingCardId: string | null = null;
      const startNode = range.startContainer;
      // Selection anchors inside text nodes; walk up to the nearest
      // element to query `closest("[data-card-id]")`.
      const elStart =
        startNode.nodeType === Node.ELEMENT_NODE
          ? (startNode as Element)
          : startNode.parentElement;
      if (elStart !== null) {
        const cardEl = elStart.closest("[data-card-id]");
        if (cardEl instanceof HTMLElement) {
          containingCardId = cardEl.getAttribute("data-card-id");
        }
      }
      return {
        kind: "range",
        text: range.toString(),
        isCollapsed: range.collapsed,
        cardId: containingCardId,
      };
    },

    getComputedStyleValue(selector: string, property: string): string {
      const el = queryRequired(selector);
      return window.getComputedStyle(el).getPropertyValue(property);
    },

    registerSelectionBoundary(cardId: string, selector: string): void {
      const el = queryRequired(selector);
      selectionGuard.registerBoundary(cardId, el);
    },

    unregisterSelectionBoundary(cardId: string): void {
      selectionGuard.unregisterBoundary(cardId);
    },

    assertHostRootRegistered(cardId: string): boolean {
      return deck.peekCardHostRoot(cardId) !== null;
    },

    // ---- trace access: this page's own ring ----
    getDeckTrace(opts?: { since?: number }): readonly DeckTraceEvent[] {
      if (opts?.since !== undefined) return deckTrace.since(opts.since);
      return deckTrace.dump();
    },

    markDeckTrace(): number {
      return deckTrace.mark();
    },

    clearDeckTrace(): void {
      deckTrace.clear();
    },

    raiseBulletin(message: string, tone: "default" | "success" | "danger" | "caution" = "default"): void {
      bulletin(message, { tone, sticky: true });
    },

    // ---- list-view probes, answered by the page holding the scroller: a
    // transcript in a body is reached through its body's surface, and the
    // lab flag the list reads is this page's module instance.
    setTranscriptEvictionDisabled(disabled: boolean): void {
      labFlags.setTranscriptEvictionDisabled(disabled);
    },

    getScrollDisplacementCount(selector: string): number {
      const probe = listViewProbeForScroller(queryRequired(selector));
      if (probe === null) {
        throw new Error(
          `getScrollDisplacementCount: ${selector} is not a list-view scroller`,
        );
      }
      return probe.displacementCount();
    },

    forceCommitClamp(selector: string): void {
      const probe = listViewProbeForScroller(queryRequired(selector));
      if (probe === null) {
        throw new Error(
          `forceCommitClamp: ${selector} is not a list-view scroller`,
        );
      }
      probe.forceCommitClamp();
    },

    setReplaySilenceDeadlineMs(ms: number): void {
      // A realm global the reducer reads at schedule time, in every realm the
      // reducer runs in (the page and the ingest worker each read their own),
      // so the harness sets it on each page and the worker inherits the page's
      // at spawn. Gated to test mode in the reducer.
      (globalThis as { __tugReplaySilenceDeadlineMs?: number }).__tugReplaySilenceDeadlineMs =
        Number.isFinite(ms) && ms > 0 ? ms : undefined;
    },

    startListReveal(selector: string, index: number): void {
      const probe = listViewProbeForScroller(queryRequired(selector));
      if (probe === null) {
        throw new Error(
          `startListReveal: ${selector} is not a list-view scroller`,
        );
      }
      void probe.revealRow(index).then((outcome) => {
        listRevealOutcomes.push(outcome);
      });
    },

    takeListRevealOutcome(): string | null {
      return listRevealOutcomes.shift() ?? null;
    },

    setTranscriptFollowBottom(selector: string, engaged: boolean): void {
      const ss = smartScrollForElement(queryRequired(selector));
      if (ss === null) {
        throw new Error(
          `setTranscriptFollowBottom: ${selector} has no SmartScroll`,
        );
      }
      if (engaged) ss.engage("test-surface");
      else ss.disengage("test-surface");
    },

    getListConservation(selector: string): {
      events: unknown[];
      audit: unknown;
      ring: unknown[];
      floor: { height: number; inset: number };
    } {
      const probe = listViewProbeForScroller(queryRequired(selector));
      if (probe === null) {
        throw new Error(
          `getListConservation: ${selector} is not a list-view scroller`,
        );
      }
      return {
        events: probe.conservationEvents(),
        audit: probe.auditLedger(),
        ring: probe.geometryRing(),
        floor: probe.extentFloor(),
      };
    },

    // ---- this page's wire: a body rides a connection of its own, so a
    // close or an ingest fault is asked of the page whose wire it is.
    connectionClose(): boolean {
      const connection = getConnection();
      if (!connection) return false;
      connection._forceCloseForTest();
      return true;
    },

    ingestHostFail(): boolean {
      const connection = getConnection();
      if (!connection) return false;
      connection._failIngestHostForTest();
      return true;
    },

    sessionSettled(cardId: string): boolean {
      return cardServicesStore.getServices(cardId)?.codeSessionStore.isSettled() ?? true;
    },

    restoreSettled(cardId: string): boolean {
      const snapshot = cardServicesStore.getServices(cardId)?.codeSessionStore.getSnapshot() ?? null;
      if (snapshot === null) return false;
      return readRestoreHold(snapshot, sessionRestoreRegistry.resuming(cardId)) === null;
    },

    driveSession(cardId: string, action: SessionDriveAction): void {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(
          `driveSession: card "${cardId}" has no bound session — ` +
            `call bindSession("${cardId}") first`,
        );
      }
      const store = services.codeSessionStore;
      switch (action.op) {
        case "send":
          store.send(action.text, action.atoms ?? [], { suppress: action.suppress === true });
          return;
        case "ingestFrame":
          store._ingestFrameForTest(action.feedId, action.decoded);
          return;
        case "interrupt":
          store.interrupt();
          return;
        case "promptElsewhere":
          store._promptElsewhereForTest(action.text);
          return;
        case "transportClose":
          store._simulateTransportForTest("close");
          return;
        case "transportReconnect":
          store._simulateTransportForTest("reconnect");
          return;
        case "transportSettled":
          store.notifyTransportSettled();
          return;
        case "loadPrevious":
          store.loadPrevious(action.amount);
          return;
        case "shellExchange": {
          const startedAtMs = action.startedAtMs ?? Date.now();
          store.ingestShellExchange({
            phase: "complete",
            exchangeId: action.exchangeId,
            command: action.command,
            output: action.output,
            exitCode: action.exitCode ?? 0,
            cwd: action.cwd,
            cwdAfter: null,
            startedAtMs,
            settledAtMs: startedAtMs,
          });
          return;
        }
        case "arcNote":
          // The live arc-note path ([P12]): the reducer seats the sentence
          // inside the open turn when one is streaming, or as its own quiet
          // ink row when none is — which seat is exactly what a test drives
          // this to observe.
          store.ingestArcNote({
            exchangeId: action.exchangeId,
            command: action.command,
            text: action.text,
            cwd: action.cwd,
            timestamp: action.timestamp ?? Date.now(),
          });
          return;
        case "restoreShellExchanges":
          // The restore path ([P07]), driven with the ledger rows themselves
          // so the anchor and the clock reach the reducer exactly as the
          // server's answer delivers them.
          applyRestoredShellExchanges(store, action.rows);
          return;
        default: {
          const exhaustive: never = action;
          throw new Error(
            `driveSession: unknown action ${JSON.stringify(exhaustive)}`,
          );
        }
      }
    },


    // ---- Per-card session reads and drives, answered by the page the card
    // lives in: these read `cardServicesStore`, which is per page, so a body
    // holding a bound Session card answers them for its own card and the
    // shell answers for a card it still hosts.

    rowParsesByIdentity(): { byIdentity: Record<string, number>; liveTurnKeys: string[] } {
      const liveTurnKeys: string[] = [];
      cardServicesStore.forEachCodeSessionStore((store) => {
        const turnKey = store.getSnapshot().activeTurn?.turnKey;
        if (turnKey !== undefined) liveTurnKeys.push(turnKey);
      });
      return { byIdentity: snapshotParsesByIdentity(), liveTurnKeys };
    },

    turnFacts(cardId: string) {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(`turnFacts: card "${cardId}" has no bound session`);
      }
      const snap = services.codeSessionStore.getSnapshot();
      return {
        phase: snap.phase,
        canInterrupt: snap.canInterrupt === true,
        catchingUp: snap.catchingUp,
        activeTurnKey: snap.activeTurn?.turnKey ?? null,
        queuedTurnKeys: snap.queuedSends.map((q) => q.turnKey),
      };
    },

    compactionRunFacts(cardId: string) {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(`compactionRunFacts: card "${cardId}" has no bound session`);
      }
      const snap = services.codeSessionStore.getSnapshot();
      const openerOf = (messages: ReadonlyArray<{ kind: string }>): string | null => {
        const m = messages.find((x) => x.kind === "user_message") as { text?: string } | undefined;
        return m?.text ?? null;
      };
      const run = compactionProgressStore.getFor(cardId);
      return {
        run: run === null ? null : { turnKey: run.turnKey, afterMsgId: run.afterMsgId, outcome: run.outcome },
        phase: snap.phase,
        catchingUp: snap.catchingUp,
        active: snap.activeTurn === null ? null : { turnKey: snap.activeTurn.turnKey, opener: openerOf(snap.activeTurn.messages) },
        turns: snap.transcript.map((t) => ({
          msgId: t.msgId,
          opener: openerOf(t.messages),
          compacted: t.compacted === true,
          end: t.turnEndReason,
        })),
      };
    },

    /**
     * Ink-restore truth for one card, read from the **stores** rather than
     * the DOM ([P07]).
     *
     * A transcript is windowed and its rows are virtualized, so counting
     * `[data-slot=...]` elements answers "what is painted", not "what was
     * restored" — and those two diverging silently is precisely how a
     * ledgered `/commit` receipt went missing three times without a red test.
     * `shellTurns` counts ink turns in the committed transcript; `restore` is
     * the store's own census of the last answer.
     */
    inkRestoreFacts(cardId: string): {
      shellTurns: number;
      commands: string[];
      restore: {
        ledgerTotal: number;
        applied: number;
        complete: boolean;
        answered: boolean;
      };
      order: Array<{
        origin: string;
        command: string | null;
        anchorMsgId: string | null;
        msgId: string;
        createdAt: number;
        endedAt: number;
      }>;
    } {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(`inkRestoreFacts: card "${cardId}" has no bound session`);
      }
      const transcript = services.codeSessionStore.getSnapshot().transcript;
      const commandOf = (t: (typeof transcript)[number]): string | null => {
        const msg = t.messages[0] as { command?: unknown } | undefined;
        return typeof msg?.command === "string" ? msg.command : null;
      };
      const turns = transcript.filter((t) => t.origin === "shell");
      return {
        shellTurns: turns.length,
        commands: turns.map((t) => commandOf(t) ?? ""),
        restore: services.shellSessionStore.getSnapshot().restore,
        order: transcript.map((t) => ({
          origin: t.origin,
          command: commandOf(t),
          anchorMsgId: t.anchorMsgId ?? null,
          msgId: t.msgId,
          createdAt: t.messages[0]?.createdAt ?? t.endedAt,
          endedAt: t.endedAt,
        })),
      };
    },

    /**
     * Re-ask the shell ledger for this card's ink rows — the same refresh a
     * "load previous" page or the load bar's Retry performs.
     *
     * A landing's receipt exists twice: the live row the initiating deck
     * painted, and the ledger row a restore replays. Only a refresh brings the
     * second one into a transcript that already holds the first, so this is
     * the one gesture that can prove they are one turn rather than two.
     */
    refreshInkRestore(cardId: string): void {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(`refreshInkRestore: card "${cardId}" has no bound session`);
      }
      services.shellSessionStore.refreshRestore();
    },

    lastSentUserMessage(cardId: string): string | null {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(
          `lastSentUserMessage: card "${cardId}" has no bound session`,
        );
      }
      const msg = services.codeSessionStore._lastSentUserMessageForTest();
      return msg === null || msg === undefined ? null : JSON.stringify(msg);
    },

    cycleCitationStatus(id: string): string {
      return cycleCitationStore.getAnswer(id).status;
    },

    ingestSessionMetadata(cardId: string, payload: unknown): void {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(
          `ingestSessionMetadata: card "${cardId}" has no bound session — ` +
            `call bindSession("${cardId}") first`,
        );
      }
      services.sessionMetadataStore._ingestForTest(payload);
    },

    getSessionPerf(cardId: string): {
      replay: ReplayIngestPerf | null;
      lastReplay: ReplayIngestPerf | null;
      liveTurn: LiveTurnPerf | null;
      lastLiveTurn: LiveTurnPerf | null;
      rowParse: RowParseCountersSnapshot;
      annotate: AnnotateCountersSnapshot;
    } {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) {
        throw new Error(
          `getSessionPerf: card "${cardId}" has no bound session — ` +
            `call bindSession("${cardId}") first`,
        );
      }
      return {
        ...services.codeSessionStore._getPerfForDevPanel(),
        rowParse: snapshotRowParseCounters(),
        annotate: annotateCounters(),
      };
    },

    // ---- tugbank, this page's cache ----
    /**
     * Set a tugbank value in this page's client cache, as a DEFAULTS frame
     * arriving would — in-process, no tugcast, no disk. Local to the page:
     * the shell's cache and a body's are separate, so a card's value is set
     * in the card's page.
     */
    setTugbankValue(domain: string, key: string, value: TaggedValue): void {
      const client = getTugbankClient();
      if (client === null) {
        if (process.env.NODE_ENV !== "production") {
          console.warn(
            `[test-surface] setTugbankValue(${domain}/${key}): no tugbank client installed`,
          );
        }
        return;
      }
      client.setLocalValue(domain, key, value);
    },

    /**
     * Drop a tugbank key, as a `DELETE` arriving from another process would.
     * The counterpart to {@link setTugbankValue}, for the domains where a
     * key's *absence* is the meaningful state — a keymap override reset is a
     * deletion, and a test that could only write values could never drive it.
     */
    deleteTugbankValue(domain: string, key: string): void {
      const client = getTugbankClient();
      if (client === null) {
        if (process.env.NODE_ENV !== "production") {
          console.warn(
            `[test-surface] deleteTugbankValue(${domain}/${key}): no tugbank client installed`,
          );
        }
        return;
      }
      client.deleteLocalValue(domain, key);
    },

    /** Read one tugbank value from this page's client cache, or `null` when unset. */
    getTugbankValue(domain: string, key: string): TaggedValue | null {
      const client = getTugbankClient();
      if (client === null) return null;
      return client.get(domain, key) ?? null;
    },

    getCardStateBag(cardId: string): CardStateBag | null {
      const bag = deck.getCardState(cardId);
      return bag === undefined ? null : bag;
    },
  };
}

export function createTugTestSurface(deck: DeckManager): TugTestSurface {
  // --- reset axis effects ([D01]: each axis idempotent) ---
  const resetDeckAxis = (): void => {
    // Seed with an empty DeckState. Goes through the same atomic
    // replace path as a real seed so component registries for
    // departing cards get discarded, subscribers notify once, and
    // the snapshot transitions cleanly for useSyncExternalStore.
    deck.seedDeckState({ state: makeEmptyDeckState() });
  };

  const resetSelectionGuardAxis = (): void => {
    selectionGuard.reset();
  };

  const resetOrchestratorAxis = (): void => {
    // Component State Preservation Protocol registries are owned by
    // the deck-manager (see `componentStatePreservationRegistries`).
    // They have no public
    // "clear" API because production never wants one — the only
    // legitimate drop is when a card leaves the deck. The `deck`
    // axis's `seedDeckState({ state: empty })` already discards
    // registries for every card that departs; calling it here
    // gives the orchestrator axis the same idempotent "drop all"
    // effect. If `resetDeckAxis` already ran in this same `reset`
    // call the deck is already empty — the seed is a cheap no-op
    // then, which matches the [D01] contract that every axis is
    // safe to call when already in its reset state.
    deck.seedDeckState({ state: makeEmptyDeckState() });
  };

  const resetTraceAxis = (): void => {
    deckTrace.clear();
  };

  const resetStorageAxis = (): void => {
    // `localStorage.clear()` is synchronous and deterministic; that
    // covers every persisted value tugdeck currently writes
    // (notably `td-theme`). Scoped IndexedDB is a placeholder —
    // tugdeck has no durable IDB today (see MEMORY: IndexedDB is
    // unwanted infra), but wire the shape now so a future IDB
    // consumer lands its cleanup here without widening the surface.
    try {
      localStorage.clear();
    } catch {
      /* storage unavailable (e.g. private mode); nothing to clear. */
    }
  };

  return {
    version: SURFACE_VERSION,
    ...createViewSurfaceMethods(deck),

    // ---- state seeding ----
    seedDeckState(args: SeedDeckStateArgs): void {
      deck.seedDeckState({
        state: args.state,
        cardStates: cardStatesRecordToMap(args.cardStates),
        focusCardId: args.focusCardId,
      });
    },

    // ---- granular reset ----
    reset(opts: ResetOptions): void {
      // Order matters: trace last so any earlier axis' subscriber
      // side-effects remain visible to a test that inspects the
      // trace during reset debugging. Storage first so a later
      // axis that reads storage (none today, but keeps the order
      // future-proof) sees the cleared state.
      if (opts.storage === true) resetStorageAxis();
      if (opts.deck === true) resetDeckAxis();
      if (opts.selectionGuard === true) resetSelectionGuardAxis();
      if (opts.orchestrator === true) resetOrchestratorAxis();
      if (opts.trace === true) resetTraceAxis();
    },

    isGestureScopePending(): boolean {
      return gestureScope.isPending();
    },

    holdMotion(capMs: number): number {
      const handle = nextTestMotionHold;
      // A hold closes a new gate epoch; with motion off it is a no-op and the
      // epoch does not move.
      const before = gestureScope.motionGate();
      const release = gestureScope.holdMotion(capMs, () => {
        testMotionHolds.delete(handle);
      });
      if (gestureScope.motionGate() === before) return 0;
      nextTestMotionHold += 1;
      testMotionHolds.set(handle, release);
      return handle;
    },

    releaseMotion(handle: number): boolean {
      const release = testMotionHolds.get(handle);
      if (release === undefined) return false;
      testMotionHolds.delete(handle);
      release();
      return true;
    },

    deliverHeldUnderGate(): number {
      const parked = getConnection()?.deliverHeldWire() ?? 0;
      return parked + gestureScope.deliverHeld();
    },

    // ---- state reads ----
    getPaneRecord(paneId: string) {
      const pane = deck.getSnapshot().panes.find((p) => p.id === paneId);
      if (pane === undefined) return null;
      return {
        position: { ...pane.position },
        size: { ...pane.size },
        slot: pane.slot ?? null,
        widthPreset: pane.widthPreset ?? null,
        folded: pane.folded === true,
      };
    },

    getCardTypes() {
      return Array.from(getAllRegistrations().values(), (registration) => ({
        componentId: registration.componentId,
        family: registration.family ?? "standard",
        layoutRole: registration.layoutRole ?? DEFAULT_LAYOUT_ROLE,
        ownsFoldedForm: registration.ownsFoldedForm === true,
      }));
    },

    getActiveCardId(): string | null {
      // "Active card" in the surface's vocabulary is the composite
      // first-responder: the card the user perceives as active.
      // `getFirstResponderCardId` is the deck-manager's name for
      // exactly that bit.
      return deck.getFirstResponderCardId();
    },

    setFirstResponder(responderId: string): void {
      // Sanctioned `makeFirstResponder`, test-only. Lets a test pin the
      // chain first responder to a node in one pane while the keyboard
      // caret stays in another — the DOM-focus/chain divergence that
      // pointerdown/focusin promotion cannot produce. `makeFirstResponder`
      // no-ops with a dev-warn for an unregistered id.
      getResponderChainManager()?.makeFirstResponder(responderId);
    },

    getFocusedCardId(): string | null {
      return deck.getFocusedCardId();
    },

    assertHostRootRegistered(cardId: string): boolean {
      // A body card's root is in its own page, which answers for it there;
      // the shell answers "is it up" from the body's state, which it holds.
      // A card mid-hand-off may still hold a root here (a Session card's
      // picker); once the shell has handed it off, the body's state decides.
      // A card handed off while not shown has no page until it is, by
      // design: it is as up as it will be until something shows it.
      if (isDeferredBody(cardId)) return true;
      const state = bodyCardsStore.stateOf(cardId);
      if (state !== null) return state === "ready" || state === "painted";
      return deck.peekCardHostRoot(cardId) !== null;
    },

    getFocusInvariantReport() {
      return getFocusManager()?.focusInvariantReport() ?? null;
    },

    reprojectFocus(): void {
      getFocusManager()?.reproject();
    },

    // `kbfManual` and `kbfEngaged` are every page's (`pageStoreSurfaceMethods`).

    currentGesture() {
      const g = currentGesture();
      if (g === null) return null;
      // `promotion.to` is an Element — flattened to its kind so the record
      // survives the harness's JSON round trip.
      return {
        gestureId: g.gestureId,
        button: g.button,
        site: g.site,
        paneId: g.paneId,
        cardId: g.cardId,
        activation: g.activation,
        promotion: g.promotion.kind,
        placement: g.placement,
        preventMousedownDefault: g.preventMousedownDefault,
        reasons: g.reasons,
      };
    },

    ...pageStoreSurfaceMethods(),

    dictionaryLookupProbe(): DictionaryLookupProbe | null {
      const selection = window.getSelection();
      if (selection === null || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      if (text.trim() === "") return null;
      const request = dictionaryLookupFor(range, text);
      if (request === null) return null;
      const rects = Array.from(range.getClientRects());
      const rect =
        rects.find((r) => r.width > 0 || r.height > 0) ??
        range.getBoundingClientRect();
      return {
        request,
        rect: {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        },
      };
    },

    async measureFaceAdvance(
      selector: string,
      text: string,
    ): Promise<number | null> {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement)) return null;
      await whenFaceLoaded(el, text);
      return textMeasurer(el)?.(text) ?? null;
    },

    ...overviewSurfaceMethods(),

    copySessionAtom(sessionId: string): boolean {
      return writeSessionAtomToClipboard(resolveSessionIdentity(sessionId));
    },

    async readClipboardAtoms(): Promise<{
      text: string;
      atoms: Array<{ type: string; label: string; value: string }>;
    } | null> {
      const { atoms } = await readClipboardViaNative();
      if (atoms === "") return null;
      const sidecar = parseClipboardSidecar(atoms);
      if (sidecar === null) return null;
      return {
        text: sidecar.text,
        atoms: sidecar.atoms.map((a) => ({
          type: a.segment.type,
          label: a.segment.label,
          value: a.segment.value,
        })),
      };
    },

    async readClipboardFacts(needles: string[]): Promise<ClipboardFacts> {
      const { text, html } = await readClipboardViaNative();
      return {
        textLength: text.length,
        htmlLength: html.length,
        htmlStyled: html.includes('style="'),
        textHas: needles.map((n) => text.includes(n)),
        htmlHas: needles.map((n) => html.includes(n)),
      };
    },

    ingestSpike(): Promise<IngestSpikeReport> {
      return new Promise((resolve) => {
        const worker = new Worker(
          new URL("@/lib/workers/ingest-worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = (event: MessageEvent<IngestSpikeResponse>): void => {
          worker.terminate();
          const r = event.data;
          if (!r.ok) {
            resolve({ ok: false, stage: r.stage, error: r.error, hasRaf: r.hasRaf });
            return;
          }
          const bytes = r.firstFrameBytes;
          resolve({
            ok: true,
            handshake: r.handshake,
            firstFrameBytes: bytes.byteLength,
            firstFeedId: bytes.byteLength > 0 ? new Uint8Array(bytes)[0]! : null,
            hasRaf: r.hasRaf,
          });
        };
        worker.onerror = (event: ErrorEvent): void => {
          worker.terminate();
          resolve({ ok: false, stage: "load", error: event.message || "the Worker failed to load", hasRaf: null });
        };
        const request: IngestSpikeRequest = {
          kind: "spike",
          wsUrl: `ws://${window.location.host}/ws`,
          feeds: [FeedId.DEFAULTS, FeedId.FILETREE, FeedId.GIT_HEAD],
        };
        worker.postMessage(request);
      });
    },

    // ---- Reload primitives (SURFACE_VERSION 1.4.0) ----

    appReload(): void {
      // Same dispatch the `Maker > Reload` menu fires (see
      // `action-dispatch.ts` `registerAction("reload", ...)`).
      // Routing through `dispatchAction` rather than calling
      // `prepareForReload` + `location.reload()` directly keeps the
      // dedup guard (`reloadPending`) and any future reload-side
      // bookkeeping in one place. [L23]
      dispatchAction({ action: "reload" });
    },

    getReadyGen(): number {
      return readReadyGen();
    },

    bindSession(
      cardId: string,
      options?: {
        tugSessionId?: string;
        lineId?: string;
        workspaceKey?: string;
        projectDir?: string;
        sessionMode?: CardSessionMode;
      },
    ): void {
      const tugSessionId = options?.tugSessionId ?? `test-session-${cardId}`;
      // A card with no line named is a line of one, keyed by its own segment —
      // the same fallback the identity stores take ([P12]).
      const lineId = options?.lineId ?? tugSessionId;
      const binding = {
        tugSessionId,
        lineId,
        workspaceKey: options?.workspaceKey ?? `test-workspace-${cardId}`,
        projectDir: options?.projectDir ?? "/tmp/test-project",
        sessionMode: options?.sessionMode ?? "new",
      };
      // With bodies, a bind is the decision a spawn would be: the card's body
      // takes the binding into its own stores. The shell keeps it too, as it
      // would on hearing a real spawn's broadcast.
      markHarnessSession(tugSessionId);
      handOffToBody(cardId, () => ({ kind: "bind", ...binding }));
      sessionLineStore.seat(tugSessionId, lineId);
      cardSessionBindingStore.setBinding(cardId, binding);
    },

    publishCardBindings(bindings: CardBinding[]): void {
      publishListCardBindingsOk({ bindings });
    },

    spawnSessionResume(
      cardId: string,
      opts: { tugSessionId: string; projectDir: string },
    ): void {
      const connection = getConnection();
      if (connection === null) {
        throw new Error(
          "spawnSessionResume: shared connection unavailable — the app must " +
            "be connected before a real spawn_session can be driven",
        );
      }
      // A card that becomes a body resumes there, as `fireRestore` hands it
      // off; with body views off this is false and nothing changes.
      if (
        handOffToBody(cardId, () => ({
          kind: "resume",
          tugSessionId: opts.tugSessionId,
          projectDir: opts.projectDir,
          reason: "restore-open",
        }))
      ) {
        return;
      }
      // The genuine production CONTROL frame. tugcast acks with
      // `spawn_session_ok` (which populates the binding) and spawns a real
      // tugcode `--resume` that replays the on-disk JSONL through the
      // fan-out. No synthetic binding, no injected frame.
      sendSpawnSession(
        connection,
        cardId,
        opts.tugSessionId,
        opts.projectDir,
        "resume",
        "restore-open",
      );
    },

    spawnSessionNew(
      cardId: string,
      opts: { tugSessionId: string; projectDir: string },
    ): void {
      const connection = getConnection();
      if (connection === null) {
        throw new Error(
          "spawnSessionNew: shared connection unavailable — the app must " +
            "be connected before a real spawn_session can be driven",
        );
      }
      // A fresh spawn births a line, and tugcast refuses a `new` spawn that
      // names none — so the line and its tag are provisioned exactly as the
      // picker's New provisions them.
      fireNewSpawn(cardId, opts.tugSessionId, opts.projectDir, connection, "restore-open");
    },

    closeSession(cardId: string, tugSessionId: string): void {
      const connection = getConnection();
      if (connection === null) {
        throw new Error("closeSession: shared connection unavailable — the app must be connected to close a session");
      }
      sendCloseSessionKeepingBinding(connection, cardId, tugSessionId);
    },

    bodyDelays(delays): void {
      // The dormant delay rides both clocks: the host's, which declares a
      // hidden body dormant, and the page's own, which agrees with it.
      if (delays.dormantAfterMs !== undefined) {
        harnessBodyDelays.set({ ...harnessBodyDelays.getSnapshot(), dormantAfterMs: delays.dormantAfterMs });
        hostBodyDelays.dormantAfterMs = delays.dormantAfterMs;
      }
      if (delays.pageDormantAfterMs !== undefined) {
        harnessBodyDelays.set({ ...harnessBodyDelays.getSnapshot(), dormantAfterMs: delays.pageDormantAfterMs });
      }
      if (delays.shownPaintDelayMs !== undefined) {
        harnessBodyDelays.set({ ...harnessBodyDelays.getSnapshot(), shownPaintDelayMs: delays.shownPaintDelayMs ?? {} });
      }
      if (delays.catchUpDelayMs !== undefined) {
        harnessBodyDelays.set({ ...harnessBodyDelays.getSnapshot(), catchUpDelayMs: delays.catchUpDelayMs ?? {} });
      }
      if (delays.readyDeadlineMs !== undefined) hostBodyDelays.readyDeadlineMs = delays.readyDeadlineMs;
      if (delays.parkPaintAfterMs !== undefined) hostBodyDelays.parkPaintAfterMs = delays.parkPaintAfterMs;
      if (delays.contentPaintDelayMs !== undefined) hostBodyDelays.contentPaintDelayMs = delays.contentPaintDelayMs;
      if (
        delays.dormantAfterMs !== undefined ||
        delays.parkPaintAfterMs !== undefined ||
        delays.readyDeadlineMs !== undefined ||
        delays.contentPaintDelayMs !== undefined
      ) {
        postToHost(bodyDelaysToHost, { ...hostBodyDelays });
      }
    },

    closeAsks(cardId: string): boolean | null {
      return getCardCloseGuard(cardId)?.needsDecision() ?? null;
    },

    holdMakeAhead(on: boolean): void {
      holdMakeAhead(on);
    },

    holdSpaceFollow(on: boolean): void {
      holdSpaceFollow(on);
    },

    cardPhase(cardId: string): string {
      return cardPhaseNow(cardId);
    },

    keptCards(cardIds: string[] | null): void {
      setKeptOverride(cardIds);
    },

    unkeptCards(cardIds: string[] | "all" | null): void {
      setUnkeptOverride(cardIds);
    },

    chooseSpaceTheme(spaceId: string, theme: string): void {
      deck.chooseSpaceTheme(spaceId, theme);
    },

    /**
     * What a card's binding says about its **line of work** ([P01]), read from
     * the stores rather than the DOM.
     *
     * The invariant every session-lines test asks about: a card that has lived
     * through several claude ids has one `lineId`, and the callsign, the name
     * and the citation resolve through it. `tugSessionId` beside it is
     * whichever segment is seated right now — the one a resume opened — so the
     * pair is what says "one conversation, this transcript".
     *
     * "Seated right now" is a live reading, not the address the card was bound
     * at: a rotation mints a fresh segment on the same line and the ledger
     * seats the line on it, so after one the two ids differ and only the seat
     * follows the work ([P01]).
     *
     * Throws when the card has no binding, which is a real failure rather than
     * an empty answer: a test asking this has already waited for the bind.
     */
    cardLineFacts(cardId: string): {
      tugSessionId: string;
      lineId: string;
      tag: string | null;
      name: string | null;
      title: string;
      citation: string;
      projectDir: string;
    } {
      const binding = cardSessionBindingStore.getBinding(cardId);
      if (binding === undefined) {
        throw new Error(`cardLineFacts: card "${cardId}" has no bound session`);
      }
      const seated = cardSeatedSegment(cardId) ?? binding.tugSessionId;
      const identity = resolveSessionIdentity(seated);
      // The server's line rather than the ack's seed: a resume of a row the
      // ledger had not yet birthed a line for acks none, so the binding holds
      // a line of one, and every push since has named the real one.
      const lineId = cardLine(cardId) ?? binding.lineId;
      return {
        tugSessionId: seated,
        lineId,
        tag: identity.tag,
        name: sessionNameStore.getName(lineId),
        title: sessionDisplayTitle(identity),
        citation: sessionCitation(identity),
        // The directory the card's binding runs in — what a directory change
        // moves.
        projectDir: binding.projectDir,
      };
    },

    ingestRateLimit(info: RateLimitInfo): void {
      deck.getRateLimitStore()._ingestForTest(info);
    },

    ...autoResumeSurfaceMethods(),

    ingestUsage(payload: unknown): void {
      deck.getUsageStore()._ingestForTest(payload);
    },

    getHasFocus(): boolean {
      return deck.getSnapshot().hasFocus;
    },

    closePane(paneId: string): void {
      deck.handlePaneClosed(paneId);
    },

    activateCard(cardId: string): void {
      // The full raise, not just the first-responder flip:
      // `transferFocusForActivation` commits `store.activateCard` (which
      // reorders the panes array — the z-raise) inside `flushSync`, the
      // same path a real activation click takes through
      // `pane-focus-controller`. `DeckManager.activateCard` alone would
      // flip the responder and leave the pane buried.
      const store = getShellDeck();
      if (store === null) return;
      raiseCard(store, cardId);
    },

    armCutDetector(): void {
      cutDetector.arm();
    },

    disarmCutDetector(): void {
      cutDetector.disarm();
    },

    armSettleFrameProbe(): void {
      clearMarks();
      settleFrameProbe.arm();
    },

    disarmSettleFrameProbe(): void {
      settleFrameProbe.disarm();
    },

    takeSettleFrameReading(): SettleFrameReading {
      return settleFrameProbe.take();
    },

    forceSettleStall(ms: number): void {
      settleFrameProbe.forceStall(ms);
    },

    tearDownSettle(): void {
      tearDownSettleForTest();
    },

    probeStripCommit(
      slot: number,
      offset: number,
      landing: "cross" | "cut",
    ): void {
      const store = getShellDeck();
      if (store === null) return;
      if (landing === "cut") {
        // The per-frame half, exactly as `applyScroll` writes it. Without this
        // the `"cut"` would be a lie and the frames really would jump — the
        // claim under test is that the settle believes a commit that is
        // telling the truth.
        const el = document.querySelector<HTMLElement>(
          "[data-deck-canvas-background]",
        );
        if (el === null) return;
        writeCanvasSlotProperty(
          el,
          slot,
          slotOffsetProperty(slot),
          `${Math.round(offset)}px`,
        );
      }
      store.setSlotOffset(slot, offset, landing);
    },

    probeBatchGesture(
      shape: "single" | "nested" | "throws" | "empty",
    ): { notifies: number; threw: boolean } {
      const store = getShellDeck();
      if (store === null) return { notifies: -1, threw: false };
      const paneId = store.getSnapshot().panes[0]?.id;
      if (paneId === undefined) return { notifies: -1, threw: false };
      // Bullseye is the right mutation to probe with: it notifies, it
      // persists nothing, and toggling it twice is the identity — so the
      // probe can count notifications without leaving a mark on the deck.
      const mutate = (): void => store.toggleBullseye(paneId);

      let notifies = 0;
      const count = (): void => {
        notifies += 1;
      };
      const unsubscribe = store.subscribeSync?.(count, "test-surface") ?? store.subscribe(count);
      let threw = false;
      try {
        switch (shape) {
          case "single":
            store.batchGesture(() => {
              mutate();
              mutate();
            });
            break;
          case "nested":
            store.batchGesture(() => {
              mutate();
              store.batchGesture(() => {
                mutate();
              });
            });
            break;
          case "throws":
            try {
              store.batchGesture(() => {
                mutate();
                mutate();
                throw new Error("probe");
              });
            } catch {
              threw = true;
            }
            break;
          case "empty":
            store.batchGesture(() => {});
            break;
        }
      } finally {
        unsubscribe();
      }
      return { notifies, threw };
    },

    takeCutRecords(): unknown[] {
      return cutDetector.take();
    },

    setLayoutSelection(cardIds: readonly string[]): void {
      if (cardIds.length === 0) {
        cardsSelectionStore.clear();
        return;
      }
      cardsSelectionStore.pickOnly(cardIds[0]);
      for (const cardId of cardIds.slice(1)) cardsSelectionStore.toggle(cardId);
    },

    getLayoutSelection(): readonly string[] {
      return cardsSelectionStore.getSnapshot().ids;
    },
  };
}

// ---------------------------------------------------------------------------
// Ready-generation helpers (SURFACE_VERSION 1.4.0)
// ---------------------------------------------------------------------------

/**
 * Read the current ready-gen counter from `sessionStorage`. Returns
 * `0` when the slot is missing or unparseable. Defensive parsing
 * because `sessionStorage` values are user-controllable in principle —
 * the harness never writes garbage, but a malformed value should
 * round-trip as a fresh start rather than a thrown exception that
 * tears down the whole test surface.
 */
function readReadyGen(): number {
  if (typeof sessionStorage === "undefined") return 0;
  const raw = sessionStorage.getItem(READY_GEN_STORAGE_KEY);
  if (raw === null) return 0;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Increment the ready-gen counter and write it back. Called by
 * {@link attachTugTestSurface} on every page boot — including the
 * one after a `location.reload()`. The bun harness's
 * `app.appReload()` reads the counter pre-reload and polls until it
 * advances post-reload to confirm the new page is online.
 *
 * Silent no-op when `sessionStorage` is unavailable (non-browser
 * environments running tests against this module).
 */
function bumpReadyGen(): void {
  if (typeof sessionStorage === "undefined") return;
  const next = readReadyGen() + 1;
  sessionStorage.setItem(READY_GEN_STORAGE_KEY, String(next));
}

/**
 * Read the persisted deck-trace enable flag. Returns `false` when
 * the slot is missing, unparseable, or `sessionStorage` is
 * unavailable — a fresh page starts with recording off.
 */
function readDeckTraceEnabled(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return sessionStorage.getItem(DECK_TRACE_ENABLED_STORAGE_KEY) === "1";
}

/**
 * Persist the deck-trace enable flag so it survives a
 * `location.reload()` (via `app.appReload()`). Silent no-op when
 * `sessionStorage` is unavailable.
 */
function writeDeckTraceEnabled(flag: boolean): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(DECK_TRACE_ENABLED_STORAGE_KEY, flag ? "1" : "0");
}

// ---------------------------------------------------------------------------
// `window.__tug` binding — DEV + __tugTestMode only
// ---------------------------------------------------------------------------

/**
 * Global `window.__tug` handle, typed via `declare global` so the
 * attach below reads as a plain assignment rather than routing
 * through `Record<string, unknown>`.
 */
declare global {
  interface Window {
    /**
     * In-app test harness surface. Attached ONLY when
     * `import.meta.env.DEV && window.__tugTestMode === true` at
     * {@link attachTugTestSurface} time. Release builds never
     * populate it because the attach branch is tree-shaken; DEV
     * builds that aren't in test mode leave it `undefined` so
     * app code that accidentally reads `window.__tug` in prod
     * never sees a surface it shouldn't be using.
     */
    __tug?: TugTestSurface | BodyTestSurface;
  }
}

/**
 * Install `window.__tug` from `main.tsx`, gated by BOTH the
 * DEV build flag and the `__tugTestMode` boot flag.
 *
 * The double guard is deliberate ([D03]):
 *
 *   - `import.meta.env.DEV` lets Vite tree-shake the entire branch
 *     (including `createTugTestSurface` and its transitive imports)
 *     out of release bundles.
 *   - `window.__tugTestMode === true` is set by the Swift host's
 *     DEBUG-only `WKUserScript` at `atDocumentStart` ([D08]), so
 *     even dev builds loaded in a normal (non-harness) browser
 *     never install the surface.
 *
 * The attach is idempotent: calling it a second time overwrites the
 * previous `window.__tug` with a surface bound to the newly-supplied
 * deck. In practice the app calls it exactly once per page
 * load from `main.tsx`; the idempotence exists for hot-reload
 * scenarios where the DeckManager instance changes mid-session.
 */
export function attachTugTestSurface(deck: DeckManager): void {
  // Gate on `window.__tugTestMode` only. Production users never have this
  // global set (it is injected by a DEBUG-only `WKUserScript` in Tug.app —
  // see `tugapp/Sources/TestHarness/TestHarnessUserScript.swift`), so the
  // attach is a no-op in production. Dropping the `import.meta.env.DEV`
  // half of the previous gate lets the in-app harness drive a prod-built
  // `dist/` (no Vite) — the launch path that runs `vite build` once and
  // serves static files is ~700ms faster than the dev-server path.
  if (typeof window !== "undefined" && window.__tugTestMode === true) {
    window.__tug = createTugTestSurface(deck);
    // Advance the ready-gen counter so the bun harness's
    // `app.appReload()` can detect post-reload re-attach by
    // polling for a strictly greater value than the pre-reload
    // read. The counter persists across `location.reload()` via
    // `sessionStorage` (per-tab/origin, not cleared by reload),
    // so the new page increments past the old.
    bumpReadyGen();
    // Re-apply the deck-trace enable flag across an in-process
    // `appReload()`. A test enables the trace once; the reload
    // resets the module-level `enabled` flag, so without this the
    // reloaded page records nothing and trace-gated waits
    // (`awaitEngineReady`, `getDeckTrace` assertions) hang.
    if (readDeckTraceEnabled()) {
      deckTrace.enable(true);
    }
  }
}

/**
 * The auto-resume store's test hooks, on whichever page draws the offer: the
 * shell's, and a body's, where a session card actually renders — each page
 * holds its own store.
 */
function autoResumeSurfaceMethods() {
  return {
    ingestAutoResume(payload: Record<string, unknown>): void {
      autoResumeStore.ingest(payload);
    },

    captureAutoResumePresses(): void {
      autoResumePressLog.length = 0;
      autoResumeStore._setSinkForTest(() => ({
        sendControlFrame: (action, payload) => {
          autoResumePressLog.push(`${action} ${String(payload.tug_session_id)}`);
        },
      }));
    },

    autoResumePresses(): string[] {
      return [...autoResumePressLog];
    },
  };
}

/** A body page's `window.__tug`: the view methods over its one card. */
export type BodyTestSurface = { version: typeof SURFACE_VERSION } & ReturnType<
  typeof createViewSurfaceMethods
> &
  LookoutSurfaceMethods;

/**
 * The Lookout store's verbs, on a body's surface: the page holding the
 * Lookout card holds its store. `ingestLookout` hands it one `LOOKOUT` frame's
 * JSON as tugcast would; `lookoutSnapshot` reads back what it holds.
 */
export interface LookoutSurfaceMethods {
  ingestLookout(payload: unknown): void;
  lookoutSnapshot(): unknown;
}

/**
 * Install a body page's `window.__tug` — the same gate as
 * {@link attachTugTestSurface}, over the body's card deck instead of the shell's.
 */
/**
 * The Overview store's verbs: deliver a feed frame or a tail page as the
 * wire would, and read the posts it holds. On the shell's surface and on a
 * body's, since the store is whichever page's holds the Overview.
 */
function overviewSurfaceMethods() {
  return {
    publishOverviewPost(payloadJson: string): boolean {
      if (getOverviewStore() === null) return false;
      try {
        _ingestOverviewFrameForTest(JSON.parse(payloadJson));
      } catch {
        return false;
      }
      return true;
    },

    publishOverviewPostsPage(payloadJson: string): boolean {
      if (getOverviewStore() === null) return false;
      let body: unknown;
      try {
        body = JSON.parse(payloadJson);
      } catch {
        return false;
      }
      if (
        body === null ||
        typeof body !== "object" ||
        !Array.isArray((body as ListOverviewPostsOk).posts)
      ) {
        return false;
      }
      _ingestOverviewPageForTest(body as ListOverviewPostsOk);
      return true;
    },

    overviewPosts(): Array<{ key: string; body: string }> | null {
      const store = getOverviewStore();
      if (store === null) return null;
      return store.getSnapshot().posts.map((p) => ({ key: p.key, body: p.body }));
    },
  };
}

/**
 * The verbs over stores every page holds a copy of, each fed from that page's
 * own connection: the changeset draft store, the digest, the activity
 * meters, the session ledger's pushes, a card's session store. On the
 * shell's surface and on a body's, since a card reads the copy in its own
 * page — a frame delivered in the shell never reaches a body card.
 */
function pageStoreSurfaceMethods() {
  return {
    kbfManual(): boolean | null {
      return getFocusManager()?.kbfManual() ?? null;
    },

    kbfEngaged(): boolean | null {
      return getFocusManager()?.kbfEngaged() ?? null;
    },

    focusModeIsBase(): boolean | null {
      const manager = getFocusManager();
      return manager === null ? null : manager.currentFocusMode() === BASE_FOCUS_MODE;
    },

    getLayoutCursor(): string | null {
      return getLayoutCursorCard();
    },

    bodyDormancy(): { shown: boolean; since: number; dormant: boolean } {
      const { shown, since, dormant } = bodyVisibilityStore.getSnapshot();
      return { shown, since, dormant };
    },

    arcPressPending(arc: string, verb: ArcTransportVerb): boolean {
      return arcPressStore.isPending(arc, verb);
    },

    publishDraftFrame(payloadJson: string): boolean {
      try {
        _ingestDraftFrameForTest(JSON.parse(payloadJson));
      } catch {
        return false;
      }
      return true;
    },

    publishDigestFrame(payloadJson: string): boolean {
      if (getDigestStore() === null) return false;
      try {
        _ingestDigestFrameForTest(JSON.parse(payloadJson));
      } catch {
        return false;
      }
      return true;
    },

    recordActivity(session: string, channel: string, units: number): boolean {
      const store = getSessionActivityStore();
      if (store === null) return false;
      if (!(channel in ACTIVITY_DESCRIPTORS)) return false;
      // `Date.now()`, deliberately, and NOT `performance.now()`: the meters bin
      // on ABSOLUTE wall-clock indices, and this has to stamp the same clock
      // the live frame handler stamps or the units land in a bin the series
      // never reaches — the recording would silently do nothing.
      store.record(session, channel as ActivityChannel, units, Date.now());
      return true;
    },

    sparklineInstrumentState(selector: string): SparklineInstrumentState | null {
      const container = document.querySelector(selector);
      if (container === null) return null;
      return peekSparklineHost(container)?.state() ?? null;
    },

    publishSessionUpdated(payloadJson: string): boolean {
      let body: unknown;
      try {
        body = JSON.parse(payloadJson);
      } catch {
        return false;
      }
      if (typeof body !== "object" || body === null) return false;
      dispatchAction({
        ...(body as Record<string, unknown>),
        action: "session_updated",
      });
      return true;
    },

    seedSessionRow(sessionId: string, fieldsJson: string): boolean {
      let fields: unknown;
      try {
        fields = JSON.parse(fieldsJson);
      } catch {
        return false;
      }
      if (typeof fields !== "object" || fields === null || Array.isArray(fields)) return false;
      const store = getSessionLedgerStore();
      if (store === null) return false;
      store.seedRow(sessionId, fields as Partial<SessionRow>);
      return true;
    },

    sessionRowFacts(sessionId: string): { turnActive: boolean | null; lastUsedAt: number; state: string } | null {
      const row = getSessionLedgerStore()?.findRow(sessionId) ?? null;
      if (row === null) return null;
      return { turnActive: typeof row.turn_active === "boolean" ? row.turn_active : null, lastUsedAt: row.last_used_at, state: row.state };
    },

    userMessageTexts(cardId: string): string[] | null {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const snap = services.codeSessionStore.getSnapshot();
      const turns = snap.activeTurn === null ? snap.transcript : [...snap.transcript, snap.activeTurn];
      const texts: string[] = [];
      for (const turn of turns) {
        for (const m of turn.messages) if (m.kind === "user_message") texts.push(m.text);
      }
      return texts;
    },

    async renderedRows(cardId: string): Promise<RenderedRowFacts[] | null> {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const store = services.codeSessionStore;
      const doc = store.streamingDocument;
      const rows: (RenderedRowFacts & { el: HTMLElement })[] = [];
      for (const turn of store.getSnapshot().transcript) {
        for (const m of turn.messages) {
          if (m.kind !== "assistant_text") continue;
          const base = `turn.${turn.turnKey}.message.${m.messageKey}`;
          const written = doc.get(`${base}.text`);
          const text = typeof written === "string" ? written : m.text;
          const state = doc.get(`${base}.rendered`);
          const el = document.createElement("div");
          renderIncremental(el, text);
          rows.push({
            turnKey: turn.turnKey,
            messageKey: m.messageKey,
            text,
            rendered:
              state === undefined ? "absent" : state === null ? "null" : isRenderedPending(state) ? "pending" : "record",
            streaming: isRenderedRecord(state) ? state.streaming : null,
            current: isRenderedRecord(state) ? state.current : null,
            recordHtml: isRenderedRecord(state)
              ? state.message.blocks.map((b) => state.message.html[b.hash] ?? "")
              : null,
            pageHashes: [],
            pageText: "",
            el,
          });
        }
      }
      // Math typesets asynchronously, in the live row and here alike.
      await new Promise((resolve) => setTimeout(resolve, 300));
      return rows.map(({ el, ...row }) => ({
        ...row,
        pageHashes: Array.from(el.children).map((c) => c.getAttribute("data-content-hash") ?? ""),
        pageText: el.textContent ?? "",
      }));
    },

    async shareRender(
      cardId: string,
      format: "pdf" | "png",
      toolMode: ShareToolMode,
      title?: string,
    ): Promise<ShareRenderOutcome | null> {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const snapshot = services.codeSessionStore.getSnapshot();
      const selected = new Set(selectableEntryKeys(snapshot.transcript));
      const slice = buildShareSlice(snapshot.transcript, selected, toolMode);
      const header = shareHeader({
        identity: resolveSessionIdentity(services.tugSessionId, { projectDir: services.projectDir }),
        transcript: snapshot.transcript,
        selected,
        snapshot,
      });
      const doc = buildShareRenderDocument({
        theme: getOnScreenTheme(),
        header: title === undefined ? header : { ...header, title },
        toolMode,
        modelName: services.sessionMetadataStore.getSnapshot().model,
        slice,
        turnNumbers: shareTurnNumbers(slice, snapshot.transcript, snapshot),
        turnTokens: shareTurnTokens(slice, snapshot.transcript, snapshot),
        offerRuns: shareOfferRuns(slice, services.shellSessionStore.offers.runs()),
        charts: captureChartShareState(),
      });
      return shareRender(format, JSON.stringify(doc));
    },

    shareRenderFigure(format: "pdf" | "png", source: string, layers: ChartLayers = "any"): Promise<ShareRenderOutcome> {
      const doc = buildShareFigureDocument({ theme: getOnScreenTheme(), source, layers });
      return shareRender(format, JSON.stringify(doc));
    },

    shareState(cardId: string): ShareStateFacts | null {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const store = services.shareTurnsStore;
      const s = store.getSnapshot();
      const a = s.lastArtifact;
      return {
        active: s.active,
        selected: s.selected.size,
        format: s.format,
        rendering: s.rendering,
        held: store.holdsCurrent(),
        lastArtifact:
          a === null
            ? null
            : { format: a.format, path: a.path, htmlLength: a.html.length, markdownLength: a.markdown.length },
      };
    },

    shareMark(cardId: string, indexes: number[]): number | null {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const store = services.shareTurnsStore;
      if (!store.getSnapshot().active) return null;
      const keys = selectableEntryKeys(services.codeSessionStore.getSnapshot().transcript);
      for (const index of indexes) {
        const key = keys[index];
        if (key !== undefined && !store.isSelected(key)) store.toggle(key);
      }
      return store.getSnapshot().selected.size;
    },

    async sharePick(cardId: string): Promise<ShareDoneResult | null> {
      const services = cardServicesStore.getServices(cardId);
      if (services === null) return null;
      const store = services.shareTurnsStore;
      const artifact = store.getSnapshot().lastArtifact;
      const button = document.querySelector('[data-testid="session-share-go"]');
      if (!store.holdsCurrent() || artifact === null || button === null) return null;
      const rect = button.getBoundingClientRect();
      return sharePick(
        {
          format: artifact.format,
          text: artifact.format === "markdown" ? artifact.markdown : "",
          path: artifact.path,
        },
        { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
      );
    },
  };
}

/**
 * The view surface for a page that holds no card: the overlay's
 * (`overlay/overlay-main.ts`). Its gestures and reads drive the page's own
 * document, and every card read finds nothing, because there is none here.
 */
export function attachOverlayTestSurface(): void {
  attachBodyTestSurface({
    invokeSaveCallback: () => {},
    getCardState: () => undefined,
    getSnapshot: makeEmptyDeckState,
    peekCardHostRoot: () => null,
  });
}

export function attachBodyTestSurface(deck: ViewSurfaceStore, stores: { usageStore?: UsageStore } = {}): void {
  if (typeof window === "undefined" || window.__tugTestMode !== true) return;
  // The Overview's store is the page's own: a body holding the Overview is
  // fed and read here, as the shell's document was. So is the usage store: a
  // `/usage` sheet rises in the card's page and reads the store there. And
  // so are the draft store, the ledger's pushes and the card's session store.
  window.__tug = {
    version: SURFACE_VERSION,
    ...createViewSurfaceMethods(deck),
    ...overviewSurfaceMethods(),
    ...pageStoreSurfaceMethods(),
    ...autoResumeSurfaceMethods(),
    ingestUsage(payload: unknown): void {
      if (stores.usageStore === undefined) throw new Error("ingestUsage: this page holds no usage store");
      stores.usageStore._ingestForTest(payload);
    },
    // The Lookout card reads the page's own store: a test hands it a
    // snapshot frame as tugcast would, and reads back what it holds.
    ingestLookout(payload: unknown): void {
      getLookoutStore().applyFrame(payload);
    },
    lookoutSnapshot(): unknown {
      return getLookoutStore().getSnapshot();
    },
  };
  // A body records its trace from boot under the harness. The enable a test
  // sends lands in the shell's page, and its flag lives in the shell's
  // session storage, which a body — its own browsing context — never sees;
  // the trace-gated reads a test asks of a card (`isEngineReady`, the save
  // callbacks) are recorded here, where the card is.
  deckTrace.enable(true);
}
