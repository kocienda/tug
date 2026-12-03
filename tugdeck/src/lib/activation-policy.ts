/**
 * activation-policy.ts — whether a press activates the card it lands in.
 *
 * A primary press inside a card ordinarily makes that card the deck's first
 * responder. Some surfaces must not: a control whose click opens or fronts
 * some OTHER card claims focus at its click, and moving the deck's first
 * responder on the press as well would start a transition the click then
 * overrides — ending a bullseye with motion the click cuts off, for one.
 *
 * The policy is declarative and nearest-ancestor wins, the same shape as the
 * gesture interpreter's placement policy: `data-no-activate` stands a press's
 * activation down for its subtree, and `data-activate` re-enables it for a
 * subtree inside such a region — a row that fronts a card on its click can
 * still hold a picker or a close box whose press activates the card that
 * holds it, as it always has.
 *
 * Two doors read it, and they must agree: the shell's gesture interpreter, for
 * a card drawn in the shell's own page, and a body page's publisher, for a
 * card drawn in a page of its own.
 *
 * @module lib/activation-policy
 */

/** Stands a press's activation down for the marked subtree. */
export const NO_ACTIVATE_ATTRIBUTE = "data-no-activate";
/** Re-enables activation for a subtree inside a `data-no-activate` region. */
export const ACTIVATE_ATTRIBUTE = "data-activate";

const POLICY_SELECTOR = `[${NO_ACTIVATE_ATTRIBUTE}], [${ACTIVATE_ATTRIBUTE}]`;

/** Whether a press on `el` leaves activation alone: its nearest policy mark is `data-no-activate`. */
export function suppressesActivation(el: Element | null): boolean {
  const marked = el?.closest(POLICY_SELECTOR) ?? null;
  return marked !== null && marked.hasAttribute(NO_ACTIVATE_ATTRIBUTE);
}
