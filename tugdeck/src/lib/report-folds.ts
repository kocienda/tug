/**
 * Which of a report's folds the user has opened, by the call and the run.
 *
 * A transcript row unmounts when it scrolls out of the window and mounts again
 * when it comes back, so a fold's own component state does not outlast a
 * scroll. The choice is held here for the page's life, and the card's saved
 * bag carries it across a reload.
 *
 * @module lib/report-folds
 */

/** How many folds are remembered; the oldest go first. */
const KEPT = 256;

const folds = new Map<string, boolean>();

/** The user's choice for a fold, or `undefined` when they made none. */
export function reportFoldOpen(key: string): boolean | undefined {
  return folds.get(key);
}

/** Record the user's choice for a fold. */
export function setReportFoldOpen(key: string, open: boolean): void {
  folds.delete(key);
  folds.set(key, open);
  if (folds.size > KEPT) folds.delete(folds.keys().next().value!);
}
