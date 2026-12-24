/**
 * What the shell says of a card whose body is not listening: its phase,
 * and whether it is mid-turn.
 *
 * A body card's facts are what its body last published (`card.facts`,
 * read through `bodyFactsStore`). A dormant body publishes nothing more —
 * it has dropped its session subscription — and an evicted one has no page
 * to publish from, so those facts stop at the moment the body went quiet,
 * while the card's session works on in tugcast. A parked card that froze
 * mid-turn would read mid-turn for ever; one that froze idle would never
 * read the turn something else started in it. A card in a workspace nobody
 * has shown this run has no page at all, and no facts to freeze, while its
 * session — one a reloaded shell left running — may be working.
 *
 * So for such a card the shell follows the session with what it already
 * hears for every session, card or no card:
 *
 * - the session ledger's row carries `turn_active`, tugcast's own turn latch
 *   for the session, on every `session_updated` push and every listed row.
 *   Where the row says it,
 *   it decides whether a turn is in flight, outright: a turn that ends while
 *   the body sleeps reads idle the moment the push lands, and a turn the
 *   catch-up has not reached yet still reads busy. The stamps and samples
 *   below decide only on a row that does not say it — one from an older
 *   tugcast — and the samples still name the kind of work a latched turn is
 *   doing;
 * - the app-wide ACTIVITY meters (`session-activity-store.ts`): a rate
 *   sample — text, tokens, tools, subagents — is the session working, now;
 * - the session ledger's row (`session-ledger-store.ts`), which tugcast
 *   pushes as `session_updated` whenever it writes it. Its `last_used_at`
 *   moves at a live turn's end (`record_turn`), and also when the turn
 *   count is set from a transcript (`set_turn_count`), at a rewind
 *   (`record_rewound_facts`) and when activity revives a closed session
 *   (`revive_on_activity`): a stamp past the mark is a turn over in every
 *   case, since a working session is never rewound or revived. Its `state`
 *   is whether the session is still there: a row that is not `live`, its
 *   session closed or failed, ends a turn whatever the stamp says.
 *
 * The reading starts from the frozen facts and moves on those two events
 * ({@link enterBodiless}, {@link onActivity}, {@link onLedger}, pure over
 * data), with one horizon: a working reading that has heard no sample for
 * {@link WORKING_HORIZON_MS} falls to idle ({@link onHorizon}), and says so
 * in the dev log, so a session whose end the ledger never stamped cannot
 * turn a dot for ever — unless its row's latch still says the turn is open,
 * which the horizon never contradicts. When the card's body is listening again — awake, or
 * a new page that has published its own facts — this store lets go of the
 * card and its readers answer from the body as before.
 *
 * Nothing here names the tier: the readers answer the same kind of fact the
 * body would have, and a dormant or evicted card reads like any card not in
 * front.
 *
 * Laws: [L02] read through `useSyncExternalStore` by its callers; [L22] its
 * own sources are subscribed to directly, never through React.
 *
 * @module lib/bodiless-facts-store
 */

import type { CardFactsValue } from "../bus/declarations/card";
import type { SessionRow } from "../protocol";
import { ACTIVITY_BIN_MS } from "./activity-meter";
import { bodyCardsStore, pageless, type BodyCardState } from "./body-cards-store";
import { bodyFactsStore } from "./body-facts-store";
import { cardSessionBindingStore, ledgerSegmentForCard } from "./card-session-binding-store";
import { getShellDeck } from "./deck-store-registry";
import { getSessionActivityStore, isRateChannel, type ActivityChannel } from "./session-activity-store";
import { getSessionLedgerStore, subscribeSessionLedger } from "./session-ledger-store";
import { Subscribable } from "./subscribable";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";

/** The phase keys a session reads while a turn is in flight. */
const WORKING_KEYS: ReadonlySet<string> = new Set([
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "compacting",
  "replaying",
  "waking",
  "interrupting",
]);

/**
 * The channels whose sample is the session doing work are the activity
 * store's rate channels ({@link isRateChannel}); the gauges are the OS's.
 *
 * One of them, `machine`, is measured from the processes the session started
 * rather than from its turn, and is sampled whether or not a turn is open: a
 * background job that runs on after its turn ended draws it. So a `machine`
 * sample reads as tool work only as the work of an open turn. Under an open
 * latch it names the work; under a closed latch it changes nothing, as every
 * sample does; and on a row with no latch it may rename the work of a reading
 * that is already working, but never turns an idle reading to working.
 */
const MACHINE_CHANNEL: ActivityChannel = "machine";

/**
 * How long after the ledger stamped a turn's end a rate sample is still that
 * turn's tail rather than a new turn: two of the meters' bins, since a frame
 * carries up to a bin of samples and may land just after the push.
 */
export const TURN_TAIL_MS = 2 * ACTIVITY_BIN_MS;

/**
 * How long a working reading stands with no rate sample before it falls to
 * idle. The ledger keeps no turn's duration to measure against, so this is
 * longer than any quiet stretch a live turn has: a turn's tool that runs
 * for minutes with no output, or a question waiting on an answer, is still
 * sampled at its ends. It is a horizon for a session whose end was never
 * written, not a turn's budget.
 */
export const WORKING_HORIZON_MS = 30 * 60_000;

/** The ledger row's fields a reading moves on. */
export type LedgerReading = Pick<SessionRow, "last_used_at" | "state" | "turn_active">;

/** The phase a turn the latch opened reads until a sample names its work. */
const LATCHED_OPEN = "awaiting_first_token";

/**
 * The turn latch a row carries: whether its session's turn is open, or null
 * when the row does not say. A row whose session is no longer `live` has no
 * turn open, whatever it says.
 */
export function latchOf(row: LedgerReading | null): boolean | null {
  if (row === null || typeof row.turn_active !== "boolean") return null;
  return row.turn_active && row.state === "live";
}

/** What the shell reads of a bodiless card's session. */
export interface BodilessReading {
  /** The phase key, as the body would have computed it. */
  readonly activity: string | null;
  /** Whether a turn is in flight. */
  readonly working: boolean;
  /** The ledger's `last_used_at` the reading has accounted for. */
  readonly mark: number;
  /** When the last turn's end was heard, on this page's clock, or null. */
  readonly endedAt: number | null;
}

/**
 * The reading for a card whose body has just stopped listening: what its
 * facts last said, with the ledger's stamp as it stood then, so only a turn
 * that ends from here on moves it.
 */
export function enterBodiless(
  frozen: Pick<CardFactsValue, "activity" | "canInterrupt"> | null,
  lastUsedAt: number | null,
  nowMs: number,
): BodilessReading {
  const activity = frozen?.activity ?? null;
  return {
    activity,
    working: frozen?.canInterrupt === true || (activity !== null && WORKING_KEYS.has(activity)),
    mark: lastUsedAt ?? nowMs,
    endedAt: null,
  };
}

/**
 * A rate sample for the session: it is working. Tools, subagents and machine work read as
 * tool work, text and tokens as streaming. A sample in the tail of a turn
 * whose end was just heard changes nothing.
 *
 * `latch` is the row's turn latch ({@link latchOf}). Where it is known it
 * decides whether the session is working, so a sample only names the work a
 * latched turn is doing, and a sample while the latch reads closed — the
 * tail of a turn that ended, or one that has not opened yet — changes nothing.
 */
export function onActivity(
  reading: BodilessReading,
  channel: ActivityChannel,
  atMs: number,
  latch: boolean | null = null,
): BodilessReading {
  if (!isRateChannel(channel)) return reading;
  if (latch === false) return reading;
  if (latch === null && reading.endedAt !== null && atMs - reading.endedAt < TURN_TAIL_MS) return reading;
  if (channel === MACHINE_CHANNEL && latch === null && !reading.working) return reading;
  const activity =
    channel === "tools" || channel === "subagents" || channel === MACHINE_CHANNEL ? "tool_work" : "streaming";
  if (reading.working && reading.activity === activity) return reading;
  return { ...reading, activity, working: true };
}

/**
 * The ledger's row moved. A `last_used_at` past the mark is a turn that
 * ended, and so is a row that is no longer `live` — its session closed or
 * failed: a working session, or one that stood waiting on an answer, is
 * idle. Any other phase it froze at — ready, errored — stands.
 *
 * A row that carries the turn latch is read by {@link onLatch} instead, and
 * its stamp only moves the mark.
 */
export function onLedger(reading: BodilessReading, row: LedgerReading | null, atMs: number): BodilessReading {
  const latch = latchOf(row);
  if (latch !== null) return onLatch(reading, latch, row?.last_used_at ?? null, atMs);
  const lastUsedAt = row?.last_used_at ?? null;
  const stamped = lastUsedAt !== null && lastUsedAt > reading.mark;
  const gone = row !== null && row.state !== "live";
  const ended = reading.working || reading.activity === "awaiting_approval";
  if (!stamped && !(gone && ended)) return reading;
  return {
    activity: ended ? "idle" : reading.activity,
    working: false,
    mark: stamped ? lastUsedAt : reading.mark,
    endedAt: atMs,
  };
}

/**
 * The row's turn latch, which is the session's turn as tugcast sees it. Open:
 * a reading that was not working, or waiting on an answer, is a turn that
 * opened ({@link LATCHED_OPEN} until a sample names its work). Closed: a
 * working reading, or one waiting on an answer, is idle; any other phase it
 * froze at stands. The row's stamp moves the mark either way, so a row that
 * later stops saying the latch is read from where this left it.
 */
export function onLatch(reading: BodilessReading, latch: boolean, lastUsedAt: number | null, atMs: number): BodilessReading {
  const mark = lastUsedAt !== null && lastUsedAt > reading.mark ? lastUsedAt : reading.mark;
  const asking = reading.activity === "awaiting_approval";
  if (latch) {
    if (!reading.working && !asking) return { activity: LATCHED_OPEN, working: true, mark, endedAt: null };
  } else if (reading.working || asking) {
    return { activity: "idle", working: false, mark, endedAt: atMs };
  }
  return mark === reading.mark ? reading : { ...reading, mark };
}

/**
 * The horizon: a working reading whose last sign of work was
 * {@link WORKING_HORIZON_MS} or more ago is idle. Anything else stands.
 *
 * `latch` is the row's turn latch ({@link latchOf}). A latch that says the
 * turn is open is tugcast's own account of the session, and the horizon does
 * not contradict it: a turn quiet for half an hour with its latch still set is
 * a long turn, and the latch's own close is what ends it. The horizon stays a
 * safety net for a row that does not carry the latch, or one whose latch
 * nothing will ever clear.
 */
export function onHorizon(reading: BodilessReading, sinceWorkMs: number, latch: boolean | null = null): BodilessReading {
  if (!reading.working || sinceWorkMs < WORKING_HORIZON_MS) return reading;
  if (latch === true) return reading;
  return { ...reading, activity: "idle", working: false };
}

/** The facts the shell shows for a bodiless card. */
export interface BodilessFacts {
  readonly activity: string | null;
  readonly canInterrupt: boolean;
}

/** What the store reads from the running deck; a test hands its own. */
export interface BodilessSources {
  /** Every body card, and every card in a workspace nobody has shown this run. */
  cardIds(): readonly string[];
  /** Whether the shell has made the card a body. */
  hasBody(cardId: string): boolean;
  /** The card's body's facts as the shell holds them, by identity. */
  facts(cardId: string): CardFactsValue | null;
  /** Whether the card's body has no page: evicted by the host, or never made. */
  withoutPage(cardId: string): boolean;
  /**
   * The session address the card is bound to, which ACTIVITY is tagged
   * with; for a card with no page, the live ledger row that names it.
   */
  sessionOf(cardId: string): string | null;
  /** The ledger's row for the card's seated segment. */
  row(cardId: string, address: string): SessionRow | null;
  /** Wake on any change to the above. */
  subscribe(listener: () => void): () => void;
  /** Wake on every rate or gauge sample for one session. */
  subscribeActivity(session: string, listener: (channel: ActivityChannel) => void): () => void;
  now(): number;
  /** Run `fire` once, `ms` from now; the return cancels it. */
  after(ms: number, fire: () => void): () => void;
}

/**
 * The session a bodiless card follows: the one its binding names, or, for a
 * card no page has bound — in a workspace nobody has shown (`state` null), or
 * handed off `unmade` — the session the ledger's live row says the card
 * holds, so a busy inactive tab's dot ticks and a question waiting in it is
 * heard before the tab is chosen ([L31]). A card that has had a page and
 * holds no binding follows nothing.
 */
export function followedSession(
  bound: string | undefined,
  state: BodyCardState | null,
  liveRow: () => string | null,
): string | null {
  if (bound !== undefined) return bound;
  return state === null || state === "unmade" ? liveRow() : null;
}

/** The cards of every workspace nobody has shown this run, which have no page. */
function unshownCardIds(): string[] {
  const deck = getShellDeck();
  if (deck === null) return [];
  const spaces = deck.getSpacesSnapshot();
  const mounted = new Set(spaces.mountedSpaceIds);
  const ids: string[] = [];
  for (const space of spaces.spaces) {
    if (mounted.has(space.id)) continue;
    for (const card of deck.getSpaceDeck(space.id)?.cards ?? []) ids.push(card.id);
  }
  return ids;
}

const DECK_SOURCES: BodilessSources = {
  cardIds: () => {
    const unshown = unshownCardIds();
    return unshown.length === 0 ? bodyCardsStore.cardIds() : [...bodyCardsStore.cardIds(), ...unshown];
  },
  hasBody: (cardId) => bodyCardsStore.has(cardId),
  facts: (cardId) => bodyFactsStore.factsOf(cardId),
  withoutPage: (cardId) => pageless(bodyCardsStore.stateOf(cardId)),
  sessionOf: (cardId) =>
    followedSession(cardSessionBindingStore.getBinding(cardId)?.tugSessionId, bodyCardsStore.stateOf(cardId), () =>
      getSessionLedgerStore()?.liveRowForCard(cardId)?.session_id ?? null,
    ),
  row: (cardId, address) => getSessionLedgerStore()?.findRow(ledgerSegmentForCard(cardId, address)) ?? null,
  subscribe: (listener) => {
    const releases = [
      bodyCardsStore.subscribe(listener),
      bodyFactsStore.subscribe(listener),
      cardSessionBindingStore.subscribe(listener),
      subscribeSessionLedger(listener),
      getShellDeck()?.subscribeSpaces(listener) ?? (() => {}),
    ];
    return () => {
      for (const release of releases) release();
    };
  },
  subscribeActivity: (session, listener) => getSessionActivityStore()?.subscribeActivity(session, listener) ?? (() => {}),
  now: () => Date.now(),
  after: (ms, fire) => {
    const timer = setTimeout(fire, ms);
    return () => clearTimeout(timer);
  },
};

interface Entry {
  readonly session: string;
  /** The facts the body had when it stopped listening; a new object is a body that has spoken again. */
  readonly frozen: CardFactsValue | null;
  reading: BodilessReading;
  row: SessionRow | null;
  facts: BodilessFacts;
  /** When the reading last had a sign of work: its start, or a rate sample. */
  workAt: number;
  /** The horizon's pending check while the reading is working, or null. */
  horizon: (() => void) | null;
  readonly release: () => void;
}

function factsOf(reading: BodilessReading): BodilessFacts {
  return Object.freeze({ activity: reading.activity, canInterrupt: reading.working });
}

export class BodilessFactsStore extends Subscribable {
  private readonly entries = new Map<string, Entry>();
  private release: (() => void) | null = null;

  constructor(private readonly sources: BodilessSources = DECK_SOURCES) {
    super();
  }

  /**
   * Start following: the shell calls this once its body cards exist. Until
   * then, and on any page but the shell, every reader answers from the body.
   */
  attach(): () => void {
    if (this.release === null) {
      this.release = this.sources.subscribe(() => this.reconcile());
      this.reconcile();
    }
    return () => this.detach();
  }

  detach(): void {
    this.release?.();
    this.release = null;
    for (const entry of this.entries.values()) this.drop(entry);
    const had = this.entries.size > 0;
    this.entries.clear();
    if (had) this.notify();
  }

  /** The facts the shell shows for the card while its body is not listening, or null when it is. */
  bodilessOf = (cardId: string): BodilessFacts | null => this.entries.get(cardId)?.facts ?? null;

  /** The card's phase key: the session's, while its body is not listening; else what the body said. */
  activityOf = (cardId: string): string | null => {
    const entry = this.entries.get(cardId);
    return entry !== undefined ? entry.facts.activity : bodyFactsStore.activityOf(cardId);
  };

  /** Whether the card's session is mid-turn, by the same rule as {@link activityOf}. */
  canInterrupt = (cardId: string): boolean => {
    const entry = this.entries.get(cardId);
    return entry !== undefined ? entry.facts.canInterrupt : bodyFactsStore.canInterrupt(cardId);
  };

  /**
   * Whether the card's body is not listening: no page made for it, dormant,
   * evicted, never made, or a new page that has not spoken.
   */
  private bodiless(cardId: string, facts: CardFactsValue | null): boolean {
    if (!this.sources.hasBody(cardId) || facts?.dormant === true || this.sources.withoutPage(cardId)) return true;
    const entry = this.entries.get(cardId);
    return entry !== undefined && entry.frozen === facts;
  }

  private reconcile(): void {
    let changed = false;
    const live = new Set(this.sources.cardIds());
    for (const [cardId, entry] of this.entries) {
      if (live.has(cardId)) continue;
      this.drop(entry);
      this.entries.delete(cardId);
      changed = true;
    }
    for (const cardId of live) {
      const facts = this.sources.facts(cardId);
      const session = this.sources.sessionOf(cardId);
      const entry = this.entries.get(cardId);
      if (session === null || !this.bodiless(cardId, facts)) {
        if (entry !== undefined) {
          this.drop(entry);
          this.entries.delete(cardId);
          changed = true;
        }
        continue;
      }
      if (entry !== undefined && entry.session === session) {
        if (this.follow(cardId, entry)) changed = true;
        continue;
      }
      if (entry !== undefined) this.drop(entry);
      this.enter(cardId, session, facts);
      changed = true;
    }
    if (changed) this.notify();
  }

  private drop(entry: Entry): void {
    entry.horizon?.();
    entry.horizon = null;
    entry.release();
  }

  private enter(cardId: string, session: string, frozen: CardFactsValue | null): void {
    const row = this.sources.row(cardId, session);
    const now = this.sources.now();
    const reading = onLedger(enterBodiless(frozen, row?.last_used_at ?? null, now), row, now);
    const release = this.sources.subscribeActivity(session, (channel) => {
      const current = this.entries.get(cardId);
      if (current === undefined) return;
      const at = this.sources.now();
      const next = onActivity(current.reading, channel, at, latchOf(current.row));
      if (next.working) current.workAt = at;
      if (next === current.reading) return;
      this.take(cardId, current, next);
      this.notify();
    });
    const entry: Entry = { session, frozen, reading, row, facts: factsOf(reading), workAt: now, horizon: null, release };
    this.entries.set(cardId, entry);
    this.armHorizon(cardId, entry);
  }

  /** Take `reading` as the card's, and set the horizon for it. */
  private take(cardId: string, entry: Entry, reading: BodilessReading): void {
    entry.reading = reading;
    entry.facts = factsOf(reading);
    this.armHorizon(cardId, entry);
  }

  /**
   * While the reading is working, one pending check at its horizon from the
   * last sign of work; a sample since moves the next check on rather than
   * setting a timer per sample. Nothing while it is not working.
   */
  private armHorizon(cardId: string, entry: Entry): void {
    if (!entry.reading.working) {
      entry.horizon?.();
      entry.horizon = null;
      return;
    }
    if (entry.horizon !== null) return;
    const wait = Math.max(0, entry.workAt + WORKING_HORIZON_MS - this.sources.now());
    entry.horizon = this.sources.after(wait, () => {
      entry.horizon = null;
      if (this.entries.get(cardId) !== entry) return;
      const since = this.sources.now() - entry.workAt;
      const next = onHorizon(entry.reading, since, latchOf(entry.row));
      if (next === entry.reading) {
        // Deferred to an open latch: the next check is a full horizon on,
        // not an immediate one from a clock that has already run out.
        if (since >= WORKING_HORIZON_MS) entry.workAt = this.sources.now();
        this.armHorizon(cardId, entry);
        return;
      }
      tugDevLogStore.warn("bodiless-facts", "a working reading heard nothing past its horizon and falls to idle", {
        cardId,
        session: entry.session,
        activity: entry.reading.activity,
        quietMs: since,
      });
      this.take(cardId, entry, next);
      this.notify();
    });
  }

  /** Take the ledger's row as it stands; true when the card's facts moved. */
  private follow(cardId: string, entry: Entry): boolean {
    const row = this.sources.row(cardId, entry.session);
    if (row === entry.row) return false;
    entry.row = row;
    const reading = onLedger(entry.reading, row, this.sources.now());
    if (reading === entry.reading) return false;
    const prev = entry.facts;
    // A turn the latch opened starts the horizon's clock afresh.
    if (reading.working && !entry.reading.working) entry.workAt = this.sources.now();
    this.take(cardId, entry, reading);
    return entry.facts.activity !== prev.activity || entry.facts.canInterrupt !== prev.canInterrupt;
  }
}

export const bodilessFactsStore = new BodilessFactsStore();
