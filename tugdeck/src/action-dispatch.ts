/**
 * Action dispatcher for incoming Control frames.
 *
 * Implements a Map-based action registry where handlers can be registered
 * and dispatched based on the action string in Control frame payloads.
 *
 * ## Commands fork out; data frames stay
 *
 * `dispatchAction` reads the frame and forks once ([P03]). A wire naming a
 * `command-registry.ts` entry is a user-invocable command and goes to
 * `dispatchCommand`, which reads how to route it from the table. Every
 * other wire is a tugcast data frame — `spawn_session_ok`,
 * `session_updated`, `app-lifecycle`, `eval`, `ask` and their siblings —
 * and resolves through the `registerAction` handler map below.
 *
 * The handler map is also the `registry` routing target: a command whose
 * body lives here (rather than on a responder) is registered exactly as
 * before, and `dispatchCommand` reaches it through `getRegistryHandler`.
 *
 * See `tuglaws/action-naming.md` for the naming convention.
 */

import type { TugConnection } from "./connection";
import { RUN_CODE_TOOL, diagnosticToolOn } from "./lib/diagnostics-switch";
import { getTugbankClient } from "./lib/tugbank-singleton";
import type { DeckManager } from "./deck-manager";
import { FeedId } from "./protocol";
import { BASE_THEME_NAME } from "./theme-constants";
import { mayDeferCommit, raiseCard, transferFocusForActivation } from "./focus-transfer";
import {
  revealSidebarCard,
  toggleSidebarCard,
  toggleSidebars,
} from "./sidebar-toggle";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { isCommandId } from "@/components/tugways/command-registry";
import { advanceKeyViewFocus, getFocusManager, BASE_FOCUS_MODE } from "@/components/tugways/focus-manager";
import { dispatchCommand, sendToCardContent } from "./command-dispatch";
import { closeCard, closePane, deleteSpace } from "./lib/card-close-commands";
import { requestSettingsReveal } from "./lib/settings-reveal";
import { SETTINGS_SECTION_IDS, type SettingsSectionId } from "./lib/settings-sections-pref";
import { openDiffInCard } from "@/lib/open-diff-in-card";
import { openCommitInCard } from "@/lib/open-commit-in-card";
import { openHelpInCard } from "@/lib/open-help-in-card";
import { openCycleInCard } from "@/lib/open-cycles-in-card";
import { isHelpDocName } from "@/lib/help-docs";
import {
  _resetActionRegistryForTest,
  getRegistryHandler,
  getResponderChainManager,
  registerAction,
  registerResponderChainManager,
  type ActionHandler,
} from "./action-registry";
import { isFocusDirection } from "@/lib/directional-focus";
import {
  flashCardPane,
  flashPaneBorder,
} from "@/lib/flash-pane-border";
import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";
import { isDiffDescriptor } from "@/lib/git-diff-store";
import {
  isSlotMoveTarget,
  isContentWidth,
  isGapPreset,
  isImpositionKind,
  isImpositionLayout,
  isResizeSlot,
  isSlotMode,
  isSidebarSide,
} from "@/lib/layout-imposer";
import { JOTS_CARD_ID } from "@/lib/jots-card-id";
import { ARCS_CARD_ID } from "@/lib/arcs-card-id";
import { CARDS_CARD_ID } from "@/lib/cards-card-id";
import { LAYOUT_CARD_ID } from "@/lib/layout-card-id";
import { OVERVIEW_CARD_ID } from "@/lib/overview-card-id";
import { LOOKOUT_CARD_ID } from "@/lib/lookout-card-id";
import {
  cardIdForLine,
  cardIdForSession,
  cardSessionBindingStore,
} from "./lib/card-session-binding-store";
import {
  HAND_REFUSALS,
  HAND_TO_SESSION,
  handRoute,
  parseHand,
} from "./components/lookout/lookout-model";
import { bulletin } from "./components/tugways/tug-bulletin";
import { arcPressStore } from "./lib/arc-press-store";
import { joinRevealRequestOf, parkJoinReveal } from "./lib/arc-room";
import { bodyCardsStore } from "./lib/body-cards-store";
import { deliverSeedCommand, deliverSeedPrompt, SEED_COMMAND_IN_CARD } from "./components/tugways/seed-command-in-card";
import { sessionNameStore } from "./lib/session-name-store";
import { deliverMoment } from "./lib/session-moment";
import {
  identityKeyForSession,
  sessionLineStore,
} from "./lib/session-line-store";
import { sessionTagStore } from "./lib/session-tag-store";
import { sessionEmblemStore } from "./lib/session-emblem-store";
import { sessionSynopsisStore } from "./lib/session-synopsis-store";
import { sessionCitationStore } from "./lib/session-citation-store";
import { arcCitationStore } from "./lib/arc-citation-store";
import { deliverSessionSearchAnswer } from "./lib/session-search-answers";
import { deliverArcSearchAnswer } from "./lib/arc-search-answers";
import { deliverSketchSearchAnswer } from "./lib/sketch-search-answers";
import { sketchCitationStore } from "./lib/sketch-citation-store";
import { cycleCitationStore } from "./lib/cycle-citation-store";
import { arcReadStore } from "./lib/arc-read-store";
import { closedCyclePagesStore } from "./lib/closed-cycle-pages-store";
import { deliverScrubShareAnswer } from "./lib/share-scrub";
import {
  applyAuthResultPayload,
  applyDownloadEnded,
  applyDownloadFallbackPayload,
  applyDownloadProgressPayload,
  applyDownloadStoppedPayload,
  applyInstallResultPayload,
  applyLogoutResultPayload,
} from "./lib/auth-store";
import {
  applyVersionResultPayload,
  applyUpdateResultPayload,
} from "./lib/claude-version-store";
import {
  applyCodexVersionPayload,
  applyOpenaiAccountPayload,
  applyOpenaiAuthPayload,
  applyOpenaiModelsPayload,
} from "./lib/openai-auth-store";
import { applyGhResultPayload } from "./lib/gh-setup-store";
import { applyGlabResultPayload } from "./lib/glab-setup-store";
import { getConnection } from "./lib/connection-singleton";
import { openNewSession } from "./lib/shell-gate-deck";
import {
  applyHostToolsResultPayload,
  applyHostToolsOfferResultPayload,
} from "./lib/host-tools-store";
import { requestLogout } from "./lib/logout-store";
import { requestQuit } from "./lib/quit-guard-store";
import { parseSetupGroup, requestConfigureTug } from "./lib/configure-tug-request-store";
import { appModalStore } from "./lib/app-modal-store";
import {
  fireFreshSpawn,
  fireRestore,
  stashOpeningCommand,
} from "./lib/session-restore";
import { appInfoStore } from "./lib/app-info-store";
import { getAppLifecycle } from "./lib/app-lifecycle";
import { keyboardAccessStore } from "./keyboard-access-store";
import {
  decodeResolveSessionsOk,
  decodeResolveArcsOk,
  decodeResolveSketchesOk,
  decodeResolveCyclesOk,
  decodeReadArcOk,
  decodeReadClosedCyclesOk,
  decodeScrubShareTextErr,
  decodeScrubShareTextOk,
  decodeSearchArcsOk,
  decodeSearchSessionsOk,
  decodeSearchSketchesOk,
  normalizeSessionRow,
} from "./protocol";
import type {
  OverviewPostWire,
  DigestLineWireRow,
  SessionStateChangeWireRow,
} from "./protocol";
import { publishListDigestLinesOk } from "./lib/digest-store";
import { publishListOverviewPostsOk } from "./lib/overview-store";
import { cardServicesStore } from "./lib/card-services-store";
import { mark as perfMark, marksEnabled } from "@/lib/perf-marks";
import { pendingAskStore, showAskInBody } from "./lib/pending-ask-store";
import { registerSessionControlActions } from "./lib/session-control-actions";
import { registerEmblemPickerActions } from "./lib/emblem-picker-store";
import { hostAvailable, postToHost } from "./host/channel";
import { reloadAllModulesToHost, sourceTreeToHost } from "./host/declarations/services";
import {
  publishListSessionsOk,
  publishListSessionsProgress,
  publishListSessionsErr,
  publishTrashSessionOk,
  publishTrashSessionErr,
  publishListSessionStateChangesOk,
  publishListSessionStateChangesErr,
} from "./lib/session-ledger-events";

// The handler map and the chain-manager slot live in `action-registry.ts`, so
// the command funnel, focus transfer, and the responder-chain provider can
// read them without importing this module. Re-exported for every caller.
export {
  getRegistryHandler,
  getResponderChainManager,
  registerAction,
  registerResponderChainManager,
  type ActionHandler,
};

/**
 * Ordered list of all shipped themes.
 * Must stay in sync with tugdeck/styles/themes/*.css plus the base theme.
 * Base theme always comes first. The remainder are grouped by mode — the dark
 * themes, then the light themes — so the `next-theme` cycle sweeps through all
 * darks before all lights instead of ping-ponging between modes.
 */
export const SHIPPED_THEME_NAMES: readonly string[] = [
  BASE_THEME_NAME, // ironclad (dark)
  "caravel", // dark
  "barque", // dark
  "galleon", // dark
  "collier", // dark
  "trireme", // dark
  "argosy", // dark
  "frigate", // dark
  "clipper", // dark
  "cog", // dark
  "sloop", // light
  "ketch", // light
  "skiff", // light
  "kayak", // light
  "pinnace", // light
  "punt", // light
  "dory", // light
  "canoe", // light
  "yawl", // light
  "launch", // light
];

/**
 * This module's state, in one object a hot update carries to the module's
 * next instance (`import.meta.hot.data`). Importers keep calling the
 * instance they imported — `registerThemeSetter` from the theme provider's
 * mount, say — so both instances read and write the same object, and a
 * handler the new instance registered sees what the old one was told.
 */
interface DispatchState {
  /** Set by the first reload request, so a second does nothing. */
  reloadPending: boolean;
  /**
   * Whether the current `accessibility` keyboard-access mode was flipped on
   * by VoiceOver detection (vs. persisted by the user). VoiceOver turning
   * off undoes only a detection-driven flip.
   */
  voiceOverDroveAccessibility: boolean;
  /** The theme setter, populated by TugThemeProvider on mount. */
  themeSetter: ((theme: string) => void) | null;
  /** The theme getter, populated by TugThemeProvider on mount. */
  themeGetter: (() => string) | null;
}

const state: DispatchState = (import.meta.hot?.data.dispatchState as DispatchState | undefined) ?? {
  reloadPending: false,
  voiceOverDroveAccessibility: false,
  themeSetter: null,
  themeGetter: null,
};
if (import.meta.hot) import.meta.hot.data.dispatchState = state;

/**
 * The registrations a page made, as its boot called them, so a hot update of
 * this module can make them again with the handlers the new instance
 * defines. The handler map is `action-registry.ts`'s, which outlives the
 * update, and every page dispatches through it; registering again replaces
 * each handler in place. Only the page's own calls are kept: the registrars
 * `initActionDispatch` calls itself are made again by its own replay.
 */
type Registrar =
  | "initActionDispatch"
  | "registerRunCardCommand"
  | "registerEvalAction"
  | "registerAppLifecycleAction"
  | "registerSetupActions"
  | "registerStoreTailActions";

interface Registration {
  readonly registrar: Registrar;
  readonly args: readonly unknown[];
  /** What undoes it, for a registration that holds more than handlers. */
  readonly dispose?: () => void;
}

const registrations: Registration[] = [];
/** Inside `initActionDispatch`, whose own registrar calls are not the page's. */
let wiring = false;

function remember(registration: Registration): void {
  if (!wiring) registrations.push(registration);
}

/**
 * Register the theme setter function from TugThemeProvider.
 * Called by TugThemeProvider on mount so the set-theme action handler
 * can call it when a Theme submenu item is selected.
 */
export function registerThemeSetter(setter: (theme: string) => void): void {
  state.themeSetter = setter;
}

/**
 * Get the registered theme setter (used by the set-theme action handler).
 * Returns null if TugThemeProvider has not yet mounted.
 */
export function getThemeSetter(): ((theme: string) => void) | null {
  return state.themeSetter;
}

/**
 * Register the theme getter function from TugThemeProvider.
 * Called by TugThemeProvider on mount so the next-theme action handler
 * can read the current theme name.
 */
export function registerThemeGetter(getter: () => string): void {
  state.themeGetter = getter;
}

/**
 * Get the registered theme getter (used by the next-theme action handler).
 * Returns null if TugThemeProvider has not yet mounted.
 */
export function getThemeGetter(): (() => string) | null {
  return state.themeGetter;
}

/** TextDecoder for UTF-8 payload decoding */
const textDecoder = new TextDecoder();

/**
 * A payload's `originCardId` — the card an opening gesture was made in.
 */
function originOf(payload: Record<string, unknown>): string | null {
  return typeof payload.originCardId === "string" ? payload.originCardId : null;
}

/**
 * Reset handler registry and module state for test isolation.
 * Internal/test-only -- must never be called from production code.
 */
export function _resetForTest(): void {
  _resetActionRegistryForTest();
  state.reloadPending = false;
  state.voiceOverDroveAccessibility = false;
  state.themeSetter = null;
  state.themeGetter = null;
  registrations.length = 0;
}

/**
 * Dispatch an action to its registered handler.
 */
export function dispatchAction(payload: Record<string, unknown>): void {
  const action = payload.action;
  if (typeof action !== "string") {
    // Server error frames are CONTROL frames shaped
    // `{ type: "error", detail: "..." }` with no `action` field —
    // they are RPC error responses (e.g. a `spawn_session` rejected
    // with `session_live_elsewhere` / `session_unknown`), not
    // dispatchable actions. Surface them as errors carrying the
    // detail rather than swallowing them as a generic "missing
    // action field" warning, so a failed session restore is
    // diagnosable instead of silent.
    if (payload.type === "error") {
      const detail =
        typeof payload.detail === "string" ? payload.detail : "(no detail)";
      console.error(
        `dispatchAction: server error frame — ${detail}`,
        payload,
      );
      return;
    }
    console.warn("dispatchAction: payload missing action field", payload);
    return;
  }

  // The one fork ([P03]): a wire that names a registry command is a
  // command and goes through the funnel, which reads its routing from the
  // table. Everything else is a tugcast data frame — protocol, not intent —
  // and resolves through the handler map exactly as it always has.
  if (isCommandId(action)) {
    dispatchCommand(action, payload);
    return;
  }

  const handler = getRegistryHandler(action);
  if (handler) {
    handler(payload);
  } else {
    console.warn(`dispatchAction: unknown action: ${action}`, payload);
  }
}

/** The wire a menu item carrying a slash-command name arrives on. */
export const RUN_CARD_COMMAND = "run-card-command";

/**
 * Register `run-card-command`: a Session/File/Edit/Help menu item carrying a
 * local slash-command name (`payload.name`, optional `payload.args`). The
 * command it names re-enters the session card's RUN_SLASH_COMMAND surface map
 * key-card-scoped — byte-identical to typing the command.
 *
 * Every page that holds a card registers it — the shell from
 * {@link initActionDispatch}, a body from its own boot. Its command row is
 * the key card's (`owner: "key-card"`), so while the key card is a body card
 * the shell hands the whole command to the card's body, whose chain is where
 * that card's surface map stands; the shell's chain has no card content for a
 * body card, and sending it there ran nothing.
 */
export function registerRunCardCommand(): void {
  remember({ registrar: "registerRunCardCommand", args: [] });
  // Spelled out: `command-routing-drift.test.ts` reads the registrations here.
  registerAction("run-card-command", (payload) => {
    const name = payload.name;
    if (typeof name !== "string") {
      console.warn("run-card-command: missing or invalid name parameter", payload);
      return;
    }
    const args = typeof payload.args === "string" ? payload.args : "";
    // A bridged item's args are always empty; a caller that supplies them
    // is asking for something no entry's static payload can express, so it
    // dispatches the action directly rather than through the entry.
    if (args === "") {
      const id = `${TUG_ACTIONS.RUN_SLASH_COMMAND}:${name}`;
      if (isCommandId(id)) {
        dispatchCommand(id);
        return;
      }
    }
    // An unknown name still reaches the card, whose surface-map lookup is
    // defensive — a no-op rather than a dead menu item.
    const chain = getResponderChainManager();
    if (chain) {
      chain.sendToKeyCard({
        action: TUG_ACTIONS.RUN_SLASH_COMMAND,
        value: { name, args },
        phase: "discrete",
      });
    } else {
      console.warn("run-card-command: responder chain manager not registered yet");
    }
  });
}

/**
 * Register `eval`: run an expression in this page and answer on
 * `eval-response`. Every page that can be inspected from outside registers
 * it — the shell from {@link initActionDispatch}, a body from its own boot.
 */
export function registerEvalAction(connection: TugConnection): void {
  remember({ registrar: "registerEvalAction", args: [connection] });
  registerAction("eval", (payload) => {
    const requestId = payload.requestId;
    const code = payload.code;
    if (typeof requestId !== "string" || typeof code !== "string") return;
    const reply = (value: unknown): void => {
      // The frame is JSON, so the answer has to survive `JSON.stringify`.
      // Anything that won't (a DOM node, a function, a cycle) comes back as
      // its String form rather than silently becoming null.
      let encoded: unknown = value;
      try {
        JSON.stringify(value);
      } catch {
        encoded = String(value);
      }
      connection.sendControlFrame("eval-response", {
        requestId,
        result: encoded ?? null,
      });
    };
    // The page's own lock, sufficient alone: the Diagnostics switch is read
    // from this page's bank as the frame arrives, whatever route it took to
    // get here, and a page whose bank has not loaded reads it as off. tugcast
    // holds two more — only the gated `/api/eval` sends an `eval` frame, and
    // no ingress forwards one — but this one does not lean on them.
    if (!diagnosticToolOn(getTugbankClient(), RUN_CODE_TOOL, true)) {
      reply({ error: "refused: Diagnostics are off in this page. Turn them on in Settings → Diagnostics." });
      return;
    }
    let result: unknown;
    try {
      // Indirect eval — the value is evaluated in global scope, so the code
      // sees `window` and the module singletons rather than this closure.
      // eslint-disable-next-line no-eval -- evaluating the caller's code is this path's whole job
      result = (0, eval)(code);
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) };
    }
    // A promise is awaited before answering, so `await`-shaped probes work.
    if (result instanceof Promise) {
      result.then(reply, (error: unknown) => {
        reply({ error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }
    reply(result);
  });
}

/**
 * The ⌥⇥ gesture's handler — see its registration in
 * {@link initActionDispatch} for why it asks the key card first. Exported so
 * a body page registers the same handler for its own card: a registry command
 * a page holds no handler for is handed to the shell, whose key card for a
 * body is only its placeholder, so the shell would toggle its own cycle and
 * the card in the body would never cycle. In the shell, a key card that is a
 * body is handed the toggle by the command's own row (`owner: "key-card"`).
 */
export function cycleFocusMode(): void {
  const focusManager = getFocusManager();
  if (focusManager === null) return;
  if (focusManager.currentFocusMode() === BASE_FOCUS_MODE) {
    const chain = getResponderChainManager();
    const result = chain?.sendToKeyCardForContinuation({
      action: TUG_ACTIONS.CYCLE_FOCUS_MODE,
      phase: "discrete",
    });
    result?.continuation?.();
    if (result?.handled === true) return;
  }
  if (focusManager.toggleKbfManual()) focusManager.seedKbfRing();
}

/**
 * Route macOS `NSApplicationDelegate` events into this page's `AppLifecycle`
 * singleton. The Swift side sends a control frame with
 * `action: "app-lifecycle"` and `event: "<willBecomeActive|didBecomeActive|
 * willResignActive|didResignActive|willHide|didHide|willUnhide|didUnhide>"`;
 * this handler dispatches to the matching `notifyApplication*` method.
 *
 * This control-frame path replaces earlier ad-hoc window globals so the app
 * lifecycle is a single unified pipe rather than a set of one-off RPC
 * functions. Every page that registers an `AppLifecycle` registers this too —
 * the shell in `initActionDispatch`, a card body in its own boot — or what
 * observes the app resigning there (a live microphone, a selection to save)
 * never hears it.
 */
export function registerAppLifecycleAction(): void {
  remember({ registrar: "registerAppLifecycleAction", args: [] });
  registerAction("app-lifecycle", (payload) => {
    const event = payload.event;
    if (typeof event !== "string") {
      console.warn("app-lifecycle: missing or invalid event", payload);
      return;
    }
    const lifecycle = getAppLifecycle();
    if (lifecycle === null) {
      console.warn(
        `app-lifecycle: AppLifecycle not registered yet (event=${event})`,
      );
      return;
    }
    // The Swift host tags frames replayed on tugcast reconnect with
    // `replayed: true` so the lifecycle trace can distinguish the
    // recovery path from a literal OS notification. Observers see no
    // difference — they are idempotent under repeated `did*` events
    // by contract (see `app-lifecycle.ts` JSDoc).
    if (payload.replayed === true) {
      console.log(`[AppLifecycle] replayed ${event} (post-reconnect resync)`);
    }
    switch (event) {
      case "willBecomeActive":
        lifecycle.notifyApplicationWillBecomeActive();
        break;
      case "didBecomeActive":
        lifecycle.notifyApplicationDidBecomeActive();
        break;
      case "willResignActive":
        lifecycle.notifyApplicationWillResignActive();
        break;
      case "didResignActive":
        lifecycle.notifyApplicationDidResignActive();
        break;
      case "willHide":
        lifecycle.notifyApplicationWillHide();
        break;
      case "didHide":
        lifecycle.notifyApplicationDidHide();
        break;
      case "willUnhide":
        lifecycle.notifyApplicationWillUnhide();
        break;
      case "didUnhide":
        lifecycle.notifyApplicationDidUnhide();
        break;
      default:
        console.warn(`app-lifecycle: unknown event ${event}`);
    }
  });
}

/**
 * Initialize action dispatch system.
 *
 * Registers a callback for Control frames and registers all built-in
 * handlers. Returns a disposer that unsubscribes any lifecycle
 * subscriptions installed here (currently the save-on-resign
 * subscription on `AppLifecycle`); callers that never tear the wiring
 * down can ignore the return value. Production does not call the
 * disposer; tests that re-initialize the action-dispatch wiring
 * should.
 *
 * The Control-frame `onFrame` unsubscribe is registered into the
 * disposer set like every other acquisition ([L27]).
 */
export function initActionDispatch(connection: TugConnection, deckManager: DeckManager): () => void {
  wiring = true;
  let dispose: () => void;
  try {
    dispose = wireActionDispatch(connection, deckManager);
  } finally {
    wiring = false;
  }
  remember({ registrar: "initActionDispatch", args: [connection, deckManager], dispose });
  return dispose;
}

function wireActionDispatch(
  connection: TugConnection,
  deckManager: DeckManager
): () => void {
  // Register Control frame callback; its unsubscribe joins `disposers`
  // below so the teardown fully unwires it ([L27]).
  const controlUnsub = connection.onFrame(FeedId.CONTROL, (payload: Uint8Array) => {
    try {
      const json = textDecoder.decode(payload);
      const data = JSON.parse(json) as Record<string, unknown>;
      dispatchAction(data);
    } catch (error) {
      console.error("initActionDispatch: failed to parse Control frame", error);
    }
  });

  // Register built-in handlers

  // eval: run a expression in the deck and hand the value back on
  // `eval-response`, keyed by the request id tugcast is blocking on.
  //
  // This is the seam `POST /api/eval` drives, and it is how a live instance can
  // be inspected and driven from outside — reading a store's real snapshot,
  // submitting a turn, checking what a surface actually rendered. tugcast has
  // always had its half (`eval_handler` in `server.rs`, `"eval-response"` in
  // `actions.rs`); without this handler the request went out and nothing ever
  // answered, so every call died on the 30s timeout.
  //
  // ask: a process outside the turn stream wants the developer's consent before
  // it does something disruptive. Unlike `eval` (below), this is NOT behind the
  // Diagnostics switch — it displays text and returns one of the caller's own
  // option ids, and a consent prompt that only works with Diagnostics on is no
  // consent prompt. tugcast clamps the caller's text and option count instead,
  // since it gave up the gate.
  //
  // The caller is blocked on the answer, so the store answers on every path
  // out, including "there is no session to show this on".
  registerAction("ask", (payload) => {
    pendingAskStore.receive(payload);
  });

  // The other end of `ask`'s lifecycle: tugcast resolved the question itself
  // (its timeout elapsed), so the dialog comes down without an answer frame.
  registerAction("ask-rescind", (payload) => {
    const requestId = payload.requestId;
    if (typeof requestId !== "string" || requestId.length === 0) return;
    pendingAskStore.rescind(requestId);
  });

  registerEvalAction(connection);

  // The setup wizard's answers: auth, install, version, host tools, logout.
  registerSetupActions();

  // logout: app-level "Log Out…" from the Tug menu (like show-card, not the
  // per-card run-card-command, since it must work with no card open). Opens
  // Configure Tug on its AI group, where the section asks; dropped while the
  // update wizard holds the app, as `configure-tug` is.
  registerAction("logout", () => {
    requestLogout();
  });

  // quit-application: ⌘Q, as the page's funnel takes it ahead of AppKit. The
  // same request the Quit item's page call makes.
  registerAction("quit-application", () => requestQuit());

  // setup: app-level "Configure Tug…", from the Tug menu or a button that leads
  // there, on the group of sections it names. ConfigureTugRequest stops any live
  // turns and then opens the panel.
  //
  // Dropped outright while the update wizard holds the app ([B04]). The menu
  // item is dark for the same span, so this is the palette's and the control
  // frame's half of one rule — an action that raised a second app-modal over
  // the first would stack them, which is the thing Spec S02 forbids.
  registerAction("configure-tug", (payload) => {
    if (appModalStore.isOpenFor("update-tug")) return;
    requestConfigureTug(parseSetupGroup(payload.group));
  });

  // reload: Reload page with dedup guard.
  // prepareForReload() saves+flushes with a normal fetch and sets reloadPending
  // on DeckManager so the beforeunload handler skips the redundant keepalive
  // flush (which fails in WKWebView during page navigation with CORS errors).
  registerAction("reload", () => {
    if (state.reloadPending) return;
    state.reloadPending = true;
    deckManager.prepareForReload().then(() => {
      location.reload();
    });
  });

  // set-theme: Switch the active theme via TugThemeProvider.
  // Accepts any string theme name — validation is delegated to the theme provider,
  // which fetches CSS via middleware and handles 404s gracefully. [D07]
  // The Swift AppDelegate sends this action from the Theme submenu.
  registerAction("set-theme", (payload) => {
    const theme = payload.theme;
    if (typeof theme !== "string") {
      console.warn("set-theme: invalid theme", payload);
      return;
    }
    if (state.themeSetter) {
      state.themeSetter(theme);
    } else {
      console.warn("set-theme: theme setter not registered yet");
    }
  });

  // next-theme: Advance to the next shipped theme (wrapping around).
  // Uses SHIPPED_THEME_NAMES to determine order and the registered theme getter to
  // read the current theme. Falls back to the base theme if the getter is not yet
  // registered or the current theme is not in the shipped list.
  registerAction("next-theme", () => {
    const currentTheme = state.themeGetter ? state.themeGetter() : SHIPPED_THEME_NAMES[0];
    const idx = SHIPPED_THEME_NAMES.indexOf(currentTheme);
    const nextIdx = idx === -1 ? 0 : (idx + 1) % SHIPPED_THEME_NAMES.length;
    const nextTheme = SHIPPED_THEME_NAMES[nextIdx];
    if (state.themeSetter) {
      state.themeSetter(nextTheme);
    } else {
      console.warn("next-theme: theme setter not registered yet");
    }
  });

  // apply-theme-to-all-workspaces: every workspace takes the current
  // workspace's theme. Nothing on screen changes — the current workspace
  // already wears it — so this is a record write and nothing else.
  registerAction("apply-theme-to-all-workspaces", () => {
    deckManager.applyThemeToAllSpaces();
  });

  // reload-all-modules: the host rebuilds (with Hot Module Reload off) and
  // reloads every page; the deck only asks.
  registerAction("reload-all-modules", () => {
    if (hostAvailable(reloadAllModulesToHost)) {
      postToHost(reloadAllModulesToHost, {});
    }
  });

  // source-tree: Call WKScriptMessageHandler bridge if available
  registerAction("source-tree", () => {
    console.info("source-tree: triggering source tree picker");
    if (hostAvailable(sourceTreeToHost)) {
      postToHost(sourceTreeToHost, {});
    } else {
      console.info("source-tree: WKScriptMessageHandler bridge not available");
    }
  });

  // toggle-jots / toggle-cards / toggle-overview: the three-state sidebar
  // shortcut over one CARD — show-and-activate, activate, hide
  // ({@link toggleSidebarCard}). Fired by the Swift menu's "Show Jots", "Show
  // Cards" and "Show Overview" rows, which carry no default chord: the keyboard
  // addresses the rails instead (`toggle-rail` below).
  registerAction("toggle-jots", () => {
    toggleSidebarCard(deckManager, JOTS_CARD_ID);
  });

  registerAction("toggle-arcs", () => {
    toggleSidebarCard(deckManager, ARCS_CARD_ID);
  });

  registerAction("toggle-cards", () => {
    toggleSidebarCard(deckManager, CARDS_CARD_ID);
  });

  registerAction("toggle-layout", () => {
    toggleSidebarCard(deckManager, LAYOUT_CARD_ID);
  });

  registerAction("toggle-overview", () => {
    toggleSidebarCard(deckManager, OVERVIEW_CARD_ID);
  });

  registerAction("toggle-lookout", () => {
    toggleSidebarCard(deckManager, LOOKOUT_CARD_ID);
  });

  // toggle-rail: the Maker ▸ Show Left/Right Rail round-trip, the same
  // bare-name / parameterized-id shape the Go to Slot row uses. The host's one
  // wire name hands off to `toggle-rail:left` / `toggle-rail:right`, so the
  // menu item and the ⌃⌘ arrow end at ONE handler on the canvas — which is
  // where the ladder can see the deck's sides.
  registerAction(TUG_ACTIONS.TOGGLE_RAIL, (payload) => {
    const side = payload.value;
    if (!isSidebarSide(side)) {
      console.warn(`${TUG_ACTIONS.TOGGLE_RAIL}: invalid side`, payload);
      return;
    }
    dispatchCommand(`${TUG_ACTIONS.TOGGLE_RAIL}:${side}`);
  });

  // reveal-arcs: show the Arcs rail and bring the keyboard to it, never
  // hide it.
  // What a link means, as distinct from what a shortcut means — an arc chip
  // on an Overview post promises to reveal the arc, and a toggle would take
  // the rail away from a reader who already had it open.
  registerAction(TUG_ACTIONS.REVEAL_ARCS, () => {
    revealSidebarCard(deckManager, ARCS_CARD_ID);
  });

  // next/previous-keyboard-focus: move the keyboard focus ring one stop, the
  // View menu's face for what ⇥ / ⇧⇥ do. Both doors run the one performer.
  registerAction(TUG_ACTIONS.NEXT_KEYBOARD_FOCUS, () => {
    advanceKeyViewFocus(getFocusManager(), 1);
  });
  registerAction(TUG_ACTIONS.PREVIOUS_KEYBOARD_FOCUS, () => {
    advanceKeyViewFocus(getFocusManager(), -1);
  });

  // cycle-focus-mode: the ⌥⇥ gesture. It acts on whatever owns the keyboard
  // RIGHT NOW, which is the focus mode — not on whichever card is frontmost.
  //
  // At the base mode the key card is asked first, because a card with a cycle
  // scope wants the toggle at its own responder: the session card pushes its
  // cycle mode and seeds its commit-home there. A card that registers no
  // handler (a rail card, a diff card, anything Class-B) reports unhandled, and
  // the deck-level meaning below stands in — flip the bit, seed a ring.
  //
  // While a floating surface holds a trapped mode, the key card is the WRONG
  // target and asking it is actively destructive. The card behind the surface
  // answers, enters its own cycle, and moves the key view into itself; DOM
  // focus lands somewhere that is neither inside the floating panel nor on the
  // engine key sink, and the surface's own blur-dismiss closes it. The gesture
  // then reads as "⌥⇥ makes Open Quickly disappear". So a non-base mode never
  // consults the card: the toggle applies to the mode that is up, and the ring
  // seeds among ITS stops.
  //
  // It lives on the command rather than in the key pipeline because ⌥⇥ is not
  // the only door. The View menu item and the palette dispatch the same
  // command id, and a tier sited at one door is a gesture that works from that
  // door alone.
  registerAction(TUG_ACTIONS.CYCLE_FOCUS_MODE, cycleFocusMode);

  // set-imposition: choose the deck's N-up arrangement, or turn it off.
  // Dispatched by the Layout card's kind picker. `kind: null` clears
  // it, freezing every imposed pane where the user last saw it.
  registerAction("set-imposition", (payload) => {
    const kind = payload.kind;
    if (kind !== null && !isImpositionKind(kind)) {
      console.warn("set-imposition: missing or invalid kind", payload);
      return;
    }
    deckManager.setImposition(kind);
  });

  // set-card-width: set one content pane's width to a named preset. Dispatched
  // by the pane title bar's width popup, which addresses the pane by id rather
  // than relying on which card is focused — the popup you opened is the pane
  // you meant.
  registerAction(TUG_ACTIONS.SET_CARD_WIDTH, (payload) => {
    const preset = payload.preset;
    if (!isContentWidth(preset)) {
      console.warn("set-card-width: missing or invalid preset", payload);
      return;
    }
    // Card-addressed and plural, or pane-addressed and single. The title bar's
    // width popup names a pane, because that is what it sits on; the ⌃⌘-digit
    // chord names the layout selection, which is cards. The plural path
    // commits all of the widths at once for the settle's sake.
    if (Array.isArray(payload.cardIds)) {
      const cardIds = payload.cardIds.filter(
        (id): id is string => typeof id === "string",
      );
      if (cardIds.length !== payload.cardIds.length) {
        console.warn("set-card-width: invalid cardIds", payload);
        return;
      }
      deckManager.setCardWidths(cardIds, preset);
      return;
    }
    const paneId = payload.paneId;
    if (typeof paneId !== "string") {
      console.warn("set-card-width: missing or invalid paneId", payload);
      return;
    }
    deckManager.setPaneWidth(paneId, preset);
  });

  // fill-card-height: give one slotted card its run's full height again.
  // Dispatched by the Fill Height row of the pane title bar's width popup,
  // which addresses the pane by id for the reason `set-card-width` does.
  registerAction(TUG_ACTIONS.FILL_CARD_HEIGHT, (payload) => {
    const paneId = payload.paneId;
    if (typeof paneId !== "string") {
      console.warn("fill-card-height: missing or invalid paneId", payload);
      return;
    }
    deckManager.fillPaneHeight(paneId);
  });

  // set-card-folded: write one card's pane into or out of the folded
  // form ([P02], Spec S01). Card-addressed rather than pane-addressed because
  // every door — the Z2 fold control, View ▸ Fold Card, and
  // ⌃⌘Y — knows which card it is about and not which pane holds it. The
  // validation shape is `set-card-width`'s: warn
  // and return rather than throw, because a malformed payload is a caller's
  // defect and taking the deck down over one helps nobody.
  registerAction(TUG_ACTIONS.SET_CARD_FOLDED, (payload) => {
    const cardId = payload.cardId;
    if (typeof cardId !== "string") {
      console.warn("set-card-folded: missing or invalid cardId", payload);
      return;
    }
    const folded = payload.folded;
    if (typeof folded !== "boolean") {
      console.warn("set-card-folded: missing or invalid folded", payload);
      return;
    }
    // An unfold made for a shade carries the shade's claim, and the two land
    // in one commit: the slot settles once, straight to the division that
    // holds the shade, rather than opening the card at its old size and then
    // growing it.
    const shadePx = payload.shadePx;
    if (!folded && typeof shadePx === "number" && Number.isFinite(shadePx)) {
      deckManager.unfoldCardForShade(cardId, shadePx);
      return;
    }
    deckManager.setCardFolded(cardId, folded);
  });

  // set-bullseye: put one named pane in bullseye, or take it out when it is
  // already there. Dispatched by the pane title bar's target button, which
  // addresses the pane by id — the button you pressed is the pane you meant —
  // and by `toggle-bullseye` once the canvas has resolved which pane the
  // selection is in. Rails included: a rail's place on the edge is reserved
  // while it holds the posture, so it returns to it on exit.
  registerAction(TUG_ACTIONS.SET_BULLSEYE, (payload) => {
    const paneId = payload.paneId;
    if (typeof paneId !== "string") {
      console.warn("set-bullseye: missing or invalid paneId", payload);
      return;
    }
    deckManager.toggleBullseye(paneId);
  });

  // set-content-width: choose the width content cards read at across the whole
  // deck. Dispatched by the Layout card's width picker. It lands on
  // every content pane at once, which is what makes it the deck's width rather
  // than a seed for the next card the user opens.
  registerAction(TUG_ACTIONS.SET_CONTENT_WIDTH, (payload) => {
    const preset = payload.preset;
    if (!isContentWidth(preset)) {
      console.warn("set-content-width: missing or invalid preset", payload);
      return;
    }
    deckManager.setContentWidth(preset);
  });

  // set-gap: choose the deck's card gap. Dispatched by the Layout card's Gap
  // row; one commit moves every imposed frame, the rails, and the margins.
  registerAction(TUG_ACTIONS.SET_GAP, (payload) => {
    const preset = payload.preset;
    if (!isGapPreset(preset)) {
      console.warn("set-gap: missing or invalid preset", payload);
      return;
    }
    deckManager.setGap(preset);
  });

  // set-imposition-layout: choose whether slots resolve as band fractions (fit)
  // or as positions in a strip (flow). Dispatched by the Layout card's
  // Layout group. Orthogonal to the kind: the deck keeps its N-up rule and
  // every card keeps its slot, and only what a slot MEANS changes.
  registerAction(TUG_ACTIONS.SET_IMPOSITION_LAYOUT, (payload) => {
    const layout = payload.layout;
    if (!isImpositionLayout(layout)) {
      console.warn("set-imposition-layout: missing or invalid layout", payload);
      return;
    }
    deckManager.setImpositionLayout(layout);
  });

  // set-resize-slot: choose whether an edge resize keeps an imposed card in its
  // slot or releases it into free pixels. No surface dispatches it: the rule
  // rests at "keep" and is not offered to the user. A rule for later
  // gestures; nothing moves when it changes.
  registerAction(TUG_ACTIONS.SET_RESIZE_SLOT, (payload) => {
    const resizeSlot = payload.resizeSlot;
    if (!isResizeSlot(resizeSlot)) {
      console.warn("set-resize-slot: missing or invalid resizeSlot", payload);
      return;
    }
    deckManager.setResizeSlot(resizeSlot);
  });

  // set-sidebar-side: choose the side of the deck a sidebar card holds — the
  // other axis of the imposition. Dispatched by the Layout card, one
  // control per registered sidebar card.
  registerAction(TUG_ACTIONS.SET_SIDEBAR_SIDE, (payload) => {
    const componentId = payload.componentId;
    const side = payload.side;
    if (typeof componentId !== "string" || !isSidebarSide(side)) {
      console.warn(
        "set-sidebar-side: missing or invalid componentId/side",
        payload,
      );
      return;
    }
    deckManager.setSidebarSide(componentId, side);
  });

  // set-sidebar-open: show or hide a sidebar card outright. Dispatched by the
  // Layout card's per-card row. Deliberately NOT the three-state
  // toggle: that one is a summons and moves the keyboard; this one states
  // where things stand, and a settings row that stole focus on every press
  // would make the section unusable from the keyboard.
  registerAction(TUG_ACTIONS.SET_SIDEBAR_OPEN, (payload) => {
    const componentId = payload.componentId;
    const open = payload.open;
    if (typeof componentId !== "string" || typeof open !== "boolean") {
      console.warn(
        "set-sidebar-open: missing or invalid componentId/open",
        payload,
      );
      return;
    }
    if (open) {
      deckManager.showSidebarPane(componentId);
    } else {
      deckManager.hideSidebarPane(componentId);
    }
  });

  // set-slot-mode: stack or split the cards sharing one numbered slot.
  // Dispatched by the title bar's stack badge menu, the Layout card's
  // place toggles, and ⌃⌘/. A slot is a stack or a split — all of its
  // members participate, which is why the payload names a slot rather than a
  // pair of cards.
  registerAction(TUG_ACTIONS.SET_SLOT_MODE, (payload) => {
    const slot = payload.slot;
    const mode = payload.mode;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0) {
      console.warn("set-slot-mode: missing or invalid slot", payload);
      return;
    }
    if (!isSlotMode(mode)) {
      console.warn("set-slot-mode: missing or invalid mode", payload);
      return;
    }
    deckManager.setSlotMode(slot, mode);
  });

  // equalize-slot: divide a split slot's run equally again. Dispatched by
  // the stack badge menu. The slot's mode and member order survive — only the
  // division is rewritten.
  registerAction(TUG_ACTIONS.EQUALIZE_SLOT, (payload) => {
    const slot = payload.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0) {
      console.warn("equalize-slot: missing or invalid slot", payload);
      return;
    }
    deckManager.equalizeSlot(slot);
  });

  // equalize-heights: ⌃⌘E and View ▸ Equalize Heights. Selection-relative,
  // so the round-trip through `dispatchCommand` puts "which slot" on the
  // canvas, where the chord lands too — the shape toggle-slot-split takes.
  registerAction(TUG_ACTIONS.EQUALIZE_HEIGHTS, () => {
    dispatchCommand(TUG_ACTIONS.EQUALIZE_HEIGHTS);
  });

  // equalize-all-heights: ⌥⇧⌘E and View ▸ Equalize All Heights. Every split
  // slot at once; it names no card, so nothing needs resolving.
  registerAction(TUG_ACTIONS.EQUALIZE_ALL_HEIGHTS, () => {
    deckManager.equalizeAllSlots();
  });

  // resize-sidebars-to-fit: stand every rail's cards at the heights their
  // content asks for, once. Dispatched by ⌥⇧⌘S and the View menu row, and
  // by nothing else — the result is a division like any the hand makes, and
  // no resize, content change or membership change re-runs it ([B07]).
  registerAction(TUG_ACTIONS.RESIZE_SIDEBARS_TO_FIT, () => {
    deckManager.resizeSidebarsToFit();
  });

  // toggle-sidebars: clear both of the deck's edges, or put back what the last
  // clearing took away ({@link toggleSidebars}). Dispatched by ⌃⌘S and the
  // Window row that stands above Resize Sidebars to Fit — the two verbs about
  // the rails as a whole, next to each other.
  registerAction(TUG_ACTIONS.TOGGLE_SIDEBARS, () => {
    toggleSidebars(deckManager);
  });

  // assign-slot: put a card's pane at a numbered position in the active
  // imposition. Dispatched by ⌘1..⌘9 on the deck canvas, by a card's masthead slot
  // badge, and by the same badge on the Cards card's rows. `slot` is 0-based
  // (the badge renders 1-based).
  //
  // The assignment always flashes the card's pane, including when the card was
  // already in the slot the caller named. A chord that lands on the slot the
  // frontmost card already holds moves nothing, and without the flash it is
  // indistinguishable from a chord that did not land at all — so the flash is
  // the gesture's receipt, not a decoration on the motion ([P04], [L06]).
  registerAction("assign-slot", (payload) => {
    // One card or several, through one door. `cardIds` is what the ⌘-digit
    // chord sends once the deck has a layout selection; `cardId` is a slot
    // badge's single-card shape. Both land in the batched mutator, which
    // commits the whole group's geometry once — a notify per card would
    // re-arm the FLIP settle mid-flight and break the motion.
    const raw = Array.isArray(payload.cardIds)
      ? payload.cardIds
      : [payload.cardId];
    const cardIds = raw.filter((id): id is string => typeof id === "string");
    if (cardIds.length === 0 || cardIds.length !== raw.length) {
      console.warn("assign-slot: missing or invalid cardId(s)", payload);
      return;
    }
    const slot = payload.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0) {
      console.warn("assign-slot: missing or invalid slot", payload);
      return;
    }
    deckManager.assignCardsToSlots(cardIds.map((cardId) => ({ cardId, slot })));
    // Read the panes back AFTER the call: a card pulled out of a tab group
    // lands in a pane that did not exist before it. `slot` being set is what
    // separates an assignment that happened from one the mutator refused (no
    // imposition, sidebar host) — a refusal must not flash.
    const panes = deckManager.getSnapshot().panes;
    const flashed = new Set<string>();
    for (const cardId of cardIds) {
      const landed = panes.find((p) => p.cardIds.includes(cardId));
      if (landed?.slot === undefined || flashed.has(landed.id)) continue;
      flashed.add(landed.id);
      flashPaneBorder(landed.id);
    }
  });

  // nudge-slot-selection: move every named card one slot along the
  // arrangement. The relative sibling of `assign-slot`, and a separate door
  // rather than a payload on that one because the two differ in what success
  // looks like: an absolute assign always flashes, because landing on the slot
  // you were already in is otherwise indistinguishable from a chord that never
  // arrived, while a nudge that took has moved the deck and needs no receipt
  // beyond the motion ([P08]). What a nudge flashes is the REFUSAL.
  //
  // Cards with no slot of their own drop out rather than refusing the gesture —
  // a card in a tab group travels with its host and has no independent place to
  // be nudged from. A selection made entirely of those has nothing to move, and
  // says so in the dev log rather than dying silently.
  registerAction("nudge-slot-selection", (payload) => {
    const raw = Array.isArray(payload.cardIds) ? payload.cardIds : [];
    const cardIds = raw.filter((id): id is string => typeof id === "string");
    if (cardIds.length === 0 || cardIds.length !== raw.length) {
      console.warn("nudge-slot-selection: missing or invalid cardIds", payload);
      return;
    }
    const delta = payload.delta;
    if (delta !== -1 && delta !== 1) {
      console.warn("nudge-slot-selection: delta must be -1 or 1", payload);
      return;
    }

    const panes = deckManager.getSnapshot().panes;
    const entries: { cardId: string; slot: number }[] = [];
    for (const cardId of cardIds) {
      const host = panes.find((p) => p.cardIds.includes(cardId));
      if (host?.slot === undefined) continue;
      entries.push({ cardId, slot: host.slot + delta });
    }
    if (entries.length === 0) {
      tugDevLogStore.debug("nudge-slot", "no slotted card in the selection", {
        cardIds: cardIds.length,
        delta,
      });
      return;
    }

    // The clamp lives in the mutator, so every caller gets the group rule: one
    // member already against the edge in the travel direction refuses the whole
    // nudge, and the selection keeps the arrangement the user was moving.
    const result = deckManager.assignCardsToSlots(entries);
    if (result.ok) return;
    if (result.blockedCardId !== undefined) {
      flashCardPane(deckManager, result.blockedCardId);
      return;
    }
    tugDevLogStore.debug("nudge-slot", "refused with nothing to blame", {
      cardIds: cardIds.length,
      delta,
    });
  });

  // focus-session-card: activate a specific card (front its pane + promote the
  // responder chain) and flash its title bar once. Dispatched by a Cards card
  // session monitor row on click ([P04]). Like `focus-pane` it routes through
  // `transferFocusForActivation` so the activation fires the full
  // will/didDeactivate + will/didActivate transition; the flash is pure
  // appearance (a CSS class toggled on the pane header DOM, removed on
  // `animationend`), never React state ([L06]).
  //
  // The ring lights in the press's own task, whether or not the raise armed a
  // settle. A ring that waited for the strip to stop answered a press at once,
  // late, or not at all according to whether the press moved the arrangement;
  // the ring moves only `opacity`, so lighting it inside the motion costs the
  // motion nothing.
  const focusSessionCard = (verb: string, cardId: unknown): cardId is string => {
    if (typeof cardId !== "string") {
      console.warn(`${verb}: missing or invalid cardId`, cardId);
      return false;
    }
    let pane = deckManager
      .getSnapshot()
      .panes.find((p) => p.cardIds.includes(cardId));
    if (!pane) {
      // The card may be in a PARKED workspace — a row in an expanded inactive
      // workspace is exactly such a click ([P09]). Go there first, and then
      // front it: the pane exists in the rendered deck from the moment
      // `activateSpace` commits, so the re-read below finds it.
      const spaceId = deckManager.spaceOf(cardId);
      if (spaceId !== null) {
        deckManager.activateSpace(spaceId);
        pane = deckManager
          .getSnapshot()
          .panes.find((p) => p.cardIds.includes(cardId));
      }
    }
    if (!pane) {
      console.warn(`${verb}: no pane holds card "${cardId}"`);
      return false;
    }
    raiseCard(deckManager, cardId);
    flashPaneBorder(pane.id);
    perfMark("tug:action-end");
    // Where the action's own work landed relative to the task boundaries
    // after it — and the scheduling is asked for rather than unconditional,
    // because a microtask and a zero timer queued inside the gesture's task
    // for a mark nobody will read is a task competing with the settle's own
    // first frame ([F08]).
    if (marksEnabled()) {
      queueMicrotask(() => perfMark("tug:action-microtask"));
      window.setTimeout(() => perfMark("tug:action-next-task"), 0);
    }
    return true;
  };
  registerAction("focus-session-card", (payload) => {
    // A checks-finished notification for a PR no open card is tied to names
    // the Lookout card by its registry id: reveal it in its sidebar.
    if (payload.cardId === LOOKOUT_CARD_ID) {
      revealSidebarCard(deckManager, LOOKOUT_CARD_ID);
      return;
    }
    if (!focusSessionCard("focus-session-card", payload.cardId)) return;
    if (typeof payload.revealAt === "number") deliverMoment(payload.cardId, payload.revealAt);
  });
  // bring-session-card: an arc was opened in the Cycles & Arcs sidebar card,
  // and its session comes to the user. While a card stands in bullseye the
  // session's takes the center in its place, in the one commit that raises it;
  // otherwise it is raised. `focus` hands it the keyboard, which a click asks
  // for and a key does not: then it comes forward under the card the user is
  // in. A card in another workspace is gone to, and stands there already
  // raised, and centered, in the cut.
  registerAction("bring-session-card", (payload) => {
    const { cardId } = payload;
    if (typeof cardId !== "string") {
      console.warn("bring-session-card: missing or invalid cardId", payload);
      return;
    }
    const brought = {
      focus: payload.focus === true,
      bullseye: deckManager.getBullseyePaneId() !== null,
    };
    const holds = () => deckManager.getSnapshot().panes.find((p) => p.cardIds.includes(cardId));
    if (holds() === undefined) {
      const spaceId = deckManager.spaceOf(cardId);
      if (spaceId !== null) deckManager.activateSpace(spaceId, undefined, { cardId, ...brought });
    }
    const pane = holds();
    if (pane === undefined) {
      console.warn(`bring-session-card: no pane holds card "${cardId}"`);
      return;
    }
    if (brought.focus) {
      transferFocusForActivation({
        outgoingCardId: deckManager.getFirstResponderCardId(),
        incomingCardId: cardId,
        store: deckManager,
        commitMutation: () => deckManager.bringCard(cardId, brought),
        deferCommit: mayDeferCommit(deckManager, cardId),
      });
    } else {
      deckManager.bringCard(cardId, brought);
    }
    flashPaneBorder(pane.id);
  });
  // reveal-session-changes: the raise above, then the card's Changes shade —
  // the room a surface showing that card's arc opens ([D152]). The reveal is
  // sent to the card's content wherever it lives, so a surface in one body
  // opens the shade of a card in another.
  registerAction("reveal-session-changes", (payload) => {
    const cardId = payload.cardId;
    if (!focusSessionCard("reveal-session-changes", cardId)) return;
    sendToCardContent(cardId, TUG_ACTIONS.REVEAL_CHANGES);
  });
  // seed-command-in-card: a body's Start (the Cycles & Arcs card's) leaving a
  // slash command in another card's prompt, unsent. A body can address only
  // its own card, so the shell is asked: front and ring the card, then hand
  // the command to its page.
  registerAction(SEED_COMMAND_IN_CARD, (payload) => {
    const { name, args } = payload;
    if (typeof name !== "string" || typeof args !== "string") {
      console.warn(`${SEED_COMMAND_IN_CARD}: missing or invalid name/args`, payload);
      return;
    }
    if (!focusSessionCard(SEED_COMMAND_IN_CARD, payload.cardId)) return;
    if (!deliverSeedCommand(payload.cardId, name, args)) {
      console.warn(`${SEED_COMMAND_IN_CARD}: card "${payload.cardId}" has no session to take it`);
    }
  });
  // hand-to-session: the Lookout card's hand-off of a failed check. The
  // prompt goes to the composer of the card on the PR's linked session,
  // fronted and rung, unsent; with no such card on the deck, a new session
  // opens in the PR's project holding the same prompt, unsent. The Lookout
  // card is a body, which can reach no other card, so the shell is asked.
  // Every refusal is a bulletin in words ([L31]), never only a log line.
  registerAction(HAND_TO_SESSION, (payload) => {
    const refuse = (words: string, detail: unknown): void => {
      console.warn(`${HAND_TO_SESSION}: ${words}`, detail);
      bulletin(words, { tone: "caution" });
    };
    const hand = parseHand(payload);
    if (hand === null) {
      refuse(HAND_REFUSALS.unreadable, payload);
      return;
    }
    const route = handRoute(hand, cardIdForLine, cardIdForSession);
    if (route.kind === "card") {
      if (!focusSessionCard(HAND_TO_SESSION, route.cardId)) {
        refuse(HAND_REFUSALS.noCard, route.cardId);
        return;
      }
      if (!deliverSeedPrompt(route.cardId, hand.prompt)) {
        refuse(HAND_REFUSALS.noSession, route.cardId);
      }
      return;
    }
    if (route.kind === "new") {
      dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, { prompt: hand.prompt, projectDir: route.projectDir });
      return;
    }
    refuse(HAND_REFUSALS.nowhere, payload);
  });
  // reveal-settings: open or raise the Settings card and show a section of
  // it. The request is parked until a Settings card is mounted — in this
  // document, or, when the card is a body, through the consumer the shell
  // holds for it — so a bulletin in any page lands the reader on the section
  // it named ([P17]).
  registerAction("reveal-settings", (payload) => {
    const section = payload.section;
    if (typeof section !== "string" || !SETTINGS_SECTION_IDS.includes(section as SettingsSectionId)) {
      console.warn("reveal-settings: missing or unknown section", payload);
      return;
    }
    dispatchCommand(TUG_ACTIONS.SHOW_SETTINGS);
    requestSettingsReveal(section as SettingsSectionId);
  });
  // close-card / close-pane-by-id / delete-space-confirmed: a list's gestures that destroy
  // other cards, run here because this page holds those cards' close guards
  // and responders, whichever page the list is in.
  registerAction("close-card", (payload) => {
    const { cardId, spaceId } = payload;
    if (typeof cardId !== "string" || typeof spaceId !== "string") {
      console.warn("close-card: missing cardId or spaceId", payload);
      return;
    }
    closeCard(cardId, spaceId);
  });
  registerAction("close-pane-by-id", (payload) => {
    const { paneId, activeCardId, spaceId } = payload;
    if (typeof paneId !== "string" || typeof activeCardId !== "string" || typeof spaceId !== "string") {
      console.warn("close-pane-by-id: missing paneId, activeCardId or spaceId", payload);
      return;
    }
    closePane(paneId, activeCardId, spaceId);
  });
  registerAction("delete-space-confirmed", (payload) => {
    const { spaceId } = payload;
    if (typeof spaceId !== "string") {
      console.warn("delete-space-confirmed: missing spaceId", payload);
      return;
    }
    void deleteSpace(spaceId);
  });

  // resume-session: open a fresh session card and restore a session into it.
  // The counterpart of `focus-session-card` for a session no card holds —
  // dispatched by the session identity menu, whose one item reads "Show
  // Session" or "Resume Session" depending on which of the two applies.
  //
  // The card is created first and restored into second, which is the same
  // order startup restore uses ([L27] disposal aside): `fireRestore` only
  // needs a card id to key its expectation on, and the card mounts on the
  // restoring placeholder because the registry entry is what that placeholder
  // reads.
  //
  // Placement is the deck's one opening rule, anchored on the card whose menu
  // named the session. `originCardId` is the menu's host card, which is the
  // card the reader is pointing at even when the right-click has not moved
  // first responder; the deck falls back to the first responder itself when
  // the host holds no slot — a menu mounted in a rail, say.
  registerAction(TUG_ACTIONS.RESUME_SESSION, (payload) => {
    const sessionId = payload.sessionId;
    const projectDir = payload.projectDir;
    if (typeof sessionId !== "string" || typeof projectDir !== "string") {
      console.warn("resume-session: missing sessionId or projectDir", payload);
      return;
    }
    const outgoing = deckManager.getFirstResponderCardId();
    const origin =
      typeof payload.originCardId === "string" ? payload.originCardId : null;
    // Save-before-activation ([L23]): `addCard` activates the fresh card
    // directly, so the surface that dispatched this — the identity row's
    // menu, mounted in some other card — must bank its focus bag first.
    if (outgoing !== null) deckManager.invokeSaveCallback(outgoing);
    const cardId = deckManager.addCard("session", undefined, {
      origin,
      opening: "bound",
    });
    if (cardId === null) {
      console.warn("resume-session: no session card registration");
      return;
    }
    // The same ring a raise draws, for the same reason: the answer to the
    // gesture is a card somewhere else on the deck, and the eye has to be
    // told where ([P04]).
    flashCardPane(deckManager, cardId);
    // A Join… on an arc whose bound card was closed: park the reveal against
    // the new card BEFORE the restore fires, since the binding can land
    // inside the same tick, and send it once the card wears the arc.
    const revealJoin = joinRevealRequestOf(payload.revealJoin);
    if (revealJoin !== null) parkJoinReveal(cardId, revealJoin);
    fireRestore(cardId, sessionId, projectDir, connection, "restore-open");
    // After the hand-off, so the moment is held for the card's own page.
    if (typeof payload.revealAt === "number") deliverMoment(cardId, payload.revealAt);
  });

  // open-in-new-session: open a fresh Session card on the originating card's
  // project and leave the command or prompt in its composer, unsent. Running
  // it, and choosing the model it runs on, is the user's act in the new card.
  //
  // It is the resume-session gesture with a spawn where the restore is: the
  // card is added first and the session fired into it second, placed by the
  // deck's opening rule from the card whose menu named the command, and
  // flashed, because
  // the answer to the gesture is a card somewhere else on the deck and the
  // eye has to be told where ([P04]).
  //
  // Never a rotation on the originating card. The wheel could put a fresh
  // session on this card at the turn's end with a prompt, but that would end
  // a transcript the reader may still be reading, for work no arc has bound
  // yet ([B06]).
  //
  // The command itself rides no wire field: it is stashed against the new
  // card id and parked in the card's own composer once the binding lands. The
  // opening prompt on `session_command` belongs to the wheel's rotations and
  // stays absent on everything the deck originates ([B07]).
  //
  // A prompt offer opens its card through here too: `prompt` in place of
  // `name` is a plain prompt, left in the composer as written.
  registerAction(TUG_ACTIONS.OPEN_IN_NEW_SESSION, (payload) => {
    const prompt = typeof payload.prompt === "string" && payload.prompt.trim() !== "" ? payload.prompt : null;
    const name = prompt !== null ? "" : payload.name;
    if (typeof name !== "string" || (prompt === null && name === "")) {
      console.warn("open-in-new-session: missing name", payload);
      return;
    }
    const args = prompt ?? (typeof payload.args === "string" ? payload.args : "");
    const outgoing = deckManager.getFirstResponderCardId();
    const origin =
      typeof payload.originCardId === "string" ? payload.originCardId : null;
    // The new card opens on the SAME project as the card the command was
    // read in — a command about this project's files run against another
    // one is worse than no card at all. The origin's binding first, the
    // focused card's second, the same order the deck anchors placement in.
    // A surface that knows the command's own project names it, and it wins:
    // a cycle's Start names its cycle's checkout.
    const projectDir =
      (typeof payload.projectDir === "string" && payload.projectDir !== ""
        ? payload.projectDir
        : undefined) ??
      (origin === null
        ? undefined
        : cardSessionBindingStore.getBinding(origin)?.projectDir) ??
      (outgoing === null
        ? undefined
        : cardSessionBindingStore.getBinding(outgoing)?.projectDir);
    if (projectDir === undefined || projectDir === "") {
      console.warn("open-in-new-session: no project to open on", payload);
      return;
    }
    // Save-before-activation ([L23]): `addCard` activates the fresh card, so
    // the surface that dispatched this banks its focus bag first.
    if (outgoing !== null) deckManager.invokeSaveCallback(outgoing);
    const cardId = deckManager.addCard("session", undefined, {
      origin,
      opening: "bound",
    });
    if (cardId === null) {
      console.warn("open-in-new-session: no session card registration");
      return;
    }
    flashCardPane(deckManager, cardId);
    // Stashed BEFORE the spawn: the binding can land inside the same tick,
    // and a drain that found nothing would open a card that sits empty
    // wearing every sign of being about to do something.
    stashOpeningCommand(cardId, {
      name,
      args,
      ...(prompt !== null ? { prompt: true } : {}),
    });
    fireFreshSpawn(cardId, crypto.randomUUID(), projectDir, connection, "restore-open");
  });

  // show-card: Show a card by componentId. The Swift app menu sends
  // show-card for "settings" / "about" (app-level singletons), for
  // "mockup-home" (the Mockups index, from the Maker or File menu), and for
  // "session" (New Session Card, ⌘N). Singleton components reuse an existing
  // card of that type (raising it to z-top) instead of spawning a
  // duplicate; every other component — notably "session" — adds a fresh
  // card each time, so ⌘N always opens a new session card. The about
  // invocation additionally carries the app's build identity (version,
  // build, commit, branch, profile, copyright), parked in appInfoStore
  // for the About card to read. A fresh card is placed from
  // `originCardId` when the payload names one — the Mockups index sends its
  // own id, so a mockup opens beside the index rather than at the deck's
  // choice.
  //
  // A new session opens on Choose Session or straight in a project, as the
  // user told setup. `choose: true` always gets Choose Session, for a control
  // that offers exactly that.
  //
  // The Mockups index is a singleton for the same reason the others are: a
  // second index onto the same list is never the thing anyone wanted.
  const SINGLETON_CARDS = new Set(["about", "settings", "keyboard", "mockup-home"]);
  registerAction("show-card", (payload) => {
    const component = payload.component;
    if (typeof component !== "string") {
      console.warn("show-card: missing or invalid component parameter", payload);
      return;
    }
    if (component === "about") {
      appInfoStore.setFromPayload(payload);
    }
    // The Help menu's document items: one card per document, so the document is
    // the key, not the component.
    if (component === "help") {
      const doc = payload.document;
      if (!isHelpDocName(doc)) {
        console.warn("show-card: help needs a document of features, getting-started, recipes, glossary or release-notes", payload);
        return;
      }
      openHelpInCard(deckManager, { doc }, originOf(payload));
      return;
    }
    if (SINGLETON_CARDS.has(component)) {
      deckManager.showSingletonCard(component);
    } else if (component === "session" && payload.choose !== true) {
      openNewSession(deckManager, originOf(payload));
    } else {
      deckManager.addCard(component, undefined, { origin: originOf(payload) });
    }
  });

  // open-diff: pop a diff descriptor out into a Diff card. Descriptor-keyed
  // reuse — a card already showing the same descriptor is activated;
  // otherwise a new Diff card is created seeded with it. Dispatched by the
  // changeset card's per-file and whole-entry pop-out affordances.
  //
  // `originCardId`, on this and on open-commit, is the card the gesture was
  // made in — a menu's host, a pill's card — which the new card is placed
  // from ahead of the first responder.
  registerAction(TUG_ACTIONS.OPEN_DIFF, (payload) => {
    const descriptor = payload.descriptor;
    if (!isDiffDescriptor(descriptor)) {
      console.warn("open-diff: missing or invalid descriptor", payload);
      return;
    }
    openDiffInCard(deckManager, descriptor, originOf(payload));
  });

  // open-commit: raise one commit's whole record in a Commit card. Sha-keyed
  // reuse with a prefix match in either direction — a card opened from a
  // `commit:<8>` pill in prose and one opened from a History row's full hash
  // are the same commit under two spellings. Dispatched by a commit atom's
  // plain click and by Open Commit in its menu.
  registerAction(TUG_ACTIONS.OPEN_COMMIT, (payload) => {
    const root = payload.root;
    const sha = payload.sha;
    if (typeof root !== "string" || typeof sha !== "string" || sha.length === 0) {
      console.warn("open-commit: missing or invalid root/sha", payload);
      return;
    }
    const raw = payload.hint;
    const hint =
      typeof raw === "object" && raw !== null
        ? (raw as Record<string, unknown>)
        : null;
    const text = (key: string): string | undefined => {
      const value = hint?.[key];
      return typeof value === "string" && value.length > 0 ? value : undefined;
    };
    const subject = text("subject");
    const author = text("author");
    const dateIso = text("dateIso");
    const seeded =
      subject === undefined && author === undefined && dateIso === undefined
        ? undefined
        : {
            ...(subject !== undefined ? { subject } : {}),
            ...(author !== undefined ? { author } : {}),
            ...(dateIso !== undefined ? { dateIso } : {}),
          };
    openCommitInCard(deckManager, { root, sha }, seeded, originOf(payload));
  });

  // open-cycles-card: a cycle, or one mark of it, in a full-size Cycles & Arcs
  // card. Dispatched from the sidebar card of the same title.
  registerAction(TUG_ACTIONS.OPEN_CYCLES_CARD, (payload) => {
    const { id, name, dir, mark } = payload;
    if (typeof id !== "string" || id === "" || typeof name !== "string" || typeof dir !== "string") {
      console.warn("open-cycles-card: missing or invalid cycle", payload);
      return;
    }
    openCycleInCard(
      deckManager,
      deckManager.recentCardIds(),
      { id, name, dir },
      typeof mark === "string" ? mark : null,
      originOf(payload),
    );
  });

  // open-help: raise a help document in its card, at an anchor when one is
  // named. Dispatched by a link between the documents and by an Overview
  // help ref; the Help menu reaches the same opener through show-card.
  registerAction(TUG_ACTIONS.OPEN_HELP, (payload) => {
    const doc = payload.doc;
    if (!isHelpDocName(doc)) {
      console.warn("open-help: missing or invalid doc", payload);
      return;
    }
    const anchor = payload.anchor;
    openHelpInCard(
      deckManager,
      typeof anchor === "string" && anchor.length > 0 ? { doc, anchor } : { doc },
      originOf(payload),
    );
  });


  // ---- Parameterized menu wires ----
  //
  // Three Swift selectors carry their parameter in the frame rather than
  // in the wire name. Each resolves that parameter to the per-value
  // registry entry ([P05]) and hands off to the funnel, so a menu item and
  // a future keymap row reach the same command by the same path.

  registerRunCardCommand();

  // set-pane-width: the View ▸ Slim / Comfy / Wide round-trip. The bare
  // wire name carries the preset as a param; the three commands the user
  // actually invokes are the parameterized ids, so this hands off to them
  // rather than reaching `setPaneWidth` itself — same shape as the
  // permission-mode submenu above, and it keeps the chain walk (and the
  // "which pane am I in" answer) on the canvas, which is the one responder
  // that can give it.
  registerAction(TUG_ACTIONS.SET_PANE_WIDTH, (payload) => {
    const preset = payload.preset;
    if (!isContentWidth(preset)) {
      console.warn(`${TUG_ACTIONS.SET_PANE_WIDTH}: invalid preset`, payload);
      return;
    }
    dispatchCommand(`${TUG_ACTIONS.SET_PANE_WIDTH}:${preset}`);
  });

  // set-session-engine: the Session ▸ AI Engine round-trip, the width row's
  // shape. The wire carries the engine's name; the commands the user invokes
  // are the per-engine ids, which are the key card's, so this hands off to
  // them and the funnel sends the one chosen to the card that answers it.
  registerAction(TUG_ACTIONS.SET_SESSION_ENGINE, (payload) => {
    const id = `${TUG_ACTIONS.SET_SESSION_ENGINE}:${String(payload.engine)}`;
    if (!isCommandId(id)) {
      console.warn(`${TUG_ACTIONS.SET_SESSION_ENGINE}: unknown engine`, payload);
      return;
    }
    dispatchCommand(id);
  });

  // go-to-slot: the Go ▸ Go to Slot N round-trip, the same bare-name /
  // parameterized-id shape as the width row above. The six commands the user
  // invokes are `go-to-slot:1`…`go-to-slot:6`, so the host's one wire name
  // hands off to them rather than reaching the deck itself — which is what
  // keeps the menu item and the ⌃⌘ digit at ONE handler on the canvas.
  registerAction(TUG_ACTIONS.GO_TO_SLOT, (payload) => {
    const slot = payload.value;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1) {
      console.warn(`${TUG_ACTIONS.GO_TO_SLOT}: invalid slot`, payload);
      return;
    }
    dispatchCommand(`${TUG_ACTIONS.GO_TO_SLOT}:${slot}`);
  });

  // focus-card: the Go ▸ Focus Card Left/Right/Above/Below round-trip, and
  // — because those four items are `menuEligible` — the ⌥⌘ arrow chords too.
  // AppKit resolves the key equivalent before the web view sees a keydown
  // ([P15]), fires the item's action, and the host sends this one wire with the
  // direction on it; the four commands the user invokes are
  // `focus-card:left`…`focus-card:below`. So this bridge is not a menu
  // convenience — without it neither the item nor the chord reaches the canvas
  // at all, and the reckoning behind them is unreachable.
  registerAction(TUG_ACTIONS.FOCUS_CARD, (payload) => {
    const direction = payload.value;
    if (!isFocusDirection(direction)) {
      console.warn(`${TUG_ACTIONS.FOCUS_CARD}: invalid direction`, payload);
      return;
    }
    dispatchCommand(`${TUG_ACTIONS.FOCUS_CARD}:${direction}`);
  });

  // go-back / go-forward: the Go ▸ Back / Forward round-trip, and the
  // ⌥⇧⌘[ / ⌥⇧⌘] chords with it, since both items are `menuEligible` and
  // AppKit resolves the key equivalent before the web view sees a keydown.
  registerAction(TUG_ACTIONS.GO_BACK, () => {
    dispatchCommand(TUG_ACTIONS.GO_BACK);
  });
  registerAction(TUG_ACTIONS.GO_FORWARD, () => {
    dispatchCommand(TUG_ACTIONS.GO_FORWARD);
  });

  // toggle-bullseye: the View ▸ Bullseye round-trip. No payload — the
  // command is selection-relative, so the round-trip through
  // `dispatchCommand` is what keeps the "which pane am I in" answer on the
  // canvas, where the chord lands too.
  registerAction(TUG_ACTIONS.TOGGLE_BULLSEYE, () => {
    dispatchCommand(TUG_ACTIONS.TOGGLE_BULLSEYE);
  });

  // toggle-slot-split / move-in-slot: the Window ▸ slot group's
  // round-trip, the same shape as Bullseye and the width row above. Both are
  // selection-relative, so the hand-off through `dispatchCommand` is what
  // keeps "which card is this about" on the canvas, where the chord lands
  // too — the menu item and the chord end up at one handler rather than two.
  registerAction(TUG_ACTIONS.TOGGLE_SLOT_SPLIT, () => {
    dispatchCommand(TUG_ACTIONS.TOGGLE_SLOT_SPLIT);
  });
  registerAction(TUG_ACTIONS.MOVE_IN_SLOT, (payload) => {
    const where = payload.value;
    if (!isSlotMoveTarget(where)) {
      console.warn(`${TUG_ACTIONS.MOVE_IN_SLOT}: invalid target`, payload);
      return;
    }
    dispatchCommand(`${TUG_ACTIONS.MOVE_IN_SLOT}:${where}`);
  });

  // The session-domain acks — the spawn ack and its refusal, the arc mating,
  // the ledger's row pushes, rename and privacy, the restore's bindings, the
  // line moves and the two restore tails — live in their own module, because
  // a body page registers the same set behind its card's filter. The shell
  // takes every one.
  registerSessionControlActions();
  // The emblem picker's answers: the round's marks and a refused pick.
  registerEmblemPickerActions();

  // The three transport verbs' answers, one pair each. The mating itself rides
  // `bind_arc_ok`, which the server sends beside a start's or a resume's `_ok`
  // — a bind is one fact whichever door it came through — so all any of these
  // do is release the button and, on a refusal, park the reason for the card's
  // `ArcPressNoticeController`. Success needs no voice: the wheel opening or
  // ending the stage is the answer.
  //
  // Registered from one table rather than six hand-written handlers, because
  // the three verbs differ in exactly one word and a copy of the pair is a
  // place for them to drift apart.
  for (const [action, verb] of [
    ["arc_run", "start"],
    ["arc_resume", "resume"],
    ["arc_stop", "stop"],
    // An ask receipt's Keep Stopped. Its answer to an ask needs no row here:
    // `arc_answer` is a resume, and settles on `arc_resume`'s pair above.
    ["arc_keep_stopped", "keep"],
  ] as const) {
    registerAction(`${action}_ok`, (payload) => {
      const arc = payload.arc;
      if (typeof arc !== "string" || arc.length === 0) return;
      arcPressStore.settle(arc, verb);
      const sessionId = payload.tug_session_id;
      // A press that landed is not still a failure.
      if (typeof sessionId === "string" && sessionId.length > 0) {
        arcPressStore.clearRefusal(sessionId);
      }
    });

    registerAction(`${action}_err`, (payload) => {
      console.warn(`${action} failed`, payload);
      const sessionId = payload.tug_session_id;
      const arc = payload.arc;
      if (typeof arc !== "string" || arc.length === 0) return;
      // **Routable means a card actually holds it**, not merely that the
      // payload named something. An empty id is the obvious case; the one that
      // bites is a *non-empty* id no card wears, which is what a
      // segment-addressed refusal is on any rotated arc — waved straight
      // through by a length check into a store slot `ArcPressNoticeController`
      // never reads. `cardIdForSession` is the deck's own segment → line →
      // card walk, the same question `unbind_arc_ok` below asks.
      //
      // Either way the store releases the button, and a null id falls back to
      // the card the press was made from: a button left waiting on a frame
      // nobody can speak is worse than a silent refusal, and a refusal nobody
      // can speak is worse than one spoken where the press was.
      const named =
        typeof sessionId === "string" && sessionId.length > 0
          ? sessionId
          : null;
      const routable = named !== null && cardIdForSession(named) !== null;
      arcPressStore.refuse(
        routable ? named : null,
        arc,
        verb,
        typeof payload.reason === "string" ? payload.reason : "unknown",
      );
    });
  }

  // A stop announces each phase on the card it stops — interrupting the
  // turn, ending background work, waiting to go quiet, handing back — as it
  // enters it. Nothing reads the frame yet: the cover that would have drawn
  // it was declined once real stops were timed and found to land in well
  // under a second. The registration exists so the frame is not
  // `dispatchAction`'s "unknown action" warning several times per stop.
  registerAction("arc_stopping", () => {});

  // The store tails' answers: the shell's, and each body's too.
  registerStoreTailActions();

  // trash_session_ok / _err
  registerAction("trash_session_ok", (payload) => {
    const sessionId = payload.session_id;
    if (typeof sessionId !== "string") {
      console.warn("trash_session_ok: missing session_id", payload);
      return;
    }
    publishTrashSessionOk({ session_id: sessionId });
  });
  registerAction("trash_session_err", (payload) => {
    const sessionId = payload.session_id;
    const reason = payload.reason;
    if (typeof sessionId !== "string" || typeof reason !== "string") {
      console.warn("trash_session_err: missing or invalid fields", payload);
      return;
    }
    publishTrashSessionErr({ session_id: sessionId, reason });
  });

  // voiceover-changed: the host's VoiceOver signal ([P10]). The Swift
  // side observes `NSWorkspace.shared.isVoiceOverEnabled` and sends a
  // control frame with `enabled: <bool>` on launch, on frontend
  // (re)connect, and on every change. VoiceOver on flips the
  // keyboard-access mode to `accessibility` (the focus-follows mirror —
  // real DOM focus on every key view, the one pattern every AT
  // handles). VoiceOver off undoes only a flip detection itself made —
  // a user who persisted `accessibility` without VoiceOver (Switch
  // Control, full-keyboard users) keeps it. `persist: false` — the flip
  // is environment detection, not a user setting, so it never
  // overwrites the persisted tugbank preference.
  registerAction("voiceover-changed", (payload) => {
    const enabled = payload.enabled;
    if (typeof enabled !== "boolean") {
      console.warn("voiceover-changed: missing or invalid enabled", payload);
      return;
    }
    if (enabled) {
      if (keyboardAccessStore.getMode() !== "accessibility") {
        state.voiceOverDroveAccessibility = true;
        keyboardAccessStore.setMode("accessibility", { persist: false });
      }
    } else if (state.voiceOverDroveAccessibility) {
      state.voiceOverDroveAccessibility = false;
      keyboardAccessStore.setMode("standard", { persist: false });
    }
  });

  registerAppLifecycleAction();

  // Save all card states around app backgrounding.
  //
  // Primary triggers are the **will-phase** events (`willResignActive`,
  // `willHide`). Firing on the will-phase is the [L23] win: the save
  // callbacks read `document.activeElement`, `selectionStart/End`, and
  // `selectionGuard.getCardRange(cardId)` *before* WebKit tears down
  // selection visibility and blurs the active input when the app
  // loses key status. A did-phase save would read a post-teardown
  // state and record `focus: none` with no selection. (See
  // [Collision 3](#audit-collisions) in design doc.)
  //
  // The **did-phase** `didResignActive` subscriber stays as an
  // idempotent backstop: if a will-phase event never arrived (older
  // host, test harness, unexpected teardown path), the did-phase save
  // still flushes whatever state is readable. Repeating a save is
  // harmless — `saveAndFlush` is debounce-free and idempotent.
  //
  // Selection repaint on the symmetric become-active / unhide events is
  // owned by the selection-guard paint authority.
  //
  // `getAppLifecycle()` is guaranteed non-null here because
  // `DeckManager` registers the lifecycle before `initActionDispatch`
  // is called.
  const disposers: Array<() => void> = [
    controlUnsub,
    // The wire to answer questions on, the fallback target for a question that
    // names no session, and the session registry — the store holds no singleton
    // of its own, so this is the only place the two are joined.
    pendingAskStore.init({
      sendControlFrame: (action, payload) =>
        connection.sendControlFrame(action, payload),
      focusedTugSessionId: () => {
        const cardId = deckManager.getFocusedCardId();
        if (cardId === null) return null;
        // A Session card that is a body has no services in this page; its
        // binding is the shell's.
        return (
          cardServicesStore.getServices(cardId)?.tugSessionId ??
          cardSessionBindingStore.getBinding(cardId)?.tugSessionId ??
          null
        );
      },
      sessionFor: (tugSessionId) => {
        // Exact id first, then by **line**. A question asked from inside a
        // stage names the segment the asking shell was spawned under, and the
        // Wheel rotates a card's session on purpose — so an exact match can
        // find no card while the conversation is right there. An ask that
        // finds no card is answered by the declining fallback with nobody
        // asked, which is the silent failure this closes.
        // `cardIdForSession` is the deck's existing segment → line → card
        // walk; the direct match stays for a segment whose line no frame has
        // named this run.
        const direct = cardServicesStore.getByTugSessionId(tugSessionId);
        const cardId = direct === null ? cardIdForSession(tugSessionId) : null;
        const services = direct ?? (cardId === null ? null : cardServicesStore.getServices(cardId));
        if (services !== null) {
          return {
            tugSessionId: services.tugSessionId,
            setPendingAsk: (ask) => services.codeSessionStore.setPendingAsk(ask),
          };
        }
        // A Session card that is a body holds its store in its own page, so
        // the question is shown there and stays this store's to answer. A
        // card whose body failed shows nothing, so the question finds no
        // card and its caller hears the fallback at once.
        if (cardId === null || !bodyCardsStore.has(cardId) || bodyCardsStore.stateOf(cardId) === "failed") return null;
        const binding = cardSessionBindingStore.getBinding(cardId);
        if (binding === undefined) return null;
        return {
          tugSessionId: binding.tugSessionId,
          setPendingAsk: (ask) => showAskInBody(cardId, ask),
        };
      },
      // A body card's session goes when its binding does, which this page's
      // services never see.
      observeSessions: (listener) => {
        const unsubServices = cardServicesStore.subscribe(listener);
        const unsubBindings = cardSessionBindingStore.subscribe(listener);
        return () => {
          unsubServices();
          unsubBindings();
        };
      },
    }),
  ];
  const appLifecycle = getAppLifecycle();
  if (appLifecycle !== null) {
    disposers.push(
      appLifecycle.observeApplicationWillResignActive(() => {
        deckManager.saveAndFlush();
      }),
      appLifecycle.observeApplicationWillHide(() => {
        deckManager.saveAndFlush();
      }),
      appLifecycle.observeApplicationDidResignActive(() => {
        deckManager.saveAndFlush();
      }),
    );
  } else {
    console.warn(
      "initActionDispatch: AppLifecycle not registered; save-on-resign wire skipped",
    );
  }

  return () => {
    for (const dispose of disposers) dispose();
    disposers.length = 0;
  };
}

/**
 * The answers the setup wizard and the sign-in surfaces read: tugcast's
 * auth, install, download, version, update, host-tools and logout results,
 * each applied to its store.
 *
 * tugcast broadcasts these to every page, so every page that reads those
 * stores registers these: the shell (from {@link initActionDispatch}) and the
 * overlay page, where the setup wizard is mounted ([B07]).
 */
export function registerSetupActions(): void {
  remember({ registrar: "registerSetupActions", args: [] });
  // claude_auth_result: tugcast's answer to `check_auth` (probe) and
  // `claude_sign_in` (login). Updates the app-level authStore that the
  // app-wide sign-in sheet, the picker gate, and the per-card banner all read.
  registerAction("claude_auth_result", (payload) => {
    applyAuthResultPayload(payload);
  });

  // claude_install_result: outcome of a Tug-managed `install_claude` (the
  // re-probe arrives separately as claude_auth_result).
  registerAction("claude_install_result", (payload) => {
    applyInstallResultPayload(payload);
  });

  // claude_install_progress: bytes of the Tug-managed download, published on
  // a whole-percent change ([B06]). The row's bar and its detail line are
  // painted from the store directly, so these frames cost no re-render.
  registerAction("claude_install_progress", (payload) => {
    applyDownloadProgressPayload(payload);
  });

  // claude_download_stopped: the download was paused (bytes kept, on disk) or
  // cancelled (bytes gone). No install result follows a stop — the row is
  // holding its place rather than finished.
  registerAction("claude_download_stopped", (payload) => {
    applyDownloadStoppedPayload(payload);
  });

  // claude_install_fallback: the release channel could not be read, so the
  // official script is running instead ([B08]). No bytes will follow.
  registerAction("claude_install_fallback", () => {
    applyDownloadFallbackPayload();
  });

  // claude_version_result: tugcast's answer to `check_claude_version` — the
  // installed version and the newest stable release. Also re-broadcast after an
  // install or update, so the row settles on what actually landed.
  registerAction("claude_version_result", (payload) => {
    applyVersionResultPayload(payload);
  });

  // The OpenAI Codex pair: the installed `codex` beside its floor, and the
  // ChatGPT sign-in. A signed-in answer asks for the account's listed models,
  // which are kept as Codex's catalog for AI Model Settings.
  registerAction("codex_version_result", (payload) => {
    applyCodexVersionPayload(payload);
  });
  registerAction("openai_auth_result", (payload) => {
    applyOpenaiAuthPayload(payload);
    if (typeof payload.account === "string") getConnection()?.sendControlFrame("openai_models");
  });
  registerAction("openai_account_result", (payload) => {
    applyOpenaiAccountPayload(payload);
  });
  registerAction("openai_models_result", (payload) => {
    applyOpenaiModelsPayload(payload);
  });

  // claude_update_result: outcome of a Tug-managed `update_claude` (the
  // re-probe arrives separately as claude_version_result).
  registerAction("claude_update_result", (payload) => {
    applyUpdateResultPayload(payload);
    // The update's transfer was the auth store's — it is the one that carries
    // the bytes and the busy flag — and this frame is the only thing that ends
    // it, because an update reports on the version store's frame instead.
    applyDownloadEnded();
  });

  // host_tools_result: tugcast's answer to `check_host_tools` — whether this
  // machine carries a git Tug can use. Also re-broadcast after an offer, and
  // again when the Command Line Tools actually land on disk, so the row settles
  // on what is really there rather than on what was asked for.
  registerAction("host_tools_result", (payload) => {
    applyHostToolsResultPayload(payload);
  });

  // host_tools_offer_result: outcome of `offer_host_tools`. Success only means
  // Apple's installer started — the re-probe is what says git arrived.
  registerAction("host_tools_offer_result", (payload) => {
    applyHostToolsOfferResultPayload(payload);
  });

  // gh_result: tugcast's answer to `check_gh` — whether GitHub's `gh` is here
  // and signed in, and the command that fixes it when not.
  registerAction("gh_result", (payload) => {
    applyGhResultPayload(payload);
  });

  // glab_result: the same for GitLab's `glab`, answering `check_glab`.
  registerAction("glab_result", (payload) => {
    applyGlabResultPayload(payload);
  });

  // claude_logout_result: outcome of `claude_logout` (the re-probe arrives
  // just before it as claude_auth_result). On failure this carries the error
  // the Logout orchestrator surfaces; `stillLoggedIn` says the logout left a
  // login in place, which the orchestrator names.
  registerAction("claude_logout_result", (payload) => {
    applyLogoutResultPayload(payload);
  });
}

/**
 * The answers the connection-scoped stores' first requests wait on — the
 * session listing, a session's state changes, the digest's and the
 * Overview's ledger tails — each published to the store that asked.
 *
 * Every page that attaches those stores registers these, which is the shell
 * (from {@link initActionDispatch}) and every body (`body/body-main.ts`): a
 * page whose store asked and that answers none of them holds the live frames
 * and never the page before them, so a body's Overview showed no posts.
 */
export function registerStoreTailActions(): void {
  remember({ registrar: "registerStoreTailActions", args: [] });
  // resolve_sessions_ok / _err: the ledger's answer to "which of these cited
  // sessions do you hold?" ([D132]). The store settles both the hits and the
  // misses — a named miss is what lets an unresolvable citation be a cached
  // fact instead of a re-ask on every repaint — and seeds the identity stores
  // from the rows, which is how a citation names a session no card is bound to.
  registerAction("resolve_sessions_ok", (payload) => {
    const decoded = decodeResolveSessionsOk(payload);
    if (decoded === null) {
      console.warn("resolve_sessions_ok: undecodable payload", payload);
      return;
    }
    sessionCitationStore.applyResolved(decoded);
  });

  // resolve_arcs_ok / _err: the arc log's answer to "which of these arc names
  // does this project hold, and what became of each?" — the read behind an
  // `arc:` reference. A refusal says nothing about any arc, so the asks in
  // flight are dropped rather than cached as misses.
  registerAction("resolve_arcs_ok", (payload) => {
    const decoded = decodeResolveArcsOk(payload);
    if (decoded === null) {
      console.warn("resolve_arcs_ok: undecodable payload", payload);
      return;
    }
    arcCitationStore.applyResolved(decoded);
  });
  registerAction("resolve_arcs_err", (payload) => {
    console.warn("resolve_arcs_err", payload.message);
    arcCitationStore.applyFailed();
  });

  // search_arcs_ok / _err and search_sketches_ok / _err: the answers to a
  // composer's `@` arc and sketch searches, on `search_sessions_ok`'s terms.
  // Every provider hears the answer and keeps the one carrying its own
  // request id; an error is logged and delivered to nobody, so the next
  // keystroke asks again.
  registerAction("search_arcs_ok", (payload) => {
    const decoded = decodeSearchArcsOk(payload);
    if (decoded === null) {
      console.warn("search_arcs_ok: undecodable payload", payload);
      return;
    }
    deliverArcSearchAnswer(decoded);
  });
  registerAction("search_arcs_err", (payload) => {
    console.warn("search_arcs_err", payload.message);
  });
  registerAction("search_sketches_ok", (payload) => {
    const decoded = decodeSearchSketchesOk(payload);
    if (decoded === null) {
      console.warn("search_sketches_ok: undecodable payload", payload);
      return;
    }
    deliverSketchSearchAnswer(decoded);
  });
  registerAction("search_sketches_err", (payload) => {
    console.warn("search_sketches_err", payload.message);
  });

  // read_arc_ok / _err: one arc's whole record, steps included — the read
  // behind an open arc row, for an arc that is running or long ended.
  registerAction("read_arc_ok", (payload) => {
    const decoded = decodeReadArcOk(payload);
    if (decoded === null) {
      console.warn("read_arc_ok: undecodable payload", payload);
      return;
    }
    arcReadStore.applyRead(decoded);
  });
  registerAction("read_arc_err", (payload) => {
    console.warn("read_arc_err", payload.message);
    arcReadStore.applyFailed(typeof payload.request_id === "string" ? payload.request_id : null);
  });

  // read_closed_cycles_ok / _err: a page of a project's closed cycles past
  // the frame's, read when the card's Completed or Dropped fold pages on.
  registerAction("read_closed_cycles_ok", (payload) => {
    const decoded = decodeReadClosedCyclesOk(payload);
    if (decoded === null) {
      console.warn("read_closed_cycles_ok: undecodable payload", payload);
      return;
    }
    closedCyclePagesStore.applyPage(decoded);
  });
  registerAction("read_closed_cycles_err", (payload) => {
    console.warn("read_closed_cycles_err", payload.message);
    closedCyclePagesStore.applyFailed(typeof payload.request_id === "string" ? payload.request_id : null);
  });

  // resolve_sketches_ok / _err: the machine's answer to "which of these cited
  // sketch ids do you hold, and where?" — the read behind a sketch chip.
  registerAction("resolve_sketches_ok", (payload) => {
    const decoded = decodeResolveSketchesOk(payload);
    if (decoded === null) {
      console.warn("resolve_sketches_ok: undecodable payload", payload);
      return;
    }
    sketchCitationStore.applyResolved(decoded);
  });
  registerAction("resolve_sketches_err", (payload) => {
    console.warn("resolve_sketches_err", payload.message);
    sketchCitationStore.applyFailed();
  });

  // resolve_cycles_ok / _err: the machine's answer to "which of these cited
  // cycle ids do you hold, and what are they?" — the read behind a cycle chip
  // and its reference line.
  registerAction("resolve_cycles_ok", (payload) => {
    const decoded = decodeResolveCyclesOk(payload);
    if (decoded === null) {
      console.warn("resolve_cycles_ok: undecodable payload", payload);
      return;
    }
    cycleCitationStore.applyResolved(decoded);
  });
  registerAction("resolve_cycles_err", (payload) => {
    console.warn("resolve_cycles_err", payload.message);
    cycleCitationStore.applyFailed();
  });

  // search_sessions_ok / _err: the answer to a composer's `@` session search.
  // Every session-mention provider on the page hears it and keeps the one
  // whose request id is its own. An error is logged and delivered to nobody:
  // the provider's ask stays unanswered, so its popup offers no sessions and
  // the next keystroke asks again.
  registerAction("search_sessions_ok", (payload) => {
    const decoded = decodeSearchSessionsOk(payload);
    if (decoded === null) {
      console.warn("search_sessions_ok: undecodable payload", payload);
      return;
    }
    deliverSessionSearchAnswer(decoded);
  });
  registerAction("search_sessions_err", (payload) => {
    console.warn("search_sessions_err", payload.reason, payload.query);
  });

  // scrub_share_text_ok / _err: the secret filter's answer to a share
  // action's strings. The ask whose request id it carries settles; an error
  // settles it with nothing, which fails that share action rather than
  // rendering unscrubbed text.
  registerAction("scrub_share_text_ok", (payload) => {
    const decoded = decodeScrubShareTextOk(payload);
    if (decoded === null) {
      console.warn("scrub_share_text_ok: undecodable payload");
      return;
    }
    deliverScrubShareAnswer(decoded);
  });
  registerAction("scrub_share_text_err", (payload) => {
    const decoded = decodeScrubShareTextErr(payload);
    if (decoded === null) return;
    console.warn("scrub_share_text_err", decoded.reason);
    deliverScrubShareAnswer(decoded);
  });

  // session_index_changed: some instance on this machine wrote the shared
  // session index. The two answers that could have become wrong are the
  // misses and the foreign findings, so those are dropped and the next
  // repaint asks again. Pushed by a watch rather than polled — the frame IS
  // the event, and there is no timer anywhere on either side of it.
  registerAction("session_index_changed", () => {
    sessionCitationStore.forgetUnsettled();
  });
  registerAction("resolve_sessions_err", (payload) => {
    // A read error says nothing about the sessions, so the asks are dropped
    // rather than cached as misses: caching one would slash a resolvable
    // citation until the next reconnect.
    const ids = Array.isArray(payload.ids)
      ? payload.ids.filter((id): id is string => typeof id === "string")
      : [];
    console.warn("resolve_sessions_err", payload.reason, ids.length);
    sessionCitationStore.applyFailed(ids);
  });

  // list_sessions_ok / _err: response to a `list_sessions` request. The
  // store consumer (step 4) resolves its pending workspace fetch with
  // the rows or surfaces the error.
  registerAction("list_sessions_ok", (payload) => {
    const projectDir = payload.project_dir;
    const sessions = payload.sessions;
    if (typeof projectDir !== "string" || !Array.isArray(sessions)) {
      console.warn("list_sessions_ok: missing or invalid fields", payload);
      return;
    }
    // `dir_exists` gates the picker's Open button. Absent (older
    // tugcast) defaults to `true` so the dialog fails open — the
    // spawn-error inline alert is the backstop.
    const dirExists =
      typeof payload.dir_exists === "boolean" ? payload.dir_exists : true;
    // Absent (older tugcast) → `false`: a single-shot response is already
    // the settled union, so the picker shows no scanning indicator.
    const scanning =
      typeof payload.scanning === "boolean" ? payload.scanning : false;
    const rows = (sessions as Parameters<typeof normalizeSessionRow>[0][]).map(
      normalizeSessionRow,
    );
    // Seed the chip's name cache from the listed rows ([#step-13d]) so a bound
    // session renamed in a prior run reads correctly once listed. Only a user
    // `/rename` feeds the chip; an auto `aiTitle` leaves it on the hash.
    for (const row of rows) {
      // A listing row is one **line** ([P06]): `session_id` is the segment a
      // resume would seat, and the identity on it is the line's.
      const lineId =
        row.line_id.length > 0 ? row.line_id : identityKeyForSession(row.session_id);
      sessionLineStore.seat(row.session_id, lineId);
      sessionNameStore.seedName(lineId, row.name_user_set ? row.name : null);
      // Seed the chip's tag cache from the listed rows so a bound session reads
      // its ledger tag once listed (or re-resumed after a legacy backfill).
      sessionTagStore.seedTag(lineId, row.tag);
      sessionEmblemStore.seedEmblem(lineId, row.emblem, row.tint);
      sessionSynopsisStore.seedSynopsis(lineId, row.synopsis);
    }
    publishListSessionsOk({
      project_dir: projectDir,
      sessions: rows,
      dir_exists: dirExists,
      scanning,
    });
  });
  registerAction("list_sessions_err", (payload) => {
    const projectDir = payload.project_dir;
    const reason = payload.reason;
    if (typeof projectDir !== "string" || typeof reason !== "string") {
      console.warn("list_sessions_err: missing or invalid fields", payload);
      return;
    }
    publishListSessionsErr({ project_dir: projectDir, reason });
  });
  // list_sessions_progress: throttled scan-progress ticks emitted while
  // the phase-2 JSONL scan parses cache misses. Drives the picker's
  // determinate "N of M" indicator next to the Sessions label.
  registerAction("list_sessions_progress", (payload) => {
    const projectDir = payload.project_dir;
    const parsed = payload.parsed;
    const total = payload.total;
    if (
      typeof projectDir !== "string" ||
      typeof parsed !== "number" ||
      typeof total !== "number"
    ) {
      console.warn("list_sessions_progress: missing or invalid fields", payload);
      return;
    }
    publishListSessionsProgress({ project_dir: projectDir, parsed, total });
  });

  // list_session_state_changes_ok / _err: response to a
  // `list_session_state_changes` request from the popover-side reader
  // store. Rows are oldest-first by insertion order; unknown sessions
  // surface as an empty array (not an error).
  registerAction("list_session_state_changes_ok", (payload) => {
    const tugSessionId = payload.tug_session_id;
    const rows = payload.rows;
    if (typeof tugSessionId !== "string" || !Array.isArray(rows)) {
      console.warn("list_session_state_changes_ok: missing or invalid fields", payload);
      return;
    }
    publishListSessionStateChangesOk({
      tug_session_id: tugSessionId,
      rows: rows as SessionStateChangeWireRow[],
    });
  });
  registerAction("list_session_state_changes_err", (payload) => {
    const tugSessionId = payload.tug_session_id;
    const reason = payload.reason;
    if (typeof tugSessionId !== "string" || typeof reason !== "string") {
      console.warn("list_session_state_changes_err: missing or invalid fields", payload);
      return;
    }
    publishListSessionStateChangesErr({ tug_session_id: tugSessionId, reason });
  });

  // list_digest_lines_ok: response to the digest-store's app-scoped
  // ledger-tail request. Lines are oldest-first; an empty ledger is a
  // valid empty array.
  registerAction("list_digest_lines_ok", (payload) => {
    const lines = payload.lines;
    if (!Array.isArray(lines)) {
      console.warn("list_digest_lines_ok: missing or invalid lines", payload);
      return;
    }
    publishListDigestLinesOk({ lines: lines as DigestLineWireRow[] });
  });

  // list_overview_posts_ok: response to the overview-store's app-scoped
  // ledger-tail request. Posts are oldest-first; an empty channel is a
  // valid empty array.
  registerAction("list_overview_posts_ok", (payload) => {
    const posts = payload.posts;
    if (!Array.isArray(posts)) {
      console.warn("list_overview_posts_ok: missing or invalid posts", payload);
      return;
    }
    publishListOverviewPostsOk({ posts: posts as OverviewPostWire[] });
  });
}

/**
 * Dev only: an edit to this module is taken in place. The previous
 * instance's registrations are undone where they hold more than handlers
 * (`initActionDispatch`'s control-frame subscription) and made again here,
 * so a handler edit lands without the page reloading. Importers keep the
 * previous instance's exports; `dispatchAction` reads the shared handler map
 * and the state is shared, so what they call still reaches the new handlers.
 */
if (import.meta.hot) {
  // Spelled out: Vite marks a module self-accepting by finding this call.
  import.meta.hot.accept();
  const hot = import.meta.hot;
  const previous = hot.data.registrations as Registration[] | undefined;
  hot.data.registrations = registrations;
  const registrars: Record<Registrar, (...args: never[]) => unknown> = {
    initActionDispatch,
    registerRunCardCommand,
    registerEvalAction,
    registerAppLifecycleAction,
    registerSetupActions,
    registerStoreTailActions,
  };
  for (const registration of previous ?? []) {
    registration.dispose?.();
    (registrars[registration.registrar] as (...args: readonly unknown[]) => unknown)(...registration.args);
  }
}
