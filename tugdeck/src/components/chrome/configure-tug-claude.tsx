/**
 * configure-tug-claude — Configure Tug's Claude Code section: its version,
 * which Tug installs and updates, and the login sessions run on.
 *
 * The updater is the installer: it always lands the newest build on the
 * `latest` channel, so one line covers getting Claude Code, knowing which one
 * is here and keeping it current. Tug fetches the release itself ([B08]), so
 * the line draws a real bar with bytes, rate and time remaining, and the
 * transfer can be paused and resumed ([B09]) from the partial file on disk.
 * The official script is still the fallback for a channel that cannot be read;
 * there the bar is a barber pole with no Pause, because there would be nothing
 * behind it.
 *
 * Log Out… turns the section's button row into the question, and what the
 * logout comes to is said in the same place ([B08]). A login Tug can't clear
 * is stated there instead, with the command that clears it where one does.
 *
 * {@link useClaudeSection} holds what must outlive a fold, the login's limit
 * and the wait for the probe, and `useClaudeLogout` the logout; the view holds
 * nothing.
 *
 * Laws: [L02] every store through `useSyncExternalStore`; [L06] the bytes are
 * painted, not rendered; [L11] each press is private to its section; [L33] no
 * wait here is without an end.
 *
 * @module components/chrome/configure-tug-claude
 */

import { useEffect, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { Sparkles } from "lucide-react";

import { authStore, useAuth } from "@/lib/auth-store";
import type { TugConnection } from "@/connection";
import { claudeVersionStore, useClaudeVersion } from "@/lib/claude-version-store";
import { getConnection } from "@/lib/connection-singleton";
import { useNetworkPath } from "@/lib/network-path-store";
import {
  PAID_LOGIN_CONFIRMED_KEY,
  PAID_LOGIN_DOMAIN,
  parseConfirmedIdentity,
  revokePaidLogin,
} from "@/lib/paid-login";

import { useTugbankValue } from "@/lib/use-tugbank-value";
import { ClaudeDownloadBar, ClaudeDownloadDetail } from "./claude-download-progress";
import {
  authOfflineCopy,
  claudeAccountLine,
  claudeInstalledCopy,
  claudeTooOldCopy,
  claudeTooOldOfflineCopy,
  isClaudeBelowMinimum,
  shellAuthVarsCopy,
  unansweredCopy,
} from "./configure-tug-copy";
import {
  Fact,
  LogoutAnswers,
  logoutWords,
  Secondary,
  SetupSection,
  useOverdue,
  Verb,
} from "./configure-tug-fact";
import { claudeStanding, type LogoutView, type Standing } from "./configure-tug-sections";
import { SetupInfo } from "./setup-info";

/**
 * How long to wait on a browser login before offering another try (ms).
 * Generous, since the verification email can be slow and the user may step
 * away; a late `claude_auth_result` still wins.
 */
const SIGN_IN_TIMEOUT_MS = 600_000;

/**
 * What a stopped download is holding: a partial file on disk, which Resume
 * continues from ([B09]). It shares its line with two buttons, so it is said
 * in one number.
 */
function ClaudeHeldBytes(): ReactElement {
  const [el, setEl] = useState<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (el === null) return;
    const paint = (): void => {
      const { receivedBytes, expectedBytes } = authStore.getSnapshot();
      el.textContent =
        expectedBytes > 0
          ? `Paused at ${Math.floor((receivedBytes / expectedBytes) * 100)}%`
          : "Paused";
    };
    paint();
    return authStore.subscribe(paint);
  }, [el]);
  return <span ref={setEl} data-testid="configure-tug-held" />;
}

// ---- What the presses do ----

const send = (...frame: Parameters<TugConnection["sendControlFrame"]>): void => {
  getConnection()?.sendControlFrame(...frame);
};

function install(): void {
  authStore.setInstalling(true);
  send("install_claude");
}

function update(): void {
  claudeVersionStore.setUpdating(true);
  send("update_claude");
}

/**
 * The same install request: the partial on disk makes it a continuation. The
 * host's file knows the bytes and the version, not whether the user pressed
 * Install or Update, and the two wait on different result frames.
 */
function resume(isUpdate: boolean): void {
  authStore.setResuming();
  send("claude_download_resume", { update: isUpdate });
}

/** Forget the bytes. Local first, so the press lands on the line at once. */
function cancelDownload(): void {
  authStore.endDownload();
  send("claude_download_cancel");
}

function signIn(): void {
  authStore.setSigningIn(true);
  send("claude_sign_in");
}

// ---- The section ----

export interface ClaudeSectionModel {
  standing: Standing;
  /** There is a button here that Tug is waiting on. */
  wants: boolean;
  tooOld: boolean;
  /** The login probe could not tell, or never answered in time. */
  loginUnknown: boolean;
  offline: boolean;
  overdue: boolean;
  recheck: () => void;
}

export function useClaudeSection(): ClaudeSectionModel {
  const auth = useAuth();
  const { installed, updating } = useClaudeVersion();
  // A hint, believed in one direction only (`network-path-store.ts`).
  const offline = useNetworkPath().status === "unsatisfied";

  // `claude auth login` blocks on its browser callback with no limit of its
  // own, so a user who abandons the browser would wait here forever.
  const { signingIn } = auth;
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setTimeout(() => authStore.markSignInTimedOut(), SIGN_IN_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [signingIn]);

  const { overdue, askedAgain } = useOverdue(auth.loggedIn === null && auth.reason === null);
  const tooOld = auth.reason !== "claude_missing" && isClaudeBelowMinimum(installed);
  const standing = claudeStanding(auth, { tooOld, updating, overdue });
  return {
    standing,
    wants: standing.state === "needs",
    tooOld,
    loginUnknown: auth.reason === "probe_failed" || overdue,
    offline,
    overdue,
    recheck: () => {
      askedAgain();
      send("check_auth");
      send("check_claude_version");
    },
  };
}

/** One line's words and buttons. */
interface Line {
  detail: ReactNode;
  bar?: "room" | "running" | ReactElement;
  verbs?: ReactNode;
}

function versionLine(
  auth: ReturnType<typeof useAuth>,
  version: ReturnType<typeof useClaudeVersion>,
  section: ClaudeSectionModel,
  home: boolean,
): Line {
  const { installed, latest } = version;
  const missing = auth.reason === "claude_missing";
  // What Tug waits on is filled; an update it does not need is not.
  const main = missing || section.tooOld;
  const verb = (label: string, onPress: () => void): ReactElement => (
    <Verb label={label} onPress={onPress} main={main} home={home && main} testId="install-cta" />
  );
  if (auth.downloadPaused) {
    return {
      detail: <ClaudeHeldBytes />,
      bar: "room",
      verbs: (
        <>
          <Verb label="Cancel" onPress={cancelDownload} testId="install-secondary" />
          {verb("Resume", () => resume(!missing))}
        </>
      ),
    };
  }
  if (auth.installing || auth.verifyingInstall) {
    // The last byte is where tugcast lets go of the download, so a Pause
    // offered past it would find nothing running.
    const counting = auth.installing && !auth.downloadFallback && !auth.downloadComplete;
    return {
      detail: auth.downloadRestarted ? (
        <span data-testid="configure-tug-restarted">Starting over with a newer version</span>
      ) : counting ? (
        <ClaudeDownloadDetail testId="configure-tug-progress" short />
      ) : (
        "Installing…"
      ),
      bar: <ClaudeDownloadBar testId="configure-tug-bar" />,
      verbs: counting ? (
        <Verb label="Pause" onPress={() => send("claude_download_pause")} testId="install-cta" />
      ) : undefined,
    };
  }
  if (auth.installError) return { detail: auth.installError, bar: "room", verbs: verb("Retry", install) };
  if (missing) return { detail: "Not installed", bar: "room", verbs: verb("Install", install) };
  if (version.updating) {
    return { detail: latest !== null ? `Installing ${latest}…` : "Installing…", bar: "running" };
  }
  if (version.updateError !== null) {
    return { detail: version.updateError, bar: "room", verbs: verb("Retry", update) };
  }
  if (section.tooOld && installed !== null) {
    return {
      detail: section.offline ? claudeTooOldOfflineCopy(installed) : claudeTooOldCopy(installed),
      bar: "room",
      verbs: verb("Update", update),
    };
  }
  const { detail, updatable } = claudeInstalledCopy(installed, latest);
  return updatable ? { detail, bar: "room", verbs: verb("Update", update) } : { detail };
}

/** The login's line, or `null` until there is a Claude Code to log in with. */
function accountLine(
  auth: ReturnType<typeof useAuth>,
  section: ClaudeSectionModel,
  home: boolean,
): Line | null {
  if (auth.reason === "claude_missing") return null;
  if (auth.signingIn) return { detail: "Finish in your browser.", bar: "running" };
  if (auth.loggedIn === true) return { detail: claudeAccountLine(auth.account) };
  if (section.tooOld) return { detail: "Log in after the update." };
  const verb = (label: string): ReactElement => (
    <Verb label={label} onPress={signIn} main home={home} testId="signin-cta" />
  );
  if (auth.reason === "probe_failed") {
    return { detail: authOfflineCopy("probe_failed"), bar: "room", verbs: verb("Retry") };
  }
  if (section.offline) {
    return { detail: authOfflineCopy("logged_out_offline"), bar: "room", verbs: verb("Log In") };
  }
  return auth.signInFailed
    ? { detail: "Login didn’t finish.", bar: "room", verbs: verb("Retry") }
    : { detail: "Logged out", bar: "room", verbs: verb("Log In") };
}

/** Where things stand, under the title. */
function claudeDescription(auth: ReturnType<typeof useAuth>, section: ClaudeSectionModel): string {
  if (section.standing.looking) return "Tug is looking for Claude Code…";
  if (section.overdue) return unansweredCopy("Claude Code");
  if (auth.reason === "claude_missing") return "Tug needs it to run a session.";
  if (section.tooOld) return "Tug needs a newer version to run a session.";
  if (auth.loggedIn === true) return "The engine Tug runs sessions on.";
  return "Tug needs a Claude login to run a session.";
}

export function ClaudeSection({
  section,
  logout,
  onAsk,
  onCancel,
  onLogOut,
  home,
  firstRun,
}: {
  section: ClaudeSectionModel;
  logout: LogoutView;
  onAsk: () => void;
  onCancel: () => void;
  onLogOut: () => void;
  home: boolean;
  firstRun: boolean;
}): ReactElement {
  const auth = useAuth();
  const version = useClaudeVersion();
  // The pay-per-token login the user confirmed sessions may run on ([B08]).
  const paidLogin = useTugbankValue(
    PAID_LOGIN_DOMAIN,
    PAID_LOGIN_CONFIRMED_KEY,
    parseConfirmedIdentity,
    null,
  );
  const { standing } = section;
  const loggedIn = auth.loggedIn === true;
  const unknown = standing.looking || section.overdue;
  const versionRow = versionLine(auth, version, section, home);
  const accountRow = accountLine(auth, section, home);
  // The shell's auth variables ([B05]): said when the user came to look, or
  // when Tug finds no login the shell may well have.
  const shell = shellAuthVarsCopy(auth.shellAuthVars);
  const paid = loggedIn && paidLogin !== null;
  const notes = paid || (shell !== null && (!firstRun || !loggedIn));
  return (
    <SetupSection
      standing={standing}
      icon={<Sparkles />}
      title="Claude Code"
      description={claudeDescription(auth, section)}
      question={section.overdue ? undefined : logoutWords("claude", logout)}
      footer={
        section.overdue ? (
          <Verb label="Recheck" onPress={section.recheck} main home={home} testId="claude-ask-again" />
        ) : logout.row === "answers" ? (
          <LogoutAnswers id="claude" onCancel={onCancel} onLogOut={onLogOut} />
        ) : logout.row === "offer" ? (
          <Verb label="Log Out…" onPress={onAsk} testId="signin-secondary" />
        ) : undefined
      }
    >
      {unknown ? undefined : (
        <>
          <Fact id="claude-version" name="Version" {...versionRow} />
          {accountRow !== null ? (
            <Fact id="claude-account" name="Account" {...accountRow}>
              {notes ? (
                <>
                  {paid ? (
                    <div className="configure-tug-note">
                      <Secondary>You allowed this.</Secondary>
                      {/* Forgetting it makes the next session ask before it bills. */}
                      <Verb label="Ask Again" onPress={() => void revokePaidLogin()} testId="paid-login-ask" />
                    </div>
                  ) : null}
                  {shell !== null && (!firstRun || !loggedIn) ? (
                    <div className="configure-tug-note" data-testid="configure-tug-shell-auth-note">
                      <Secondary>{shell.line}</Secondary>
                      <SetupInfo label="Why Tug doesn’t use your shell’s login" paragraphs={shell.info} />
                    </div>
                  ) : null}
                </>
              ) : undefined}
            </Fact>
          ) : null}
        </>
      )}
    </SetupSection>
  );
}
