/**
 * The deck's project report — a `deck_projects` CONTROL frame telling tugcast
 * every project the saved workspaces name, active and parked alike.
 *
 * The account-global changeset feed, which the Cycles & Arcs card reads,
 * enumerates the projects tugcast has registered, and a project used to be
 * registered only when a Session card bound to it. So at launch every
 * workspace nobody had visited was missing from the card until it was
 * visited. The shell already knows every card's project in every workspace
 * without mounting it (`cardIdentity`), so it states the set and tugcast holds
 * each project for reading only: listed in the aggregate, with no session
 * bound and no Claude process started.
 *
 * Each report is the full replacement set, so a missed one can never wedge the
 * server's view, and it is re-derived whenever anything a card's project is
 * read from moves: the deck, the workspace list, the bindings ledger cache
 * (what a parked Session card is seated on), the live binding store, and the
 * identities published by other pages. Coalesced to a microtask and diffed
 * against the last payload sent, so a burst of notifies costs one frame.
 *
 * Server-side the holds are the registry's, not the socket's: a reload or a
 * reconnect restates the same set and changes nothing. So the reporter forgets
 * its last payload on reconnect and states the set again, and sends an empty
 * set only after it has stated a non-empty one — the server holds nothing
 * until it is told something.
 *
 * @module lib/deck-projects-reporter
 */

import type { DeckView } from "../card-deck";
import type { TugConnection } from "../connection";
import { cardIdentity, cardIdentityElsewhere } from "./card-identity";
import { cardSessionBindingStore } from "./card-session-binding-store";
import { getConnectionLifecycle } from "./connection-lifecycle";
import { getDeckView } from "./deck-store-registry";
import { spaceBindingsLedgerStore } from "./space-bindings-ledger-store";

/** The parts of a deck view the card census reads. */
export type DeckCensusView = Pick<
  DeckView,
  "getSnapshot" | "getSpacesSnapshot" | "getSpaceDeck"
>;

/**
 * Every card id in every workspace: the active workspace's live deck and each
 * parked workspace's saved deck. Each id once, in the order first met.
 */
export function deckCardIds(view: DeckCensusView): string[] {
  const seen = new Set<string>();
  for (const card of view.getSnapshot().cards) seen.add(card.id);
  const spaces = view.getSpacesSnapshot();
  for (const space of spaces.spaces) {
    if (space.id === spaces.activeSpaceId) continue;
    for (const card of view.getSpaceDeck(space.id)?.cards ?? []) {
      seen.add(card.id);
    }
  }
  return [...seen];
}

/**
 * The set of projects the cards name: each card's project as `projectOf`
 * answers it, absolute paths only, each once, sorted so payload equality is
 * set equality.
 */
export function deckProjectDirs(
  cardIds: readonly string[],
  projectOf: (cardId: string) => string | null,
): string[] {
  const dirs = new Set<string>();
  for (const id of cardIds) {
    const dir = projectOf(id);
    if (dir !== null && dir.startsWith("/")) dirs.add(dir);
  }
  return [...dirs].sort();
}

/** What the deck states now: every workspace's cards, read through `cardIdentity`. */
function currentPayload(view: DeckCensusView): { project_dirs: string[] } {
  return {
    project_dirs: deckProjectDirs(
      deckCardIds(view),
      (id) => cardIdentity(id).projectDir,
    ),
  };
}

let installed = false;

/**
 * Install the reporter in the shell. Called once at boot, after
 * `initActionDispatch` and the deck's construction — the same timing rule as
 * the seating report. Safe against double-install, and a no-op on a page with
 * no deck view.
 */
export function installDeckProjectsReporter(connection: TugConnection): void {
  if (installed) return;
  const view = getDeckView();
  if (view === null) return;
  installed = true;

  let lastSent: string | null = null;
  let statedAny = false;
  let pending = false;

  const send = (): void => {
    pending = false;
    const payload = currentPayload(view);
    const serialized = JSON.stringify(payload);
    if (serialized === lastSent) return;
    if (payload.project_dirs.length === 0 && !statedAny) return;
    if (connection.trySendControlFrame("deck_projects", payload)) {
      lastSent = serialized;
      statedAny = true;
    } else {
      // Socket not open: forget the send so the next notify, or the
      // reconnect below, states the set again.
      lastSent = null;
    }
  };

  const scheduleSend = (): void => {
    if (pending) return;
    pending = true;
    queueMicrotask(send);
  };

  view.subscribe(scheduleSend);
  view.subscribeSpaces(scheduleSend);
  spaceBindingsLedgerStore.subscribe(scheduleSend);
  cardSessionBindingStore.subscribe(scheduleSend);
  cardIdentityElsewhere.subscribe(scheduleSend);
  getConnectionLifecycle()?.observeConnectionDidReconnect(() => {
    lastSent = null;
    scheduleSend();
  });
  scheduleSend();
}
