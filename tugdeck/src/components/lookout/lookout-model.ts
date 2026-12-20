/**
 * lookout-model.ts — what the Lookout card draws, as data.
 *
 * Pure functions from a {@link LookoutSnapshot} to the card's rows and its
 * words: the sections and rows of the list, the words for a PR's review state
 * and mergeability, the roll-up of its checks, the notice above the list when
 * `gh` cannot read, the line that stands where an empty list would, the
 * mode line, the update-mode rows of its `⋯` menu, and the prompt a failed
 * check is handed to a session with, and where it goes. The card renders what
 * these return and decides nothing itself, so every word it shows is tested
 * here.
 *
 * @module components/lookout/lookout-model
 */

import type {
  CheckOutcome,
  LookoutCheck,
  LookoutMode,
  LookoutPr,
  LookoutSnapshot,
  LookoutTimer,
} from "@/lib/lookout-store";
import type { PaneTitleBarItem } from "@/lib/pane-title-bar-items-store";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

// ── Rows ───────────────────────────────────────────────────────────────────

/**
 * One row of the card's list: a repo's header, a PR, one of its checks, or
 * the count of its checks past those a read carries.
 */
export type LookoutRow =
  | { id: string; kind: "repo"; role: "header"; repo: string }
  | { id: string; kind: "pr"; role: "cell"; pr: LookoutPr }
  | { id: string; kind: "check"; role: "cell"; pr: LookoutPr; check: LookoutCheck }
  | { id: string; kind: "more"; role: "cell"; pr: LookoutPr; text: string };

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

/**
 * The list: one section per repo, in the order its newest PR came, each PR
 * followed by its checks. The snapshot's PRs arrive newest first, so the
 * repo whose PR moved last heads the card.
 */
export function buildLookoutRows(prs: readonly LookoutPr[]): LookoutRow[] {
  const byRepo = new Map<string, LookoutPr[]>();
  for (const pr of prs) {
    const list = byRepo.get(pr.repo);
    if (list === undefined) byRepo.set(pr.repo, [pr]);
    else list.push(pr);
  }
  const rows: LookoutRow[] = [];
  for (const [repo, list] of byRepo) {
    rows.push({ id: `repo:${repo}`, kind: "repo", role: "header", repo });
    for (const pr of list) {
      const prId = `${pr.repo}#${pr.number}`;
      rows.push({ id: `pr:${prId}`, kind: "pr", role: "cell", pr });
      orderedChecks(pr.checks).forEach((check, i) => {
        rows.push({ id: `check:${prId}:${i}:${check.name}`, kind: "check", role: "cell", pr, check });
      });
      const more = moreChecksWords(pr.checksHidden);
      if (more !== null) rows.push({ id: `more:${prId}`, kind: "more", role: "cell", pr, text: more });
    }
  }
  return rows;
}

/** The row past a PR's last check when a read carried only some of them. */
export function moreChecksWords(hidden: number): string | null {
  if (hidden <= 0) return null;
  return `${hidden} more ${hidden === 1 ? "check" : "checks"} not shown`;
}

/**
 * The line under the list when the search matched more open PRs than a read
 * carries, or null when it carried them all.
 */
export function hiddenPrsLine(snapshot: LookoutSnapshot): string | null {
  const hidden = snapshot.prsHidden;
  if (hidden <= 0) return null;
  return `${hidden} more open pull ${hidden === 1 ? "request" : "requests"} not shown.`;
}

// ── Words ──────────────────────────────────────────────────────────────────

/** A PR's review decision in words. */
export function reviewWords(decision: string | null): string {
  switch (decision) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "REVIEW_REQUIRED":
      return "Review required";
    default:
      return "No review";
  }
}

/** A PR's mergeability in words. */
export function mergeWords(mergeable: string): string {
  switch (mergeable) {
    case "MERGEABLE":
      return "Mergeable";
    case "CONFLICTING":
      return "Conflicts";
    default:
      return "Mergeability unknown";
  }
}

/** The line under a PR's title: its branch, then its review and merge state. */
export function prDescription(pr: LookoutPr): string {
  const parts = [`${pr.headRef} → ${pr.baseRef}`];
  if (pr.isDraft) parts.push("Draft");
  parts.push(reviewWords(pr.reviewDecision), mergeWords(pr.mergeable));
  return parts.join(" · ");
}

/**
 * The session a PR row names: its line's callsign, else its name, or null
 * when nothing ties the PR to a session. A callsign is the name the rest of
 * Tug gives a line, so it is the one a reader can look for.
 */
export function prSessionLabel(pr: LookoutPr): string | null {
  const session = pr.session;
  if (session === null) return null;
  return session.callsign ?? session.name ?? null;
}

/** One check's outcome in words. */
export function outcomeWords(outcome: CheckOutcome): string {
  switch (outcome) {
    case "pending":
      return "Running";
    case "passed":
      return "Passed";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "skipped":
      return "Skipped";
    case "neutral":
      return "Neutral";
  }
}

/** What a PR's checks add up to, and the tone the row says it in. */
export interface ChecksSummary {
  text: string;
  tone: "failed" | "pending" | "passed" | "none";
}

/**
 * A PR's checks in a few words: the failures when there are any, else the
 * running ones, else that all passed. A skipped, neutral or cancelled check
 * neither fails a PR nor holds it. With checks past those read (`hidden`),
 * "passed" is never claimed from the ones read: GitHub's roll-up (`rollup`)
 * of every check speaks for them all.
 */
export function checksSummary(
  checks: readonly LookoutCheck[],
  hidden = 0,
  rollup: string | null = null,
): ChecksSummary {
  if (checks.length === 0 && hidden <= 0) {
    return { text: "No checks", tone: "none" };
  }
  const failed = checks.filter((c) => c.outcome === "failed").length;
  if (failed > 0) return { text: `${failed} failed`, tone: "failed" };
  const running = checks.filter((c) => c.outcome === "pending").length;
  if (running > 0) return { text: `${running} running`, tone: "pending" };
  if (hidden > 0) {
    if (rollup === "FAILURE" || rollup === "ERROR") return { text: "Failed", tone: "failed" };
    if (rollup === "SUCCESS") return { text: "Checks passed", tone: "passed" };
    return { text: "Running", tone: "pending" };
  }
  return { text: "Checks passed", tone: "passed" };
}

// ── Notices and empty lines ────────────────────────────────────────────────

/** What stands above the list when `gh` cannot read for the card. */
export interface GhNotice {
  text: string;
  /** The command that fixes it, to be run in a terminal. */
  command: string | null;
}

/** The notice for the snapshot's `gh`, or null when `gh` is ready or unknown yet. */
export function ghNotice(snapshot: LookoutSnapshot): GhNotice | null {
  const gh = snapshot.gh;
  if (gh === null) return null;
  switch (gh.state) {
    case "signedIn":
      return null;
    case "missing":
      return {
        text: "Lookout reads your pull requests with the GitHub CLI, which is not installed. Run in a terminal:",
        command: gh.offer,
      };
    case "signedOut":
      return {
        text: "The GitHub CLI is not signed in. Run in a terminal:",
        command: gh.offer,
      };
    case "unknown":
      return {
        text: `The GitHub CLI did not say whether it is signed in${gh.detail ? `: ${gh.detail}` : "."}`,
        command: null,
      };
  }
}

/** The line that stands where an empty list would, or null when there are rows. */
export function emptyLine(snapshot: LookoutSnapshot): { text: string; busy: boolean } | null {
  if (snapshot.prs.length > 0) return null;
  if (!snapshot.received || (snapshot.reading && snapshot.readAtMs === null)) {
    return { text: "Reading…", busy: true };
  }
  // The notice above says why there is nothing; a second line would repeat it.
  if (snapshot.gh !== null && snapshot.gh.state !== "signedIn") return null;
  if (snapshot.error !== null) return null;
  if (snapshot.repos.length === 0) {
    return { text: "No open project has a GitHub origin.", busy: false };
  }
  return { text: "No open pull requests.", busy: false };
}

// ── The mode line ──────────────────────────────────────────────────────────

/** A time of day in the user's own clock, hours and minutes. */
export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * The words for how the card updates, as the mode line says it. Automatic
 * adds what its checks timer is doing when it is doing something: reading
 * every 30 s while checks run, or stopped at its horizon with what starts it
 * again; and says when GitHub's event stream is off, so the timer runs
 * alone. Before the first frame says, the card reads only as Manual does, so
 * it says so.
 */
export function modeWords(
  mode: LookoutMode | null,
  timer: LookoutTimer | null = null,
  eventsOff: string | null = null,
): string {
  if (mode !== "automatic") return "Manual";
  const parts = ["Automatic"];
  if (timer === "running") parts.push("checks every 30 s");
  if (timer === "stopped") parts.push("checks timer stopped after 6 h, Refresh resumes");
  if (eventsOff !== null) parts.push("no live events");
  return parts.join(" · ");
}

/**
 * The mode line's words: how the card updates, then when it last read. The
 * read is a clock time, so nothing on the card ticks.
 */
export function modeLine(
  snapshot: LookoutSnapshot,
  clock: (ms: number) => string = formatClock,
): { mode: string; modeTitle: string | null; read: string } {
  const mode = modeWords(snapshot.mode, snapshot.timer, snapshot.eventsOff);
  // Why the events are off, in GitHub's words, on hover over the mode.
  const modeTitle = snapshot.mode === "automatic" ? snapshot.eventsOff : null;
  if (snapshot.reading) return { mode, modeTitle, read: "Reading…" };
  if (snapshot.readAtMs === null) return { mode, modeTitle, read: "Not read yet" };
  return { mode, modeTitle, read: `Read at ${clock(snapshot.readAtMs)}` };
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
