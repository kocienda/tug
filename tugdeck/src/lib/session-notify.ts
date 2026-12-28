/**
 * session-notify.ts — ask for the user when a session card they are not
 * watching finishes or needs them.
 *
 * Three moments, each set on its own in Settings › General (`settings-api.ts`,
 * `SESSION_NOTIFY_*`):
 *
 * - **complete** — a working session goes idle: its card's phase falls from a
 *   live turn (`submitting` … `tool_work`, `waking`, or a dialog held open in
 *   one) to a resting key (`idle`, `done`, `ready`). An interrupt is not a
 *   completion — the user asked for it, and its card passes through
 *   `interrupting` — and neither is a replay settling or a wire coming back,
 *   which pass through `replaying` and `restoring`.
 *   **A step of an arc the Wheel walks is not a completion either.** The
 *   Wheel asks for one step per turn, so every step ends a turn; between two
 *   steps the card reads `wheel`, a live key, and the session completes only
 *   when the Wheel hands it back — stopped, done, or at a standing join
 *   offer. That is one event for the whole walk, not one per step.
 * - **input** — a working session raises a question or a permission request:
 *   its phase key becomes `awaiting_approval` from a live turn. A dialog that
 *   was already standing when the shell first saw the card, or that comes
 *   back with a reconnect, asked once already and does not ask again.
 * - **checks** — a pull request Lookout saw with its checks running passes or
 *   fails ({@link checksEventFor}, watched by {@link installChecksNotify}).
 *   A PR's first reading is a baseline here too, so opening Lookout over a
 *   red PR asks for nobody. It is posted only while Lookout updates
 *   Automatically: in Manual a read happens only when the user asks
 *   for one, with the card in front of them. Clicking it opens the card of the session
 *   the PR is tied to, else the Lookout card.
 *
 * Each answers with a dock bounce (Continued, Once or Never) and, if the user
 * turned it on, a macOS notification. The host decides whether to act: both
 * are for a user who is somewhere else, so the host does nothing while Tug is
 * the frontmost app — where the card's own dot and dialog already say it.
 *
 * The rule is {@link notifyEventFor}, pure over two phase keys. The watcher
 * ({@link installSessionNotify}) reads every session card's phase on each
 * change, remembers the last key per card, and posts on an edge. A card's
 * first reading only sets the baseline, so a launch, a reload or a restored
 * workspace never asks for anyone.
 *
 * The phase is the shell's one reading of every card (`card-phase-watch.ts`):
 * from the card's own session store when this page holds one (the shell's own
 * document, bodies off), else from what the card's body reported — or what the
 * shell followed for it while that body sleeps (`bodiless-facts-store.ts`). The
 * kept set that keeps a working card's body awake reads the same one.
 *
 * Installed once, by the deck manager, in the shell: the one page that sees
 * every card, so no event is posted twice. Laws: [L22] its sources are
 * subscribed to directly, never through React; [L27] the install returns its
 * release.
 *
 * @module lib/session-notify
 */

import {
  cardIdForLine,
  cardIdForSession,
  cardSessionBindingStore,
  ledgerSegmentForCard,
} from "@/lib/card-session-binding-store";
import { getLookoutStore, type LookoutCheck, type LookoutPr, type LookoutSnapshot } from "@/lib/lookout-store";
import { LOOKOUT_CARD_ID } from "@/lib/lookout-card-id";
import { getSessionLedgerStore } from "@/lib/session-ledger-store";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import { cardPhaseNow, subscribeCardPhases } from "@/lib/card-phase-watch";
import {
  SESSION_NOTIFY_BANNER_KEYS,
  SESSION_NOTIFY_BOUNCE_KEYS,
  SESSION_NOTIFY_DOMAIN,
  parseDockBounce,
  parseNotifyBanner,
  type DockBounce,
  type SessionNotifyEvent,
} from "@/settings-api";

/** The phase keys of a live turn: a session doing work, or parked on a dialog inside one. */
const LIVE_TURN: ReadonlySet<string> = new Set([
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "compacting",
  "waking",
  "awaiting_approval",
  "wheel",
]);

/** The phase keys of a session at rest with its turn handed back. */
const RESTING: ReadonlySet<string> = new Set(["idle", "done", "ready"]);

/** The phase key of a session waiting on the user's answer. */
const AWAITING_INPUT = "awaiting_approval";

/**
 * Which event, if any, a card's move from `prev` to `next` is. `prev` is
 * `null` on the card's first reading, which is a baseline and never an event.
 * Pure, so the rule is a unit test rather than a claim about a running app.
 */
export function notifyEventFor(prev: string | null, next: string): SessionNotifyEvent | null {
  if (prev === null || prev === next || !LIVE_TURN.has(prev)) return null;
  if (next === AWAITING_INPUT) return "input";
  if (RESTING.has(next)) return "complete";
  return null;
}

/** What the watcher hands the host for one event. */
export interface SessionNotifyPost {
  event: SessionNotifyEvent;
  bounce: DockBounce;
  notification: boolean;
  cardId: string;
  title: string;
  body: string;
}

/** What the watcher reads from the page it is installed on. */
export interface SessionNotifySources {
  /** Every card bound to a session. */
  cardIds(): Iterable<string>;
  /** The card's phase key, as its dot reads it. */
  phaseOf(cardId: string): string;
  /** Be told whenever any card's phase may have moved; returns the release. */
  subscribe(listener: () => void): () => void;
  /** The user's choices for `event`, read at the moment it happens. */
  settingsFor(event: SessionNotifyEvent): { bounce: DockBounce; notification: boolean };
  /** The notification's words for `cardId`'s `event`. */
  describe(cardId: string, event: SessionNotifyEvent): { title: string; body: string };
  /** Hand one event to the host. */
  post(note: SessionNotifyPost): void;
}

/** Install the watcher. Returns the release ([L27]). */
export function installSessionNotify(sources: SessionNotifySources): () => void {
  const last = new Map<string, string>();

  const read = (): void => {
    const seen = new Set<string>();
    for (const cardId of sources.cardIds()) {
      seen.add(cardId);
      const next = sources.phaseOf(cardId);
      const prev = last.get(cardId) ?? null;
      if (prev === next) continue;
      last.set(cardId, next);
      const event = notifyEventFor(prev, next);
      if (event === null) continue;
      const { bounce, notification } = sources.settingsFor(event);
      if (bounce === "never" && !notification) continue;
      sources.post({ event, bounce, notification, cardId, ...sources.describe(cardId, event) });
    }
    for (const cardId of [...last.keys()]) {
      if (!seen.has(cardId)) last.delete(cardId);
    }
  };

  const release = sources.subscribe(read);
  read();
  return release;
}

/** The last path component of `dir`, or `""`. */
function leafOf(dir: string): string {
  return dir.replace(/\/+$/, "").split("/").pop() ?? "";
}

/**
 * The shell's sources, posting through `post`. The phase and its
 * subscription are the shell's one reader (`card-phase-watch.ts`).
 */
export function deckSessionNotifySources(post: (note: SessionNotifyPost) => void): SessionNotifySources {
  return {
    cardIds: () => cardSessionBindingStore.getSnapshot().keys(),
    phaseOf: cardPhaseNow,
    subscribe: subscribeCardPhases,
    settingsFor: (event) => {
      const client = getTugbankClient();
      return {
        bounce: parseDockBounce(client?.get(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BOUNCE_KEYS[event])),
        notification: parseNotifyBanner(client?.get(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BANNER_KEYS[event])),
      };
    },
    describe: (cardId, event) => {
      const binding = cardSessionBindingStore.getBinding(cardId);
      const row =
        binding === undefined
          ? null
          : (getSessionLedgerStore()?.findRow(ledgerSegmentForCard(cardId, binding.tugSessionId)) ?? null);
      const name = row?.name ?? row?.tag ?? "A session";
      const project = leafOf(row?.project_dir ?? binding?.projectDir ?? "");
      const where = project === "" ? "" : ` in ${project}`;
      return event === "input"
        ? { title: "Session needs your input", body: `${name}${where} is waiting for your answer.` }
        : { title: "Session finished", body: `${name}${where} is done and waiting for you.` };
    },
    post,
  };
}

// ── The checks moment ──────────────────────────────────────────────────────

/** What a PR's checks add up to: the reading the edge is taken over. */
export type ChecksState = "pending" | "passed" | "failed" | "none";

/**
 * A PR's checks as one state, the way Lookout's row sums them: any failure is
 * `failed`, else any running check is `pending`, else `passed`. A skipped,
 * neutral or cancelled check neither fails a PR nor holds it.
 */
export function checksStateOf(checks: readonly LookoutCheck[]): ChecksState {
  if (checks.length === 0) return "none";
  if (checks.some((c) => c.outcome === "failed")) return "failed";
  if (checks.some((c) => c.outcome === "pending")) return "pending";
  return "passed";
}

/**
 * Whether a PR's move from `prev` to `next` finished its checks, and how.
 * Only a PR seen `pending` can finish; `prev` is `null` on the PR's first
 * reading, which is a baseline. Pure, so the rule is a unit test.
 */
export function checksEventFor(prev: ChecksState | null, next: ChecksState): "passed" | "failed" | null {
  if (prev !== "pending") return null;
  return next === "passed" || next === "failed" ? next : null;
}

/** What the checks watcher reads from the page it is installed on. */
export interface ChecksNotifySources {
  /** Lookout's latest reading. */
  snapshot(): LookoutSnapshot;
  /** Be told whenever the reading changes; returns the release. */
  subscribe(listener: () => void): () => void;
  /** The user's choices for the checks moment, read when it happens. */
  settings(): { bounce: DockBounce; notification: boolean };
  /** The card a click on `pr`'s notification opens. */
  cardFor(pr: LookoutPr): string;
  /** Hand one event to the host. */
  post(note: SessionNotifyPost): void;
}

/** The notification's words for `pr`'s checks finishing as `outcome`. */
export function describeChecks(pr: LookoutPr, outcome: "passed" | "failed"): { title: string; body: string } {
  return {
    title: outcome === "passed" ? "Checks passed" : "Checks failed",
    body: `${pr.repo}${pr.forge === "gitlab" ? "!" : "#"}${pr.number}, “${pr.title}”`,
  };
}

/** Install the checks watcher. Returns the release ([L27]). */
export function installChecksNotify(sources: ChecksNotifySources): () => void {
  const last = new Map<string, ChecksState>();

  const read = (): void => {
    const snapshot = sources.snapshot();
    if (!snapshot.received) return;
    const posting = snapshot.mode === "automatic";
    const seen = new Set<string>();
    for (const pr of snapshot.prs) {
      const key = `${pr.forge}:${pr.host}/${pr.repo}#${pr.number}`;
      seen.add(key);
      const next = checksStateOf(pr.checks);
      const prev = last.get(key) ?? null;
      if (prev === next) continue;
      last.set(key, next);
      const outcome = checksEventFor(prev, next);
      if (outcome === null || !posting) continue;
      const { bounce, notification } = sources.settings();
      if (bounce === "never" && !notification) continue;
      sources.post({
        event: "checks",
        bounce,
        notification,
        cardId: sources.cardFor(pr),
        ...describeChecks(pr, outcome),
      });
    }
    for (const key of [...last.keys()]) {
      if (!seen.has(key)) last.delete(key);
    }
  };

  const release = sources.subscribe(read);
  read();
  return release;
}

/**
 * The card `pr`'s notification opens: the open card on its session's line,
 * else the card holding that session, else the Lookout card, which the
 * shell's `focus-session-card` reveals in its sidebar when it is handed
 * {@link LOOKOUT_CARD_ID}.
 */
export function checksCardFor(
  pr: LookoutPr,
  cardOfLine: (lineId: string) => string | null,
  cardOfSession: (sessionId: string) => string | null,
): string {
  const session = pr.session;
  if (session === null) return LOOKOUT_CARD_ID;
  return cardOfLine(session.lineId) ?? cardOfSession(session.sessionId) ?? LOOKOUT_CARD_ID;
}

/** The shell's sources for the checks watcher, posting through `post`. */
export function deckChecksNotifySources(post: (note: SessionNotifyPost) => void): ChecksNotifySources {
  const store = getLookoutStore();
  return {
    snapshot: store.getSnapshot,
    subscribe: (listener) => store.subscribe(listener),
    settings: () => {
      const client = getTugbankClient();
      return {
        bounce: parseDockBounce(client?.get(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BOUNCE_KEYS.checks)),
        notification: parseNotifyBanner(client?.get(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BANNER_KEYS.checks)),
      };
    },
    cardFor: (pr) => checksCardFor(pr, cardIdForLine, cardIdForSession),
    post,
  };
}
