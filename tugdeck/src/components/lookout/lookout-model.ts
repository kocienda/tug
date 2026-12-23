/**
 * lookout-model.ts — what the Lookout card draws, as data.
 *
 * Pure functions from a {@link LookoutSnapshot} to the card's parts and their
 * words:
 *
 * - **the status header**: a dot's state, a word or two, the sentence behind
 *   them for the tooltip, and when the card last read;
 * - **the stop**, which takes the whole card when `gh` cannot read at all:
 *   what is wrong, what to do, and the command that does it;
 * - **the strips** under the header for trouble with PRs on hand: a failed
 *   read, a spent rate limit, live events off;
 * - **a PR's tile**: the flags that ask something of the user, its checks as
 *   a bar of segments, the failed checks that get rows of their own, and the
 *   rest as one line of counts;
 * - **the empty state** where the tiles would stand;
 * - the update-mode rows of its `⋯` menu, and the prompt a failed check is
 *   handed to a session with, and where it goes.
 *
 * The card renders what these return and decides nothing itself, so every
 * word it shows is tested here. The design is the one the `lookout-look`
 * spike settled.
 *
 * @module components/lookout/lookout-model
 */

import type {
  CheckOutcome,
  LookoutCheck,
  LookoutMode,
  LookoutPr,
  LookoutSnapshot,
} from "@/lib/lookout-store";
import type { PaneTitleBarItem } from "@/lib/pane-title-bar-items-store";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

/** A time of day in the user's own clock, hours and minutes. */
export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// ── Rows ───────────────────────────────────────────────────────────────────

/** One row of the card's list: a PR's tile. */
export interface LookoutRow {
  id: string;
  kind: "pr";
  role: "cell";
  pr: LookoutPr;
}

/** The list: a tile per PR, newest first, as the snapshot carries them. */
export function buildLookoutRows(prs: readonly LookoutPr[]): LookoutRow[] {
  return prs.map((pr) => ({ id: `pr:${pr.repo}#${pr.number}`, kind: "pr", role: "cell", pr }));
}

/**
 * The line under the tiles when the search matched more open PRs than a read
 * carries, or null when it carried them all.
 */
export function hiddenPrsLine(snapshot: LookoutSnapshot): string | null {
  const hidden = snapshot.prsHidden;
  if (hidden <= 0) return null;
  return `${hidden} more open pull ${hidden === 1 ? "request" : "requests"} not shown.`;
}

// ── The status header ──────────────────────────────────────────────────────

/** What the header's dot says. */
export type LookoutStatus = "live" | "polling" | "paused" | "manual" | "reading" | "offline";

/** The header: the dot, its word or two, the sentence behind them, the read. */
export interface LookoutStatusLine {
  status: LookoutStatus;
  word: string;
  /** The sentence the word stands for, on hover. */
  title: string;
  /** When the card last read, or "" before it has. */
  read: string;
}

/**
 * The header for the snapshot. A read in flight says so first; a `gh` that
 * cannot read says the card is not connected; then the mode: Manual, or in
 * Automatic the checks timer stopped at its horizon, the event stream off so
 * the timer runs alone, or live. Before the first frame says, the card reads
 * only as Manual does, so it says so.
 */
export function statusLine(
  snapshot: LookoutSnapshot,
  clock: (ms: number) => string = formatClock,
): LookoutStatusLine {
  const read = snapshot.readAtMs === null ? "" : `Updated ${clock(snapshot.readAtMs)}`;
  const line = (status: LookoutStatus, word: string, title: string): LookoutStatusLine => ({
    status,
    word,
    title,
    read,
  });
  if (snapshot.reading) return line("reading", "Reading…", "Reading GitHub now.");
  if (snapshot.gh !== null && snapshot.gh.state !== "signedIn") {
    return line("offline", "Not connected", "Lookout cannot read GitHub through gh.");
  }
  if (snapshot.mode !== "automatic") {
    return line("manual", "Manual", "Manual: Lookout reads only when you press Refresh.");
  }
  if (snapshot.timer === "stopped") {
    return line(
      "paused",
      "Paused after 6 h",
      "The checks timer stopped after 6 hours of checks. Refresh starts it again.",
    );
  }
  if (snapshot.eventsOff !== null) {
    return line(
      "polling",
      "Every 30 s",
      `Live events are off for this account, so Lookout checks every 30 s. GitHub said: ${snapshot.eventsOff}`,
    );
  }
  return line(
    "live",
    "Live",
    "Automatic: GitHub's events update the card as they happen, and running checks are read every 30 s.",
  );
}

// ── The stop: gh cannot read at all ────────────────────────────────────────

/** What takes the whole card when `gh` cannot read for it. */
export interface LookoutStop {
  kind: "missing" | "signedOut" | "unknown";
  tone: "caution" | "danger";
  title: string;
  message: string;
  /** The command that fixes it, to be run in a terminal. */
  command: string | null;
  /** The page to install `gh` from, when there is no command for it. */
  download: string | null;
  /** What `gh` said, when it said something. */
  detail: string | null;
  /** The button's words; it reads again. */
  action: string;
}

/** The stop for the snapshot's `gh`, or null when `gh` is ready or not probed yet. */
export function ghStop(snapshot: LookoutSnapshot): LookoutStop | null {
  const gh = snapshot.gh;
  if (gh === null) return null;
  const run = (command: string | null): string =>
    command !== null ? " Run this in a terminal, then check again." : "";
  switch (gh.state) {
    case "signedIn":
      return null;
    case "missing":
      return {
        kind: "missing",
        tone: "caution",
        title: "Install the GitHub CLI",
        message: `Lookout reads your pull requests through gh, GitHub's command-line tool.${
          gh.download !== null ? " Download it from GitHub, then check again." : run(gh.offer)
        }`,
        command: gh.offer,
        download: gh.download,
        detail: null,
        action: "Check Again",
      };
    case "signedOut":
      return {
        kind: "signedOut",
        tone: "caution",
        title: "Sign in to GitHub",
        message: `gh is installed but not signed in to any account.${run(gh.offer)}`,
        command: gh.offer,
        download: null,
        detail: null,
        action: "Check Again",
      };
    case "unknown":
      return {
        kind: "unknown",
        tone: "danger",
        title: "The GitHub CLI isn't answering",
        message: `Lookout asked gh whether it is signed in and got no answer.${gh.detail ? " gh said:" : ""}`,
        command: null,
        download: null,
        detail: gh.detail ?? null,
        action: "Try Again",
      };
  }
}

// ── Strips: trouble with PRs on hand ───────────────────────────────────────

/** One strip under the header. */
export interface LookoutStrip {
  kind: "error" | "rateLimit" | "eventsOff";
  tone: "danger" | "caution" | "info";
  text: string;
  /** The words that came back, under the text; for events off, behind Why?. */
  detail: string | null;
  /** The strip reads again (Retry) or shows its detail (Why?). */
  action: "retry" | "why" | null;
}

/** Whether a failed read's words say the rate limit is spent. */
export function isRateLimit(error: string): boolean {
  return /rate limit/i.test(error);
}

/**
 * The strips for the snapshot, at most one about the read and one about the
 * event stream. Under a stop there are none: the stop says it all.
 */
export function troubleStrips(
  snapshot: LookoutSnapshot,
  clock: (ms: number) => string = formatClock,
): LookoutStrip[] {
  if (ghStop(snapshot) !== null) return [];
  const strips: LookoutStrip[] = [];
  const error = snapshot.error;
  if (error !== null) {
    const shown =
      snapshot.prs.length > 0 && snapshot.prsReadAtMs !== null
        ? ` Showing ${clock(snapshot.prsReadAtMs)}.`
        : "";
    strips.push(
      isRateLimit(error)
        ? { kind: "rateLimit", tone: "caution", text: `GitHub's rate limit is spent.${shown}`, detail: error, action: "retry" }
        : { kind: "error", tone: "danger", text: `Couldn't reach GitHub.${shown}`, detail: error, action: "retry" },
    );
  }
  if (snapshot.mode === "automatic" && snapshot.eventsOff !== null) {
    strips.push({
      kind: "eventsOff",
      tone: "info",
      text: "Live updates are off; checking every 30 s.",
      detail: `GitHub said: ${snapshot.eventsOff}`,
      action: "why",
    });
  }
  return strips;
}

/** Whether the tiles on show are older than the last read: it failed. */
export function tilesStale(snapshot: LookoutSnapshot): boolean {
  return snapshot.error !== null && snapshot.prs.length > 0;
}

// ── A PR's tile ────────────────────────────────────────────────────────────

/** A badge under a PR's title. */
export interface PrFlag {
  text: string;
  tone: "neutral" | "caution" | "success" | "danger";
}

/**
 * The badges under a PR's title: Draft, its review decision, and Conflicts.
 * Mergeable and an unknown mergeability say nothing, since they ask nothing.
 */
export function prFlags(pr: LookoutPr): PrFlag[] {
  const flags: PrFlag[] = [];
  if (pr.isDraft) flags.push({ text: "Draft", tone: "neutral" });
  switch (pr.reviewDecision) {
    case "CHANGES_REQUESTED":
      flags.push({ text: "Changes requested", tone: "caution" });
      break;
    case "APPROVED":
      flags.push({ text: "Approved", tone: "success" });
      break;
    case "REVIEW_REQUIRED":
      flags.push({ text: "Review required", tone: "neutral" });
      break;
  }
  if (pr.mergeable === "CONFLICTING") flags.push({ text: "Conflicts", tone: "danger" });
  return flags;
}

/**
 * The session a PR's tile names: its line's callsign, else its name, or null
 * when nothing ties the PR to a session. A callsign is the name the rest of
 * Tug gives a line, so it is the one a reader can look for.
 */
export function prSessionLabel(pr: LookoutPr): string | null {
  const session = pr.session;
  if (session === null) return null;
  return session.callsign ?? session.name ?? null;
}

/** How a check outcome sorts: what needs looking at first. */
const OUTCOME_ORDER: Record<CheckOutcome, number> = {
  failed: 0,
  pending: 1,
  cancelled: 2,
  neutral: 3,
  passed: 4,
  skipped: 5,
};

/** A PR's checks, failures first, then running, then the rest; by name within. */
export function orderedChecks(checks: readonly LookoutCheck[]): LookoutCheck[] {
  return [...checks].sort(
    (a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome] || a.name.localeCompare(b.name),
  );
}

/** The failed checks, each a row of its own on the tile. */
export function failedChecks(pr: LookoutPr): LookoutCheck[] {
  return orderedChecks(pr.checks).filter((c) => c.outcome === "failed");
}

/**
 * The rest of a PR's checks in one line, the failures left to their rows:
 * the running, then the passed, then any cancelled, neutral or skipped, then
 * the checks a read did not carry. Every check read and passed is "All N
 * passed"; none at all is "No checks".
 */
export function checksTally(pr: LookoutPr): string {
  const counts = (outcome: CheckOutcome): number => pr.checks.filter((c) => c.outcome === outcome).length;
  if (pr.checks.length === 0 && pr.checksHidden <= 0) return "No checks";
  const passed = counts("passed");
  if (passed === pr.checks.length && pr.checksHidden <= 0) return `All ${passed} passed`;
  const parts: string[] = [];
  const add = (n: number, words: string): void => {
    if (n > 0) parts.push(`${n} ${words}`);
  };
  add(counts("pending"), "running");
  add(passed, "passed");
  add(counts("cancelled"), "cancelled");
  add(counts("neutral"), "neutral");
  add(counts("skipped"), "skipped");
  add(pr.checksHidden, "more");
  return parts.join(" · ");
}

/** The PR's checks in the bar across its tile's top: one segment each, worst first. */
export function checksBar(pr: LookoutPr): CheckOutcome[] {
  return orderedChecks(pr.checks).map((c) => c.outcome);
}

/** The worst of a PR's checks, for the tile's own tone. */
export function worstOutcome(pr: LookoutPr): CheckOutcome | "none" {
  return orderedChecks(pr.checks)[0]?.outcome ?? "none";
}

// ── The empty state ────────────────────────────────────────────────────────

/** What stands where the tiles would. */
export interface LookoutEmpty {
  kind: "reading" | "noRepos" | "noPrs";
  title: string;
  /** Where Lookout looked. */
  where: string | null;
}

/** The repos a read looked in, as words: two by name, more counted. */
export function whereWords(repos: readonly string[]): string {
  if (repos.length <= 2) return `in ${repos.join(" and ")}`;
  return `in ${repos[0]}, ${repos[1]} and ${repos.length - 2} more`;
}

/**
 * The empty state, or null when there are tiles, or when a stop or a failed
 * read already says why there are none.
 */
export function emptyState(snapshot: LookoutSnapshot): LookoutEmpty | null {
  if (snapshot.prs.length > 0) return null;
  if (!snapshot.received || (snapshot.reading && snapshot.readAtMs === null)) {
    return { kind: "reading", title: "Reading…", where: null };
  }
  if (ghStop(snapshot) !== null || snapshot.error !== null) return null;
  if (snapshot.repos.length === 0) {
    return { kind: "noRepos", title: "No open project has a GitHub origin", where: null };
  }
  return {
    kind: "noPrs",
    title: "No open pull requests",
    where: whereWords(snapshot.repos.map((r) => r.nameWithOwner)),
  };
}

// ── The update modes ───────────────────────────────────────────────────────

/** Each mode's command, in the order the menu lists them. */
export const LOOKOUT_MODE_COMMANDS: readonly { mode: LookoutMode; commandId: string }[] = [
  { mode: "automatic", commandId: TUG_ACTIONS.LOOKOUT_MODE_AUTOMATIC },
  { mode: "manual", commandId: TUG_ACTIONS.LOOKOUT_MODE_MANUAL },
];

/**
 * The card's `⋯` rows: the two update modes under an Updates heading, the
 * one that holds checked. Before the first frame, none is checked.
 */
export function lookoutMenuItems(mode: LookoutMode | null): PaneTitleBarItem[] {
  return LOOKOUT_MODE_COMMANDS.map(({ mode: row, commandId }, i) => ({
    commandId,
    placement: "menu" as const,
    selected: row === mode,
    ...(i === 0 ? { heading: "Updates" } : {}),
  }));
}

// ── Hand to session ────────────────────────────────────────────────────────

/** The shell's command that hands a failed check to a session. */
export const HAND_TO_SESSION = "hand-to-session";

/** Whether a check can be handed to a session: a failure with a job to read. */
export function canHand(check: LookoutCheck): boolean {
  return check.outcome === "failed" && check.jobId !== null;
}

/**
 * The prompt a failed check is handed to a session with: plain words naming
 * the PR, the check and the command that reads its failure. It passes a
 * reference, never the log: the session's model runs the command and reads
 * the log itself. `--repo` lets the command run from any directory.
 */
export function handPrompt(pr: LookoutPr, check: LookoutCheck): string {
  return (
    `The check "${check.name}" failed on ${pr.repo}#${pr.number}, "${pr.title}" (${pr.url}). ` +
    `Read its log with: gh run view --job ${check.jobId ?? ""} --log-failed --repo ${pr.repo}`
  );
}

/**
 * Why a hand-off did not happen, as the bulletin says it ([L31]): every
 * refusal is shown, never only logged.
 */
export const HAND_REFUSALS = {
  unreadable: "Hand to Session could not tell which check to hand off.",
  noCard: "The session linked to this pull request is not on the deck any more.",
  noSession: "That card has no session to take the prompt. Start one there and try again.",
  nowhere:
    "No session is linked to this pull request, and it names no open project to start one in.",
} as const;

/** A hand-off as the shell's command carries it. */
export interface LookoutHand {
  prompt: string;
  /** The PR's linked session, when one is. */
  sessionId: string | null;
  lineId: string | null;
  /** Where a new session opens when the linked one is not on the deck. */
  projectDir: string | null;
}

/** The hand-off for `check` on `pr`. */
export function handOf(pr: LookoutPr, check: LookoutCheck): LookoutHand {
  return {
    prompt: handPrompt(pr, check),
    sessionId: pr.session?.sessionId ?? null,
    lineId: pr.session?.lineId ?? null,
    projectDir: pr.projects[0] ?? null,
  };
}

/** A hand-off read back from the command's payload, or null when it is not one. */
export function parseHand(payload: Record<string, unknown>): LookoutHand | null {
  const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
  const prompt = text(payload.prompt);
  if (prompt === null) return null;
  return {
    prompt,
    sessionId: text(payload.sessionId),
    lineId: text(payload.lineId),
    projectDir: text(payload.projectDir),
  };
}

/** Where a hand-off goes. */
export type HandRoute =
  | { kind: "card"; cardId: string }
  | { kind: "new"; projectDir: string }
  | { kind: "nowhere" };

/**
 * Where `hand` goes: the open card on the linked session's line, else the
 * card holding that session; with neither, a new session in the PR's project.
 * `cardOfLine` and `cardOfSession` answer from the deck.
 */
export function handRoute(
  hand: LookoutHand,
  cardOfLine: (lineId: string) => string | null,
  cardOfSession: (sessionId: string) => string | null,
): HandRoute {
  const cardId =
    (hand.lineId !== null ? cardOfLine(hand.lineId) : null) ??
    (hand.sessionId !== null ? cardOfSession(hand.sessionId) : null);
  if (cardId !== null) return { kind: "card", cardId };
  if (hand.projectDir !== null) return { kind: "new", projectDir: hand.projectDir };
  return { kind: "nowhere" };
}
