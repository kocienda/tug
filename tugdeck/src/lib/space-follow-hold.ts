/**
 * space-follow-hold — a test's hold on the shell following a host cut.
 *
 * The host is the authority on the shown workspace ([D230]): it cuts on the
 * gesture and tells the shell, which catches up, and until it does the
 * shell counts the shown workspace's cards as parked. That window is short
 * and unordered against everything else the shell receives, so a test that
 * means to act inside it holds the shell's follow instead: while held, a
 * host cut's `activate-space` waits here and runs when the hold is let go.
 * Nothing in the product holds it.
 *
 * @module lib/space-follow-hold
 */

let held = false;
const waiting: Array<() => void> = [];

/** Run `follow` now, or when the hold is let go if one stands. */
export function followOrHold(follow: () => void): void {
  if (held) waiting.push(follow);
  else follow();
}

/** Hold the shell's follow of host cuts, or let it go and run what waited, in order. */
export function holdSpaceFollow(on: boolean): void {
  held = on;
  if (on) return;
  for (const follow of waiting.splice(0)) follow();
}
