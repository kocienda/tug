/**
 * arc-room.ts — the one door onto an arc's room: its bound card, raised, with
 * the Changes shade up.
 *
 * Every surface that shows an arc somewhere other than its own card — a row
 * of the Cycles & Arcs card, an arc row in a Changes shade's lane, the
 * telemetry popover — opens the arc's room through {@link openArcRoom}, and
 * every Join… among them is the same call. The bound card is where a join is
 * staged and watched: revealing its Changes shade enters join mode whenever
 * the arc has a join on offer, and only the composer's own Join (⇧↑) lands.
 * So there is one join flow, whichever surface the press began on, and no
 * surface lands an arc by itself.
 *
 * The room is the BOUND session's card, which need not be the card the press
 * was drawn in: a lane or a popover on one card can show an arc another card
 * holds. The reveal is addressed by that card's id, and the shell raises it
 * and sends the reveal to its content in whatever pane or workspace it lives.
 *
 * **A bound session that no card shows is opened, not refused**
 * ({@link openArcJoin}). A card the user closes is not that case: the close
 * releases the arc ([L27]), so it reads unbound and Join… refuses "no card
 * holds it". The door is for a live bound session with no card in the deck.
 * The press seats the bound session through `resume-session`, and the shell parks
 * the reveal against the new card ({@link parkJoinReveal}) until the card has
 * bound and wears the arc, then sends it; the card itself waits for the arc's
 * entry to compose before it enters join mode. The wait is bounded, and a
 * wait that runs out says why on the press's voice ([L31]).
 *
 * Laws: [L11] the door emits a command and the card owns the act; [L27] a
 *       closed card has released its arc, so there is no card to reopen; [L31] a
 *       parked reveal that cannot be delivered is spoken, never dropped.
 *
 * @module lib/arc-room
 */

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { arcPressStore } from "@/lib/arc-press-store";
import {
  cardIdForSession,
  cardSessionBindingStore,
  type CardSessionBinding,
} from "@/lib/card-session-binding-store";

/**
 * Open an arc's room: front the card working it and reveal that card's Changes
 * shade, which is where every decision about an arc already lives ([D152]),
 * and which enters join mode when the arc has a join on offer. A row's
 * activation, its Changes verb and every Join… are this one act.
 *
 * The raise comes FIRST and unconditionally, exactly as a click on this
 * session's Cards row would: front the pane, promote the chain, flash the
 * header once. It is not the reveal's tail — a card whose content responder is
 * momentarily absent (mid-mount, mid-rotation) used to swallow the whole
 * gesture, which is a dead click on a control that advertised itself as a
 * door.
 *
 * Returns whether a card was found to reveal.
 */
export function openArcRoom(boundSession: string | null): boolean {
  if (boundSession === null) return false;
  // `cardIdForSession`, which answers for the line rather than for a spawn
  // address a rotation has left behind. Read live here rather than through
  // a hook, because a press is an event and the binding may have moved since
  // render.
  const cardId = cardIdForSession(boundSession);
  if (cardId === null) return false;
  // The shell raises the card and sends the reveal to its content, in
  // whichever page that card's content lives — never the pressing card's own.
  dispatchCommand("reveal-session-changes", { cardId });
  return true;
}

/** What a Join… press on an arc needs beyond the bound session. */
export interface ArcJoinDoor {
  /** The arc's display name, for what a refusal says. */
  arc: string;
  /** The arc's owner id — the identity the bound card's binding wears. */
  arcId: string;
  /** The project the arc belongs to, where a closed card is seated. */
  projectDir: string;
  /** The card a refusal speaks on, or null for the bound card itself. */
  voice: string | null;
}

/**
 * The Join… door: open the arc's bound card in join mode, seating it first
 * when no card in the deck shows the bound session. Every Join… outside the card's own composer is this
 * call, and none of them lands anything.
 */
export function openArcJoin(boundSession: string | null, door: ArcJoinDoor): void {
  if (boundSession === null) return;
  if (openArcRoom(boundSession)) return;
  dispatchCommand(TUG_ACTIONS.RESUME_SESSION, {
    sessionId: boundSession,
    projectDir: door.projectDir,
    revealJoin: { arc: door.arc, arcId: door.arcId, voice: door.voice ?? boundSession },
  });
}

/** The reveal a `resume-session` carries for a Join… on a closed card. */
export interface JoinRevealRequest {
  arc: string;
  arcId: string;
  voice: string;
}

/** Read a `resume-session` payload's `revealJoin`, or null when it carries none. */
export function joinRevealRequestOf(value: unknown): JoinRevealRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { arc, arcId, voice } = value as Record<string, unknown>;
  if (typeof arc !== "string" || arc === "") return null;
  if (typeof arcId !== "string" || arcId === "") return null;
  if (typeof voice !== "string" || voice === "") return null;
  return { arc, arcId, voice };
}

/**
 * How long a parked reveal waits for its card to bind. A resume pays a
 * tugcode boot of five to ten seconds on a cold start; three times that is
 * a card that did not open, not one still opening.
 */
export const JOIN_REVEAL_HORIZON_MS = 30_000;

/** What a parked reveal does on the card's binding as it now stands. */
export type JoinRevealStep =
  | { kind: "wait" }
  | { kind: "reveal" }
  | { kind: "refuse"; reason: string };

/**
 * The parked reveal's decision over the card's binding. Pure, so its whole
 * table is a unit test.
 *
 * The arc binding rides the spawn ack, so a card that has bound wears its arc
 * from the start. A card bound to another arc is not the room the press asked
 * for, and says so. A card bound without an arc yet waits: the arc half can
 * still arrive on its own `bind_arc_ok`, and the horizon speaks if it does not.
 */
export function joinRevealStep(
  binding: CardSessionBinding | undefined,
  arcId: string,
): JoinRevealStep {
  if (binding === undefined || binding.arc === undefined) return { kind: "wait" };
  if (binding.arc.id !== arcId) {
    return { kind: "refuse", reason: `its card is bound to arc ${binding.arc.name}` };
  }
  return { kind: "reveal" };
}

/** What the horizon says, by how far the card got. */
export function joinRevealHorizonReason(binding: CardSessionBinding | undefined): string {
  return binding === undefined
    ? "its card did not open in time"
    : "its card opened without the arc bound";
}

/**
 * Park a Join…'s reveal against a card `resume-session` has just added, and
 * send it once the card has bound and wears the arc. Shell-side: the shell
 * adds the card and holds the bindings, wherever the press began.
 *
 * Stored against the card id BEFORE the restore is fired, as Open in New
 * Session stashes its command: the binding can land inside the same tick.
 * Watched through the binding store's own subscription, never polled; the
 * one timer is the horizon, which ends the watch and speaks.
 */
export function parkJoinReveal(cardId: string, request: JoinRevealRequest): void {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void) | null = null;
  const finish = (): void => {
    settled = true;
    if (timer !== null) clearTimeout(timer);
    unsubscribe?.();
  };
  const check = (): void => {
    if (settled) return;
    const step = joinRevealStep(cardSessionBindingStore.getBinding(cardId), request.arcId);
    if (step.kind === "wait") return;
    finish();
    if (step.kind === "refuse") {
      arcPressStore.refuse(request.voice, request.arc, "join", step.reason);
      return;
    }
    dispatchCommand("reveal-session-changes", { cardId });
  };
  unsubscribe = cardSessionBindingStore.subscribe(check);
  timer = setTimeout(() => {
    if (settled) return;
    const reason = joinRevealHorizonReason(cardSessionBindingStore.getBinding(cardId));
    finish();
    arcPressStore.refuse(request.voice, request.arc, "join", reason);
  }, JOIN_REVEAL_HORIZON_MS);
  check();
}
