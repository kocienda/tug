/**
 * bullseye-column-signal — a card's page hears that its text column came or went,
 * or that its card took another width while it stood.
 *
 * `body/bullseye-column.ts` tells the page's stylesheets of the column a card
 * keeps in bullseye. Whatever has to act on the turn rather than be styled by
 * it, as a chart cut short by its old width does, listens here, and need not
 * watch the document's attributes for it.
 *
 * @module lib/bullseye-column-signal
 */

const listeners = new Set<(moving: boolean) => void>();

/**
 * Hear this page enter or leave its bullseye column, or change width in it, and
 * whether its pane has still to get there. Returns the unsubscribe.
 */
export function onBullseyeTurn(listener: (moving: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The column came or went, or its card's width moved: the page's chrome frame is the one caller. */
export function noteBullseyeTurn(moving: boolean): void {
  for (const listener of [...listeners]) listener(moving);
}
