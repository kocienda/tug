/**
 * ConfigureTug — the app-wide, blocking setup wizard. A sub-component of TugAlert:
 * it reuses TugAlert's app-modal chrome (Radix AlertDialog portalled into the
 * canvas overlay, the `tug-alert-overlay`/`tug-alert-content` classes at
 * z-index 99990/99991 that actually block the deck) and adds a multi-step
 * checklist body. Mounted once at the deck root; while open, nothing behind it
 * is reachable — setup is strictly required for an AI IDE.
 *
 * The steps, driven by the app-level {@link authStore} (one `claude auth
 * status` probe surfaced via `check_auth`), the {@link claudeVersionStore}
 * version pair, and the deck's card count:
 *   0. git — above the Claude row, gated on nothing and blocking nothing. Tug
 *      shells out to `git` everywhere and ships none of its own (git is
 *      GPLv2-only and Tug takes on no GPL obligations), so the row reads
 *      {@link hostToolsStore} and offers Apple's Command Line Tools — about
 *      3 GB, said out loud — where the machine has no usable git. **Skip for
 *      now** persists under `dev.tugapp.app` and the row does not return;
 *      the Changes and History shades and the `tugtool arc` verbs carry the
 *      same offer, which is what makes the skip a deferral rather than a dead
 *      end. The probe order behind it is load-bearing and must not be
 *      collapsed into a bare `git --version` — see [D171] and
 *      `tugcore::host_tools`.
 *   1. Claude Code — Tug-managed install + recheck, then the version it landed
 *      against the newest release on the `latest` channel, with an Update offer when it's
 *      behind. Below {@link MIN_CLAUDE_CODE_VERSION} the offer becomes the
 *      step: the wizard claims the app, the rows after it hold, and the user
 *      updates to continue. The updater IS the installer (it always lands
 *      the newest build on `latest`, the version the row names), so both
 *      live on one row. Tug fetches
 *      the release itself ([B08]) rather than piping the official script into
 *      bash, so the row draws a real bar with bytes, rate and time remaining,
 *      and the transfer can be paused and resumed ([B09]) — the partial file
 *      is on disk, so a resume continues from the byte it stopped at. The
 *      script is still the fallback for a release channel that cannot be read,
 *      and there the row runs a barber pole and offers no Pause, because there
 *      would be nothing behind it.
 *   2. Logged in to Claude — browser OAuth shell-out.
 *   3. Choose a default project directory — a path chooser prefilled with
 *      `~/tug`. Confirming creates the directory and writes it to tugbank as
 *      the app-wide default project directory.
 *   4. Start a session — pops the first Session card. First-run only:
 *      a set-up user whose deck goes empty mid-life is left alone with it.
 *
 * A logged-out revisit of an app that is already configured (the Log Out
 * gesture, or a relaunch with the login revoked) shows only steps 1 and 2:
 * steps 3 and 4 belong to the first run, which already happened, so
 * re-presenting them would be two rows the user cannot act on. A genuine first
 * run still gets the whole checklist — and its directory step says out loud
 * that the choice can be changed later in Settings → General, so it never
 * reads as ask-once-live-with-forever.
 *
 * The projects-folder step gates the one below it: where projects live decides
 * what Open Quickly and the session picker reach for, so that answer is settled
 * before the wizard hands over a session. Nothing here asks about models — Tug
 * runs its aux model work on the user's Claude subscription, so signing in is
 * the only answer that question ever needed.
 *
 * Two ways in. The wizard opens itself when setup isn't done (the steps above),
 * and the Tug-menu "Configure Tug…" item opens it on demand on an app that is
 * already set up — `ConfigureTugRequest` stops any live turns first, then flips
 * `configure-tug-request-store`. The on-demand wizard differs in two ways: it is
 * dismissible (a Done button, and Escape), and it drops the "open your first
 * session" step. When setup is genuinely incomplete the required claim wins and
 * no exit is offered.
 *
 * ("Installed" and "reachable" collapse into one step: Tug resolves `claude`
 * via PATH then `~/.local/bin` — see `resolveClaudePath`/`claude_executable` —
 * so a binary the installer drops in `~/.local/bin` is reachable without any
 * shell-PATH edit. There is no realistic "installed but unreachable" state.)
 *
 * Each step is a bespoke pulsing-dot row ([D106]): the dot encodes lifecycle,
 * and it breathes only while work is in flight — a row waiting on the user
 * shows a still blue dot, because the pulse means activity, not the user's
 * turn. A CTA (or a success check) hangs on the right. The unhappy paths are
 * first-class designed states, not fallthroughs ([P10], arc/archive/onboarding-and-install.md#tugsetup-states):
 *   - install failed → `authStore.installError` → an error row + Retry;
 *   - sign-in cancelled / browser never returned → `authStore.signInFailed`
 *     (set when an attempt resolves still-logged-out, or by the local timeout)
 *     → an error row + Try Again;
 *   - transport down mid-setup → `transportStateStore` → a calm "Reconnecting…"
 *     body (only swaps an already-open wizard; never pops setup on a set-up
 *     user — the app-wide reconnect banner owns that);
 *   - version too old → `VersionGate`, a sibling app-modal that takes
 *     precedence (Spec S02); logged-out mid-session → the per-card session-card
 *     auth banner safety net.
 *
 * Pure read of the stores ([L02]/[L24]) — `authStore`, `claudeVersionStore`,
 * `hostToolsStore`, the deck, the transport and version-gate stores; the
 * `check_auth`, `check_claude_version` and `check_host_tools` probes are fired
 * imperatively from `main.tsx`. The sign-in timeout is the one imperative effect (it schedules a
 * store call, it does not mirror state).
 */

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { CircleCheck, Info, Rocket } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { authStore, useAuth } from "@/lib/auth-store";
import { useVersionGateOpen, deriveConfigureTugOpen } from "@/lib/macos-support";
import { usePublishAppModalOpen } from "@/lib/app-modal-store";
import { useOverlayExit } from "@/components/tugways/overlay-motion";
import { useAppTransportState } from "@/lib/transport-state-store";
import { getConnection } from "@/lib/connection-singleton";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import {
  readSetupSeen,
  readSetupSuppressed,
  putSetupSeen,
  putDefaultProjectPath,
  putHostToolsSkipped,
  HOST_TOOLS_SKIP_DOMAIN,
  HOST_TOOLS_SKIP_KEY,
  DEFAULT_PROJECT_PATH_DOMAIN,
  DEFAULT_PROJECT_PATH_KEY,
  DEFAULT_PROJECT_DIR_LEAF,
} from "@/settings-api";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import { useHostFacts } from "@/lib/host-facts-store";
import { makeDirectory } from "@/lib/fs-mkdir";
import type { TaggedValue } from "@/lib/tugbank-client";
import {
  useConfigureTugOnDemand,
  closeConfigureTugOnDemand,
} from "@/lib/configure-tug-request-store";
import { requestLogout } from "@/lib/logout-store";
import {
  PAID_LOGIN_DOMAIN,
  PAID_LOGIN_CONFIRMED_KEY,
  parseConfirmedIdentity,
  revokePaidLogin,
} from "@/lib/paid-login";
import { useGateDeck, useWorkCardCount } from "@/lib/gate-deck";
import {
  claudeVersionStore,
  useClaudeVersion,
} from "@/lib/claude-version-store";
import { hostToolsStore, useHostTools } from "@/lib/host-tools-store";
import { useNetworkPath } from "@/lib/network-path-store";
import { formatBytes } from "@/lib/transfer-rate";
import {
  signedInRowCopy,
  pendingOpenStepCopy,
  claudeInstalledCopy,
  claudeTooOldCopy,
  claudeTooOldOfflineCopy,
  isClaudeBelowMinimum,
  MIN_CLAUDE_CODE_VERSION,
  isLoginOnlyWizard,
  hostToolsCopy,
  returnHomeStepKey,
  authOfflineCopy,
  deriveProbingHold,
  deriveConfigureTugRequired,
  deriveFirstRunComplete,
  shellAuthVarsCopy,
  CONFIGURE_TUG_PROBE_DEADLINE_MS,
} from "./configure-tug-copy";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugIconButton } from "../tugways/tug-icon-button";
import { TugPopover, TugPopoverContent, TugPopoverTrigger } from "../tugways/tug-popover";
import { TugFileChooser, useFileChooserHost } from "../tugways/tug-file-chooser";
import { TugStepRow, type TugStepRowStatus } from "../tugways/tug-step-row";
import { TugProgressIndicator } from "../tugways/tug-progress-indicator";
import { DialogCancelResponder } from "./dialog-cancel-responder";
import {
  ClaudeDownloadBar,
  ClaudeDownloadDetail,
} from "./claude-download-progress";
import "../tugways/tug-alert.css";
import "./configure-tug.css";

// TEMP dev affordance (dev builds only): flip to a state to force the wizard
// while signed in, so it can be iterated under HMR. Leave `false`; the
// `import.meta.env.DEV` guard folds it out of production.
const SESSION_FORCE_SETUP: "claude_missing" | "logged_out" | "open_session" | false =
  false;

/** The shared row's status vocabulary, under the name this file reads by. */
type StepStatus = TugStepRowStatus;

/**
 * How long to wait on a browser sign-in before offering a re-try (ms). Generous
 * — the verification email can be slow and the user may step away — so we only
 * give up after 10 minutes (a late `claude_auth_result` still wins).
 */
const SIGN_IN_TIMEOUT_MS = 600_000;

/** Read the explicit default project path out of a tugbank entry. */
function parseProjectPath(entry: TaggedValue | undefined): string {
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return "";
}

/**
 * What a stopped download is holding, said on the paused row.
 *
 * The opposite sentence to the update wizard's: Sparkle's *Pause*
 * discards, so that row names what the press would cost. Here the bytes are a
 * partial file on disk under Tug's own download directory, so the row names
 * what it kept — and Resume continues from that byte rather than from the top
 * ([B09]).
 */
function ClaudeHeldBytes(): ReactElement {
  const [el, setEl] = useState<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (el === null) return;
    const paint = (): void => {
      const { receivedBytes, expectedBytes } = authStore.getSnapshot();
      el.textContent =
        expectedBytes > 0
          ? `Paused at ${formatBytes(receivedBytes)} of ${formatBytes(expectedBytes)} — Resume picks up where it stopped.`
          : "Paused. Resume picks up where it stopped.";
    };
    paint();
    return authStore.subscribe(paint);
  }, [el]);
  return <span ref={setEl} data-testid="configure-tug-held" />;
}

/**
 * An (i) beside a row's line that opens a short explanation — the why behind
 * a what the row states in a few words. The popover is raised above the
 * wizard's own modal tier (it portals beside the dialog, not inside it) and
 * leaves focus on the button, so the dialog's focus jail never fights it.
 */
function InfoButton({
  label,
  paragraphs,
}: {
  label: string;
  paragraphs: readonly string[];
}): ReactElement {
  return (
    <TugPopover>
      <TugPopoverTrigger asChild>
        <TugIconButton
          icon={<Info size={18} />}
          aria-label={label}
          size="sm"
          emphasis="ghost"
          data-testid="configure-tug-info-button"
        />
      </TugPopoverTrigger>
      <TugPopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        arrow
        className="configure-tug-info-popover"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="configure-tug-info" data-testid="configure-tug-info">
          {paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </TugPopoverContent>
    </TugPopover>
  );
}

/**
 * The wizard's step row: {@link TugStepRow} with ConfigureTug's own trailing
 * slot composed around it — the CTA pair, or the green check on a settled step.
 * The plinth, the dot, the label and the detail line are the shared row's.
 */
function StepRow({
  stepKey,
  status,
  label,
  detail,
  body,
  cta,
  secondaryCta,
  edge,
  returnHome,
}: {
  stepKey: string;
  status: StepStatus;
  label: string;
  detail?: ReactNode;
  body?: (returnHome: boolean) => ReactElement;
  cta?: {
    label: string;
    onClick: () => void;
    /**
     * A press that is about the work in flight rather than a second start of
     * it — Pause. A busy row's CTA is otherwise disabled, and a Pause the
     * user could not press while the download runs would be a Pause in name
     * only.
     */
    pressWhileBusy?: boolean;
  };
  secondaryCta?: { label: string; onClick: () => void };
  /** This row's button is Return's home and wears the double ring. */
  returnHome: boolean;
  /** The strip along the plinth's bottom — the download's bar. Costs no height. */
  edge?: ReactNode;
}): ReactElement {
  const secondary = secondaryCta && (
    <TugPushButton size="sm" emphasis="ghost" onClick={secondaryCta.onClick}>
      {secondaryCta.label}
    </TugPushButton>
  );
  // A settled step normally shows the green check. When it carries a CTA
  // anyway — the installed-but-updatable row — the offer takes the slot: the
  // dot already says "done", and a check next to an Update button would be two
  // answers to the same question. A secondary CTA is not an answer — the
  // logged-in row's Log Out… — so it rides to the left of the check.
  const action =
    status === "done" && !cta ? (
      <>
        {secondary}
        <CircleCheck className="configure-tug-step-check" size={28} aria-hidden="true" />
      </>
    ) : cta || secondaryCta ? (
      <>
        {secondary}
        {cta && (
          <TugPushButton
            size="sm"
            // A settled row's offer is optional, so it stays quieter than the
            // filled CTA of the step the user is actually on.
            emphasis={status === "error" || status === "done" ? "outlined" : "filled"}
            role={status === "error" ? "danger" : "action"}
            disabled={status === "busy" && cta.pressWhileBusy !== true}
            persistentDefaultRing={returnHome}
            neverDefaultButton={!returnHome}
            onClick={cta.onClick}
          >
            {cta.label}
          </TugPushButton>
        )}
      </>
    ) : null;
  return (
    <TugStepRow
      className="configure-tug-step"
      stepKey={stepKey}
      status={status}
      label={label}
      detail={detail}
      body={body?.(returnHome)}
      action={action}
      edge={edge}
    />
  );
}

export function ConfigureTug(): ReactElement {
  const {
    loggedIn,
    reason,
    account,
    signingIn,
    signInFailed,
    installing,
    downloadPaused,
    downloadFallback,
    downloadRestarted,
    downloadComplete,
    verifyingInstall,
    installError,
    shellAuthVars,
  } = useAuth();
  const {
    installed,
    latest,
    updating,
    updateError,
  } = useClaudeVersion();
  const transport = useAppTransportState();
  const deck = useGateDeck();
  // The rail stands at its pin on any restored deck, so it must not read as
  // "this deck already holds work" — count everything but the rail.
  const cardCount = useWorkCardCount();
  const [openedFirstSession, setOpenedFirstSession] = useState(false);
  // The Tug-menu "Configure Tug…" route: the wizard opened by request on an app that
  // is already set up. ConfigureTugRequest has already stopped any live turns by
  // the time this flips.
  const onDemand = useConfigureTugOnDemand();
  const hostTools = useHostTools();
  // The projects-folder step. The stored path is external state [L02]; the
  // chooser's in-flight text is a draft that exists only until the user
  // confirms, and `null` means "showing the resolved default".
  const storedProjectPath = useTugbankValue(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
    parseProjectPath,
    "",
  );
  // The pay-per-token login the user confirmed sessions may run on ([B08]),
  // which the on-demand visit offers to forget.
  const confirmedPaidLogin = useTugbankValue(
    PAID_LOGIN_DOMAIN,
    PAID_LOGIN_CONFIRMED_KEY,
    parseConfirmedIdentity,
    null,
  );
  const hostFacts = useHostFacts();
  const resolvedProjectPath =
    storedProjectPath !== ""
      ? storedProjectPath
      : hostFacts?.home
        ? `${hostFacts.home.replace(/\/+$/, "")}/${DEFAULT_PROJECT_DIR_LEAF}`
        : "";
  const [projectPathDraft, setProjectPathDraft] = useState<string | null>(null);
  const ProjectDirHost = useFileChooserHost({
    onChange: setProjectPathDraft,
    onSubmit: () => handleConfirmProjectDir(),
  });
  const projectPathValue = projectPathDraft ?? resolvedProjectPath;
  // Confirmed during this wizard's lifetime — the same latch shape the
  // local-AI skip uses, so an on-demand revisit can change the answer and
  // still see the row settle.
  const [projectDirConfirmed, setProjectDirConfirmed] = useState(false);
  const [projectDirBusy, setProjectDirBusy] = useState(false);
  const [projectDirError, setProjectDirError] = useState<string | null>(null);

  const forced = import.meta.env.DEV ? SESSION_FORCE_SETUP : false;
  const forcedLoggedIn = forced === "open_session";
  const forcedReason =
    forced === "claude_missing"
      ? "claude_missing"
      : forced === "logged_out"
        ? "logged_out"
        : reason;

  const effectiveLoggedIn = forced ? forcedLoggedIn : loggedIn === true;
  const claudeMissing = forced
    ? forcedReason === "claude_missing"
    : reason === "claude_missing";

  const notReady = forced ? !forcedLoggedIn : loggedIn === false;

  // Installed, but older than Tug runs against. The update is no longer an
  // optional offer: the wizard claims the app until it lands, and the rows
  // after the install row hold. An unknown version claims nothing. Offline is
  // the one exception to the claim — see `claudeTooOldOffline` below.
  const claudeTooOld =
    !forced && !claudeMissing && isClaudeBelowMinimum(installed);

  // The macOS host's network-path hint ([L02] through the store's own hook).
  // A hint, believed in one direction only; `network-path-store.ts` carries
  // the argument and the two consumers below read it accordingly.
  const { status: pathStatus } = useNetworkPath();

  // First launch: show the wizard up front and immediately, even before the
  // auth probe answers, rather than flashing a blank deck. The flag is read
  // once at mount (tugbank is ready before React mounts); it is persisted when
  // the first run *finishes* (see `firstRunComplete`), so later launches fall
  // through to the normal probe-driven path.
  const [firstRun] = useState(() => {
    const client = getTugbankClient();
    return client ? !readSetupSeen(client) : false;
  });
  // Set when this launch's first run reaches the end of the checklist. It is
  // both what writes the persisted flag and what retires the first-run shape
  // for the rest of this launch — a logout right after finishing is a login
  // question like any other, not a fresh first run.
  const [firstRunComplete, setFirstRunComplete] = useState(false);
  const inFirstRun = firstRun && !firstRunComplete;

  // The "open your first session" step claims the empty deck only on a
  // genuine first run. A set-up user whose deck goes empty mid-life (last card
  // closed, or a relaunch with an empty layout) is left alone with it.
  const needsFirstSession =
    inFirstRun && effectiveLoggedIn && cardCount === 0 && !openedFirstSession;

  // App-test suppression, read once at mount like `firstRun`: tugcast seeds
  // the flag when the app-test harness launched this instance, so the
  // blocking wizard never opens under a focus/selection-driven test. A
  // ConfigureTug-specific test opts back in via the harness (flag seeded false).
  const [suppressed] = useState(() => {
    const client = getTugbankClient();
    return client ? readSetupSuppressed(client) : false;
  });

  // The git row's deferral, in two halves for one reason: the persisted flag is
  // what keeps the row from returning on later launches, and the latch is
  // what retires it the instant Skip is pressed rather than a tugbank
  // round-trip later. Same pairing as `firstRunComplete`.
  const hostToolsSkipPersisted = useTugbankValue(
    HOST_TOOLS_SKIP_DOMAIN,
    HOST_TOOLS_SKIP_KEY,
    (entry) => entry?.kind === "bool" && entry.value === true,
    false,
  );
  const [hostToolsSkippedNow, setHostToolsSkippedNow] = useState(false);
  const hostToolsSkipped = hostToolsSkipPersisted || hostToolsSkippedNow;

  // Each on-demand visit starts fresh: the wizard is the gesture for changing
  // an answer, so nothing latched in a previous visit outlives it.
  useEffect(() => {
    if (onDemand) {
      setProjectDirConfirmed(false);
      setProjectDirError(null);
      setProjectPathDraft(null);
    }
  }, [onDemand]);

  // Sign-in safety net: the CLI's `claude auth login` blocks on its own browser
  // OAuth callback with no backend timeout, so a user who abandons the browser
  // would otherwise leave the wizard stuck on "Waiting…" forever. Bound the
  // wait; on expiry, surface the recoverable failure (a late success still
  // wins — `applyResult` clears the flag).
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setTimeout(
      () => authStore.markSignInTimedOut(),
      SIGN_IN_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [signingIn]);

  // The probe's answer either arrives or it does not, and the wizard cannot
  // wait on it forever — `probing` is a term of `required`, so an unbounded
  // hold is the app held open by a frame that is never coming.
  const [probeDeadlinePassed, setProbeDeadlinePassed] = useState(false);
  useEffect(() => {
    if (loggedIn !== null) return;
    const timer = window.setTimeout(
      () => setProbeDeadlinePassed(true),
      CONFIGURE_TUG_PROBE_DEADLINE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [loggedIn]);

  // While the probe is still in flight on a first launch, the login state is
  // unknown — render a "checking" body instead of guessing step statuses.
  const probing = deriveProbingHold({
    forced: forced !== false,
    inFirstRun,
    loggedIn,
    reason,
    deadlinePassed: probeDeadlinePassed,
  });

  // The probe ran and could not tell. Not the same as logged out, and treated
  // as neither a claim on the app nor an answer: the wizard says what it does
  // not know, keeps its button, and gets out of the way.
  const probeFailed = !forced && reason === "probe_failed";

  // Signed out, with the host reporting no route. The one use Tug makes of
  // the path hint, and it reads the believed negative only — see
  // `deriveConfigureTugRequired`, which takes the same pair and is where the
  // argument lives. `satisfied` says nothing here, because captive wifi
  // reports it while nothing gets through.
  const loggedOutOffline =
    !forced && reason === "logged_out" && pathStatus === "unsatisfied";

  // Below the floor, with the host reporting no route. The update is a
  // download that cannot happen, so the wizard lets go of the app
  // (`deriveConfigureTugRequired` reads the same pair) and the install row
  // says why its button cannot work yet. The believed negative only.
  const claudeTooOldOffline = claudeTooOld && pathStatus === "unsatisfied";

  // The version gate takes precedence: while it is open, ConfigureTug suppresses
  // itself so the two app-modals never stack (Spec S02).
  const gateOpen = useVersionGateOpen();
  // Two ways in, with different exits. `required` is the wizard's own claim on
  // the app — setup isn't done, so there is nothing to dismiss to. On demand
  // the app IS set up and the user asked to look, so the wizard is theirs to
  // close. When both are true the required claim wins and Done stays hidden.
  const required = deriveConfigureTugRequired({
    suppressed,
    forced: forced !== false,
    notReady,
    needsFirstSession,
    probing,
    claudeTooOld,
    reason: forcedReason,
    pathStatus,
  });
  const open = deriveConfigureTugOpen(gateOpen, required || onDemand);

  // Freeze the deck's card count while the wizard is up ([B01]). The write is
  // a side effect of the derivation above rather than a second source of
  // truth — `open` stays the one answer, and this publishes it outward.
  usePublishAppModalOpen("configure-tug", open);

  // The overlays' shared exit (`overlay-motion.ts`): Radix stays open
  // through the panel's fade and closes when it settles, or at its deadline.
  // `open` is still the one answer — the hold is only how long Radix keeps the
  // panel on screen after it went false, and the app-modal publish above
  // follows `open`, not the fade.
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const { shown } = useOverlayExit({ open, panelRef, scrimRef });

  // The first run is finished when the wizard's own claim on the app lets go:
  // Claude Code installed, logged in, and a session on the deck. That — not
  // merely having *seen* the wizard — is what `setup-seen` records, so a user
  // who quits mid-checklist comes back to the whole checklist rather than to a
  // two-row login wizard for a setup they never completed. Suppressed
  // (app-test) instances never write it: nothing was asked, so nothing was
  // answered.
  useEffect(() => {
    // `!required` is not the test — see `deriveFirstRunComplete`. The offline
    // case drops `required` precisely so the app is reachable, and writing
    // `setup-seen` on that would burn a first run that never happened.
    if (
      deriveFirstRunComplete({
        inFirstRun,
        suppressed,
        required,
        effectiveLoggedIn,
      })
    ) {
      setFirstRunComplete(true);
      putSetupSeen(true);
    }
  }, [inFirstRun, suppressed, required, effectiveLoggedIn]);

  // Which wizard the user is looking at, latched for as long as the panel is on
  // screen. Radix keeps the content mounted through its close animation, so
  // reading `onDemand` live would re-shape the steps under the fade: Done
  // clears the flag, and the dismissible layout would visibly turn back into
  // the required one on the way out. Latching while closed holds the picture
  // still. The adjust-during-render form (not an effect) means the shape is
  // right on the first painted frame of an open, with no flash either.
  const [showingOnDemand, setShowingOnDemand] = useState(false);
  if (open && showingOnDemand !== onDemand) setShowingOnDemand(onDemand);
  const dismissible = showingOnDemand && !required;

  // Escape and ⌘. — `cancelDialog`, answered by the panel's
  // `DialogCancelResponder` (#173). A wizard the user opened themselves
  // closes, the same act as Done; required setup has no exit, so the press is
  // taken and nothing happens. Gated on `open` too, so a press during the exit
  // fade does nothing more.
  const handleCancel = (): void => {
    if (open && dismissible) closeConfigureTugOnDemand();
  };

  const handleInstall = (): void => {
    authStore.setInstalling(true);
    getConnection()?.sendControlFrame("install_claude");
  };
  // Stop the transfer and keep what arrived ([B09]). The partial file is
  // tugcast's, on disk and named for its version, so nothing here has to hold
  // anything — the row's own bytes are replaced by the `claude_download_stopped`
  // frame that answers this.
  const handlePauseDownload = (): void => {
    getConnection()?.sendControlFrame("claude_download_pause");
  };
  // Resume, which is the same install request: the partial on disk is what
  // makes it a continuation. The store keeps the bytes it was holding so the
  // row goes on saying how far it got until the first new progress frame.
  const handleResumeDownload = (): void => {
    authStore.setResuming();
    // Which row this transfer belongs to is the deck's to say: the host's
    // partial file knows the bytes and the version, not whether the user
    // pressed Install or Update, and the two rows wait on different result
    // frames.
    getConnection()?.sendControlFrame("claude_download_resume", {
      update: !claudeMissing,
    });
  };
  // The ghost beside Resume: forget the bytes and put the row back at its
  // offer. Local first, because the press should land on the row immediately;
  // tugcast deletes the partial when the frame arrives.
  const handleCancelDownload = (): void => {
    authStore.endDownload();
    getConnection()?.sendControlFrame("claude_download_cancel");
  };
  // Ask macOS to install the Command Line Tools. The offer's own result only
  // says Apple's panel came up; the probe that follows — and the one the
  // /Library watch fires when the download finishes — is what settles the row.
  const handleOfferHostTools = (): void => {
    hostToolsStore.setOffering(true);
    getConnection()?.sendControlFrame("offer_host_tools");
  };
  // The manual answer, for the user whose install finished without the watch
  // seeing it, or who installed git some other way entirely.
  const handleRecheckHostTools = (): void => {
    getConnection()?.sendControlFrame("check_host_tools");
  };
  // Deferring the 3 GB. The flag is persisted so the row does not return, and
  // the local latch retires it for the rest of this launch — the same pairing
  // `firstRunComplete` uses, since a tugbank write round-trips and the row
  // should go the instant it is pressed.
  const handleSkipHostTools = (): void => {
    setHostToolsSkippedNow(true);
    putHostToolsSkipped(true);
  };
  // The installer is the updater: it always lands the newest build on `latest`, so
  // the same shell-out serves both rows. tugcast re-probes the version pair
  // afterward, and that re-probe is what settles the row.
  const handleUpdate = (): void => {
    claudeVersionStore.setUpdating(true);
    getConnection()?.sendControlFrame("update_claude");
  };
  const handleSignIn = (): void => {
    authStore.setSigningIn(true);
    getConnection()?.sendControlFrame("claude_sign_in");
  };
  const handleConfirmProjectDir = (): void => {
    const path = projectPathValue.trim();
    if (path === "") return;
    setProjectDirBusy(true);
    setProjectDirError(null);
    void makeDirectory(path)
      .then((created) => (created ? putDefaultProjectPath(path) : null))
      .then((storedPath) => {
        setProjectDirBusy(false);
        // Confirmed means tugbank holds it. A directory we made but couldn't
        // record is not a setting, and the step must not tick over as if the
        // choice took.
        if (storedPath === null) {
          setProjectDirError(path);
          return;
        }
        setProjectPathDraft(null);
        setProjectDirConfirmed(true);
      });
  };
  // The wizard already has the answer the picker would ask for — the projects
  // folder confirmed one row above — so the session starts here rather than in
  // a "Choose Session" sheet that would make the user say it a second time.
  // The deck spawns it (`lib/shell-gate-deck.ts`): the `new`-mode frame, with
  // the card held on the quiet restoring backdrop for the bind round-trip, so
  // the picker never flashes. Without a path there is nothing to spawn with;
  // the card still opens and presents its picker, the honest fallback.
  const handleOpenSession = (): void => {
    deck.openFirstSession(projectPathValue.trim());
    setOpenedFirstSession(true);
  };

  const overlayRoot = useCanvasOverlay();

  // The ordered steps, each a pulsing-dot row ([D106]). During the first-run
  // probe the login state is unknown, so we render a "checking" body rather
  // than guess statuses.
  type Step = {
    key: string;
    status: StepStatus;
    label: string;
    detail?: ReactNode;
    /** Extra content under the detail line — the project directory's chooser. */
    body?: (returnHome: boolean) => ReactElement;
    cta?: { label: string; onClick: () => void; pressWhileBusy?: boolean };
    /** A quieter alternative to the primary CTA, e.g. declining an offer. */
    secondaryCta?: { label: string; onClick: () => void };
    /**
     * Chrome along the bottom of the plinth — the download's bar. It goes here
     * rather than in {@link body} because a stacking slot costs the row a line,
     * and a row that grows mid-install moves every step under it.
     */
    edge?: ReactNode;
  };

  // The row above the Claude one, because a machine with no git has no Changes
  // shade, no commit surface, and no arcs — and today nothing anywhere says so.
  // Tug ships no git of its own (git is GPLv2-only and Tug takes on no GPL
  // obligations), so the offer points at Apple's Command Line Tools and the
  // user installs them from Apple. It never blocks the wizard: plenty of first
  // sessions are a chat in a scratch directory, and the surfaces that genuinely
  // need git carry the same offer, so deferring here is a deferral rather than
  // a dead end.
  const toolsCopy = hostToolsCopy(hostTools);
  const toolsStep: Step = {
    key: "host-tools",
    status: toolsCopy.status,
    label: toolsCopy.label,
    detail: toolsCopy.detail,
    // A barber pole while Apple's installer runs, and no Pause beside it
    // ([B15]). Tug owns neither the bytes nor the process here — it watches
    // /Library and waits — so a determinate bar would be inventing a number
    // and a Pause button would be a control that could not do its job. The
    // pole says only what is true: something is happening elsewhere, and Tug
    // is still watching for it. Recheck stays the way out.
    ...(toolsCopy.status === "busy"
      ? {
          edge: (
            <TugProgressIndicator
              variant="bar"
              state="running"
              size={6}
              aria-label="Working"
              data-testid="configure-tug-bar"
            />
          ),
        }
      : {}),
    ...(toolsCopy.cta
      ? { cta: { label: toolsCopy.cta, onClick: handleOfferHostTools } }
      : {}),
    ...(toolsCopy.secondaryCta
      ? {
          secondaryCta: {
            label: toolsCopy.secondaryCta,
            onClick:
              toolsCopy.secondaryCta === "Recheck"
                ? handleRecheckHostTools
                : handleSkipHostTools,
          },
        }
      : {}),
  };

  // A skip silences the ask, not the fact: every state that wants something
  // from the user is retired, while a settled "git installed" row stays, so a
  // user who skipped and then installed git by hand still sees that it took.
  const toolsSteps: Step[] =
    !hostToolsSkipped || toolsCopy.status === "done" ? [toolsStep] : [];

  // The Claude row carries the whole life of that install: getting it,
  // knowing which version is here, and keeping it current. The update path
  // shares the installer with the first install (it always lands the newest
  // build on `latest`), so the two differ only in what the row says.
  const claudeStep: Step = (() => {
    const key = "install";
    // One row, two names. The installer is the updater, so which word the row
    // wears is decided by whether Claude Code is here at all — including while
    // a transfer is in flight, which is the case the old `installing` branch
    // could not tell apart because it had no transfer to be in.
    const label = claudeMissing ? "Install Claude Code" : "Update Claude Code";
    // Stopped, with bytes on disk. The row says what it kept rather than what
    // it would cost to stop — this pause really is one ([B09]) — and offers
    // Resume with a ghost Cancel beside it, the primary-plus-ghost shape.
    if (downloadPaused) {
      return {
        key,
        status: "paused",
        label,
        detail: <ClaudeHeldBytes />,
        cta: { label: "Resume", onClick: handleResumeDownload },
        secondaryCta: { label: "Cancel", onClick: handleCancelDownload },
      };
    }
    if (installing || verifyingInstall) {
      // A determinate bar and a byte line while Tug owns the transfer; the
      // barber pole and a sentence while the official script does ([B08]), or
      // while the install that follows the bytes is running its own steps.
      //
      // `downloadComplete` is that second half and it is not a nicety: the
      // last byte is where tugcast lets go of the download, so a Pause
      // offered past it is a button with nothing behind it — pressed, it
      // finds nothing running and does nothing at all.
      const counting = installing && !downloadFallback && !downloadComplete;
      return {
        key,
        status: "busy",
        label,
        // A restart takes the detail line rather than a line of its own under
        // it: the row holds one height through the whole install, and the bar
        // still carries the progress while the sentence stands.
        detail: downloadRestarted ? (
          <span data-testid="configure-tug-restarted">
            A newer version arrived — starting the download over.
          </span>
        ) : counting ? (
          <ClaudeDownloadDetail testId="configure-tug-progress" />
        ) : (
          "This can take a moment."
        ),
        edge: <ClaudeDownloadBar testId="configure-tug-bar" />,
        // Pause is only Pause where there are bytes to keep. The script
        // fallback owns its own transfer and the post-download install step
        // is not one, so neither offers it.
        cta: counting
          ? { label: "Pause", onClick: handlePauseDownload, pressWhileBusy: true }
          : { label: "Installing…", onClick: handleInstall },
      };
    }
    if (installError) {
      return {
        key,
        status: "error",
        label: "Install Claude Code",
        detail: `Install failed: ${installError}`,
        cta: { label: "Retry", onClick: handleInstall },
      };
    }
    if (claudeMissing) {
      return {
        key,
        status: "active",
        label: "Install Claude Code",
        detail: "It will be installed for you.",
        cta: { label: "Install", onClick: handleInstall },
      };
    }
    if (updating) {
      return {
        key,
        status: "busy",
        label: "Update Claude Code",
        detail: latest !== null ? `Installing ${latest}…` : "Installing the update…",
        cta: { label: "Updating…", onClick: handleUpdate },
      };
    }
    if (updateError !== null) {
      return {
        key,
        status: "error",
        label: "Update Claude Code",
        detail: `Update failed: ${updateError}`,
        cta: { label: "Retry", onClick: handleUpdate },
      };
    }
    // Below the floor: the row is the step the wizard is waiting on, so it
    // wears the active dot and the filled CTA rather than a settled check.
    if (claudeTooOld && installed !== null) {
      if (claudeTooOldOffline) {
        // The button stays: it is the retry when the network comes back.
        const offline = claudeTooOldOfflineCopy(installed);
        return {
          key,
          status: "error",
          label: offline.label,
          detail: offline.detail,
          cta: { label: offline.cta, onClick: handleUpdate },
        };
      }
      return {
        key,
        status: "active",
        label: "Update Claude Code",
        detail: claudeTooOldCopy(installed),
        cta: { label: "Update", onClick: handleUpdate },
      };
    }
    // Installed and working. The row stays `done` even with an update on offer
    // — nothing is blocked by being a version behind — so the dot reads settled
    // and the Update button rides beside it in place of the success check.
    const { detail, updatable } = claudeInstalledCopy(installed, latest);
    return {
      key,
      status: "done",
      label: "Claude Code installed",
      detail,
      ...(updatable ? { cta: { label: "Update", onClick: handleUpdate } } : {}),
    };
  })();

  const offlineSignIn = authOfflineCopy(
    loggedOutOffline ? "logged_out_offline" : "probe_failed",
  );
  // Every login offers Log Out… ([B02]). The row says what the login is; the
  // alert Log Out opens says how to undo it — Logout owns the confirm for a
  // subscription, the `ant` CLI's command (with Copy) for a Console profile,
  // and where a key, token or helper is set for those.
  const signInWayOut: Partial<Step> = {
    secondaryCta: { label: "Log Out…", onClick: requestLogout },
  };
  // A confirmed pay-per-token login is revocable here ([B08]): forgetting it
  // makes the next session ask again before it bills per token.
  const signInRevoke: Partial<Step> =
    confirmedPaidLogin === null
      ? {}
      : {
          body: () => (
            <>
              <span className="configure-tug-step-note">
                You allowed this.
              </span>
              <TugPushButton
                size="sm"
                emphasis="ghost"
                neverDefaultButton
                onClick={() => void revokePaidLogin()}
              >
                Ask Again
              </TugPushButton>
            </>
          ),
        };
  // The shell's auth variables ([B05]): named on the sign-in row when the user
  // came to look, or when Tug finds no login the shell may well have. The line
  // says Tug doesn't use them; the (i) beside it says why. Nothing to press
  // beyond that, because the shell is the user's to edit.
  const shellCopy = shellAuthVarsCopy(shellAuthVars);
  const showShellNote = shellCopy !== null && (showingOnDemand || !effectiveLoggedIn);
  const signInStep: Step = claudeMissing
    ? { key: "signin", status: "pending", label: "Log in to Claude" }
    : claudeTooOld && !effectiveLoggedIn && !signingIn
      ? {
          key: "signin",
          status: "pending",
          label: "Log in to Claude",
          detail: "After the update.",
        }
    : signingIn
      ? {
          key: "signin",
          status: "busy",
          label: "Log in to Claude",
          cta: { label: "Logging In…", onClick: handleSignIn },
        }
      : (probeFailed || loggedOutOffline) && !effectiveLoggedIn
        ? // Two readings, one row. Either Tug could not tell (`probe_failed`)
          // or it can tell and knows the network is why the fix will not
          // work (`logged_out` over an unsatisfied path). Both keep the
          // button: pressing it re-probes on the way to a sign-in, which is
          // exactly what the user wants when the network comes back.
          {
            key: "signin",
            status: "error",
            label: offlineSignIn.label,
            detail: offlineSignIn.detail,
            cta: { label: offlineSignIn.cta, onClick: handleSignIn },
          }
        : effectiveLoggedIn
          ? {
            key: "signin",
            status: "done",
            // The row names the login's source in words ([B01]): a login
            // with no email is exactly the one that needs naming most.
            ...signedInRowCopy(account),
            // The on-demand visit is the gesture for changing an answer, so it
            // offers the way out of a login; a first run just made this one.
            // The way out depends on the source ([B02]): Logout owns the
            // confirm for a subscription; a Console profile's way out is the
            // `ant` CLI's own command, offered to copy; a key, token or helper
            // has no button, and the detail says where it is set.
            ...(showingOnDemand ? { ...signInWayOut, ...signInRevoke } : {}),
          }
          : signInFailed
            ? {
              key: "signin",
              status: "error",
              label: "Log in to Claude",
              detail: "Login didn’t finish.",
              cta: { label: "Try Again", onClick: handleSignIn },
            }
            : {
              key: "signin",
              status: "active",
              label: "Log in to Claude",
              // The shell's line takes the generic one's place: it is the one
              // thing worth knowing before pressing Log In.
              ...(showShellNote ? {} : { detail: "Uses your Claude plan." }),
              cta: { label: "Log In", onClick: handleSignIn },
            };

  const signInRow: Step =
    !showShellNote || shellCopy === null
      ? signInStep
      : {
          ...signInStep,
          body: (returnHome: boolean) => (
            <>
              <span
                className="configure-tug-step-note"
                data-testid="configure-tug-shell-auth-note"
              >
                {shellCopy.line}
              </span>
              <InfoButton
                label="Why Tug doesn’t use your shell’s login"
                paragraphs={shellCopy.info}
              />
              {signInStep.body?.(returnHome)}
            </>
          ),
        };

  // Where the user's projects live. Always ends up persisted explicitly: the
  // session picker's seed chain reads the explicit value, so a post-setup user
  // who never touches Settings still gets their folder rather than falling
  // through to the launch hint.
  const projectDirStep: Step = (() => {
    const key = "project-dir";
    if (!effectiveLoggedIn) {
      return { key, status: "pending", label: "Choose a default project directory" };
    }
    // Settled: confirmed just now, or already chosen on a previous run. An
    // on-demand visit is the gesture for changing it, so it re-opens there.
    if (projectDirConfirmed || (storedProjectPath !== "" && !showingOnDemand)) {
      return {
        key,
        status: "done",
        label: "Default project directory",
        detail: projectDirConfirmed ? projectPathValue : storedProjectPath,
      };
    }
    // The chooser and its confirm button ride the body together on one
    // full-width line, rather than the button hanging in the row's action
    // slot. The action slot would take a fixed column out of the row's width,
    // and the field — the thing this step is actually about — would get what
    // was left. On its own line it gets the whole row.
    const chooser = (label: string) => (returnHome: boolean): ReactElement => (
      <>
        <ProjectDirHost>
        <TugFileChooser
          value={projectPathValue}
          base={projectPathValue !== "" ? projectPathValue : (hostFacts?.home ?? "/")}
          kind="directory"
          size="md"
          disabled={projectDirBusy}
          aria-label="Default project directory"
        />
        </ProjectDirHost>
        <TugPushButton
          size="sm"
          emphasis={projectDirError !== null ? "outlined" : "filled"}
          role={projectDirError !== null ? "danger" : "action"}
          disabled={projectDirBusy}
          persistentDefaultRing={returnHome}
          neverDefaultButton={!returnHome}
          onClick={handleConfirmProjectDir}
        >
          {label}
        </TugPushButton>
      </>
    );
    if (projectDirBusy) {
      return {
        key,
        status: "busy",
        label: "Choose a default project directory",
        detail: "Creating the folder…",
        body: chooser("Creating…"),
      };
    }
    if (projectDirError !== null) {
      return {
        key,
        status: "error",
        label: "Choose a default project directory",
        detail: `Couldn't create ${projectDirError}.`,
        body: chooser("Retry"),
      };
    }
    return {
      key,
      status: "active",
      label: "Choose a default project directory",
      detail:
        "New sessions open in this directory by default. You can change it later in Settings → General.",
      body: chooser("Choose"),
    };
  })();

  const projectDirSettled = projectDirStep.status === "done";

  const openStep: Step = !effectiveLoggedIn
    ? // Pending (logged-out) preview: with cards already open — the
      // logout-with-work case — this reads "Continue working" and re-login
      // auto-closes the wizard back to them, rather than nudging a new card.
      { key: "open", status: "pending", ...pendingOpenStepCopy(cardCount) }
      : claudeTooOld
        ? {
            key: "open",
            status: "pending",
            label: "Start a session",
            detail: `Waiting for Claude Code ${MIN_CLAUDE_CODE_VERSION} or later.`,
          }
      : !projectDirSettled
        ? {
            key: "open",
            status: "pending",
            label: "Start a session",
            detail: "Waiting for a default project directory.",
          }
        : {
          key: "open",
          status: "active",
          label: "Start a session",
          detail: "Start working in a new session.",
          cta: { label: "Start", onClick: handleOpenSession },
        };

  const probingSteps: Step[] = [
    { key: "install", status: "busy", label: "Install Claude Code", detail: "Looking for Claude Code…" },
    { key: "signin", status: "pending", label: "Log in to Claude" },
    { key: "open", status: "pending", label: "Start a session" },
  ];

  // Transport down mid-setup: replace the body with a calm "Reconnecting…" row
  // rather than a dead wizard (arc/archive/onboarding-and-install.md#tugsetup-states). This only changes the body of
  // an already-open wizard — it is deliberately NOT part of the `open`
  // derivation, so a transport blip never pops setup on an already-set-up user
  // (the app-wide reconnect banner covers that case).
  const transportDown = transport !== "online";
  const reconnectingSteps: Step[] = [
    {
      key: "reconnect",
      status: "busy",
      label: "Reconnecting…",
      detail: "Lost the connection to Tug. Setup will resume automatically.",
    },
  ];

  // Logging out of a configured app is a login question, not a setup question:
  // the directory and session rows belong to the first run, which already
  // happened. So the wizard shows only what it is actually asking about —
  // install and login — rather than re-presenting two rows the user cannot act
  // on while logged out. A first run still gets the whole checklist.
  // A set-up app held only by a too-old Claude Code is the same shape: the
  // question is the install row, not the first run's directory and session.
  const loginOnly =
    isLoginOnlyWizard(effectiveLoggedIn, inFirstRun) ||
    (claudeTooOld && !inFirstRun);

  const steps: Step[] = transportDown
    ? reconnectingSteps
    : probing
      ? probingSteps
      : loginOnly
        ? [...toolsSteps, claudeStep, signInRow]
        : [
            ...toolsSteps,
            claudeStep,
            signInRow,
            projectDirStep,
            // …and the "open your first session" row is dead weight on a deck
            // that already has work in it; Done takes its place.
            ...(dismissible ? [] : [openStep]),
          ];

  // One Return home per render: the first row that wants something from the
  // user, or Done when none does. Every other button opts out, so the button
  // Return presses and the button wearing the ring are the same one.
  const homeKey = returnHomeStepKey(
    steps.map((step) => ({
      key: step.key,
      status: step.status,
      hasAction: step.cta !== undefined || step.body !== undefined,
    })),
  );

  return (
    <AlertDialog.Root open={shown}>
      <AlertDialog.Portal container={overlayRoot}>
        <AlertDialog.Overlay ref={scrimRef} className="tug-alert-overlay" />
        <AlertDialog.Content
          ref={panelRef}
          className="tug-alert-content configure-tug"
          data-slot="configure-tug"
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            // The keyboard's Escape arrives as `cancelDialog`, through the
            // responder below; this is the path for one the chain did not take.
            e.preventDefault();
            handleCancel();
          }}
        >
          <DialogCancelResponder onCancel={handleCancel}>
          {/* In-jail key sink ([P13]): AlertDialog.Content's FocusScope is
              always trapped — it yanks focus back from anywhere outside the
              jail. The engine's park must land INSIDE it (the engine parks
              at the innermost mounted sink), or every park while the wizard
              is up is answered by a Radix refocus and the two systems
              fight. */}
          <div
            data-tug-key-sink=""
            tabIndex={-1}
            className="tug-key-sink"
            aria-label="Keyboard"
          />
          {/* Shared one-line modal header (tugx-header.css) — the alert
              header classes with no message: icon centered on the title. */}
          <div className="tug-alert-body" data-icon-tone="action">
            <div className="tug-alert-icon" aria-hidden="true">
              <Rocket />
            </div>
            <div className="tug-alert-text">
              <AlertDialog.Title className="tug-alert-title">
                Configure Tug
              </AlertDialog.Title>
            </div>
          </div>

          <ol className="configure-tug-steps">
            {steps.map((step) => (
              <StepRow
                key={step.key}
                stepKey={step.key}
                status={step.status}
                label={step.label}
                detail={step.detail}
                body={step.body}
                cta={step.cta}
                secondaryCta={step.secondaryCta}
                edge={step.edge}
                returnHome={step.key === homeKey}
              />
            ))}
          </ol>

          {dismissible && (
            <div className="tug-alert-actions">
              <TugPushButton
                size="sm"
                emphasis="primary"
                role="action"
                persistentDefaultRing={homeKey === null}
                neverDefaultButton={homeKey !== null}
                onClick={closeConfigureTugOnDemand}
              >
                Done
              </TugPushButton>
            </div>
          )}
          </DialogCancelResponder>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
