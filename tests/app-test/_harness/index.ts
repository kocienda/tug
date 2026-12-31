/**
 * index.ts — In-app test harness entry point.
 *
 * Exports `launchTugApp` (spawn + connect + handshake) and the `App`
 * class (thin wrappers over the RPC client's `call`). The surface
 * grows over time; this module tracks the current RPC + evalJS facade.
 *
 * Boot sequence (Swift test harness / Tug.app):
 *   1. Generate `TUGAPP_TEST_SOCKET=$TMPDIR/tugapp-test-<uuid>.sock`.
 *   2. Spawn Tug.app via `Bun.spawn` with that env var set.
 *   3. Retry `Bun.connect({ unix: <path> })` on `ECONNREFUSED` until
 *      `connectTimeoutMs` elapses.
 *   4. Issue the `version` RPC; throw `VersionSkewError` on major
 *      mismatch.
 *   5. Return an `App` handle with `evalJS` / `waitForCondition` /
 *      `close` ready for test use.
 *
 * Cleanup: `app.close()` sends SIGTERM, waits up to 5s for exit, then
 * SIGKILL. The socket file is unlinked on close; `process.on("exit")`
 * installs a last-resort synchronous unlink so crashed runs do not
 * leak socket files.
 */

import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  type WriteStream,
} from "node:fs";
import { dirname, join, resolve as pathResolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  AccessibilityPermissionMissingError,
  AppCrashedError,
  TimeoutError,
  VersionSkewError,
} from "./errors";
import { bodyEvidenceCause, selectorProbe, selectorsQueried, shellTimeoutCause, type BodyEvidence } from "./timeout-cause";
import { shortToken, tmuxSocketLabel } from "./fnv1a";
import { unionReachMaps, type ReachMap } from "./reach-map";
import { type BeepReport, recordBeeps } from "./beep-report";
import { onTestRunEnd } from "./test-cleanup";
import { launchBankPath, seedDiagnostics } from "./diagnostics-seed";
import { seedTranscriptView } from "./transcript-view";
import { RpcClient, WAIT_CEILING_MS, type RpcTransport } from "./rpc";
import { scopeToCard } from "./scope-to-card";
import {
  PID_FOCUS_SETTLE_TIMEOUT_MS,
  QUIESCE_DRAIN_DEADLINE_MS,
  QUIESCE_TEARDOWN_DEADLINE_MS,
  STATE_SETTLE_MS,
} from "./tolerances";
import type {
  AccessibilityStatus,
  EvalJsOptions,
  LaunchTugAppOptions,
  LedgerSeedSpec,
  KeyboardTypeName,
  MenuItemSnapshot,
  MenuItemState,
  WindowState,
  SessionTapProbe,
  MenuItemPerformed,
  MemoryPressureLevel,
  NativeModifier,
  NativeMouseButton,
  NativeScrollStep,
  ScreenRect,
  ViewportPoint,
  WaitForConditionOptions,
} from "./types";
import * as client from "./client";
import type {
  ActiveElementInfo,
  CaretState,
  ClickOptions,
  DeckTraceEvent,
  ElementBounds,
  ElementStateSnapshot,
  HarnessCaller,
  InputSourceList,
  MenuKeyFire,
  NativeClickOptions,
  NativeDragOptions,
  NativeFileDragOptions,
  NativeFileDragResult,
  NativeScrollOptions,
  ResetOptions,
  SeedDeckStateArgs,
  SelectionSnapshot,
} from "./client";

// Re-export the client-side helpers and matcher for test authors.
// Tests import `{ launchTugApp, toContainOrderedSubset }` from
// `@/_harness` and use `app.<method>` for everything else.
export {
  toContainOrderedSubset,
  registerSubsetMatcher,
  type ExpectedEntry,
  type MatcherResult,
} from "./matchers";
export { enforcedTimeout, TIMEOUT_SCALE, WAIT_CEILING_MS } from "./rpc";
export type {
  ActiveElementInfo,
  AppLifecycleOptions,
  BodyViewSnapshot,
  CaretState,
  ClickOptions,
  ClientMethodNames,
  DeckTraceEvent,
  ElementBounds,
  ElementStateSnapshot,
  EmCardState,
  HarnessCaller,
  NativeClickOptions,
  NativeDragOptions,
  NativeFileDragOptions,
  NativeFileDragResult,
  NativeScrollOptions,
  TrackpadSwipeOptions,
  ResetOptions,
  SeedDeckStateArgs,
  SelectionSnapshot,
  StartTugcodeOptions,
  StartTugcodeResult,
  SessionDriveAction,
  TugcodeTranscript,
  TugcodeTranscriptTurn,
} from "./client";
export { TUGCODE_TRANSCRIPT_SCHEMA_VERSION, trackpadSwipe } from "./client";
export type {
  AccessibilityStatus,
  MenuItemState,
  WindowState,
  SessionTapProbe,
  MenuItemPerformed,
  LedgerSeedFileEvent,
  LedgerSeedSession,
  LedgerSeedSpec,
  NativeModifier,
  NativeMouseButton,
  NativeScrollStep,
  ScreenRect,
  ViewportPoint,
} from "./types";
export type { InputSourceInfo, InputSourceList, MenuKeyFire } from "./client";
export type { KeyboardTypeName } from "./types";

/**
 * The harness's compile-time expected surface version. Must match the
 * `surfaceVersion` constant in `tugapp/Sources/TestHarness/TestHarnessConnection.swift`
 * exactly (some harness tests assert exact equality, not major-only).
 *
 * `1.1.0`: adds the Phase A native-gesture and keyboard verb family
 * (`nativeClick`, `nativeDoubleClick`, `nativeRightClick`, `nativeDrag`,
 * `nativeMouseDown`, `nativeMouseUp`, `nativeKey`, `nativeType`,
 * `holdModifier`). Additive; major stays `1`. (Tugdeck `SURFACE_VERSION`
 * tracks the page-side `__tug` methods separately.)
 *
 * `1.2.0`: adds the four app-lifecycle simulation verbs
 * (`simulateAppResign`, `simulateAppBecomeActive`, `simulateAppHide`,
 * `simulateAppUnhide`). Additive; major stays `1` — these are pure RPC
 * verbs on the Swift bridge, not new `__tug` methods.
 *
 * `1.3.0`: adds `startTugcode` / `stopTugcode` (spawn/kill base).
 *
 * `1.4.0`: `startTugcode` gains optional in-memory `transcript` for stub
 * replay; Swift writes bytes to a temp file and passes
 * `--stub-transcript=<path>`. Additive; major stays `1`.
 *
 * `1.5.0`: adds the
 * `quitGracefully` verb. Schedules `NSApp.terminate(nil)` on
 * main so the full `applicationShouldTerminate` path runs —
 * including `window.tugdeck.saveState()` — before the OS exits
 * the process. Tests use this to gate cold-boot scenarios that
 * need the save side to actually reach tugbank disk.
 * Additive; major stays `1`.
 *
 * `1.6.0`: adds native-menu introspection verbs (`menuSnapshot`,
 * `menuItemState`), reporting each item's validated enabled state
 * via `NSMenuItemValidation`. Additive; major stays `1`.
 *
 * `1.7.0`: menu snapshot nodes gain `state` (raw
 * `NSControl.StateValue`, 1 = checked), captured after the
 * validation sweep so validator-refreshed radio checkmarks are
 * current. Additive; major stays `1`.
 *
 * `1.8.0`: adds the `screenshot` verb — renders the WKWebView to a
 * PNG temp file (via `WKWebView.takeSnapshot`) and returns its path.
 * Additive; major stays `1`.
 *
 * `1.9.0`: adds `stopTugcast` / `startTugcast` — one deliberate tugcast
 * outage whose window belongs to the test. The app, its window and the
 * loaded page all survive it, so what a test observes across the window is
 * the deck's own reconnect healing. Additive; major stays `1`.
 *
 * `1.10.0`: adds `setWindowContentSize` — the window's content sized to
 * the test's ask, clamped to its screen, for fixtures the default
 * 80%-of-screen window cannot hold. Additive; major stays `1`.
 *
 * `1.11.0`: adds `setPageZoom` — the page zoom for this launch alone, never
 * persisted, for a fixture whose floors need more CSS height than the
 * screen's window can give. Additive; major stays `1`.
 *
 * `1.12.0`: `setPageZoom` is View › Zoom itself — a transform on the deck
 * root sized to the window ÷ the factor, `pageZoom` held at 1.0 — and
 * resolves once the deck has painted the factor. Native gestures take
 * viewport coords unscaled at every factor. Major stays `1`.
 *
 * `1.13.0`: adds `hostFrames` — the host's display-link meter, armed for a
 * window and read back, optionally sampling a named container's presentation
 * layer — and the DEBUG `spikeBody` verb, a child page in its own WKWebView
 * beneath the deck, for the display-rate spike. Additive; major stays `1`.
 *
 * `1.14.0`: the view verbs take an optional `card` and run in that card's
 * body view (`App.body(cardId)` scopes them); adds `bodies`, the host's list
 * of body views. Additive; major stays `1`.
 *
 * `1.15.0`: adds `performMenuItem` — the real `NSMenuItem` by identifier,
 * validated as AppKit validates it at open, its action sent through
 * `NSApp.sendAction`. Additive; major stays `1`.
 *
 * `1.16.0`: adds `captureBurst` — the composited window captured every
 * `intervalMs` for `durationMs`, cropped to a content rect and written as
 * PNGs, armed and read back like `hostFrames` — so a reveal or a departure
 * is read on every frame rather than on the one frame a `captureWindow`
 * happens to land on. `bodies` rows carry `painted`. Additive; major stays
 * `1`.
 *
 * `1.17.0`: adds `nativeFileDrag` — a file dragged into the window from a
 * source window of its own through a real `NSDraggingSession`, so AppKit's
 * destination search decides where it enters. Additive; major stays `1`.
 *
 * `1.18.0`: adds `accessibilityOrder` — the web views the window's
 * accessibility tree reaches, in order, each named `shell` or by its body's
 * card. Additive; major stays `1`.
 *
 * `1.19.0`: adds `simulateMemoryPressure` — the body controller is told a
 * memory-pressure level as its dispatch source would tell it. Additive;
 * major stays `1`.
 *
 * `1.20.0`: adds `beepReport` — the no-responder beeps the test-mode tripwire
 * caught since the last read, each with its origin, verb and stack. Additive;
 * major stays `1`.
 *
 * `1.21.0`: adds `stallBodyReadies` — the host ignores the next `count`
 * bodies' readies, so a row can fail a body made mid-run. Additive; major
 * stays `1`.
 *
 * `1.22.0`: `windowState` adds the user's frontmost app and keyboard input
 * source, as read at launch and now, so a test can pin that a background
 * launch moved neither; adds `sessionTapProbe` (pid mode only), which posts a
 * Shift to the session event tap and reports whether this app received it.
 * Additive; major stays `1`.
 *
 * `1.23.0`: adds `handOvers` — the host's last hand-overs of a departing view
 * to faces it draws from the arriving cards' stand-ins, and the faces
 * standing now. Additive; major stays `1`.
 *
 * `1.24.0`: adds `bodyLayers` — every body's host layers sampled on each host
 * frame for a window, so a frame of the burst can be laid beside what the host
 * had on screen for each card. Additive; major stays `1`.
 *
 * `2.0.0`: REMOVES `stallBodyReadies`. A row fails a body by holding a real
 * page to a shortened ready deadline instead ({@link App.bodyDelays}).
 *
 * `2.1.0`: `captureBurst` adds `{op: "mark", name}`, an `outDir` on `arm`
 * under which the host writes the frames and a `reading.json`, and a 30 s
 * cap. Additive; major stays `2`.
 *
 * `2.2.0`: adds `stages` — the host's stages, each card's picture in its
 * stage, and the last cuts ({@link App.stages}). Additive; major stays `2`.
 *
 * `3.0.0`: REMOVES `handOvers` — with the stages there are no faces,
 * hand-overs, reveal sets or switch holds — and `bodyLayers` rows drop
 * `faced` and `held`; `stages` carries the park covers (`parkCovers`). A
 * removal is breaking, hence the major.
 *
 * `3.1.0`: adds the keyboard-layout verbs — `nativeKeyCode` (a key by its
 * `KeyboardEvent.code`), `setKeyboardType`, `inputSources`, and
 * `selectInputSource`, which refuses with `LabOnlyError` unless the app runs
 * with `TUG_LAB=1` ({@link App.selectInputSource}). Additive; major stays `3`.
 *
 * `3.2.0`: adds `menuKeyProbe` — while armed, a menu item's action is
 * recorded instead of performed ({@link App.armMenuKeyProbe}). Additive;
 * major stays `3`.
 *
 * `3.3.0`: `windowState` adds `isMiniaturized`; adds `miniaturizeWindow` and
 * `awaitMiniaturized` ({@link App.miniaturizeWindow}). Additive; major stays
 * `3`.
 *
 * `3.4.0`: adds `nativeScroll` — a train of real continuous scroll events
 * with their scroll and momentum phases, through the session event tap
 * ({@link App.nativeScroll}). Needs `foreground: true`. Additive; major
 * stays `3`.
 */
export const EXPECTED_SURFACE_VERSION = "3.4.0" as const;

/**
 * Directory (relative to this file) where per-test subprocess logs
 * are captured when `testName` is set. Tug.app stdout/stderr routes
 * to `tests/app-test/logs/<test>.log`.
 */
const LOGS_DIR = pathResolve(import.meta.dir, "..", "logs");

/**
 * The window content every launch starts at. The corpus's fixtures are laid
 * out against this canvas — a rail of five sidebar cards overflows it, a
 * six-up flow puts its last card across the band's edge — so it is a fixed
 * fact of the harness rather than whatever the window last was.
 *
 * It has to be pinned, not inherited: AppKit's frame autosave
 * (`setFrameAutosaveName` in `MainWindow.swift`) writes the app-test
 * identity's window frame to its defaults and re-applies it on the next
 * launch, so one test that sizes its window (`setWindowContentSize`) used to
 * hand that size to every test after it, on that machine, for good. The size
 * is still clamped to the screen, so a smaller display gets the largest
 * window it can show.
 */
const LAUNCH_CONTENT_SIZE = { width: 1659, height: 1051 } as const;

/** Dwell `STATE_SETTLE_MS` after a state transition resolves. */
async function settleAfterStateChange<T>(p: Promise<T>): Promise<T> {
  const v = await p;
  if (STATE_SETTLE_MS > 0) {
    await new Promise<void>((r) => setTimeoutNative(r, STATE_SETTLE_MS));
  }
  return v;
}

/**
 * Resolved per-run paths for a Tug.app launch.
 */
interface ResolvedLaunch {
  appPath: string;
  socketPath: string;
  connectTimeoutMs: number;
  connectPollMs: number;
  env: Record<string, string | undefined>;
  logPath: string | null;
  expectedSurfaceVersion: string;
  skipAccessibilityPreflight: boolean;
  skipInterfaceSettle: boolean;
  instanceId: string;
  /**
   * The instance's data dir, `<data root>/instances/<id>`, under the launch's
   * `TUG_DATA_DIR` when it sets one — the dir the app, tugcast and every
   * ledger restatement below resolve.
   */
  instanceDataDir: string;
  /** The `testName` the test gave `launchTugApp`, when it gave one. */
  testName: string | null;
  /**
   * True when `instanceId` was auto-minted (`<prefix>-<uuid>`) rather
   * than supplied by the caller. An auto-minted id is single-use — no
   * later launch reuses it — so teardown can reclaim its data dir
   * immediately. A caller-supplied id (cold-boot / continuity tests
   * that relaunch with the same id) must NOT have its data dir wiped
   * between launches, so those are left for `tugtool host instance prune`.
   */
  ephemeralInstanceId: boolean;
}

/** Tests read the drain deadline through the harness entry point. */
export { QUIESCE_DRAIN_DEADLINE_MS };

/**
 * Filename of the per-shutdown quiesce report Tug.app writes into its
 * instance data dir. Mirror of
 * `tugcore::quiesce::QUIESCE_REPORT_FILENAME`.
 */
export const QUIESCE_REPORT_NAME = "quiesce-report.json";

/** One forced kill the app had to fire during teardown. */
export interface QuiesceEscalation {
  target: string;
  pid: number;
  afterMs: number;
}

/** The app's report on its own shutdown. */
export interface QuiesceReport {
  at: string;
  drainDeadlineMs: number;
  /** Empty in a healthy teardown — anything here is a defect. */
  sigkills: QuiesceEscalation[];
}

/**
 * Prefix of the diagnostic sentinel `note()` writes to stdout. The
 * `app-test` recipe scans each file's captured output for these lines and
 * renders them under `Diagnostics:` in the summary. Same house pattern as
 * `TUG-FILE-RECEIPT`.
 */
export const NOTE_MARKER = "TUG-NOTE: ";

/**
 * Report a value from inside a test into the run's summary.
 *
 * A `console.log` lands in the per-file output, which is suppressed unless
 * `TUG_APPTEST_STREAM=1`. A `note()` survives into the summary — for passing
 * files as well as failing ones, which is the point: a probe's value is most
 * often read off a green run.
 *
 * `value` is JSON-serialized; a value that will not serialize is stringified.
 */
export function note(label: string, ...value: [unknown] | []): void {
  let encoded: string;
  // Label-only is a legitimate note — a probe that already formatted its
  // finding into the label has no separate value, and the summary renders it
  // without a trailing `: null`. Rest-tuple rather than an optional parameter
  // so "omitted" and "explicitly undefined" stay distinguishable here.
  if (value.length === 0) {
    encoded = JSON.stringify({ label });
  } else {
    try {
      encoded = JSON.stringify({ label, value: value[0] });
    } catch {
      encoded = JSON.stringify({ label, value: String(value[0]) });
    }
  }
  console.log(`${NOTE_MARKER}${encoded}`);
}

/**
 * A live connection to a launched Tug.app. Returned by
 * `launchTugApp`; tests interact with this object only.
 */
/**
 * One gesture's motion cost, as {@link App.motionCensus} reads it from
 * `deck-trace`. `byCaller` names each notifying method with its count, so
 * a release that notifies three times reports which three.
 *
 * The bar a drop-zone release is held to: `notifies === 1`, `arms <= 1`,
 * `retargets.snap === 0`, and `landingDisagreements === 0`.
 */
export interface MotionCensusReading {
  notifies: number;
  byCaller: Record<string, number>;
  arms: number;
  /** Arms that saw a changed signature but animated nothing. */
  armsUnarmed: number;
  /**
   * Arms whose outcome contradicts the landing of the commit that provoked
   * them ([B06]) — a `"cut"` the settle carried, or a `"cross"` it declined.
   * Zero is the bar for every gesture.
   */
  landingDisagreements: number;
  /** Notifications that reached no arm at all — the subscriber never ran. */
  notifiesUnobserved: number;
  /** Every arm in the window, by what it decided. */
  armOutcomes: {
    carried: number;
    unarmed: number;
    declined: number;
    unchanged: number;
  };
  retargets: { snap: number; matched: number };
}

/**
 * Render a census reading as one diagnostic line for `note()`.
 */
export function summarizeMotionCensus(
  label: string,
  c: MotionCensusReading,
): string {
  const callers = Object.entries(c.byCaller)
    .map(([k, n]) => `${k}×${n}`)
    .join(", ");
  return (
    `${label}: ${c.notifies} notify(s) [${callers}], ` +
    `${c.arms} settle arm(s) (${c.armsUnarmed} unarmed), ` +
    `outcomes carried=${c.armOutcomes.carried} unarmed=${c.armOutcomes.unarmed} ` +
    `declined=${c.armOutcomes.declined} unchanged=${c.armOutcomes.unchanged}, ` +
    `landing disagreements ${c.landingDisagreements}, unobserved ${c.notifiesUnobserved}, ` +
    `retargets snap=${c.retargets.snap} matched=${c.retargets.matched}`
  );
}

export class App {
  readonly version: string;
  readonly socketPath: string;
  /**
   * Absolute path to the log file capturing this subprocess's
   * stdout/stderr, or `null` when `testName` was not provided. Tests
   * print the tail of this file on failure via `app.tailLog()`.
   */
  readonly logPath: string | null;
  private readonly rpc: RpcClient;
  private readonly subprocess: { kill: (signal?: string) => void; exited: Promise<number> };
  private readonly onUnlink: () => void;
  private readonly logStream: WriteStream | null;
  private readonly detachSignals: () => void;
  /**
   * PID of the GUI Tug.app process, reported by the app over RPC at
   * launch (`getHostPid`). `0` if the app predates that verb. `close()`
   * signals this PID directly — the app is launched via `open -n -W`,
   * so `subprocess` is the `open` wrapper, not the app; killing the
   * app by PID is the only teardown that reliably makes the window go
   * away, and unlike the registry it has no registration race.
   *
   * Public because it is also the only sound way for a test to address
   * the app process itself — e.g. a `vmmap` read of UI-side compositing
   * backing. Identifying it by arrival instead races the bundle's helper
   * executables, and `pgrep` cannot see this process at all (neither by
   * argv nor by name), so both fallbacks are traps.
   */
  readonly hostPid: number;
  /** Per-instance identity this launch ran under (`TUG_INSTANCE_ID`). */
  readonly instanceId: string;
  /** This launch's resolved options — the bundle path and instance env
   *  {@link App.seedLedger} needs to address the same ledger. */
  private readonly resolvedLaunch: ResolvedLaunch;
  private closed = false;
  /** Every screenshot path handed out, pending reclamation. */
  private readonly screenshots: string[] = [];
  /** Drops this app's pending run-end reclamation. */
  private readonly disposeRunEndReclaim: () => void;

  constructor(args: {
    rpc: RpcClient;
    version: string;
    socketPath: string;
    subprocess: { kill: (signal?: string) => void; exited: Promise<number> };
    onUnlink: () => void;
    logPath: string | null;
    logStream: WriteStream | null;
    detachSignals: () => void;
    hostPid?: number;
    instanceId: string;
    resolvedLaunch: ResolvedLaunch;
  }) {
    this.rpc = args.rpc;
    this.version = args.version;
    this.socketPath = args.socketPath;
    this.subprocess = args.subprocess;
    this.onUnlink = args.onUnlink;
    this.logPath = args.logPath;
    this.logStream = args.logStream;
    this.detachSignals = args.detachSignals;
    this.hostPid = args.hostPid ?? 0;
    this.instanceId = args.instanceId;
    this.resolvedLaunch = args.resolvedLaunch;
    // A test that never reaches `close()` (a thrown assertion, a
    // timeout) still gives its screenshots back at the end of the run.
    this.disposeRunEndReclaim = onTestRunEnd(() => this.reclaimScreenshots());
  }

  /**
   * Read this instance's quiesce report — the app's own account of its
   * last shutdown, written by `ProcessManager.stop()`. Returns `null`
   * when the app has not torn down yet (no report on disk).
   *
   * The assertion worth making on it is `sigkills.length === 0`: every
   * Tug service flushes and exits inside its own budget, so a healthy
   * teardown never escalates.
   */
  /**
   * Write rows into this instance's ledger — the way an app-test reaches a
   * **session entry** in the Changes shade.
   *
   * A `sessions` row is written by exactly one path in the product,
   * `session_init` arriving from a live tugcode subprocess, and
   * `bindSession` is a client-side binding the ledger knows nothing
   * about. Without this, an app-test can compose *unattributed* changeset
   * rows but never a session entry, which left the hunk-election
   * checkboxes, the `N of M hunks` badge, and per-row Disclaim
   * unreachable — at0253 and at0332 both record it as a wall.
   *
   * Call it **after** the app is up: tugcast demotes every `live` row to
   * `closed` once at startup (a live row with no running subprocess is
   * stale), so a row seeded before launch is swept before the first
   * compose and its files surface as `orphaned` instead.
   *
   * The aggregate recomposes on git-status movement, so touch a file
   * afterwards if nothing else in the test does.
   *
   * A `file_events` row only makes a session *own* a file when the path is
   * dirty in git, the `origin` is proof-class (`exact`/`replay` — a `bash`
   * row is a bracket hint and never an owner), and `at` post-dates the
   * path's liveness cut (its last commit).
   */
  seedLedger(spec: LedgerSeedSpec): void {
    seedLedgerForLaunch(this.resolvedLaunch, spec);
  }

  quiesceReport(): QuiesceReport | null {
    const path = join(this.resolvedLaunch.instanceDataDir, QUIESCE_REPORT_NAME);
    try {
      return JSON.parse(readFileSync(path, "utf8")) as QuiesceReport;
    } catch {
      return null;
    }
  }

  /**
   * The app's own log, `tugapp.log.<UTC-date>` in the instance's `Logs/`
   * directory — every file of it, oldest first, as one string. This is
   * where `TugLog` writes, and it is not the launch's stdout capture
   * (`logPath`): the quit's lines (the Apple Event dispatch, the
   * termination verdicts, the quiesce) are here and only here. The app
   * flushes the file as it terminates, so after `quitGracefully` it is
   * complete. Empty when the app has written nothing.
   */
  tugappLog(): string {
    const dir = join(this.resolvedLaunch.instanceDataDir, "Logs");
    let names: string[];
    try {
      names = readdirSync(dir).filter((name) => name.startsWith("tugapp.log.")).sort();
    } catch {
      return "";
    }
    return names.map((name) => readFileSync(join(dir, name), "utf8")).join("");
  }

  /**
   * Evaluate a JS script in Tug.app's WKWebView and return the value.
   * Server-side hard timeout default 5000ms.
   *
   * Throws:
   * - `TimeoutError` — server-side timer fired
   * - `AppCrashedError` — transport closed mid-call
   * - generic `Error` (name preserved) — script threw inside the page
   */
  evalJS<T = unknown>(script: string, opts?: EvalJsOptions): Promise<T> {
    return this.rpc.call<T>({
      method: "evalJS",
      script,
      timeoutMs: opts?.timeoutMs,
    });
  }

  /**
   * Run `gesture` and report what it cost the deck's motion machinery:
   * how many times the store notified and which methods did it, how many
   * settle arms those notifies provoked, and how each arm that landed on
   * a running tween ended it.
   *
   * The instrument is `deck-trace`'s motion census. A gesture is meant to
   * cost one notify; a release that costs three re-runs the arrangement
   * signature three times, and an arm landing mid-tween retargets it —
   * which is what flashing and hopping are made of. Recording is opt-in,
   * so the bracket enables the ring and marks it before running.
   *
   * `settleMs` is how long to let the settle land before reading; it must
   * outlast the settle window or the census reports a gesture still in
   * flight.
   */
  async motionCensus(
    gesture: () => Promise<void>,
    settleMs = 900,
  ): Promise<MotionCensusReading> {
    const mark = await this.evalJS<number>(
      `(window.__deckTrace.enable(true), window.__deckTrace.mark())`,
    );
    await gesture();
    await new Promise<void>((r) => setTimeout(r, settleMs));
    return this.evalJS<MotionCensusReading>(
      `window.__deckTrace.census(${mark})`,
    );
  }

  /**
   * Poll a JS expression on the server until it returns truthy, then
   * return that truthy value. Default poll 16ms; default overall
   * timeout 2000ms.
   *
   * Throws `TimeoutError` on budget exceeded. Prefer this over
   * `evalJS` + `setTimeout` — `setTimeout`-based waiting is banned in
   * harness / test code ([D12]).
   *
   * A timeout whose script scopes a selector by a card the host holds as a
   * body says so in its message: the expression waited in the wrong page
   * (`timeout-cause.ts`).
   */
  async waitForCondition<T = unknown>(
    script: string,
    opts?: WaitForConditionOptions,
  ): Promise<T> {
    try {
      return await this.rpc.call<T>({
        method: "waitForCondition",
        script,
        timeoutMs: opts?.timeoutMs,
        pollMs: opts?.pollMs,
      });
    } catch (error) {
      if (!(error instanceof TimeoutError)) throw error;
      const held = await this.bodies().catch(() => []);
      const bodyIds = held.flatMap((b) => (b.cardId === null ? [] : [b.cardId]));
      // Only a body that can evaluate is asked for evidence.
      const ready = held.flatMap((b) => (b.cardId !== null && (b.state === "ready" || b.state === "bound") ? [b.cardId] : []));
      const cause = shellTimeoutCause(script, bodyIds) ?? (await this.bodyEvidence(script, ready));
      if (cause === null) throw error;
      const labelled = new TimeoutError(`${error.message} — ${cause}`, error.script, error.timeoutMs);
      // The original frames: the report locates a failure in the test file from them.
      if (error.stack !== undefined) labelled.stack = error.stack.replace(error.message, labelled.message);
      throw labelled;
    }
  }

  /**
   * After a shell timeout, what the bodies say of it (`timeout-cause.ts`,
   * `bodyEvidenceCause`): the condition evaluated in each body, and each
   * queried selector checked in the shell and in each body. Best effort — a
   * page that does not answer is a page with no evidence.
   */
  private async bodyEvidence(script: string, cardIds: readonly string[]): Promise<string | null> {
    if (cardIds.length === 0) return null;
    const selectors = selectorsQueried(script);
    const probe = selectorProbe(selectors);
    const matched = async (page: App | BodyApp): Promise<string[]> => {
      if (selectors.length === 0) return [];
      const hits = await page.evalJS<boolean[]>(probe, { timeoutMs: 1000 }).catch(() => [] as boolean[]);
      return selectors.filter((_, i) => hits[i] === true);
    };
    const shellMatches = await matched(this);
    const bodies: BodyEvidence[] = [];
    for (const cardId of cardIds) {
      const body = this.body(cardId);
      const holds = await body.evalJS<unknown>(script, { timeoutMs: 1000 }).then((v) => Boolean(v), () => false);
      bodies.push({ cardId, holds, matches: await matched(body) });
    }
    return bodyEvidenceCause(shellMatches, bodies);
  }

  /**
   * Untyped RPC call — passes `method` + `params` straight through to
   * the RPC transport. Used by `./client.ts` for the verb family that
   * doesn't round-trip JS (native gestures, AX preflight,
   * `getElementScreenBounds`). Tests should reach for the typed
   * wrappers on `App` below instead of calling this directly.
   */
  rpcCall<T = unknown>(
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> {
    // Build the request object with method + params. The RPC client
    // attaches `id` and serializes. We cast to the Request union's
    // shape here — client helpers (the only callers) have already
    // validated the method/params pair against their typed signature.
    return this.rpc.call<T>({
      method,
      ...params,
    } as unknown as Parameters<RpcClient["call"]>[0]);
  }

  // -------------------------------------------------------------------
  // Typed wrappers (`TugTestSurface` / `client.ts`)
  //
  // Every method below is a thin delegate to `./client.ts`. The
  // wrapper logic — script serialization, `window.__tug` access
  // guards — lives there so the App class stays a readable facade
  // and the wire-format is unit-testable against a mock caller.
  // -------------------------------------------------------------------

  /**
   * Dispatch a full pointerdown → mousedown → pointerup → mouseup →
   * click sequence on the element matched by `selector`. Prefer this
   * over raw DOM clicks — production handlers condition on the whole
   * full synthetic click sequence.
   *
   * Resolves once the click's gesture scope has released, so the click's
   * store-driven DOM is there to assert on.
   */
  click(selector: string, opts?: ClickOptions): Promise<void> {
    return client.click(this as HarnessCaller, selector, opts);
  }

  /**
   * Wait for no gesture scope to be pending. `click` already does; call
   * this after a pointer gesture dispatched any other way from the page.
   */
  settleGestureScope(): Promise<void> {
    return client.settleGestureScope(this as HarnessCaller);
  }

  /**
   * Type `text` into an `<input>` / `<textarea>` using the
   * native-setter pattern.
   */
  type(selector: string, text: string): Promise<void> {
    return client.type_(this as HarnessCaller, selector, text);
  }

  /**
   * Direct `.focus()` on the element matched by `selector`. Escape
   * hatch for browser paths where synthesized pointerdown cannot
   * drive default focus ([D09] fidelity limits).
   */
  focusElement(selector: string): Promise<void> {
    return client.focusElement(this as HarnessCaller, selector);
  }

  /**
   * Granular per-axis reset ([D01]). Every axis defaults to false;
   * opt in exactly what a test case needs.
   */
  reset(opts: ResetOptions): Promise<void> {
    return client.reset(this as HarnessCaller, opts);
  }

  /**
   * Replace `DeckState` atomically and optionally merge card-state
   * bags or drive cold-boot focus restore.
   */
  /**
   * Dispatch a registered control action (`window.__tug.dispatchControlAction`)
   * and settle like any other state transition — a control action typically
   * opens / focuses / rearranges a surface, and the next gesture must not
   * land while that surface is still appearing.
   */
  dispatchControlAction(
    action: string,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    const args =
      payload === undefined
        ? JSON.stringify(action)
        : `${JSON.stringify(action)}, ${JSON.stringify(payload)}`;
    return settleAfterStateChange(
      this.evalJS<void>(`window.__tug.dispatchControlAction(${args})`),
    );
  }

  seedDeckState(args: SeedDeckStateArgs): Promise<void> {
    return settleAfterStateChange(
      client.seedDeckState(this as HarnessCaller, args),
    );
  }

  /** Read the deck's current active card (first-responder). */
  getActiveCardId(): Promise<string | null> {
    return client.getActiveCardId(this as HarnessCaller);
  }

  /** Read the deck's current focused card id. */
  getFocusedCardId(): Promise<string | null> {
    return client.getFocusedCardId(this as HarnessCaller);
  }

  /**
   * The page that holds `cardId`'s DOM: its body when the host holds one for
   * it, the shell otherwise. Every verb below that names a card asks there,
   * so a test asks for a card's state the same way wherever the card lives —
   * through `App.body`, the one door to a card's DOM.
   */
  private async pageOf(cardId: string): Promise<HarnessCaller> {
    const bodies = await this.bodies();
    const body = bodies.find((b) => b.cardId === cardId);
    return body !== undefined && body.state !== "failed" ? this.body(cardId) : (this as HarnessCaller);
  }

  /** Read the caret / selection snapshot for `cardId`, in the page that holds it. */
  async getCaretState(cardId: string): Promise<CaretState | null> {
    return client.getCaretState(await this.pageOf(cardId), cardId);
  }

  /**
   * Lay `fields` over `sessionId`'s ledger row in the page that holds
   * `cardId`, now and on every later push for the session — see
   * `client.seedSessionRow`. How a stub-bound card's masthead comes to read
   * a turn count: the stub writes no engine transcript for the ledger to
   * count, so the row the supervisor pushes at a turn's end says `No turns`.
   */
  async seedSessionState(cardId: string, sessionId: string, fields: Partial<client.SeededSessionFields>): Promise<boolean> {
    return client.seedSessionRow(await this.pageOf(cardId), sessionId, fields);
  }

  /**
   * Where an element of `cardId`'s body stands in the window's content, in
   * points with a top-left origin, read through the shell's
   * `tugdeck.diag.elementRect` — the card's view as the shell last placed it
   * plus the element's rect as the body answers it. Null when the card has
   * no placed view or the selector matches nothing. One source for a
   * recording's crop.
   */
  elementRect(cardId: string, selector: string): Promise<client.ElementRect | null> {
    return client.elementRect(this as HarnessCaller, cardId, selector);
  }

  /** Read a persisted form-control's value by its persist key, in the page that holds the card. */
  async getFormControlValue(
    cardId: string,
    componentStatePreservationKey: string,
  ): Promise<string | null> {
    return client.getFormControlValue(await this.pageOf(cardId), cardId, componentStatePreservationKey);
  }

  /** `true` iff the page that holds `cardId` has registered a card-host root for it. */
  async assertHostRootRegistered(cardId: string): Promise<boolean> {
    return client.assertHostRootRegistered(await this.pageOf(cardId), cardId);
  }

  /** Pull the DeckTrace ring; `since` filters by `seq > that`. */
  getDeckTrace(opts?: { since?: number }): Promise<readonly DeckTraceEvent[]> {
    return client.getDeckTrace(this as HarnessCaller, opts);
  }

  /** Stamp the trace sequence counter; pair with `getDeckTrace({ since })`. */
  markDeckTrace(): Promise<number> {
    return client.markDeckTrace(this as HarnessCaller);
  }

  /** Drop all buffered trace events. Preserves the enable flag. */
  clearDeckTrace(): Promise<void> {
    return client.clearDeckTrace(this as HarnessCaller);
  }

  /** Toggle trace recording on / off. */
  enableDeckTrace(flag: boolean): Promise<void> {
    return client.enableDeckTrace(this as HarnessCaller, flag);
  }

  /**
   * Block until `getFocusedCardId() === cardId`. Wraps
   * `waitForCondition`; default budget 2000ms (override via `opts`).
   * Throws `TimeoutError` on budget exceeded.
   */
  expectFocusedCard(
    cardId: string,
    opts?: WaitForConditionOptions,
  ): Promise<void> {
    return client.expectFocusedCard(this as HarnessCaller, cardId, opts);
  }

  /**
   * Block until `getCaretState(cardId)` deep-equals `expected`
   * (compared via server-side `JSON.stringify`). Wraps
   * `waitForCondition`; throws `TimeoutError` on budget exceeded.
   */
  async expectCaret(
    cardId: string,
    expected: CaretState,
    opts?: WaitForConditionOptions,
  ): Promise<void> {
    return client.expectCaret(await this.pageOf(cardId), cardId, expected, opts);
  }

  // -------------------------------------------------------------------
  // Introspection (SURFACE_VERSION 1.1.0)
  // -------------------------------------------------------------------

  /** Read `textContent` (or `.value` for form controls) of `selector`. */
  getElementText(selector: string): Promise<string> {
    return client.getElementText(this as HarnessCaller, selector);
  }

  /** Read `.value` of an `<input>` / `<textarea>` / `<select>`. */
  getElementValue(selector: string): Promise<string> {
    return client.getElementValue(this as HarnessCaller, selector);
  }

  /** Read an attribute; `null` when unset. */
  getElementAttribute(
    selector: string,
    name: string,
  ): Promise<string | null> {
    return client.getElementAttribute(this as HarnessCaller, selector, name);
  }

  /** Viewport-relative bounds for `selector`. */
  getElementBounds(selector: string): Promise<ElementBounds> {
    return client.getElementBounds(this as HarnessCaller, selector);
  }

  /**
   * Screen-CG bounds for `selector` — computed Swift-side via
   * `CoordMapping`. Use when a test wants to name an exact pixel in
   * screen space (e.g. for a subsequent `nativeClick`); prefer
   * `nativeClickAtElement(selector)` when you only need "click this".
   */
  getElementScreenBounds(selector: string): Promise<ScreenRect> {
    return client.getElementScreenBounds(this as HarnessCaller, selector);
  }

  /**
   * Full recursive snapshot of the native main menu, each item carrying
   * its *validated* enabled state (the `NSMenuItemValidation` outcome
   * AppKit computes at open / key-equivalent time).
   */
  menuSnapshot(): Promise<MenuItemSnapshot[]> {
    return client.menuSnapshot(this as HarnessCaller);
  }

  /**
   * Validated state of one native menu item by its
   * `NSUserInterfaceItemIdentifier` (e.g. `"file.closeCard"`,
   * `"file.closeAllCardTabs"`). Returns `{ found: false }` when absent.
   */
  menuItemState(identifier: string): Promise<MenuItemState> {
    return client.menuItemState(this as HarnessCaller, identifier);
  }

  /**
   * What the keyboard would find in the app: whether the harness window is
   * key, whether the app is active, and the first responder's class — all
   * true of a pid-mode launch, whose app believes it is active and whose
   * window is really key with no activation — beside the user's frontmost
   * app and keyboard input source at launch and now, which a background
   * launch leaves alone.
   */
  windowState(): Promise<WindowState> {
    return client.windowState(this as HarnessCaller);
  }

  /**
   * Send the harness window to the Dock, as its yellow button does, and
   * answer whether it got there — the miniaturise animates, so the host
   * answers once AppKit says the window is minimised, or after 5 s.
   */
  miniaturizeWindow(): Promise<boolean> {
    return client.miniaturizeWindow(this as HarnessCaller);
  }

  /**
   * The window's minimised state once it equals `value`, or whatever it is
   * at `timeoutMs` — for a window something outside the test is expected
   * to restore.
   */
  awaitMiniaturized(value: boolean, timeoutMs = 5000): Promise<boolean> {
    return client.awaitMiniaturized(this as HarnessCaller, value, timeoutMs);
  }

  /**
   * Pid mode only: the host posts a Shift down/up to the *session* event tap
   * — the user's keyboard — and reports what its own event monitor saw,
   * which must be nothing: a real key window in an inactive app must not
   * pull the user's keyboard. `trusted` false means the post was dropped
   * and nothing was proven.
   */
  sessionTapProbe(): Promise<SessionTapProbe> {
    return client.sessionTapProbe(this as HarnessCaller);
  }

  /**
   * Perform one native menu item by its `NSUserInterfaceItemIdentifier`
   * (e.g. `"view.zoomIn"`), the way the menu performs it: validated, then
   * its action sent through the responder chain with `NSApp.sendAction`.
   * Returns `{ found: false }` when absent; a disabled item is found and
   * not performed. Assert the command's effect where it should land, not
   * the answer.
   */
  performMenuItem(identifier: string): Promise<MenuItemPerformed> {
    return client.performMenuItem(this as HarnessCaller, identifier);
  }

  /**
   * Capture the app's WKWebView as a PNG (written to a temp file) and
   * return its path. Uses `WKWebView.takeSnapshot` — captures rendered
   * web content directly, no Screen Recording permission.
   *
   * The harness owns the file: every shot is unlinked when the app
   * closes, and again at the end of the run. Swift wrote these and
   * nobody deleted them, which is how 121 MB of PNGs accumulated. A
   * test that wants to keep a shot must read or copy it before
   * `close()` — or the whole run can be told to keep them with
   * `TUGAPP_KEEP_SCREENSHOTS=1`, which is what to set when a logged
   * shot path is meant to be opened by a human afterwards.
   */
  async screenshot(): Promise<{ path: string }> {
    const shot = await client.screenshot(this as HarnessCaller);
    this.screenshots.push(shot.path);
    return shot;
  }

  /**
   * The window as composited, from the UI process — see
   * `client.captureWindow`. The file is reclaimed with the screenshots.
   */
  async captureWindow(): Promise<{
    path: string;
    width: number;
    height: number;
    contentWidth: number;
    contentHeight: number;
  }> {
    const shot = await client.captureWindow(this as HarnessCaller);
    this.screenshots.push(shot.path);
    return shot;
  }

  /**
   * Size the window's content, clamped to its screen — see
   * `client.setWindowContentSize`. Resolves with the size it actually took.
   */
  setWindowContentSize(size: {
    width?: number;
    height?: number;
  }): Promise<{ width: number; height: number }> {
    return client.setWindowContentSize(this as HarnessCaller, size);
  }

  /**
   * Set the page zoom for this launch, never persisted — see
   * `client.setPageZoom`. Resolves with the zoom the view took.
   */
  setPageZoom(zoom: number): Promise<number> {
    return client.setPageZoom(this as HarnessCaller, zoom);
  }

  /** The host's display-link meter — see `client.hostFrames`. */
  hostFrames(
    params: { op: "arm"; windowMs: number; layer?: string } | { op: "read" },
  ): ReturnType<typeof client.hostFrames> {
    return client.hostFrames(this as HarnessCaller, params);
  }

  /**
   * A burst of composited window captures — see `client.captureBurst`. The
   * frames a read hands out are reclaimed with the screenshots, unless the
   * burst was armed with an `outDir`: those frames are the test's to keep.
   */
  async captureBurst(
    params: Parameters<typeof client.captureBurst>[1],
  ): ReturnType<typeof client.captureBurst> {
    const reading = await client.captureBurst(this as HarnessCaller, params);
    if ("frames" in reading && reading.outDir === undefined) {
      for (const frame of reading.frames) {
        if (!this.screenshots.includes(frame.path)) this.screenshots.push(frame.path);
      }
    }
    return reading;
  }

  /** The display-rate spike's child page — see `client.spikeBody`. */
  spikeCreate(): Promise<client.SpikeCreated> {
    return client.spikeBody(this as HarnessCaller, { op: "create" });
  }

  spikeRun(params: { stallMs: number; translatePx: number }): Promise<client.SpikeReading> {
    return client.spikeBody(this as HarnessCaller, { op: "run", ...params });
  }

  spikeDestroy(): Promise<{ destroyed: true }> {
    return client.spikeBody(this as HarnessCaller, { op: "destroy" });
  }

  /**
   * Every body view the host holds — each card's, and the warm spare's with a
   * null `cardId` — with its state, frame, visibility, presented opacity and
   * URL.
   */
  bodies(): Promise<client.BodyViewSnapshot[]> {
    return client.bodies(this as HarnessCaller);
  }

  /**
   * The host's stages: which workspace's is shown, each one's cards with the
   * picture each shows — its live page, its last frame, or a skeleton — and
   * the last cuts, each with its arriving cards' pictures at the cut.
   */
  stages(): Promise<client.StagesAccount> {
    return client.stages(this as HarnessCaller);
  }

  /** The host's per-frame layer sampler — see `client.bodyLayers`. */
  bodyLayers(params: Parameters<typeof client.bodyLayers>[1]): ReturnType<typeof client.bodyLayers> {
    return client.bodyLayers(this as HarnessCaller, params);
  }

  /**
   * Tell the host a memory-pressure level as its dispatch source would; the
   * evictions it starts finish after the answer.
   */
  simulateMemoryPressure(level: MemoryPressureLevel): Promise<string> {
    return client.simulateMemoryPressure(this as HarnessCaller, level);
  }

  /**
   * Shorten, or put back, the body clocks — constants in the product —
   * through the shell's `__tug.bodyDelays`: the dormant delay every body
   * runs to, a page made later included; and the host's ready deadline. A
   * key left out keeps its last value; `null` puts the
   * constant back. A ready deadline shorter than any real page's load fails
   * every body made while it stands, at that deadline.
   * `pageDormantAfterMs` sets the pages' clock alone, after `dormantAfterMs`
   * has set both, so a test can leave the page's clock long and see the
   * host's dormant declaration arrive by itself.
   * `parkPaintAfterMs` is how long a page parked by a workspace cut keeps
   * painting before the host takes its last frame and hides it.
   * `contentPaintDelayMs` makes the named cards' pages slow: each waits that
   * long, its content quiet and its lid down, before it says it is ready and
   * paints its content.
   * `shownPaintDelayMs` makes the named cards' pages, shown again, wait that
   * long before they say `painted`; `catchUpDelayMs` holds their catch-up's
   * end open that long. Both reach every page live, made-ahead ones included.
   */
  bodyDelays(delays: {
    dormantAfterMs?: number | null;
    pageDormantAfterMs?: number | null;
    parkPaintAfterMs?: number | null;
    readyDeadlineMs?: number | null;
    contentPaintDelayMs?: Record<string, number> | null;
    shownPaintDelayMs?: Record<string, number> | null;
    catchUpDelayMs?: Record<string, number> | null;
  }): Promise<null> {
    return this.evalJS<null>(`(window.__tug.bodyDelays(${JSON.stringify(delays)}), null)`);
  }

  /**
   * Keep `cardIds` awake as though their sessions were working: the shell
   * unions them into the kept set it posts to the host (`bodyKept`), so a
   * hidden one is never put to sleep. `null` stops, and the set is the
   * sessions' own again. Through the shell's `__tug.keptCards`.
   */
  keptCards(cardIds: string[] | null): Promise<null> {
    return this.evalJS<null>(`(window.__tug.keptCards(${JSON.stringify(cardIds)}), null)`);
  }

  /**
   * Hold `cardIds` out of the kept set, every card with `"all"`, so a hidden
   * one sleeps on the dormant clock even mid-turn, as a card the shell did
   * not keep would: the way a test reads a body that sleeps through a turn
   * and catches up after it. `null` stops. Through the shell's
   * `__tug.unkeptCards`.
   */
  unkeptCards(cardIds: string[] | "all" | null): Promise<null> {
    return this.evalJS<null>(`(window.__tug.unkeptCards(${JSON.stringify(cardIds)}), null)`);
  }

  /** The window's accessibility reading order: `shell`, body card ids, then `overlay`. */
  accessibilityOrder(): Promise<string[]> {
    return client.accessibilityOrder(this as HarnessCaller);
  }

  /**
   * The same surface, run in one card's body view instead of the shell: every
   * request it sends names the card. A card with no body rejects with
   * `NoSuchBody`, except a wait, which waits for the body too. Screenshots it
   * takes are reclaimed with this app's.
   */
  body(cardId: string): BodyApp {
    return new BodyApp(this, cardId, this.screenshots);
  }

  /** Unlink every screenshot this app handed out. Idempotent. */
  private reclaimScreenshots(): void {
    const paths = this.screenshots.splice(0);
    if (process.env.TUGAPP_KEEP_SCREENSHOTS === "1") {
      for (const path of paths) console.log(`[harness] kept screenshot: ${path}`);
      return;
    }
    for (const path of paths) {
      try {
        unlinkSync(path);
      } catch {
        // already gone
      }
    }
  }

  /** Compact state bundle: tagName, disabled, readOnly, checked, visible, isFocused. */
  getElementState(selector: string): Promise<ElementStateSnapshot> {
    return client.getElementState(this as HarnessCaller, selector);
  }

  /** Describe `document.activeElement`; `null` when `body` is active. */
  getActiveElement(): Promise<ActiveElementInfo | null> {
    return client.getActiveElement(this as HarnessCaller);
  }

  /**
   * Read the current selection. With `cardId`, scoped to that card's
   * host subtree (matches `getCaretState` shape but adds
   * contentEditable ranges), in the page that holds the card. Without,
   * the shell's page.
   */
  async getSelection(cardId?: string): Promise<SelectionSnapshot | null> {
    const page = cardId === undefined ? (this as HarnessCaller) : await this.pageOf(cardId);
    return client.getSelection(page, cardId);
  }

  /** Resolved CSS value for `property` on `selector`. */
  getComputedStyleValue(
    selector: string,
    property: string,
  ): Promise<string> {
    return client.getComputedStyleValue(
      this as HarnessCaller,
      selector,
      property,
    );
  }

  /**
   * Register `selector` as a selection boundary under `cardId`.
   * Mirrors what a real card does via `useSelectionBoundary` on
   * mount. Tests that inject ad-hoc fixture overlays outside of a
   * real card need this so tugdeck's `selectionGuard.handleSelectStart`
   * doesn't preventDefault their drag-selections. It registers in the page
   * that holds the card, whose guard serves it.
   */
  async registerSelectionBoundary(
    cardId: string,
    selector: string,
  ): Promise<void> {
    return client.registerSelectionBoundary(
      await this.pageOf(cardId),
      cardId,
      selector,
    );
  }

  /** Inverse of {@link App.registerSelectionBoundary}. */
  async unregisterSelectionBoundary(cardId: string): Promise<void> {
    return client.unregisterSelectionBoundary(await this.pageOf(cardId), cardId);
  }

  // -------------------------------------------------------------------
  // EM-card observation (tugdeck SURFACE_VERSION 1.2.0)
  // -------------------------------------------------------------------

  /**
   * Read an EM card's engine state. `null` when the card is
   * unknown or is not an EM card (no `bag.content` from an
   * onSave-returning-engine-state factory). The page-side surface
   * forces a save before reading, so the returned state reflects
   * current engine content rather than a stale debounced save.
   */
  async getEmCardState(cardId: string): Promise<client.EmCardState | null> {
    return client.getEmCardState(await this.pageOf(cardId), cardId);
  }

  // -------------------------------------------------------------------
  // The settle frame probe (tugdeck SURFACE_VERSION 2.24.0)
  // -------------------------------------------------------------------

  /**
   * Start sampling the deck's settle once per animation frame. Nothing
   * samples at rest; arm immediately before the gesture and disarm once
   * it has landed.
   */
  armSettleFrameProbe(): Promise<void> {
    return client.armSettleFrameProbe(this as HarnessCaller);
  }

  /** Stop the settle frame probe and drop its sampling state. */
  disarmSettleFrameProbe(): Promise<void> {
    return client.disarmSettleFrameProbe(this as HarnessCaller);
  }

  /**
   * Classify everything the probe recorded. Read `suspended` first — an
   * occluded harness window suspends rAF, and its zeros are
   * indistinguishable from a deck that stopped dropping frames.
   */
  takeSettleFrameReading(): Promise<client.SettleFrameReading> {
    return client.takeSettleFrameReading(this as HarnessCaller);
  }

  /**
   * Plant a deliberate long task of `ms` on the probe's next sampled
   * tick — the forcing probe that proves the instrument is live.
   */
  forceSettleStall(ms: number): Promise<void> {
    return client.forceSettleStall(this as HarnessCaller, ms);
  }

  /** Synchronous probe: has `engine-ready` been recorded for `cardId`, in the page that holds it? */
  async isEngineReady(cardId: string): Promise<boolean> {
    return client.isEngineReady(await this.pageOf(cardId), cardId);
  }

  /**
   * Block until the engine for `cardId` has emitted `engine-ready`,
   * or until `timeoutMs` (default 2000ms) elapses. Throws
   * `TimeoutError` on budget exceeded. A body card is waited for in its
   * body, once the shell says the body is up; the shell answers that from
   * the body's state, under the same budget.
   */
  async awaitEngineReady(
    cardId: string,
    opts?: WaitForConditionOptions,
  ): Promise<void> {
    await this.waitForCondition<boolean>(
      `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
      opts,
    );
    return client.awaitEngineReady(await this.pageOf(cardId), cardId, opts);
  }

  /**
   * Bind a fake session for a session-card so its content factory
   * renders SessionCardBody (the editor) instead of the project-picker.
   * Production binds via `spawn_session_ok` from a live
   * tugcast/tugcode/Claude pipeline; the harness writes synthetic
   * values directly into the binding store. Use whenever a test
   * needs to interact with a session-card's editor (focus, selection,
   * typing) — the AI-facing stores stay empty, but the editor
   * mounts and accepts user-shaped gestures.
   */
  bindSession(
    cardId: string,
    options?: {
      tugSessionId?: string;
      /**
       * The line of work the card is seated on ([P01]). Defaults to
       * `tugSessionId` — a line of one, the same fallback the identity stores
       * take. Pass it when the ledger holds several segments on one line and
       * the test needs the card bound to the line they share.
       */
      lineId?: string;
      workspaceKey?: string;
      projectDir?: string;
      /**
       * `"new" | "resume"` — defaults to `"new"`. Threaded through
       * to `cardSessionBindingStore.setBinding` and onward to
       * `CodeSessionSnapshot.sessionMode`. Pass `"resume"` for tests
       * that exercise resume-path behavior (preflight banner,
       * replay-loading copy, etc.).
       */
      sessionMode?: "new" | "resume";
    },
  ): Promise<void> {
    return settleAfterStateChange(
      client.bindSession(this as HarnessCaller, cardId, options),
    );
  }

  /**
   * Fire a REAL `spawn_session(mode=resume)` over the live connection so
   * tugcast spawns a genuine tugcode `--resume` that replays the on-disk
   * JSONL through the `CODE_OUTPUT → SESSION_METADATA` fan-out into the
   * card's `SessionMetadataStore`. The only verb that drives the true
   * cold-replay delivery chain (vs. `bindSession`'s synthetic binding or
   * `ingestSessionMetadata`'s injected frame). Place the fixture JSONL at
   * `~/.claude/projects/<encode(projectDir)>/<tugSessionId>.jsonl` first.
   */
  spawnSessionResume(
    cardId: string,
    opts: { tugSessionId: string; projectDir: string },
  ): Promise<void> {
    return client.spawnSessionResume(this as HarnessCaller, cardId, opts);
  }

  /**
   * Fire a REAL `spawn_session(mode=new)` CONTROL frame via
   * `window.__tug.spawnSessionNew` — tugcast spawns a genuine tugcode for a
   * fresh session. With a stub transcript written for `tugSessionId` under
   * the app's `TUGCODE_STUB_TRANSCRIPT_DIR`, that tugcode replays it, so the
   * card streams through the real feed without a `claude` turn.
   */
  spawnSessionNew(
    cardId: string,
    opts: { tugSessionId: string; projectDir: string },
  ): Promise<void> {
    return client.spawnSessionNew(this as HarnessCaller, cardId, opts);
  }

  /**
   * Drive a bound session card's `CodeSessionStore` one step through the
   * lifecycle matrix — `send` a user message, `ingestFrame` a decoded
   * wire frame, `interrupt`, or drive the transport overlay. The card
   * must be bound first (`bindSession`). Frames flow through the
   * store's real decode → `dispatch` path: a frame whose shape has drifted
   * from its `@tugproto/outbound-decoders` decoder is logged and dropped.
   * A body card's store is in its body, so the drive runs there.
   */
  async driveSession(
    cardId: string,
    action: client.SessionDriveAction,
    opts?: EvalJsOptions,
  ): Promise<void> {
    return client.driveSession(await this.pageOf(cardId), cardId, action, opts);
  }

  /**
   * Drive a run of steps in one evaluate and wait for the store to settle
   * once — see {@link client.driveSessionBatch}. The way to seed a transcript.
   */
  async driveSessionBatch(
    cardId: string,
    actions: readonly client.SessionDriveAction[],
    opts?: EvalJsOptions,
  ): Promise<void> {
    return client.driveSessionBatch(await this.pageOf(cardId), cardId, actions, opts);
  }

  /**
   * Drop the real WebSocket and let the app recover on its own.
   *
   * Unlike `driveSession(..., {op: "transportClose"})` — which only
   * dispatches into one card's reducer — this runs the whole path the
   * user experiences: the close, the reconnect backoff, the disposal
   * of every card's services bag, and the restore that rebuilds them.
   */
  connectionClose(opts?: EvalJsOptions): Promise<boolean> {
    return client.connectionClose(this as HarnessCaller, opts);
  }

  /**
   * Drive the app-level, account-global rate-limit store — mounts / clears
   * the single deck-wide rate-limit banner ([#step-3.5]).
   */
  ingestRateLimit(info: client.RateLimitInfo): Promise<void> {
    return client.ingestRateLimit(this as HarnessCaller, info);
  }

  /**
   * Drive a session card's `SessionMetadataStore` with a decoded
   * `session_capabilities` / `system_metadata` payload ([#step-4]) — mounts
   * the Z4B effort chip and flips its model gate without a live claude
   * handshake. Requires a prior `bindSession(cardId)`.
   */
  ingestSessionMetadata(cardId: string, payload: unknown): Promise<void> {
    return this.pageOf(cardId).then((page) => client.ingestSessionMetadata(page, cardId, payload));
  }

  // -------------------------------------------------------------------
  // Accessibility preflight ([D03])
  // -------------------------------------------------------------------

  /**
   * Probe TCC for the Accessibility grant on the launched Tug.app
   * binary. Returns `{ trusted, bundlePath, bundleId }`.
   *
   * `launchTugApp` calls this automatically as the last step of the
   * handshake and throws `AccessibilityPermissionMissingError` on
   * denial — tests rarely need to invoke it directly. Expose it here
   * so a test that toggles the grant mid-run (via `tccutil reset`
   * + re-grant through System Settings) can re-check without
   * re-spawning.
   */
  checkAccessibilityPermission(opts?: {
    prompt?: boolean;
  }): Promise<AccessibilityStatus> {
    return client.checkAccessibilityPermission(this as HarnessCaller, opts);
  }

  // -------------------------------------------------------------------
  // Native gestures (Phase A, [D02] trusted CGEvent posts)
  // -------------------------------------------------------------------

  /** Single trusted click at a viewport point. */
  nativeClick(
    viewportPoint: ViewportPoint,
    opts?: NativeClickOptions,
  ): Promise<void> {
    return client.nativeClick(this as HarnessCaller, viewportPoint, opts);
  }

  /** Single trusted click at the center of `selector`. */
  nativeClickAtElement(
    selector: string,
    opts?: NativeClickOptions,
  ): Promise<void> {
    return client.nativeClickAtElement(this as HarnessCaller, selector, opts);
  }

  /**
   * Reveal a pane's rollup — the `⋯` row holding the card's own verbs, the
   * assorted-commands menu, bullseye and the width control.
   *
   * Those controls rest hidden and reveal when the pointer enters the title
   * bar, so a test that clicks one directly clicks through a
   * `pointer-events: none` overlay and lands a drag on the bar instead.
   *
   * This dispatches the same `pointerenter` a real pointer raises, at the bar
   * the product listens on. It is not a test-only door: the product reads
   * `pointerenter`/`pointerleave` rather than the `:hover` pseudo-class for
   * exactly this reason — a pseudo-class is decided by WebKit's hit-testing
   * against the physical cursor, which a background app-test has no business
   * moving and, in a non-key window, cannot usefully move anyway.
   *
   * The reveal survives dispatched events: `pointerleave` fires only when the
   * pointer exits the bar and every descendant, and the revealed row is a
   * descendant. It does NOT survive a native click. That click tells WebKit
   * where the physical cursor is, and WebKit's next re-hit-test (a menu
   * opening, a layout change) raises a trusted `pointerleave` on the bar from
   * that cursor, wherever it sits. A native click raises no move before its
   * down, so pressing a control in a row that has lost its reveal hit-tests
   * the down onto the rollup mark and the click never reaches the control.
   * Call this again before each native press after the first. Use
   * {@link concealPaneControls} to end it deliberately.
   *
   * `paneSelector` scopes it to one pane; omitted, it takes the first title
   * bar in the document. A pane with no rollup resolves to a no-op.
   */
  async revealPaneControls(paneSelector = ""): Promise<void> {
    await revealPaneControlsIn(this, paneSelector);
  }

  /**
   * Take the pointer back off a pane's title bar — the other half of
   * {@link revealPaneControls}, for asserting what holds the row open once
   * the hover is gone.
   */
  async concealPaneControls(paneSelector = ""): Promise<void> {
    await concealPaneControlsIn(this, paneSelector);
  }

  /** Double click at a viewport point (pinned inter-click interval). */
  nativeDoubleClick(
    viewportPoint: ViewportPoint,
    opts?: { button?: NativeMouseButton },
  ): Promise<void> {
    return client.nativeDoubleClick(this as HarnessCaller, viewportPoint, opts);
  }

  /** Double click at the center of `selector`. */
  nativeDoubleClickAtElement(
    selector: string,
    opts?: { button?: NativeMouseButton },
  ): Promise<void> {
    return client.nativeDoubleClickAtElement(
      this as HarnessCaller,
      selector,
      opts,
    );
  }

  /** Right-button single click at a viewport point. */
  nativeRightClick(viewportPoint: ViewportPoint): Promise<void> {
    return client.nativeRightClick(this as HarnessCaller, viewportPoint);
  }

  /** Right-button single click at the center of `selector`. */
  nativeRightClickAtElement(selector: string): Promise<void> {
    return client.nativeRightClickAtElement(this as HarnessCaller, selector);
  }

  /** Endpoint-only drag (mouseDown → one drag → mouseUp). */
  nativeDrag(
    from: ViewportPoint,
    to: ViewportPoint,
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDrag(this as HarnessCaller, from, to, opts);
  }

  /**
   * Element-anchored drag. `to` may be a viewport point or another
   * selector — handy for card-to-card drag assertions.
   */
  nativeDragElement(
    fromSelector: string,
    to: ViewportPoint | { selector: string },
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDragElement(
      this as HarnessCaller,
      fromSelector,
      to,
      opts,
    );
  }

  /**
   * Trail-only drag — same trail as {@link nativeDrag}, no terminal
   * `mouseUp`. Pair with {@link nativeMouseUp} to release. See
   * `client.nativeDragWithoutRelease` for the canonical
   * mid-drag-Escape compose pattern.
   */
  nativeDragWithoutRelease(
    from: ViewportPoint,
    to: ViewportPoint,
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDragWithoutRelease(
      this as HarnessCaller,
      from,
      to,
      opts,
    );
  }

  /** A file dragged in from outside the deck; see `client.nativeFileDrag`. */
  nativeFileDrag(path: string, to: ViewportPoint, opts?: NativeFileDragOptions): Promise<NativeFileDragResult> {
    return client.nativeFileDrag(this as HarnessCaller, path, to, opts);
  }

  /** A train of real scroll events at `point`; see `client.nativeScroll`. Needs `foreground: true`. */
  nativeScroll(point: ViewportPoint, events: readonly NativeScrollStep[], opts?: NativeScrollOptions): Promise<void> {
    return client.nativeScroll(this as HarnessCaller, point, events, opts);
  }

  /** Element-anchored variant of {@link nativeDragWithoutRelease}. */
  nativeDragElementWithoutRelease(
    fromSelector: string,
    to: ViewportPoint | { selector: string },
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDragElementWithoutRelease(
      this as HarnessCaller,
      fromSelector,
      to,
      opts,
    );
  }

  /** Bare mouseDown primitive — for unusual sequences. Prefer `nativeClick`. */
  nativeMouseDown(
    viewportPoint: ViewportPoint,
    opts?: { button?: NativeMouseButton },
  ): Promise<void> {
    return client.nativeMouseDown(this as HarnessCaller, viewportPoint, opts);
  }

  /** Bare mouseUp primitive — for unusual sequences. */
  nativeMouseUp(
    viewportPoint: ViewportPoint,
    opts?: { button?: NativeMouseButton },
  ): Promise<void> {
    return client.nativeMouseUp(this as HarnessCaller, viewportPoint, opts);
  }

  // -------------------------------------------------------------------
  // Native keyboard
  // -------------------------------------------------------------------

  /** Post a single keystroke with optional modifiers. */
  nativeKey(
    key: string,
    modifiers?: readonly NativeModifier[],
  ): Promise<void> {
    return client.nativeKey(this as HarnessCaller, key, modifiers);
  }

  /**
   * Press the key at a physical position, named by its `KeyboardEvent.code`
   * (`"KeyQ"`), with optional modifiers. What it types is the current layout's
   * answer; layout tests address keys this way.
   */
  nativeKeyCode(
    code: string,
    modifiers?: readonly NativeModifier[],
  ): Promise<void> {
    return client.nativeKeyCode(this as HarnessCaller, code, modifiers);
  }

  /** The keyboard input sources this machine can select, and the current one. */
  inputSources(): Promise<InputSourceList> {
    return client.inputSources(this as HarnessCaller);
  }

  /**
   * Select a keyboard input source by ID and answer with the one it replaced;
   * the first replaced source is selected again when the app closes. Lab only:
   * without `TUG_LAB=1` it rejects with `LabOnlyError` and changes nothing.
   */
  selectInputSource(
    sourceId: string,
  ): Promise<{ previous: string; current: string | null }> {
    return client.selectInputSource(this as HarnessCaller, sourceId);
  }

  /**
   * Declare the keyboard type the harness's key events carry (`"iso"` for a
   * European board), or `null` for the system's. Cleared at close.
   */
  setKeyboardType(
    type: KeyboardTypeName | number | null,
  ): Promise<{ previous: number | null; current: number; system: number }> {
    return client.setKeyboardType(this as HarnessCaller, type);
  }

  /**
   * Record menu items' actions instead of performing them, from now until
   * {@link App.disarmMenuKeyProbe} or close, starting from an empty record.
   * Every item is enabled while armed, so a key equivalent is matched as
   * AppKit matches it whatever has focus; only the action is withheld.
   */
  async armMenuKeyProbe(): Promise<void> {
    await client.menuKeyProbe(this as HarnessCaller, "arm");
  }

  /** The menu items fired since the last take, oldest first. */
  async takeMenuKeyFires(): Promise<MenuKeyFire[]> {
    return (await client.menuKeyProbe(this as HarnessCaller, "take")).fired ?? [];
  }

  /** Let menu actions perform again, with validation restored. */
  async disarmMenuKeyProbe(): Promise<void> {
    await client.menuKeyProbe(this as HarnessCaller, "disarm");
  }

  /** Type ASCII text (non-ASCII is rejected with a typed error). */
  nativeType(text: string): Promise<void> {
    return client.nativeType(this as HarnessCaller, text);
  }

  /**
   * Hold `modifiers` down for the duration of `body`, which CAN introspect
   * the app (unlike `holdModifier`'s buffered thunk). For assertions about
   * what a held modifier looks like — the chord ring's dashed→solid flip.
   */
  withModifiersHeld(
    modifiers: readonly NativeModifier[],
    body: () => Promise<void>,
  ): Promise<void> {
    return client.withModifiersHeld(this as HarnessCaller, modifiers, body);
  }

  // -------------------------------------------------------------------
  // App-lifecycle simulation ([D07])
  //
  // Each method invokes the matching `NSApp` primitive on Tug.app's
  // main thread and awaits the corresponding
  // `NSApplication.did...Notification`. The real `AppDelegate`
  // forwards the lifecycle event to tugdeck via an `app-lifecycle`
  // control frame, so observers downstream (selection guard,
  // deck.saveAndFlush, etc.) see exactly what they would in a manual
  // run. On miss, throws `AppLifecycleTimeoutError`.
  // -------------------------------------------------------------------

  /** `NSApp.deactivate()`; awaits `applicationDidResignActive:`. */
  simulateAppResign(opts?: client.AppLifecycleOptions): Promise<void> {
    return client.simulateAppResign(this as HarnessCaller, opts);
  }

  /**
   * `NSApp.activate(ignoringOtherApps: true)`; awaits
   * `applicationDidBecomeActive:`. Useful as the second half of a
   * resign/return cycle to verify post-activation reactivation.
   */
  simulateAppBecomeActive(opts?: client.AppLifecycleOptions): Promise<void> {
    return client.simulateAppBecomeActive(this as HarnessCaller, opts);
  }

  /** `NSApp.hide(nil)`; awaits `applicationDidHide:`. */
  simulateAppHide(opts?: client.AppLifecycleOptions): Promise<void> {
    return client.simulateAppHide(this as HarnessCaller, opts);
  }

  /** `NSApp.unhide(nil)`; awaits `applicationDidUnhide:`. */
  simulateAppUnhide(opts?: client.AppLifecycleOptions): Promise<void> {
    return client.simulateAppUnhide(this as HarnessCaller, opts);
  }

  /**
   * Quit Tug.app via the full `applicationShouldTerminate` path
   * (so `window.tugdeck.saveState()` fires + tugcast PUTs flush to
   * tugbank disk before the process exits). Distinct from
   * {@link App.close} which SIGTERMs immediately and bypasses the
   * save trigger.
   *
   * The Swift handler schedules `NSApp.terminate(nil)` on main and
   * returns; we await `subprocess.exited` for the actual signal
   * that the OS killed the process. The default exit window is
   * 10s — long enough for a slow tugcast PUT chain, short enough
   * that a stuck quit fails loudly.
   *
   * After this call resolves, the `App` instance is closed; further
   * RPCs will throw `AppCrashedError`. Calling `close()` afterward
   * is a no-op.
   */
  async quitGracefully(opts?: { timeoutMs?: number }): Promise<void> {
    if (this.closed) return;
    await this.dumpReach();
    await this.drainBeeps();
    // Fire the RPC. The Swift handler writes its `ok` response BEFORE
    // scheduling the terminate, so under normal flow the call resolves
    // cleanly. If the kernel buffer hasn't drained the response by the
    // time `testHarnessBridge.close()` runs, the rpc client surfaces
    // `AppCrashedError` instead — both outcomes mean "quit was
    // accepted", so we treat them identically.
    const params: Record<string, unknown> = {};
    if (opts?.timeoutMs !== undefined) params.timeoutMs = opts.timeoutMs;
    void this.rpcCall<void>("quitGracefully", params).catch(() => {
      // Swallow — the connection drops mid-quit by design.
    });
    // Bound on the actual process exit. The graceful path runs
    // saveAndFlushSync (sync XHR per card) + processManager.stop's
    // 5s tugcast grace; 10s is comfortably above that.
    const timeoutMs = opts?.timeoutMs ?? 10000;
    const exitedPromise = this.subprocess.exited.then(() => "exited" as const);
    const timeoutPromise = new Promise<"timeout">((resolve) =>
      setTimeoutNative(() => resolve("timeout"), timeoutMs),
    );
    const winner = await Promise.race([exitedPromise, timeoutPromise]);
    if (winner === "timeout") {
      // App didn't exit on its own. Fall back to the SIGKILL teardown
      // in close() and surface a clear error.
      await this.close();
      throw new Error(
        `quitGracefully: subprocess did not exit within ${timeoutMs}ms`,
      );
    }
    // Process exited cleanly. Run the same teardown close() does so
    // log streams + signal handlers + socket file all unwind.
    this.closed = true;
    try { this.onUnlink(); } catch { /* socket already gone */ }
    this.reclaimScreenshots();
    this.disposeRunEndReclaim();
    try { this.logStream?.end(); } catch { /* best-effort */ }
    try { this.detachSignals(); } catch { /* best-effort */ }
  }

  /**
   * Wait for the app to exit by itself, for a test whose gesture is the quit
   * and whose verdict is the exit. True when it went within `timeoutMs`; the
   * log and the quiesce report are complete then, and `close()` still owes
   * the harness's bookkeeping either way.
   */
  async awaitExit(timeoutMs: number): Promise<boolean> {
    const timeout = new Promise<false>((resolve) => setTimeoutNative(() => resolve(false), timeoutMs));
    return Promise.race([this.subprocess.exited.then(() => true as const), timeout]);
  }

  /**
   * Launch a second copy of this app's own bundle under this launch's
   * identity and environment, plus `env`, opening `files` — the duplicate
   * launch macOS makes when a copy of Tug is opened while one with the same
   * identity runs. Nothing about this app's own launch changes.
   *
   * The copy goes through `open -n -W` like every harness launch, so the
   * returned `exitedWithin` settles `true` when the copy has quit and
   * `false` at the deadline; `exitCode` is the `open` wrapper's status once
   * it has. The copy's stdout and stderr land in `logPath`, read back by
   * `log()`.
   *
   * The copy is not tracked for teardown. One that quits on its own needs
   * none; one that does not is a red, and the recipe's end-of-run sweep
   * reclaims it.
   */
  launchSecondCopy(opts: { env?: Record<string, string>; files?: string[]; logPath: string }): {
    exitedWithin: (timeoutMs: number) => Promise<boolean>;
    exitCode: () => Promise<number>;
    log: () => string;
  } {
    const spawnFn = (globalThis as unknown as {
      Bun?: { spawn: (o: Record<string, unknown>) => { exited: Promise<number> } };
    }).Bun?.spawn;
    if (!spawnFn) throw new Error("launchSecondCopy: Bun.spawn is unavailable (run via `bun test`)");
    const env: Record<string, string | undefined> = { ...this.resolvedLaunch.env, ...opts.env };
    const envArgs: string[] = [];
    for (const [k, v] of Object.entries(env)) {
      if (typeof v === "string") envArgs.push("--env", `${k}=${v}`);
    }
    const bundlePath = this.resolvedLaunch.appPath.replace(/\/Contents\/MacOS\/[^/]+$/, "");
    writeFileSync(opts.logPath, "");
    const spawned = spawnFn({
      cmd: [
        "/usr/bin/open",
        "-n",
        "-W",
        ...(env.TUGAPP_NATIVE_EVENT_MODE === "pid" ? ["-g"] : []),
        "--stdout", opts.logPath,
        "--stderr", opts.logPath,
        ...envArgs,
        "-a", bundlePath,
        ...(opts.files ?? []),
        "--args", "-ApplePersistenceIgnoreState", "YES",
      ],
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        USER: process.env.USER ?? "",
      },
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    return {
      exitedWithin: (timeoutMs) => {
        const timeout = new Promise<false>((resolve) => setTimeoutNative(() => resolve(false), timeoutMs));
        return Promise.race([spawned.exited.then(() => true as const), timeout]);
      },
      exitCode: () => spawned.exited,
      log: () => {
        try {
          return readFileSync(opts.logPath, "utf8");
        } catch {
          return "";
        }
      },
    };
  }

  /**
   * Soft-reload Tug.app — same code path as the `Maker > Reload`
   * menu, exercising the in-process save-flush + WKWebView reload
   * (Tug.app and tugcast both survive). Distinct from
   * {@link App.quitGracefully} which terminates the entire process.
   *
   * Sequence:
   *   1. Read the current `__tug.getReadyGen()` value (a counter
   *      `attachTugTestSurface` bumps on every page boot, persisted
   *      across reload via `sessionStorage`).
   *   2. Fire `__tug.appReload()` — invokes
   *      `dispatchAction({action:"reload"})`, which routes through
   *      the `action-dispatch.ts:registerAction("reload",...)` handler
   *      that calls `prepareForReload` (synchronous flush via XHR to
   *      tugcast) before `location.reload()`. This `evalJS` may
   *      resolve cleanly OR error mid-navigation; both outcomes mean
   *      the reload is in flight.
   *   3. Poll `getReadyGen()` until it returns a value strictly
   *      greater than the pre-reload read — the deterministic "new
   *      page is up and `__tug` is online again" signal. The poll is
   *      tolerant of transient `evalJS` errors during navigation.
   *
   * Default timeout 8000ms — covers a slow tugcast PUT chain plus
   * WKWebView reload + `main.tsx` boot. Throws on timeout with the
   * captured pre-reload generation in the message so flake
   * triage can distinguish "trigger never landed" (gen never
   * advanced) from "appReload completed but late" (timeout race).
   *
   * The reload trigger uses the `prepareForReload` path: every save
   * callback drains and flushes synchronously to tugbank before navigation.
   */
  async appReload(opts?: { timeoutMs?: number }): Promise<void> {
    const timeoutMs = opts?.timeoutMs ?? 8000;
    const pollMs = 100;
    await this.dumpReach();

    // Read the pre-reload generation. Fall back to 0 when `__tug` /
    // `getReadyGen` aren't present so old surface versions surface
    // as a clean "fresh attach" rather than a thrown EvalError.
    const prev = await this.evalJS<number>(
      `((typeof window.__tug !== "undefined" && typeof window.__tug.getReadyGen === "function") ? window.__tug.getReadyGen() : 0)`,
    );

    // Fire the reload. The script runs synchronously (just calls
    // `dispatchAction`), but `prepareForReload` runs in a microtask
    // chain that completes BEFORE the actual `location.reload()`.
    // Either evaluation completes cleanly OR errors when navigation
    // invalidates the page; both outcomes are "reload in flight".
    await this.evalJS<unknown>(
      `((window.__tug && typeof window.__tug.appReload === "function") ? (window.__tug.appReload(), null) : null)`,
    ).catch(() => {
      // Mid-navigation evalJS may surface as EvalError or
      // AppCrashedError. The reload itself is what we want; swallow.
    });

    // Custom poll loop — `waitForCondition`'s server-side polling
    // treats `evaluateJavaScript` errors as fatal, but transient
    // errors are EXPECTED here as the page navigates. Bun-side
    // polling lets us tolerate them.
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const gen = await this.evalJS<number>(
          `((typeof window.__tug !== "undefined" && typeof window.__tug.getReadyGen === "function") ? window.__tug.getReadyGen() : 0)`,
        );
        if (gen > prev) return;
      } catch {
        // Page in mid-navigation — keep polling.
      }
      await new Promise<void>((resolve) =>
        setTimeoutNative(() => resolve(), pollMs),
      );
    }
    throw new Error(
      `appReload: __tug did not re-attach within ${timeoutMs}ms (pre-reload gen=${prev})`,
    );
  }

  // -------------------------------------------------------------------
  // Tugcode subprocess lifecycle ([D04])
  //
  // Spawn and kill a harness-owned tugcode child. At most one tugcode
  // child per harness
  // connection; a second `startTugcode` while one is running
  // throws `TugcodeLaunchError`.
  // -------------------------------------------------------------------

  /**
   * Spawn a tugcode subprocess. Returns `{ pid }`. The Swift handler
   * resolves the binary path from `opts.binaryPath` first, then the
   * `TUGAPP_TUGCODE_BINARY` env var; missing both throws
   * `TugcodeLaunchError`.
   *
   * Stdout/stderr go to `opts.logFilePath` (truncated on open) or
   * `/dev/null` when unset. Tests that want to inspect tugcode's
   * output should pass an absolute log path under
   * `tests/app-test/logs/`.
   */
  startTugcode(opts: client.StartTugcodeOptions): Promise<client.StartTugcodeResult> {
    return client.startTugcode(this as HarnessCaller, opts);
  }

  /**
   * SIGTERM the tugcode child, wait up to 2000ms for graceful exit,
   * SIGKILL on timeout. Idempotent — calling on a non-running
   * harness is a no-op.
   */
  stopTugcode(): Promise<void> {
    return client.stopTugcode(this as HarnessCaller);
  }

  // -------------------------------------------------------------------
  // Tugcast outage
  //
  // One deliberate outage of the instance's tugcast, in two halves, with
  // the window between them belonging to the test. Tug.app, its window and
  // the loaded page all survive: the app re-authenticates the page in place
  // when the child comes back, so the deck's buffers are the ones that were
  // there before — which is what makes the reconnect heal observable at all.
  // -------------------------------------------------------------------

  /**
   * Put this instance's tugcast down and keep it down.
   *
   * Resolves only once the child is gone, so a write that follows is a write
   * nothing was watching. Every feed the deck holds goes quiet until
   * {@link App.startTugcast}. `evalJS` and `waitForCondition` keep working
   * throughout — they run in the page, which the outage does not touch — so
   * the DOM is readable the whole time; what is gone is every answer that
   * would have come from the server.
   */
  stopTugcast(): Promise<void> {
    return client.stopTugcast(this as HarnessCaller);
  }

  /**
   * Bring tugcast back. Resolves once the child is spawned — the page's
   * WebSocket reconnects on its own loop after that, so wait on the thing
   * you actually care about (a `waitForCondition` on the transport state, or
   * on the content the reconnect was supposed to heal) rather than on this
   * promise alone.
   */
  startTugcast(): Promise<void> {
    return client.startTugcast(this as HarnessCaller);
  }

  /**
   * Append a single JSON IPC frame to tugcode's stdin. The Swift
   * handler tacks on the newline. Use this to drive the tugcode
   * IPC loop directly in stub-replay tests (`protocol_init`,
   * `user_message`, etc.). Caller `JSON.stringify`s the object
   * client-side; the wire-passed string is forwarded as-is.
   */
  writeTugcodeStdin(line: string): Promise<void> {
    return client.writeTugcodeStdin(this as HarnessCaller, line);
  }

  /**
   * Run `thunk` with `modifiers` held down. Inner `app.native*` calls
   * inside the thunk buffer into a single atomic `holdModifier` RPC
   * — Swift presses modifiers, dispatches inner verbs, releases.
   * See `client.holdModifier` for constraints (no `evalJS` or
   * `waitForCondition` inside the thunk; no nested scopes).
   */
  holdModifier(
    modifiers: readonly NativeModifier[],
    thunk: (inner: HarnessCaller) => Promise<void>,
  ): Promise<void> {
    return client.holdModifier(this as HarnessCaller, modifiers, thunk);
  }

  /**
   * Return the last `lines` lines of the captured log file. Returns
   * an empty string when log capture is disabled (i.e. `testName`
   * was not provided). Convenience for `catch` blocks:
   *
   *     try { ... } catch (e) {
   *       console.error(await app.tailLog(50));
   *       throw e;
   *     }
   *
   * `lines` defaults to 50.
   * The file is read synchronously because this is a failure path —
   * we'd rather block the test teardown than lose output to a race.
   */
  tailLog(lines = 50): string {
    if (!this.logPath) return "";
    let content: string;
    try {
      content = readFileSync(this.logPath, "utf8");
    } catch {
      return "";
    }
    const all = content.split("\n");
    // If the file ends with a newline, split yields a trailing "" we
    // want to drop; otherwise the last element is the final partial line.
    const withoutTrailingEmpty =
      all.length > 0 && all[all.length - 1] === ""
        ? all.slice(0, -1)
        : all;
    const tail = withoutTrailingEmpty.slice(-lines);
    return tail.join("\n");
  }

  /**
   * Dump the full deck trace to `path` as pretty-printed JSON. For
   * use in `catch` blocks that need the trace as a post-mortem
   * artifact — most useful when a test fails before its main
   * assertion can read and pretty-print the trace inline (e.g.
   * `TimeoutError` from `waitForCondition` has nothing to print).
   *
   *     try { ... } catch (e) {
   *       await app.dumpTraceToFile(`tests/app-test/logs/${testName}-trace.json`);
   *       throw e;
   *     }
   *
   * Swallows I/O and RPC errors — this is a failure path, and a
   * secondary error from the dump must not mask the primary
   * assertion failure. Returns the path on success, null on
   * failure. Parent directories are created as needed.
   */
  async dumpTraceToFile(path: string): Promise<string | null> {
    try {
      const trace = await client.getDeckTrace(this as HarnessCaller, {});
      mkdirSync(dirname(pathResolve(path)), { recursive: true });
      writeFileSync(pathResolve(path), JSON.stringify(trace, null, 2));
      return path;
    } catch {
      return null;
    }
  }

  /**
   * Fold this page's reach map into the test file's, when the run asked for one.
   *
   * The recipe sets `TUG_APPTEST_REACH_OUT` per file only under `TUG_APPTEST_REACH=1`,
   * where the deck is built with the reach prologue and `window.__tugReach.dump()` says
   * which named functions ran. A page's map dies with the page, so this runs before
   * every teardown — `close()`, `quitGracefully()`, and the reload in `appReload()` —
   * and unions into the file already there. A map is telemetry: any failure is one
   * stderr line, and the teardown carries on.
   */
  private async dumpReach(): Promise<void> {
    const out = process.env.TUG_APPTEST_REACH_OUT;
    if (!out) return;
    try {
      const map = await this.evalJS<ReachMap | null>(
        `(typeof window.__tugReach === "object" && window.__tugReach) ? window.__tugReach.dump() : null`,
        { timeoutMs: 2000 },
      );
      if (map === null || typeof map !== "object") return;
      const prior = existsSync(out) ? (JSON.parse(readFileSync(out, "utf8")) as ReachMap) : {};
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify(unionReachMaps(prior, map)));
    } catch (err) {
      process.stderr.write(`[harness] reach map not written: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }

  /**
   * Read the app's beep tripwire and fold it into the file's running total,
   * before the process is torn down. The preload's `afterAll` turns a non-zero
   * total into the file's failure (`beep-report.ts`). Each beep is stamped
   * with this launch — its `testName`, else its instance id — so a file that
   * launches several apps says which one beeped. Best-effort: a report
   * the app cannot give — an older build with no `beepReport` verb, a socket
   * already closing — folds in nothing, because a missing tripwire is not a
   * beep. Called from every teardown that ends the process, never from
   * `appReload`, whose app process keeps its tripwire buffer across the reload.
   */
  private async drainBeeps(): Promise<void> {
    try {
      const report = await this.rpcCall<BeepReport>("beepReport", {});
      recordBeeps(report, this.resolvedLaunch.testName ?? this.instanceId);
    } catch {
      // No tripwire to read (older app, or the connection is already gone).
    }
  }

  /**
   * SIGTERM the subprocess, wait out the shared `tug-quiesce` teardown
   * deadline for exit, SIGKILL on timeout. Unlinks the socket file,
   * flushes the log stream, and detaches process-level signal handlers.
   * Idempotent.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.dumpReach();
    await this.drainBeeps();
    this.closed = true;
    // Primary teardown: signal the GUI Tug.app process by PID. The app
    // has no SIGTERM handler, so SIGTERM ends it promptly, and its
    // tugcast child then self-exits via its parent-watch. Killing the
    // app (the parent) — not tugcast (the child) — is what actually
    // makes the window disappear. Doing it by PID is race-free: it
    // works even before tugcast has registered in the instance
    // registry, which the registry-based `tugtool host instance stop` path
    // (below) can miss for a fast test.
    if (this.hostPid > 0) {
      try {
        processKillNative(this.hostPid, "SIGTERM");
      } catch {
        // already dead
      }
    }
    // Belt-and-suspenders: the wrapped kill runs `tugtool host instance
    // stop` (clears any stale registry entry + tugcast) and SIGTERMs
    // the `open -W` wrapper so its `.exited` resolves.
    try {
      this.subprocess.kill("SIGTERM");
    } catch {
      // already exited; fall through to unlink
    }
    const exitPromise = this.subprocess.exited.catch(() => 0);
    const timeout = new Promise<"timeout">((resolve) =>
      setTimeoutNative(() => resolve("timeout"), QUIESCE_TEARDOWN_DEADLINE_MS),
    );
    const winner = await Promise.race([exitPromise, timeout]);
    if (winner === "timeout") {
      if (this.hostPid > 0) {
        try {
          processKillNative(this.hostPid, "SIGKILL");
        } catch {
          // already dead
        }
      }
      try {
        this.subprocess.kill("SIGKILL");
      } catch {
        // already dead
      }
      await exitPromise;
    }
    try {
      this.onUnlink();
    } catch {
      // already gone; ignore
    }
    this.reclaimScreenshots();
    this.disposeRunEndReclaim();
    // Close the log stream after the subprocess has exited; its pipe
    // writer will have flushed whatever tail it produced by then.
    try {
      this.logStream?.end();
    } catch {
      // best-effort
    }
    // Detach signal handlers — closing a specific App must not leak
    // SIGINT/SIGTERM listeners past its lifetime.
    try {
      this.detachSignals();
    } catch {
      // best-effort
    }
  }
}

/** A page a pane's title bar can stand in: the shell, or a card that draws its own chrome. */
interface ChromePage {
  evalJS<T = unknown>(script: string, opts?: EvalJsOptions): Promise<T>;
  waitForCondition<T = unknown>(script: string, opts?: WaitForConditionOptions): Promise<T>;
}

/** {@link App.revealPaneControls}, in whichever page holds the title bar. */
async function revealPaneControlsIn(page: ChromePage, paneSelector: string): Promise<void> {
  const scope = paneSelector === "" ? "" : `${paneSelector} `;
  const bar = `${scope}[data-testid="tug-pane-title-bar"]`;
  const rollup = `${scope}[data-testid="tug-pane-title-bar-rollup"]`;
  const present = await page.evalJS<boolean>(`document.querySelector(${JSON.stringify(rollup)}) !== null`);
  if (!present) return;
  await page.evalJS<null>(
    `(function(){
       var bar=document.querySelector(${JSON.stringify(bar)});
       if(bar===null) throw new Error("no title bar at " + ${JSON.stringify(bar)});
       bar.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
       return null;
     })()`,
  );
  await page.waitForCondition(
    `(function(){
       var r=document.querySelector(${JSON.stringify(rollup)});
       if(r===null) return false;
       var row=r.querySelector('[data-testid="tug-pane-title-bar-rollup-row"]');
       return row!==null && window.getComputedStyle(row).pointerEvents!=='none';
     })()`,
    { timeoutMs: 4_000 },
  );
}

/** {@link App.concealPaneControls}, in whichever page holds the title bar. */
async function concealPaneControlsIn(page: ChromePage, paneSelector: string): Promise<void> {
  const scope = paneSelector === "" ? "" : `${paneSelector} `;
  const bar = `${scope}[data-testid="tug-pane-title-bar"]`;
  await page.evalJS<null>(
    `(function(){
       var bar=document.querySelector(${JSON.stringify(bar)});
       if(bar!==null) bar.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));
       return null;
     })()`,
  );
}

/** The host's own default for `waitForCondition` (`WaitForConditionOptions`). */
const WAIT_FOR_CONDITION_DEFAULT_MS = 2_000;

/**
 * One card's body view, addressed the way {@link App} addresses the shell.
 *
 * It is a {@link HarnessCaller} whose every request passes through
 * `scopeToCard`, so each typed helper in `./client.ts` — written once
 * against the caller — runs in the body unchanged: evaluation, polling,
 * element bounds, the view's own screenshot, and the native gestures, whose
 * viewport points are the body's own and reach it through the window the way
 * a real pointer does. `captureWindow` stays on {@link App}: the window is
 * one composite of every view.
 */
export class BodyApp implements HarnessCaller {
  constructor(
    private readonly app: App,
    readonly cardId: string,
    private readonly screenshots: string[],
  ) {}

  evalJS<T = unknown>(script: string, opts?: EvalJsOptions): Promise<T> {
    return this.rpcCall<T>("evalJS", { script, timeoutMs: opts?.timeoutMs });
  }

  /**
   * Wait for `script` to hold in this card's page. A card the shell has asked
   * for may have no page yet — the host makes cards' pages a few at a time,
   * shown cards first — so a wait begun before the host holds the body waits
   * for it too, inside the same timeout, rather than failing at once with
   * `NoSuchBody` as every other call here does.
   */
  async waitForCondition<T = unknown>(
    script: string,
    opts?: WaitForConditionOptions,
  ): Promise<T> {
    const deadline = Date.now() + (opts?.timeoutMs ?? WAIT_FOR_CONDITION_DEFAULT_MS);
    for (;;) {
      try {
        return await this.rpcCall<T>("waitForCondition", {
          script,
          timeoutMs: Math.max(1, deadline - Date.now()),
          pollMs: opts?.pollMs,
        });
      } catch (error) {
        if ((error as Error | null)?.name !== "NoSuchBody" || Date.now() >= deadline) throw error;
        await Bun.sleep(50);
      }
    }
  }

  rpcCall<T = unknown>(
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> {
    return this.app.rpcCall<T>(method, scopeToCard(params, this.cardId));
  }

  /**
   * {@link App.revealPaneControls} in this card's page, for a card that draws
   * its own pane's chrome: its title bar is here.
   */
  async revealPaneControls(paneSelector = ""): Promise<void> {
    await revealPaneControlsIn(this, paneSelector);
  }

  /** {@link App.concealPaneControls} in this card's page. */
  async concealPaneControls(paneSelector = ""): Promise<void> {
    await concealPaneControlsIn(this, paneSelector);
  }

  /** Screen-CG bounds for `selector` in this body, mapped through its view. */
  getElementScreenBounds(selector: string): Promise<ScreenRect> {
    return client.getElementScreenBounds(this, selector);
  }

  /** This body view's own paint as a PNG; reclaimed with the app's shots. */
  async screenshot(): Promise<{ path: string }> {
    const shot = await client.screenshot(this);
    this.screenshots.push(shot.path);
    return shot;
  }

  /** A trusted click at a point in this body's viewport. */
  nativeClick(viewportPoint: ViewportPoint, opts?: NativeClickOptions): Promise<void> {
    return client.nativeClick(this, viewportPoint, opts);
  }

  /** A trusted click at the center of `selector` in this body. */
  nativeClickAtElement(selector: string, opts?: NativeClickOptions): Promise<void> {
    return client.nativeClickAtElement(this, selector, opts);
  }

  /** A trusted right-click at a point in this body's viewport. */
  nativeRightClick(viewportPoint: ViewportPoint): Promise<void> {
    return client.nativeRightClick(this, viewportPoint);
  }

  /** A trusted right-click at the center of `selector` in this body. */
  nativeRightClickAtElement(selector: string): Promise<void> {
    return client.nativeRightClickAtElement(this, selector);
  }

  /** A trusted double-click at the center of `selector` in this body. */
  nativeDoubleClickAtElement(selector: string, opts?: { button?: NativeMouseButton }): Promise<void> {
    return client.nativeDoubleClickAtElement(this, selector, opts);
  }

  // The element drags and the release, in this body's viewport: the host runs
  // every native verb in the view the request names, so a drag's points are
  // this body's own, the way its clicks and `nativeDrag` (below) are.

  /** A trusted drag from the center of `fromSelector` to a point or element in this body. */
  nativeDragElement(
    fromSelector: string,
    to: ViewportPoint | { selector: string },
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDragElement(this, fromSelector, to, opts);
  }

  /** As {@link nativeDragElement}, holding the button down; pair with {@link nativeMouseUp}. */
  nativeDragElementWithoutRelease(
    fromSelector: string,
    to: ViewportPoint | { selector: string },
    opts?: NativeDragOptions,
  ): Promise<void> {
    return client.nativeDragElementWithoutRelease(this, fromSelector, to, opts);
  }

  /** A trusted mouse-up at a point in this body's viewport. */
  nativeMouseUp(viewportPoint: ViewportPoint, opts?: { button?: NativeMouseButton }): Promise<void> {
    return client.nativeMouseUp(this, viewportPoint, opts);
  }

  // The synthesized gestures and the element reads, in this body's page:
  // the same verbs `App` runs in the shell's, so a reach moves onto a body
  // by its receiver alone.

  click(selector: string, opts?: ClickOptions): Promise<void> {
    return client.click(this, selector, opts);
  }

  type(selector: string, text: string): Promise<void> {
    return client.type_(this, selector, text);
  }

  focusElement(selector: string): Promise<void> {
    return client.focusElement(this, selector);
  }

  getElementText(selector: string): Promise<string> {
    return client.getElementText(this, selector);
  }

  getElementValue(selector: string): Promise<string> {
    return client.getElementValue(this, selector);
  }

  getElementAttribute(selector: string, name: string): Promise<string | null> {
    return client.getElementAttribute(this, selector, name);
  }

  getElementBounds(selector: string): Promise<ElementBounds> {
    return client.getElementBounds(this, selector);
  }

  getElementState(selector: string): Promise<ElementStateSnapshot> {
    return client.getElementState(this, selector);
  }

  getComputedStyleValue(selector: string, property: string): Promise<string> {
    return client.getComputedStyleValue(this, selector, property);
  }

  /** The selection in this body's page; with `cardId`, scoped to that card — see {@link App.getSelection}. */
  getSelection(cardId?: string): Promise<SelectionSnapshot | null> {
    return client.getSelection(this, cardId);
  }

  /** This body's caret / selection snapshot for its card. */
  getCaretState(): Promise<CaretState | null> {
    return client.getCaretState(this, this.cardId);
  }

  /** A persisted form-control's value in this body's card, by its persist key. */
  getFormControlValue(componentStatePreservationKey: string): Promise<string | null> {
    return client.getFormControlValue(this, this.cardId, componentStatePreservationKey);
  }

  /** This body's own deck trace — see {@link App.getDeckTrace}. A card's save callbacks and engine events are recorded here. */
  getDeckTrace(opts?: { since?: number }): Promise<readonly DeckTraceEvent[]> {
    return client.getDeckTrace(this, opts);
  }

  /** Mark this body's trace — see {@link App.markDeckTrace}. */
  markDeckTrace(): Promise<number> {
    return client.markDeckTrace(this);
  }

  nativeDoubleClick(
    viewportPoint: ViewportPoint,
    opts?: { button?: NativeMouseButton },
  ): Promise<void> {
    return client.nativeDoubleClick(this, viewportPoint, opts);
  }

  nativeDrag(from: ViewportPoint, to: ViewportPoint, opts?: NativeDragOptions): Promise<void> {
    return client.nativeDrag(this, from, to, opts);
  }

  /** Type ASCII text into whatever this body has focused. */
  nativeType(text: string): Promise<void> {
    return client.nativeType(this, text);
  }

  /** Drive this body's card's session — see {@link App.driveSession}. */
  driveSession(action: client.SessionDriveAction, opts?: EvalJsOptions): Promise<void> {
    return client.driveSession(this, this.cardId, action, opts);
  }

  /** Drive a run of steps on this body's card — see {@link App.driveSessionBatch}. */
  driveSessionBatch(actions: readonly client.SessionDriveAction[], opts?: EvalJsOptions): Promise<void> {
    return client.driveSessionBatch(this, this.cardId, actions, opts);
  }

  /** This body's card's editor state — see {@link App.getEmCardState}. */
  getEmCardState(): Promise<client.EmCardState | null> {
    return client.getEmCardState(this, this.cardId);
  }
}

/**
 * Wait until the window's first-responder page reports `document.hasFocus()`.
 * Only that page can: the shell's when the shell holds the keyboard, a body's
 * when the restored deck gave a body view the keyboard. So the shell is read
 * first, then every bound body, until one says yes or `timeoutMs` passes. With
 * setup kept live (`overlay`), the overlay page may hold it from the start.
 * Harness lifecycle timing, like the rest of the launch ([D12] note below).
 */
async function waitForFocusedPage(rpc: RpcClient, timeoutMs: number, overlay: boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const focused = async (card?: string): Promise<boolean> => {
    try {
      const params: Record<string, unknown> = { method: "evalJS", script: "document.hasFocus() === true" };
      if (card !== undefined) params.card = card;
      return (await rpc.call<boolean>(params as Parameters<RpcClient["call"]>[0])) === true;
    } catch {
      return false;
    }
  };
  for (;;) {
    if (await focused()) return;
    if (overlay && (await focused("deck-overlay"))) return;
    let listed: Array<{ cardId: string | null; state: string }> = [];
    try {
      listed = await rpc.call<Array<{ cardId: string | null; state: string }>>({ method: "bodies" } as Parameters<RpcClient["call"]>[0]);
    } catch {
      listed = [];
    }
    for (const b of listed) {
      if (b.cardId !== null && (b.state === "bound" || b.state === "ready") && (await focused(b.cardId))) return;
    }
    if (Date.now() >= deadline) throw new Error(`TimeoutError: no page read focused within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Spawn a Tug.app debug build, connect to its test harness socket,
 * handshake on version, return an `App` handle.
 *
 * The `setTimeout` / `setInterval` ban ([D12]) applies to test files
 * and to wrappers we expose over the RPC surface; the harness itself
 * owns timing for subprocess lifecycle (connect backoff, SIGTERM
 * grace window). We use the native scheduler here because there is
 * no truthy-polling primitive available yet.
 */
export async function launchTugApp(
  opts: LaunchTugAppOptions = {},
): Promise<App> {
  const resolved = resolveLaunchOptions(opts);

  // Open the per-test log file BEFORE spawn so the writer is ready
  // when the first subprocess bytes arrive. `null` when testName is
  // unset — stdout/stderr are then piped but not tee'd to disk.
  const logStream = openLogStream(resolved.logPath);

  // Diagnostics on, in the bank this launch opens, before the app reads it:
  // the harness socket and every probe a test reads through are refused
  // while the switch is off, and the gate has no app-test exemption.
  const bankPath = launchBankPath(resolved.env, resolved.instanceDataDir);
  seedDiagnostics(bankPath);
  seedTranscriptView(bankPath, opts.transcriptView);

  // A fixture ChatGPT sign-in, in the credential file this launch reads, so a
  // test can read the signed-in rows without a real sign-in.
  if (opts.openaiCredential !== undefined) {
    const credentialFile = resolved.env.TUG_OPENAI_CREDENTIAL_FILE;
    if (credentialFile !== undefined) {
      mkdirSync(dirname(credentialFile), { recursive: true });
      writeFileSync(credentialFile, JSON.stringify(opts.openaiCredential), { mode: 0o600 });
    }
  }

  // Spawn Tug.app. Bun's subprocess API is awaited for `.exited`.
  const subprocess = spawnTugApp(resolved);

  // Pipe subprocess stdout/stderr into the log file. The Bun.spawn
  // configuration asks for "pipe" on both streams so they return
  // `ReadableStream<Uint8Array>`; we drain them asynchronously.
  if (logStream) {
    void pumpToLog(subprocess.stdout, logStream);
    void pumpToLog(subprocess.stderr, logStream);
  }

  // Register a last-resort unlink in case the harness is killed
  // before `app.close()` runs. Both hooks: `process.on("exit")` covers
  // a non-test-runner host, and `onTestRunEnd` is the one that actually
  // fires under `bun test` — where the exit event never does, which is
  // why 45 of these sockets were sitting in `$TMPDIR`.
  let disposeSocketUnlink: (() => void) | undefined;
  const onExitUnlink = () => {
    try {
      unlinkSync(resolved.socketPath);
    } catch {
      // already gone
    }
    // Once the socket is reclaimed the pending task is dead weight —
    // drop it so a test file with many launches doesn't accumulate one
    // per launch.
    disposeSocketUnlink?.();
    disposeSocketUnlink = undefined;
    process.off("exit", onExitUnlink);
  };
  process.on("exit", onExitUnlink);
  disposeSocketUnlink = onTestRunEnd(onExitUnlink);

  // Install SIGINT / SIGTERM / exit handlers so a Ctrl-C at the
  // runner or an unexpected exit cleans up the subprocess instead
  // of leaving it orphaned. `detachSignals` is called by
  // `App.close()` so these handlers do not accumulate across
  // sequential `launchTugApp` calls within one test file.
  const detachSignals = installSignalHandlers(subprocess);

  // Retry Bun.connect until ECONNREFUSED resolves or the window elapses.
  let socket;
  try {
    socket = await connectWithRetry(
      resolved.socketPath,
      resolved.connectTimeoutMs,
      resolved.connectPollMs,
      subprocess,
    );
  } catch (err) {
    // The socket never came up, so we never learned the GUI `hostPid`.
    // Kill the spawned wrapper; if the app did spawn but hung before
    // opening its test socket (rare — the socket binds early in boot),
    // the recipe's per-run `apptest-*` instance-registry teardown is the
    // backstop. Killing the wrapper here at least prevents an orphaned
    // `open -n -W` from lingering.
    try {
      subprocess.kill("SIGKILL");
    } catch {
      // already dead
    }
    detachSignals();
    try {
      logStream?.end();
    } catch {
      // best-effort
    }
    throw err;
  }

  // Bridge Bun.Socket to RpcTransport. `socket.write` accepts strings.
  const transport: RpcTransport = makeSocketTransport(socket, subprocess);
  const rpc = new RpcClient(transport);

  // Handshake: first RPC is always `version`. Mismatch → throw.
  // `expectedSurfaceVersion` override lets the version-skew test
  // deliberately mismatch without requiring a Swift rebuild.
  const expectedVersion =
    resolved.expectedSurfaceVersion ?? EXPECTED_SURFACE_VERSION;
  const serverVersion = await rpc.call<string>({ method: "version" });

  // Learn the GUI app's PID over RPC, right after the first handshake
  // call, so every teardown path below (including the version-skew
  // throw) can signal the app directly. Killing the app by PID is
  // race-free — it works before tugcast has registered in the instance
  // registry, which the registry-based `tugtool host instance stop` can
  // miss for a fast test. Best-effort: an app build without the
  // `getHostPid` verb leaves `hostPid` at 0 and teardown falls back to
  // the registry path.
  let hostPid = 0;
  try {
    const reportedPid = await rpc.call<number>({ method: "getHostPid" });
    if (typeof reportedPid === "number" && reportedPid > 0) {
      hostPid = reportedPid;
    }
  } catch {
    // Older app without getHostPid; registry teardown still applies.
  }

  const expectedMajor = expectedVersion.split(".")[0];
  const actualMajor = String(serverVersion).split(".")[0];
  if (expectedMajor !== actualMajor) {
    if (hostPid > 0) {
      try { processKillNative(hostPid, "SIGKILL"); } catch { /* already dead */ }
    }
    try {
      subprocess.kill("SIGTERM");
    } catch {
      // already dead
    }
    detachSignals();
    try {
      logStream?.end();
    } catch {
      // best-effort
    }
    throw new VersionSkewError(
      `surface version mismatch: expected=${expectedVersion} actual=${serverVersion}`,
      expectedVersion,
      String(serverVersion),
    );
  }

  // Version handshake answers from a Swift constant — it passes even
  // while the WKWebView is still at about:blank. Wait for tugdeck's
  // main.tsx to execute and attach `window.__tug` before returning,
  // so the first post-launch RPC doesn't race the page load. Wire
  // params are flat; no `params` envelope. On failure we tear down the
  // app ourselves — the caller never received an App and therefore has
  // no `close()` path. The app is launched via `open -n -W`, so
  // `subprocess` is the wrapper, NOT the GUI process; killing only the
  // wrapper would orphan Tug.app (and its tugcast / tugcode children).
  // So kill the captured `hostPid` first, mirroring the version-skew
  // teardown above.
  try {
    if (!resolved.skipInterfaceSettle) {
      await rpc.call<boolean>({
        method: "waitForCondition",
        script: "typeof window.__tug !== 'undefined'",
        timeoutMs: resolved.connectTimeoutMs,
      });
    }
  } catch (err) {
    if (hostPid > 0) {
      try { processKillNative(hostPid, "SIGKILL"); } catch { /* already dead */ }
    }
    try {
      subprocess.kill("SIGKILL");
    } catch {
      // already dead
    }
    detachSignals();
    try {
      logStream?.end();
    } catch {
      // best-effort
    }
    try {
      onExitUnlink();
    } catch {
      // already gone
    }
    throw err;
  }

  // Accessibility preflight ([D03]). The launched Tug.app binary
  // needs the macOS Accessibility grant for `CGEvent.post` to deliver
  // trusted events — without it, every native-gesture verb silently
  // no-ops, producing confusing test timeouts. Probe up-front and
  // throw a typed error with actionable guidance (which bundle to
  // add in System Settings) so the failure attribution is crisp.
  //
  // Tests that are known to use only `evalJS` / `waitForCondition`
  // (no native gestures) can opt out by passing
  // `skipAccessibilityPreflight: true` in launchTugAppOptions; the
  // default is strict.
  if (!resolved.skipAccessibilityPreflight) {
    let ax: AccessibilityStatus;
    try {
      ax = await rpc.call<AccessibilityStatus>({
        method: "checkAccessibilityPermission",
        // Let macOS show the System Settings dialog on the first
        // probe per process — it's the most actionable guidance.
        prompt: true,
      });
    } catch (err) {
      if (hostPid > 0) {
        try { processKillNative(hostPid, "SIGKILL"); } catch { /* already dead */ }
      }
      try {
        subprocess.kill("SIGKILL");
      } catch {
        // already dead
      }
      detachSignals();
      try {
        logStream?.end();
      } catch {
        // best-effort
      }
      try {
        onExitUnlink();
      } catch {
        // already gone
      }
      throw err;
    }
    if (!ax.trusted) {
      if (hostPid > 0) {
        try { processKillNative(hostPid, "SIGKILL"); } catch { /* already dead */ }
      }
      try {
        subprocess.kill("SIGKILL");
      } catch {
        // already dead
      }
      detachSignals();
      try {
        logStream?.end();
      } catch {
        // best-effort
      }
      try {
        onExitUnlink();
      } catch {
        // already gone
      }
      throw new AccessibilityPermissionMissingError(
        [
          "Tug.app is missing macOS Accessibility permission — native-event tests cannot proceed.",
          "Grant the permission in System Settings → Privacy & Security → Accessibility and re-run.",
          `    Bundle path: ${ax.bundlePath}`,
          `    Bundle id:   ${ax.bundleId}`,
          "",
          "If the bundle is already in the list but the grant is stale",
          "(common after a re-sign), toggle it off + on, or run:",
          "    tccutil reset Accessibility " + ax.bundleId,
          "and re-run the test suite.",
        ].join("\n"),
      );
    }
  }

  // A pid-mode launch has the app believe it is active and its window really
  // key, and WebKit reads the window active from that on its own — within
  // about two seconds of the window becoming key, by no event anybody
  // posts (measured 2026-10-21). Until it does, `document.hasFocus()` is
  // false, no caret paints and no window `focus` fires, so a key driven
  // into that page lands in a page that does not yet believe it is in
  // front. The launch is not settled until the first responder's page
  // reads focused — the shell's, or a body's when the restored deck gave a
  // body view the keyboard, since only the first responder's page can.
  if (resolved.env.TUGAPP_NATIVE_EVENT_MODE === "pid" && !resolved.skipInterfaceSettle) {
    try {
      await waitForFocusedPage(rpc, PID_FOCUS_SETTLE_TIMEOUT_MS, opts.keepSetup === true);
    } catch (err) {
      if (hostPid > 0) {
        try { processKillNative(hostPid, "SIGKILL"); } catch { /* already dead */ }
      }
      try { subprocess.kill("SIGKILL"); } catch { /* already dead */ }
      detachSignals();
      try { logStream?.end(); } catch { /* best-effort */ }
      try { onExitUnlink(); } catch { /* best-effort */ }
      throw new Error(
        `launchTugApp: no page — the shell's or a body's — read document.hasFocus() within ${PID_FOCUS_SETTLE_TIMEOUT_MS}ms of a pid-mode launch — ` +
        `the harness window is meant to be really key with the app believing it is active (TugApplication); ` +
        `read \`windowState\` on a live launch to see which half is missing: ${String(err)}`,
      );
    }
  }

  // The app just finished its boot handshake; give it a human beat to
  // finish launching (first paint, focus establishment) before any test
  // code can drive it.
  if (STATE_SETTLE_MS > 0) {
    await new Promise<void>((r) => setTimeoutNative(r, STATE_SETTLE_MS));
  }

  const launched = new App({
    rpc,
    version: String(serverVersion),
    socketPath: resolved.socketPath,
    subprocess,
    onUnlink: onExitUnlink,
    logPath: resolved.logPath,
    logStream,
    detachSignals,
    hostPid,
    instanceId: resolved.instanceId,
    resolvedLaunch: resolved,
  });
  await launched.setWindowContentSize(LAUNCH_CONTENT_SIZE);
  return launched;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Narrow, typed shim for the globalThis scheduler. We import this
 * rather than using `setTimeout` directly so a grep for
 * `setTimeout` in `tests/app-test/` only hits `./_harness/*` (harness
 * internals), not test files.
 */
const setTimeoutNative = (
  globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => unknown }
).setTimeout;

/**
 * Narrow shim for `process.kill`, used to signal the GUI Tug.app
 * process directly by PID. Wrapped here so a grep for `process.kill`
 * in `tests/app-test/` only hits harness internals.
 */
const processKillNative = (
  globalThis as unknown as {
    process: { kill: (pid: number, signal?: string) => void };
  }
).process.kill;

/**
 * Validate the recipe-provided instance-id prefix. Must be the
 * `apptest` family (the dedicated port windows and tugcast's tmux
 * self-reap both key on the `apptest-` prefix) and slug-shaped after
 * it. Anything else falls back to the bare `apptest` family rather
 * than minting an id outside the app-test namespace.
 */
/**
 * The multiplier the parallel runner asks launch budgets to travel with, from
 * `TUG_APPTEST_TIMEOUT_SCALE`. Mirrors the RPC transport's own scale (`rpc.ts`);
 * unset or below 1 means a serial run, which is left exactly as it was.
 */
function launchTimeoutScale(): number {
  const raw = Number(process.env.TUG_APPTEST_TIMEOUT_SCALE);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.min(raw, 10);
}

function validatedIdPrefix(raw: string | undefined): string {
  if (raw && /^apptest-[a-z0-9-]+$/.test(raw)) return raw;
  return "apptest";
}

function resolveLaunchOptions(opts: LaunchTugAppOptions): ResolvedLaunch {
  // macOS `/tmp` is root-owned; the Swift bridge's parent-dir-owner
  // check ([D06]) rejects sockets there. `os.tmpdir()` returns the
  // user-owned `$TMPDIR` (`/var/folders/.../T/` on macOS).
  const socketPath =
    opts.socketPath ?? `${tmpdir()}/tugapp-test-${randomUUID()}.sock`;
  const appPath = opts.appPath ?? resolveDefaultAppPath();
  const logPath = opts.testName
    ? pathResolve(LOGS_DIR, `${sanitizeTestName(opts.testName)}.log`)
    : null;
  // Per-launch instance identity. Defaults to `<prefix>-<uuid>` so each
  // launchTugApp call gets its own per-instance data dir, tugbank,
  // tmux session, and registry entry — concurrent app-tests don't
  // collide, and a separately-running `just app-dev` is untouched by
  // the harness's targeted teardown. Tests that need cross-launch
  // continuity (e.g. cold-boot) pass `opts.instanceId` explicitly.
  //
  // The prefix is worktree-scoped when the recipe provides it
  // (`TUG_APPTEST_ID_PREFIX=apptest-<wtslug>`), so one worktree's
  // recipe sweeps can never match another worktree's live instances.
  // Outside the recipe (bare `bun test`, discouraged) it falls back
  // to the bare `apptest` family.
  const idPrefix = validatedIdPrefix(process.env.TUG_APPTEST_ID_PREFIX);
  const ephemeralInstanceId = opts.instanceId == null;
  const instanceId = opts.instanceId ?? `${idPrefix}-${randomUUID()}`;
  // Everything the launch's environment says before the ledger paths are
  // derived from it. The four restatements below have to be built under the
  // data dir this launch will actually resolve, and only the merged object
  // knows what that is: a test may hand its own `TUG_DATA_DIR` in through
  // `opts.env`, and `forwardableEnv` may have carried one in from the shell.
  const baseEnv: Record<string, string> = {
    ...forwardableEnv(),
    TUGAPP_NATIVE_EVENT_MODE: opts.foreground ? "session" : "pid",
    ...(opts.visible && !opts.foreground ? { TUGAPP_HARNESS_VISIBLE: "1" } : {}),
    ...(opts.persistInTestMode ? { TUGAPP_PERSIST_IN_TEST_MODE: "1" } : {}),
    ...(opts.restoreInTestMode ? { TUGAPP_RESTORE_IN_TEST_MODE: "1" } : {}),
    ...(opts.clipMode ? { TUGAPP_CLIP_MODE: "1" } : {}),
    ...(opts.keepSetup ? { TUGAPP_TEST_KEEP_SETUP: "1" } : {}),
    ...opts.env,
    TUGAPP_TEST_SOCKET: socketPath,
    TUG_INSTANCE_ID: instanceId,
  };
  // `tugcore::instance::base_data_dir`, mirrored: a non-empty `TUG_DATA_DIR`
  // moves the whole root to `<it>/Tug`, and an empty one is not set at all.
  // Mirroring it is not tidiness — tugcast REFUSES a `TUG_SESSIONS_DB` naming
  // a file outside the data dir it resolves, and exits. So a hard-coded
  // `homedir()` path under a launch that moved its data dir does not merely
  // put one ledger in the wrong place; it stops the process at the door and
  // the app never comes up, which is every `TUG_DATA_DIR`-setting test in the
  // corpus — the whole arc lane — timing out on `window.__tug`.
  const dataDirOverride = baseEnv.TUG_DATA_DIR;
  const instanceDataDir =
    dataDirOverride !== undefined && dataDirOverride.length > 0
      ? `${dataDirOverride}/Tug/instances/${instanceId}`
      : `${homedir()}/Library/Application Support/Tug/instances/${instanceId}`;
  return {
    appPath,
    socketPath,
    // Scaled with the runner's concurrency: a launch under contention reaches
    // its handshake later than one that had the machine to itself, and that is
    // slowness, not failure. Unset (serial) leaves the original 10s exactly.
    connectTimeoutMs: Math.min(opts.connectTimeoutMs ?? 10000 * launchTimeoutScale(), WAIT_CEILING_MS),
    connectPollMs: opts.connectPollMs ?? 100,
    env: {
      ...baseEnv,
      // Point the machine-global changes ledger into this launch's
      // per-instance data dir: harness runs must never write attribution
      // rows into the developer's real ~/Library/Application Support/Tug/
      // changes.db (the same dir the teardown below reclaims).
      TUG_CHANGES_DB: `${instanceDataDir}/changes.db`,
      // Same isolation for the machine-global prompt ledger: a test that
      // submits prompts must not append them to the developer's real corpus,
      // and — since nothing ever trims that file — must not be able to.
      TUG_PROMPT_HISTORY_DB: `${instanceDataDir}/prompt_history.db`,
      // And the per-instance session ledger, which needs saying out loud for
      // a different reason than the three above: this launch would resolve it
      // correctly on its own, but `forwardableEnv` hands the app every `TUG*`
      // variable the harness process holds, and a run started from a Session
      // card inherits that card's `TUG_SESSIONS_DB` — an absolute path to the
      // developer's live ledger, which resolves ahead of the data dir. Restating
      // it as this instance's own file is what closes that door.
      TUG_SESSIONS_DB: `${instanceDataDir}/sessions.db`,
      // And the machine-WIDE session index — the ledger that lets one
      // instance find a session another instance recorded. Machine-wide is
      // exactly why it needs redirecting: left alone it is one file every
      // run on this machine would write into, so a harness launch would
      // publish its throwaway sessions to the developer's real index and
      // read the developer's real sessions back as findable.
      TUG_SESSION_INDEX_DB: `${instanceDataDir}/session_index.db`,
      TUG_SEMANTIC_DB: `${instanceDataDir}/semantic.db`,
      // The machine-wide record of long Bash calls that reported nothing,
      // redirected for the same reason.
      TUG_REPORT_GAPS_DB: `${instanceDataDir}/report_gaps.db`,
      // The machine-wide emblem rotation, redirected so a throwaway
      // instance's givings never count against the developer's rounds.
      TUG_EMBLEM_ROTATION_DB: `${instanceDataDir}/emblem_rotation.db`,
      // The ChatGPT sign-in is one file for the whole Mac, under Tug's data
      // root. A throwaway instance reads and writes a file of its own
      // instead, so it never signs the developer out, renews their tokens,
      // or runs a session on their plan.
      TUG_OPENAI_CREDENTIAL_FILE: `${instanceDataDir}/openai-credential.json`,
      // Codex's thread files and Tug's Codex journals are machine-wide too.
      // A throwaway instance keeps its own, with its Codex home beside
      // them, so its picker never lists the developer's Codex sessions and
      // a Codex spawn never writes theirs.
      TUG_CODEX_ROOT: `${instanceDataDir}/codex`,
    },
    logPath,
    expectedSurfaceVersion: opts.expectedSurfaceVersion ?? EXPECTED_SURFACE_VERSION,
    skipAccessibilityPreflight: opts.skipAccessibilityPreflight ?? false,
    skipInterfaceSettle: opts.skipInterfaceSettle ?? false,
    instanceId,
    instanceDataDir,
    testName: opts.testName ?? null,
    ephemeralInstanceId,
  };
}

/**
 * Non-`TUG*` environment variables Tug.app needs at launch. Everything
 * else in the harness process's environment stays out.
 */
const FORWARDED_ENV_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "NODE_ENV",
] as const;

/**
 * The subset of the harness process's environment handed to Tug.app:
 * every `TUG*` variable plus {@link FORWARDED_ENV_KEYS}.
 *
 * Deliberately NOT `...process.env`. These variables reach the app as
 * `open --env KEY=VALUE` arguments, which puts every one of them in the
 * launcher's argv where any process on the machine can read it via `ps`
 * — a developer environment routinely carries API keys and tokens that
 * have no business in a test launch.
 */
function forwardableEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v !== "string") continue;
    if (k.startsWith("TUG") || (FORWARDED_ENV_KEYS as readonly string[]).includes(k)) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Collapse characters that are awkward on a filesystem into `-`. Keeps
 * the log filename predictable — a test named "foo bar / baz" becomes
 * `foo-bar---baz.log`.
 */
function sanitizeTestName(name: string): string {
  return name.replace(/[^A-Za-z0-9_.-]/g, "-");
}

/**
 * Open a write stream at the given log path (creating the parent dir
 * if missing). `null` in → `null` out, which disables log capture.
 */
function openLogStream(logPath: string | null): WriteStream | null {
  if (!logPath) return null;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
  } catch {
    // Directory already exists, or we can't create it. If creation
    // fails, `createWriteStream` will surface the real error.
  }
  // Truncate on open — each test run gets a fresh log. Callers that
  // want to aggregate across runs should manage their own filename.
  return createWriteStream(logPath, { flags: "w" });
}

/**
 * Drain a Bun-style ReadableStream<Uint8Array> into the log stream.
 * Swallows errors — log capture must not influence test outcomes.
 * Returns when the source stream ends.
 */
async function pumpToLog(
  source: ReadableStream<Uint8Array> | null | undefined,
  sink: WriteStream,
): Promise<void> {
  if (!source) return;
  const reader = source.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) {
        try {
          sink.write(value);
        } catch {
          // drop; we don't want writer backpressure to kill the test
        }
      }
    }
  } catch {
    // source errored; give up cleanly
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // best-effort
    }
  }
}

/**
 * Register per-launch SIGINT / SIGTERM / exit listeners that terminate
 * the subprocess if the runner is interrupted or exits unexpectedly.
 * Returns a detach function that removes these listeners — `App.close()`
 * calls it so handler counts do not grow across sequential launches.
 *
 * Contract:
 *   - `SIGINT` / `SIGTERM`: kill the subprocess (SIGTERM; SIGKILL if
 *     it refuses to die after a short grace window), unlink the
 *     socket, then re-emit the signal via `process.exit(128 + sig)`.
 *   - `exit`: last-resort synchronous `kill("SIGKILL")` for pathological
 *     exits where the subprocess is still alive.
 */
function installSignalHandlers(subprocess: SpawnedTugApp): () => void {
  const onSignal = (signal: NodeJS.Signals) => {
    // Best-effort terminate; we cannot await here because signal
    // handlers on Node/Bun run synchronously before the default
    // action. The process.on("exit") handler below catches the
    // pathological case where the subprocess is still alive when
    // the runner is on its way out.
    try {
      subprocess.kill("SIGTERM");
    } catch {
      // already dead
    }
    // Use the default exit code convention: 128 + signal number. We
    // don't know the signal number reliably from the name, so fall
    // back to a simple 1/0 exit. Tests treat the runner's exit code
    // as opaque; the subprocess cleanup is what matters.
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const onExit = () => {
    try {
      subprocess.kill("SIGKILL");
    } catch {
      // already gone
    }
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("exit", onExit);
  // `exit` does not fire under `bun test`, so the run-end hook is what
  // actually catches a subprocess still alive at the end of a run.
  const disposeRunEnd = onTestRunEnd(onExit);
  return () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("exit", onExit);
    disposeRunEnd();
  };
}

function resolveDefaultAppPath(): string {
  // Default: the xcodebuild Debug build product. Tests can override
  // via opts.appPath. We do NOT probe the filesystem here — that is
  // the caller's concern; a missing binary surfaces as Bun.spawn ENOENT.
  const fromEnv = process.env.TUGAPP_DEBUG_PATH;
  if (fromEnv) return fromEnv;
  return "/Applications/Tug.app/Contents/MacOS/Tug";
}

interface SpawnedTugApp {
  kill: (signal?: string) => void;
  exited: Promise<number>;
  stdout?: ReadableStream<Uint8Array> | null;
  stderr?: ReadableStream<Uint8Array> | null;
}

/**
 * Write ledger rows for a running launch.
 *
 * Runs the `tugcast` shipped inside the bundle under test with this
 * launch's instance environment, so the rows land in the same
 * per-instance `sessions.db` / `changes.db` the app is reading and are
 * written by the same `SessionLedger` the server uses — real schema, real
 * journal. `--seed-ledger` refuses a non-app-test instance id, so this
 * cannot reach a developer's ledger even if the env were wrong.
 *
 * **This must run after the app is up, not before.** tugcast calls
 * `demote_live_to_closed` once at startup, which flips every `live` row to
 * `closed` — the crash-recovery rule that a live row with no running
 * subprocess is stale. A pre-launch seed is exactly that shape, so it gets
 * demoted before the first compose and its files surface as `orphaned`
 * rather than under a session entry. Seeding after startup lands the row
 * behind the sweep.
 */
function seedLedgerForLaunch(
  resolved: ResolvedLaunch,
  spec: LedgerSeedSpec,
): void {
  const spawnSync = (globalThis as unknown as {
    Bun?: {
      spawnSync: (opts: Record<string, unknown>) => {
        exitCode: number;
        stdout: Uint8Array;
        stderr: Uint8Array;
      };
    };
  }).Bun?.spawnSync;
  if (!spawnSync) {
    throw new Error("seedLedger: Bun.spawnSync is unavailable (run via `bun test`)");
  }

  const bundlePath = resolved.appPath.replace(/\/Contents\/MacOS\/[^/]+$/, "");
  const tugcast = `${bundlePath}/Contents/MacOS/tugcast`;
  if (!existsSync(tugcast)) {
    throw new Error(
      `seedLedger: no tugcast in the bundle under test at ${tugcast}. ` +
        "The seeding hook runs the binary that ships with the app so the " +
        "ledger schema cannot drift from the server's.",
    );
  }

  const specPath = `${tmpdir()}/tug-ledger-seed-${randomUUID()}.json`;
  writeFileSync(specPath, JSON.stringify(spec));
  try {
    const out = spawnSync({
      cmd: [tugcast, "--seed-ledger", specPath],
      env: { ...process.env, ...resolved.env },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (out.exitCode !== 0) {
      throw new Error(
        `seedLedger: tugcast --seed-ledger exited ${out.exitCode}: ` +
          new TextDecoder().decode(out.stderr).trim(),
      );
    }
  } finally {
    rmSync(specPath, { force: true });
  }
}

function spawnTugApp(resolved: ResolvedLaunch): SpawnedTugApp {
  // Bun.spawn is typed on `Bun.spawn`; we use a narrow cast so this
  // file still compiles under non-Bun `tsc` checks if the types
  // haven't loaded.
  const spawnFn = (globalThis as unknown as {
    Bun?: { spawn: (opts: Record<string, unknown>) => SpawnedTugApp };
  }).Bun?.spawn;
  if (!spawnFn) {
    throw new Error("launchTugApp: Bun.spawn is unavailable (run via `bun test`)");
  }

  // Launch via `/usr/bin/open` (LaunchServices) instead of spawning
  // the Mach-O binary directly.
  //
  // ## Why this detour exists
  //
  // macOS TCC (the Accessibility-permissions daemon) needs the target
  // process to be attached to the user's GUI launchd session so the
  // user-level `tccd` is reachable. A `Bun.spawn` of the bare Mach-O
  // exec inherits bun's session, which doesn't have that attachment —
  // the spawned Tug.app's WebKit helpers log
  // `user tccd unavailable, XPC_ERROR_CONNECTION_INVALID` and every
  // `AXIsProcessTrusted()` returns false regardless of the user grant.
  //
  // `open` goes through LaunchServices, which bootstraps the launched
  // app into the proper GUI session where tccd is reachable — so
  // TCC can actually evaluate the grant against the binary's code
  // signature. Once in that session, `CGEvent.post` works.
  //
  // ## Lifecycle
  //
  // `open -W` blocks until the launched app exits, so the Bun
  // subprocess handle's `.exited` promise resolves exactly when Tug.app
  // quits. `open --stdout` / `--stderr` route the app's output to the
  // per-test log file directly; the harness's `pumpToLog` on the
  // Bun pipes is a no-op in this mode (streams are empty) and is kept
  // only so the caller path doesn't need two branches.
  //
  // ## Kill semantics
  //
  // SIGTERM to the `open -W` wrapper doesn't reliably propagate to the
  // launched app. We instead use `tugtool host instance stop <id>` (via
  // wrappedKill below) which signals only the apptest-* PID for this
  // launch — safe under multi-instance, untouched developer sessions.
  const bundlePath = resolved.appPath.replace(/\/Contents\/MacOS\/[^/]+$/, "");
  const envArgs: string[] = [];
  for (const [k, v] of Object.entries(resolved.env)) {
    if (typeof v !== "string") continue;
    envArgs.push("--env", `${k}=${v}`);
  }
  const logPathForRedirect = resolved.logPath ?? "/dev/null";

  const subprocess = spawnFn({
    cmd: [
      "/usr/bin/open",
      "-n",              // new instance
      "-W",              // wait-apps (blocks until Tug.app quits)
      // NO -g by default: Tug.app MUST be foreground so CGEvent.post
      // mouse events hit its window. CGEvent events route through
      // windowserver by screen coord → window-on-top; a backgrounded
      // Tug.app sits behind whatever was active (terminal, IDE) and
      // the clicks land on the wrong app.
      //
      // In pid mode — the default — that routing is bypassed: the
      // in-app harness addresses keyboard events to its own pid and
      // dispatches mouse events straight into the window, so the app
      // launches WITHOUT activation (-g) and the user keeps focus,
      // cursor, and key window for the whole run. `foreground: true`
      // tests opt back into the activating launch.
      ...(resolved.env.TUGAPP_NATIVE_EVENT_MODE === "pid" ? ["-g"] : []),
      "--stdout", logPathForRedirect,
      "--stderr", logPathForRedirect,
      ...envArgs,
      bundlePath,
      // After a crash, AppKit's state restorer puts up "The application
      // quit unexpectedly — reopen windows?" as a modal BEFORE
      // `applicationDidFinishLaunching`, and every launch of the bundle id
      // after that sits behind it: no log line, no harness socket, and the
      // runner records a WEDGED row for every file on the machine until
      // somebody clicks it (2026-10-15, after an `NSFileHandleOperationException`
      // in the harness socket). A launch under test has no state to
      // restore and nobody at the dialog, so it is told to ignore the
      // persistent state outright.
      "--args", "-ApplePersistenceIgnoreState", "YES",
    ],
    // `open` itself doesn't need the TUGAPP_* env vars (they go to
    // the app via --env); forwarding PATH is enough.
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      USER: process.env.USER ?? "",
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });

  // Wrap `.kill` so SIGTERM reliably reaches the Tug.app process and
  // its tugcast child — targeted to THIS instance, not all Tug
  // processes on the machine.
  // its tugcast child. Without the tugcast kill, `app.close()`
  // (SIGTERM-to-Tug-only) leaks tugcast: it lives in its own process
  // group (Tug's `ProcessManager` only kills the group from the
  // graceful `applicationShouldTerminate` path; bare SIGTERM bypasses
  // that). The next launch then races port-55255 reclamation, which
  // surfaces as flakes in tests that run back-to-back.
  const originalKill = subprocess.kill.bind(subprocess);
  const instanceId = resolved.instanceId;
  const ephemeralInstanceId = resolved.ephemeralInstanceId;
  const wrappedKill = (signal?: string): void => {
    const sig = signal ?? "SIGTERM";
    const spawnSync = (
      globalThis as unknown as {
        Bun?: {
          spawnSync: (opts: Record<string, unknown>) => { exitCode: number };
        };
      }
    ).Bun?.spawnSync;
    // Targeted teardown via `tugtool host instance stop <id>`. The bare
    // `pkill -x Tug` approach is unsafe under multi-instance: it
    // would kill a developer's separately-running `just app-dev`
    // session. `tugtool host instance stop` looks up the PID for this
    // specific apptest-<uuid> in the registry and signals only it.
    // `--timeout` keeps the call short — we send SIGTERM then a
    // fast escalation to SIGKILL.
    //
    // Bare name (PATH-resolved). A linked arc worktree creates no
    // ~/.local/bin/tugtool symlink, so in-arc this spawn throws and the
    // SIGTERM+tmux fallback below reclaims the instance; real coverage
    // of this path comes from the post-join main run (where the symlink
    // exists).
    try {
      spawnSync?.({
        cmd: [
          "tugtool",
          "host",
          "instance",
          "stop",
          instanceId,
          "--timeout",
          sig === "SIGKILL" ? "0" : "2",
        ],
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
    } catch {
      // ignore — the fallback below still runs
    }
    // Reclaim the instance's tmux server. tugcast hosts each instance's
    // session as `cc-<instanceId>` on a PRIVATE server addressed by
    // `-L tug-<token>`; it is NOT a child of Tug.app, so killing the app
    // (via `instance stop` above) leaves the whole server — and the PTY
    // it pins — alive. Across many runs these accumulate and exhaust the
    // macOS pseudo-terminal pool, which then surfaces as `fork failed:
    // Device not configured` and a launch that restart-storms forever.
    //
    // This must name the private server. A bare `tmux kill-session`
    // addresses the DEFAULT server, where no current instance's session
    // lives, so it reclaimed nothing — and this fallback is exactly what
    // runs when the `tugtool` spawn above is unavailable (an arc
    // worktree has no `~/.local/bin/tugtool` symlink), which is when it
    // matters most. `kill-server` rather than `kill-session`: the server
    // is per-instance, so nothing else is on it.
    try {
      spawnSync?.({
        cmd: ["tmux", "-L", tmuxSocketLabel(instanceId), "kill-server"],
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
    } catch {
      // no such server — nothing to reclaim
    }
    // Pre-isolation builds put `cc-<id>` on the shared default server.
    // Cheap to also ask, and it costs nothing when there is no server.
    try {
      spawnSync?.({
        cmd: ["tmux", "kill-session", "-t", `cc-${instanceId}`],
        stdout: "ignore",
        stderr: "ignore",
        stdin: "ignore",
      });
    } catch {
      // no such session / no tmux server — nothing to reclaim
    }
    // This launch's sockets. Each owner unlinks its own on a graceful
    // close, but this path exists precisely because the close was not
    // graceful.
    for (const sock of [
      resolved.socketPath,
      `${tmpdir()}/tugbank-notify-${shortToken(instanceId)}.sock`,
    ]) {
      try {
        unlinkSync(sock);
      } catch {
        // already gone
      }
    }
    // Reclaim this launch's per-instance data dir. Each auto-minted
    // `apptest-<uuid>` is single-use, so once we've stopped the process
    // its `~/Library/Application Support/Tug/instances/<id>/` dir
    // (tugbank.db, sessions.db, Logs) is pure garbage. Nothing else
    // reclaims it: `instance prune` skips it while the shared
    // `Tug-apptest.app` bundle still exists, so without this step the
    // dirs accumulate unboundedly across runs. `--data-only` leaves
    // that shared bundle (and its TCC grant) intact, and the call
    // re-stops first, so removing a still-live instance's dir is
    // impossible. SKIPPED for caller-supplied ids: cold-boot /
    // continuity tests relaunch with the same id and need the data dir
    // to survive between launches — `instance prune` collects those.
    if (ephemeralInstanceId) {
      try {
        spawnSync?.({
          cmd: [
            "tugtool",
            "host",
            "instance",
            "remove",
            instanceId,
            "--data-only",
            "--yes",
          ],
          stdout: "ignore",
          stderr: "ignore",
          stdin: "ignore",
        });
      } catch {
        // best-effort — `instance prune` is the catch-all
      }
    }
    // Also signal the `open -W` wrapper so its `.exited` resolves
    // promptly on the harness side.
    try {
      originalKill(sig);
    } catch {
      // already dead
    }
  };

  return {
    kill: wrappedKill,
    exited: subprocess.exited,
    stdout: subprocess.stdout,
    stderr: subprocess.stderr,
  };
}

interface BunSocketLike {
  write(data: string | Uint8Array): number;
  end(): void;
  data?: { onData?: (chunk: string) => void; onClose?: (reason: unknown) => void };
}

async function connectWithRetry(
  socketPath: string,
  timeoutMs: number,
  pollMs: number,
  subprocess: SpawnedTugApp,
): Promise<BunSocketLike> {
  const connect = (globalThis as unknown as {
    Bun?: { connect: (opts: Record<string, unknown>) => Promise<BunSocketLike> };
  }).Bun?.connect;
  if (!connect) {
    throw new Error("connectWithRetry: Bun.connect is unavailable");
  }

  const start = Date.now();
  let lastErr: unknown = null;

  // Per-connection state for the socket-transport glue. We install a
  // callback-style handler set here so `makeSocketTransport` can
  // receive pushes before the transport object is constructed.
  const sharedState: { onData?: (chunk: string) => void; onClose?: (reason: unknown) => void } = {};

  while (Date.now() - start < timeoutMs) {
    try {
      const sock = await connect({
        unix: socketPath,
        socket: {
          data(_s: unknown, buf: Buffer | Uint8Array | string) {
            if (!sharedState.onData) return;
            sharedState.onData(
              typeof buf === "string"
                ? buf
                : new TextDecoder().decode(buf as Uint8Array),
            );
          },
          end() {
            sharedState.onClose?.({ exitCode: null, signal: null });
          },
          error(_s: unknown, err: Error) {
            sharedState.onClose?.({ exitCode: null, signal: String(err.message) });
          },
          close() {
            sharedState.onClose?.({ exitCode: null, signal: null });
          },
        },
      });
      (sock as { data?: typeof sharedState }).data = sharedState;
      return sock;
    } catch (err) {
      lastErr = err;
      // Check if the subprocess died early — no point in retrying.
      const raced = await Promise.race([
        subprocess.exited.then((code) => ({ dead: true, code })),
        new Promise<{ dead: false }>((resolve) =>
          setTimeoutNative(() => resolve({ dead: false }), pollMs),
        ),
      ]);
      if (raced.dead) {
        throw new AppCrashedError(
          `Tug.app exited before test harness socket could connect (exitCode=${raced.code})`,
          raced.code,
          null,
        );
      }
    }
  }
  throw new Error(
    `connectWithRetry: exceeded ${timeoutMs}ms waiting for ${socketPath} (lastErr=${String(lastErr)})`,
  );
}

function makeSocketTransport(
  socket: BunSocketLike,
  subprocess: SpawnedTugApp,
): RpcTransport {
  // The shared state established in connectWithRetry carries the
  // data/close callbacks. Reading them here completes the bridge.
  const sharedState = (socket as { data?: { onData?: (chunk: string) => void; onClose?: (reason: unknown) => void } }).data;
  if (!sharedState) {
    throw new Error("makeSocketTransport: socket was connected without sharedState");
  }

  // Also propagate subprocess exit into transport close.
  void subprocess.exited.then((code) => {
    sharedState.onClose?.({ exitCode: code, signal: null });
  });

  return {
    write(data: string): void {
      socket.write(data);
    },
    onData(handler: (chunk: string) => void): void {
      sharedState.onData = handler;
    },
    onClose(handler: (reason: { exitCode?: number | null; signal?: string | null }) => void): void {
      sharedState.onClose = (reason: unknown) => {
        const r = reason as { exitCode?: number | null; signal?: string | null } | undefined;
        handler({ exitCode: r?.exitCode ?? null, signal: r?.signal ?? null });
      };
    },
  };
}
