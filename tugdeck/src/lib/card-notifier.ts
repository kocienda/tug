/**
 * card-notifier.ts — the bulletins a Session card raises for code that runs
 * outside React.
 *
 * An ack or a refusal from tugcast settles in action dispatch, which has no
 * React access; the Session card registers its pane bulletin here and
 * dispatch speaks through it. A `/cd` that moved, a `/cd` that was refused,
 * and every other refused swap on a bound card (a `/clear`, a Resume-sheet
 * pick) all say so this way.
 *
 * **A notice for a card that is not mounted is held, never dropped**
 * ([L31]). A card remounts when it moves between workspaces ([L23]), and an
 * answer can land in that gap: the gesture was accepted, so its outcome is
 * owed. A held notice is raised when the card next registers, within
 * {@link HELD_NOTICE_HORIZON_MS}; one older than that describes a gesture the
 * user has moved on from, so it is let go, and the lifecycle log says so
 * either way.
 *
 * Plain module state ([L02]: none of it is rendered).
 *
 * @module lib/card-notifier
 */

import { logSessionLifecycle } from "./session-lifecycle-log";

/** The two tones a card notice takes. */
export type CardNoticeKind = "success" | "danger";

/** The bulletins a mounted card raises. */
export interface CardNotifier {
  success(message: string): void;
  danger(message: string): void;
}

/** How long a notice waits for its card to mount before it is let go. */
export const HELD_NOTICE_HORIZON_MS = 30_000;

/** The most notices held for one card; past it the oldest goes. */
const HELD_NOTICE_LIMIT = 4;

interface HeldNotice {
  readonly kind: CardNoticeKind;
  readonly message: string;
  readonly at: number;
}

const notifiers = new Map<string, CardNotifier>();
const held = new Map<string, HeldNotice[]>();
let now: () => number = () => Date.now();

/**
 * Register the bulletins `cardId` raises, and raise any notice held for it.
 * Returns the release.
 */
export function registerCardNotifier(cardId: string, notifier: CardNotifier): () => void {
  notifiers.set(cardId, notifier);
  const waiting = held.get(cardId);
  if (waiting !== undefined) {
    held.delete(cardId);
    const at = now();
    for (const notice of waiting) {
      const expired = at - notice.at > HELD_NOTICE_HORIZON_MS;
      logSessionLifecycle(expired ? "card_notice.expired" : "card_notice.raised_late", {
        card_id: cardId,
        kind: notice.kind,
        message: notice.message,
        waited_ms: at - notice.at,
      });
      if (!expired) notifier[notice.kind](notice.message);
    }
  }
  return () => {
    if (notifiers.get(cardId) === notifier) notifiers.delete(cardId);
  };
}

/**
 * Raise `message` on `cardId`. Answers whether it was raised now; `false`
 * means the card is not mounted and the notice is held for it.
 */
export function notifyCard(cardId: string, kind: CardNoticeKind, message: string): boolean {
  const notifier = notifiers.get(cardId);
  if (notifier !== undefined) {
    notifier[kind](message);
    return true;
  }
  const waiting = held.get(cardId) ?? [];
  waiting.push({ kind, message, at: now() });
  while (waiting.length > HELD_NOTICE_LIMIT) waiting.shift();
  held.set(cardId, waiting);
  logSessionLifecycle("card_notice.held", { card_id: cardId, kind, message });
  return false;
}

/** Test seam: forget every notifier and held notice, and take a clock. */
export function _resetCardNotifierForTests(clock?: () => number): void {
  notifiers.clear();
  held.clear();
  now = clock ?? (() => Date.now());
}
