/**
 * close-pane-press — the shell's answer to a card page's ×, `pane.closePane`.
 *
 * The shell answers as soon as it has taken the press, never at completion:
 * `closing` when the pane goes at once, `asking` when another tab's hold or
 * close guard must answer first (the guard walk waits on a person, and a
 * deadline is never on the person, [L33]), and `refused` with the reason
 * {@link pressedPaneOf} gives otherwise.
 *
 * Close alone does not require the shell to count the sender's workspace as
 * shown. The shell's idea of the shown workspace may trail the screen
 * ([D230]), and a hidden page cannot be pressed, so for the × that gate
 * protects nothing and would drop a real press. A close from a card the shell
 * counts as parked goes to the card's workspace first — the route a list's
 * close takes for a card on another workspace (`card-close-commands.ts`) —
 * and then closes there, through the same holds and guards. Every other
 * chrome verb keeps the gate.
 *
 * The effects are passed in, so the decision reads the same in the shell and
 * in a test over plain data.
 *
 * @module lib/close-pane-press
 */

import type { DeckState } from "../layout-tree";
import { pressedPaneOf, type PressRefusal } from "./pane-verbs";

/** The shell's reply to `pane.closePane`. */
export type ClosePaneReply = { outcome: "closing" | "asking" } | { outcome: "refused"; reason: PressRefusal };

/** What answering a close needs of the shell. */
export interface ClosePaneShell {
  /** The deck on screen, as the shell holds it now. */
  state(): DeckState;
  /** Whether the shell counts `cardId`'s workspace as the shown one. */
  layerShown(cardId: string): boolean;
  /** The workspace `cardId` stands in, or null. */
  spaceOf(cardId: string): string | null;
  /** Bring `spaceId` on screen in the shell's deck. */
  activateSpace(spaceId: string): void;
  /** Whether `cardId` holds a modal that refuses a close. */
  isHeld(cardId: string): boolean;
  /** Say that `cardId`'s hold refused the close, in the hold's own voice. */
  refuseHold(cardId: string): void;
  /**
   * The guard walk over `cardIds`, tabs of `paneId`: null when none has
   * anything to ask, else a function that asks each and answers whether to
   * close.
   */
  guardWalk(cardIds: readonly string[], paneId: string): (() => Promise<"close" | "cancel">) | null;
  /** Close `paneId` in the deck on screen. */
  closePane(paneId: string): void;
  /** Note a refusal or a parked close in the log. */
  log(message: string, data: Record<string, unknown>): void;
}

const VERB = "pane.closePane";

/**
 * Answer the × pressed in `sender`'s page, `sender` being the body card the
 * shell holds for that page, or null when it holds none.
 */
export function answerClosePane(shell: ClosePaneShell, sender: string | null): ClosePaneReply {
  if (sender !== null && !shell.layerShown(sender)) {
    const spaceId = shell.spaceOf(sender);
    shell.log(`${VERB} from a card the shell counts as parked; closing it on its workspace`, {
      verb: VERB,
      sender,
      spaceId,
    });
    if (spaceId !== null) shell.activateSpace(spaceId);
  }
  // The gate is the one {@link pressedPaneOf} applies to every chrome verb,
  // with the shown check answered by the activation above.
  const press = pressedPaneOf(shell.state(), sender, () => true);
  if ("refused" in press) {
    shell.log(`${VERB} refused: ${press.refused}`, { verb: VERB, sender, reason: press.refused });
    return { outcome: "refused", reason: press.refused };
  }
  const { paneId } = press;
  // The page that pressed the × has asked its own card: its confirm, its
  // hold and its guard are in that page. The pane's other cards are this
  // shell's to ask, through the holds and guards it keeps for their bodies,
  // visiting each dirty one before the pane goes.
  const others = (shell.state().panes.find((p) => p.id === paneId)?.cardIds ?? []).filter((id) => id !== sender);
  const held = others.find((id) => shell.isHeld(id));
  if (held !== undefined) {
    shell.refuseHold(held);
    return { outcome: "asking" };
  }
  const walk = shell.guardWalk(others, paneId);
  if (walk === null) {
    shell.closePane(paneId);
    return { outcome: "closing" };
  }
  void walk().then((answer) => {
    if (answer === "close") shell.closePane(paneId);
  });
  return { outcome: "asking" };
}
