/**
 * body-kept.ts — the cards whose bodies the host keeps awake, and the one
 * message that tells it.
 *
 * A Session card is **kept** while its session is not Idle: working, or
 * waiting on the user, since a session stopped on a permission or a question
 * is one the user is about to switch to. A kept card's body is never put to
 * sleep while it is hidden, so every door onto it shows the live page rather
 * than a last frame and a catch-up.
 *
 * Which cards are kept is the shell's to say, from its own reading of every
 * card's phase (`card-phase-watch.ts`, the reading the dock bounce takes),
 * never from a body's report: a sleeping body hears nothing of its session,
 * and the shell follows that session for it. Every Session card of every
 * workspace is considered, parked ones included, because a session in a
 * workspace nobody has shown can be working.
 *
 * Settings → Performance → Keep hidden cards live widens this to every card:
 * the shell posts it beside the set as `keepAll`, and the host then keeps
 * every card awake and lets no hidden page stop painting. The set itself is
 * still the phase reading, so make-ahead's order is unchanged by it.
 *
 * The shell posts the whole set, sorted, as `bodyKept` — once at install, so
 * a reloaded shell tells the host its set at once, and then only when the set
 * changes. A whole set is idempotent: a lost or repeated post corrects itself
 * at the next, and the host diffs.
 *
 * The last set posted is read by make-ahead ({@link keptCardsNow},
 * {@link subscribeKeptCards}), which makes a parked workspace holding a kept
 * card first, and makes its bound Session cards ahead.
 *
 * The harness may union extra cards in ({@link setKeptOverride}), so an
 * app-test can keep a card without a real turn behind it, or hold cards out
 * ({@link setUnkeptOverride}), so one can read a body that sleeps through a
 * turn, as a card the shell did not keep would. The product sets neither.
 *
 * Laws: [L22] every source is subscribed to directly, never through React;
 * [L27] the install returns its release.
 *
 * @module lib/body-kept
 */

/** The phase keys that keep a card awake: a live turn, or a dialog held open in one. */
export const KEPT_PHASE_KEYS: ReadonlySet<string> = new Set([
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "compacting",
  "waking",
  "interrupting",
  "awaiting_approval",
  "wheel",
]);

/** The cards among `cardIds` whose phase keeps them awake, sorted and without repeats. Pure. */
export function keptCardIds(cardIds: Iterable<string>, phaseOf: (cardId: string) => string): string[] {
  const kept = new Set<string>();
  for (const cardId of cardIds) {
    if (KEPT_PHASE_KEYS.has(phaseOf(cardId))) kept.add(cardId);
  }
  return [...kept].sort();
}

// ---- The harness's override ----

let override: ReadonlySet<string> | null = null;
/** Cards held out of the set, or every card with `"all"`. */
let heldOut: ReadonlySet<string> | "all" | null = null;
const overrideListeners = new Set<() => void>();

/**
 * Union `cardIds` into the kept set, or with `null` stop. The harness's seam
 * (`__tug.keptCards`), never set by the product.
 */
export function setKeptOverride(cardIds: readonly string[] | null): void {
  override = cardIds === null ? null : new Set(cardIds);
  for (const listener of [...overrideListeners]) listener();
}

/**
 * Hold `cardIds` out of the kept set, every card with `"all"`, or with
 * `null` stop. A held card is never posted as kept, whatever its phase or
 * the union above. The harness's seam (`__tug.unkeptCards`), never set by
 * the product.
 */
export function setUnkeptOverride(cardIds: readonly string[] | "all" | null): void {
  heldOut = cardIds === null || cardIds === "all" ? cardIds : new Set(cardIds);
  for (const listener of [...overrideListeners]) listener();
}

// ---- The last set posted ----

let posted: ReadonlySet<string> = new Set();
const postedListeners = new Set<() => void>();

/** The cards the host was last told to keep awake. */
export function keptCardsNow(): ReadonlySet<string> {
  return posted;
}

/** Be told whenever the kept set posted changes; returns the release ([L27]). */
export function subscribeKeptCards(listener: () => void): () => void {
  postedListeners.add(listener);
  return () => {
    postedListeners.delete(listener);
  };
}

// ---- The watcher ----

/** What the watcher reads from the page it is installed on. */
export interface BodyKeptSources {
  /** Every Session card of every workspace. */
  sessionCardIds(): Iterable<string>;
  /** The card's phase key, as the shell reads it. */
  phaseOf(cardId: string): string;
  /** Be told whenever the cards or their phases may have moved; returns the release. */
  subscribe(listener: () => void): () => void;
  /** Settings → Performance → Keep hidden cards live; absent reads as off. */
  keepAll?(): boolean;
  /** Hand the whole set to the host, with whether every card is kept. */
  post(cardIds: string[], keepAll: boolean): void;
}

/** Install the watcher: post the set now, and again whenever it changes. Returns the release ([L27]). */
export function installBodyKept(sources: BodyKeptSources): () => void {
  let last: string | null = null;
  const read = (): void => {
    let cardIds = keptCardIds(sources.sessionCardIds(), sources.phaseOf);
    if (override !== null) {
      for (const cardId of override) if (!cardIds.includes(cardId)) cardIds.push(cardId);
      cardIds.sort();
    }
    const held = heldOut;
    if (held === "all") cardIds = [];
    else if (held !== null) cardIds = cardIds.filter((cardId) => !held.has(cardId));
    const keepAll = sources.keepAll?.() ?? false;
    const key = `${keepAll ? "all" : "some"}\n${cardIds.join("\n")}`;
    if (key === last) return;
    last = key;
    sources.post(cardIds, keepAll);
    posted = new Set(cardIds);
    for (const listener of [...postedListeners]) listener();
  };
  const release = sources.subscribe(read);
  overrideListeners.add(read);
  read();
  return () => {
    release();
    overrideListeners.delete(read);
  };
}

/** The deck's view the shell's sources read: every workspace's cards, and their moves. */
export interface KeptDeck {
  getSpacesSnapshot(): { spaces: readonly { id: string }[] };
  getSpaceDeck(spaceId: string): { cards: readonly { id: string; componentId: string }[] } | null;
  subscribeSpaces(listener: () => void): () => void;
  subscribe(listener: () => void): () => void;
}

/** Every Session card of every workspace in `deck`, parked ones included. */
export function sessionCardIdsOf(deck: KeptDeck, sessionComponentId: string): string[] {
  const ids: string[] = [];
  for (const space of deck.getSpacesSnapshot().spaces) {
    for (const card of deck.getSpaceDeck(space.id)?.cards ?? []) {
      if (card.componentId === sessionComponentId) ids.push(card.id);
    }
  }
  return ids;
}
