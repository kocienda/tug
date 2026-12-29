/**
 * configure-tug-copy — pure copy helpers for ConfigureTug, split out from the component
 * so the wording rules are unit-testable without importing the CSS-bearing
 * `.tsx` (mirrors the `session-card-banner-spec` pattern). [D106]
 *
 * The panel never names Tug or speaks of it in the third person: it says what
 * was found or what to do, in as few words as will carry it.
 *
 * @module components/chrome/configure-tug-copy
 */

import type { AuthAccount } from "@/lib/auth-store";
import { CLAUDE_CODE_FLOOR_VERSION } from "@/lib/claude-code-versions";
import type { ProjectFolder } from "@/lib/project-folders-store";
import type { GhView } from "@/lib/gh-view";
import { compareDottedVersions, type OpenaiAccount, type OpenaiAuthSnapshot } from "@/lib/openai-auth-store";
import { CLAUDE_ENGINE } from "@/lib/session-metadata-store";

/**
 * Formal label for a Claude subscription tier (from `claude auth status`'s
 * `subscriptionType`), for the signed-in step's detail. Returns `undefined`
 * when unknown so the row simply omits the line — never a bare "subscription."
 * Unrecognized tiers are title-cased rather than leaked raw, so a future tier
 * still reads as a clean "Claude <Tier> plan".
 */
export function subscriptionLabel(
  type: string | null | undefined,
): string | undefined {
  const normalized = (type ?? "").trim().toLowerCase();
  switch (normalized) {
    case "":
      return undefined;
    case "max":
      return "Claude Max plan";
    case "pro":
      return "Claude Pro plan";
    case "team":
      return "Claude Team plan";
    case "enterprise":
      return "Claude Enterprise plan";
    case "free":
      return "Claude Free plan";
    default:
      return `Claude ${(type ?? "").trim().replace(/^\w/, (c) => c.toUpperCase())} plan`;
  }
}

/**
 * What the copy below needs to know about a login: the account fields the
 * auth store carries, of which only the source is always there.
 */
export type LoginFacts = Pick<AuthAccount, "email" | "loginSource"> &
  Partial<
    Pick<
      AuthAccount,
      | "subscriptionType"
      | "authMethod"
      | "apiKeySource"
      | "orgName"
      | "profile"
      | "subscriptionStored"
    >
  >;

/**
 * The login named in a sentence's middle — "logged in through …". Every
 * source but the subscription names where it lives, because that is what the
 * user needs to find it.
 */
export function loginSourcePhrase(account: LoginFacts): string {
  switch (account.loginSource) {
    case "subscription":
      return "your Claude subscription";
    case "console_profile":
      return account.profile
        ? `the ant CLI's "${account.profile.name}" Console profile`
        : "a Console profile from the ant CLI";
    case "environment_key":
      return `an API key from ${account.apiKeySource ?? "ANTHROPIC_API_KEY"}`;
    case "environment_token":
      return "an auth token from ANTHROPIC_AUTH_TOKEN";
    case "settings_helper":
      return "an apiKeyHelper in Claude Code's settings";
    case "unknown":
      return "an unidentified login";
  }
}

/** Who a pay-per-token login bills, as far as Tug knows. */
function billedTo(account: LoginFacts): string {
  switch (account.loginSource) {
    case "console_profile":
      return "its Console organization";
    case "environment_token":
      return "the organization the token belongs to";
    default:
      return "the organization that owns the key";
  }
}

/** Where a login that is not the subscription comes from, in a sentence. */
function originSentence(account: LoginFacts): string {
  switch (account.loginSource) {
    case "console_profile":
      return account.profile?.configDir
        ? `Set up by Anthropic's ant CLI, in ${account.profile.configDir}.`
        : "Set up by Anthropic's ant CLI.";
    case "environment_key":
      return `Set by ${account.apiKeySource ?? "ANTHROPIC_API_KEY"} in Claude Code's settings.`;
    case "environment_token":
      return "Set by ANTHROPIC_AUTH_TOKEN in Claude Code's settings.";
    case "settings_helper":
      return "Claude Code's settings run an apiKeyHelper command to get a key.";
    default:
      return "";
  }
}

/**
 * The plan's short name for the account's line — "Claude Max" — or
 * `undefined` when the tier is unknown. {@link subscriptionLabel} is the same
 * name with "plan" on, for sentences that read "on the Claude Max plan".
 */
export function planName(type: string | null | undefined): string | undefined {
  return subscriptionLabel(type)?.replace(/ plan$/, "");
}

/** What every pay-per-token login says after its source on the account's line. */
export const PAID_LOGIN_DETAIL = "Billed per token, not your Claude plan";

/**
 * Who Claude Code is logged in as, naming the source in words ([B01]).
 *
 * It names the account and then its plan. A login that is
 * not a subscription names its source where the account would stand, and says
 * the one thing the user cares about, that it is billed per token rather than
 * to their plan — which also covers a stored subscription being outranked
 * ([B04]); Log Out names the outranked login and where the login is set.
 */
export function claudeAccountLine(account: LoginFacts | null): string {
  if (account === null) return "Logged in";
  const email = account.email?.trim();
  if (account.loginSource === "subscription") {
    const known = [email, planName(account.subscriptionType)].filter(Boolean);
    return known.length > 0 ? known.join(" · ") : "Your Claude subscription";
  }
  if (account.loginSource === "unknown") {
    return "Unknown account. It may be billed per token.";
  }
  const source =
    account.loginSource === "console_profile"
      ? account.profile
        ? `Console profile “${account.profile.name}”`
        : "Console profile"
      : account.loginSource === "environment_key"
        ? "API key"
        : account.loginSource === "environment_token"
          ? "Auth token"
          : "Key helper";
  return `${source} · ${PAID_LOGIN_DETAIL}`;
}

/**
 * What logging out of Claude gives up. Names the login being logged out of,
 * so the user knows which one it is:
 * a subscription by its email and plan from {@link subscriptionLabel},
 * anything else by its source ([B01]). A Console profile beneath a
 * subscription is said aloud, because a logout leaves Claude Code signed in
 * through it ([B04]); the consequence then drops the promise of having to log
 * in again, which would be false.
 */
export function logoutConfirmMessage(account: LoginFacts | null): string {
  const consequence =
    "Your in-progress turns will stop, and you'll need to log in again to continue.";
  if (account === null) return consequence;
  if (account.loginSource !== "subscription") {
    const who =
      account.loginSource === "unknown"
        ? "Claude Code's login can't be identified, so it may not be your Claude subscription."
        : `You're logged in through ${loginSourcePhrase(account)}, which is not your Claude subscription.`;
    return `${who} ${consequence}`;
  }
  const email = account.email?.trim();
  const plan = subscriptionLabel(account.subscriptionType);
  const who = email
    ? plan
      ? `You're logged in as ${email} on the ${plan}.`
      : `You're logged in as ${email}.`
    : plan
      ? `You're logged in with your Claude subscription, on the ${plan}.`
      : "You're logged in with your Claude subscription.";
  if (account.profile) {
    return `${who} Logging out removes that login, but Claude Code will then fall back to ${loginSourcePhrase({ ...account, loginSource: "console_profile" })}, which is billed per token to its Console organization. Your in-progress turns will stop.`;
  }
  return `${who} ${consequence}`;
}

/** The question a Claude section asks before a logout, led by the work it would stop. */
export function claudeLogoutQuestion(account: LoginFacts | null, working: number): string {
  const work =
    working === 0 ? "" : working === 1 ? "1 session is working. " : `${working} sessions are working. `;
  return `Log out of Claude? ${work}${logoutConfirmMessage(account)}`;
}

/** The command that logs the `ant` CLI out of its active Console profile. */
export const ANT_LOGOUT_COMMAND = "ant auth logout";

/**
 * What Log Out can do for a login ([B02]). Only the subscription is one Tug
 * can clear itself, with `claude auth logout`; a Console profile belongs to
 * the `ant` CLI, so Tug offers that CLI's command for the user to run; a key,
 * token or helper lives in Claude Code's settings, so Tug says where. A login
 * Tug can't identify keeps today's flow, since `claude auth logout` is the
 * only door there is and the re-probe afterwards says what it left ([B03]).
 */
export type LogoutAction = "logout" | "offer_command" | "explain";

export function logoutActionFor(account: LoginFacts | null): LogoutAction {
  switch (account?.loginSource) {
    case "console_profile":
      return "offer_command";
    case "environment_key":
    case "environment_token":
    case "settings_helper":
      return "explain";
    default:
      return "logout";
  }
}

/**
 * The step that removes a login Tug can't clear itself, as a sentence, or
 * `""` for a login Tug logs out of directly.
 */
export function logoutStepSentence(account: LoginFacts | null): string {
  if (account === null) return "";
  switch (account.loginSource) {
    case "console_profile":
      return `To log out of it, run ${ANT_LOGOUT_COMMAND} in a terminal.`;
    case "environment_key": {
      const name = account.apiKeySource ?? "ANTHROPIC_API_KEY";
      return `To stop using it, remove ${name} from the env block of Claude Code's settings.json.`;
    }
    case "environment_token":
      return "To stop using it, remove ANTHROPIC_AUTH_TOKEN from the env block of Claude Code's settings.json.";
    case "settings_helper":
      return "To stop using it, remove apiKeyHelper from Claude Code's settings.json.";
    default:
      return "";
  }
}

/**
 * What stands in Log Out's place for a login Tug can't clear itself ([B02]):
 * what the login is, that Tug can't remove it, and the step that does.
 */
export function logoutUnavailableCopy(account: LoginFacts): string {
  const where = originSentence(account);
  return `You're logged in through ${loginSourcePhrase(account)}, which can't be removed here.${where ? ` ${where}` : ""} ${logoutStepSentence(account)}`;
}

/**
 * The report after a logout that left a login in place ([B03]). Under the
 * precedence order the one source that sits beneath a subscription is a
 * Console profile, so that is the ordinary case; a subscription still in
 * place after a logout that said it worked is said as plainly.
 */
export function logoutRemainingCopy(account: LoginFacts): string {
  if (account.loginSource === "subscription") {
    return "Claude Code reported the logout as done, but it is still logged in with your Claude subscription.";
  }
  const step = logoutStepSentence(account);
  const billed =
    account.loginSource === "unknown"
      ? " It may be billed per token."
      : ` It is billed per token to ${billedTo(account)}.`;
  return `Your subscription login was removed, but Claude Code is still logged in through ${loginSourcePhrase(account)}.${billed}${step ? ` ${step}` : ""}`;
}

/**
 * The line for auth variables the card's shell sets ([B05]), and the
 * explanation behind its (i), or `null` when it sets none. The line says
 * what: Tug doesn't use them. The explanation says why — tugcast strips them
 * so sessions run on the login made here, never on a key exported for other
 * work — and the one consequence worth knowing: `claude` in a terminal still
 * uses them, so the two can be logged in differently. Tug never edits the
 * shell, so neither offers anything to press.
 */
export function shellAuthVarsCopy(
  vars: readonly string[],
): { line: string; info: readonly string[] } | null {
  if (vars.length === 0) return null;
  const names =
    vars.length === 1
      ? vars[0]
      : `${vars.slice(0, -1).join(", ")} and ${vars[vars.length - 1]}`;
  const it = vars.length === 1 ? "it" : "them";
  const keyOnly = vars.length === 1 && vars[0] === "ANTHROPIC_API_KEY";
  return {
    line: keyOnly
      ? "Your shell’s API key isn’t used."
      : "Your shell’s Claude login isn’t used.",
    info: [
      keyOnly
        ? "Your shell sets ANTHROPIC_API_KEY. Your sessions leave it out, so they run on your Claude plan and aren’t billed per token to that key."
        : `Your shell sets ${names}. Your sessions leave ${it} out, so they run on the login you make here.`,
      `claude in a terminal still uses ${it}, so it may be logged in to a different account.`,
    ],
  };
}

/**
 * Compare two `MAJOR.MINOR.PATCH[-pre]` versions numerically: negative when
 * `a` is older than `b`, positive when newer, zero when the same. Numeric
 * segments compare as numbers (so 2.1.9 is older than 2.1.10); a pre-release
 * suffix sorts before the release it leads to, matching semver.
 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string): { nums: number[]; pre: string } => {
    const [core, ...rest] = v.trim().split("-");
    return {
      nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0),
      pre: rest.join("-"),
    };
  };
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.nums.length, right.nums.length); i++) {
    const diff = (left.nums[i] ?? 0) - (right.nums[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  if (left.pre === right.pre) return 0;
  // A pre-release precedes its own release: 2.2.0-rc.1 < 2.2.0.
  if (left.pre === "") return 1;
  if (right.pre === "") return -1;
  return left.pre < right.pre ? -1 : 1;
}

/**
 * The version line once Claude Code is present: what version is here,
 * and whether the `latest` channel has a newer one. Every field is optional on
 * the wire — a machine with no network knows its own version but not the
 * channel's, and a version lookup that has not answered yet knows neither — so
 * the line says only what is known rather than guessing.
 *
 * `updatable` is what drives the Update CTA: it is true only when both versions
 * are known AND the installed one is genuinely older. A locally built or
 * ahead-of-channel `claude` therefore reads as current, never as behind.
 */
export function claudeInstalledCopy(
  installed: string | null,
  latest: string | null,
): { detail: string; updatable: boolean } {
  if (installed === null) return { detail: "Installed", updatable: false };
  if (latest === null) return { detail: installed, updatable: false };
  const updatable = compareVersions(installed, latest) < 0;
  return {
    detail: updatable ? `${installed} · ${latest} is available` : `${installed} · Up to date`,
    updatable,
  };
}

/**
 * The oldest Claude Code Tug will run against. Below it the update stops being
 * an optional offer: Configure Tug claims the app (`setupClaim`) until it
 * lands. Raise it when Tug starts depending on something a newer Claude Code
 * introduced.
 *
 * The number is written in `capabilities/FLOOR`, plain text beside the capture
 * pointer, so that what the release tooling reads and what the panel enforces
 * are one value; `lib/claude-code-versions` is how it gets here.
 */
export const MIN_CLAUDE_CODE_VERSION = CLAUDE_CODE_FLOOR_VERSION;

/**
 * Whether the installed Claude Code is older than Tug's floor. An unknown
 * version (`null` — not installed, or not probed yet) is not "too old": a
 * missing install is said as one, and an unanswered probe is not
 * evidence of anything.
 */
export function isClaudeBelowMinimum(
  installed: string | null,
  minimum: string = MIN_CLAUDE_CODE_VERSION,
): boolean {
  return installed !== null && compareVersions(installed, minimum) < 0;
}

/** The version line when the installed Claude Code is below the floor. */
export function claudeTooOldCopy(
  installed: string,
  minimum: string = MIN_CLAUDE_CODE_VERSION,
): string {
  return `${installed} · Needs ${minimum} or later`;
}

/**
 * The version line when the installed Claude Code is below the floor
 * and the host reports no route: the one fix is a download, and it cannot
 * happen right now. The Update button stays beside it for when the network is
 * back. The line carries the reason, and says what the user is left with,
 * because in this state the panel has let go of the app (`setupClaim`).
 */
export function claudeTooOldOfflineCopy(
  installed: string,
  minimum: string = MIN_CLAUDE_CODE_VERSION,
): string {
  return `You’re offline. You can read your sessions, but a turn needs ${minimum} or later. This Mac has ${installed}.`;
}

/**
 * Why a turn cannot start on this machine's Claude Code, or `null` when it
 * can. Below the floor Tug does not hand a turn to a CLI it was not built
 * against. Normally Configure Tug holds the app before a card is reachable;
 * the one way to be at a composer below the floor is the offline relaxation in
 * `setupClaim`, so the sentence says where the fix is
 * and that it needs the network.
 *
 * An unknown version refuses nothing, exactly as in
 * {@link isClaudeBelowMinimum}.
 */
export function claudeTooOldTurnRefusal(
  installed: string | null,
  minimum: string = MIN_CLAUDE_CODE_VERSION,
): string | null {
  if (installed === null || !isClaudeBelowMinimum(installed, minimum)) return null;
  return `Can't start a turn: Tug needs Claude Code ${minimum} or later and this Mac has ${installed}. Update it from Tug › Configure Tug… when you're back online.`;
}

/**
 * Why a turn cannot start in a session running on `engine`, or `null` when
 * it can. The one question every place that sends a turn asks: the composer's
 * send, `/compact`, the command after it, and a plan review. Claude Code's
 * floor ({@link claudeTooOldTurnRefusal}) is Claude's alone, so it is applied
 * only to a Claude session; an engine with no floor refuses nothing.
 */
export function sessionTurnRefusal(engine: string, installedClaude: string | null): string | null {
  return engine === CLAUDE_ENGINE ? claudeTooOldTurnRefusal(installedClaude) : null;
}

/**
 * What a suggested folder holds, said under its path: the counts it was ranked
 * by. A look that stopped at its bound says there may be more.
 */
export function projectFolderFound(folder: ProjectFolder): string {
  const { kind, projects, partial, worked } = folder;
  if (kind === "one") return "One project. Every session opens in it.";
  if (kind === "new") return "New folder. Each project gets a folder inside.";
  const held = `${partial ? "At least " : ""}${projects} ${projects === 1 ? "project" : "projects"}.`;
  if (worked === 0) return held;
  const which = projects === 1 && !partial ? "it" : `${worked} of them`;
  return `${held} You have worked in ${which} with Claude Code or Codex.`;
}

/**
 * The size of Apple's Command Line Tools, said out loud. An Install button that
 * does not say what it costs is an ambush: a user on a metered connection or a
 * nearly-full disk deserves the number before they press it, not after.
 */
export const COMMAND_LINE_TOOLS_SIZE = "about 3 GB";

/** What git's version line says and offers, in whichever state the probe left it. */
export interface HostToolsCopy {
  detail: string;
  /** Apple's installer is running. */
  working?: boolean;
  /** The button that asks Apple for git. */
  cta?: "Install" | "Retry";
  /** Looking again. */
  recheck?: boolean;
}

/**
 * git's version line, from the probe's answer and the offer's state.
 *
 * The six readings, in the order they are decided:
 *
 *   - **probing** — the frame has not landed. The line says so rather than
 *     guessing, because the guess it would otherwise make ("no git") is the one
 *     that puts a 3 GB ask in front of a machine that already has git.
 *   - **offer failed** — `xcode-select --install` genuinely could not run, and
 *     the line offers a retry. Note that "already installed" is *not* a failure:
 *     tugcast folds that exit into success, since it is the normal answer on a
 *     configured machine.
 *   - **present** — a git at or above the floor. Settled, and asks nothing.
 *   - **offer accepted, waiting** — Apple's installer is running in its own UI,
 *     which the backend cannot await. The line waits with it and carries
 *     **Recheck** for the user whose install finished without the watch seeing
 *     it, or who took the manual route.
 *   - **below the floor** — a git that answered but is too old. Where that git
 *     is Apple's, the same Command Line Tools install is the fix and it is
 *     offered. Where it is a third-party git the user installed themselves,
 *     it is not: installing Apple's tools would leave the older git first on
 *     `PATH` and change nothing, so the line names the path and leaves the
 *     update to its owner, with **Recheck** for when it is done. Setup waits on
 *     git, so a reading with no button at all would be a wait with no way out.
 *   - **absent** — no git at all, and the offer proper, with the size said out
 *     loud.
 *
 * Pure, so every branch is pinned without launching the app — which matters
 * more here than usual, because the machine running the tests always has git
 * and could otherwise only ever reach one of the six.
 */
export function hostToolsCopy(tools: {
  gitVersion: string | null;
  gitPath: string | null;
  developerDir: string | null;
  gitFloor: string | null;
  usable: boolean;
  probed: boolean;
  offering: boolean;
  offerError: string | null;
}): HostToolsCopy {
  const floor = tools.gitFloor ?? "2.23";
  if (!tools.probed) return { detail: "Looking for git…" };
  if (tools.offerError !== null) return { detail: tools.offerError, cta: "Retry" };
  if (tools.usable) return { detail: tools.gitVersion ?? "Installed" };
  if (tools.offering) return { detail: "Follow Apple’s installer.", working: true, recheck: true };
  if (tools.gitVersion !== null) {
    // A git that answered, and is too old. `developerDir` is set only when the
    // probe had to ask about it, which is exactly the Apple-git case.
    return tools.developerDir !== null
      ? { detail: `${tools.gitVersion} · Needs ${floor} or later`, cta: "Install" }
      : {
          detail: `${tools.gitVersion} at ${tools.gitPath ?? "an unknown path"} · Needs ${floor} or later`,
          recheck: true,
        };
  }
  return {
    detail: `Not installed. It comes with Apple’s Command Line Tools, ${COMMAND_LINE_TOOLS_SIZE}.`,
    cta: "Install",
  };
}

/**
 * How long a section waits on an answer before it says there was none and
 * offers to ask again, and how long a first run holds the app for the login's.
 *
 * A probe that ran and failed answers for itself, so the only silence left is
 * a backend that never answered at all — a tugcast that did not come up, a
 * frame lost on a transport that reconnected. Twelve seconds is past the login
 * probe's own five-second deadline with room for the round-trip, so this fires
 * only when an answer never arrived rather than racing it.
 */
export const CONFIGURE_TUG_PROBE_DEADLINE_MS = 12_000;

/**
 * Why Claude Code's login could not be read, or could not be made, when the
 * network is what is missing.
 *
 * `probe_failed` — Tug asked and got no answer, so it does not know whether
 * the user is logged in, and must not say they are out. `logged_out_offline` —
 * Tug knows they are logged out *and* that the host reports no route, so the
 * browser round-trip that would fix it cannot work. The button stands beside
 * either one: it is the only way to try again once the network is back.
 */
export type AuthOfflineReading = "probe_failed" | "logged_out_offline";

export function authOfflineCopy(reading: AuthOfflineReading): string {
  return reading === "probe_failed"
    ? "Couldn’t check. Claude Code didn’t answer."
    : "Logged out. You’re offline.";
}

// ---------------------------------------------------------------------------
// OpenAI Codex — the optional section ([B14], [B23])
// ---------------------------------------------------------------------------

/** The sign-in button, exactly as OpenAI's guidelines give it ([B23]). */
export const CHATGPT_SIGN_IN_LABEL = "Continue with ChatGPT";

/** What a Codex session is labelled with ([B23]). */
export const CHATGPT_PLAN_LABEL = "Using ChatGPT plan";

/** The link beside {@link CHATGPT_PLAN_LABEL}, and the plan-limit notice's. */
export const MANAGE_USAGE_LABEL = "Manage usage";

/** Where {@link MANAGE_USAGE_LABEL} goes ([B23]). */
export const MANAGE_USAGE_URL = "https://chatgpt.com/settings/usage";

/** What a Codex session on an API key is labelled with. */
export const API_KEY_LABEL = "Using API key";

/** The link beside {@link API_KEY_LABEL}, and the spend-limit notice's. */
export const API_USAGE_LABEL = "API usage";

/** Where {@link API_USAGE_LABEL} goes: what the key's organization has spent. */
export const API_USAGE_URL = "https://platform.openai.com/usage";


/** OpenAI's one-time notice, shown after the first sign-in on this machine ([B23]). */
export const OPENAI_FIRST_SIGN_IN_NOTICE = {
  title: "You’re using your ChatGPT plan in Tug",
  paragraphs: [
    "Codex sessions in Tug run on your ChatGPT plan and count toward its usage limits, the same as Codex anywhere else.",
    "You can see and manage your usage at any time from Manage usage.",
  ],
  ok: "OK",
} as const;

/** The title of a Codex session's plan-limit notice. */
export const CHATGPT_PLAN_LIMIT_TITLE = "ChatGPT plan limit reached";

/** The title of the notice for a spend limit on a key, its project or its organization. */
export const API_SPEND_LIMIT_TITLE = "API spend limit reached";

/** What a session is labelled with on each account. */
export const OPENAI_ACCOUNT_LABEL: Readonly<Record<OpenaiAccount, string>> = {
  plan: CHATGPT_PLAN_LABEL,
  key: API_KEY_LABEL,
};

/** Each account's usage page, as the link beside the label offers it. */
export const OPENAI_USAGE_LINK: Readonly<Record<OpenaiAccount, { label: string; url: string }>> = {
  plan: { label: MANAGE_USAGE_LABEL, url: MANAGE_USAGE_URL },
  key: { label: API_USAGE_LABEL, url: API_USAGE_URL },
};

/**
 * A ChatGPT plan's name (`plus` → "Plus"), beside an account in a section whose
 * words already say ChatGPT. `undefined` when unknown, so it is left out.
 */
export function chatgptPlanName(planType: string | null | undefined): string | undefined {
  const normalized = (planType ?? "").trim();
  if (normalized === "") return undefined;
  return normalized.replace(/^\w/, (c) => c.toUpperCase());
}

/** What a line in Codex's section asks of its button. */
export type CodexAction = "recheck" | "sign-in" | "cancel-sign-in" | "use-plan";

/** One line of Codex's section. */
export interface CodexFactCopy {
  detail: string;
  /** Work the user started is under way. */
  working?: boolean;
  /** A command to run in a terminal, shown under the line with Copy and Recheck. */
  command?: string;
  cta?: { label: string; action: CodexAction };
}

/** What goes before a command, for the user to run themselves. */
const RUN_THIS = "Run this in a terminal:";

/**
 * Codex's version: current, below the floor, or missing. Missing and too old
 * show the command tugcast chose for this Mac and a Recheck; Tug installs
 * nothing ([B14]).
 */
export function codexVersionCopy(snapshot: OpenaiAuthSnapshot): CodexFactCopy {
  const { installed, floor, command } = snapshot;
  if (!snapshot.versionProbed) return { detail: "Looking for Codex…" };
  const lacks =
    installed === null
      ? "Not installed."
      : floor !== null && compareDottedVersions(installed, floor) < 0
        ? `${installed} · Needs ${floor} or later.`
        : null;
  if (lacks === null) return { detail: installed ?? "" };
  // Recheck stands beside the command; with none to show it is the line's own button.
  return command !== null
    ? { detail: `${lacks} ${RUN_THIS}`, command }
    : { detail: lacks, cta: { label: "Recheck", action: "recheck" } };
}

/** Who is logged in to ChatGPT, by address and plan. */
function chatgptAccount(snapshot: OpenaiAuthSnapshot): string {
  return [snapshot.email ?? "Unknown account", chatgptPlanName(snapshot.planType)]
    .filter((part) => part !== undefined)
    .join(" · ");
}

/**
 * The ChatGPT account, or `null` when there is no `codex` to use one with and
 * none is held. The button reads {@link CHATGPT_SIGN_IN_LABEL} wherever it
 * offers a login, because OpenAI requires those words. Logged in, the line
 * names the account and its plan, and offers Use when sessions are not running
 * on it, as when an API key stored earlier is in use; a Use that failed says
 * why. While it waits on the browser it offers Cancel, and says so when the
 * wait is on a login that was already open.
 */
export function chatgptAccountCopy(snapshot: OpenaiAuthSnapshot): CodexFactCopy | null {
  const signIn = { label: CHATGPT_SIGN_IN_LABEL, action: "sign-in" as const };
  if (snapshot.signingIn) {
    return {
      detail: snapshot.signInAlreadyOpen
        ? "Finish the login already open in your browser."
        : "Finish in your browser.",
      working: true,
      cta: { label: "Cancel", action: "cancel-sign-in" },
    };
  }
  if (snapshot.installed === null && snapshot.signedIn !== true) return null;
  if (!snapshot.authProbed) return { detail: "Checking your login…" };
  if (snapshot.signedIn === true) {
    if (snapshot.account === "plan") return { detail: chatgptAccount(snapshot) };
    return {
      detail: snapshot.accountError?.message ?? `${chatgptAccount(snapshot)} · Not in use`,
      cta: { label: "Use", action: "use-plan" },
    };
  }
  if (snapshot.signedIn === null) return { detail: "Couldn’t check your login.", cta: signIn };
  // Ahead of a failure with no reason of its own: a sign-in that finished on
  // an account with no plan is one, and this is its reason.
  if (snapshot.reason === "no_plan_usage" && snapshot.signInError === null) {
    return { detail: "This account’s plan doesn’t include Codex.", cta: signIn };
  }
  if (snapshot.signInFailed) {
    return { detail: snapshot.signInError ?? "Login didn’t finish.", cta: signIn };
  }
  return {
    detail:
      snapshot.account === "key"
        ? "Codex is on an API key. Logging in moves it to your ChatGPT plan."
        : "Logged out",
    cta: signIn,
  };
}

/** What Codex is to someone deciding whether to use it. */
export const CODEX_ABOUT = "A second engine for sessions, on your ChatGPT plan.";

/** What Tug found of Codex, said while it is not in use. */
export function codexFound(snapshot: OpenaiAuthSnapshot): string {
  if (!snapshot.versionProbed) return "Looking for Codex…";
  if (snapshot.installed === null) {
    return "Codex not found. Install it to run sessions on your ChatGPT plan.";
  }
  const found = `Codex ${snapshot.installed} found.`;
  if (!snapshot.authProbed) return `${found} Checking login…`;
  if (snapshot.signedIn === true) {
    const plan = chatgptPlanName(snapshot.planType);
    return `${found} Logged in as ${snapshot.email ?? "an unknown account"}${plan === undefined ? "" : ` on ChatGPT ${plan}`}.`;
  }
  if (snapshot.account === "key") return `${found} On an API key.`;
  return snapshot.signedIn === null
    ? `${found} Login not checked.`
    : `${found} No login.`;
}

/**
 * What logging out of ChatGPT gives up, as {@link logoutConfirmMessage} says it
 * of Claude: the account, then what it does to Codex sessions.
 * Logging out never moves sessions onto a stored key.
 */
export function chatgptLogoutConfirmMessage(snapshot: OpenaiAuthSnapshot): string {
  const who = snapshot.email
    ? `You're logged in as ${snapshot.email}.`
    : "You're logged in with your ChatGPT account.";
  if (snapshot.account === "key") {
    return `${who} Your Codex sessions run on your API key, so they carry on.`;
  }
  return `${who} Your Codex sessions can't take another turn until you log in again.`;
}

// ---------------------------------------------------------------------------
// The code hosts, for Lookout
// ---------------------------------------------------------------------------

/** What is known of a code host's CLI. `cli` is `null` before the first answer. */
export interface HostCli {
  cli: GhView | null;
  version: string | null;
  checking: boolean;
}

/** One line of a code host's section. */
export interface HostFactCopy {
  detail: string;
  /** A command to run in a terminal, shown under the line with Copy and Recheck. */
  command?: string;
  /** A page to install from, offered as Download beside Recheck. */
  download?: string;
  /** Recheck is the line's own button, there being nothing else to press. */
  recheck?: true;
}

/**
 * The CLI's version. One that is here is here whatever its login, so a check
 * that could not tell never reads as a missing CLI. Missing, it shows the
 * command tugcast chose for this Mac, or the install page when there is none.
 */
export function hostVersionCopy({ cli, version, checking }: HostCli): HostFactCopy {
  if (cli === null) return { detail: "Looking for it…" };
  if (cli.state !== "missing") return { detail: version ?? "Installed" };
  if (cli.offer !== null) return { detail: `Not installed. ${RUN_THIS}`, command: cli.offer };
  if (checking) return { detail: "Finding the newest version…" };
  return cli.download !== null
    ? { detail: "Not installed.", download: cli.download }
    : { detail: "Not installed.", recheck: true };
}

/**
 * Who is logged in, or `null` until there is a CLI to log in with. When it did
 * not say whether anyone is, the line gives its reason and looks again.
 */
export function hostAccountCopy({ cli, checking }: HostCli): HostFactCopy | null {
  switch (cli?.state) {
    case undefined:
    case "missing":
      return null;
    case "signedIn":
      return { detail: cli?.account ?? "Logged in" };
    case "signedOut":
      return cli?.offer
        ? { detail: `Logged out. ${RUN_THIS}`, command: cli.offer }
        : { detail: "Logged out", recheck: true };
    case "unknown":
      return checking
        ? { detail: "Checking your login…" }
        : { detail: cli?.detail ?? "Couldn’t check your login.", recheck: true };
  }
}

/** The words of one code host's section. */
export interface HostWords {
  name: string;
  /** What it gives, whether it is in use or on offer. */
  shows: string;
}

export const HOST_WORDS: Readonly<Record<"github" | "gitlab", HostWords>> = {
  github: { name: "GitHub", shows: "pull requests and reviews" },
  gitlab: { name: "GitLab", shows: "merge requests and reviews" },
};

/** What a host in use is for. */
export function hostAbout({ shows }: HostWords): string {
  return `${shows.replace(/^\w/, (c) => c.toUpperCase())}, in the Lookout card.`;
}

/**
 * What was found of a host's CLI, said while the host is not in use. A login
 * that could not be checked reads as none: the button is the same either way,
 * and the account line gives the reason once the host is in use.
 */
export function hostFound({ name, shows }: HostWords, { cli }: HostCli): string {
  const found = `${name} CLI found.`;
  switch (cli?.state) {
    case undefined:
      return `Looking for the ${name} CLI…`;
    case "missing":
      return `${name} CLI not found. Install it to see ${shows} in Lookout.`;
    case "signedIn":
      return cli?.account ? `${found} Logged in as ${cli.account}.` : `${found} Logged in.`;
    case "signedOut":
    case "unknown":
      return `${found} No login.`;
  }
}

/** What a section says when Tug asked about `what` and heard nothing back. */
export function unansweredCopy(what: string): string {
  return `Couldn’t check ${what}.`;
}

