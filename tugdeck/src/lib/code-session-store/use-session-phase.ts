/**
 * use-session-phase.ts — the session-keyed liveness door.
 *
 * Identity is keyed by session and liveness is keyed by card: phase lives on a
 * per-*card* `codeSessionStore`, and the join between the two has to happen
 * somewhere. Doing it once, here, is what lets a surface holding nothing but a
 * session id — a citation chip, a picker row for a session with no card at all —
 * show a live dot.
 *
 * **It returns the flattened phase KEY, not the snapshot.** That is the whole
 * reason the hook is safe on identity surfaces. The snapshot is the entire
 * session state and wakes on every transcript event; a hook handing it back
 * would re-render every chip in the app on every token. A short string means
 * React bails out of the re-render unless the *reading* actually changed, which
 * is what keeps a Changes card with a citation per row affordable.
 *
 * **Doubt reads idle, never danger.** A session whose live state cannot be
 * reached — no bound card, services not yet constructed, a closed or external
 * row — answers `"idle"`. Red is the error channel, and spending it on "we do
 * not know" would make every ordinary closed session look broken. A card that
 * exists and whose transport is genuinely offline still reads danger; that is a
 * real failure rather than doubt.
 *
 * **A card this page has no store for answers from what was reported.** A page
 * builds a session store only for a card it shows ([B02]): the shell for every
 * card it draws, a body page for its own card. For any other card the phase is
 * a short key somebody else computed — a body's `card.facts` in the shell
 * (`bodyFactsStore`), or the session's own reading while that body is
 * dormant or evicted (`bodilessFactsStore`), and in a body page the shell's
 * arrangement, mirrored
 * into `cardActivityElsewhere` ([B06]). Only when neither has a word is the
 * answer doubt.
 *
 * Liveness stays OUT of the identity record: two subscriptions, two keys,
 * meeting in the component that mounts them both.
 *
 * **The join offer is the one fact that is not the session's own.** A finished
 * arc reads Ready ([B01]), and readiness belongs to the *arc* the card is
 * mated to rather than to the session store — so the walk this module already
 * makes (session → card → services) is extended by one leg: the card's arc
 * binding, and that arc's row in the changes feed. One derivation, read here,
 * is what keeps the masthead dot, the Z2 STATE cell, the Changes card's
 * citation dots and the Arcs card row from each deriving their own and
 * disagreeing.
 *
 * **The unread mark is the session's, but not the session store's.** A turn
 * that completed while the user looked elsewhere reads Done until they attend
 * it, and that fact lives on the session's ledger row as two stamps
 * (`sessionTurnEndUnseen`), not in the card's reducer. It is read beside the
 * store rather than inside it, so it reaches a session with no card, or a card
 * this page has no store for, on the same terms as one it does — every page
 * holds the ledger.
 *
 * **The Wheel's walk is the arc's, read from the aggregate.** While the
 * Wheel is still walking the arc seated on a session, the quiet between two
 * of its steps is not the session at rest, and reads `wheel` ([B01]). The
 * run record rides the account-global `CHANGESET_ALL` aggregate, which every
 * page holds, and is found by session through `arc-session-index` — so it
 * reaches a card this page has no store for, and survives the seat moving
 * under a stage rotation, on the same terms as a card it does.
 *
 * Laws: [L02] every store read enters through `useSyncExternalStore`.
 *
 * @module lib/code-session-store/use-session-phase
 */

import { useCallback } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";


import {
  cardIdForSession,
  useCardIdForSession,
  cardSessionBindingStore,
  ledgerSegmentForCard,
} from "@/lib/card-session-binding-store";
import {
  getSessionLedgerStore,
  subscribeSessionLedger,
} from "@/lib/session-ledger-store";
import { sessionTurnEndUnseen } from "@/protocol";
import { cardServicesStore } from "@/lib/card-services-store";
import { bodyFactsStore } from "@/lib/body-facts-store";
import { bodilessFactsStore } from "@/lib/bodiless-facts-store";
import { cardActivityElsewhere } from "@/lib/card-activity-elsewhere";
import type { ChangesRouteController } from "@/lib/changes-route-controller";
import type { ArcChangesetEntry } from "@/lib/changeset-types";
import { arcForSessionNow, type ArcSessionFact } from "@/lib/arc-session-index";
import { getChangesetAllStore } from "@/lib/changeset-all-store";
import { sessionLineStore } from "@/lib/session-line-store";
import type { TugProgressIndicatorPhaseVisual } from "@/components/tugways/tug-progress-indicator";
import { countRunningJobs } from "@/lib/code-session-store/select-jobs";
import {
  sessionSessionPhaseKey,
  sessionSessionPhaseVisual,
  type SessionPhaseKey,
} from "@/lib/code-session-store/session-phase-visual";
import type { CodeSessionSnapshot } from "@/lib/code-session-store/types";

/** Stable no-op subscribe for a session with no reachable session store. */
const NOOP_SUBSCRIBE = (): (() => void) => () => {};

/**
 * The snapshot fields the phase reading is made of — named as a type so the
 * fold below states its whole appetite, and a caller cannot mistake it for
 * something that reads the transcript.
 */
export type SessionPhaseSource = Pick<
  CodeSessionSnapshot,
  | "phase"
  | "transportState"
  | "interruptInFlight"
  | "stopStalled"
  | "compacting"
  | "streamStalled"
  | "apiRetry"
  | "jobs"
  | "pendingAsk"
>;

/**
 * Whether a join offer stands for `arcId` in the changes feed and nothing has
 * spent it — the whole input to the `ready` key ([B01]).
 *
 * The offer is the server's own derivation of `join_ready` made durable: it is
 * raised when the machine's work is done and a candidate stands, and it is
 * gone the moment the join is taken, discarded, or the arc head moves under a
 * reopen. So "the offer is present" is exactly "the offer stands", and there
 * is nothing here to age out or spend a second time.
 *
 * Pure, and separate from the walk above it, so the reading is a unit test
 * rather than a claim about a running app.
 */
export function joinOfferStands(
  arcId: string | null,
  arcs: readonly ArcChangesetEntry[],
): boolean {
  if (arcId === null) return false;
  const entry = arcs.find((row) => row.owner_id === arcId);
  return (entry?.join?.offer ?? null) !== null;
}

/**
 * The base branch of the arc whose offer stands for this card, or `null` when
 * none does.
 *
 * The same read as {@link joinOfferStands}, carrying the one fact the register's
 * sentence needs beyond the condition itself ([B10]). A primitive rather than
 * the entry, deliberately: the hook below hands this to the masthead, and a row
 * that woke on every changes beat would be the whole reason the phase hook
 * returns a short string in the first place.
 */
export function joinOfferBase(
  arcId: string | null,
  arcs: readonly ArcChangesetEntry[],
): string | null {
  if (arcId === null) return null;
  const entry = arcs.find((row) => row.owner_id === arcId);
  if (entry === undefined || (entry.join?.offer ?? null) === null) return null;
  return entry.base;
}

/**
 * Whether `sessionId`'s ledger row carries an unseen turn end — the whole
 * input to the `done` key.
 *
 * The row is the card's seated segment when a card holds the session (a seat
 * moved by a fork or a rotation answers from the segment it sits on now), and
 * the session's own row otherwise. A row the deck has not listed reads seen:
 * doubt reads quiet here as everywhere on the dot.
 */
export function sessionTurnEndUnseenNow(sessionId: string, cardId: string | null): boolean {
  const address = cardId === null
    ? sessionId
    : (cardSessionBindingStore.getBinding(cardId)?.tugSessionId ?? sessionId);
  const rowId = cardId === null ? address : ledgerSegmentForCard(cardId, address);
  const row = getSessionLedgerStore()?.findRow(rowId) ?? null;
  return row !== null && sessionTurnEndUnseen(row);
}

/**
 * Fold the unread mark onto a key that was computed without it: a key some
 * other page reported, or the doubt reading of a session with no store here.
 *
 * The same precedence {@link sessionSessionPhaseKey} keeps — `done` promotes
 * from `idle` alone, and every other key (a turn in flight, a dialog, a join
 * offer, a dead wire, work still running in the background) outranks it.
 */
export function withTurnEndUnseen(key: SessionPhaseKey, unseen: boolean): SessionPhaseKey {
  return unseen && key === "idle" ? "done" : key;
}

/**
 * Whether the Wheel is still walking `fact`'s arc — the whole input to the
 * `wheel` key.
 *
 * A run record with a rotated stage that is neither done nor stopped, on an
 * arc whose audit has not signed off. Each of those three is the Wheel
 * handing the session back, which is the one moment a quiet session is at
 * rest. This is not the join register's reading: the register goes on
 * holding the offer over a signed-off audit until `arc-done` ends the wheel,
 * because the join waits for the arc to be done, while a session whose audit
 * has marked and whose turn has ended has nothing left to do and is at rest.
 * A hand-driven arc carries no run record and never reads as driven.
 *
 * Pure, so the rule is a unit test rather than a claim about a running app.
 */
export function wheelDrives(fact: Pick<ArcSessionFact, "stage" | "arc"> | null): boolean {
  const run = fact?.arc ?? null;
  if (fact === null || run === null) return false;
  return (
    (run.stage ?? "") !== "" &&
    run.done !== true &&
    (run.stopped ?? "") === "" &&
    fact.stage !== "audited"
  );
}

/**
 * Whether the Wheel is walking the arc seated on `sessionId`, as the
 * aggregate this page holds says now. `false` before the aggregate is
 * attached: doubt reads quiet.
 */
export function sessionWheelDrivingNow(sessionId: string | null): boolean {
  return wheelDrives(arcForSessionNow(sessionId));
}

/**
 * Whether the Wheel is walking the arc seated on `cardId`'s session — the
 * card-keyed door to {@link sessionWheelDrivingNow}, for the callers that
 * hold a card rather than a session.
 */
export function cardWheelDriving(cardId: string): boolean {
  return sessionWheelDrivingNow(cardSessionBindingStore.getBinding(cardId)?.tugSessionId ?? null);
}

/**
 * Fold the Wheel's walk onto a key that was computed without it: a key some
 * other page reported, or the doubt reading of a session with no store here.
 *
 * The same precedence {@link sessionSessionPhaseKey} keeps — `wheel`
 * promotes from `idle`, and so from the `done` that promoted from it, and
 * every other key outranks it. Apply it before {@link withTurnEndUnseen}.
 */
export function withWheelDriving(key: SessionPhaseKey, driving: boolean): SessionPhaseKey {
  return driving && (key === "idle" || key === "done") ? "wheel" : key;
}

/**
 * Everything {@link sessionWheelDrivingNow} reads, as one subscription: the
 * aggregate, and the seat and line stores the session-to-arc walk consults.
 */
export function subscribeWheel(listener: () => void): () => void {
  const releaseAggregate = getChangesetAllStore()?.subscribe(listener) ?? (() => {});
  const releaseBinding = cardSessionBindingStore.subscribe(listener);
  const releaseLines = sessionLineStore.subscribe(listener);
  return () => {
    releaseAggregate();
    releaseBinding();
    releaseLines();
  };
}

/** The two stores {@link sessionTurnEndUnseenNow} reads, as one subscription. */
function subscribeUnseen(listener: () => void): () => void {
  const releaseLedger = subscribeSessionLedger(listener);
  const releaseBinding = cardSessionBindingStore.subscribe(listener);
  return () => {
    releaseLedger();
    releaseBinding();
  };
}

/** The arc bound to a card, read once. */
function arcIdForCard(cardId: string | null): string | null {
  if (cardId === null) return null;
  return cardSessionBindingStore.getBinding(cardId)?.arc?.id ?? null;
}

/**
 * A card's arc binding and the changes feed's arc rows, live — two
 * subscriptions, because two
 * stores move independently: the binding changes when the card is mated or
 * unmated, the changes feed when the repository does.
 *
 * Always called, like every hook here: a card with no services subscribes to
 * the no-op and reads nothing, which is the same doubt-reads-quiet rule the
 * phase walk itself keeps.
 *
 * It hands back the two inputs rather than an answer so both readings — the
 * offer-stands boolean and the base the sentence names — come off one pair of
 * subscriptions. The object is a render value, never a store snapshot, so a
 * fresh one each render costs nothing.
 */
function useCardArcJoin(
  cardId: string | null,
  changesController: ChangesRouteController | null,
): { readonly arcId: string | null; readonly arcs: readonly ArcChangesetEntry[] } {
  const arcId = useSyncExternalStore(cardSessionBindingStore.subscribe, () =>
    arcIdForCard(cardId),
  );
  const changes = useSyncExternalStore(
    changesController?.subscribe ?? NOOP_SUBSCRIBE,
    () => changesController?.getSnapshot() ?? null,
    () => null,
  );
  return { arcId, arcs: changes?.arcs ?? [] };
}

/**
 * The pure fold: a session store's snapshot, or `null` for a session whose live
 * state could not be reached, onto one phase key.
 *
 * Separate from the hook so the doubt rule is a unit test rather than a claim —
 * the store walk above it only exists in a running app, but "no snapshot reads
 * idle" is the decision, and it is checkable here.
 *
 * `joinReady` arrives beside the snapshot rather than inside it, because it is
 * not the session's fact: see {@link joinOfferStands}. Omitted is "makes no
 * claim", which is what a replayed historical row has to say.
 */
export function sessionPhaseFromSnapshot(
  snap: SessionPhaseSource | null,
  joinReady?: boolean,
  turnEndUnseen?: boolean,
  wheelDriving?: boolean,
): SessionPhaseKey {
  if (snap === null) {
    return withTurnEndUnseen(withWheelDriving("idle", wheelDriving === true), turnEndUnseen === true);
  }
  return sessionSessionPhaseKey({
    phase: snap.phase,
    transportState: snap.transportState,
    interruptInFlight: snap.interruptInFlight,
    // A stop the session never answered reads from a list too: that row is
    // how a card the user isn't looking at says their stop went nowhere.
    stopStalled: snap.stopStalled,
    compacting: snap.compacting,
    runningJobCount: countRunningJobs(snap.jobs),
    // A session waiting on an answer reads Awaiting from a list too — that row
    // is how a card the user isn't looking at says it needs them.
    pendingAsk: snap.pendingAsk !== null,
    // A finished arc still waiting on the user reads Ready from a list too —
    // the breathing green on the dot, which says the arc's work is finished
    // and a join is waiting on them.
    joinReady,
    // A turn that finished while the user looked elsewhere reads Done from a
    // list too — that row is how a card they left says its answer is in.
    turnEndUnseen,
    // An arc the Wheel is still walking reads Working between its steps —
    // the quiet after a step is the Wheel's to end, not a person's.
    wheelDriving,
  });
}

/**
 * The phase key for a session **as a snapshot, with no subscription** — the
 * same walk the hook makes, read once.
 *
 * Non-React callers only, and there is one: the editor's atom chip is a Canvas
 * bake, so a pasted session atom's dot is the phase at paste time and cannot be
 * anything else ([P14]). Every component uses {@link useSessionPhase}.
 */
export function sessionPhaseNow(sessionId: string): SessionPhaseKey {
  const cardId = cardIdForSession(sessionId);
  const services = cardId === null ? null : cardServicesStore.getServices(cardId);
  const unseen = sessionTurnEndUnseenNow(sessionId, cardId);
  const wheel = sessionWheelDrivingNow(sessionId);
  if (cardId !== null && services === null) {
    return withTurnEndUnseen(withWheelDriving(reportedPhaseOf(cardId), wheel), unseen);
  }
  const joinReady = joinOfferStands(
    arcIdForCard(cardId),
    services?.changesController?.getSnapshot().arcs ?? [],
  );
  return sessionPhaseFromSnapshot(
    services?.codeSessionStore?.getSnapshot() ?? null,
    joinReady,
    unseen,
    wheel,
  );
}

/**
 * Whether the arc mated to `cardId` stands at a join offer, as this page's own
 * services for the card read it — the `joinReady` half of the card's phase key.
 * A body publishes its card's key with it (`readBodyCardFacts`), because every
 * other page reads that card's phase from what the body reported: without it a
 * folded card's masthead dot never said Ready in the shell.
 */
export function cardJoinReady(cardId: string): boolean {
  return joinOfferStands(
    arcIdForCard(cardId),
    cardServicesStore.getServices(cardId)?.changesController?.getSnapshot().arcs ?? [],
  );
}

/**
 * The phase of a card this page holds no session store for: the key its body
 * reported to this page (the shell) — followed from the session while that
 * body is dormant or evicted — else the key the shell's arrangement
 * carried for it into this page (a body); `"idle"` when neither has one.
 */
export function reportedPhaseOf(cardId: string): SessionPhaseKey {
  return ((bodilessFactsStore.activityOf(cardId) ?? cardActivityElsewhere.get(cardId)) as SessionPhaseKey | null) ?? "idle";
}

/** Both sources {@link reportedPhaseOf} reads, as one subscription. */
function subscribeReported(listener: () => void): () => void {
  const releaseFacts = bodyFactsStore.subscribe(listener);
  const releaseBodiless = bodilessFactsStore.subscribe(listener);
  const releaseElsewhere = cardActivityElsewhere.subscribe(listener);
  return () => {
    releaseFacts();
    releaseBodiless();
    releaseElsewhere();
  };
}

/**
 * The phase key for a session, live.
 *
 * Always called — hook rules forbid a conditional call — and answers `"idle"`
 * whenever there is nothing to read. See the module header for why that is the
 * honest answer rather than a placeholder.
 */
export function useSessionPhase(sessionId: string): SessionPhaseKey {
  const cardId = useCardIdForSession(sessionId);
  const services = useSyncExternalStore(cardServicesStore.subscribe, () =>
    cardId === null ? null : cardServicesStore.getServices(cardId),
  );
  const store = services?.codeSessionStore ?? null;
  const join = useCardArcJoin(cardId, services?.changesController ?? null);
  const joinReady = joinOfferStands(join.arcId, join.arcs);
  const unseen = useSyncExternalStore(subscribeUnseen, () =>
    sessionTurnEndUnseenNow(sessionId, cardId),
  );
  // A boolean, so a beat of the aggregate that leaves the walk where it was
  // re-renders nobody.
  const wheel = useSyncExternalStore(subscribeWheel, () => sessionWheelDrivingNow(sessionId));
  // The key is the selection: a publish that leaves it where it was — a tool
  // row, a cost line — re-renders nobody.
  const selectPhase = useCallback(
    (): SessionPhaseKey =>
      sessionPhaseFromSnapshot(store?.getSnapshot() ?? null, joinReady, unseen, wheel),
    [store, joinReady, unseen, wheel],
  );
  const phase = useSyncExternalStore(store?.subscribe ?? NOOP_SUBSCRIBE, selectPhase, () =>
    sessionPhaseFromSnapshot(null, joinReady, unseen, wheel),
  );
  // A card this page has no store for answers from what was reported for it.
  const reported = useSyncExternalStore(subscribeReported, () =>
    cardId === null ? "idle" : reportedPhaseOf(cardId),
  );
  return cardId !== null && store === null
    ? withTurnEndUnseen(withWheelDriving(reported, wheel), unseen)
    : phase;
}

/**
 * A session's **visual triple** — `{ role, state, shape }` — live.
 *
 * The same walk as {@link useSessionPhase}, with the key mapped through
 * `sessionSessionPhaseVisual` before it is handed out. The point is what the
 * caller then writes to the DOM: six of the keys a working session flips
 * between — `streaming`, `tool_work`, `submitting`, `awaiting_first_token`,
 * `replaying`, `waking` — map to the SAME triple, so a component that renders
 * the triple rather than the key writes nothing on any of those crossings.
 * Rendering the key instead put a `data-phase` on the element and rewrote it
 * on every flip, which invalidated style for a subtree whose appearance had
 * not changed at all.
 *
 * **Nothing here is interned, memoized, or held in a `Map`, and that is
 * deliberate.** The triple crosses into the indicator as three string props,
 * which React compares by value — a fresh object each render costs a
 * comparison of three short strings and buys nothing that identity would. The
 * mapping also runs after the `useSyncExternalStore` read rather than inside a
 * `getSnapshot`, so there is no identity hazard to guard against: an unstable
 * object returned from `getSnapshot` would loop, and this is not one. An
 * earlier cut cached these and the cache was pure cost.
 */
export function useSessionPhaseVisual(
  sessionId: string,
): TugProgressIndicatorPhaseVisual {
  return sessionSessionPhaseVisual(useSessionPhase(sessionId));
}

/**
 * The offer-stands fact for a **session**, live — the same derivation
 * {@link useSessionPhase} folds in, for the one surface that builds its own
 * {@link SessionPhaseInput} instead of reading the key: the Z2 STATE cell.
 *
 * Exported so that cell reads the same fact rather than a second one. A second
 * derivation is how two surfaces come to disagree about one arc.
 */
export function useSessionJoinReady(sessionId: string): boolean {
  const cardId = useCardIdForSession(sessionId);
  return useCardJoinReady(cardId);
}

/**
 * The offer-stands fact for a **card**, live — the same reading keyed by the
 * address a transcript row actually holds ({@link CardIdContext}), rather than
 * by a session it would have to look up first.
 */
export function useCardJoinReady(cardId: string | null): boolean {
  const services = useSyncExternalStore(cardServicesStore.subscribe, () =>
    cardId === null ? null : cardServicesStore.getServices(cardId),
  );
  const join = useCardArcJoin(cardId, services?.changesController ?? null);
  return joinOfferStands(join.arcId, join.arcs);
}

/**
 * The unread-mark fact for a **session**, live — the same derivation
 * {@link useSessionPhase} folds in, for the Z2 STATE cell, which builds its own
 * {@link SessionPhaseInput} rather than reading the key.
 */
export function useSessionTurnEndUnseen(sessionId: string): boolean {
  const cardId = useCardIdForSession(sessionId);
  return useSyncExternalStore(subscribeUnseen, () => sessionTurnEndUnseenNow(sessionId, cardId));
}

/**
 * The Wheel's-walk fact for a **session**, live — the same derivation
 * {@link useSessionPhase} folds in, for the Z2 STATE cell, which builds its
 * own {@link SessionPhaseInput} rather than reading the key.
 */
export function useSessionWheelDriving(sessionId: string): boolean {
  return useSyncExternalStore(subscribeWheel, () => sessionWheelDrivingNow(sessionId));
}

/**
 * The base a session's standing join offer would land on, or `null` when no
 * offer stands — the one fact the register's ready sentence needs beyond the
 * condition, for the masthead beat that composes it ([B10]).
 *
 * The same walk as {@link useSessionJoinReady}, so the beat, the dot and the
 * Z2 cell cannot disagree about whether an offer stands.
 */
export function useSessionJoinBase(sessionId: string): string | null {
  const cardId = useCardIdForSession(sessionId);
  const services = useSyncExternalStore(cardServicesStore.subscribe, () =>
    cardId === null ? null : cardServicesStore.getServices(cardId),
  );
  const join = useCardArcJoin(cardId, services?.changesController ?? null);
  return joinOfferBase(join.arcId, join.arcs);
}
