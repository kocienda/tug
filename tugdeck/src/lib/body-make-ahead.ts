/**
 * body-make-ahead — pages for parked workspaces' cards, made while nothing
 * else is loading, so a switch onto one lands at once and its skeletons are
 * seldom seen.
 *
 * Once every page the shell has asked for has painted and a moment has
 * passed with nothing moving, the shell takes the next parked workspace —
 * those holding a kept card first (a Session card whose session is not
 * Idle, `body-kept.ts`), then the most recently shown, then those never
 * shown this run in the list's order — and makes it ahead, its kept cards
 * first. Its cards are handed off as the shell
 * hands off the shown deck's, and their pages are asked for at once. Every
 * workspace is already mounted from launch (`spaces-store.ts`), its panes
 * rendered in their hidden layer, so this pass mounts nothing; it only
 * hands pages off. The host makes them hidden, through its lane,
 * behind any card the user can see, and declares each dormant as it paints.
 * One workspace at a time, so a pass never queues more than one
 * workspace's pages in front of the user's next gesture.
 *
 * A parked card whose page was evicted is not made again: the host evicts
 * only under memory pressure, which is the governor, and a machine short of
 * memory gets the skeletons.
 *
 * A pending workspace — one New Workspace has built while the naming modal
 * asks for its name — is not in the list's order and waits for no quiet
 * moment. It is mounted unshown from the start, and its cards are handed off
 * and their pages asked for the moment it appears, beside whatever else is
 * loading, so they have painted, or nearly, by the time the name is
 * committed and the deck cuts to it.
 *
 * A Session card the ledger binds is made ahead only when its session is
 * kept or its process already runs (`is_alive`), and only when its row
 * resumes: it is handed off by the restore pass's own resume, so the answer
 * to "resume or spawn?" is the one that pass gives, and that pass passes
 * over a card already handed off. An idle bound card whose process is not
 * running is left to the restore pass at its workspace's first visit,
 * because a resume starts the session's processes, and a launch must not
 * start one set for every parked card. It shows its skeleton on that visit,
 * as before.
 *
 * The one bound Session card this pass does make is one already handed off:
 * a card some other page spawned for, which the shell made a body card at
 * the unasked ack (`handOffUnaskedAck`, `session-restore.ts`) and which
 * stands `unmade` with a `restore`. The shell holds its binding, so the
 * restore pass passes over it and hands it no second decision; its page
 * reads the ledger and resumes the session tugcast already holds.
 *
 * A switch pauses the pass. From the moment a switch begins it asks for no
 * page, until the arriving workspace has no page `creating` or `ready` — a
 * page that painted, failed or was evicted holds nothing — or until
 * {@link MAKE_AHEAD_SWITCH_HORIZON_MS} after the pause began, and then the
 * usual quiet moment; so a user who switches during launch gets that
 * workspace's pages first and the parked ones after. Each pause and resume
 * is kept on `window.__tugMakeAhead`, the last few, for a reader of a run.
 *
 * Laws: [L02] the stores are read by subscription; [L33] nothing waits on
 * a page made ahead, a pass that finds nothing to do does nothing, and a
 * switch's pause ends at its horizon whatever its pages do.
 *
 * @module lib/body-make-ahead
 */

import { bodyCardsStore, type BodyCardState } from "./body-cards-store";
import type { IDeckManagerStore } from "../deck-manager-store";
import { DECK_READINGS_TOOL, registerDiagnostic } from "./diagnostics-registry";

/** How long nothing must move before a pass makes anything ahead, ms. */
export const MAKE_AHEAD_QUIET_MS = 1_000;

/** The longest a switch pauses the pass, ms: a page that never paints does not stop it for the run. */
export const MAKE_AHEAD_SWITCH_HORIZON_MS = 10_000;

/** How many pauses `window.__tugMakeAhead` keeps. */
const PAUSES_KEPT = 20;

/** One switch's pause, as kept for a reader: wall ms, and how it ended. */
export interface MakeAheadPause {
  spaceId: string;
  pausedAt: number;
  resumedAt: number | null;
  why: "settled" | "horizon" | null;
  /** Pages asked for while it stood: a pending workspace's only, which waits for nothing. */
  asked: number;
}

/** What a pass reads. */
export interface AheadFacts {
  readonly activeSpaceId: string;
  /** Every space, in the list's order. */
  readonly spaceOrder: readonly string[];
  /** Spaces shown this run, the most recent first. */
  readonly recency: readonly string[];
  /** The spaces React holds mounted. */
  readonly mounted: ReadonlySet<string>;
  /** Every body card: its space and its state. */
  readonly cards: readonly { cardId: string; spaceId: string | null; state: BodyCardState | null }[];
  /** Parked cards not yet body cards that the shell may hand off itself: a mount kind, or an unbound Session card. */
  readonly unhanded: readonly { cardId: string; spaceId: string }[];
  /** A switch has begun and has not yet settled: nothing is asked for. */
  readonly switching: boolean;
  /** The cards kept awake: their workspaces, and they within one, go first. */
  readonly kept: ReadonlySet<string>;
}

/** What a pass does: ask for a parked space's cards' pages, or nothing. */
export type AheadAct = { kind: "make"; spaceId: string; cardIds: string[] } | null;

/**
 * The parked spaces in the order they are made ahead: those holding a kept
 * card first, then the rest, each part the most recently shown first and
 * then the never-shown in the list's order. `holdsKept` says whether a space
 * holds a kept card; absent, none does.
 */
export function aheadOrder(
  f: Pick<AheadFacts, "activeSpaceId" | "spaceOrder" | "recency">,
  holdsKept: (spaceId: string) => boolean = () => false,
): string[] {
  const known = new Set(f.spaceOrder);
  const recent = f.recency.filter((id) => known.has(id));
  const rest = f.spaceOrder.filter((id) => !recent.includes(id));
  const order = [...recent, ...rest].filter((id) => id !== f.activeSpaceId);
  return [...order.filter(holdsKept), ...order.filter((id) => !holdsKept(id))];
}

/** Whether `spaceId` holds a kept card, handed off or not. */
function holdsKeptIn(f: AheadFacts): (spaceId: string) => boolean {
  return (spaceId) =>
    f.unhanded.some((c) => c.spaceId === spaceId && f.kept.has(c.cardId)) ||
    f.cards.some((c) => c.spaceId === spaceId && f.kept.has(c.cardId));
}

/** What {@link aheadHandable} reads for one parked card not yet a body card. */
export interface HandableFacts {
  /** A kind whose page mounts its card (`isMountBodyKind`). */
  readonly mountKind: boolean;
  /** A Session card the shell would hand off now (`sessionCardToHandOff`), not a body kept across a reload. */
  readonly sessionCard: boolean;
  /** Whether the bindings ledger has answered. */
  readonly ledgerLoaded: boolean;
  /** Its ledger row, if it has one: whether it resumes (`rowResumes`), and whether its process runs. */
  readonly row: { readonly resumes: boolean; readonly alive: boolean } | undefined;
  /** Whether the shell keeps it awake. */
  readonly kept: boolean;
}

/**
 * Whether make-ahead hands a parked card off itself. A mount kind, always.
 * A Session card only once the ledger has answered: unbound (no row), as
 * the shown deck's are; bound, only when its row resumes and it is kept or
 * its process already runs, since a resume starts the session's processes
 * and an idle one is left to its first visit. Pure.
 */
export function aheadHandable(f: HandableFacts): boolean {
  if (f.mountKind) return true;
  if (!f.sessionCard || !f.ledgerLoaded) return false;
  if (f.row === undefined) return true;
  return f.row.resumes && (f.kept || f.row.alive);
}

/** The next thing to make ahead, or null while a page is loading or nothing is left. */
export function nextAhead(f: AheadFacts): AheadAct {
  if (f.switching) return null;
  if (f.cards.some((c) => c.state === "creating" || c.state === "ready")) return null;
  for (const spaceId of aheadOrder(f, holdsKeptIn(f))) {
    if (!f.mounted.has(spaceId)) continue;
    const cardIds = cardsToMake(f, spaceId);
    if (cardIds.length > 0) return { kind: "make", spaceId, cardIds };
  }
  return null;
}

/**
 * Whether a switch onto the active workspace has settled for the pass: none
 * of that workspace's pages is `creating` or `ready`. A parked workspace's
 * loading page does not hold it.
 */
export function switchSettled(f: Pick<AheadFacts, "activeSpaceId" | "cards">): boolean {
  return !f.cards.some((c) => c.spaceId === f.activeSpaceId && (c.state === "creating" || c.state === "ready"));
}

/**
 * What to make for the pending workspace, at once: every card of it not yet
 * asked for, whatever else is loading. Null with none pending, or with
 * nothing of it left to ask for.
 */
export function pendingAhead(f: AheadFacts, pendingSpaceId: string | undefined): AheadAct {
  if (pendingSpaceId === undefined || !f.mounted.has(pendingSpaceId)) return null;
  const cardIds = cardsToMake(f, pendingSpaceId);
  return cardIds.length > 0 ? { kind: "make", spaceId: pendingSpaceId, cardIds } : null;
}

/** A mounted space's cards whose pages are still to be asked for, kept cards first. */
export function cardsToMake(f: Pick<AheadFacts, "unhanded" | "cards" | "kept">, spaceId: string): string[] {
  const all = [
    ...f.unhanded.filter((c) => c.spaceId === spaceId).map((c) => c.cardId),
    ...f.cards
      .filter((c) => c.spaceId === spaceId && c.state === "unmade")
      .map((c) => c.cardId),
  ];
  return [...all.filter((id) => f.kept.has(id)), ...all.filter((id) => !f.kept.has(id))];
}

/** What the shell hands the pass. */
export interface MakeAheadDeps {
  readonly deck: IDeckManagerStore;
  /** Whether the shell hands `cardId` off itself, and with what: a mount kind or an unbound Session card. */
  readonly handable: (cardId: string, componentId: string) => boolean;
  /** Hand `cardId` off; it stands `unmade` until {@link release}. */
  readonly handOff: (cardId: string, componentId: string) => void;
  /** Ask for an unmade card's page with the intent it was handed. */
  readonly release: (cardId: string) => void;
  /** The cards the shell keeps awake. */
  readonly kept: () => ReadonlySet<string>;
  /** Be told when anything else the pass reads moves (the kept set, the bindings ledger); returns the release. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** What {@link installMakeAhead} returns. */
export interface MakeAhead {
  /** Stop making pages ahead: the deck is uninstalling. */
  readonly release: () => void;
  /** A switch onto `spaceId` begins: ask for nothing until it settles. */
  readonly pauseForSwitch: (spaceId: string) => void;
}

/**
 * Whether the harness holds the pass: while held it hands nothing off and
 * asks for no page, so a workspace nobody has shown keeps its cards unmade
 * until its switch asks for them. Never set by the product.
 */
let held = false;
const heldMoved = new Set<() => void>();

/** Hold the pass, or let it go again (`__tug.holdMakeAhead`): the harness's seam. */
export function holdMakeAhead(on: boolean): void {
  held = on;
  if (!on) for (const moved of heldMoved) moved();
}

/** Make parked workspaces ahead from here on. */
export function installMakeAhead(deps: MakeAheadDeps): MakeAhead {
  const { deck } = deps;
  const recency: string[] = [deck.getSpacesSnapshot().activeSpaceId];
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The switch pausing the pass, if one is: the space it shows, and its horizon. */
  let pause: { spaceId: string; horizon: ReturnType<typeof setTimeout>; kept: MakeAheadPause } | null = null;
  const kept: MakeAheadPause[] = [];
  registerDiagnostic({ global: "__tugMakeAhead", tool: DECK_READINGS_TOOL, read: () => ({ pauses: kept }) });

  const facts = (): AheadFacts => {
    const spaces = deck.getSpacesSnapshot();
    const unhanded: { cardId: string; spaceId: string }[] = [];
    for (const spaceId of spaces.mountedSpaceIds) {
      if (spaceId === spaces.activeSpaceId) continue;
      for (const card of deck.getSpaceDeck(spaceId)?.cards ?? []) {
        if (!bodyCardsStore.has(card.id) && deps.handable(card.id, card.componentId)) unhanded.push({ cardId: card.id, spaceId });
      }
    }
    return {
      activeSpaceId: spaces.activeSpaceId,
      spaceOrder: spaces.spaces.map((s) => s.id),
      recency,
      mounted: new Set(spaces.mountedSpaceIds),
      cards: bodyCardsStore.cardIds().map((cardId) => ({
        cardId,
        spaceId: deck.spaceOf(cardId),
        state: bodyCardsStore.stateOf(cardId),
      })),
      unhanded,
      switching: pause !== null,
      kept: deps.kept(),
    };
  };

  const make = (act: { spaceId: string; cardIds: string[] }): void => {
    if (held) return;
    if (pause !== null) pause.kept.asked += act.cardIds.length;
    const kinds = new Map((deck.getSpaceDeck(act.spaceId)?.cards ?? []).map((c) => [c.id, c.componentId]));
    for (const cardId of act.cardIds) {
      if (!bodyCardsStore.has(cardId)) {
        const componentId = kinds.get(cardId);
        if (componentId === undefined) continue;
        deps.handOff(cardId, componentId);
      }
      if (bodyCardsStore.stateOf(cardId) === "unmade") deps.release(cardId);
    }
  };

  const pass = (): void => {
    timer = null;
    const act = nextAhead(facts());
    if (act === null) return;
    make(act);
  };

  const resume = (why: "settled" | "horizon"): void => {
    if (pause === null) return;
    clearTimeout(pause.horizon);
    pause.kept.resumedAt = Date.now();
    pause.kept.why = why;
    console.info(`make ahead resumed space=${pause.spaceId} why=${why} pausedMs=${pause.kept.resumedAt - pause.kept.pausedAt}`);
    pause = null;
  };

  const pauseForSwitch = (spaceId: string): void => {
    if (pause !== null) clearTimeout(pause.horizon);
    const record: MakeAheadPause = pause?.kept ?? { spaceId, pausedAt: Date.now(), resumedAt: null, why: null, asked: 0 };
    record.spaceId = spaceId;
    if (pause === null) {
      kept.push(record);
      if (kept.length > PAUSES_KEPT) kept.splice(0, kept.length - PAUSES_KEPT);
      console.info(`make ahead paused space=${spaceId}`);
    }
    pause = {
      spaceId,
      kept: record,
      horizon: setTimeout(() => {
        resume("horizon");
        moved();
      }, MAKE_AHEAD_SWITCH_HORIZON_MS),
    };
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  /** Anything moved: the pass waits for a quiet moment again. */
  function moved(): void {
    const spaces = deck.getSpacesSnapshot();
    const active = spaces.activeSpaceId;
    // The switch has landed and its pages are no longer loading.
    if (pause !== null && active === pause.spaceId && switchSettled(facts())) resume("settled");
    if (recency[0] !== active) {
      const at = recency.indexOf(active);
      if (at >= 0) recency.splice(at, 1);
      recency.unshift(active);
    }
    // The pending workspace is made now, not at the next quiet moment.
    if (spaces.pendingSpaceId !== undefined) {
      const act = pendingAhead(facts(), spaces.pendingSpaceId);
      if (act !== null && act.kind === "make") make(act);
    }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(pass, MAKE_AHEAD_QUIET_MS);
  }

  const unsubscribes = [bodyCardsStore.subscribe(moved), deck.subscribeSpaces(moved), deps.subscribe(moved)];
  heldMoved.add(moved);
  moved();
  return {
    release: () => {
      if (timer !== null) clearTimeout(timer);
      if (pause !== null) clearTimeout(pause.horizon);
      pause = null;
      for (const unsubscribe of unsubscribes) unsubscribe();
      heldMoved.delete(moved);
    },
    pauseForSwitch,
  };
}
